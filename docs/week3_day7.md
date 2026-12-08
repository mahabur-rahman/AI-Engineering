# Week 3 — Day 7: Advanced Retrieval Integration, Evaluation & Optimization

**Phase:** Coding, focused automated verification, and the manual API checks listed below are complete. The live benchmark remains pending; no comparative retrieval-quality claim is made yet.

## Project inspection and design

| Existing capability | Implementation and reuse                                                                                                                                        |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vector search       | `VectorDbService`, `EmbeddingService`, pgvector cosine distance (`score = 1 - distance`); tenant-scoped.                                                        |
| Keyword search      | `KeywordRetrievalService` uses PostgreSQL full-text search and `ts_rank_cd`; it is not a separate BM25 engine.                                                  |
| Hybrid              | `HybridRetrievalService` runs vector and keyword search concurrently and reuses reciprocal-rank fusion (RRF).                                                   |
| Multi-query         | `MultiQueryService` keeps the original query and generates alternatives only when enabled and `queryCount > 1`. No duplicate query-expansion service was added. |
| HyDE                | `HyDEService` embeds hypothetical text for retrieval only; real stored chunks remain the evidence. Failures fall back to the original-query embedding.          |
| Reranking           | Existing `Reranker` operates after merge with the original question; failure preserves incoming retrieval order.                                                |
| Parent-child        | Existing `Document`/`DocumentChunk` and `ParentContextService`; bounded parent expansion happens after reranking.                                               |
| Context/answer      | Existing context builder and `AiService` prompt are retained.                                                                                                   |

```text
POST /ask → validate original query/tenant/filter → optional multi-query generation
          → optional HyDE preparation (parallel) → selected vector/hybrid searches
          → RRF merge/dedupe → optional rerank → optional parent expansion
          → bounded context assembly → existing grounded answer generation
```

HyDE and multi-query preparations can run in parallel; the HyDE embedding adds a retrieval result set before merge. Defaults preserve the earlier flow: hybrid + multi-query + reranker on; HyDE and parent expansion off. `queryCount:1` makes multi-query generation skip its LLM call. Tenant and optional `sourceDocumentId` filters apply to vector, keyword and HyDE search. Incompatible raw scores are not added: retrieval legs use RRF ranks, while source records keep raw vector/keyword scores separately.

## `/ask` API and settings

POST endpoints use Nest's default HTTP **201** success status. `/ask` keeps `answer` and `sources`, with additive `retrieval` metadata.

| Body field                                                                    | Supported values / behavior                                                                         |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `question`, `tenantId`                                                        | Required non-empty strings.                                                                         |
| `retrievalStrategy`                                                           | `vector` or `hybrid`; defaults to `RETRIEVAL_STRATEGY=hybrid`.                                      |
| `useMultiQuery`, `useHyde`, `useReranker`, `expandParentContext`              | Optional boolean request overrides.                                                                 |
| `queryCount`                                                                  | 1–5 (includes original query), default 3.                                                           |
| `topK`, `candidateTopK`                                                       | 1–20 and 1–100 respectively; candidate K must be >= final K.                                        |
| `vectorTopK`, `keywordTopK`, `rrfK`, `similarityThreshold`, `keywordMinScore` | Existing retrieval settings; threshold filters vector results, keyword minimum filters FTS results. |
| `sourceDocumentId`                                                            | Optional metadata filter on both hybrid search legs and parent lookup.                              |
| `expandParentContext`, `maxExpandedParents`, `maxContextChars`                | Parent expansion toggle, parent limit 1–20; context limit is characters (default 6000), not tokens. |

| Environment setting      | Default                                                   |
| ------------------------ | --------------------------------------------------------- |
| `RETRIEVAL_STRATEGY`     | `hybrid`                                                  |
| `MULTI_QUERY_ENABLED`    | `true`                                                    |
| `RERANKER_ENABLED`       | `true`                                                    |
| `HYDE_ENABLED`           | `false` (`HYDE_NUM_PREDICT=180`, `HYDE_TIMEOUT_MS=15000`) |
| `PARENT_CONTEXT_ENABLED` | `false` (`PARENT_CONTEXT_MAX_PARENTS=3`)                  |

