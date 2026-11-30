/**
 * DocuMind AI — Phase 5 Integration & Unit Tests: Multi-Agent LangGraph Orchestration
 *
 * Tests all 9 agents, LangGraph conditional routing, bounded retries,
 * Tavily external research, failure isolation, ownership, and API endpoints.
 *
 * Gemini, Embeddings, Vector Search, and Tavily calls are stubbed via `_overrides`
 * so tests run deterministically without live API keys.
 *
 * Run: node tests/agents.test.js
 */

import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

// ─── Env setup BEFORE importing app / services ───────────────────────────────
process.env.PORT           = '5096';
process.env.NODE_ENV       = 'test';
process.env.JWT_SECRET     = 'test-secret-key-for-agents-32chars-xxx';
process.env.JWT_EXPIRES_IN = '1d';
process.env.CLIENT_URL     = 'http://localhost:5173';
process.env.GEMINI_API_KEY = 'test-stub-key';
process.env.TAVILY_API_KEY = 'tvly-test-stub-key';

const __dirname  = path.dirname(fileURLToPath(import.meta.url));
const UPLOAD_DIR = path.resolve(__dirname, '../uploads/agents-test-tmp');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
process.env.UPLOAD_DIR    = UPLOAD_DIR;
process.env.MAX_FILE_SIZE = '52428800';

// ─── Import services + app ────────────────────────────────────────────────────
import { _overrides as geminiOverrides } from '../src/services/gemini.service.js';
import { _overrides as tavilyOverrides } from '../src/services/tavily.service.js';
import { _overrides as embOverrides }    from '../src/services/embedding.service.js';
import { _overrides as retOverrides }    from '../src/services/retrieval.service.js';
import { Document }      from '../src/models/Document.js';
import { DocumentChunk } from '../src/models/DocumentChunk.js';
import { AgentRun }      from '../src/models/AgentRun.js';
import app               from '../src/app.js';

// ─── Test Harness ─────────────────────────────────────────────────────────────
let passed = 0;
let failed = 0;
const assert = (cond, msg) => {
  if (cond) {
    console.log(`  ✅  ${msg}`);
    passed++;
  } else {
    console.error(`  ❌  FAIL: ${msg}`);
    failed++;
  }
};

const FAKE_EMBEDDING = Array.from({ length: 768 }, (_, i) => i * 0.001);
embOverrides.embedTexts = async (texts) => texts.map(() => [...FAKE_EMBEDDING]);
embOverrides.embedQuery = async () => [...FAKE_EMBEDDING];

// Default retrieval stub: queries DocumentChunk with ownership filter
retOverrides.retrieveRelevantChunks = async (_query, documentId, userId, topK = 5) => {
  const chunks = await DocumentChunk.find({
    documentId: new mongoose.Types.ObjectId(documentId),
    userId:     new mongoose.Types.ObjectId(userId),
  })
    .select('text pageNumber chunkIndex')
    .limit(topK)
    .lean();
  return chunks.map((c) => ({ ...c, score: 0.91 }));
};

// Default Tavily stub
let tavilyCallCount = 0;
let tavilyShouldThrow = false;
tavilyOverrides.searchWeb = async (query) => {
  tavilyCallCount++;
  if (tavilyShouldThrow) {
    throw new Error('Tavily API timeout');
  }
  return {
    configured: true,
    results: [
      {
        title: `External Benchmark for ${query}`,
        url: 'https://example.com/benchmark',
        content: 'External research confirms 2026 industry adoption grew 42%.',
        score: 0.95,
      },
    ],
  };
};

// Configurable Gemini stubs
let verificationBehavior = 'approve'; // 'approve' | 'reject_once' | 'always_reject'
let verificationCalls = 0;

