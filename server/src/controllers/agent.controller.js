/**
 * agent.controller.js — HTTP handlers for Multi-Agent LangGraph workflows.
 *
 * Routes:
 *   POST /api/agents/run          — Execute multi-agent workflow on a document
 *   GET  /api/agents/runs         — List authenticated user's agent runs
 *   GET  /api/agents/runs/:runId  — Retrieve a single AgentRun with ownership check
 */

import { body, param, query as queryParam } from 'express-validator';
import { AgentRun } from '../models/AgentRun.js';
import { runAgentWorkflow } from '../services/agentOrchestrator.service.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { AppError } from '../utils/AppError.js';

// ─── Validation Rules ─────────────────────────────────────────────────────────

export const runWorkflowValidation = [
  body('documentId')
    .isMongoId()
    .withMessage('documentId must be a valid MongoDB ObjectId'),
  body('query')
    .isString()
    .trim()
    .notEmpty()
    .withMessage('query is required')
    .isLength({ max: 2000 })
    .withMessage('query must be ≤ 2000 characters'),
  body('taskType')
    .optional()
    .isIn(['auto', 'qa', 'summary', 'quiz', 'report', 'research'])
    .withMessage('taskType must be one of: auto, qa, summary, quiz, report, research'),
  body('conversationId')
    .optional({ nullable: true })
    .isMongoId()
    .withMessage('conversationId must be a valid MongoDB ObjectId'),
  body('maxIterations')
    .optional()
    .isInt({ min: 1, max: 5 })
    .withMessage('maxIterations must be between 1 and 5')
    .toInt(),
];

export const runIdValidation = [
  param('runId')
    .isMongoId()
    .withMessage('runId must be a valid MongoDB ObjectId'),
];

export const listRunsValidation = [
  queryParam('documentId')
    .optional()
    .isMongoId()
    .withMessage('documentId must be a valid MongoDB ObjectId'),
  queryParam('page').optional().isInt({ min: 1 }).toInt(),
  queryParam('limit').optional().isInt({ min: 1, max: 50 }).toInt(),
];

// ─── Handlers ─────────────────────────────────────────────────────────────────

/**
 * @route   POST /api/agents/run
 * @access  Private
 * @desc    Execute the LangGraph multi-agent workflow for a document + query.
 */
export const runWorkflow = async (req, res) => {
  const {
    documentId,
    query,
    taskType = 'auto',
    conversationId = null,
    maxIterations,
  } = req.body;

  const { agentRun } = await runAgentWorkflow({
    userId: req.user._id,
    documentId,
    query,
    taskType,
    conversationId,
    maxIterations,
  });

  return ApiResponse.success(
    res,
    {
      runId: agentRun._id,
      status: agentRun.status,
      taskType: agentRun.taskType,
      executionPlan: agentRun.executionPlan,
      result: agentRun.result,
      iterationCount: agentRun.iterationCount,
      totalTokensUsed: agentRun.totalTokensUsed,
      totalDurationMs: agentRun.totalDurationMs,
      agentLogs: agentRun.agentLogs,
      errors: agentRun.errors,
    },
    'Agent workflow completed'
  );
};

/**
 * @route   GET /api/agents/runs
 * @access  Private
 * @desc    List agent runs owned by the authenticated user.
 */
export const listRuns = async (req, res) => {
  const page = req.query.page || 1;
  const limit = req.query.limit || 20;
  const skip = (page - 1) * limit;

  const filter = { userId: req.user._id };
  if (req.query.documentId) {
    filter.documentId = req.query.documentId;
  }

  const [runs, total] = await Promise.all([
    AgentRun.find(filter)
      .select('-agentLogs.inputSnapshot -agentLogs.outputSnapshot')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    AgentRun.countDocuments(filter),
  ]);

  return ApiResponse.success(res, {
    runs,
    pagination: {
      page,
      limit,
      total,
      pages: Math.ceil(total / limit),
    },
  });
};

/**
 * @route   GET /api/agents/runs/:runId
 * @access  Private
 * @desc    Get a specific AgentRun by ID (ownership enforced).
 */
export const getRunById = async (req, res) => {
  const run = await AgentRun.findOne({
    _id: req.params.runId,
    userId: req.user._id,
  }).lean();

  if (!run) {
    throw new AppError('Agent run not found', 404);
  }

  return ApiResponse.success(res, { run });
};
