import mongoose from 'mongoose';

/**
 * AgentRun — records a single execution of the LangGraph agent workflow.
 * Provides auditability, progress tracking (via WebSocket), and debugging.
 */

// Individual node execution log
const agentLogSchema = new mongoose.Schema(
  {
    agentName: {
      type: String,
      required: true,
      enum: [
        'orchestrator',
        'documentAnalysis',
        'retrieval',
        'research',
        'verification',
        'summarization',
        'questionGeneration',
        'answerGeneration',
        'report',
      ],
    },
    status: {
      type: String,
      enum: ['started', 'completed', 'failed', 'retrying', 'skipped'],
      required: true,
    },
    startedAt:   { type: Date },
    completedAt: { type: Date },
    durationMs:  { type: Number },
    tokensUsed:  { type: Number, default: 0 },
    retryCount:  { type: Number, default: 0 },
    error:       { type: String, default: null },
    // Redacted input/output snapshots for debugging (not full state)
    inputSnapshot:  { type: mongoose.Schema.Types.Mixed },
    outputSnapshot: { type: mongoose.Schema.Types.Mixed },
  },
  { _id: false }
);

const agentRunSchema = new mongoose.Schema(
  {
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Conversation',
      default: null,
      index: true,
    },

    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },

    documentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Document',
      default: null,
    },

    // The user query that triggered this run
    userQuery: {
      type: String,
      required: true,
      maxlength: [4000, 'Query too long'],
    },

    status: {
      type: String,
      enum: ['queued', 'running', 'completed', 'failed', 'cancelled'],
      default: 'queued',
      index: true,
    },

    // Requested task type
    taskType: {
      type: String,
      enum: ['auto', 'qa', 'summary', 'quiz', 'report', 'research'],
      default: 'auto',
    },

    // Execution plan from the Orchestrator agent
    executionPlan: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },

    // Final aggregated output
    result: {
      intent:               { type: String, default: null },
      answer:               { type: String, default: null },
      sourcePages:          { type: [Number], default: [] },
      summary:              { type: mongoose.Schema.Types.Mixed, default: null },
      quizQuestions:        { type: [mongoose.Schema.Types.Mixed], default: [] },
      reportData:           { type: mongoose.Schema.Types.Mixed, default: null },
      researchFindings:     { type: [mongoose.Schema.Types.Mixed], default: [] },
      verificationStatus:   { type: String, default: 'pending' },
      verificationFeedback: { type: String, default: '' },
      confidenceScore:      { type: Number, default: 0 },
    },

    iterationCount: { type: Number, default: 0 },

    // Per-node execution logs
    agentLogs: [agentLogSchema],

    // Accumulated errors from retries / failures
    errors: [
      {
        agentName: String,
        message: String,
        timestamp: Date,
      },
    ],

    // Totals
    totalTokensUsed: { type: Number, default: 0 },
    totalDurationMs: { type: Number, default: 0 },
    retryCount:      { type: Number, default: 0 },

    startedAt:   { type: Date },
    completedAt: { type: Date },
  },
  {
    timestamps: true,
  }
);

// ─── Indexes ─────────────────────────────────────────────────────────────────
agentRunSchema.index({ conversationId: 1, createdAt: -1 });
agentRunSchema.index({ userId: 1, status: 1 });

export const AgentRun = mongoose.model('AgentRun', agentRunSchema);
