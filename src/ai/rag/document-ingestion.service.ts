import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmbeddingService } from '../../vectors/embedding.service';
import { VectorDbService } from '../../vectors/vector-db.service';
import {
  chunkDocumentFixedSize,
  cleanDocumentText,
} from '../../vectors/chunking.util';
import { DocumentParserService } from './document-parser.service';
import type { StoreDocumentRequest } from '../../vectors/vector-db.service';
import type { Chunk } from '../../vectors/chunking.util';

interface UploadedRagFile {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
  size: number;
}

@Injectable()
export class DocumentIngestionService {
  private readonly logger = new Logger(DocumentIngestionService.name);
  constructor(
    private readonly config: ConfigService,
    private readonly parser: DocumentParserService,
    private readonly embeddings: EmbeddingService,
    private readonly vectors: VectorDbService,
  ) {}

  async ingest(file: UploadedRagFile, tenantId: string) {
    if (!tenantId?.trim())
      throw new BadRequestException('tenantId is required.');
    const parsed = await this.parser.parse(
      file.originalname,
      file.mimetype,
      file.buffer,
    );
    const content = cleanDocumentText(parsed.text);
    const chunkSize = Number(this.config.get('RAG_CHUNK_SIZE') ?? 1200);
    const chunkOverlap = Number(this.config.get('RAG_CHUNK_OVERLAP') ?? 120);
    if (
      !Number.isInteger(chunkSize) ||
      chunkSize < 100 ||
      chunkSize > 10_000 ||
      !Number.isInteger(chunkOverlap) ||
      chunkOverlap < 0 ||
      chunkOverlap >= chunkSize
    )
      throw new BadRequestException(
        'Invalid RAG_CHUNK_SIZE/RAG_CHUNK_OVERLAP configuration.',
      );
    const chunks = chunkDocumentFixedSize(content, chunkSize, chunkOverlap);
    if (!chunks.length)
      throw new BadRequestException('Document contains no indexable text.');
    const uniqueChunks: Chunk[] = [];
    const seenChunks = new Set<string>();
    for (const chunk of chunks) {
      if (seenChunks.has(chunk.content)) continue;
      seenChunks.add(chunk.content);
      uniqueChunks.push({ ...chunk, index: uniqueChunks.length });
    }
    const embedded: StoreDocumentRequest['chunks'] = [];
    let profile:
      | {
          provider: 'ollama';
          model: string;
          version: string;
          dimensions: number;
        }
      | undefined;
    for (
      let start = 0;
      start < uniqueChunks.length;
      start += this.embeddings.maxBatchSize
    ) {
      const batch = uniqueChunks.slice(
        start,
        start + this.embeddings.maxBatchSize,
      );
      const result = await this.embeddings.embedBatch({
        texts: batch.map((item) => item.content),
      });
      const next = {
        provider: result.provider,
        model: result.model,
        version: result.version,
        dimensions: result.dimensions,
      };
      if (
        profile &&
        (profile.model !== next.model ||
          profile.version !== next.version ||
          profile.dimensions !== next.dimensions)
      )
        throw new BadRequestException(
          'Embedding profile changed during ingestion.',
        );
      profile = next;
      embedded.push(
        ...batch.map((item, index) => {
          const vector = result.embeddings[index];
          if (!vector)
            throw new BadRequestException(
              'Embedding provider returned an incomplete batch.',
            );
          return {
            content: item.content,
            embedding: vector,
            pageNumber: parsed.pageCount
              ? Math.min(
                  parsed.pageCount,
                  Math.max(
                    1,
                    Math.ceil(
                      (item.startChar / Math.max(1, content.length)) *
                        parsed.pageCount,
                    ),
                  ),
                )
              : undefined,
            chunkIndex: item.index,
            metadata: {
              startChar: item.startChar,
              endChar: item.endChar,
              documentType: parsed.documentType,
            },
          };
        }),
      );
    }
    if (!profile) throw new BadRequestException('No embeddings generated.');
    const documentId = await this.vectors.storeDocument({
      title: file.originalname,
      content,
      source: file.originalname,
      tenantId,
      embeddingProfile: profile,
      metadata: {
        filename: file.originalname,
        mimeType: file.mimetype,
        documentType: parsed.documentType,
        sizeBytes: file.size,
        pageCount: parsed.pageCount ?? null,
        chunkCount: embedded.length,
      },
      chunks: embedded,
    });
    this.logger.log(
      `document ingested tenantId=${tenantId} documentId=${documentId} type=${parsed.documentType} chunks=${embedded.length}`,
    );
    return {
      documentId,
      tenantId,
      filename: file.originalname,
      documentType: parsed.documentType,
      pageCount: parsed.pageCount ?? null,
      chunkCount: embedded.length,
      embeddingProfile: profile,
    };
  }
}
