/**
 * orchestrator.js — Orchestrator Agent
 *
 * Understands user intent, determines whether external web research is needed,
 * and constructs a structured execution plan.
 *
 * Supports explicit taskType ('qa' | 'summary' | 'quiz' | 'report' | 'research')
 * or 'auto' intent classification via Gemini (with deterministic keyword fallback).
 */

import { generateJson } from '../../services/gemini.service.js';
import { createAgentNode } from './nodeHelper.js';

export const _overrides = {};

const VALID_INTENTS = ['qa', 'summary', 'quiz', 'report', 'research'];

/**
 * Deterministic fallback classifier when Gemini is unavailable or fails.
 */
const classifyIntentFallback = (query = '', taskType = 'auto') => {
  if (taskType && taskType !== 'auto' && VALID_INTENTS.includes(taskType)) {
    return {
      intent: taskType,
      needsResearch: taskType === 'research' || /\b(latest|recent|current|news|compare with|external|web|2025|2026)\b/i.test(query),
    };
  }

  const q = query.toLowerCase();
  if (/\b(quiz|mcq|multiple choice|questions|test me|study questions)\b/.test(q)) {
    return { intent: 'quiz', needsResearch: false };
  }
  if (/\b(summarize|summary|overview|tl;dr|key points)\b/.test(q)) {
    return { intent: 'summary', needsResearch: false };
  }
  if (/\b(report|study guide|comprehensive analysis|research report)\b/.test(q)) {
    return { intent: 'report', needsResearch: /\b(latest|recent|external|market|industry|web)\b/.test(q) };
  }
  if (/\b(latest|recent|current|outside|external|web|compare with|beyond the pdf)\b/.test(q)) {
    return { intent: 'research', needsResearch: true };
  }
  return { intent: 'qa', needsResearch: false };
};

const buildExecutionPlan = (intent, needsResearch) => {
  const plan = ['orchestrator', 'documentAnalysis', 'retrieval'];
  if (needsResearch) plan.push('research');

  if (intent === 'summary') plan.push('summarization');
  else if (intent === 'quiz') plan.push('questionGeneration');
  else plan.push('answerGeneration');

  plan.push('verification');
  if (intent === 'report') plan.push('report');

  return plan;
};

export const orchestratorNode = createAgentNode(
  'orchestrator',
  async (state) => {
    if (_overrides.orchestrator) {
      return _overrides.orchestrator(state);
    }

    const { userQuery, taskType = 'auto' } = state;

    let intent = taskType !== 'auto' && VALID_INTENTS.includes(taskType) ? taskType : null;
    let needsResearch = false;
    let retrievalQuery = userQuery;
    let researchQuery = userQuery;
    let tokensUsed = 0;

    try {
      const { data, tokensUsed: used } = await generateJson({
        systemInstruction: `You are the Orchestrator Agent for DocuMind AI.
Analyze the user's request about an uploaded PDF document and decide:
1. "intent": one of "qa", "summary", "quiz", "report", "research"
   - "qa": specific question about the PDF
   - "summary": summarize or give an overview of the document
   - "quiz": generate MCQs or study questions
   - "report": generate a structured research/study report
   - "research": requires external/up-to-date web knowledge alongside the PDF
2. "needsResearch": boolean (true if the user asks for latest/recent/external/web facts, comparisons beyond the PDF, or intent is "research")
3. "retrievalQuery": concise search query optimized for vector retrieval from the PDF
4. "researchQuery": concise web search query if needsResearch is true (else "")`,
        prompt: `Requested taskType: ${taskType}\nUser Query: ${userQuery}`,
        temperature: 0.1,
      });

      tokensUsed = used || 0;
      if (!intent && VALID_INTENTS.includes(data?.intent)) {
        intent = data.intent;
      }
      if (typeof data?.needsResearch === 'boolean') {
        needsResearch = data.needsResearch;
      }
      if (data?.retrievalQuery) retrievalQuery = String(data.retrievalQuery).trim();
      if (data?.researchQuery) researchQuery = String(data.researchQuery).trim();
    } catch {
      const fallback = classifyIntentFallback(userQuery, taskType);
      intent = intent || fallback.intent;
      needsResearch = fallback.needsResearch;
    }

    intent = intent || 'qa';
    if (intent === 'research') needsResearch = true;

    const executionPlan = buildExecutionPlan(intent, needsResearch);

    return {
      intent,
      needsResearch,
      executionPlan,
      retrievalQuery: retrievalQuery || userQuery,
      researchQuery: needsResearch ? researchQuery || userQuery : '',
      _tokensUsed: tokensUsed,
      _outputSnapshot: { intent, needsResearch, executionPlan },
    };
  },
  (state) => {
    const fallback = classifyIntentFallback(state.userQuery, state.taskType);
    return {
      intent: fallback.intent,
      needsResearch: fallback.needsResearch,
      executionPlan: buildExecutionPlan(fallback.intent, fallback.needsResearch),
      retrievalQuery: state.userQuery,
    };
  }
);
