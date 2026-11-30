/**
 * rag.service.js — Retrieval-Augmented Generation: answer questions from PDF context.
 *
 * Workflow:
 *   1. Retrieve top-K relevant chunks from vector store
 *   2. Build a grounded context string
 *   3. Send context + question to Gemini (gemini-1.5-flash)
 *   4. Return structured answer with page references
 *
 * Design guarantees:
 *   - Never fabricates — instructs model to say "I don't know" if evidence is absent
 *   - Includes page references for every claim
 *   - Never sends the full PDF — only retrieved chunks
 *   - Supports optional conversation history for follow-up questions
 *
 * Required env:
 *   GEMINI_API_KEY      — Google AI Studio API key
 *   GEMINI_CHAT_MODEL   — (optional, default: gemini-1.5-flash)
 */

import { GoogleGenerativeAI } from '@google/generative-ai';
import { retrieveRelevantChunks } from './retrieval.service.js';
import { AppError } from '../utils/AppError.js';
import { logger }   from '../utils/logger.js';

// ─── Config ───────────────────────────────────────────────────────────────────

const CHAT_MODEL = process.env.GEMINI_CHAT_MODEL || 'gemini-flash-lite-latest';

// ─── Test overrides ───────────────────────────────────────────────────────────
export const _overrides = {};

// ─── Client (lazy) ────────────────────────────────────────────────────────────

let _genAI = null;

const getGenAI = () => {
  if (_genAI) return _genAI;
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new AppError('GEMINI_API_KEY is not configured.', 500);
  _genAI = new GoogleGenerativeAI(key);
  return _genAI;
};

// ─── Prompt builders ──────────────────────────────────────────────────────────

/**
 * Build the grounded system prompt.
 * The model is explicitly instructed:
 *  - only use the provided context
 *  - cite page numbers
 *  - admit when it doesn't know
 */
const buildSystemPrompt = (documentTitle) => `
You are a document analysis assistant for DocuMind AI.
You are answering questions about the document: "${documentTitle || 'the uploaded PDF'}".

RULES — follow these exactly:
1. Answer ONLY using information from the CONTEXT provided below.
2. If the context does not contain enough information, say:
   "I could not find sufficient information in the document to answer this question."
3. Always cite the page number(s) where you found the answer, using the format: [Page X].
4. Keep answers concise and factual.
5. Never invent, speculate, or add information not present in the context.
6. If the user's question is ambiguous, state your interpretation before answering.
`.trim();

/**
 * Build the user message that includes context + question.
 */
const buildUserMessage = (chunks, question) => {
  if (chunks.length === 0) {
    return `CONTEXT:\n(No relevant passages found)\n\nQUESTION:\n${question}`;
  }

  const contextLines = chunks.map((c, i) =>
    `[Passage ${i + 1} — Page ${c.pageNumber}]\n${c.text}`
  );

  return `CONTEXT:\n${contextLines.join('\n\n')}\n\nQUESTION:\n${question}`;
};

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * @typedef {object} RagAnswer
 * @property {string}   answer        Generated answer text
 * @property {number[]} sourcePages   Unique page numbers cited
 * @property {Array}    chunks        Raw retrieved chunks (for transparency)
 * @property {boolean}  hasEvidence   Whether any context was found
 */

/**
 * Answer a question grounded in a specific document's content.
 *
 * @param {object}   params
 * @param {string}   params.question       The user's question
 * @param {string}   params.documentId     Target document
 * @param {string}   params.userId         For ownership check
 * @param {string}   [params.documentTitle] For the system prompt
 * @param {number}   [params.topK=5]       Chunks to retrieve
 * @param {Array}    [params.history]      Conversation history [{role, parts}]
 * @returns {Promise<RagAnswer>}
 */
export const askDocument = async ({
  question,
  documentId,
  userId,
  documentTitle = '',
  topK = 5,
  history = [],
}) => {
  if (!question?.trim()) throw new AppError('Question cannot be empty', 400);

  // Allow test override
  if (_overrides.askDocument) return _overrides.askDocument({ question, documentId, userId, documentTitle, topK, history });

  // 1. Retrieve relevant chunks
  let chunks = [];
  try {
    chunks = await retrieveRelevantChunks(question, documentId, userId, topK);
  } catch (err) {
    if (err instanceof AppError && err.statusCode === 422) throw err;
    logger.error('Chunk retrieval failed', { error: err.message, documentId });
    throw new AppError(`Failed to retrieve context: ${err.message}`, 502);
  }

  const hasEvidence = chunks.length > 0;

  // 2. Build prompts
  const systemPrompt  = buildSystemPrompt(documentTitle);
  const userMessage   = buildUserMessage(chunks, question.trim());

  // 3. Call Gemini (with retry on transient 503 high-demand responses)
  let answer;
  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const genAI = getGenAI();
      const model = genAI.getGenerativeModel({
        model: CHAT_MODEL,
        systemInstruction: systemPrompt,
      });

      // Build chat with optional history (for follow-up questions)
      const chat = model.startChat({
        history: history.map((h) => ({
          role:  h.role,
          parts: [{ text: h.content }],
        })),
      });

      const result = await chat.sendMessage(userMessage);
      answer = result.response.text();
      break;
    } catch (err) {
      if (err instanceof AppError) throw err;
      const msg = err?.message || '';
      const transient = err?.status === 503 || msg.includes('503') || msg.includes('high demand');
      if (transient && attempt < maxAttempts) {
        logger.warn(`RAG Gemini transient 503 (attempt ${attempt}/${maxAttempts}), retrying...`);
        await new Promise((r) => setTimeout(r, 600 * attempt));
        continue;
      }
      logger.error('Gemini generation failed', { error: err.message });
      throw new AppError(`Answer generation failed: ${err.message}`, 502);
    }
  }

  // 4. Extract cited page numbers from chunks
  const sourcePages = [...new Set(chunks.map((c) => c.pageNumber))].sort((a, b) => a - b);

  logger.info('RAG answer generated', {
    documentId,
    chunkCount: chunks.length,
    sourcePages,
  });

  return { answer, sourcePages, chunks, hasEvidence };
};
