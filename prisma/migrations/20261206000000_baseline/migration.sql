-- Baseline for the existing schema as inspected on 2026-12-06.
-- Existing databases must mark this migration as applied after confirming the schema matches.
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE "DocumentChunk" (
    "id" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "embedding" vector(768),
    "sourceDocumentId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "pageNumber" INTEGER,
    "chunkIndex" INTEGER,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DocumentChunk_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Document" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "source" TEXT,
    "tenantId" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'en',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Document_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SearchQuery" (
    "id" TEXT NOT NULL,
    "query" TEXT NOT NULL,
    "queryEmbedding" vector(768),
    "topK" INTEGER NOT NULL DEFAULT 5,
    "isRelevant" BOOLEAN,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SearchQuery_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "DocumentChunk_sourceDocumentId_idx" ON "DocumentChunk"("sourceDocumentId");
CREATE INDEX "DocumentChunk_tenantId_idx" ON "DocumentChunk"("tenantId");
CREATE INDEX "Document_tenantId_idx" ON "Document"("tenantId");
CREATE INDEX "SearchQuery_createdAt_idx" ON "SearchQuery"("createdAt");
