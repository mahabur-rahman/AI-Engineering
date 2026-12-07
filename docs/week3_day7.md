# Week 3 — Day 7

## Advanced Retrieval Integration, Evaluation & Optimization

**আজকের লক্ষ্য:** Week 3-এর retrieval techniques একসাথে কীভাবে কাজ করে তা বোঝা, existing implementation-এর integration gap ঠিক করা, এবং verified relevance labels দিয়ে repeatable retrieval benchmark তৈরি করা।

**Workflow:** প্রথমে concepts study হবে। User concepts শেষ হয়েছে নিশ্চিত না করা পর্যন্ত Day 7 coding শুরু হবে না। এই document-এ coding scope ও বর্তমান implementation-এর অবস্থা রাখা হয়েছে; এগুলো coding সম্পন্ন হয়েছে এমন দাবি নয়।

## Concept Study

### A. Retrieval Orchestration

1. Retrieval orchestrator কী এবং কেন দরকার?
2. Orchestrator বনাম retrieval strategy service
3. Query processing ও strategy selection
4. Vector retrieval বনাম hybrid retrieval
5. Query expansion ও multi-query retrieval
6. HyDE retrieval এবং hypothetical text কেন evidence নয়
7. Candidate merging, deduplication ও score/metadata preservation
8. Reranking এবং parent expansion-এর সঠিক ক্রম
9. Context assembly ও final answer generation
10. Original query, tenant filter ও metadata filter ধরে রাখা

### B. Strategy Selection and Configuration

11. সব strategy প্রতিটি request-এ চালালে latency কেন বাড়ে?
12. Request-level option বনাম environment default
13. Fallback strategy-ও কীভাবে একই tenant boundary মানবে
14. Backward-compatible API design
15. Strategy unavailable হলে সঠিকভাবে limitation প্রকাশ

### C. Retrieval Evaluation

16. Retrieval quality বনাম generated-answer quality
17. Ground truth, evaluation query, relevant document এবং relevance grade
18. Precision@K
19. Recall@K
20. Mean Reciprocal Rank (MRR)
21. Discounted Cumulative Gain ও nDCG@K
22. Empty results ও no-relevant-document query metric-এ কীভাবে handle হয়
23. Document-level বনাম chunk-level relevance
24. Same query ও same labels দিয়ে fair strategy comparison
25. ছোট synthetic fixture-এর সীমাবদ্ধতা

### D. Benchmark and Optimization

26. Vector, hybrid, hybrid+reranker, multi-query, HyDE, parent-child ও combined pipeline তুলনা
27. Candidate count বনাম final result count
28. Recall–precision trade-off
29. Latency–quality trade-off
30. Average latency, warm-up এবং local model variance
31. Evidence ছাড়া quality improvement claim না করা
32. Retrieval noise ও unsupported query detection

### E. Failure Handling and Observability

33. Query generation, HyDE, vector/keyword retrieval ও reranker failure
34. Partial failure বনাম complete retrieval failure
35. Empty results, invalid configuration ও timeout
36. Parent lookup fallback
37. Query generation time, retrieval time, reranking time, parent expansion time, context time ও total time
38. Stage counts, request correlation এবং sensitive log data এড়ানো

## Interview Review (সর্বোচ্চ ৫টি)

Concept study-এর পরে চাইলে প্রশ্নগুলো একবারে একটি করে দেখা হবে। `next` বললে পরের unanswered প্রশ্ন:

1. Retrieval orchestrator কীভাবে existing retrieval services coordinate করে, এবং original query ও tenant isolation কীভাবে ধরে রাখে?
2. Vector, hybrid, multi-query, HyDE, reranking ও parent expansion কি একই request-এ সবসময় চালানো উচিত? কেন?
3. Precision@K, Recall@K, MRR ও nDCG@K কী মাপে, এবং কোন ground truth লাগে?
4. No-relevant-document query ও empty retrieval result metric-এ কীভাবে handle করবে?
5. Retrieval strategy-র quality ও latency fairভাবে compare করতে benchmark কীভাবে design করবে?

