import { Router } from 'express';
import { body, param } from 'express-validator';
import { protect } from '../middleware/auth.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import * as conversationController from '../controllers/conversation.controller.js';

const router = Router();

const mongoIdParam = (name) =>
  param(name).isMongoId().withMessage(`${name} must be a valid MongoDB ObjectId`);

const createConversationValidation = [
  body('documentId').optional().isMongoId().withMessage('documentId must be a valid MongoDB ObjectId'),
  body('title').optional().trim().isLength({ max: 200 }).withMessage('Title cannot exceed 200 characters'),
];

const updateConversationValidation = [
  body('title').optional().trim().isLength({ min: 1, max: 200 }),
  body('isArchived').optional().isBoolean(),
];

// All conversation routes require authentication
router.use(protect);

router.get('/',    asyncHandler(conversationController.listConversations));
router.post('/',   createConversationValidation, validate, asyncHandler(conversationController.createConversation));

router.get('/:id',         [mongoIdParam('id')], validate, asyncHandler(conversationController.getConversation));
router.patch('/:id',       [mongoIdParam('id'), ...updateConversationValidation], validate, asyncHandler(conversationController.updateConversation));
router.delete('/:id',      [mongoIdParam('id')], validate, asyncHandler(conversationController.deleteConversation));
router.get('/:id/messages',[mongoIdParam('id')], validate, asyncHandler(conversationController.getMessages));

export default router;
