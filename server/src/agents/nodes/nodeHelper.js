/**
 * nodeHelper.js — Shared execution wrapper for all LangGraph agent nodes.
 *
 * Responsibilities:
 *   - Measures execution duration
 *   - Appends structured AgentLog entries to state.agentLogs
 *   - Appends completedSteps
 *   - Catches unexpected errors and records them in state.errors without crashing the graph
 */

import { logger } from '../../utils/logger.js';

/**
 * Wraps an agent node function with logging, timing, and error isolation.
 *
 * @param {string} agentName
 * @param {Function} fn - async (state) => { ...partialState, _tokensUsed?, _outputSnapshot? }
 * @param {Function} [fallbackFn] - optional (state, err) => partialState on error
 * @returns {Function} LangGraph-compatible node function
 */
export const createAgentNode = (agentName, fn, fallbackFn = null) => {
  return async (state) => {
    const startedAt = new Date();
    logger.info(`Agent node started: ${agentName}`, {
      documentId: state.documentId,
      iterationCount: state.iterationCount,
    });

    try {
      const result = (await fn(state)) || {};
      const completedAt = new Date();
      const durationMs = completedAt.getTime() - startedAt.getTime();

      const { _tokensUsed = 0, _outputSnapshot = null, ...stateUpdates } = result;

      return {
        ...stateUpdates,
        currentAgent: agentName,
        completedSteps: [agentName],
        totalTokensUsed: _tokensUsed,
        agentLogs: [
          {
            agentName,
            status: 'completed',
            startedAt,
            completedAt,
            durationMs,
            tokensUsed: _tokensUsed,
            retryCount: state.iterationCount || 0,
            error: null,
            outputSnapshot: _outputSnapshot,
          },
        ],
      };
    } catch (err) {
      const completedAt = new Date();
      const durationMs = completedAt.getTime() - startedAt.getTime();

      logger.error(`Agent node failed: ${agentName}`, {
        error: err.message,
        documentId: state.documentId,
      });

      const fallbackUpdates = fallbackFn ? fallbackFn(state, err) : {};

      return {
        ...fallbackUpdates,
        currentAgent: agentName,
        completedSteps: [agentName],
        errors: [
          {
            agentName,
            message: err.message || 'Unknown agent error',
            timestamp: completedAt,
          },
        ],
        agentLogs: [
          {
            agentName,
            status: 'failed',
            startedAt,
            completedAt,
            durationMs,
            tokensUsed: 0,
            retryCount: state.iterationCount || 0,
            error: err.message || 'Unknown agent error',
          },
        ],
      };
    }
  };
};

/**
 * Format retrieved chunks into a readable context string with page citations.
 */
export const formatChunksContext = (chunks = []) => {
  if (!chunks.length) return '(No PDF passages retrieved)';
  return chunks
    .map((c, idx) => `[PDF Passage ${idx + 1} — Page ${c.pageNumber}]\n${c.text}`)
    .join('\n\n');
};

/**
 * Format Tavily research findings into a readable context string.
 */
export const formatResearchContext = (findings = []) => {
  if (!findings.length) return '(No external web research findings)';
  return findings
    .map((f, idx) => `[Web Source ${idx + 1}: ${f.title} (${f.url})]\n${f.content}`)
    .join('\n\n');
};

/**
 * Extract unique sorted page numbers from chunks.
 */
export const extractUniquePages = (chunks = []) => {
  return [...new Set(chunks.map((c) => c.pageNumber).filter((p) => typeof p === 'number'))].sort(
    (a, b) => a - b
  );
};
