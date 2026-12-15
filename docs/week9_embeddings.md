# Week 9 — Embeddings and Versioned Vector Search

## Scope and repository audit

This is a backend-only learning module added to the existing NestJS project. It extends Week 2/3's `EmbeddingService`, `VectorDbService`, `Document`, `DocumentChunk`, PostgreSQL, and pgvector setup. Existing chunking and advanced retrieval remain in place. No frontend, second database, model download, or package installation was added.

The project already uses Ollama, `nomic-embed-text`, PostgreSQL 16 with pgvector 0.6, Prisma, Zod, Ajv, and Jest. Docker already has a pgvector-capable PostgreSQL image. The existing Week 6 provider module is for chat/generation; Week 7's Zod/Ajv validation is reused for request validation patterns; Week 8's tool registry is separate and unchanged. Existing vector search expects 768-dimensional vectors in `DocumentChunk.embedding vector(768)`. The Week 9 API now uses the current Ollama `POST /api/embed` API and measures vector dimensions from actual provider responses. It also checks `/api/show` capabilities so an installed chat-only model is not reported or accepted as an embedding model. The local `nomic-embed-text` provider was manually smoke-tested during implementation: batch input of three strings returned three finite 768-value vectors. That is a provider smoke test, not a learner-run API/database verification.

### Embeddings in plain language

An embedding model maps text to a list of numbers. The numbers are coordinates learned from model training; they can represent useful statistical patterns in text, but they are not a human-like understanding or a guarantee that two sentences mean the same thing. For example, “I want to buy a new laptop” and “I am looking for a computer” may be near one another because the model learned related usage patterns. “The weather is sunny today” may be farther away. Test this behavior with a particular model and dataset rather than assuming it.

The vector's **dimension** is its number of coordinates. A 768-dimensional vector has 768 numbers. Dimension is not an accuracy score. Vectors from different models or model versions are separate coordinate spaces, even when their dimensions happen to match. A document vector and its query vector must use the same provider, model, model digest/version, and dimensions to compare reliably.

**Document embeddings** are generated from stored chunks. **Query embeddings** are generated for the user's search text and are not stored by this API. Semantic search ranks stored chunk vectors against the query vector. This Week 9 route uses pgvector cosine distance and returns `similarity = 1 - cosine_distance`.

An embedding model generates vectors; a generative LLM generates text. Both can be served by Ollama, but their capabilities differ. The service checks the installed model's declared capabilities before embedding.

## Architecture

```mermaid
flowchart TD
  A[Text or search query] --> B[NestJS request validation]
  B --> C[EmbeddingService]
  C --> D[Ollama /api/embed]
  D --> E[Finite vector and dimension validation]
  E --> F{Operation}
  F -->|generate| G[Return measured model profile and vector]
  F -->|document| H[Read tenant-scoped existing chunks]
  H --> I[Generate all controlled batches]
  I --> J[Transactional versioned pgvector upsert]
  F -->|search| K[Generate query vector]
  K --> L[pgvector cosine search with exact profile and tenant filters]
  L --> M[Return ranked chunks and compatibility status]
```

### Main files

| File | Purpose |
| --- | --- |
| `src/vectors/embedding.service.ts` | Reusable Ollama provider client; `/api/embed`, installed model capability checks, batch/order/dimension validation, timeout, cancellation, and safe metadata logging. Compatibility methods keep Week 2 callers working. |
| `src/vectors/embedding.controller.ts` | Week 9 API: model info, single/batch generation, metric calculation, document re-embedding, semantic search, and model comparison. |
| `src/vectors/vector-metrics.ts` | Shared finite-vector validation, cosine similarity, dot product, and Euclidean distance. |
| `src/vectors/vector-db.service.ts` | Stores and searches versioned vectors with parameterized Prisma raw SQL and tenant/profile filters; keeps legacy 768D retrieval supported. |
| `src/vectors/vector.controller.ts` | Existing ingest now records the actual provider profile and writes a Week 9 record alongside the legacy vector; current model reporting is configuration-based. |
| `prisma/schema.prisma` | Adds `DocumentEmbedding` with per-row vector dimension and model/profile metadata, related to an existing chunk. |
| `prisma/migrations/20261215120000_week9_versioned_embeddings/migration.sql` | Additive table/index/FK migration. It does not rewrite or delete existing data. |
| `.env.example` | Documents bounded timeout, input-size, and batch-size settings. |
| `src/vectors/*.spec.ts` | Deterministic provider, controller, metric, and storage tests with mocked provider/database calls. |

