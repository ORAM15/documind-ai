/**
 * report.js — Report Agent
 *
 * Compiles retrieved evidence, external research, generated answers/summaries/quizzes,
 * and verification metadata into a structured research/study report object.
 */

import { generateJson } from '../../services/gemini.service.js';
import {
  createAgentNode,
  extractUniquePages,
  formatChunksContext,
  formatResearchContext,
} from './nodeHelper.js';

export const _overrides = {};

export const reportNode = createAgentNode(
  'report',
  async (state) => {
    if (_overrides.report) {
      return _overrides.report(state);
    }

    const {
      userQuery,
      documentMetadata = {},
      retrievedChunks = [],
      researchFindings = [],
      answer = '',
      summary = null,
      quizQuestions = [],
      verificationStatus = 'pending',
      confidenceScore = 0,
      verificationFeedback = '',
    } = state;

    const sourcePages = extractUniquePages(retrievedChunks);
    let executiveSummary = summary?.overview || answer || '';
    let keyFindings = summary?.keyPoints || [];
    let recommendations = [];
    let tokensUsed = 0;

    if (retrievedChunks.length > 0 || researchFindings.length > 0) {
      try {
        const { data, tokensUsed: used } = await generateJson({
          systemInstruction: `You are the Report Agent for DocuMind AI.
Compile a structured research/study report from the provided PDF evidence and external sources.
Respond with JSON:
{
  "title": "Report Title",
  "executiveSummary": "concise executive summary",
  "keyFindings": ["finding 1 [Page X]", "..."],
  "recommendations": ["next step or study focus", "..."]
}`,
          prompt: `QUERY: ${userQuery}\nDOCUMENT: ${documentMetadata.title || 'Uploaded PDF'}\nINITIAL ANSWER/SUMMARY: ${executiveSummary}\nPDF PASSAGES:\n${formatChunksContext(retrievedChunks)}\nEXTERNAL RESEARCH:\n${formatResearchContext(researchFindings)}`,
          temperature: 0.2,
        });

        tokensUsed = used || 0;
        if (data?.executiveSummary) executiveSummary = data.executiveSummary;
        if (Array.isArray(data?.keyFindings) && data.keyFindings.length > 0) {
          keyFindings = data.keyFindings;
        }
        if (Array.isArray(data?.recommendations)) {
          recommendations = data.recommendations;
        }
      } catch {
        // Fallback to already-generated answer/summary
      }
    }

    const reportData = {
      title: `DocuMind Research Report: ${documentMetadata.title || 'Document Analysis'}`,
      query: userQuery,
      document: {
        documentId: documentMetadata.documentId || state.documentId,
        title: documentMetadata.title || 'Untitled PDF',
        pageCount: documentMetadata.pageCount || 0,
      },
      executiveSummary,
      keyFindings,
      recommendations,
      quizQuestions,
      citations: retrievedChunks.map((c) => ({
        pageNumber: c.pageNumber,
        chunkIndex: c.chunkIndex,
        excerpt: c.text.slice(0, 180) + (c.text.length > 180 ? '…' : ''),
      })),
      externalSources: researchFindings.map((r) => ({
        title: r.title,
        url: r.url,
      })),
      sourcePages,
      verification: {
        status: verificationStatus,
        confidenceScore,
        feedback: verificationFeedback,
      },
      generatedAt: new Date().toISOString(),
    };

    return {
      reportData,
      sourcePages,
      _tokensUsed: tokensUsed,
      _outputSnapshot: {
        title: reportData.title,
        citationCount: reportData.citations.length,
        externalSourceCount: reportData.externalSources.length,
      },
    };
  },
  (state) => ({
    reportData: {
      title: 'DocuMind Report (Partial)',
      query: state.userQuery,
      executiveSummary: state.answer || 'Report generation encountered an error.',
      keyFindings: [],
      citations: [],
      externalSources: [],
      generatedAt: new Date().toISOString(),
    },
  })
);
