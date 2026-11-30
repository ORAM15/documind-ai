/**
 * state.js — LangGraph Shared State Annotation for DocuMind AI
 *
 * Defines the typed shared state graph schema using LangGraph's Annotation.Root.
 * Every agent node reads from and writes partial updates to this shared state.
 */

import { Annotation } from '@langchain/langgraph';

const replace = (_prev, next) => next;
const concatArray = (prev = [], next = []) => {
  if (!Array.isArray(next)) return prev;
  return [...prev, ...next];
};

export const AgentStateAnnotation = Annotation.Root({
  // ─── Input ──────────────────────────────────────────────────────────────────
  userQuery:      Annotation({ reducer: replace, default: () => '' }),
  documentId:     Annotation({ reducer: replace, default: () => '' }),
  userId:         Annotation({ reducer: replace, default: () => '' }),
  conversationId: Annotation({ reducer: replace, default: () => null }),
  taskType:       Annotation({ reducer: replace, default: () => 'auto' }),
  maxIterations:  Annotation({ reducer: replace, default: () => 3 }),

  // ─── Orchestrator / Plan ────────────────────────────────────────────────────
  intent:        Annotation({ reducer: replace, default: () => 'qa' }), // 'qa' | 'summary' | 'quiz' | 'report' | 'research'
  needsResearch: Annotation({ reducer: replace, default: () => false }),
  executionPlan: Annotation({ reducer: replace, default: () => [] }),

  // ─── Document Analysis ──────────────────────────────────────────────────────
  documentMetadata: Annotation({ reducer: replace, default: () => ({}) }),
  relevantSections: Annotation({ reducer: replace, default: () => [] }),

  // ─── Retrieval ──────────────────────────────────────────────────────────────
  retrievalQuery:  Annotation({ reducer: replace, default: () => '' }),
  retrievedChunks: Annotation({ reducer: replace, default: () => [] }),

  // ─── Research ───────────────────────────────────────────────────────────────
  researchQuery:    Annotation({ reducer: replace, default: () => '' }),
  researchFindings: Annotation({ reducer: replace, default: () => [] }),

  // ─── Task Outputs ───────────────────────────────────────────────────────────
  summary:       Annotation({ reducer: replace, default: () => null }),
  quizQuestions: Annotation({ reducer: replace, default: () => [] }),
  answer:        Annotation({ reducer: replace, default: () => '' }),
  sourcePages:   Annotation({ reducer: replace, default: () => [] }),
  reportData:    Annotation({ reducer: replace, default: () => null }),

  // ─── Verification & Control ─────────────────────────────────────────────────
  verificationStatus:   Annotation({ reducer: replace, default: () => 'pending' }), // 'pending' | 'approved' | 'rejected' | 'insufficient_evidence'
  verificationFeedback: Annotation({ reducer: replace, default: () => '' }),
  confidenceScore:      Annotation({ reducer: replace, default: () => 0 }),
  iterationCount:       Annotation({ reducer: replace, default: () => 0 }),
  currentAgent:         Annotation({ reducer: replace, default: () => '' }),

  // ─── Execution Telemetry (append-only reducers) ─────────────────────────────
  completedSteps: Annotation({ reducer: concatArray, default: () => [] }),
  agentLogs:      Annotation({ reducer: concatArray, default: () => [] }),
  errors:         Annotation({ reducer: concatArray, default: () => [] }),
  totalTokensUsed: Annotation({
    reducer: (prev = 0, next = 0) => prev + (typeof next === 'number' ? next : 0),
    default: () => 0,
  }),
});