Environment booleans must be `true` or `false`; an unknown environment strategy is a server configuration error. An invalid request strategy returns HTTP 400. Disabled stages skip their optional service call and report `skipped`.

`retrieval` returns `requestId`, selected strategy, `strategiesUsed`, fallback metadata, `stageStatus` and `timingsMs`. Normal query embedding is `queryEmbeddingGeneration`; HyDE LLM generation is `hydeGeneration`, and HyDE embedding is `embeddingGeneration`. `sources` preserve chunk/document/tenant IDs, vector/keyword/fused/reranker scores and ranks, query match metadata, and parent/child references when applicable.

## Candidate merging and metrics

- Deduplication key: stable `chunkId`. Same chunk ID with conflicting tenant or parent document IDs throws rather than mixing identities. First occurrence retains descriptive metadata; defined score/rank aggregation preserves the best value. `candidateTopK` applies after merge; `topK` applies after reranking/fallback.
- RRF combines ranks from different search/query result sets; raw scores from vector, keyword and reranker are not treated as comparable. Original per-query scores/ranks remain available.
- Metrics use document-level labels (retrieved child chunks map to the source document; duplicate documents count once). Candidate chunk count, final chunk count and final unique-document count are separate.
- `P@K = relevant-in-first-K / K`; denominator stays K if fewer than K results were returned. Labeled cases with no relevant hit score zero. No-ground-truth-relevant cases return `null` (n/a), while unsupported-query retrieval noise is separately counted.
- MRR is macro-averaged reciprocal rank across labeled queries. nDCG uses graded gain `2^grade - 1`, discount `log2(rank + 1)`, and ideal DCG normalization; zero ideal DCG returns `null`. Grades must be finite in [0,30].

### Ground-truth data

The benchmark reuses the two existing Week 2 sample documents in [eval-dataset.ts](/home/mahabur/Desktop/AI-Engineering/src/ai/rag/evaluation/eval-dataset.ts): Refund Policy and Support Contact. Seven fixed queries cover refund policy, support, one two-source query with manual grades 3 and 2, and two unsupported questions. Each source label includes an evidence phrase; startup validation checks source title, phrase presence, unique label, and grade. Labels are assigned from source text, never generated answers or retrieval output.

This small dataset is for repeatable local comparisons, not a production benchmark. No live result or superiority claim is made until the CLI is run.

## Benchmark CLI

PostgreSQL/pgvector and Ollama must be running; `AppModule` loads `.env.local`.

```bash
cd ~/Desktop/AI-Engineering
npm run benchmark:retrieval
```

Optional settings:

```bash
npm run benchmark:retrieval -- --k=5 --warmups=1 --repeats=2
```

`k` 1–20, warmups 0–3, repeats 1–10. Seven implemented strategies run over the same queries, labels, tenant, K, threshold and fixture corpus: vector, hybrid, hybrid+reranker, multi-query hybrid, HyDE hybrid, parent-child and combined. Output has per-query metrics, aggregate P/R/MRR/nDCG, latency mean/p50, candidate/final counts, per-stage outcomes/fallback counts, and failure state. Answer generation time is excluded. Failures are reported as failed/partial and later strategy comparisons continue; unregistered strategies have a separate unavailable status.

Every run prints and uses a fresh `day7-benchmark-<UUID>` tenant. `finally` deletes only `Document` rows for that tenant (children cascade-delete). Let the process finish for cleanup. If interrupted, use only the printed run tenant ID when inspecting/cleaning data.

## Manual terminal verification

No migration is required. These commands use real controller paths/request fields. Start the required dependencies first.

### 1. Start PostgreSQL/Ollama and backend

If PostgreSQL is stopped:

```bash
cd ~/Desktop/AI-Engineering
docker compose up -d postgres
docker compose ps
```

The Compose file starts PostgreSQL as `postgres` with password `postgres_password`, while `.env.example` shows a local `mahabur` role. Use the database already configured in `.env.local`; if you use this Compose service, make sure the local `DATABASE_URL` credentials match its configured role/password.