## Provider, batching, and configuration

The configured default is `EMBEDDING_MODEL` (defaults to `nomic-embed-text`) and `OLLAMA_BASE_URL` (defaults to `http://127.0.0.1:11434`). The service sends one native Ollama batch request with `input: string[]`; returned order is preserved. It rejects partial result counts, empty/non-finite vectors, and inconsistent dimensions instead of fabricating, padding, or truncating vectors. `truncate: false` asks Ollama not to silently shorten inputs.

Defaults: `EMBEDDING_TIMEOUT_MS=60000`, `EMBEDDING_MAX_TEXT_CHARS=12000`, and `EMBEDDING_MAX_BATCH_SIZE=16`. Values are bounded in code. A document upsert generates all controlled batches before writing any of them; at most 256 chunks are read. Storage happens in one transaction, and a failed provider batch therefore does not leave a partially re-embedded document. There is no queue or unbounded parallel fan-out.

Ollama documents `POST /api/embed` as accepting one string or an array and supports explicit dimensions for models that support them. This implementation uses the provider's natural model dimensions and records them; it does not force another size. [Ollama embedding API](https://github.com/ollama/ollama/blob/main/docs/api.md).

## Storage, compatibility, and model changes

The existing `DocumentChunk.embedding vector(768)` remains intact for Week 2/3 retrieval and old records. Week 9 adds `DocumentEmbedding.embedding vector` with a dimension constraint and a composite tenant-scoped foreign key to the existing chunk. Each row stores provider, model, Ollama digest/version, dimensions, timestamps, and optional metadata. A unique key makes re-embedding the same chunk with the same exact profile an upsert. A different model digest or dimensions creates a separate profile and leaves old vectors available.

Week 9 search filters by **tenant + provider + model + digest/version + dimensions** before cosine ranking. It never compares across model profiles. If a tenant has vectors but none matching the active profile, response compatibility is `model_or_version_mismatch` and includes available profile metadata. If there are no vectors, compatibility is `no_matching_embeddings`. Existing `/ask` and `/vectors/search` retain their legacy 768D path; use `/ai/embeddings/search` for versioned profiles and non-768D models. The legacy ingest/search path is still tied to the existing 768D column.

The migration is additive and preserves stored documents and chunks. Apply it with the command below; do not reset the database. Rollback, if needed, requires a deliberate SQL migration that drops only the new `DocumentEmbedding` table and `DocumentChunk` composite index after deciding what to do with versioned records. Do not run rollback blindly.

The API follows this project's existing vector-controller pattern: callers pass `tenantId`. Queries and document reads are tenant-filtered in SQL, and the FK ensures an embedding cannot attach to another tenant's chunk. In production, derive tenant identity from authenticated server-side identity instead of trusting a request-body tenant value; this learning endpoint does not add a new authentication system.

## Similarity and distance metrics

For vectors `A` and `B` of equal length:

```text
dot(A, B) = Σ(Aᵢ × Bᵢ)
cosine(A, B) = dot(A, B) / (||A|| × ||B||)
euclidean(A, B) = √Σ(Aᵢ − Bᵢ)²
```

Cosine measures angle and is between -1 and 1 for nonzero finite vectors. For a zero vector, cosine is mathematically undefined; the API returns JSON `null` and status `undefined_for_zero_vector`. Dot product is affected by both angle and vector magnitude. Euclidean distance is nonnegative, with smaller values indicating closer coordinates. Similarity is a larger-is-closer score; distance is a smaller-is-closer score. Their raw values are not interchangeable, and no universal threshold is asserted.

Example: `A=[1,0]`, `B=[0,1]`: dot product `0`, cosine `0`, Euclidean distance `√2 ≈ 1.4142`. For `[1,0]` and `[2,0]`: dot `2`, cosine `1`, distance `1`; this illustrates magnitude sensitivity in dot product and Euclidean distance.