## Existing Project Snapshot (Code Inspection: 2026-12-07)

### Current `/ask` flow

```text
POST /ask
  → RagService validates original question, tenant, K values and flags
  → MultiQueryService creates original + query variants (queryCount, default 3)
  → optional HyDEService generates an embedding in parallel
  → HybridRetrievalService searches every query (vector + PostgreSQL FTS + RRF)
  → optional HyDE embedding is searched through the hybrid service
  → mergeMultiQueryResults deduplicates by child chunk and preserves scores/ranks
  → Reranker scores candidates using the original question; fallback keeps retrieval order
  → optional ParentContextService expands/deduplicates parent content after reranking
  → buildRetrievedContext applies the character limit and deduplicates content
  → existing prompt generates an answer from stored context
```

Existing services are in `RagService`, `MultiQueryService`, `HyDEService`, `HybridRetrievalService`, `Reranker`, `ParentContextService`, and `buildRetrievedContext`. There is **no standalone Retrieval Orchestrator** yet. Day 7 should extract orchestration only if a separate service materially clarifies ownership; do not create a duplicate pipeline or change `/ask` response incompatibly.

### Implemented strategies and real controls

| Capability | Current implementation/control | Current limitation to resolve or document |
| --- | --- | --- |
| Vector search | `VectorDbService.semanticSearch`; `POST /vectors/search` | `/ask` does not expose a vector-only strategy selector. |
| Hybrid search | `KeywordRetrievalService` PostgreSQL FTS + `HybridRetrievalService` RRF; `POST /retrieval/hybrid` | `/ask` currently always uses hybrid retrieval. `similarityThreshold` filters vector results only; keyword results have their own `keywordMinScore`. |
| Multi-query | `MultiQueryService`; `/ask` `queryCount` (1–5, default 3) | No separate query-expansion service/flag; query generation failure already falls back to the original query. |
| HyDE | `HyDEService`; `/ask` `useHyde`, default `HYDE_ENABLED=false` | HyDE is combined with the normal multi-query/hybrid branch, not an isolated strategy switch. Hypothetical text is not a source. |
| Reranking | Existing `Reranker` runs after candidate merging in `/ask` | It is not currently request-configurable/off in `/ask`; on failure it keeps retrieval order. |
| Parent-child | `ParentContextService`; `/ask` `expandParentContext`, `maxExpandedParents`; env defaults below | It runs after reranking; Day 6 manual test was subsequently confirmed on 2026-12-06. |
| Context | `buildRetrievedContext`; `/ask` `maxContextChars` | Character limit is the actual control; do not label it a token limit. |

Relevant `/ask` request options already present: `topK`, `candidateTopK`, `vectorTopK`, `keywordTopK`, `rrfK`, `similarityThreshold` (legacy alias `minSimilarity`), `maxContextChars`, `queryCount`, `useHyde`, `expandParentContext`, and `maxExpandedParents`. Tenant ID is required. Do not add duplicate config names.

Existing environment defaults in `.env.example`: `HYDE_ENABLED`, `HYDE_NUM_PREDICT`, `HYDE_TIMEOUT_MS`, `PARENT_CONTEXT_ENABLED`, `PARENT_CONTEXT_MAX_PARENTS`. Hybrid defaults in `retrieval.types.ts`: vector/keyword topK 10, final topK 5, similarity threshold 0.5, keyword minimum score 0, RRF K 60. Reranker has no request-level enable flag today.

### Current failure behavior