Check Ollama models with `ollama list`. If missing, sample project models can be installed locally:

```bash
ollama pull nomic-embed-text
ollama pull llama3.2:3b
```

Terminal 1:

```bash
cd ~/Desktop/AI-Engineering
npm run start:dev
```

Terminal 2:

```bash
curl -i http://localhost:3000/vectors/health
curl -i http://localhost:3000/vectors/models
```

Expected: HTTP 200 for both; health shows `ollamaRunning:true`, model route shows the embedding model from `.env.local`.

### 2. Ingest a multi-chunk parent fixture

Run in Terminal 2 and keep the shell open; the tenant variable is reused below:

```bash
TENANT="week3-day7-manual-$(date +%s)"
echo "$TENANT"
curl -i -X POST http://localhost:3000/vectors/ingest \
  -H 'Content-Type: application/json' \
  -d "{\"title\":\"Week 3 Day 7 retrieval fixture\",\"tenantId\":\"$TENANT\",\"source\":\"week3-day7-manual.txt\",\"content\":\"Refund policy: customers may request a refund within 30 days from the billing page. Refund requests are reviewed within five business days by the billing team. For billing support, contact the team through the help center. Support responses are typically sent within 24 hours on business days.\n\nTechnical support policy: for technical issues, contact support through the help center. Include the error code and account email when reporting a problem. Support responses are typically sent within 24 hours on business days.\n\nAccount access policy: users can reset a forgotten password from the sign-in page by selecting forgot password. A reset link is sent to the email address on the account. The link expires after one hour.\n\nBilling policy: invoice copies are available from the billing page. Contact the billing team through the help center if an invoice total looks incorrect.\"}"
```

Expected: HTTP 201 and JSON `documentId`, `chunkCount`, success message. Save the returned document ID if you want to add `"sourceDocumentId":"PASTE_ID"` to an `/ask` request. The multi-paragraph document exceeds one chunk.

### 3. Test standalone vector and hybrid endpoints

Vector (`POST /vectors/search`, HTTP 201):

```bash
curl -i -X POST http://localhost:3000/vectors/search \
  -H 'Content-Type: application/json' \
  -d "{\"query\":\"refund requests reviewed business days\",\"tenantId\":\"$TENANT\",\"topK\":5,\"similarityThreshold\":0}"
```

Expect `results[]` with `chunkId`, `documentId`, `tenantId`, `score`, `content`, and `noRelevantContext:false` when a match exists.

Hybrid (`POST /retrieval/hybrid`, HTTP 201):

```bash
curl -i -X POST http://localhost:3000/retrieval/hybrid \
  -H 'Content-Type: application/json' \
  -d "{\"query\":\"refund requests reviewed business days\",\"tenantId\":\"$TENANT\",\"vectorTopK\":10,\"keywordTopK\":10,\"finalTopK\":5,\"similarityThreshold\":0.4,\"keywordMinScore\":0}"
```

Expect `options`, `results[]`, ranks, and `fusedScore` (RRF); keyword results may be empty for paraphrased wording.

### 4. Test `/ask` strategies

All examples return HTTP 201. Look at `answer`, `sources`, and `retrieval`. With empty sources, expect the existing abstention answer and no answer-generation LLM call.

**Vector only:**

```bash
curl -i -X POST http://localhost:3000/ask \
  -H 'Content-Type: application/json' \
  -d "{\"question\":\"How many business days does refund review take?\",\"tenantId\":\"$TENANT\",\"retrievalStrategy\":\"vector\",\"useMultiQuery\":false,\"useHyde\":false,\"useReranker\":false,\"expandParentContext\":false,\"queryCount\":1,\"candidateTopK\":10,\"topK\":3}"
```

Expect `strategiesUsed:["vector"]`, `retrievalStrategy:"vector"`, keyword status `skipped`.

**Hybrid only:**

