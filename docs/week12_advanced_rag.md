# Week 12 — Advanced RAG

## Repository audit and reused capabilities

The project already contains hybrid dense + PostgreSQL full-text retrieval, RRF deduplication, bounded multi-query generation (up to five search queries), HyDE with original-query fallback, a local LLM reranking stage with candidate limits, parent-child retrieval, retrieval diagnostics, and a labeled retrieval benchmark. Week 12 extends the existing orchestrator; it does not create a second RAG stack.

```mermaid
flowchart TD
  Q[Original question] --> RW[Optional query rewrite]
  Q --> MQ[Optional query expansion]
  Q --> H[Optional HyDE embedding]
  RW --> L[Original + bounded rewritten/expanded queries]
  MQ --> L
  L --> C[Concurrency-limited retrieval]
  H --> C
  C --> F[Tenant + metadata filters]
  F --> R[Vector / hybrid retrieval + RRF]
  R --> RR[Optional local reranker]
  RR --> P[Optional parent-child expansion]
  P --> X[Optional verbatim sentence compression]
  X --> G[Grounded answer + citations]
```

## Week 12 implementation

### Query rewriting and expansion

`QUERY_REWRITE_ENABLED` defaults to `false`; set it to `true` or pass `useQueryRewrite:true` to `POST /ask` to opt in. The local LLM returns one short JSON query under a 15-second timeout. Invalid or failed rewrites fall back to the original question. The original question remains the answer-generation question and is always one of the retrieval queries. Query rewrite is also protected by a small fixed query cap. Existing multi-query expansion remains independently configurable with `MULTI_QUERY_ENABLED`, `queryCount` (1–5), and `useMultiQuery`.

The orchestrator runs a maximum of six search queries per request (five existing expansion slots plus one distinct rewrite) and limits active retrieval/embedding operations through `RAG_RETRIEVAL_CONCURRENCY` (default 2; allowed 1–4). The benchmark includes a `rewrite-multi-query-hybrid` strategy. Query generation cannot guarantee that a rewrite adds no unsupported terms; the original user question, grounded context rules, independent tenant filters, and source citations remain authoritative.

### Metadata filters

`POST /ask` and `POST /retrieval/hybrid` accept a `filters` object with:

- `sourceDocumentId`: document ID.
- `documentType`: `txt`, `markdown`, `html`, `pdf`, or `docx`.
- `source`: exact original source/filename.
- `createdAfter`, `createdBefore`: parseable date strings.

Unknown fields, unsupported formats, invalid dates, reversed date ranges, and oversized strings are rejected. SQL values are passed as parameters. Tenant ID remains a separate required request field and is applied independently by both retrieval branches; it cannot be overridden inside `filters`. As elsewhere in this learning API, the caller supplies tenant ID; a production service must derive it from authenticated identity.

Example:

```bash
curl -sS -X POST http://localhost:3000/ask \
  -H 'Content-Type: application/json' \
  -d '{"question":"How long is a refund review?","tenantId":"week12-demo","filters":{"documentType":"pdf","source":"refund-policy.pdf","createdAfter":"2026-01-01T00:00:00Z"},"retrievalStrategy":"hybrid","useMultiQuery":false,"useHyde":false,"useReranker":true,"useQueryRewrite":true,"useContextCompression":true,"queryCount":2,"candidateTopK":10,"topK":3}'
```

### Context compression

`CONTEXT_COMPRESSION_ENABLED` defaults to `false`; requests may opt in with `useContextCompression:true`. This CPU-friendly baseline selects complete verbatim sentences sharing meaningful terms with the question. It does not paraphrase or claim semantic compression. If it finds no lexical overlap, it keeps the original chunk. Existing exact duplicate removal, source identity, chunk/document IDs, and the context-character cap remain in effect. The response reports `contextChars` and `uncompressedContextChars`; these are character counts, not token counts.

Limit: lexical sentence selection can miss a useful sentence phrased with synonyms. Keep compression disabled when lexical overlap is a poor proxy for relevance, and compare answer/citation quality with the existing RAG evaluation before enabling it by default.

### Existing reranking and HyDE

The existing reranker remains opt-in/configurable and ranks a bounded candidate list using the configured local LLM. It is not a dedicated trained cross-encoder. Reranker failure keeps original retrieval order. HyDE remains optional and falls back to normal query embedding on generation/embedding failure; generated hypothetical text is never used as cited evidence. Hybrid full-text ranking uses PostgreSQL `ts_rank_cd`, not true BM25, and merges dense/lexical ranks with RRF.

## Evaluation

