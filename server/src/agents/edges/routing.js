/**
 * routing.js — Conditional Edge Routing Functions for LangGraph.js
 *
 * Controls dynamic routing between the 9 specialized agents:
 *   1. routeToTaskAgent      — picks summarization, questionGeneration, or answerGeneration
 *   2. routeAfterRetrieval   — decides whether external Tavily research is needed
 *   3. routeAfterVerification — handles approval, bounded retries, and report compilation
 */

import { END } from '@langchain/langgraph';

/**
 * Route to the task-specific generation agent based on orchestrator intent.
 *
 * @param {object} state
 * @returns {'summarization'|'questionGeneration'|'answerGeneration'}
 */
export const routeToTaskAgent = (state) => {
  if (state.intent === 'summary') return 'summarization';
  if (state.intent === 'quiz') return 'questionGeneration';
  return 'answerGeneration';
};

/**
 * Route after Retrieval Agent:
 *   - If external research is needed (or intent === 'research'), go to 'research'.
 *   - Otherwise proceed directly to the task generation agent.
 *
 * @param {object} state
 * @returns {'research'|'summarization'|'questionGeneration'|'answerGeneration'}
 */
export const routeAfterRetrieval = (state) => {
  if (state.needsResearch || state.intent === 'research') {
    return 'research';
  }
  return routeToTaskAgent(state);
};

/**
 * Route after Verification Agent:
 *   - If approved: go to 'report' when intent === 'report', otherwise END.
 *   - If rejected or insufficient_evidence:
 *       - If iterationCount < maxIterations: loop back to 'retrieval' to retry.
 *       - Otherwise: max iterations reached — exit loop safely (to 'report' or END).
 *
 * @param {object} state
 * @returns {'retrieval'|'report'|typeof END}
 */
export const routeAfterVerification = (state) => {
  const maxIter = typeof state.maxIterations === 'number' ? state.maxIterations : 3;
  const iter = typeof state.iterationCount === 'number' ? state.iterationCount : 0;

  if (state.verificationStatus === 'approved') {
    return state.intent === 'report' ? 'report' : END;
  }

  if (iter < maxIter) {
    return 'retrieval';
  }

  return state.intent === 'report' ? 'report' : END;
};
