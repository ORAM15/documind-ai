/**
 * summarization.js — Summarization Agent
 *
 * Generates structured document summaries (overview, keyPoints, sections)
 * grounded in retrieved PDF chunks and document metadata.
 */

import { generateJson } from '../../services/gemini.service.js';
import {
  createAgentNode,
  extractUniquePages,
  formatChunksContext,
} from './nodeHelper.js';

export const _overrides = {};

export const summarizationNode = createAgentNode(
  'summarization',
  async (state) => {
    if (_overrides.summarization) {
      return _overrides.summarization(state);
    }

    const {
      userQuery,
      retrievedChunks = [],
      documentMetadata = {},
      relevantSections = [],
    } = state;

    if (retrievedChunks.length === 0 && relevantSections.length === 0) {
      return {
        summary: {
          overview: 'Insufficient document content available to generate a summary.',
          keyPoints: [],
          sections: [],
        },
        sourcePages: [],
        _outputSnapshot: { hasEvidence: false },
      };
    }

    const context =
      retrievedChunks.length > 0
        ? formatChunksContext(retrievedChunks)
        : relevantSections.map((s) => `[Page ${s.pageNumber}] ${s.preview}`).join('\n\n');

    const { data, tokensUsed } = await generateJson({
      systemInstruction: `You are the Summarization Agent for DocuMind AI.
Generate a structured summary of "${documentMetadata.title || 'the uploaded PDF'}" based ONLY on the provided passages.
Cite page numbers in brackets like [Page X].
Respond with JSON:
{
  "overview": "concise executive summary paragraph",
  "keyPoints": ["key takeaway 1 [Page X]", "..."],
  "sections": [{ "heading": "topic", "summary": "...", "pageNumbers": [1] }]
}`,
      prompt: `REQUEST: ${userQuery}\n\nPASSAGES:\n${context}`,
      temperature: 0.2,
    });

    const sourcePages = extractUniquePages(retrievedChunks);
    const summary = {
      overview: data?.overview || '',
      keyPoints: Array.isArray(data?.keyPoints) ? data.keyPoints : [],
      sections: Array.isArray(data?.sections) ? data.sections : [],
    };

    return {
      summary,
      answer: summary.overview,
      sourcePages,
      _tokensUsed: tokensUsed || 0,
      _outputSnapshot: {
        keyPointCount: summary.keyPoints.length,
        sectionCount: summary.sections.length,
        sourcePages,
      },
    };
  },
  () => ({
    summary: {
      overview: 'Unable to generate summary due to an unexpected error.',
      keyPoints: [],
      sections: [],
    },
  })
);
