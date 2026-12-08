# Week 3 — Day 6

## Parent-Document Retrieval & Small-to-Big Retrieval

**আজকের লক্ষ্য:** ছোট child chunk দিয়ে সুনির্দিষ্টভাবে relevant তথ্য খুঁজে, তারপর সেই child-এর parent document বা সীমিত surrounding context answer generation-এ দেওয়া। Parent context-ও source document-এরই অংশ হবে; retrieved child/parent বাস্তব stored data, generated text নয়।

**Status: implementation, automated verification, database migration, and core manual terminal checks complete.** Corpus-level recall/latency evaluation remains optional follow-up. Concepts/Q&A আগে সম্পন্ন হয়েছে।

## Repository Inspection: Existing Design

- Stack: NestJS + TypeScript, Prisma, PostgreSQL/pgvector, local Ollama. `nomic-embed-text` produces 768-dimensional vectors.
- `Document` parent record হিসেবে cleaned full text nullable `content` field-এ রাখে; legacy rows-এ এটি null থাকতে পারে।
- `DocumentChunk.sourceDocumentId`-ই child-parent key। Composite FK `(sourceDocumentId, tenantId)` → `Document(id, tenantId)` tenant ownership-ও enforce করে।
- `/vectors/ingest` existing smart chunker ব্যবহার করে; parent ও child chunks এক Prisma transaction-এ লেখা হয়। Child content এবং 768 finite embedding values transaction-এর আগে validate হয়।
- Existing chunker semantic paragraph grouping চেষ্টা করে; default max chunk size 512 characters. Fixed-size ও hybrid helpers-ও আছে। Existing strategy অকারণে replace করা হবে না।
- `/ask` আগের hybrid/multi-query/HyDE retrieval এবং reranker reuse করে; reranking-এর পর optional parent expansion করে। `expandParentContext` request switch বা `PARENT_CONTEXT_ENABLED` setting দিয়ে চালু হয়; default off।
- একই parent-এর একাধিক child deduplicate হয়। Parent বড় হলে valid child offsets ঘিরে bounded window নেয়; legacy/missing body, invalid offsets বা lookup failure হলে child-only fallback হয়।
- Response metadata-তে `parentContextEnabled`, `expandedParentCount`, `parentExpansionFallbackCount`; expanded sources-এ `parentExpanded`, `parentTitle`, `parentSource`, `childChunkIds` থাকে। Score primary child-এরই থাকে।
- Read-only DB audit-এ migration-এর আগে 31 chunks-এর মধ্যে orphan বা tenant mismatch পাওয়া যায়নি। Additive migration 2026-12-06-এ apply হয়েছে; পরে 2 child-সহ একটি Day 6 fixture ingest ও যাচাই করা হয়েছে।

## Must-Learn Concepts

### A. Chunk Retrieval Limitations

1. Small Chunk Retrieval কী?
2. ছোট chunks-এর সুবিধা ও সীমাবদ্ধতা
3. Context Fragmentation কী?
4. Relevant chunk-এর surrounding context কখন দরকার?
5. Chunk Size বনাম Context Quality

### B. Parent-Child Retrieval

6. Parent Document কী?
7. Child Chunk কী?
8. Parent-Child Relationship
9. Parent-Child Chunking কী?
10. Parent ID ও Child ID
11. Parent Metadata বনাম Child Metadata
12. Parent Document Storage Strategy

### C. Small-to-Big Retrieval

13. Small-to-Big Retrieval কী?
14. Retrieval-এ ছোট chunk কেন ব্যবহার হয়?
15. Retrieved child থেকে parent context কীভাবে পাওয়া যায়?
16. Parent Expansion কী?
17. Parent Expansion বনাম normal chunk retrieval
18. Duplicate parent handling

### D. Retrieval Pipeline

19. Document ingestion
20. Parent document creation
21. Child chunk generation
22. Parent-child mapping
23. Child embedding generation
24. Child chunk retrieval
25. Parent document expansion
26. Context assembly
27. Final context selection

