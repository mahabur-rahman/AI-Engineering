-- Week 9 adds versioned vectors while preserving legacy DocumentChunk embeddings.
-- No existing rows are deleted or rewritten.
CREATE UNIQUE INDEX "DocumentChunk_id_tenantId_key"
  ON "DocumentChunk"("id", "tenantId");

CREATE TABLE "DocumentEmbedding" (
  "id" TEXT NOT NULL,
  "chunkId" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "version" TEXT NOT NULL,
  "dimensions" INTEGER NOT NULL,
  "embedding" vector NOT NULL,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DocumentEmbedding_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DocumentEmbedding_dimensions_check"
    CHECK ("dimensions" > 0 AND "dimensions" <= 16000 AND vector_dims("embedding") = "dimensions")
);

CREATE UNIQUE INDEX "DocumentEmbedding_chunk_tenant_profile_key"
  ON "DocumentEmbedding"("chunkId", "tenantId", "provider", "model", "version");
CREATE INDEX "DocumentEmbedding_tenant_profile_idx"
  ON "DocumentEmbedding"("tenantId", "provider", "model", "version", "dimensions");
CREATE INDEX "DocumentEmbedding_chunk_tenant_idx"
  ON "DocumentEmbedding"("chunkId", "tenantId");

ALTER TABLE "DocumentEmbedding"
  ADD CONSTRAINT "DocumentEmbedding_chunkId_tenantId_fkey"
  FOREIGN KEY ("chunkId", "tenantId") REFERENCES "DocumentChunk"("id", "tenantId")
  ON DELETE CASCADE ON UPDATE CASCADE;
