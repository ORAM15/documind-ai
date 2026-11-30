/**
 * swagger.js — OpenAPI 3.0 specification for DocuMind AI.
 * Served at GET /api/docs (Swagger UI) in non-production mode.
 */

import swaggerJsdoc  from 'swagger-jsdoc';
import swaggerUi     from 'swagger-ui-express';
import { config }    from './env.js';

// ─── OpenAPI Spec Definition ──────────────────────────────────────────────────

const definition = {
  openapi: '3.0.0',
  info: {
    title:       'DocuMind AI API',
    version:     '2.0.0',
    description: `
**DocuMind AI** is a multi-agent PDF intelligence platform.  
Upload PDFs, extract text, ask questions with page-level citations,
and run autonomous agent workflows powered by LangGraph.js and Gemini.

## Authentication
Most endpoints require a **Bearer JWT** token obtained from \`POST /api/auth/login\`.
Pass it as:
\`\`\`
Authorization: Bearer <token>
\`\`\`
or via the \`jwt\` HttpOnly cookie set by the login endpoint.

## Rate Limits
| Scope | Limit |
|-------|-------|
| \`/api/auth/register\` & \`/api/auth/login\` | 10 req / 15 min |
| All other \`/api/\` routes | 200 req / 15 min |
| \`/api/ai/\` & \`/api/agents/\` | 30 req / 15 min |
    `.trim(),
    contact: {
      name: 'DocuMind AI',
    },
    license: {
      name: 'MIT',
    },
  },
  servers: [
    { url: 'http://localhost:5000', description: 'Development server' },
    { url: 'http://localhost:5000', description: 'Production server' },
  ],
  components: {
    securitySchemes: {
      BearerAuth: {
        type:         'http',
        scheme:       'bearer',
        bearerFormat: 'JWT',
        description:  'JWT token obtained from POST /api/auth/login',
      },
    },
    schemas: {
      // ── Shared primitives ─────────────────────────────────────────────────
      ErrorResponse: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: false },
          error:   { type: 'string',  example: 'Resource not found' },
        },
      },
      ValidationError: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: false },
          errors: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                field:   { type: 'string', example: 'email' },
                message: { type: 'string', example: 'Please provide a valid email' },
              },
            },
          },
        },
      },

      // ── User ──────────────────────────────────────────────────────────────
      User: {
        type: 'object',
        properties: {
          _id:       { type: 'string', example: '64b1234567890abcdef12345' },
          name:      { type: 'string', example: 'Alice Smith' },
          email:     { type: 'string', example: 'alice@example.com' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      AuthResponse: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: true },
          token:   { type: 'string',  example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' },
          user:    { $ref: '#/components/schemas/User' },
        },
      },

      // ── Document ──────────────────────────────────────────────────────────
      PageText: {
        type: 'object',
        properties: {
          pageNumber: { type: 'integer', example: 1 },
          text:       { type: 'string',  example: 'Introduction to machine learning...' },
          charCount:  { type: 'integer', example: 1543 },
        },
      },
      Document: {
        type: 'object',
        properties: {
          _id:              { type: 'string',  example: '64b1234567890abcdef12346' },
          userId:           { type: 'string',  example: '64b1234567890abcdef12345' },
          fileName:         { type: 'string',  example: 'a1b2c3d4-uuid.pdf' },
          originalName:     { type: 'string',  example: 'machine-learning-paper.pdf' },
          fileSize:         { type: 'integer', example: 1048576 },
          pageCount:        { type: 'integer', example: 42 },
          extractionStatus: { type: 'string',  enum: ['pending','processing','completed','failed'], example: 'completed' },
          indexStatus:      { type: 'string',  enum: ['pending','indexing','indexed','failed'],     example: 'indexed' },
          metadata: {
            type: 'object',
            properties: {
              title:    { type: 'string', example: 'Deep Learning Survey' },
              author:   { type: 'string', example: 'Jane Doe' },
              subject:  { type: 'string', example: 'Neural Networks' },
              keywords: { type: 'string', example: 'AI, ML, Deep Learning' },
              creator:  { type: 'string', example: 'LaTeX' },
            },
          },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },

      // ── AI / RAG ──────────────────────────────────────────────────────────
      Citation: {
        type: 'object',
        properties: {
          pageNumber: { type: 'integer', example: 7 },
          text:       { type: 'string',  example: 'Gradient descent minimises the loss function...' },
          score:      { type: 'number',  example: 0.92 },
        },
      },
      AskResponse: {
        type: 'object',
        properties: {
          success:    { type: 'boolean', example: true },
          answer:     { type: 'string',  example: 'Gradient descent is an optimisation algorithm...' },
          citations:  { type: 'array',   items: { $ref: '#/components/schemas/Citation' } },
          documentId: { type: 'string',  example: '64b1234567890abcdef12346' },
          question:   { type: 'string',  example: 'What is gradient descent?' },
          chunksUsed: { type: 'integer', example: 4 },
        },
      },

      // ── Agent Run ─────────────────────────────────────────────────────────
      AgentStep: {
        type: 'object',
        properties: {
          agent:     { type: 'string', example: 'retrieval' },
          status:    { type: 'string', enum: ['running','completed','failed','skipped'], example: 'completed' },
          startedAt: { type: 'string', format: 'date-time' },
          endedAt:   { type: 'string', format: 'date-time' },
          output:    { type: 'object', description: 'Agent-specific output payload' },
        },
      },
      AgentRun: {
        type: 'object',
        properties: {
          _id:        { type: 'string', example: '64b1234567890abcdef12347' },
          userId:     { type: 'string', example: '64b1234567890abcdef12345' },
          documentId: { type: 'string', example: '64b1234567890abcdef12346' },
          task:       { type: 'string', enum: ['qa','summarize','quiz','report'], example: 'quiz' },
          status:     { type: 'string', enum: ['running','completed','failed'], example: 'completed' },
          input:  {
            type: 'object',
            properties: {
              question:   { type: 'string' },
              numQuestions: { type: 'integer' },
            },
          },
          output: {
            type: 'object',
            description: 'Task result — varies by task type',
          },
          steps:     { type: 'array', items: { $ref: '#/components/schemas/AgentStep' } },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
    },
  },
  // Applied globally; individual routes can override
  security: [{ BearerAuth: [] }],

  // ── Route annotations are written as JSDoc @openapi in route files ──────────
  paths: {
    // ── Health ───────────────────────────────────────────────────────────────
    '/api/health': {
      get: {
        tags:        ['Health'],
        summary:     'Service health check',
        security:    [],
        operationId: 'healthCheck',
        responses: {
          200: {
            description: 'API is running',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success:     { type: 'boolean', example: true },
                    message:     { type: 'string',  example: 'DocuMind AI API is running' },
                    version:     { type: 'string',  example: '2.0.0' },
                    timestamp:   { type: 'string',  format: 'date-time' },
                    environment: { type: 'string',  example: 'development' },
                  },
                },
              },
            },
          },
        },
      },
    },

    // ── Auth ─────────────────────────────────────────────────────────────────
    '/api/auth/register': {
      post: {
        tags:        ['Authentication'],
        summary:     'Register a new user',
        security:    [],
        operationId: 'register',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['name', 'email', 'password', 'confirmPassword'],
                properties: {
                  name:            { type: 'string', minLength: 2, maxLength: 80, example: 'Alice Smith' },
                  email:           { type: 'string', format: 'email', example: 'alice@example.com' },
                  password:        { type: 'string', minLength: 8, example: 'MyP@ssw0rd' },
                  confirmPassword: { type: 'string', example: 'MyP@ssw0rd' },
                },
              },
            },
          },
        },
        responses: {
          201: { description: 'User registered', content: { 'application/json': { schema: { $ref: '#/components/schemas/AuthResponse' } } } },
          400: { description: 'Validation error or email taken', content: { 'application/json': { schema: { $ref: '#/components/schemas/ValidationError' } } } },
          429: { description: 'Too many registration attempts' },
        },
      },
    },
    '/api/auth/login': {
      post: {
        tags:        ['Authentication'],
        summary:     'Login and receive a JWT',
        security:    [],
        operationId: 'login',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['email', 'password'],
                properties: {
                  email:    { type: 'string', format: 'email', example: 'alice@example.com' },
                  password: { type: 'string', example: 'MyP@ssw0rd' },
                },
              },
            },
          },
        },
        responses: {
          200: { description: 'Login successful; JWT returned in body and HttpOnly cookie', content: { 'application/json': { schema: { $ref: '#/components/schemas/AuthResponse' } } } },
          400: { description: 'Validation error' },
          401: { description: 'Invalid credentials' },
          429: { description: 'Too many login attempts' },
        },
      },
    },
    '/api/auth/logout': {
      post: {
        tags:        ['Authentication'],
        summary:     'Logout and clear the JWT cookie',
        operationId: 'logout',
        responses: {
          200: { description: 'Logged out' },
        },
      },
    },
    '/api/auth/me': {
      get: {
        tags:        ['Authentication'],
        summary:     'Get current user profile',
        operationId: 'getMe',
        responses: {
          200: { description: 'Current user', content: { 'application/json': { schema: { type: 'object', properties: { success: { type: 'boolean' }, user: { $ref: '#/components/schemas/User' } } } } } },
          401: { description: 'Not authenticated' },
        },
      },
    },
    '/api/auth/update-profile': {
      patch: {
        tags:        ['Authentication'],
        summary:     'Update name or email',
        operationId: 'updateProfile',
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  name:  { type: 'string', minLength: 2, maxLength: 80 },
                  email: { type: 'string', format: 'email' },
                },
              },
            },
          },
        },
        responses: {
          200: { description: 'Profile updated' },
          400: { description: 'Validation error' },
          401: { description: 'Not authenticated' },
        },
      },
    },
    '/api/auth/change-password': {
      patch: {
        tags:        ['Authentication'],
        summary:     'Change password',
        operationId: 'changePassword',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['currentPassword', 'newPassword', 'confirmNewPassword'],
                properties: {
                  currentPassword:    { type: 'string' },
                  newPassword:        { type: 'string', minLength: 8 },
                  confirmNewPassword: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          200: { description: 'Password changed; new JWT issued' },
          400: { description: 'Validation error or wrong current password' },
          401: { description: 'Not authenticated' },
        },
      },
    },

    // ── Documents ─────────────────────────────────────────────────────────────
    '/api/documents': {
      get: {
        tags:        ['Documents'],
        summary:     'List documents belonging to authenticated user',
        operationId: 'listDocuments',
        parameters: [
          { name: 'page',  in: 'query', schema: { type: 'integer', default: 1 },   description: 'Page number' },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 },  description: 'Items per page (max 100)' },
          { name: 'status',in: 'query', schema: { type: 'string' },                description: 'Filter by extractionStatus' },
        ],
        responses: {
          200: {
            description: 'Paginated document list',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success:    { type: 'boolean' },
                    documents:  { type: 'array', items: { $ref: '#/components/schemas/Document' } },
                    total:      { type: 'integer' },
                    page:       { type: 'integer' },
                    totalPages: { type: 'integer' },
                  },
                },
              },
            },
          },
          401: { description: 'Not authenticated' },
        },
      },
      post: {
        tags:        ['Documents'],
        summary:     'Upload a single PDF (legacy endpoint)',
        operationId: 'uploadDocumentLegacy',
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                required: ['pdf'],
                properties: {
                  pdf: { type: 'string', format: 'binary', description: 'PDF file (max 50 MB)' },
                },
              },
            },
          },
        },
        responses: {
          201: { description: 'Document uploaded and text extracted', content: { 'application/json': { schema: { type: 'object', properties: { success: { type: 'boolean' }, document: { $ref: '#/components/schemas/Document' } } } } } },
          400: { description: 'Not a PDF or file too large' },
          401: { description: 'Not authenticated' },
        },
      },
    },
    '/api/documents/upload': {
      post: {
        tags:        ['Documents'],
        summary:     'Upload a single PDF',
        operationId: 'uploadDocument',
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                required: ['pdf'],
                properties: {
                  pdf: { type: 'string', format: 'binary', description: 'PDF file (max 50 MB)' },
                },
              },
            },
          },
        },
        responses: {
          201: { description: 'Document uploaded', content: { 'application/json': { schema: { type: 'object', properties: { success: { type: 'boolean' }, document: { $ref: '#/components/schemas/Document' } } } } } },
          400: { description: 'Not a PDF, corrupted file, or exceeds 50 MB limit' },
          401: { description: 'Not authenticated' },
        },
      },
    },
    '/api/documents/upload-multiple': {
      post: {
        tags:        ['Documents'],
        summary:     'Upload up to 10 PDFs at once',
        operationId: 'uploadMultipleDocuments',
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                required: ['pdfs'],
                properties: {
                  pdfs: {
                    type: 'array',
                    items: { type: 'string', format: 'binary' },
                    description: 'Up to 10 PDF files (each max 50 MB)',
                  },
                },
              },
            },
          },
        },
        responses: {
          201: { description: 'Documents uploaded' },
          400: { description: 'Invalid files' },
          401: { description: 'Not authenticated' },
        },
      },
    },
    '/api/documents/{id}': {
      get: {
        tags:        ['Documents'],
        summary:     'Get document metadata',
        operationId: 'getDocument',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' }, description: 'MongoDB document ID' }],
        responses: {
          200: { description: 'Document metadata', content: { 'application/json': { schema: { type: 'object', properties: { success: { type: 'boolean' }, document: { $ref: '#/components/schemas/Document' } } } } } },
          400: { description: 'Invalid ObjectId' },
          401: { description: 'Not authenticated' },
          404: { description: 'Document not found or not owned by user' },
        },
      },
      delete: {
        tags:        ['Documents'],
        summary:     'Delete a document and its file',
        operationId: 'deleteDocument',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: 'Document deleted' },
          401: { description: 'Not authenticated' },
          404: { description: 'Document not found' },
        },
      },
    },
    '/api/documents/{id}/text': {
      get: {
        tags:        ['Documents'],
        summary:     'Get full extracted text for a document',
        operationId: 'getDocumentText',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: {
            description: 'Extracted text with page-level breakdown',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success:   { type: 'boolean' },
                    pageCount: { type: 'integer' },
                    pages:     { type: 'array', items: { $ref: '#/components/schemas/PageText' } },
                  },
                },
              },
            },
          },
          401: { description: 'Not authenticated' },
          404: { description: 'Document not found' },
        },
      },
    },
    '/api/documents/{id}/pages/{pageNumber}': {
      get: {
        tags:        ['Documents'],
        summary:     'Get text for a single page',
        operationId: 'getDocumentPage',
        parameters: [
          { name: 'id',         in: 'path', required: true, schema: { type: 'string' } },
          { name: 'pageNumber', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } },
        ],
        responses: {
          200: { description: 'Page text', content: { 'application/json': { schema: { type: 'object', properties: { success: { type: 'boolean' }, page: { $ref: '#/components/schemas/PageText' } } } } } },
          400: { description: 'Invalid page number' },
          404: { description: 'Document or page not found' },
        },
      },
    },
    '/api/documents/{id}/index': {
      post: {
        tags:        ['Documents'],
        summary:     'Trigger RAG indexing (chunking + embedding)',
        operationId: 'indexDocument',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: 'Indexing started or completed' },
          401: { description: 'Not authenticated' },
          404: { description: 'Document not found' },
        },
      },
    },

    // ── AI / RAG ──────────────────────────────────────────────────────────────
    '/api/ai/ask': {
      post: {
        tags:        ['AI / RAG'],
        summary:     'Ask a question grounded in a PDF',
        description: 'Retrieves semantically relevant chunks from the indexed document and generates an answer with page citations using Gemini.',
        operationId: 'ask',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['question', 'documentId'],
                properties: {
                  question:   { type: 'string', minLength: 1, maxLength: 1000, example: 'What is gradient descent?' },
                  documentId: { type: 'string', example: '64b1234567890abcdef12346' },
                  topK:       { type: 'integer', minimum: 1, maximum: 20, default: 5, example: 5 },
                },
              },
            },
          },
        },
        responses: {
          200: { description: 'Answer with citations', content: { 'application/json': { schema: { $ref: '#/components/schemas/AskResponse' } } } },
          400: { description: 'Validation error' },
          401: { description: 'Not authenticated' },
          404: { description: 'Document not indexed or not found' },
          429: { description: 'AI rate limit exceeded (30 req / 15 min)' },
        },
      },
    },
    '/api/ai/search': {
      post: {
        tags:        ['AI / RAG'],
        summary:     'Semantic chunk search (no generation)',
        description: 'Returns relevant document chunks without generating an answer. Useful for inspecting retrieval quality.',
        operationId: 'search',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['query', 'documentId'],
                properties: {
                  query:      { type: 'string', example: 'What is backpropagation?' },
                  documentId: { type: 'string', example: '64b1234567890abcdef12346' },
                  topK:       { type: 'integer', minimum: 1, maximum: 20, default: 5 },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: 'Matching chunks',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    chunks:  { type: 'array', items: { $ref: '#/components/schemas/Citation' } },
                    total:   { type: 'integer' },
                  },
                },
              },
            },
          },
          401: { description: 'Not authenticated' },
          429: { description: 'AI rate limit exceeded' },
        },
      },
    },

    // ── Agents ────────────────────────────────────────────────────────────────
    '/api/agents/run': {
      post: {
        tags:        ['Agents'],
        summary:     'Run a multi-agent workflow',
        description: `Executes the LangGraph.js 9-agent pipeline for one of the following tasks:
- **qa** — RAG-based question answering with citations
- **summarize** — Structured PDF summary (executive, key points, conclusions)
- **quiz** — Multiple-choice question generation
- **report** — Comprehensive analytical report`,
        operationId: 'runWorkflow',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['documentId', 'task'],
                properties: {
                  documentId:   { type: 'string', example: '64b1234567890abcdef12346' },
                  task:         { type: 'string', enum: ['qa', 'summarize', 'quiz', 'report'], example: 'quiz' },
                  question:     { type: 'string', description: 'Required for task=qa', example: 'Explain the main findings.' },
                  numQuestions: { type: 'integer', minimum: 1, maximum: 20, description: 'Number of MCQs for task=quiz', example: 5 },
                  options:      { type: 'object', description: 'Additional task-specific options' },
                },
              },
            },
          },
        },
        responses: {
          200: { description: 'Workflow completed', content: { 'application/json': { schema: { type: 'object', properties: { success: { type: 'boolean' }, run: { $ref: '#/components/schemas/AgentRun' } } } } } },
          400: { description: 'Validation error' },
          401: { description: 'Not authenticated' },
          404: { description: 'Document not found' },
          429: { description: 'AI rate limit exceeded' },
        },
      },
    },
    '/api/agents/runs': {
      get: {
        tags:        ['Agents'],
        summary:     'List agent runs for the current user',
        operationId: 'listRuns',
        parameters: [
          { name: 'page',       in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'limit',      in: 'query', schema: { type: 'integer', default: 20 } },
          { name: 'task',       in: 'query', schema: { type: 'string', enum: ['qa','summarize','quiz','report'] } },
          { name: 'documentId', in: 'query', schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'Paginated agent run list', content: { 'application/json': { schema: { type: 'object', properties: { success: { type: 'boolean' }, runs: { type: 'array', items: { $ref: '#/components/schemas/AgentRun' } }, total: { type: 'integer' } } } } } },
          401: { description: 'Not authenticated' },
        },
      },
    },
    '/api/agents/runs/{runId}': {
      get: {
        tags:        ['Agents'],
        summary:     'Get a specific agent run by ID',
        operationId: 'getRunById',
        parameters: [{ name: 'runId', in: 'path', required: true, schema: { type: 'string' }, description: 'AgentRun MongoDB ID' }],
        responses: {
          200: { description: 'Agent run detail', content: { 'application/json': { schema: { type: 'object', properties: { success: { type: 'boolean' }, run: { $ref: '#/components/schemas/AgentRun' } } } } } },
          401: { description: 'Not authenticated' },
          404: { description: 'Run not found or not owned by user' },
        },
      },
    },

    // ── Conversations ─────────────────────────────────────────────────────────
    '/api/conversations': {
      get: {
        tags:        ['Conversations'],
        summary:     'List conversations for the authenticated user',
        operationId: 'listConversations',
        responses: {
          200: { description: 'Conversation list' },
          401: { description: 'Not authenticated' },
        },
      },
      post: {
        tags:        ['Conversations'],
        summary:     'Create a new conversation',
        operationId: 'createConversation',
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  documentId: { type: 'string', example: '64b1234567890abcdef12346' },
                  title:      { type: 'string', maxLength: 200, example: 'Paper Q&A' },
                },
              },
            },
          },
        },
        responses: {
          201: { description: 'Conversation created' },
          400: { description: 'Validation error' },
          401: { description: 'Not authenticated' },
        },
      },
    },
    '/api/conversations/{id}': {
      get: {
        tags:        ['Conversations'],
        summary:     'Get conversation by ID',
        operationId: 'getConversation',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: 'Conversation detail' },
          401: { description: 'Not authenticated' },
          404: { description: 'Conversation not found' },
        },
      },
      patch: {
        tags:        ['Conversations'],
        summary:     'Update conversation title or archive state',
        operationId: 'updateConversation',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  title:      { type: 'string', minLength: 1, maxLength: 200 },
                  isArchived: { type: 'boolean' },
                },
              },
            },
          },
        },
        responses: {
          200: { description: 'Conversation updated' },
          401: { description: 'Not authenticated' },
          404: { description: 'Conversation not found' },
        },
      },
      delete: {
        tags:        ['Conversations'],
        summary:     'Delete conversation and its messages',
        operationId: 'deleteConversation',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: 'Conversation deleted' },
          401: { description: 'Not authenticated' },
          404: { description: 'Conversation not found' },
        },
      },
    },
    '/api/conversations/{id}/messages': {
      get: {
        tags:        ['Conversations'],
        summary:     'Get messages for a conversation',
        operationId: 'getMessages',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: 'Messages list' },
          401: { description: 'Not authenticated' },
          404: { description: 'Conversation not found' },
        },
      },
    },
  },
};

// ─── Build the OpenAPI spec ───────────────────────────────────────────────────
const spec = swaggerJsdoc({ definition, apis: [] }); // paths defined above

// ─── Swagger UI options ───────────────────────────────────────────────────────
const uiOptions = {
  customSiteTitle: 'DocuMind AI — API Docs',
  customCss: `
    .topbar-wrapper img { content: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Ctext y='.9em' font-size='90'%3E📄%3C/text%3E%3C/svg%3E"); }
    .swagger-ui .topbar { background: #0f172a; }
  `,
  swaggerOptions: {
    persistAuthorization: true,
    displayRequestDuration: true,
    filter: true,
  },
};

/**
 * mountSwagger(app) — mounts GET /api/docs (UI) and GET /api/docs.json (raw spec).
 * Call this AFTER all routes in app.js.
 */
export function mountSwagger(app) {
  if (config.nodeEnv === 'production' && process.env.ENABLE_SWAGGER !== 'true') {
    return;
  }

  // Raw OpenAPI JSON
  app.get('/api/docs.json', (_req, res) => res.json(spec));

  // Swagger UI
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(spec, uiOptions));

  if (config.nodeEnv !== 'production') {
    console.log('📚 Swagger UI: http://localhost:5000/api/docs');
  }
}