### E. Precision, Recall & Context

28. Small chunks কীভাবে precision-এ সাহায্য করে?
29. Parent expansion কীভাবে context completeness বাড়ায়?
30. Context noise
31. Duplicate context
32. Context window ও token budget
33. Parent expansion-এর trade-offs

### F. Advanced Integration

34. Parent-Child + Vector Search
35. Parent-Child + Hybrid Search
36. Parent-Child + Reranking
37. Parent-Child + Multi-Query
38. Parent-Child + HyDE
39. Metadata filtering
40. Complete Parent-Child RAG Architecture

### G. Production Considerations

41. Parent document storage
42. Database relationship design
43. Parent-child deletion handling
44. Document update ও re-indexing
45. Missing parent handling
46. Latency ও storage trade-offs

## Top 5 Interview Questions

প্রশ্নগুলো একবারে একটি করে আলোচনা হবে; user `next` বললে পরের প্রশ্ন আসবে।

1. What is Parent-Child Retrieval and why is it used in RAG?
2. What is Small-to-Big Retrieval and how does it work?
3. Why do we retrieve small chunks but provide larger parent context to the LLM?
4. How do you prevent duplicate parent documents and excessive context expansion?
5. How would you integrate Parent-Child Retrieval with Hybrid Search, Reranking, and HyDE?

## Implemented Coding Design

```text
Original document
  → store parent record/content
  → existing cleaner/chunker creates small child chunks
  → embed/store children with parent mapping
  → existing vector/hybrid retrieval finds children
  → existing reranker ranks children using original query
  → expand selected children to bounded parent context
  → deduplicate parents and enforce current context budget
  → answer from stored source context; return child/parent source metadata
```

### Data Model and Migration

- Existing `Document` is parent and `DocumentChunk` is child. No duplicate parent ID was added.
- Parent body is nullable for backwards compatibility; old data remains child-only until re-ingested.
- The baseline migration supports clean databases; the additive parent-content/index/FK migration supports an existing schema.
- For the existing database, mark the matching baseline as applied before deploying the additive migration. No reset or migration was run against the user's DB.

### Implemented Requirements

1. Reuse existing Document/DocumentChunk and existing smart chunking.
2. Store parent content while keeping legacy content nullable and enforcing tenant-aware parent/child mapping.
3. Embed child chunks only; preserve existing embedding model/dimensions.
4. Preserve parent/child mapping and offsets/metadata.
5. Retrieve child chunks with existing hybrid retrieval and filters.
6. Reuse existing reranker and pass it the original question plus child chunk text.
7. Expand only after child ranking; deduplicate by parent/document ID.
8. Bound expansion by the existing `maxContextChars` behavior and a configurable parent/expansion limit. Inspect current defaults first; avoid inventing unmeasured limits.
9. Use bounded windows around child offsets for large parents; missing parent bodies or invalid offsets fall back to the child result.
10. Keep child and parent source identifiers/metadata in `/ask` response without citing generated content.
11. Make feature behavior configurable and preserve the existing child-only retrieval path for regression comparison.
12. Parent plus children are inserted atomically. Each ingest creates a new document ID; no in-place re-index endpoint was added.
13. Handle missing parent, empty child set, duplicate children/parents, DB/embedding failures, no results, reranker failure, and tenant boundary violations without crossing tenant data.
14. Do not implement Agentic RAG, Knowledge Graph RAG, fine-tuning, ColBERT, late interaction, distributed retrieval, paid APIs, or large GPU-only models.

## Testing Requirements

Automated tests should cover:

1. Parent document creation.
2. Child chunk generation and offsets.
3. Correct child-parent and tenant relationship.
4. Child embeddings and dimension validation.
5. Child retrieval, including hybrid retrieval.
6. Parent expansion after reranking.
7. Multiple children resolving to one parent.
8. Duplicate parent/context removal.
9. Missing parent fallback.
10. Empty document/child handling.
11. Context budget and expansion limit.
12. Original query reaches reranker and final answer generation.
13. Document update/re-index failure leaves old data usable.
14. Tenant isolation on child retrieval and parent expansion.
15. No result and reranker failure.
16. Existing Week 2/Week 3 RAG regression tests.

Use local mocks for unit tests; database integration tests must use the repository's actual setup and avoid destructive resets.

## Manual Terminal Guide

Existing verified routes: `POST /vectors/ingest`, `POST /vectors/search`, `POST /ask`, `GET /vectors/health`, `GET /vectors/stats`. No parent-inspection endpoint currently exists, so do not invent one. After schema/API design, document a safe read-only SQL command using actual connection configuration (or add an endpoint only if implementation requires it).

Run from the project root. Keep the backend in Terminal 1 and use Terminal 2 for these commands. Do not paste DB credentials into chat.

### 1. Apply migration to the existing database

Stop the backend first. Back up the DB, mark the pre-existing schema baseline applied (this does not replay baseline DDL), then deploy the additive Day 6 migration:

```bash
set -a
. ./.env.local
set +a
pg_dump "$DATABASE_URL" > "backup-before-week3-day6-$(date +%Y%m%d-%H%M%S).sql"
npx prisma migrate resolve --applied 20261206000000_baseline
npx prisma migrate deploy
npx prisma generate
```

Expected: backup file created; Prisma reports the Day 6 migration applied. For a genuinely empty DB, skip `migrate resolve` and run `npx prisma migrate deploy`. If `pg_dump` is missing, install PostgreSQL client tools first.

### 2. Start backend and check services

Terminal 1:

```bash
npm run start:dev
```

Terminal 2:

```bash
curl -i http://localhost:3000/vectors/health
curl -i http://localhost:3000/vectors/models
```

Expected: HTTP 200, `ollamaRunning: true`, and `nomic-embed-text` listed.

### 3. Ingest a parent with child chunks

```bash
curl -i -X POST http://localhost:3000/vectors/ingest \\
  -H 'Content-Type: application/json' \\
  -d '{"title":"Day 6 parent-child manual test","tenantId":"day6-parent-child-manual","source":"day6-manual.txt","content":"Refund policy: customers may request a refund within 30 days from the billing page. The finance team reviews refund requests within five business days. If approved, the refund is returned to the original payment method. For billing questions, contact billing support. Parking policy: employees must register their vehicle with office administration before using the staff parking area. Visitors should use marked visitor spaces."}'
```

Expected: HTTP 201 with `documentId` and `chunkCount`. Save the ID. Each ingestion creates a new document.

### 4. Verify parent-child mapping (read-only)

Load `.env.local` in Terminal 2 if needed. Replace `PASTE_DOCUMENT_ID` with the response ID:

```bash
set -a; . ./.env.local; set +a
psql "$DATABASE_URL" -c "SELECT d.id AS parent_id, d.title, length(d.content) AS parent_chars, c.id AS child_id, c.\"tenantId\", c.\"chunkIndex\", c.metadata->>'startChar' AS start_char, c.metadata->>'endChar' AS end_char FROM \"Document\" d JOIN \"DocumentChunk\" c ON c.\"sourceDocumentId\"=d.id AND c.\"tenantId\"=d.\"tenantId\" WHERE d.id='PASTE_DOCUMENT_ID' AND d.\"tenantId\"='day6-parent-child-manual' ORDER BY c.\"chunkIndex\";"
```

Expected: non-null parent length, children with matching parent/tenant, indexes and offsets. Query is read-only.

### 5. Compare child-only and parent-expanded `/ask`

```bash
curl -sS -X POST http://localhost:3000/ask \\
  -H 'Content-Type: application/json' \\
  -d '{"question":"How long does the finance team review a refund request?","tenantId":"day6-parent-child-manual","queryCount":1,"candidateTopK":10,"topK":3,"expandParentContext":false}'
```