- Multi-query generation failure falls back to original query.
- HyDE generation/embedding failure falls back to original-query embedding; regular retrieval can still succeed.
- Hybrid search tolerates one of vector or keyword retrieval failing; both failing is an error.
- All multi-query retrieval attempts failing returns a controlled service-unavailable response; reranker failure keeps retrieval ordering.
- Parent lookup failure falls back to child chunks; missing/legacy parent content also keeps child context.
- Empty context returns the existing “I do not know based on the provided context.” response.
- Final answer generation failure is returned as a gateway error.
- Retrieval and parent SQL paths are tenant-scoped. Preserve tenant constraints on every new path and fallback.

### Current observability

`RagService` logs query-generation duration, total retrieval duration, candidate count, rerank duration, ranked count, fallback use, context character count and source count. Hybrid logs vector/keyword/fused counts and ranks. HyDE logs generation/embedding success or fallback reason. It does **not** yet report separate vector, keyword, candidate-fusion, parent-expansion, context-assembly and total-retrieval stage durations in a consistent benchmark record; request correlation is not currently propagated. Avoid logging query text, hypothetical text or document contents when adding timing.

### Existing evaluation and benchmark code

- `src/ai/rag/evaluation/eval-dataset.ts` has two fixture documents and seven answer-quality cases.
- `rag-evaluator.ts` checks expected answer phrases, expected source title and unsupported/no-context cases. Its current `grounded` value is **not a full groundedness check**: any non-empty source list is treated as grounded. Day 7 must not report this as proof of faithfulness.
- `npm run eval:rag` tests answer behavior through `RagService`; it does not calculate Precision@K, Recall@K, MRR or nDCG. It uses a fixed `eval-tenant` and currently appends seed documents without cleanup; review/fix tenant isolation before using it repeatedly.
- Existing `npm run compare:retrieval`, `compare:hybrid`, `compare:rerank`, `compare:multi-query`, and `compare:hyde` scripts are separate comparisons with different labels/metrics. Some use fixed tenant IDs and delete rows for that tenant; do not treat them as a unified safe benchmark or run against a tenant containing user data.
- `compare:hyde` uses a unique generated tenant and reports a small fixture’s Recall@5, precision, unsupported-query noise and mean latency. It does not include parent-child results or the requested rank metrics.
- No verified aggregate Week 3 Day 7 benchmark results exist. Do not invent results or claim one strategy is better.

## Day 7 Coding Scope (After Concept Study)

### 1. Retrieval orchestration and compatibility

- Inspect current API/config again before coding.
- Create/extend one orchestration layer around existing services only if it removes current coupling without duplicating retrieval logic.
- Keep the original user query for reranking and answer generation; preserve each strategy query separately for retrieval.
- Add explicit strategy selection only where backed by an implemented service. Defaults must preserve existing `/ask` behavior.
- Carry tenant ID, source filters, scores, ranks, child/parent IDs and fallback metadata through merge and response.
- Do not run HyDE, query generation, reranking or parent expansion when that strategy is explicitly disabled.

### 2. Repeatable retrieval evaluation

- Extend existing evaluation infrastructure or add one dedicated retrieval benchmark entry point. Keep it separate from production answer generation.
- Reuse the existing fixture documents only after verifying their text. Add relevance labels only after checking each expected source against those documents; do not derive ground truth from the strategy output.
- Store source-title labels in the fixture and map them to freshly ingested document IDs at run time. Use an isolated, unique benchmark tenant per run, and only clean rows owned by that run.
- Use the same query set, relevance labels, K values, filters and tenant corpus for every strategy.
- Evaluate at document level by mapping each retrieved child chunk to its known seeded document; deduplicate multiple chunks from the same document before computing document-ranking metrics. Record child candidate counts separately. Parent expansion should not make extra child candidates appear.
- For queries with known relevant documents: compute P@K (`relevant in first K / K`), Recall@K (`relevant retrieved / all labeled relevant`), reciprocal rank of first relevant result, and binary nDCG@K. For a query with no relevant labels, report retrieval noise separately and mark ranking metrics `n/a`; for a labeled query with no hits, metrics are zero. Document the chosen macro averaging rule in code and output.
- Report candidate count, final unique-document count, mean latency, and preferably p50 latency. Exclude final LLM answer-generation time from retrieval strategy latency; report it separately if end-to-end RAG is measured.
- Print per-strategy/per-query results and an aggregate summary; no quality claim until the run produces evidence.

