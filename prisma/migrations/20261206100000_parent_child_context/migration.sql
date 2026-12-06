-- Add full parent text while preserving existing documents as NULL until re-ingested.
ALTER TABLE "Document" ADD COLUMN "content" TEXT;

-- A composite key lets the child-parent FK enforce tenant ownership as well as document identity.
CREATE UNIQUE INDEX "Document_id_tenantId_key" ON "Document"("id", "tenantId");
CREATE INDEX "DocumentChunk_tenantId_sourceDocumentId_chunkIndex_idx"
    ON "DocumentChunk"("tenantId", "sourceDocumentId", "chunkIndex");

ALTER TABLE "DocumentChunk"
    ADD CONSTRAINT "DocumentChunk_sourceDocumentId_tenantId_fkey"
    FOREIGN KEY ("sourceDocumentId", "tenantId")
    REFERENCES "Document"("id", "tenantId")
    ON DELETE CASCADE
    ON UPDATE CASCADE;