Expected answer: five business days; `retrieval.parentContextEnabled` is false.

```bash
curl -sS -X POST http://localhost:3000/ask \\
  -H 'Content-Type: application/json' \\
  -d '{"question":"How long does the finance team review a refund request?","tenantId":"day6-parent-child-manual","queryCount":1,"candidateTopK":10,"topK":3,"expandParentContext":true,"maxExpandedParents":2,"maxContextChars":2000}'
```

Expected: grounded answer; `parentContextEnabled:true`, usually `expandedParentCount:1`, and source fields `parentExpanded:true`, `parentTitle`, `parentSource`, `childChunkIds`. Child hits from one parent produce one expanded source. Legacy/missing parent content falls back to the real child and increments the fallback count.

### 6. Check no-result and tenant isolation

```bash
curl -sS -X POST http://localhost:3000/ask \\
  -H 'Content-Type: application/json' \\
  -d '{"question":"What is the lunar parking permit expiration date?","tenantId":"day6-parent-child-manual","queryCount":1,"candidateTopK":10,"topK":3,"similarityThreshold":0.95,"expandParentContext":true}'
```

Expected: “I do not know based on the provided context.” The hybrid keyword branch can still return a low-relevance candidate even when no vector result passes the threshold; in that case `sources` may be non-empty (often with `rerankerScore:0`). An empty `sources` array means both retrieval branches found no candidates. Repeating with another tenant ID must not return this test document.

Optional: set `PARENT_CONTEXT_ENABLED=true` and `PARENT_CONTEXT_MAX_PARENTS=2` in `.env.local`, restart backend, and omit `expandParentContext`; the environment default enables expansion. Per-request boolean overrides it.

Automated tests cover same-parent dedup, bounded offsets, missing/legacy parents, invalid offsets, DB failure fallback, tenant isolation, and empty results. New FK prevents missing-parent rows; do not break referential integrity manually. Live recall/latency evaluation is not claimed until measured on your corpus.

### Manual Verification Results (2026-12-06)

- Existing database baseline marked applied and additive parent-child migration deployed successfully; Prisma Client generated successfully.
- Health check returned HTTP 200 with Ollama running and 31 pre-test chunks/documents.
- Ingest created parent `5c58e7fd-6cb1-4a68-bc81-d02b30b5973e` with 2 child chunks. Read-only SQL confirmed both children share the parent and tenant and have offsets `0–500` and `500–891` for an 889-character parent.
- Child-only `/ask` answered “five business days” and returned two child sources with `parentContextEnabled:false`.
- Parent-expanded `/ask` answered consistently, deduplicated both child hits into one source, and returned `parentExpanded:true`, two `childChunkIds`, `expandedParentCount:1`, and fallback count 0.
- High-threshold unrelated question abstained with “I do not know based on the provided context.” Hybrid keyword retrieval still returned a low-score source; this is expected because the vector similarity threshold only filters vector candidates.
- Direct vector search under a different tenant returned zero results, confirming the test document was isolated.

## Documentation Synchronization

- Main roadmap links here; it remains the only progress overview.
- This file is the Day 6 learning, design, coding, testing, and terminal guide.
- There are no separate current database/API architecture documents in `docs/`; if implementation changes schema or response shape, update Prisma comments and this file, and add/update API docs only if a durable API reference is introduced.
- Keep Week 2 and Week 3 Day 1–5 docs intact. Day 6 is not complete until implementation, tests, docs, and manual evaluation are verified.

## Day 6 Workflow and Status

```text
Concept reading
  → Top 5 interview Q&A (one-by-one via `next`)
  → user asks to start coding
  → inspect live schema/data and migration approach
  → implement incrementally
  → automated tests
  → manual terminal guide/tests
  → sync docs and report results
```

**Current status: implementation, migration, automated tests, and core manual terminal checks are complete. Corpus-level recall/latency comparison has not been run.**