```bash
curl -i -X POST http://localhost:3000/ask \
  -H 'Content-Type: application/json' \
  -d "{\"question\":\"How many business days does refund review take?\",\"tenantId\":\"$TENANT\",\"retrievalStrategy\":\"hybrid\",\"useMultiQuery\":false,\"useHyde\":false,\"useReranker\":false,\"queryCount\":1,\"candidateTopK\":10,\"topK\":3}"
```

Expect `strategiesUsed:["hybrid"]` and source vector/keyword scores/ranks.

**Reranking** (HTTP 201):

```bash
curl -i -X POST http://localhost:3000/ask \
  -H 'Content-Type: application/json' \
  -d "{\"question\":\"How many business days does refund review take?\",\"tenantId\":\"$TENANT\",\"retrievalStrategy\":\"hybrid\",\"useMultiQuery\":false,\"useHyde\":false,\"useReranker\":true,\"queryCount\":1,\"candidateTopK\":10,\"topK\":3}"
```

Expect source `rerankerScore`/`rerankerRank`, `stageStatus.reranking:"success"`, and non-negative `timingsMs.reranking`. It makes an extra local LLM call.

**Multi-query** (HTTP 201):

```bash
curl -i -X POST http://localhost:3000/ask \
  -H 'Content-Type: application/json' \
  -d "{\"question\":\"How many business days does refund review take?\",\"tenantId\":\"$TENANT\",\"retrievalStrategy\":\"hybrid\",\"useMultiQuery\":true,\"useHyde\":false,\"useReranker\":false,\"queryCount\":3,\"candidateTopK\":10,\"topK\":3}"
```

Expect `multiQueryEnabled:true`, query-generation timing, and source `matchedQueryCount`, `queryRanks`, `queryScores`.

**HyDE** (HTTP 201):

```bash
curl -i -X POST http://localhost:3000/ask \
  -H 'Content-Type: application/json' \
  -d "{\"question\":\"How many business days does refund review take?\",\"tenantId\":\"$TENANT\",\"retrievalStrategy\":\"hybrid\",\"useMultiQuery\":false,\"useHyde\":true,\"useReranker\":false,\"queryCount\":1,\"candidateTopK\":10,\"topK\":3}"
```

Expect `hydeEnabled:true`, HyDE fallback metadata, `timingsMs.queryEmbeddingGeneration`, `timingsMs.hydeGeneration`, and `timingsMs.embeddingGeneration`. Sources still point to stored documents.

**Parent expansion** (HTTP 201):

```bash
curl -i -X POST http://localhost:3000/ask \
  -H 'Content-Type: application/json' \
  -d "{\"question\":\"How many business days does refund review take?\",\"tenantId\":\"$TENANT\",\"retrievalStrategy\":\"hybrid\",\"useMultiQuery\":false,\"useHyde\":false,\"useReranker\":false,\"queryCount\":1,\"candidateTopK\":10,\"topK\":3,\"expandParentContext\":true,\"maxExpandedParents\":2,\"maxContextChars\":2000}"
```

Expect `parentExpanded:true`, parent title/source, `childChunkIds`, and `expandedParentCount` where matching parent content exists.

**Combined** (HTTP 201; allow a minute or more for local model calls):

```bash
curl -i -X POST http://localhost:3000/ask \
  -H 'Content-Type: application/json' \
  -d "{\"question\":\"How many business days does refund review take?\",\"tenantId\":\"$TENANT\",\"retrievalStrategy\":\"hybrid\",\"useMultiQuery\":true,\"useHyde\":true,\"useReranker\":true,\"queryCount\":3,\"candidateTopK\":10,\"topK\":3,\"expandParentContext\":true,\"maxExpandedParents\":2,\"maxContextChars\":2000}"
```

Inspect all strategy names, source scores/ranks, parent references, and stage timings.

### 5. No results, invalid config and tenant isolation

No-result request (HTTP 201; expect `sources:[]` and abstention):

```bash
curl -i -X POST http://localhost:3000/ask \
  -H 'Content-Type: application/json' \
  -d "{\"question\":\"What is lunar parking permit code ZXQ-994?\",\"tenantId\":\"$TENANT\",\"retrievalStrategy\":\"vector\",\"useMultiQuery\":false,\"useHyde\":false,\"useReranker\":false,\"queryCount\":1,\"candidateTopK\":5,\"topK\":3,\"similarityThreshold\":0.99}"
```