The labeled retrieval benchmark compares vector, hybrid, reranked hybrid, multi-query, rewrite + multi-query, HyDE, parent-child, and combined retrieval using Precision@K, Recall@K, MRR, nDCG, no-answer noise, candidate counts, stage outcomes, and latency. `npm run eval:rag` separately evaluates answer relevance/grounding and detected hallucinations using local model output. The benchmark intentionally excludes LLM answer generation so retrieval comparisons do not conflate retrieval with generation latency. No benchmark/model-quality result is claimed until a learner runs these scripts against the local PostgreSQL and Ollama setup.

Run a repeatable retrieval benchmark (it uses a fresh temporary tenant and deletes its seeded documents in `finally`):

```bash
npm run benchmark:retrieval -- --k=5 --repeats=1 --warmups=0
```

Compare scripts already in the project include `npm run compare:retrieval`, `npm run compare:hybrid`, `npm run compare:multi-query`, `npm run compare:hyde`, and `npm run compare:rerank`. They require the project's configured database and local embedding/generation models.

## Advanced architecture notes

| Pattern | Current status | Use and trade-off |
| --- | --- | --- |
| Parent-child retrieval | Implemented and reusable | Retrieve small child chunks, then expand bounded parent windows; preserves focused ranking while adding nearby context. |
| Multi-document retrieval | Supported by current result fusion and citations | Combines evidence from separate tenant documents; more sources increase context noise and need citation checks. |
| Multi-hop retrieval | Concept only | Requires a second query conditioned on first-hop evidence and careful limits; not added because the current benchmark has no reliable multi-hop labels. |
| Agentic RAG | Concept only; Week 8 tool calling is separate | Model-controlled iterative tool plans need policy, authorization, and action review beyond this retrieval lab. |
| Graph RAG | Concept only | Useful for explicit entity/relation traversal; requires graph extraction, storage, and evaluation not present in this PostgreSQL corpus. |
| Multimodal RAG | Concept only | Needs OCR/image/audio ingestion and modality-specific embeddings; current pipeline extracts text only. |
| Web RAG | Concept only | Requires URL fetching, SSRF defenses, robots/licensing policy, and freshness controls; no internet fetcher is added. |

## Configuration

| Variable | Default | Bounds / purpose |
| --- | --- | --- |
| `QUERY_REWRITE_ENABLED` | `false` | Optional local query rewrite |
| `CONTEXT_COMPRESSION_ENABLED` | `false` | Optional lexical, verbatim sentence selection |
| `RAG_RETRIEVAL_CONCURRENCY` | `2` | Integer 1–4 active query searches |
| `MULTI_QUERY_ENABLED` | Existing configuration | Existing bounded query expansion |
| `HYDE_ENABLED` | Existing configuration | Existing hypothetical-document retrieval |
| `RERANKER_ENABLED` | Existing configuration | Existing local LLM reranking |
| `PARENT_CONTEXT_ENABLED` | Existing configuration | Existing parent-child expansion |

No new runtime dependencies were required. No migration is required for Week 12; filters use the existing document metadata, source, tenant, and timestamps.

## Automated coverage and known limitations

Tests cover query rewrite validation/fallback/injection delimiters, concurrency limits, context compression/fallback/citations, filter validation and SQL propagation, existing multi-query/RRF/HyDE/reranker/parent-child behavior, and response diagnostics. Tests use mocks; they do not establish model-quality gains or PostgreSQL query-plan performance.

Automated verification on 2026-12-16 passed: `npm test -- --runInBand --silent` (58 suites, 391 tests), `npx tsc --noEmit`, `npm run build`, and scoped ESLint for the changed TypeScript files. `git diff --check` also passed. The live PostgreSQL/Ollama benchmark and manual API checks have not been run here.

For a quick manual check after starting the API with `npm run start:dev`, send a request with a tenant and the optional Week 12 stages enabled:

```bash
curl -sS -X POST http://localhost:3000/ask \
  -H 'Content-Type: application/json' \
  -d '{"question":"How long does refund review take?","tenantId":"week12-demo","retrievalStrategy":"hybrid","useMultiQuery":false,"useHyde":false,"useReranker":false,"useQueryRewrite":true,"useContextCompression":true,"queryCount":1,"candidateTopK":10,"topK":3,"filters":{"documentType":"txt"}}'
```

Check `retrieval.queryRewriteEnabled`, `retrieval.contextCompressionEnabled`, `retrieval.contextChars`, `retrieval.uncompressedContextChars`, `retrieval.stageStatus`, and citations. Results depend on documents already ingested for that tenant. The labeled benchmark command above requires a working PostgreSQL database and local Ollama embedding model.
