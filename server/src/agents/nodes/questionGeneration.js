/**
 * questionGeneration.js — Question Generation Agent
 *
 * Generates MCQs and study questions grounded in retrieved PDF content.
 * Each question includes options, correctAnswer, explanation, sourcePage, and difficulty.
 */

import { generateJson } from '../../services/gemini.service.js';
import {
  createAgentNode,
  extractUniquePages,
  formatChunksContext,
} from './nodeHelper.js';

export const _overrides = {};

export const questionGenerationNode = createAgentNode(
  'questionGeneration',
  async (state) => {
    if (_overrides.questionGeneration) {
      return _overrides.questionGeneration(state);
    }

    const { userQuery, retrievedChunks = [], documentMetadata = {} } = state;

    if (retrievedChunks.length === 0) {
      return {
        quizQuestions: [],
        answer: 'Insufficient document content to generate study questions.',
        sourcePages: [],
        _outputSnapshot: { questionCount: 0 },
      };
    }

    const { data, tokensUsed } = await generateJson({
      systemInstruction: `You are the Question Generation Agent for DocuMind AI.
Create study questions (MCQs and short-answer questions) based ONLY on the provided passages from "${documentMetadata.title || 'the uploaded PDF'}".
Respond with JSON:
{
  "questions": [
    {
      "question": "Clear question text",
      "type": "mcq" | "short_answer",
      "options": ["A) ...", "B) ...", "C) ...", "D) ..."],
      "correctAnswer": "Exact answer text or option",
      "explanation": "Why this is correct, citing [Page X]",
      "sourcePage": 1,
      "difficulty": "easy" | "medium" | "hard"
    }
  ]
}`,
      prompt: `USER INSTRUCTION: ${userQuery}\n\nPASSAGES:\n${formatChunksContext(retrievedChunks)}`,
      temperature: 0.3,
    });

    const rawQuestions = Array.isArray(data?.questions) ? data.questions : [];
    const quizQuestions = rawQuestions.map((q) => ({
      question: q.question || '',
      type: q.type === 'short_answer' ? 'short_answer' : 'mcq',
      options: Array.isArray(q.options) ? q.options : [],
      correctAnswer: q.correctAnswer || '',
      explanation: q.explanation || '',
      sourcePage: typeof q.sourcePage === 'number' ? q.sourcePage : retrievedChunks[0]?.pageNumber || 1,
      difficulty: ['easy', 'medium', 'hard'].includes(q.difficulty) ? q.difficulty : 'medium',
    }));

    const sourcePages = extractUniquePages(retrievedChunks);

    return {
      quizQuestions,
      answer: `Generated ${quizQuestions.length} study question(s) grounded in pages ${sourcePages.join(', ') || 'N/A'}.`,
      sourcePages,
      _tokensUsed: tokensUsed || 0,
      _outputSnapshot: { questionCount: quizQuestions.length, sourcePages },
    };
  },
  () => ({
    quizQuestions: [],
  })
);
