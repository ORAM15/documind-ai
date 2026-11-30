import mongoose from 'mongoose';

/**
 * Message — a single turn in a Conversation.
 * role: 'user'      — text typed by the human
 * role: 'assistant' — final answer produced by the agent graph
 * role: 'system'    — internal instructions / context (never shown in UI)
 */
const messageSchema = new mongoose.Schema(
  {
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Conversation',
      required: true,
      index: true,
    },

    // Denormalised for ownership checks without an extra JOIN
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },

    role: {
      type: String,
      enum: ['user', 'assistant', 'system'],
      required: true,
    },

    content: {
      type: String,
      required: [true, 'Message content is required'],
      maxlength: [32000, 'Message too long'],
    },

    // Populated on 'assistant' messages — sources used to generate the answer
    sources: [
      {
        chunkId:    { type: mongoose.Schema.Types.ObjectId, ref: 'Chunk' },
        documentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Document' },
        pageNumber: { type: Number },
        excerpt:    { type: String },
        score:      { type: Number }, // retrieval relevance score
      },
    ],

    // Token usage for the agent run that produced this message
    tokenUsage: {
      prompt:     { type: Number, default: 0 },
      completion: { type: Number, default: 0 },
      total:      { type: Number, default: 0 },
    },

    // The AgentRun that produced this message (assistant only)
    agentRunId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'AgentRun',
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// ─── Indexes ─────────────────────────────────────────────────────────────────
messageSchema.index({ conversationId: 1, createdAt: 1 });

export const Message = mongoose.model('Message', messageSchema);
