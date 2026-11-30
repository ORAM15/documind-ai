/**
 * agent.routes.js — Multi-Agent workflow routes (/api/agents)
 * All routes require authentication.
 */

import { Router } from 'express';
import { protect } from '../middleware/auth.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import { aiLimiter } from '../middleware/rateLimiter.middleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import {
  runWorkflow,
  listRuns,
  getRunById,
  runWorkflowValidation,
  runIdValidation,
  listRunsValidation,
} from '../controllers/agent.controller.js';

const router = Router();

router.use(protect);

router.post(
  '/run',
  aiLimiter,
  runWorkflowValidation,
  validate,
  asyncHandler(runWorkflow)
);

router.get(
  '/runs',
  listRunsValidation,
  validate,
  asyncHandler(listRuns)
);

router.get(
  '/runs/:runId',
  runIdValidation,
  validate,
  asyncHandler(getRunById)
);

export default router;
