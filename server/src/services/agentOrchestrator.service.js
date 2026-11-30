/**
 * agentOrchestrator.service.js — Service layer coordinating LangGraph execution
 * and persisting AgentRun telemetry to MongoDB.
 */

import { AgentRun } from '../models/AgentRun.js';
import { Document } from '../models/Document.js';
import { buildAgentGraph } from '../agents/graph.js';
import { config } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';

export const _overrides = {};

/**
 * Run the multi-agent LangGraph workflow for a user query against an owned document.
 *
 * @param {object} params
 * @param {string} params.userId
 * @param {string} params.documentId
 * @param {string} params.query
 * @param {string} [params.taskType='auto']
 * @param {string} [params.conversationId=null]
 * @param {number} [params.maxIterations]
 * @returns {Promise<{ agentRun: object, state: object }>}
 */
export const runAgentWorkflow = async ({
  userId,
  documentId,
  query,
  taskType = 'auto',
  conversationId = null,
  maxIterations,
}) => {
  if (_overrides.runAgentWorkflow) {
    return _overrides.runAgentWorkflow({
      userId,
      documentId,
      query,
      taskType,
      conversationId,
      maxIterations,
    });
  }

  // 1. Ownership & readiness check before starting graph
  const doc = await Document.findOne({ _id: documentId, userId })
    .select('_id extractionStatus chunkCount')
    .lean();

  if (!doc) {
    throw new AppError('Document not found', 404);
  }

  if (doc.extractionStatus !== 'extracted') {
    throw new AppError(
      `Document text has not been extracted yet (status: ${doc.extractionStatus}).`,
      422
    );
  }

  const effectiveMaxIterations =
    typeof maxIterations === 'number' && maxIterations >= 1 && maxIterations <= 5
      ? maxIterations
      : config.agentMaxIterations || 3;

  // 2. Create AgentRun record in 'running' state
  const startedAt = new Date();
  const agentRun = await AgentRun.create({
    userId,
    documentId,
    conversationId: conversationId || null,
    userQuery: query,
    taskType,
    status: 'running',
    startedAt,
  });

  try {
    // 3. Execute compiled LangGraph StateGraph
    const graph = buildAgentGraph();
    // Set recursionLimit comfortably above worst-case node count across maxIterations
    const recursionLimit = 10 + effectiveMaxIterations * 6;

    const finalState = await graph.invoke(
      {
        userQuery: query,
        documentId: documentId.toString(),
        userId: userId.toString(),
        conversationId: conversationId ? conversationId.toString() : null,
        taskType,
        maxIterations: effectiveMaxIterations,
      },
      { recursionLimit }
    );

    const completedAt = new Date();
    const totalDurationMs = completedAt.getTime() - startedAt.getTime();

    // 4. Persist final results & telemetry to AgentRun
    agentRun.status = 'completed';
    agentRun.executionPlan = finalState.executionPlan || [];
    agentRun.result = {
      intent: finalState.intent,
      answer: finalState.answer || '',
      sourcePages: finalState.sourcePages || [],
      summary: finalState.summary || null,
      quizQuestions: finalState.quizQuestions || [],
      reportData: finalState.reportData || null,
      researchFindings: finalState.researchFindings || [],
      verificationStatus: finalState.verificationStatus || 'pending',
      verificationFeedback: finalState.verificationFeedback || '',
      confidenceScore: finalState.confidenceScore || 0,
    };
    agentRun.agentLogs = finalState.agentLogs || [];
    agentRun.errors = finalState.errors || [];
    agentRun.totalTokensUsed = finalState.totalTokensUsed || 0;
    agentRun.totalDurationMs = totalDurationMs;
    agentRun.retryCount = finalState.iterationCount || 0;
    agentRun.iterationCount = finalState.iterationCount || 0;
    agentRun.completedAt = completedAt;

    await agentRun.save();

    logger.info('Agent workflow completed', {
      runId: agentRun._id.toString(),
      intent: finalState.intent,
      verificationStatus: finalState.verificationStatus,
      durationMs: totalDurationMs,
      steps: finalState.completedSteps,
    });

    return {
      agentRun: agentRun.toObject(),
      state: finalState,
    };
  } catch (err) {
    const completedAt = new Date();
    agentRun.status = 'failed';
    agentRun.completedAt = completedAt;
    agentRun.totalDurationMs = completedAt.getTime() - startedAt.getTime();
    agentRun.errors.push({
      agentName: 'orchestrator',
      message: err.message || 'Graph execution failed',
      timestamp: completedAt,
    });
    await agentRun.save();

    logger.error('Agent workflow failed', {
      runId: agentRun._id.toString(),
      error: err.message,
    });

    if (err instanceof AppError) throw err;
    throw new AppError(`Agent workflow failed: ${err.message}`, 500);
  }
};
