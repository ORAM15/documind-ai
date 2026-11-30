/**
 * documentAnalysis.js — Document Analysis Agent
 *
 * Inspects the uploaded PDF's MongoDB Document record (metadata, pageCount,
 * extractedPages) to verify readiness and identify relevant sections/pages
 * matching the user's query.
 */

import { Document } from '../../models/Document.js';
import { AppError } from '../../utils/AppError.js';
import { createAgentNode } from './nodeHelper.js';

export const _overrides = {};

export const documentAnalysisNode = createAgentNode(
  'documentAnalysis',
  async (state) => {
    if (_overrides.documentAnalysis) {
      return _overrides.documentAnalysis(state);
    }

    const { documentId, userId, userQuery } = state;

    const doc = await Document.findOne({ _id: documentId, userId })
      .select('originalName pageCount metadata extractionStatus chunkCount extractedPages')
      .lean();

    if (!doc) {
      throw new AppError('Document not found or access denied', 404);
    }

    if (doc.extractionStatus !== 'extracted') {
      throw new AppError(
        `Document is not ready for analysis (extractionStatus: ${doc.extractionStatus})`,
        422
      );
    }

    const pages = doc.extractedPages || [];
    const keywords = (userQuery || '')
      .toLowerCase()
      .split(/\W+/)
      .filter((w) => w.length > 3);

    // Score each page by keyword overlap to identify relevant sections
    const relevantSections = pages
      .map((p) => {
        const text = p.text || '';
        const lower = text.toLowerCase();
        const hits = keywords.reduce((acc, kw) => (lower.includes(kw) ? acc + 1 : acc), 0);
        return {
          pageNumber: p.pageNumber,
          relevanceScore: hits,
          preview: text.slice(0, 180).trim(),
        };
      })
      .filter((s) => s.preview.length > 0)
      .sort((a, b) => b.relevanceScore - a.relevanceScore)
      .slice(0, 5);

    const documentMetadata = {
      documentId: doc._id.toString(),
      filename: doc.originalName,
      title: doc.metadata?.title || doc.originalName || 'Untitled PDF',
      author: doc.metadata?.author || '',
      pageCount: doc.pageCount || pages.length || 0,
      chunkCount: doc.chunkCount || 0,
    };

    return {
      documentMetadata,
      relevantSections,
      _outputSnapshot: {
        title: documentMetadata.title,
        pageCount: documentMetadata.pageCount,
        relevantPages: relevantSections.map((s) => s.pageNumber),
      },
    };
  }
);
