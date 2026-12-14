import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import type { Server } from 'node:http';
import { LlmApiAuthGuard } from './llm-api-auth.guard';
import { LlmApiController } from './llm-api.controller';
import { LlmApiService } from './llm-api.service';
import { LLM_PROVIDER_ADAPTER } from './llm-provider.adapter';

describe('LLM API HTTP integration', () => {
  let app: INestApplication<Server>;
  const configValues: Record<string, string | number> = {
    LLM_API_AUTH_KEY: 'test-secret',
    NODE_ENV: 'test',
    LLM_ENABLED: 'true',
    LLM_PROVIDER: 'ollama',
    OLLAMA_BASE_URL: 'http://localhost:11434',
    OLLAMA_MODEL: 'test-model',
    LLM_REQUESTS_PER_MINUTE: 30,
    LLM_MAX_CONCURRENT: 4,
    LLM_MAX_INPUT_CHARS: 10000,
  };
  const adapter = {
    provider: 'ollama' as const,
    capabilities: {
      provider: 'ollama' as const,
      configured: true,
      enabled: true,
      streaming: true,
      cancellation: true,
      usageMetadata: true,
      toolCalling: true,
      roles: ['system', 'user', 'assistant', 'tool'] as const,
      parameters: ['temperature', 'topP', 'maxOutputTokens', 'stop'],
      authentication: 'local-runtime' as const,
      structuredOutput: {
        jsonMode: true,
        jsonSchema: true,
        strictSchemaEnforcement: false,
        supportedSchemaFeatures: ['type', 'properties', 'required'],
        limitations: ['Mock does not guarantee semantic correctness.'],
      },
    },
    listModels: jest
      .fn()
      .mockResolvedValue([
        { name: 'test-model', sizeBytes: 1, modifiedAt: null, digest: null },
      ]),
    checkHealth: jest
      .fn()
      .mockResolvedValue({ healthy: true, version: '0.5.0' }),
    generate: jest.fn().mockResolvedValue({
      requestId: 'request-mock',
      provider: 'ollama',
      model: 'test-model',
      content: 'hello from mock',
      finishReason: 'stop',
      usage: {
        inputTokens: 2,
        outputTokens: 3,
        totalTokens: 5,
        source: 'provider',
      },
      latencyMs: 1,
      status: 'completed',
    }),
    stream: jest.fn().mockReturnValue(
      (async function* () {
        await Promise.resolve();
        yield { type: 'text_delta', text: 'hello ' };
        yield { type: 'text_delta', text: 'stream' };
        yield { type: 'provider_metadata', finishReason: 'stop' };
        yield {
          type: 'usage',
          usage: {
            inputTokens: 2,
            outputTokens: 2,
            totalTokens: 4,
            source: 'provider',
          },
        };
      })(),
    ),
    toProviderMessages: jest.fn(),
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [LlmApiController],
      providers: [
        LlmApiService,
        LlmApiAuthGuard,
        { provide: LLM_PROVIDER_ADAPTER, useValue: adapter },
        {
          provide: ConfigService,
          useValue: { get: (key: string) => configValues[key] },
        },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  const api = () => request(app.getHttpServer());
  const authorized = () => ({ Authorization: 'Bearer test-secret' });

  it('protects routes when an API key is configured', async () => {
    await api().get('/ai/llm/providers').expect(401);
    const result = await api()
      .get('/ai/llm/providers')
      .set(authorized())
      .expect(200);
    expect(
      parseJson<{ implementedAdapters: string[] }>(result.body)
        .implementedAdapters,
    ).toEqual(['ollama']);
  });

  it('exposes provider health, installed model discovery, and capabilities', async () => {
    const health = await api()
      .get('/ai/llm/providers/ollama/health')
      .set(authorized())
      .expect(200);
    expect(parseJson<Record<string, unknown>>(health.body)).toMatchObject({
      healthy: true,
      status: 'healthy',
      modelAvailable: true,
    });

    const models = await api()
      .get('/ai/llm/models')
      .set(authorized())
      .expect(200);
    expect(
      parseJson<{ models: Array<{ name: string }> }>(models.body).models[0]
        .name,
    ).toBe('test-model');

    const capabilities = await api()
      .get('/ai/llm/capabilities')
      .set(authorized())
      .expect(200);
    expect(parseJson<{ streaming: boolean }>(capabilities.body).streaming).toBe(
      true,
    );
  });

  it('returns normalized generation metadata and a request ID', async () => {
    const result = await api()
      .post('/ai/llm/generate')
      .set(authorized())
      .send({ messages: [{ role: 'user', content: 'Hi' }] })
      .expect(201);
    expect(result.headers['x-request-id']).toBe('request-mock');
    expect(parseJson<Record<string, unknown>>(result.body)).toMatchObject({
      provider: 'ollama',
      model: 'test-model',
      content: 'hello from mock',
      usage: { totalTokens: 5 },
    });
  });

  it('rejects unsupported message roles before calling the provider', async () => {
    const result = await api()
      .post('/ai/llm/generate')
      .set(authorized())
      .send({ messages: [{ role: 'tool', content: 'Hi' }] })
      .expect(400);
    expect(
      parseJson<{ requestId: string }>(result.body).requestId,
    ).toBeTruthy();
    expect(adapter.generate).toHaveBeenCalledTimes(1);
  });

  it('streams genuine provider deltas as documented SSE events through completion', async () => {
    const result = await api()
      .post('/ai/llm/stream')
      .set(authorized())
      .set('Accept', 'text/event-stream')
      .send({ messages: [{ role: 'user', content: 'Hi' }] })
      .expect(200);
    expect(result.headers['content-type']).toContain('text/event-stream');
    expect(result.text).toContain('event: stream_started');
    expect(result.text).toContain('event: text_delta');
    expect(result.text).toContain('"text":"hello "');
    expect(result.text).toContain('"text":"stream"');
    expect(result.text).toContain('event: usage');
    expect(result.text).toContain('event: stream_completed');
  });

  it('exposes process-local usage records without prompt contents', async () => {
    const result = await api()
      .get('/ai/llm/usage')
      .set(authorized())
      .expect(200);
    const body = parseJson<Record<string, unknown>>(result.body);
    expect(body.persistence).toBe('in-memory-process-local');
    expect(JSON.stringify(body)).not.toContain('Hi');
  });
});

function parseJson<T>(body: unknown): T {
  return body as T;
}