geminiOverrides.generateJson = async ({ systemInstruction, prompt }) => {
  if (systemInstruction.includes('Orchestrator Agent')) {
    const wantsResearch = /latest|2026|external|web|compare/i.test(prompt);
    const wantsSummary = /taskType:\s*summary|summarize|summary/i.test(prompt);
    const wantsQuiz = /taskType:\s*quiz|quiz|mcq|questions/i.test(prompt);
    const wantsReport = /taskType:\s*report|report/i.test(prompt);
    const intent = wantsReport
      ? 'report'
      : wantsQuiz
        ? 'quiz'
        : wantsSummary
          ? 'summary'
          : wantsResearch
            ? 'research'
            : 'qa';
    return {
      data: {
        intent,
        needsResearch: wantsResearch,
        retrievalQuery: 'quantum computing architecture',
        researchQuery: wantsResearch ? 'quantum computing 2026 benchmarks' : '',
      },
      tokensUsed: 40,
    };
  }

  if (systemInstruction.includes('Summarization Agent')) {
    return {
      data: {
        overview: 'This PDF explains quantum error correction [Page 1].',
        keyPoints: ['Surface codes reduce logical error rates [Page 1].'],
        sections: [{ heading: 'Error Correction', summary: 'Covers surface codes [Page 1].', pageNumbers: [1] }],
      },
      tokensUsed: 60,
    };
  }

  if (systemInstruction.includes('Question Generation Agent')) {
    return {
      data: {
        questions: [
          {
            question: 'What technique reduces logical error rates in the document?',
            type: 'mcq',
            options: ['A) Surface codes', 'B) Bubble sort', 'C) HTTP caching', 'D) None'],
            correctAnswer: 'A) Surface codes',
            explanation: 'Surface codes are described on [Page 1].',
            sourcePage: 1,
            difficulty: 'medium',
          },
        ],
      },
      tokensUsed: 75,
    };
  }

  if (systemInstruction.includes('Verification Agent')) {
    verificationCalls++;
    if (verificationBehavior === 'always_reject') {
      return {
        data: { status: 'rejected', confidenceScore: 0.25, feedback: 'Needs stronger evidence.' },
        tokensUsed: 30,
      };
    }
    if (verificationBehavior === 'reject_once' && verificationCalls === 1) {
      return {
        data: { status: 'rejected', confidenceScore: 0.35, feedback: 'Refine page citation.' },
        tokensUsed: 30,
      };
    }
    return {
      data: { status: 'approved', confidenceScore: 0.94, feedback: 'Claims grounded in evidence.' },
      tokensUsed: 30,
    };
  }

  if (systemInstruction.includes('Report Agent')) {
    return {
      data: {
        title: 'Quantum Computing Research Report',
        executiveSummary: 'Comprehensive findings combining PDF [Page 1] and external research.',
        keyFindings: ['Surface codes are essential [Page 1].'],
        recommendations: ['Investigate fault-tolerant scaling.'],
      },
      tokensUsed: 80,
    };
  }

  return { data: {}, tokensUsed: 10 };
};

geminiOverrides.generateText = async ({ prompt }) => {
  const hasWeb = prompt.includes('[Web Source');
  return {
    text: hasWeb
      ? 'According to the PDF [Page 1], surface codes reduce errors, and external research [Web: External Benchmark] shows 42% growth.'
      : 'According to the PDF [Page 1], surface codes reduce logical error rates.',
    tokensUsed: 55,
  };
};

// ─── HTTP Helpers ─────────────────────────────────────────────────────────────
let server;
const baseUrl = 'http://127.0.0.1:5096';

const request = async (method, urlPath, { token, body } = {}) => {
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
};

const registerUser = async (email, name = 'Tester') => {
  const res = await request('POST', '/api/auth/register', {
    body: { name, email, password: 'Password123!', confirmPassword: 'Password123!' },
  });
  return { token: res.data.data.token, userId: res.data.data.user._id };
};

const seedDocumentWithChunks = async (userId, { extracted = true, withChunks = true } = {}) => {
  const doc = await Document.create({
    userId,
    fileName: `doc-${Date.now()}-${Math.random()}.pdf`,
    originalName: 'quantum-notes.pdf',
    filePath: '/tmp/fake.pdf',
    fileSize: 2048,
    mimeType: 'application/pdf',
    pageCount: 2,
    extractionStatus: extracted ? 'extracted' : 'pending',
    status: extracted ? 'ready' : 'uploaded',
    chunkCount: withChunks ? 2 : 0,
    metadata: { title: 'Quantum Error Correction Notes', author: 'Dr. Alice' },
    extractedPages: extracted
      ? [
          { pageNumber: 1, text: 'Surface codes reduce logical error rates in quantum processors.' },
          { pageNumber: 2, text: 'Fault-tolerant thresholds depend on physical gate fidelity.' },
        ]
      : [],
  });

  if (withChunks) {
    await DocumentChunk.insertMany([
      {
        userId,
        documentId: doc._id,
        text: 'Surface codes reduce logical error rates in quantum processors.',
        pageNumber: 1,
        chunkIndex: 0,
        embedding: FAKE_EMBEDDING,
      },
      {
        userId,
        documentId: doc._id,
        text: 'Fault-tolerant thresholds depend on physical gate fidelity.',
        pageNumber: 2,
        chunkIndex: 1,
        embedding: FAKE_EMBEDDING,
      },
    ]);
  }

  return doc._id.toString();
};

