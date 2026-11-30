/**
 * gemini.service.js — Shared Google Gemini LLM client for multi-agent nodes.
 *
 * Provides text generation and structured JSON generation with:
 *   - Lazy client initialization (reads GEMINI_API_KEY from env)
 *   - Automatic markdown code-fence stripping for JSON responses
 *   - `_overrides` hook for deterministic unit/integration testing
 *   - Clean AppError wrapping on API failures
 */

import { GoogleGenerativeAI } from '@google/generative-ai';
import { config } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';

export const _overrides = {};

let _genAI = null;

const getGenAI = () => {
  if (_genAI) return _genAI;
  const key = process.env.GEMINI_API_KEY || config.geminiApiKey;
  if (!key) {
    throw new AppError('GEMINI_API_KEY is not configured.', 500);
  }
  _genAI = new GoogleGenerativeAI(key);
  return _genAI;
};

/**
 * Generate plain text from Gemini.
 *
 * @param {object} params
 * @param {string} params.systemInstruction
 * @param {string} params.prompt
 * @param {number} [params.temperature=0.2]
 * @param {number} [params.maxOutputTokens=2048]
 * @returns {Promise<{ text: string, tokensUsed: number }>}
 */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const isTransientGeminiError = (err) => {
  const msg = err?.message || '';
  return err?.status === 503 || msg.includes('503') || msg.includes('high demand') || msg.includes('UNAVAILABLE');
};

export const generateText = async ({
  systemInstruction,
  prompt,
  temperature = 0.2,
  maxOutputTokens = 2048,
}) => {
  if (_overrides.generateText) {
    return _overrides.generateText({ systemInstruction, prompt, temperature, maxOutputTokens });
  }

  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const modelName = process.env.GEMINI_CHAT_MODEL || config.geminiChatModel || 'gemini-flash-lite-latest';
      const model = getGenAI().getGenerativeModel({
        model: modelName,
        ...(systemInstruction ? { systemInstruction } : {}),
      });

      const result = await model.generateContent({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature, maxOutputTokens },
      });

      const response = result.response;
      const text = response.text()?.trim() || '';
      const tokensUsed = response.usageMetadata?.totalTokenCount || 0;

      return { text, tokensUsed };
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (isTransientGeminiError(err) && attempt < maxAttempts) {
        logger.warn(`Gemini transient 503 (attempt ${attempt}/${maxAttempts}), retrying...`);
        await sleep(600 * attempt);
        continue;
      }
      logger.error('Gemini generateText failed', { error: err.message });
      if (err?.status === 429 || err?.message?.includes('429')) {
        throw new AppError('Gemini API rate limit exceeded. Please try again later.', 429);
      }
      throw new AppError(`Gemini generation failed: ${err.message}`, 502);
    }
  }
};

/**
 * Parse JSON safely from an LLM output (handles ```json fences).
 */
const parseJsonResponse = (rawText) => {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    // Attempt to extract first JSON object or array
    const objMatch = cleaned.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
    if (objMatch) {
      return JSON.parse(objMatch[1]);
    }
    throw new Error('Model did not return valid JSON');
  }
};

/**
 * Generate structured JSON from Gemini.
 *
 * @param {object} params
 * @param {string} params.systemInstruction
 * @param {string} params.prompt
 * @param {number} [params.temperature=0.1]
 * @param {number} [params.maxOutputTokens=2048]
 * @returns {Promise<{ data: any, tokensUsed: number }>}
 */
export const generateJson = async ({
  systemInstruction,
  prompt,
  temperature = 0.1,
  maxOutputTokens = 2048,
}) => {
  if (_overrides.generateJson) {
    return _overrides.generateJson({ systemInstruction, prompt, temperature, maxOutputTokens });
  }

  const { text, tokensUsed } = await generateText({
    systemInstruction: `${systemInstruction}\n\nRespond ONLY with valid JSON. No markdown prose outside the JSON.`,
    prompt,
    temperature,
    maxOutputTokens,
  });

  try {
    const data = parseJsonResponse(text);
    return { data, tokensUsed };
  } catch (err) {
    logger.warn('Failed to parse Gemini JSON output', { error: err.message, preview: text.slice(0, 200) });
    throw new AppError('Failed to parse structured JSON from Gemini response', 502);
  }
};
