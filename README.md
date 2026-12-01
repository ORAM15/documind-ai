# 🧠 DocuMind AI

**Live website: https://documind-ai-taupe-chi.vercel.app**

> Autonomous Multi-Agent PDF Intelligence & Research Platform

DocuMind AI is a MERN-stack application that uses a graph of specialized LLM agents (built with LangGraph.js) to ingest PDF documents, perform deep analysis, conduct external research, generate quizzes, verify outputs, and produce structured reports — all autonomously.

---

## ✨ Features (Planned)

- **PDF Upload & Processing** — Upload PDFs, extract text/tables/images, chunk for semantic search
- **Multi-Agent Orchestration** — 9 specialized agents coordinated via LangGraph.js state graph
- **RAG Pipeline** — Hybrid vector + keyword search with re-ranking using MongoDB Atlas Vector Search
- **Deep Analysis** — LLM-powered document analysis with confidence scoring
- **Research Augmentation** — External web search to augment document context
- **Quiz Generation** — Auto-generated assessments (MCQ, T/F, short answer) from documents
- **Verification Gate** — Automated hallucination detection and quality checking
- **Report Generation** — Structured reports with executive summaries, TOC, and citations
- **Real-time Progress** — WebSocket-driven agent progress updates in the UI

---

## 🏗️ Architecture

| Layer | Technology |
|-------|-----------|
| Frontend | React 18 + Vite 5 + TailwindCSS |
| State Management | Zustand |
| Backend | Node.js 20 + Express 4 |
| Agent Framework | LangGraph.js + LangChain.js |
| LLM / Embeddings | Google Gemini (gemini-1.5-flash, text-embedding-004) |
| Database | MongoDB 7 + Mongoose 8 |
| Vector Store | MongoDB Atlas Vector Search |
| Job Queue | BullMQ + Redis (Phase 5+) |
| Real-time | Socket.io (Phase 5+) |
| PDF Parsing | pdfjs-dist |

### Agent Graph

```
START → Orchestrator → Planner → [PDF Analysis | Research]
      → Knowledge Retrieval → Analysis → [Quiz Gen | Verification]
      → Verification → (approve → Report | reject → retry Analysis)
      → Report Generation → END
```

> See [architecture.md](docs/architecture.md) for the full architecture document with Mermaid diagrams.

---

## 📂 Project Structure

```
documind-ai/
├── client/             # React + Vite frontend
│   ├── src/
│   │   ├── components/ # UI components (chat, document, quiz, report)
│   │   ├── pages/      # Page-level components
│   │   ├── hooks/      # Custom React hooks
│   │   ├── services/   # API client
│   │   ├── store/      # Zustand stores
│   │   └── utils/      # Helpers
│   └── ...
├── server/             # Node + Express backend
│   ├── src/
│   │   ├── agents/     # LangGraph agent definitions
│   │   │   ├── nodes/  # Individual agent node functions
│   │   │   ├── edges/  # Conditional routing
│   │   │   └── prompts/# System prompts per agent
│   │   ├── config/     # DB, env, Redis config
│   │   ├── models/     # Mongoose schemas
│   │   ├── routes/     # Express routes
│   │   ├── services/   # Business logic
│   │   └── socket/     # Socket.io setup
│   └── ...
├── .env.example        # Environment variable template
├── .gitignore
├── README.md
└── PROJECT_PROGRESS.md # Development progress tracker
```

---

## 🚀 Getting Started

### Prerequisites