Minimum strategy matrix, limited to paths that can be executed:

1. Basic vector search.
2. Hybrid search.
3. Hybrid search + reranking.
4. Multi-query hybrid retrieval.
5. HyDE retrieval (clearly state that current production path also runs multi-query unless isolated mode is implemented).
6. Parent-child expansion after child retrieval/reranking.
7. Combined advanced pipeline using supported switches.

### 3. Stage timing and safe fallback

Record query processing, query generation, vector retrieval, keyword retrieval, candidate merging, reranking, parent expansion, context assembly and total retrieval duration where measurable. Retain existing fallback rules, expose meaningful fallback status in logs/benchmark records, and never fall back across tenants or use generated HyDE content as evidence.

## Automated Test Checklist

1. Orchestration uses only enabled strategies and preserves the original query.
2. Request/env strategy configuration defaults, overrides and invalid values.
3. Candidate merge/dedup preserves tenant and source/score metadata.
4. Reranker order and fallback; parent expansion after reranking and dedup.
5. Tenant isolation across normal and fallback retrieval paths.
6. Empty results, no-label evaluation queries, and strategy failures/timeouts.
7. P@K, Recall@K, MRR and nDCG@K formulas, including empty and no-relevant cases.
8. Benchmark strategies use identical queries/labels/K and unique tenant fixtures.
9. Stage latency is non-negative and associated with the correct stage.
10. Existing `/ask` callers and response fields remain backward compatible.

## Manual Terminal Guide (Finalize After Coding)

Project uses PostgreSQL/pgvector, local Ollama, and the backend. Existing backend start command is `npm run start:dev`; existing health/model routes are `GET /vectors/health` and `GET /vectors/models`. Existing endpoints include `POST /vectors/search`, `POST /retrieval/hybrid`, and `POST /ask`.

Current scripts present in `package.json`:

```bash
npm run eval:rag
npm run compare:retrieval
npm run compare:hybrid
npm run compare:rerank
npm run compare:multi-query
npm run compare:hyde
```

These are **existing, separate scripts**, not the Day 7 unified benchmark. Several seed or delete fixed tenant rows, so inspect/fix their isolation before asking the user to run them. Day 7 coding must add the exact unified benchmark command and document its flags only after the actual CLI is implemented. Then add real HTTP requests for supported strategy switches, fallback cases, parent expansion and response/log latency checks. No planned endpoint/property/command in this document should be presented as currently runnable.

## Documentation Synchronization

- This file is the single Day 7 concept, coding, evaluation and manual-testing spec; no duplicate progress tracker is being created.
- The roadmap links here and records only the current phase.
- Week 2 Day 7 remains the baseline answer-quality evaluation reference; Day 7 extends retrieval evaluation without claiming its current simple groundedness heuristic is sufficient.
- Week 3 Days 1–6 remain their implementation history. Current integration facts and known gaps above were checked against source code on 2026-12-07.
- After implementation, update this file with changed files, exact configuration/API, benchmark results if actually run, test/build/lint/type-check output, and verified manual commands/results.

## Current Workflow and Status

```text
Docs synchronized
  → Bangla concept study (before coding)
  → user confirms concepts complete
  → optional Top 5 interview review, one at a time
  → Day 7 implementation begins
  → automated evaluation/tests, typecheck, lint, build
  → user runs manual terminal guide
  → record observed benchmark and limitations
```

**Current status:** Day 7 source/docs inspection and this implementation/evaluation plan are complete. Concept study is next. **No Day 7 code, benchmark results, or tests have been added or claimed.**
