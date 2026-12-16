# Week 10 — Vector Database and Advanced Search

## Existing pieces reused

The project already stores document chunks in PostgreSQL/pgvector, generates 768D `nomic-embed-text` vectors, validates vectors, and performs tenant-scoped cosine Top-K search. Week 3 already supplies PostgreSQL full-text keyword retrieval (`ts_rank_cd`) and reciprocal rank fusion (RRF). This week extends those paths instead of creating a second database or search engine.

The configured database was inspected read-only: PostgreSQL 16.16, pgvector 0.6.0. The existing vector columns are fixed at 768 dimensions for legacy search; Week 9's versioned vectors can have different dimensions and remain isolated by model profile.

## Week 10 changes

- Additive migration `20261216120000_week10_vector_indexes` adds a partial HNSW cosine index on non-null 768D `DocumentChunk.embedding` values (`m=16`, `ef_construction=64`). Existing records are untouched.
- `GET /vectors/indexes` reports HNSW indexes found in `pg_indexes` and describes which vector path uses approximate versus exact search.
- `DELETE /vectors/documents/:documentId` requires `tenantId`; delete is filtered by both document and tenant. Database cascade removes child chunks and all `DocumentEmbedding` profiles, avoiding orphan vectors.
- Existing `POST /retrieval/hybrid` continues to merge keyword and vector lists with RRF, deduplicate by chunk ID, and enforce tenant scope. PostgreSQL full text is a lexical ranker, not true BM25.

### Search trade-offs

Exact nearest-neighbor search scores every eligible vector and is a useful small-corpus baseline. HNSW is approximate: it trades index memory/build time and insert cost for candidate search speed; recall depends on graph/query settings and filters. The migration is explicit; the application does not claim an improvement until a representative benchmark compares indexed plans/latency and Recall@K. IVFFlat was not added because corpus size and training-list needs have not been established; do not build it blindly on this learning dataset. The mixed-dimension Week 9 table remains on exact profile-filtered search.

Metadata filtering in existing Week 3 retrieval currently supports tenant plus source document ID. The controller still receives tenant ID in the body to follow the existing learning API convention; production must derive tenant identity from authenticated request context.

## Apply migration and run

```bash
set -a
. ./.env.local
set +a
npx prisma migrate deploy
```

Do not use `prisma migrate reset`.

Check installed index metadata:

```bash
curl -sS http://localhost:3000/vectors/indexes
```

After migration, expect `DocumentChunk_embedding_cosine_hnsw_idx` in `indexes`. Before migration it can be absent; that is not silently treated as an index-performance result.

Hybrid semantic + keyword search (existing API):

```bash
curl -sS -X POST http://localhost:3000/retrieval/hybrid \
  -H 'Content-Type: application/json' \
  -d '{"query":"How long does billing review a refund?","tenantId":"YOUR_TENANT","vectorTopK":10,"keywordTopK":10,"finalTopK":5,"similarityThreshold":0.4,"keywordMinScore":0}'
```

Tenant-scoped document delete (this permanently removes that tenant's document and cascaded chunks/vector records):

```bash
curl -i -X DELETE http://localhost:3000/vectors/documents/YOUR_DOCUMENT_ID \
  -H 'Content-Type: application/json' \
  -d '{"tenantId":"YOUR_TENANT"}'
```

The route returns `{"deleted":false}` if the document is absent for that tenant. It does not disclose whether another tenant owns that ID.

Inspect actual query plan and benchmark only after choosing a representative tenant/corpus. Do not compare tiny sample timings as evidence of HNSW benefit. IVFFlat can be considered after enough representative vectors exist and the list/probe parameters can be measured.

## Automated coverage and status

Unit tests cover tenant-scoped deletion contract, catalog index reporting, and prior hybrid RRF behavior. Automated checks and migration validation are recorded in the Week 10 roadmap table. Database migration and learner terminal checks are intentionally separate from automated tests.