// ─── Main Test Runner ─────────────────────────────────────────────────────────
async function runTests() {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(5096, resolve));

  try {
    const user1 = await registerUser('user1@agents.test', 'User One');
    const user2 = await registerUser('user2@agents.test', 'User Two');

    const docId = await seedDocumentWithChunks(user1.userId);
    const emptyDocId = await seedDocumentWithChunks(user1.userId, { extracted: true, withChunks: false });
    const unextractedDocId = await seedDocumentWithChunks(user1.userId, { extracted: false, withChunks: false });

    // ── 1. Auth & Validation ──────────────────────────────────────────────────
    console.log('\n🔐 Suite: Authentication, Validation & Ownership');
    {
      const noAuth = await request('POST', '/api/agents/run', {
        body: { documentId: docId, query: 'What are surface codes?' },
      });
      assert(noAuth.status === 401, 'POST /api/agents/run without auth → 401');

      const badId = await request('POST', '/api/agents/run', {
        token: user1.token,
        body: { documentId: 'invalid-id', query: 'Test' },
      });
      assert(badId.status === 400, 'Invalid documentId → 400');

      const emptyQuery = await request('POST', '/api/agents/run', {
        token: user1.token,
        body: { documentId: docId, query: '   ' },
      });
      assert(emptyQuery.status === 400, 'Empty query → 400');

      const otherUser = await request('POST', '/api/agents/run', {
        token: user2.token,
        body: { documentId: docId, query: 'What are surface codes?' },
      });
      assert(otherUser.status === 404, 'User2 cannot run workflow on User1 document → 404');

      const notExtracted = await request('POST', '/api/agents/run', {
        token: user1.token,
        body: { documentId: unextractedDocId, query: 'What are surface codes?' },
      });
      assert(notExtracted.status === 422, 'Unextracted document → 422');
    }

    // ── 2. PDF-only Q&A ───────────────────────────────────────────────────────
    console.log('\n📄 Suite: PDF-Only Question Answering');
    {
      tavilyCallCount = 0;
      verificationBehavior = 'approve';
      const res = await request('POST', '/api/agents/run', {
        token: user1.token,
        body: { documentId: docId, query: 'How do surface codes help quantum processors?', taskType: 'qa' },
      });
      assert(res.status === 200, 'PDF-only QA returns 200');
      const d = res.data.data;
      assert(d.status === 'completed', 'AgentRun status is completed');
      assert(d.result.intent === 'qa', 'Intent classified as qa');
      assert(d.result.answer.includes('[Page 1]'), 'Answer includes [Page 1] citation');
      assert(d.result.sourcePages.includes(1), 'sourcePages includes page 1');
      assert(d.result.verificationStatus === 'approved', 'Verification approved');
      assert(tavilyCallCount === 0, 'Tavily NOT called for PDF-only question');
      const agentsExecuted = d.agentLogs.map((l) => l.agentName);
      assert(agentsExecuted.includes('orchestrator') && agentsExecuted.includes('documentAnalysis') && agentsExecuted.includes('retrieval') && agentsExecuted.includes('answerGeneration') && agentsExecuted.includes('verification'), 'All expected QA agents logged');
    }

    // ── 3. External Research (Tavily) ─────────────────────────────────────────
    console.log('\n🌐 Suite: Question Requiring External Research');
    {
      tavilyCallCount = 0;
      const res = await request('POST', '/api/agents/run', {
        token: user1.token,
        body: {
          documentId: docId,
          query: 'Compare surface codes in this PDF with latest 2026 industry adoption',
          taskType: 'research',
        },
      });
      assert(res.status === 200, 'External research workflow returns 200');
      const d = res.data.data;
      assert(tavilyCallCount === 1, 'Tavily search invoked once');
      assert(d.result.researchFindings.length === 1, 'Research findings stored in result');
      assert(d.result.answer.includes('[Web:'), 'Answer cites external web source');
      assert(d.agentLogs.some((l) => l.agentName === 'research' && l.status === 'completed'), 'Research agent logged');
    }

    // ── 4. Summarization, Quiz & Report Agents ────────────────────────────────
    console.log('\n📝 Suite: Summarization, Question Generation & Report Agents');
    {
      const sumRes = await request('POST', '/api/agents/run', {
        token: user1.token,
        body: { documentId: docId, query: 'Summarize this document', taskType: 'summary' },
      });
      assert(sumRes.status === 200 && sumRes.data.data.result.summary?.keyPoints?.length > 0, 'Summarization agent produces structured summary');

      const quizRes = await request('POST', '/api/agents/run', {
        token: user1.token,
        body: { documentId: docId, query: 'Generate study MCQs', taskType: 'quiz' },
      });
      assert(quizRes.status === 200 && quizRes.data.data.result.quizQuestions?.length === 1, 'Question Generation agent produces MCQs');

      const repRes = await request('POST', '/api/agents/run', {
        token: user1.token,
        body: { documentId: docId, query: 'Create a comprehensive research report', taskType: 'report' },
      });
      assert(repRes.status === 200 && Boolean(repRes.data.data.result.reportData?.executiveSummary), 'Report agent compiles structured reportData');
      assert(repRes.data.data.agentLogs.some((l) => l.agentName === 'report'), 'Report agent logged');
    }

    // ── 5. Verification Rejection & Retry Behaviour ───────────────────────────
    console.log('\n🔄 Suite: Verification Rejection & Bounded Retry');
    {
      verificationBehavior = 'reject_once';
      verificationCalls = 0;
      const res = await request('POST', '/api/agents/run', {
        token: user1.token,
        body: { documentId: docId, query: 'Explain surface codes', taskType: 'qa', maxIterations: 3 },
      });
      assert(res.status === 200, 'Retry workflow completes with 200');
      assert(verificationCalls === 2, 'Verification ran twice (rejected once, then approved)');
      assert(res.data.data.iterationCount === 1, 'iterationCount incremented to 1 on retry');
      assert(res.data.data.result.verificationStatus === 'approved', 'Final verification status approved after retry');
    }

    // ── 6. Insufficient Evidence & Max Iteration Limit ────────────────────────
    console.log('\n🛑 Suite: Insufficient Evidence & Infinite Loop Prevention');
    {
      verificationBehavior = 'always_reject';
      verificationCalls = 0;
      const res = await request('POST', '/api/agents/run', {
        token: user1.token,
        body: { documentId: emptyDocId, query: 'What is the capital of Mars?', taskType: 'qa', maxIterations: 2 },
      });
      assert(res.status === 200, 'Insufficient evidence workflow terminates cleanly');
      assert(res.data.data.iterationCount === 2, 'Stopped exactly at maxIterations (2)');
      assert(
        res.data.data.result.verificationStatus === 'insufficient_evidence' ||
          res.data.data.result.verificationStatus === 'rejected',
        'Verification status reflects insufficient evidence / rejection'
      );
      verificationBehavior = 'approve';
    }

    // ── 7. Agent Failure Isolation ────────────────────────────────────────────
    console.log('\n⚠️  Suite: Graceful Agent Failure Handling');
    {
      tavilyShouldThrow = true;
      const res = await request('POST', '/api/agents/run', {
        token: user1.token,
        body: { documentId: docId, query: 'Latest 2026 quantum news', taskType: 'research' },
      });
      tavilyShouldThrow = false;
      assert(res.status === 200, 'Graph completes even when Tavily fails');
      assert(res.data.data.errors.some((e) => e.agentName === 'research'), 'Research error recorded in errors[]');
      assert(res.data.data.agentLogs.some((l) => l.agentName === 'research' && l.status === 'failed'), 'Research failure logged in agentLogs');
      assert(res.data.data.result.answer.includes('[Page 1]'), 'Still produces grounded PDF answer despite Tavily failure');
    }

    // ── 8. Run History & Ownership Endpoints ──────────────────────────────────
    console.log('\n📜 Suite: AgentRun History & Ownership');
    {
      const listRes = await request('GET', `/api/agents/runs?documentId=${docId}`, {
        token: user1.token,
      });
      assert(listRes.status === 200 && listRes.data.data.runs.length >= 5, 'GET /api/agents/runs returns user1 runs');

      const runId = listRes.data.data.runs[0]._id;
      const singleRes = await request('GET', `/api/agents/runs/${runId}`, { token: user1.token });
      assert(singleRes.status === 200 && singleRes.data.data.run._id === runId, 'GET /api/agents/runs/:runId returns run details');

      const user2Get = await request('GET', `/api/agents/runs/${runId}`, { token: user2.token });
      assert(user2Get.status === 404, 'User2 cannot view User1 AgentRun → 404');

      const user2List = await request('GET', '/api/agents/runs', { token: user2.token });
      assert(user2List.status === 200 && user2List.data.data.runs.length === 0, 'User2 sees 0 runs');
    }

    console.log('\n──────────────────────────────────────────────────');
    console.log(`📊 Results: ${passed} passed, ${failed} failed`);
    console.log('──────────────────────────────────────────────────');
    if (failed > 0) process.exitCode = 1;
    else console.log('\n✅ All Phase 5 multi-agent tests passed!\n');
  } finally {
    await mongoose.disconnect();
    await mongod.stop();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('Test runner fatal error:', err);
  process.exit(1);
});