## API reference

All routes below are implemented under `/ai/embeddings`. Request bodies are strict; unknown fields are rejected. Provider/network failures use Nest's normalized HTTP errors. Vectors contain real provider values; examples with short vectors below are only metric demonstrations.

### Installed embedding models

```http
GET /ai/embeddings/models
```

Shows configured model, locally installed models, model digest, size, actual `/api/show` capabilities, and dimensions only after a real embedding response measured them. Chat-only installed models are identified as non-embedding models.

### Generate one or many

```bash
curl -sS -X POST http://localhost:3000/ai/embeddings/generate \
  -H 'Content-Type: application/json' \
  -d '{"text":"I need help with my invoice payment."}'
```

Response fields include `provider`, `model`, `version`, measured `dimensions`, the full actual `embedding`, `inputLength`, and `latencyMs` (plus provider token usage when supplied). For the current local `nomic-embed-text`, the verified dimension was 768; do not assume that for another model.

```bash
curl -sS -X POST http://localhost:3000/ai/embeddings/generate-batch \
  -H 'Content-Type: application/json' \
  -d '{"texts":["I need help with my invoice.","How do I check my payment status?","I want to update customer details."]}'
```

Response includes `embeddings` in input order, `batchSize`, per-input lengths, common profile, and provider latency. Empty, oversized, or partially returned batches fail rather than silently succeeding.

### Calculate metrics

```bash
curl -sS -X POST http://localhost:3000/ai/embeddings/similarity \
  -H 'Content-Type: application/json' \
  -d '{"vectorA":[1,0],"vectorB":[0,1]}'
```

Expected fields: `dotProduct: 0`, `cosineSimilarity: 0`, `euclideanDistance: 1.414...`, `dimensions: 2`. Mismatched lengths or non-finite values return HTTP 400.

### Embed an existing document's chunks

First ingest a small fixture using the existing `/vectors/ingest` endpoint. This creates a document and chunks using the normal project chunker:

```bash
curl -sS -X POST http://localhost:3000/vectors/ingest \
  -H 'Content-Type: application/json' \
  -d '{"title":"Week 9 embedding demo","tenantId":"week9-embedding-demo","source":"week9-manual.txt","content":"Refund requests are reviewed within five business days. Contact billing support with your invoice number."}'
```

Copy the returned `documentId`, then re-embed that existing tenant-owned document under the chosen installed profile:

```bash
curl -sS -X POST http://localhost:3000/ai/embeddings/documents/PASTE_DOCUMENT_ID \
  -H 'Content-Type: application/json' \
  -d '{"tenantId":"week9-embedding-demo"}'
```

Replace `PASTE_DOCUMENT_ID` with the ID from the preceding response. Expected result: `chunkCount`, `storedCount`, and a profile with the actual model digest and dimensions. A nonexistent document under another tenant returns 404. More than 256 chunks returns 400.

### Tenant-scoped semantic search

```bash
curl -sS -X POST http://localhost:3000/ai/embeddings/search \
  -H 'Content-Type: application/json' \
  -d '{"query":"How long does a refund review take?","tenantId":"week9-embedding-demo","limit":5}'
```

Expected response includes the query profile, ranked chunk content and cosine similarity, `totalResults`, `noRelevantContext`, and compatibility status (`matching_profile`, `compatible_profile_no_results`, `model_or_version_mismatch`, or `no_matching_embeddings`). Try the same request with `tenantId` set to `week9-other-tenant`: expect zero results. The route never accepts a vector supplied by the caller for retrieval.

### Compare two local models

```bash
curl -sS -X POST http://localhost:3000/ai/embeddings/compare \
  -H 'Content-Type: application/json' \
  -d '{"texts":["I want to buy a new laptop.","I am looking for a computer.","The weather is sunny today."],"modelA":"nomic-embed-text","modelB":"all-minilm:l6-v2"}'
```

This compares each model's dimensions, latency, output validity, and pairwise scores **within that model**. Raw scores from different models are not directly comparable and do not establish accuracy. This second model is not installed by the implementation. If you choose to try it, the Ollama library lists `all-minilm:l6-v2` at about 46 MB with a 384-value embedding; verify current compatibility on your machine first. No model was downloaded automatically. [Ollama all-minilm model](https://ollama.com/library/all-minilm%3Al6-v2).

