// Week 2 Day 2 - Vector Database Service
// What: Stores chunks + embeddings in PostgreSQL + pgvector
// Why: PostgreSQL integrates with existing stack, pgvector adds vector search
// Where used: Ingesting documents and searching semantically

import { Injectable, BadRequestException, Logger } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { EmbeddingService } from './embedding.service';

// =====================================================
// TYPES
// =====================================================

export interface StoreChunkRequest {
  content: string;
  embedding: number[];
  sourceDocumentId: string;
  tenantId: string;
  pageNumber?: number;
  chunkIndex?: number;
  metadata?: Record<string, unknown>;
}

export interface StoreDocumentRequest {
  title: string;
  content: string;
  tenantId: string;
  source?: string;
  chunks: Array<{
    content: string;
    embedding: number[];
    pageNumber?: number;
    chunkIndex?: number;
    metadata?: Record<string, unknown>;
  }>;
}

export interface SemanticSearchDiagnostics {
  results: SearchResult[];
  timingsMs: { embeddingGeneration: number; vectorSearch: number };
}

export interface ParentContextRecord {
  documentId: string;
  title: string;
  source?: string;
  tenantId: string;
  parentContent: string | null;
  childChunkId: string;
  childContent: string;
  chunkIndex?: number;
  metadata?: unknown;
}

export interface SearchResult {
  id: string;
  content: string;
  similarity: number; // cosine similarity score 0-1
  sourceDocumentId: string;
  tenantId: string;
  pageNumber?: number;
  chunkIndex?: number;
}

// =====================================================
// VECTOR DATABASE SERVICE
// =====================================================

@Injectable()
export class VectorDbService {
  private prisma: PrismaClient;
  private readonly logger = new Logger(VectorDbService.name);

  constructor(private embeddingService: EmbeddingService) {
    this.prisma = new PrismaClient();
  }

  // =====================================================
  // Store single chunk with embedding
  // =====================================================
  // How it works:
  // 1. Validate chunk content and embedding dimensions
  // 2. Insert into DocumentChunk table
  // 3. pgvector automatically indexes for fast search
  //
  // Why check dimensions?
  // - Must match the vector(1536) column definition
  // - If mismatch, PostgreSQL throws error

