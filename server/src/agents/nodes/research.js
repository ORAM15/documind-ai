/**
 * research.js — Research Agent
 *
 * Uses Tavily web search (`tavily.service.js`) when external information
 * beyond the uploaded PDF is required.
 */

import { searchWeb } from '../../services/tavily.service.js';
import { createAgentNode } from './nodeHelper.js';

export const _overrides = {};

export const researchNode = createAgentNode(
  'research',
  async (state) => {
    if (_overrides.research) {
      return _overrides.research(state);
    }

    const query = state.researchQuery || state.userQuery;
    const { results, configured, warning } = await searchWeb(query, {
      maxResults: 5,
      searchDepth: 'basic',
    });

    const updates = {
      researchFindings: results,
      _outputSnapshot: {
        query,
        configured,
        resultCount: results.length,
      },
    };

    if (warning) {
      updates.errors = [
        {
          agentName: 'research',
          message: warning,
          timestamp: new Date(),
        },
      ];
    }

    return updates;
  },
  () => ({
    researchFindings: [],
  })
);