- Node.js ≥ 20
- MongoDB ≥ 7 (local or Atlas M10+ for Vector Search)
- Google Gemini API key ([get one here](https://aistudio.google.com/app/apikey))

### Setup

```bash
# 1. Clone the repo
git clone <repo-url>
cd documind-ai

# 2. Create environment file
cp .env.example .env
# Edit .env with your API keys and database URI

# 3. Install dependencies
cd server && npm install
cd ../client && npm install

# 4. Start development servers
# Terminal 1 — Backend
cd server && npm run dev

# Terminal 2 — Frontend
cd client && npm run dev
```

The frontend will be available at `http://localhost:5173` and the API at `http://localhost:5000`.

---

## 🔌 API Reference (Phase 3 & 4)

### Authentication
| Method | Route | Description |
|--------|-------|-------------|
| POST | `/api/auth/register` | Register new user |
| POST | `/api/auth/login` | Login, receive JWT cookie |
| POST | `/api/auth/logout` | Clear auth cookie |
| GET | `/api/auth/me` | Get current user (protected) |

### Documents (Phase 3)
| Method | Route | Description |
|--------|-------|-------------|
| POST | `/api/documents/upload` | Upload one or more PDFs (multipart) |
| GET | `/api/documents` | List user's documents (paginated) |
| GET | `/api/documents/:id` | Get document metadata |
| GET | `/api/documents/:id/text` | Get full extracted text |
| GET | `/api/documents/:id/pages` | Get page-wise text (paginated) |
| DELETE | `/api/documents/:id` | Delete document + file + chunks |
| POST | `/api/documents/:id/index` | Chunk + embed document for RAG |

### AI / RAG (Phase 4)
| Method | Route | Description |
|--------|-------|-------------|
| POST | `/api/ai/ask` | RAG Q&A — answer question from PDF |
| POST | `/api/ai/search` | Semantic chunk search with page refs |

**Example — Ask a question:**
```bash
curl -X POST http://localhost:5000/api/ai/ask \
  -H "Content-Type: application/json" \
  --cookie "token=<jwt>" \
  -d '{"documentId":"<id>","question":"What are the main findings?"}'
```

**Example response:**
```json
{
  "success": true,
  "data": {
    "answer": "The main findings are...",
    "sources": [
      { "pageNumber": 3, "chunkIndex": 1, "text": "..." }
    ]
  }
}
```

### Environment Variables (Phase 4)
| Variable | Description | Default |
|----------|-------------|---------|
| `GEMINI_API_KEY` | Google AI Studio key | *(required in prod)* |
| `GEMINI_EMBEDDING_MODEL` | Embedding model | `text-embedding-004` |
| `GEMINI_CHAT_MODEL` | Chat model | `gemini-1.5-flash` |
| `EMBEDDING_BATCH_SIZE` | Chunks per embedding batch | `20` |
| `VECTOR_SEARCH_INDEX` | Atlas Vector Search index name | `chunk_vector_index` |
| `VECTOR_SEARCH_TOP_K` | Retrieved chunks per query | `5` |

### MongoDB Atlas Vector Search Setup
> Requires M10+ cluster (free M0 does **not** support vector search)

1. Navigate to **Database → Search → Create Search Index → Atlas Vector Search**
2. Select the `documentchunks` collection
3. Use JSON Editor with the following config:

```json
{
  "mappings": {
    "dynamic": false,
    "fields": {
      "embedding": {
        "type": "knnVector",
        "dimensions": 768,
        "similarity": "cosine"
      },
      "documentId": { "type": "filter" },
      "userId": { "type": "filter" }
    }
  }
}
```

4. Set index name to `chunk_vector_index`
5. Update `MONGODB_URI` in `server/.env` to your Atlas connection string

> **Local dev:** When Atlas is not available, the retrieval service automatically falls back to keyword/regex search.

### Multi-Agent Workflows (Phase 5)
| Method | Route | Description |
|--------|-------|-------------|
| POST | `/api/agents/run` | Run LangGraph 9-agent workflow on a document |
| GET | `/api/agents/runs` | List user's agent runs (paginated) |
| GET | `/api/agents/runs/:runId` | Get single agent run telemetry & output |

**Environment Variables (Phase 5):**
| Variable | Description | Default |
|----------|-------------|---------|
| `TAVILY_API_KEY` | Tavily web search API key (optional; research skipped if unset) | *(none)* |
| `AGENT_MAX_ITERATIONS` | Max verification/retrieval retry loops | `3` |

---

## 📋 Development Phases

| Phase | Description | Status |
|-------|-------------|--------|
| **1** | Architecture design & project initialization | ✅ Complete |
| **2** | Backend core: auth, MongoDB models, protected routes | ✅ Complete |
| **3** | PDF upload & page-wise text extraction | ✅ Complete |
| **4** | RAG: chunking, Gemini embeddings, Atlas Vector Search, Q&A | ✅ Complete |
| **5** | Multi-agent graph: LangGraph.js, 9 agents, Tavily research | ✅ Complete |
| **6** | Frontend: React UI, PDF viewer, AI chat, agent timeline, reports, quiz | ✅ Complete |
| **7** | Production readiness: Playwright E2E, OWASP audit, Swagger, Docker, CI/CD | ✅ Complete |

> See [PROJECT_PROGRESS.md](PROJECT_PROGRESS.md) for the detailed task checklist and [docs/SECURITY_AUDIT.md](docs/SECURITY_AUDIT.md) for the OWASP security audit.

---

## 🐳 Docker Deployment

```bash
# 1. Configure server environment variables
cp docker-compose.env.example server/.env
# Edit server/.env with your GEMINI_API_KEY, JWT_SECRET, and optional TAVILY_API_KEY

# 2. Build and start all services (MongoDB + Backend + Nginx Frontend)
docker compose up --build -d
```

- Frontend: `http://localhost`
- Backend API: `http://localhost:5000`
- Swagger API Docs: `http://localhost:5000/api/docs` (OpenAPI JSON at `/api/docs.json`)

---

## 🧪 Testing

```bash
# Backend integration & unit suites (in-memory MongoDB)
cd server
node tests/auth.test.js
node tests/pdf.test.js
node tests/rag.test.js
node tests/agents.test.js

# Frontend lint & production build
cd ../client
npm run lint
npm run build

# End-to-end tests (Playwright)
npx playwright test
```

---

## 🤝 Contributing

1. Create a feature branch: `git checkout -b feature/my-feature`
2. Commit your changes: `git commit -m 'feat: add my feature'`
3. Push to the branch: `git push origin feature/my-feature`
4. Open a pull request

---

## 📄 License

MIT