Invalid strategy (HTTP 400):

```bash
curl -i -X POST http://localhost:3000/ask \
  -H 'Content-Type: application/json' \
  -d "{\"question\":\"refund\",\"tenantId\":\"$TENANT\",\"retrievalStrategy\":\"bm25\"}"
```

Another tenant's vector search (HTTP 201; expect empty results and `totalResults:0`):

```bash
curl -i -X POST http://localhost:3000/vectors/search \
  -H 'Content-Type: application/json' \
  -d '{"query":"refund requests reviewed business days","tenantId":"week3-day7-empty-tenant-20261207","topK":5,"similarityThreshold":0}'
```

### 6. Exercise vector-to-keyword failure fallback without editing `.env.local`

Start another server in Terminal 3. The existing port 3000 process remains unchanged; only this server uses a missing embedding model, while chat generation still uses `.env.local`'s working `OLLAMA_MODEL`:

```bash
cd ~/Desktop/AI-Engineering
PORT=3001 EMBEDDING_MODEL=week3-day7-intentionally-missing-model npm run start:dev
```

Call the known policy query on port 3001 (HTTP 201 expected; keyword result can still answer):

```bash
curl -i -X POST http://localhost:3001/ask \
  -H 'Content-Type: application/json' \
  -d "{\"question\":\"Refund requests are reviewed within five business days; how long is review?\",\"tenantId\":\"$TENANT\",\"retrievalStrategy\":\"hybrid\",\"useMultiQuery\":false,\"useHyde\":false,\"useReranker\":false,\"queryCount\":1,\"candidateTopK\":10,\"topK\":3}"
```

Expect backend logs for vector failure and keyword-only retrieval; response stage status should show vector `failed`, keyword `fallback`. Stop only Terminal 3 with Ctrl+C. If the local Ollama version handles unknown embedding models differently, use the log/error response as the diagnosis.

HyDE generation failure and reranker failure are covered by automated tests; the API has no unsafe flag to force malformed model output. Optional manual HyDE fallback: start port 3002 with `PORT=3002 OLLAMA_MODEL=week3-day7-missing-chat-model npm run start:dev`. This keeps `.env.local` unchanged and makes only the extra server's chat model unavailable. Then run this obscure no-result request:

```bash
curl -i -X POST http://localhost:3002/ask \
  -H 'Content-Type: application/json' \
  -d "{\"question\":\"What is the lunar parking permit code ZXQ-994?\",\"tenantId\":\"$TENANT\",\"retrievalStrategy\":\"hybrid\",\"useMultiQuery\":false,\"useHyde\":true,\"useReranker\":false,\"queryCount\":1,\"candidateTopK\":5,\"topK\":3,\"similarityThreshold\":1}"
```

Expected: HTTP 201, HyDE fallback `generation_failure`, valid original embedding, no sources, and abstention (answer generation is skipped). If retrieval unexpectedly finds a source, final generation uses the unavailable model and may return HTTP 502; logs still show the HyDE fallback. Stop the extra server with Ctrl+C.

### 7. Benchmark, metrics and latency

```bash
npm run benchmark:retrieval
```

Expected exit code 0 and JSON report with `runTenantId`, seven strategies, P/R/MRR/nDCG, mean/p50 latency, candidate/final counts, failures and `unavailableStrategies`. In the backend terminal inspect `[RetrievalOrchestrator]`, `[HybridRetrievalService]`, `[HyDEService]`, and `[RagService]`. Response `retrieval.requestId` correlates orchestrator logs. `timingsMs` reports query processing/generation/embedding, HyDE generation/embedding, vector, keyword, retrieval, merge, rerank, parent expansion, context assembly and total retrieval. Durations use monotonic Node `performance.now()`; logs omit full question/document text. No Prometheus/OpenTelemetry package is present; API metadata and structured Nest logs are used.

