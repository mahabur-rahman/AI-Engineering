import {
  BadGatewayException,
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmbeddingService } from './embedding.service';

const modelList = {
  models: [
    {
      name: 'nomic-embed-text:latest',
      digest: 'sha256:abc123',
      size: 100,
      details: { family: 'nomic-bert' },
    },
  ],
};
const modelShow = { capabilities: ['embedding'] };

describe('EmbeddingService', () => {
  let service: EmbeddingService;
  let fetchMock: jest.Mock;

  const response = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock;
    const config = {
      get: (key: string) =>
        ({
          OLLAMA_BASE_URL: 'http://ollama.test/',
          EMBEDDING_MODEL: 'nomic-embed-text',
          EMBEDDING_TIMEOUT_MS: 2_000,
          EMBEDDING_MAX_TEXT_CHARS: 30,
          EMBEDDING_MAX_BATCH_SIZE: 2,
        })[key],
    } as unknown as ConfigService;
    service = new EmbeddingService(config);
  });

  it('reports provider/model and uses the current batch /api/embed endpoint for one text', async () => {
    fetchMock
      .mockResolvedValueOnce(response(modelList))
      .mockResolvedValueOnce(response(modelShow))
      .mockResolvedValueOnce(
        response({
          model: 'nomic-embed-text',
          embeddings: [[0.1, 0.2, 0.3]],
          prompt_eval_count: 4,
        }),
      );
    const result = await service.embedText({ text: 'hello' });
    expect(result).toMatchObject({
      provider: 'ollama',
      model: 'nomic-embed-text',
      version: 'sha256:abc123',
      dimensions: 3,
      embedding: [0.1, 0.2, 0.3],
      inputLength: 5,
      usage: { promptTokens: 4 },
    });
    expect(service.getProviderName()).toBe('ollama');
    expect(service.getModelName()).toBe('nomic-embed-text');
    expect(service.getDimensions()).toBe(3);
    const embedCall = fetchMock.mock.calls[2] as unknown as [
      string,
      { body: string },
    ];
    expect(embedCall[0]).toBe('http://ollama.test/api/embed');
    expect(JSON.parse(String(embedCall[1].body))).toMatchObject({
      model: 'nomic-embed-text',
      input: ['hello'],
      truncate: false,
    });
  });

  it('uses native batch input and preserves the provider result order', async () => {
    fetchMock
      .mockResolvedValueOnce(response(modelList))
      .mockResolvedValueOnce(response(modelShow))
      .mockResolvedValueOnce(
        response({
          model: 'nomic-embed-text',
          embeddings: [
            [1, 0],
            [0, 1],
          ],
        }),
      );
    const result = await service.embedBatch({ texts: ['first', 'second'] });
    expect(result.embeddings).toEqual([
      [1, 0],
      [0, 1],
    ]);
    expect(result.batchSize).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('rejects invalid or oversized text and batches before making a provider call', async () => {
    await expect(service.embedText({ text: '  ' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(service.embedText({ text: 'x'.repeat(31) })).rejects.toThrow(
      'character limit',
    );
    await expect(service.embedBatch({ texts: [] })).rejects.toThrow(
      'non-empty array',
    );
    await expect(
      service.embedBatch({ texts: ['one', 'two', 'three'] }),
    ).rejects.toThrow('Batch size');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports unavailable models without sending an embed request', async () => {
    fetchMock
      .mockResolvedValueOnce(response(modelList))
      .mockResolvedValueOnce(response(modelShow));
    await expect(
      service.embedText({ text: 'hello', model: 'not-installed' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('rejects response count, dimension, and non-finite vector errors', async () => {
    fetchMock
      .mockResolvedValueOnce(response(modelList))
      .mockResolvedValueOnce(response(modelShow))
      .mockResolvedValueOnce(response({ embeddings: [] }));
    await expect(service.embedBatch({ texts: ['x'] })).rejects.toBeInstanceOf(
      BadGatewayException,
    );
    service = new EmbeddingService({
      get: (key: string) =>
        ({ EMBEDDING_MODEL: 'nomic-embed-text', EMBEDDING_TIMEOUT_MS: 2000 })[
          key
        ],
    } as unknown as ConfigService);
    fetchMock
      .mockResolvedValueOnce(response(modelList))
      .mockResolvedValueOnce(response(modelShow))
      .mockResolvedValueOnce(
        response({
          embeddings: [
            [1, 0],
            [0, 1, 2],
          ],
        }),
      );
    await expect(service.embedBatch({ texts: ['x', 'y'] })).rejects.toThrow(
      'inconsistent vector dimensions',
    );
    service = new EmbeddingService({
      get: (key: string) =>
        ({ EMBEDDING_MODEL: 'nomic-embed-text', EMBEDDING_TIMEOUT_MS: 2000 })[
          key
        ],
    } as unknown as ConfigService);
    fetchMock
      .mockResolvedValueOnce(response(modelList))
      .mockResolvedValueOnce(response(modelShow))
      .mockResolvedValueOnce(response({ embeddings: [[1, Number.NaN]] }));
    await expect(service.embedText({ text: 'x' })).rejects.toBeInstanceOf(
      BadGatewayException,
    );
  });

  it('normalizes provider timeouts and provider HTTP errors', async () => {
    fetchMock
      .mockResolvedValueOnce(response(modelList))
      .mockResolvedValueOnce(response(modelShow))
      .mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'));
    await expect(service.embedText({ text: 'x' })).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    service = new EmbeddingService({
      get: (key: string) =>
        ({ EMBEDDING_MODEL: 'nomic-embed-text', EMBEDDING_TIMEOUT_MS: 2000 })[
          key
        ],
    } as unknown as ConfigService);
    fetchMock
      .mockResolvedValueOnce(response(modelList))
      .mockResolvedValueOnce(response(modelShow))
      .mockResolvedValueOnce(response({ error: 'private detail' }, 500));
    await expect(service.embedText({ text: 'x' })).rejects.toThrow('HTTP 500');
  });

  it('lists model metadata without claiming unknown dimensions', async () => {
    fetchMock
      .mockResolvedValueOnce(response(modelList))
      .mockResolvedValueOnce(response(modelShow));
    const models = await service.getModelInfo();
    expect(models[0]).toMatchObject({
      name: 'nomic-embed-text:latest',
      digest: 'sha256:abc123',
      configured: true,
    });
    expect(models[0]?.knownDimensions).toBeUndefined();
  });
});
