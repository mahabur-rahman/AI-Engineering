-- Week 10: add an ANN index for the existing fixed 768D vector column.
-- The existing table remains the source of truth; no records are rewritten.
-- HNSW is supported by the already-enabled pgvector extension (verified 0.6.0).
CREATE INDEX "DocumentChunk_embedding_cosine_hnsw_idx"
  ON "DocumentChunk" USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64)
  WHERE embedding IS NOT NULL;