## Failure behavior and limitations

- Empty results: answer generation is skipped; return the existing abstention answer.
- Query generation failure: original query continues.
- HyDE failure: original-query embedding is used; if that also fails, return controlled HTTP 503.
- One hybrid leg failure: the surviving leg continues and stage status records fallback; both legs failing returns controlled HTTP 503.
- Reranker failure: retrieval order is preserved and `rerankerFallback:true` is returned.
- Parent lookup failure/missing body: keep the real child chunk and record fallback count.
- Context limit is characters, not a measured token budget; no token counter exists.
- No metrics backend is installed; observability is via logs and additive response timing/status metadata. Correlation IDs are generated internally; no inbound trace header is wired.
- Full Jest run previously exceeded the local Node heap. Focused suites are the current verification set; full suite is not reported as passed.
- The live benchmark has not been run; no comparative quality score or improvement is claimed.

## Documentation and changed files

The roadmap links here as the only Week 3 Day 7 progress record. No durable standalone API reference exists in this repository, so this file documents the API additions. Added orchestration, metrics, benchmark config/report/dataset tests and runner; updated `RagService`, hybrid diagnostics, merge conflict behavior, `.env.example`, package script and roadmap. No schema or migration changes.

## Verification status

Verification completed on 2026-12-07:

- Focused Jest run: 10 suites, 79 tests passed (metrics, benchmark dataset/report, orchestration, RAG, multi-query, HyDE, parent context, hybrid retrieval and vector DB).
- `npx tsc --noEmit`: passed.
- `npm run build`: passed.
- Scoped ESLint across changed TypeScript files: passed.
- `git diff --check`: passed.

The complete Jest suite was not reported as passed; a previous full run exceeded the local Node heap. The user ran the manual API checks below against local PostgreSQL/pgvector and Ollama on 2026-12-08. `npm run benchmark:retrieval` has not yet been run, so do not treat these individual checks as an evaluation comparison.

### User-run manual API results (2026-12-08)

| Check                         | Observed result                                                                                                                                                                                                                   |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /vectors/health`         | HTTP 200; Ollama healthy.                                                                                                                                                                                                         |
| Ingest fixture                | HTTP 201; 3 chunks created.                                                                                                                                                                                                       |
| `/vectors/search`             | HTTP 201; 3 results; refund policy ranked first.                                                                                                                                                                                  |
| `/retrieval/hybrid`           | HTTP 201; refund policy ranked first with vector and keyword scores and RRF score.                                                                                                                                                |
| `/ask` vector-only and hybrid | HTTP 201; correct five-business-day answer; retrieval stages reported success.                                                                                                                                                    |
| `/ask` with reranker          | HTTP 201; reranking success, no fallback; relevant source ranked first. Observed reranker time was about 27 seconds.                                                                                                              |
| `/ask` with multi-query       | HTTP 201; 3 successful queries and relevant source matched all 3. The generated answer contradicted itself before stating the supported five-business-day fact; this is an answer-generation quality issue, not a retrieval miss. |
| `/ask` with HyDE              | HTTP 201; generation, embedding and retrieval succeeded without fallback; correct answer. Observed HyDE generation took about 23 seconds.                                                                                         |
| `/ask` with parent expansion  | HTTP 201; parent expanded successfully with expected title/source and all three child IDs.                                                                                                                                        |
| Combined `/ask`               | HTTP 201; correct answer; HyDE, reranking and parent expansion succeeded. Multi-query generation used fallback (`successfulQueryCount:2`); the answer still completed. Observed total retrieval time was about 33.5 seconds.      |
| No-results query              | HTTP 201; empty `sources` and grounded abstention answer.                                                                                                                                                                         |
| Search with another tenant ID | HTTP 201; zero results, confirming tenant scoping for this request.                                                                                                                                                               |
| Invalid retrieval strategy    | HTTP 400 with `retrievalStrategy must be vector or hybrid`.                                                                                                                                                                       |

These are single manual observations on the user's local machine, not repeatable latency benchmarks. Local-model latency varies by machine and model load.
