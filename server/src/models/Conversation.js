import mongoose from 'mongoose';

/**
 * Conversation — a chat session tied to a User and optionally a Document.
 * Messages live in a separate Message collection for scalability.
 */
const conversationSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },

    // The PDF being discussed (optional — a user could have a general chat)
    documentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Document',
      default: null,
      index: true,
    },

    title: {
      type: String,
      trim: true,
      maxlength: [200, 'Title cannot exceed 200 characters'],
      default: 'New Conversation',
    },

    // Quick stats — updated after each message exchange
    messageCount: {
      type: Number,
      default: 0,
      min: 0,
    },

    // ID of the last AgentRun so the UI can poll progress
    lastAgentRunId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'AgentRun',
      default: null,
    },

    isArchived: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
  }
);

// ─── Indexes ─────────────────────────────────────────────────────────────────
conversationSchema.index({ userId: 1, createdAt: -1 });
conversationSchema.index({ userId: 1, documentId: 1 });

export const Conversation = mongoose.model('Conversation', conversationSchema);
