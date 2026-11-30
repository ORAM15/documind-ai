/**
 * ai.routes.js — AI / RAG endpoint routes.
 *
 * All routes require authentication.
 *
 * POST /api/ai/ask    — answer a question grounded in a PDF
 * POST /api/ai/search — semantic chunk search (no generation)
 */

import { Router } from 'express';
import { protect }   from '../middleware/auth.middleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import {
  ask,
  search,
  askValidation,
  searchValidation,
} from '../controllers/ai.controller.js';
import { validate } from '../middleware/validate.middleware.js';

const router = Router();

router.use(protect);

router.post('/ask',    askValidation,    validate, asyncHandler(ask));
router.post('/search', searchValidation, validate, asyncHandler(search));

export default router;
