import { Conversation } from '../models/Conversation.js';
import { Message } from '../models/Message.js';
import { Document } from '../models/Document.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';

const findOwnedConversation = async (convId, userId) => {
  const conv = await Conversation.findOne({ _id: convId, userId });
  if (!conv) throw new AppError('Conversation not found', 404);
  return conv;
};

/**
 * @route   GET /api/conversations
 * @access  Private
 */
export const listConversations = async (req, res) => {
  const page  = Math.max(1, parseInt(req.query.page, 10)  || 1);
  const limit = Math.min(50, parseInt(req.query.limit, 10) || 20);
  const skip  = (page - 1) * limit;

  const filter = { userId: req.user._id, isArchived: false };
  if (req.query.documentId) filter.documentId = req.query.documentId;

  const [conversations, total] = await Promise.all([
    Conversation.find(filter)
      .sort({ updatedAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('documentId', 'originalName status'),
    Conversation.countDocuments(filter),
  ]);

  return ApiResponse.success(res, {
    conversations,
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  });
};

/**
 * @route   POST /api/conversations
 * @access  Private
 * Body: { documentId?, title? }
 */
export const createConversation = async (req, res) => {
  const { documentId, title } = req.body;

  // If a documentId is provided, verify ownership
  if (documentId) {
    const doc = await Document.findOne({ _id: documentId, userId: req.user._id });
    if (!doc) throw new AppError('Document not found', 404);
  }

  const conv = await Conversation.create({
    userId: req.user._id,
    documentId: documentId || null,
    title: title || 'New Conversation',
  });

  logger.info('Conversation created', { conversationId: conv._id, userId: req.user._id });

  return ApiResponse.created(res, { conversation: conv }, 'Conversation created');
};

/**
 * @route   GET /api/conversations/:id
 * @access  Private (owner only)
 */
export const getConversation = async (req, res) => {
  const conv = await findOwnedConversation(req.params.id, req.user._id);
  await conv.populate('documentId', 'originalName status metadata');
  return ApiResponse.success(res, { conversation: conv });
};

/**
 * @route   PATCH /api/conversations/:id
 * @access  Private (owner only)
 * Body: { title?, isArchived? }
 */
export const updateConversation = async (req, res) => {
  const conv = await findOwnedConversation(req.params.id, req.user._id);

  const allowedUpdates = ['title', 'isArchived'];
  allowedUpdates.forEach((field) => {
    if (req.body[field] !== undefined) conv[field] = req.body[field];
  });

  await conv.save();
  return ApiResponse.success(res, { conversation: conv }, 'Conversation updated');
};

/**
 * @route   DELETE /api/conversations/:id
 * @access  Private (owner only)
 */
export const deleteConversation = async (req, res) => {
  const conv = await findOwnedConversation(req.params.id, req.user._id);

  // Cascade delete messages
  await Promise.all([
    Conversation.deleteOne({ _id: conv._id }),
    Message.deleteMany({ conversationId: conv._id }),
  ]);

  logger.info('Conversation deleted', { conversationId: conv._id, userId: req.user._id });
  return ApiResponse.success(res, {}, 'Conversation deleted');
};

/**
 * @route   GET /api/conversations/:id/messages
 * @access  Private (owner only)
 */
export const getMessages = async (req, res) => {
  await findOwnedConversation(req.params.id, req.user._id); // ownership check

  const page  = Math.max(1, parseInt(req.query.page, 10)  || 1);
  const limit = Math.min(100, parseInt(req.query.limit, 10) || 50);
  const skip  = (page - 1) * limit;

  const [messages, total] = await Promise.all([
    Message.find({ conversationId: req.params.id })
      .sort({ createdAt: 1 })
      .skip(skip)
      .limit(limit),
    Message.countDocuments({ conversationId: req.params.id }),
  ]);

  return ApiResponse.success(res, {
    messages,
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  });
};