  async storeChunk(request: StoreChunkRequest): Promise<string> {
    const {
      content,
      embedding,
      sourceDocumentId,
      tenantId,
      pageNumber,
      chunkIndex,
    } = request;

    // Validation
    if (!content || content.trim().length === 0) {
      throw new BadRequestException('Chunk content cannot be empty');
    }

    if (!embedding || embedding.length === 0) {
      throw new BadRequestException('Embedding vector cannot be empty');
    }

    if (!tenantId?.trim()) {
      throw new BadRequestException('Tenant ID cannot be empty');
    }

    // Check dimension match
    const expectedDim = 768; // Must match vector(768) schema
    if (embedding.length !== expectedDim) {
      throw new BadRequestException(
        `Embedding dimension mismatch: got ${embedding.length}, expected ${expectedDim}`,
      );
    }

    try {
      // Insert into database
      // Note: Prisma can't directly handle pgvector, so we use raw SQL
      const result = await this.prisma.$queryRaw`
        INSERT INTO "DocumentChunk" (
          id, 
          content, 
          embedding, 
          "sourceDocumentId", 
          "tenantId",
          "pageNumber", 
          "chunkIndex", 
          metadata,
          "createdAt",
          "updatedAt"
        )
        VALUES (
          gen_random_uuid(),
          ${content},
          ${JSON.stringify(embedding)}::vector,
          ${sourceDocumentId},
          ${tenantId},
          ${pageNumber || null},
          ${chunkIndex || null},
          ${request.metadata ? JSON.stringify(request.metadata) : null}::jsonb,
          NOW(),
          NOW()
        )
        RETURNING id;
      `;

      // Extract ID from result
      const id = (result as Array<{ id: string }>)[0]?.id;
      if (!id) {
        throw new Error('Failed to get inserted chunk ID');
      }

      return id;
    } catch (error) {
      throw new Error(
        `Failed to store chunk: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  // =====================================================
  // Store entire document with all chunks
  // =====================================================
  // How it works:
  // 1. Create Document record
  // 2. Store all chunks for that document
  // 3. Return document ID for reference
  //
  // Why transaction-like approach?
  // - Ensures consistency between Document and Chunks
  // - If any chunk fails, whole operation fails
  // - In production, use proper Prisma transactions

  async storeDocument(request: StoreDocumentRequest): Promise<string> {
    const { title, content, tenantId, source, chunks } = request;

    if (!title || title.trim().length === 0) {
      throw new BadRequestException('Document title cannot be empty');
    }

    if (!content || content.trim().length === 0) {
      throw new BadRequestException('Document content cannot be empty');
    }

    if (!chunks || chunks.length === 0) {
      throw new BadRequestException('Document must have at least one chunk');
    }

    for (const [index, chunk] of chunks.entries()) {
      if (!chunk.content?.trim()) {
        throw new BadRequestException(`Chunk ${index} content cannot be empty`);
      }
      if (
        !Array.isArray(chunk.embedding) ||
        chunk.embedding.length !== 768 ||
        !chunk.embedding.every(Number.isFinite)
      ) {
        throw new BadRequestException(
          `Chunk ${index} embedding must contain 768 finite values`,
        );
      }
    }

    if (!tenantId?.trim()) {
      throw new BadRequestException('Tenant ID cannot be empty');
    }

    try {
      const documentId = randomUUID();
      await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`
          INSERT INTO "Document" (
            id, title, content, source, "tenantId", language, "isActive", "createdAt", "updatedAt"
          ) VALUES (
            ${documentId}, ${title}, ${content}, ${source || null}, ${tenantId}, 'en', true, NOW(), NOW()
          )
        `;

        for (let index = 0; index < chunks.length; index++) {
          const chunk = chunks[index];
          if (!chunk) continue;
          await tx.$executeRaw`
            INSERT INTO "DocumentChunk" (
              id, content, embedding, "sourceDocumentId", "tenantId", "pageNumber", "chunkIndex", metadata, "createdAt", "updatedAt"
            ) VALUES (
              gen_random_uuid(), ${chunk.content}, ${JSON.stringify(chunk.embedding)}::vector,
              ${documentId}, ${tenantId}, ${chunk.pageNumber ?? null}, ${index},
              ${chunk.metadata ? JSON.stringify(chunk.metadata) : null}::jsonb, NOW(), NOW()
            )
          `;
        }
      });
      return documentId;
    } catch (error) {
      throw new Error(
        `Failed to store document: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async getParentContexts(
    documentIds: string[],
    childChunkIds: string[],
    tenantId: string,
  ): Promise<ParentContextRecord[]> {
    if (!tenantId?.trim()) {
      throw new BadRequestException('Tenant ID cannot be empty');
    }
    if (documentIds.length === 0 || childChunkIds.length === 0) return [];

    try {
      const rows = await this.prisma.$queryRaw<ParentContextRecord[]>`
        SELECT
          d.id AS "documentId",
          d.title,
          d.source,
          d."tenantId",
          d.content AS "parentContent",
          c.id AS "childChunkId",
          c.content AS "childContent",
          c."chunkIndex",
          c.metadata
        FROM "Document" d
        INNER JOIN "DocumentChunk" c
          ON c."sourceDocumentId" = d.id
          AND c."tenantId" = d."tenantId"
        WHERE d.id = ANY(${documentIds}::text[])
          AND c.id = ANY(${childChunkIds}::text[])
          AND d."tenantId" = ${tenantId}
          AND d."isActive" = true
      `;
      return rows.map((row) => ({
        ...row,
        source: row.source ?? undefined,
        chunkIndex: row.chunkIndex ?? undefined,
      }));
    } catch (error) {
      throw new Error(
        `Parent context lookup failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  // =====================================================
  // Semantic search: Find similar chunks
  // =====================================================
  // How it works:
  // 1. Convert query to embedding
  // 2. Use PostgreSQL cosine similarity to find close vectors
  // 3. Return top K results with similarity scores
  //
  // Why cosine similarity?
  // - Measures angle between vectors, not raw distance
  // - Better for text embeddings (magnitude less important)
  // - Returns score between -1 and 1 (typically 0-1 for similar)
  //
  // pgvector similarity operation:
  // - <=> operator = cosine similarity distance
  // - closer to 0 = more similar
  // - further from 1 = less similar
  // - we convert to 1 - distance = similarity score 0-1

  async semanticSearch(
    query: string,
    tenantId: string,
    topK: number = 5,
    minSimilarity: number = 0,
    filters: { sourceDocumentId?: string } = {},
  ): Promise<SearchResult[]> {
    return (
      await this.semanticSearchWithDiagnostics(
        query,
        tenantId,
        topK,
        minSimilarity,
        filters,
      )
    ).results;
  }

  async semanticSearchWithDiagnostics(
    query: string,
    tenantId: string,
    topK: number = 5,
    minSimilarity: number = 0,
    filters: { sourceDocumentId?: string } = {},
  ): Promise<SemanticSearchDiagnostics> {
    if (!query || query.trim().length === 0) {
      throw new BadRequestException('Query cannot be empty');
    }

    if (topK <= 0 || topK > 100) {
      throw new BadRequestException('topK must be between 1 and 100');
    }

    if (!tenantId?.trim()) {
      throw new BadRequestException('Tenant ID cannot be empty');
    }

    if (minSimilarity < 0 || minSimilarity > 1) {
      throw new BadRequestException('minSimilarity must be between 0 and 1');
    }

    const embeddingStartedAt = performance.now();
    const embeddingResult = await this.embeddingService.generateEmbedding({
      text: query,
    });
    const embeddingGenerationMs = performance.now() - embeddingStartedAt;
    const searchStartedAt = performance.now();
    const results = await this.semanticSearchByEmbedding(
      embeddingResult.embedding,
      tenantId,
      topK,
      minSimilarity,
      filters,
      query.length,
    );
    return {
      results,
      timingsMs: {
        embeddingGeneration: embeddingGenerationMs,
        vectorSearch: performance.now() - searchStartedAt,
      },
    };
  }

  async semanticSearchByEmbedding(
    queryEmbedding: number[],
    tenantId: string,
    topK: number = 5,
    minSimilarity: number = 0,
    filters: { sourceDocumentId?: string } = {},
    queryLength = 0,
  ): Promise<SearchResult[]> {
    if (
      !Array.isArray(queryEmbedding) ||
      queryEmbedding.length !== 768 ||
      !queryEmbedding.every(Number.isFinite)
    ) {
      throw new BadRequestException(
        'Query embedding must contain 768 finite values',
      );
    }
    if (topK <= 0 || topK > 100) {
      throw new BadRequestException('topK must be between 1 and 100');
    }
    if (!tenantId?.trim()) {
      throw new BadRequestException('Tenant ID cannot be empty');
    }
    if (minSimilarity < 0 || minSimilarity > 1) {
      throw new BadRequestException('minSimilarity must be between 0 and 1');
    }

    try {
      // Step 2: Search in database using cosine similarity
      // Formula: 1 - (distance) gives us similarity between 0-1
      // Order by similarity descending (highest first)
      const results = await this.prisma.$queryRaw`
        SELECT
          id,
          content,
          "sourceDocumentId",
          "tenantId",
          "pageNumber",
          "chunkIndex",
          (1 - (embedding <=> ${JSON.stringify(queryEmbedding)}::vector)) as similarity
        FROM "DocumentChunk"
        WHERE embedding IS NOT NULL
          AND "tenantId" = ${tenantId}
          AND (${filters.sourceDocumentId ?? null}::text IS NULL OR "sourceDocumentId" = ${filters.sourceDocumentId ?? null})
          AND (1 - (embedding <=> ${JSON.stringify(queryEmbedding)}::vector)) >= ${minSimilarity}
        ORDER BY embedding <=> ${JSON.stringify(queryEmbedding)}::vector
        LIMIT ${topK}
      `;

      // Step 3: Map results to our type
      const mapped = (
        (results as Array<{
          id: string;
          content: string;
          sourceDocumentId: string;
          tenantId: string;
          pageNumber: number | null;
          chunkIndex: number | null;
          similarity: number;
        }>) || []
      ).map((r) => ({
        id: r.id,
        content: r.content,
        similarity: r.similarity,
        sourceDocumentId: r.sourceDocumentId,
        tenantId: r.tenantId,
        pageNumber: r.pageNumber ?? undefined,
        chunkIndex: r.chunkIndex ?? undefined,
      }));

      this.logger.debug(
        `search tenantId=${tenantId} queryLength=${queryLength} topK=${topK} threshold=${minSimilarity} returned=${mapped.length} hits=${mapped
          .map((r) => `${r.id}:${r.similarity.toFixed(3)}`)
          .join(',')}`,
      );
      return mapped;
    } catch (error) {
      throw new Error(
        `Semantic search failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  // =====================================================
  // Delete all chunks from a document
  // =====================================================
  // Why: When updating a document, delete old version first

  async deleteDocumentChunks(sourceDocumentId: string): Promise<number> {
    try {
      const result = await this.prisma.$executeRaw`
        DELETE FROM "DocumentChunk"
        WHERE "sourceDocumentId" = ${sourceDocumentId}
      `;

      return result;
    } catch (error) {
      throw new Error(
        `Failed to delete chunks: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  // =====================================================
  // Get chunk by ID (for debugging/reference)
  // =====================================================

  async getChunkById(id: string) {
    try {
      const result = await this.prisma.$queryRaw`
        SELECT id, content, "sourceDocumentId", "pageNumber", "chunkIndex"
        FROM "DocumentChunk"
        WHERE id = ${id}
      `;

      return (result as Array<unknown>)[0] || null;
    } catch (error) {
      throw new Error(
        `Failed to get chunk: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  // =====================================================
  // Get stats: how many chunks, documents, etc
  // =====================================================
  // Why: Useful for monitoring and debugging

  async getStats() {
    try {
      const chunkCount = await this.prisma.$queryRaw`
        SELECT COUNT(*) as count FROM "DocumentChunk"
      `;

      const docCount = await this.prisma.$queryRaw`
        SELECT COUNT(*) as count FROM "Document"
      `;

      return {
        totalChunks: Number(
          (chunkCount as Array<{ count: bigint }>)[0]?.count || 0,
        ),
        totalDocuments: Number(
          (docCount as Array<{ count: bigint }>)[0]?.count || 0,
        ),
      };
    } catch (error) {
      throw new Error(
        `Failed to get stats: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  // =====================================================
  // Cleanup
  // =====================================================

  async onModuleDestroy() {
    await this.prisma.$disconnect();
  }
}
