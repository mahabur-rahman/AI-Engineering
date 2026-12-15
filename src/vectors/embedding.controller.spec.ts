import { BadRequestException } from '@nestjs/common';
import { EmbeddingService } from './embedding.service';
import { EmbeddingController } from './embedding.controller';
import { VectorDbService } from './vector-db.service';

describe('EmbeddingController', () => {
  const generated = {
    provider: 'ollama' as const,
    model: 'nomic-embed-text',
    version: 'sha256:abc',
    dimensions: 2,
    embedding: [1, 0],
    inputLength: 5,
    latencyMs: 12,
  };
  let embedding: {
    embedText: jest.Mock;
    embedBatch: jest.Mock;
    getProviderName: jest.Mock;
    getModelName: jest.Mock;
    getDimensions: jest.Mock;
    getModelInfo: jest.Mock;
    getMaxTextChars: jest.Mock;
    maxBatchSize: number;
  };
  let vectors: {
    getDocumentChunksForEmbedding: jest.Mock;
    storeVersionedEmbeddings: jest.Mock;
    searchVersionedEmbeddings: jest.Mock;
    getTenantEmbeddingProfiles: jest.Mock;
  };
  let controller: EmbeddingController;

  beforeEach(() => {
    embedding = {
      embedText: jest.fn().mockResolvedValue(generated),
      embedBatch: jest.fn().mockResolvedValue({
        ...generated,
        embeddings: [[1, 0]],
        batchSize: 1,
        inputLengths: [5],
      }),
      getProviderName: jest.fn().mockReturnValue('ollama'),
      getModelName: jest.fn().mockReturnValue('nomic-embed-text'),
      getDimensions: jest.fn().mockReturnValue(2),
      getModelInfo: jest.fn().mockResolvedValue([
        {
          name: 'nomic-embed-text:latest',
          configured: true,
          supportsEmbeddings: true,
        },
      ]),
      getMaxTextChars: jest.fn().mockReturnValue(100),
      maxBatchSize: 2,
    };
    vectors = {
      getDocumentChunksForEmbedding: jest
        .fn()
        .mockResolvedValue([
          { id: 'chunk-1', content: 'text one', chunkIndex: 0, pageNumber: 1 },
        ]),
      storeVersionedEmbeddings: jest.fn().mockResolvedValue(1),
      searchVersionedEmbeddings: jest.fn().mockResolvedValue([]),
      getTenantEmbeddingProfiles: jest.fn().mockResolvedValue([]),
    };
    controller = new EmbeddingController(
      embedding as unknown as EmbeddingService,
      vectors as unknown as VectorDbService,
    );
  });

  it('returns a real provider vector and propagates provider failure without fabricating data', async () => {
    await expect(controller.generate({ text: 'hello' })).resolves.toMatchObject(
      { embedding: [1, 0], dimensions: 2 },
    );
    embedding.embedText.mockRejectedValueOnce(new Error('provider down'));
    await expect(controller.generate({ text: 'hello' })).rejects.toThrow(
      'provider down',
    );
  });

  it('does not report a configured chat-only model as an available embedder', async () => {
    embedding.getModelInfo.mockResolvedValueOnce([
      {
        name: 'nomic-embed-text:latest',
        supportsEmbeddings: true,
      },
      { name: 'llama3.2:3b', supportsEmbeddings: false },
    ]);
    embedding.getModelName.mockReturnValueOnce('llama3.2:3b');
    await expect(controller.models()).resolves.toMatchObject({
      configuredModel: 'llama3.2:3b',
      configuredModelAvailable: false,
    });
  });

  it('validates empty input and strict request shapes', async () => {
    await expect(controller.generate({ text: '  ' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      controller.generate({ text: 'hello', tenantId: 'spoof' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.generateBatch({ texts: [] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('validates and computes all metrics, including zero-vector behavior', () => {
    expect(
      controller.similarity({ vectorA: [1, 0], vectorB: [0, 1] }),
    ).toMatchObject({
      dimensions: 2,
      dotProduct: 0,
      cosineSimilarity: 0,
      euclideanDistance: Math.sqrt(2),
    });
    expect(
      controller.similarity({ vectorA: [0, 0], vectorB: [1, 1] }),
    ).toMatchObject({
      cosineSimilarity: null,
      cosineStatus: 'undefined_for_zero_vector',
    });
    expect(() =>
      controller.similarity({ vectorA: [1], vectorB: [1, 2] }),
    ).toThrow('dimension mismatch');
  });

  it('stores a document embedding under its tenant and measured model profile', async () => {
    await expect(
      controller.embedExistingDocument('doc-1', { tenantId: 'tenant-a' }),
    ).resolves.toMatchObject({
      documentId: 'doc-1',
      chunkCount: 1,
      storedCount: 1,
      profile: {
        provider: 'ollama',
        model: 'nomic-embed-text',
        version: 'sha256:abc',
        dimensions: 2,
      },
    });
    expect(vectors.getDocumentChunksForEmbedding).toHaveBeenCalledWith(
      'doc-1',
      'tenant-a',
    );
    expect(vectors.storeVersionedEmbeddings).toHaveBeenCalledWith(
      'tenant-a',
      expect.objectContaining({ dimensions: 2 }),
      [expect.objectContaining({ chunkId: 'chunk-1', embedding: [1, 0] })],
    );
  });

  it('searches by the generated model profile and tenant, reporting empty results', async () => {
    vectors.getTenantEmbeddingProfiles.mockResolvedValueOnce([
      {
        provider: 'ollama',
        model: 'other-model',
        version: 'old',
        dimensions: 3,
        count: 4,
      },
    ]);
    const result = await controller.search({
      query: 'refund',
      tenantId: 'tenant-a',
      limit: 4,
    });
    expect(vectors.searchVersionedEmbeddings).toHaveBeenCalledWith(
      [1, 0],
      'tenant-a',
      expect.objectContaining({ model: 'nomic-embed-text', dimensions: 2 }),
      4,
      undefined,
    );
    expect(result).toMatchObject({
      noRelevantContext: true,
      compatibility: 'model_or_version_mismatch',
    });
  });

  it('distinguishes an empty result set from an incompatible profile', async () => {
    vectors.getTenantEmbeddingProfiles.mockResolvedValueOnce([
      {
        provider: 'ollama',
        model: 'nomic-embed-text',
        version: 'sha256:abc',
        dimensions: 2,
        count: 1,
      },
    ]);
    await expect(
      controller.search({ query: 'unmatched', tenantId: 'tenant-a' }),
    ).resolves.toMatchObject({
      noRelevantContext: true,
      compatibility: 'compatible_profile_no_results',
    });
  });

  it('compares within-model pair scores and refuses same model comparison', async () => {
    embedding.embedBatch
      .mockResolvedValueOnce({
        ...generated,
        embeddings: [
          [1, 0],
          [0, 1],
        ],
        dimensions: 2,
      })
      .mockResolvedValueOnce({
        ...generated,
        model: 'all-minilm',
        embeddings: [
          [1, 0],
          [1, 1],
        ],
        dimensions: 2,
      });
    const result = await controller.compareModels({
      modelA: 'nomic-embed-text',
      modelB: 'all-minilm',
      texts: ['A', 'B'],
    });
    expect(result.comparison).toMatchObject([
      {
        model: 'nomic-embed-text',
        withinModelCosineScores: [{ cosineSimilarity: 0 }],
      },
      { model: 'all-minilm' },
    ]);
    expect(
      result.comparison[1]?.withinModelCosineScores[0]?.cosineSimilarity,
    ).toBeCloseTo(Math.SQRT1_2);
    await expect(
      controller.compareModels({
        modelA: 'same',
        modelB: 'same',
        texts: ['A', 'B'],
      }),
    ).rejects.toThrow('two different installed models');
  });
});