If the model is absent, generation returns 404 and the command will not download it. Optional manual install: `ollama pull all-minilm:l6-v2`. On this 8 GB CPU laptop it is small relative to the currently installed chat model, but inference speed still depends on system load.

After embedding the fixture with the second model, search with `{"model":"all-minilm:l6-v2"}`. Old nomic vectors remain. Searching an existing tenant's vectors with a model/digest not stored for that tenant returns `model_or_version_mismatch`; matching model and vector dimensions alone are insufficient.

### Negative, isolation, and mismatch checks

The configured text maximum is 12,000 characters and batch maximum is 16 by default. These commands exercise boundary failures without installing packages:

```bash
# Empty input: expect HTTP 400.
curl -i -sS -X POST http://localhost:3000/ai/embeddings/generate \
  -H 'Content-Type: application/json' -d '{"text":"   "}'

# 12,001 characters: expect HTTP 400 with the configured character-limit message.
node -e 'process.stdout.write(JSON.stringify({text:"x".repeat(12001)}))' |
  curl -i -sS -X POST http://localhost:3000/ai/embeddings/generate \
    -H 'Content-Type: application/json' --data-binary @-

# 17 entries: expect HTTP 400 with the batch-size limit.
node -e 'process.stdout.write(JSON.stringify({texts:Array.from({length:17},(_,i)=>`text ${i}`)}))' |
  curl -i -sS -X POST http://localhost:3000/ai/embeddings/generate-batch \
    -H 'Content-Type: application/json' --data-binary @-

# Unequal vector lengths: expect HTTP 400 dimension mismatch.
curl -i -sS -X POST http://localhost:3000/ai/embeddings/similarity \
  -H 'Content-Type: application/json' \
  -d '{"vectorA":[1,0],"vectorB":[1,0,0]}'

# Well-formed but uninstalled Ollama model: expect HTTP 404; it is not auto-pulled.
curl -i -sS -X POST http://localhost:3000/ai/embeddings/generate \
  -H 'Content-Type: application/json' \
  -d '{"text":"hello","model":"week9-model-that-is-not-installed"}'
```

For tenant isolation, search with another tenant ID and expect an empty result list:

```bash
curl -sS -X POST http://localhost:3000/ai/embeddings/search \
  -H 'Content-Type: application/json' \
  -d '{"query":"refund review time","tenantId":"week9-other-tenant"}'
```

For model mismatch, first re-embed the fixture with the optional second model, then run the same query once with `model:"nomic-embed-text"` and once with `model:"all-minilm:l6-v2"`. Search results must contain only rows from the exact profile used to embed; if that tenant has another profile but none matching, expect `compatibility:"model_or_version_mismatch"` and an empty `results` array. If you only have one model installed, install the optional second model manually as above before attempting this check.

## Validation and failure behavior

- Empty/whitespace text and empty batches are rejected; text, batch, model name, vector dimensions, and result limits have bounds.
- The service uses `AbortSignal.timeout` and accepts caller cancellation signals.
- Ollama must have the selected model installed and declare `embedding` capability; model listing does not guess capabilities based on model names.
- The returned vector count must equal input count; every coordinate must be finite, non-empty, and all vectors in one batch must have equal dimensions.
- A provider response with a changed/invalid model profile is not stored. Re-embedding computes all batches before one storage transaction.
- Similarity endpoints reject mismatched dimensions. Vectors are never padded or truncated by application code.
- Search returns an empty result set normally when no compatible vectors match; incompatible stored profiles are surfaced separately.
- Logs include provider, model, digest prefix, dimensions, counts, sizes, and timing, but not input text or embeddings.

## Automated verification

No packages were installed; existing NestJS, Ollama HTTP, Zod, Prisma, pgvector, and Jest are sufficient. `nomic-embed-text` was available and exercised via the actual local Ollama `/api/embed`; unit tests mock provider/database calls and do not require paid APIs.

Run the focused tests:

```bash
npx jest --runInBand --silent src/vectors/embedding.service.spec.ts src/vectors/embedding.controller.spec.ts src/vectors/vector-metrics.spec.ts src/vectors/vector-db.service.spec.ts src/vectors/vector.controller.spec.ts
```

Run all tests, type-check, and build:

```bash
npm test -- --runInBand --silent
npx tsc --noEmit
npm run build
```

Run the changed TypeScript lint check without the repository's auto-fixing lint script:

```bash
npx eslint src/vectors/embedding.service.ts src/vectors/embedding.service.spec.ts src/vectors/embedding.controller.ts src/vectors/embedding.controller.spec.ts src/vectors/vector-metrics.ts src/vectors/vector-metrics.spec.ts src/vectors/vector-db.service.ts src/vectors/vector-db.service.spec.ts src/vectors/vector.controller.ts src/vectors/vector.controller.spec.ts src/vectors/vector.module.ts
```

Validate/generate Prisma artifacts:

```bash
set -a
. ./.env.local
set +a
npx prisma validate
npx prisma generate
```

Apply the additive migration to the configured database before using document storage/search:

```bash
set -a
. ./.env.local
set +a
npx prisma migrate deploy
```

Do not run `prisma migrate reset`.

## Known limitations

- Ollama digest identifies the installed model artifact, not every possible runtime setting. The API currently uses natural output dimensions and no custom embedding dimension override.
- The Week 9 versioned vector table does not add a pgvector ANN index because it can contain mixed dimensions/profiles; this educational table uses exact filtered cosine ordering. Large scale may need per-profile indexes/partitioning after workload measurement. [pgvector project](https://github.com/pgvector/pgvector).
- The old Week 2/3 retrieval column remains fixed to 768 dimensions. Versioned model profiles are queried with the Week 9 search route; changing the default model to a different dimension is not a migration of the old RAG index.
- `tenantId` is passed by the caller to match existing learning endpoints. Tenant filtering is implemented, but production authentication must bind tenant identity server-side.
- Similarity scores describe a model/metric/query's geometry; they are not calibrated confidence and have no universal good/bad threshold.
- The `compare` route is a small exploratory sample, not an accuracy benchmark. A labeled retrieval evaluation set is required to compare task quality.
- The optional second-model comparison has not been manually run because only `nomic-embed-text` is installed.

## Learner terminal verification (2026-12-15)

The learner applied migration `20261215120000_week9_versioned_embeddings` with `prisma migrate deploy`; it completed successfully. They then ran these checks against the running NestJS service:

| Check | Observed result |
| --- | --- |
| `GET /ai/embeddings/models` | HTTP 200. `nomic-embed-text:latest` reports `supportsEmbeddings:true`; `llama3.2:3b` reports `false`. |
| Generate one vector | HTTP 201, provider `ollama`, model `nomic-embed-text`, measured 768 dimensions. |
| Batch generation | 3 inputs returned 3 vectors, each 768 dimensions. |
| Metric calculation | `[1,0]` vs `[0,1]`: dot 0, cosine 0, Euclidean distance `1.4142135623730951`. |
| Ingest and re-embed fixture | Ingest created one chunk; versioned endpoint returned `storedCount:1` and the 768D model digest profile. |
| Semantic search | Returned the tenant's refund-policy chunk, similarity about `0.7755`, compatibility `matching_profile`. |
| Cross-tenant search | Other tenant returned no results (`noRelevantContext:true`). |
| Empty and oversized text | Empty text and 12,001-character text both returned HTTP 400. |
| Dimension mismatch | Unequal vector lengths returned HTTP 400 with the expected dimension-mismatch message. |
| Unavailable model | Returned HTTP 404; no download was attempted. |
| Chat-only model as embedder | `llama3.2:3b` returned HTTP 400 because it does not declare embedding capability. |
| Oversized batch | 17 texts returned HTTP 400; configured maximum is 16. |
| Cross-tenant document re-embedding | Other tenant received HTTP 404 for the document. |

These results verify the default local embedding flow and tenant boundaries. The learner has not installed a second embedding model, so cross-model latency/score comparison and a stored-profile mismatch using a second model have not been manually run. Automated tests cover the query profile filters. Do not count the optional second-model comparison as manually verified.
