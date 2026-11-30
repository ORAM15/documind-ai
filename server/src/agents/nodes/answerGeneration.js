/**
 * answerGeneration.js — Answer Generation Agent
 *
 * Produces grounded answers with [Page X] citations from retrieved PDF chunks
 * and optional external research findings from Tavily.
 */

import { generateText } from '../../services/gemini.service.js';
import {
  createAgentNode,
  extractUniquePages,
  formatChunksContext,
  formatResearchContext,
} from './nodeHelper.js';

export const _overrides = {};

export const answerGenerationNode = createAgentNode(
  'answerGeneration',
  async (state) => {
    if (_overrides.answerGeneration) {
      return _overrides.answerGeneration(state);
    }

    const {
      userQuery,
      retrievedChunks = [],
      researchFindings = [],
      documentMetadata = {},
      verificationFeedback = '',
    } = state;

    if (retrievedChunks.length === 0 && researchFindings.length === 0) {
      return {
        answer:
          'I could not find sufficient information in the uploaded document or external sources to answer this question.',
        sourcePages: [],
        _outputSnapshot: { hasEvidence: false },
      };
    }

    const feedbackSection = verificationFeedback
      ? `\nPREVIOUS VERIFICATION FEEDBACK TO ADDRESS:\n${verificationFeedback}\n`
      : '';

    const { text, tokensUsed } = await generateText({
      systemInstruction: `You are the Answer Generation Agent for DocuMind AI.
You are answering a question about "${documentMetadata.title || 'the uploaded PDF'}".
RULES:
1. Ground every claim ONLY in the PDF PASSAGES and EXTERNAL RESEARCH provided.
2. Cite PDF facts with [Page X]. Cite external web facts with [Web: Source Title].
3. If the provided evidence does not answer the question, explicitly state:
   "I could not find sufficient information in the document to answer this question."
4. Never fabricate or extrapolate beyond the provided evidence.`,
      prompt: `PDF PASSAGES:\n${formatChunksContext(retrievedChunks)}\n\nEXTERNAL RESEARCH:\n${formatResearchContext(researchFindings)}${feedbackSection}\nQUESTION:\n${userQuery}`,
      temperature: 0.2,
    });

    const sourcePages = extractUniquePages(retrievedChunks);

    return {
      answer: text,
      sourcePages,
      _tokensUsed: tokensUsed || 0,
      _outputSnapshot: {
        answerLength: text.length,
        sourcePages,
        usedExternalResearch: researchFindings.length > 0,
      },
    };
  },
  () => ({
    answer: 'Unable to generate an answer due to an unexpected agent error.',
  })
);
