/**
 * tavily.service.js — Web search service using Tavily (@tavily/core).
 *
 * Used by the Research Agent when external knowledge beyond the PDF is required.
 * Gracefully degrades if TAVILY_API_KEY is missing (returns empty results + warning).
 */

import { tavily } from '@tavily/core';
import { config } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';

export const _overrides = {};

let _client = null;

const getClient = () => {
  if (_client) return _client;
  const apiKey = process.env.TAVILY_API_KEY || config.tavilyApiKey;
  if (!apiKey || apiKey === 'tvly-your-tavily-api-key') {
    return null;
  }
  _client = tavily({ apiKey });
  return _client;
};

/**
 * Search the web via Tavily.
 *
 * @param {string} query
 * @param {object} [options]
 * @param {number} [options.maxResults=5]
 * @param {'basic'|'advanced'} [options.searchDepth='basic']
 * @returns {Promise<{ results: Array<{ title: string, url: string, content: string, score: number }>, configured: boolean, warning?: string }>}
 */
export const searchWeb = async (query, { maxResults = 5, searchDepth = 'basic' } = {}) => {
  if (_overrides.searchWeb) {
    return _overrides.searchWeb(query, { maxResults, searchDepth });
  }

  if (!query?.trim()) {
    throw new AppError('Research query cannot be empty', 400);
  }

  const client = getClient();
  if (!client) {
    logger.warn('Tavily search skipped — TAVILY_API_KEY is not configured');
    return {
      results: [],
      configured: false,
      warning: 'TAVILY_API_KEY is not configured; external web search was skipped.',
    };
  }

  try {
    const response = await client.search(query.trim(), {
      maxResults,
      searchDepth,
    });

    const results = (response?.results || []).map((r) => ({
      title: r.title || 'Untitled',
      url: r.url || '',
      content: r.content || '',
      score: typeof r.score === 'number' ? r.score : 0,
    }));

    logger.info('Tavily web search complete', { query, resultCount: results.length });
    return { results, configured: true };
  } catch (err) {
    logger.error('Tavily search failed', { query, error: err.message });
    throw new AppError(`External research failed: ${err.message}`, 502);
  }
};
