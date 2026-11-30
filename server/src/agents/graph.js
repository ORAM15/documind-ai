/**
 * graph.js — DocuMind AI LangGraph.js Multi-Agent Workflow
 *
 * Compiles the 9-agent StateGraph with conditional routing and bounded retries:
 *
 *   START
 *     → orchestrator
 *     → documentAnalysis
 *     → retrieval
 *     → [research?] (conditional: needsResearch / intent === 'research')
 *     → [summarization | questionGeneration | answerGeneration] (conditional: intent)
 *     → verification
 *     → [retry retrieval (< maxIterations) | report (intent === 'report') | END]
 */

import { StateGraph, START, END } from '@langchain/langgraph';
import { AgentStateAnnotation } from './state.js';
import { orchestratorNode } from './nodes/orchestrator.js';
import { documentAnalysisNode } from './nodes/documentAnalysis.js';
import { retrievalNode } from './nodes/retrieval.js';
import { researchNode } from './nodes/research.js';
import { summarizationNode } from './nodes/summarization.js';
import { questionGenerationNode } from './nodes/questionGeneration.js';
import { answerGenerationNode } from './nodes/answerGeneration.js';
import { verificationNode } from './nodes/verification.js';
import { reportNode } from './nodes/report.js';
import {
  routeAfterRetrieval,
  routeToTaskAgent,
  routeAfterVerification,
} from './edges/routing.js';

let _compiledGraph = null;

/**
 * Build and compile the LangGraph StateGraph.
 *
 * @param {boolean} [forceRebuild=false]
 * @returns Compiled LangGraph runnable
 */
export const buildAgentGraph = (forceRebuild = false) => {
  if (_compiledGraph && !forceRebuild) return _compiledGraph;

  const workflow = new StateGraph(AgentStateAnnotation)
    .addNode('orchestrator', orchestratorNode)
    .addNode('documentAnalysis', documentAnalysisNode)
    .addNode('retrieval', retrievalNode)
    .addNode('research', researchNode)
    .addNode('summarization', summarizationNode)
    .addNode('questionGeneration', questionGenerationNode)
    .addNode('answerGeneration', answerGenerationNode)
    .addNode('verification', verificationNode)
    .addNode('report', reportNode)

    // Core linear entry flow
    .addEdge(START, 'orchestrator')
    .addEdge('orchestrator', 'documentAnalysis')
    .addEdge('documentAnalysis', 'retrieval')

    // Conditional routing after retrieval: optional external research -> task agent
    .addConditionalEdges('retrieval', routeAfterRetrieval, {
      research: 'research',
      summarization: 'summarization',
      questionGeneration: 'questionGeneration',
      answerGeneration: 'answerGeneration',
    })

    // After external research, route to task agent
    .addConditionalEdges('research', routeToTaskAgent, {
      summarization: 'summarization',
      questionGeneration: 'questionGeneration',
      answerGeneration: 'answerGeneration',
    })

    // All task agents feed into Verification gate
    .addEdge('summarization', 'verification')
    .addEdge('questionGeneration', 'verification')
    .addEdge('answerGeneration', 'verification')

    // Conditional verification gate: bounded retry loop, report, or END
    .addConditionalEdges('verification', routeAfterVerification, {
      retrieval: 'retrieval',
      report: 'report',
      [END]: END,
    })

    .addEdge('report', END);

  _compiledGraph = workflow.compile();
  return _compiledGraph;
};
