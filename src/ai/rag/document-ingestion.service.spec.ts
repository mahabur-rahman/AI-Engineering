import { BadRequestException } from '@nestjs/common';
import { DocumentIngestionService } from './document-ingestion.service';
import { DocumentParserService } from './document-parser.service';
import { EmbeddingService } from '../../vectors/embedding.service';
import {
  VectorDbService,
  type StoreDocumentRequest,
} from '../../vectors/vector-db.service';

describe('DocumentIngestionService', () => {
  const configValues: Record<string, string> = {};
  const config = {
    get: jest.fn((key: string) => configValues[key]),
  };
  const parser = {
    parse: jest.fn<
      ReturnType<DocumentParserService['parse']>,
      Parameters<DocumentParserService['parse']>
    >(),
  };
  type EmbedBatchRequest = Parameters<EmbeddingService['embedBatch']>[0];
  type EmbedBatchResponse = Awaited<ReturnType<EmbeddingService['embedBatch']>>;
  const embedBatch = jest.fn<
    Promise<EmbedBatchResponse>,
    [EmbedBatchRequest]
  >();
  const embeddings = { maxBatchSize: 2, embedBatch };
  const storeDocument = jest.fn<Promise<string>, [StoreDocumentRequest]>();
  const vectors = { storeDocument };
  const service = new DocumentIngestionService(
    config as never,
    parser,
    embeddings as unknown as EmbeddingService,
    vectors as unknown as VectorDbService,
  );
  const file = {
    originalname: 'policy.txt',
    mimetype: 'text/plain',
    buffer: Buffer.from('text'),
    size: 4,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    delete configValues.RAG_CHUNK_SIZE;
    delete configValues.RAG_CHUNK_OVERLAP;
  });

  it('uses configured character chunking and removes duplicate chunks', async () => {
    configValues.RAG_CHUNK_SIZE = '100';
    configValues.RAG_CHUNK_OVERLAP = '0';
    parser.parse.mockResolvedValue({
      text: `${'a'.repeat(100)}${'b'.repeat(100)}${'a'.repeat(100)}`,
      documentType: 'txt',
    });
    embedBatch.mockImplementation(({ texts }) =>
      Promise.resolve({
        provider: 'ollama',
        model: 'nomic-embed-text',
        version: 'digest',
        dimensions: 2,
        embeddings: texts.map(() => [1, 0]),
        batchSize: texts.length,
        inputLengths: texts.map((text) => text.length),
        latencyMs: 1,
      }),
    );
    storeDocument.mockResolvedValue('doc-2');

    await service.ingest(file, 'tenant-a');

    expect(embedBatch).toHaveBeenCalledTimes(1);
    expect(embedBatch.mock.calls[0]?.[0].texts).toHaveLength(2);
    expect(storeDocument.mock.calls[0]?.[0].chunks).toHaveLength(2);
    expect(storeDocument.mock.calls[0]?.[0].metadata?.chunkCount).toBe(2);
  });

  it('embeds content in bounded batches and stores parent metadata and chunks', async () => {
    parser.parse.mockResolvedValue({
      text: 'Refunds take five business days. Billing support can help with invoices.',
      documentType: 'txt',
    });
    embeddings.embedBatch.mockResolvedValue({
      provider: 'ollama',
      model: 'nomic-embed-text',
      version: 'digest',
      dimensions: 2,
      embeddings: [[1, 0]],
      batchSize: 1,
      inputLengths: [5],
      latencyMs: 1,
    });
    vectors.storeDocument.mockResolvedValue('doc-1');
    const result = await service.ingest(file, 'tenant-a');
    expect(result).toMatchObject({
      documentId: 'doc-1',
      chunkCount: 1,
      documentType: 'txt',
    });
    const stored = vectors.storeDocument.mock.calls[0]?.[0];
    expect(stored).toMatchObject({
      tenantId: 'tenant-a',
      metadata: { filename: 'policy.txt' },
      embeddingProfile: { version: 'digest' },
    });
  });

  it('keeps database unchanged when parsing or embedding fails', async () => {
    parser.parse.mockRejectedValueOnce(new BadRequestException('bad document'));
    await expect(service.ingest(file, 'tenant-a')).rejects.toThrow(
      'bad document',
    );
    expect(vectors.storeDocument).not.toHaveBeenCalled();
    parser.parse.mockResolvedValueOnce({
      text: 'Refunds take five business days.',
      documentType: 'txt',
    });
    embeddings.embedBatch.mockRejectedValueOnce(new Error('provider down'));
    await expect(service.ingest(file, 'tenant-a')).rejects.toThrow(
      'provider down',
    );
    expect(vectors.storeDocument).not.toHaveBeenCalled();
  });
});
