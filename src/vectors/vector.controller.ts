import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
} from '@nestjs/common';
import { EmbeddingService } from './embedding.service';
import {
  cleanDocumentText,
  smartChunkDocument,
  validateChunks,
} from './chunking.util';
import { VectorDbService } from './vector-db.service';

type EmbeddedChunk = {
  content: string;
  embedding: number[];
  pageNumber: number;
  chunkIndex: number;
  metadata: Record<string, unknown>;
};

export class IngestDocumentRequest {
  title!: string;
  content!: string;
  tenantId!: string;
  source?: string;
}

export class SemanticSearchRequest {
  query!: string;
  tenantId!: string;
  topK?: number;
  similarityThreshold?: number;
  /** @deprecated use similarityThreshold */
  minSimilarity?: number;
}

@Controller('vectors')
export class VectorController {
  constructor(
    private readonly vectorDb: VectorDbService,
    private readonly embedding: EmbeddingService,
  ) {}

  @Post('ingest')
  async ingestDocument(@Body() request: IngestDocumentRequest) {
    if (!request.title?.trim()) {
      throw new BadRequestException('Title is required');
    }

    if (!request.content?.trim()) {
      throw new BadRequestException('Content is required');
    }

    if (!request.tenantId?.trim()) {
      throw new BadRequestException('Tenant ID is required');
    }

    const parentContent = cleanDocumentText(request.content);
    const chunks = smartChunkDocument(parentContent);
    const validation = validateChunks(chunks);

    if (chunks.length === 0) {
      throw new BadRequestException('Document content is too small to chunk');
    }

    if (!validation.isValid) {
      console.warn('Chunking warnings:', validation.issues);
    }

    try {
      const chunksWithEmbeddings: EmbeddedChunk[] = [];
      let embeddingProfile:
        | {
            provider: 'ollama';
            model: string;
            version: string;
            dimensions: number;
          }
        | undefined;
      for (const chunk of chunks) {
        const result = await this.embedding.generateEmbedding({
          text: chunk.content,
        });
        const profile = {
          provider: result.provider,
          model: result.model,
          version: result.version,
          dimensions: result.dimensions,
        };
        if (
          embeddingProfile &&
          (embeddingProfile.model !== profile.model ||
            embeddingProfile.version !== profile.version ||
            embeddingProfile.dimensions !== profile.dimensions)
        ) {
          throw new BadRequestException(
            'Embedding model profile changed during document ingestion; no document was stored.',
          );
        }
        embeddingProfile ??= profile;
        chunksWithEmbeddings.push({
          content: chunk.content,
          embedding: result.embedding,
          pageNumber: chunk.index + 1,
          chunkIndex: chunk.index,
          metadata: {
            startChar: chunk.startChar,
            endChar: chunk.endChar,
            source: request.source ?? null,
            embeddingModel: result.model,
            embeddingProfile: profile,
          },
        });
      }

      const documentId = await this.vectorDb.storeDocument({
        title: request.title,
        content: parentContent,
        tenantId: request.tenantId,
        source: request.source,
        embeddingProfile,
        chunks: chunksWithEmbeddings,
      });

      return {
        documentId,
        chunkCount: chunks.length,
        message: `Document ingested successfully with ${chunks.length} chunks`,
      };
    } catch (error) {
      throw new BadRequestException(
        `Failed to ingest document: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  @Post('search')
  async semanticSearch(@Body() request: SemanticSearchRequest) {
    if (!request.query?.trim()) {
      throw new BadRequestException('Query is required');
    }

    if (!request.tenantId?.trim()) {
      throw new BadRequestException('Tenant ID is required');
    }

    const topK = request.topK ?? 5;
    if (!Number.isInteger(topK) || topK <= 0 || topK > 100) {
      throw new BadRequestException(
        'topK must be an integer between 1 and 100',
      );
    }

    const minSimilarity =
      request.similarityThreshold ?? request.minSimilarity ?? 0;
    if (
      typeof minSimilarity !== 'number' ||
      !Number.isFinite(minSimilarity) ||
      minSimilarity < 0 ||
      minSimilarity > 1
    ) {
      throw new BadRequestException(
        'minSimilarity must be a number between 0 and 1',
      );
    }

    try {
      const results = await this.vectorDb.semanticSearch(
        request.query,
        request.tenantId,
        topK,
        minSimilarity,
      );
      return {
        query: request.query,
        topK,
        similarityThreshold: minSimilarity,
        results: results.map((r) => ({
          chunkId: r.id,
          documentId: r.sourceDocumentId,
          tenantId: r.tenantId,
          score: r.similarity,
          content: r.content,
          pageNumber: r.pageNumber,
          chunkIndex: r.chunkIndex,
        })),
        totalResults: results.length,
        noRelevantContext: results.length === 0,
      };
    } catch (error) {
      throw new BadRequestException(
        `Search failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  @Get('health')
  async healthCheck() {
    const [ollamaRunning, stats] = await Promise.all([
      this.embedding.checkHealth(),
      this.vectorDb.getStats(),
    ]);

    return {
      ollamaRunning,
      ...stats,
      status: ollamaRunning ? 'healthy' : 'unhealthy',
    };
  }

  @Get('models')
  async getAvailableModels() {
    return {
      availableEmbeddingModels: await this.embedding.getAvailableModels(),
      currentModel: this.embedding.getModelName(),
    };
  }

  @Get('stats')
  async getStats() {
    return this.vectorDb.getStats();
  }
}
