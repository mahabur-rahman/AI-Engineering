import { ConfigService } from '@nestjs/config';
import { HttpException } from '@nestjs/common';
import { LlmProviderError } from './llm-api.errors';
import { LlmApiService } from './llm-api.service';
import type { LlmProviderAdapter } from './llm-provider.adapter';

describe('LlmApiService', () => {
  let service: LlmApiService;
  let adapter: jest.Mocked<LlmProviderAdapter>;
  const values: Record<string, string | number> = {
    OLLAMA_BASE_URL: 'http://localhost:11434',
    OLLAMA_MODEL: 'llama3.2:3b',
    LLM_PROVIDER: 'ollama',
    LLM_ENABLED: 'true',
    LLM_REQUESTS_PER_MINUTE: 30,
    LLM_MAX_CONCURRENT: 4,
    LLM_MAX_INPUT_CHARS: 100000,
    LLM_MAX_RETRIES: 2,
    LLM_RETRY_BASE_MS: 0,
    LLM_RETRY_MAX_DELAY_MS: 0,
  };
  const input = {
    messages: [{ role: 'user', content: 'Hello' }],
    temperature: 0.4,
    topP: 0.8,
    maxOutputTokens: 40,
    stop: ['END'],
  };
  const response = {
    requestId: 'provider-request',
    provider: 'ollama' as const,
    model: 'llama3.2:3b',
    content: 'Hello back',
    finishReason: 'stop',
    usage: {
      inputTokens: 3,
      outputTokens: 2,
      totalTokens: 5,
      source: 'provider' as const,
    },
    latencyMs: 8,
    status: 'completed' as const,
  };

  beforeEach(() => {
    values.LLM_REQUESTS_PER_MINUTE = 30;
    values.LLM_MAX_CONCURRENT = 4;
    const config = {
      get: (key: string) => values[key],
    } as unknown as ConfigService;
    adapter = {
      provider: 'ollama',
      capabilities: {
        provider: 'ollama',
        configured: true,
        enabled: true,
        streaming: true,
        cancellation: true,
        usageMetadata: true,
        toolCalling: true,
        roles: ['system', 'user', 'assistant', 'tool'],
        parameters: ['temperature', 'topP', 'maxOutputTokens', 'stop'],
        authentication: 'local-runtime',
        structuredOutput: {
          jsonMode: true,
          jsonSchema: true,
          strictSchemaEnforcement: false,
          supportedSchemaFeatures: ['type', 'properties', 'required'],
          limitations: ['Test adapter does not promise semantic correctness.'],
        },
      },
      listModels: jest.fn().mockResolvedValue([
        {
          name: 'llama3.2:3b',
          sizeBytes: null,
          modifiedAt: null,
          digest: null,
        },
      ]),
      generate: jest.fn().mockResolvedValue({ ...response }),
      stream: jest.fn().mockReturnValue(
        (async function* () {
          await Promise.resolve();
          yield { type: 'text_delta' as const, text: 'hello' };
          yield { type: 'usage' as const, usage: response.usage };
          yield { type: 'provider_metadata' as const, finishReason: 'stop' };
        })(),
      ),
      checkHealth: jest
        .fn()
        .mockResolvedValue({ healthy: true, version: '0.5.0' }),
      toProviderMessages: jest.fn(),
    } as jest.Mocked<LlmProviderAdapter>;
    service = new LlmApiService(config, adapter);
  });

  afterEach(() => jest.restoreAllMocks());

  it('validates, selects an installed model, applies defaults/overrides, and records reported usage', async () => {
    const result = await service.generate(
      input,
      'client-a',
      new AbortController().signal,
    );
    expect(result).toMatchObject({
      content: 'Hello back',
      provider: 'ollama',
      usage: response.usage,
    });
    expect(adapter.generate.mock.calls[0]).toEqual([
      expect.objectContaining({
        model: 'llama3.2:3b',
        messages: [{ role: 'user', content: 'Hello' }],
        options: {
          temperature: 0.4,
          topP: 0.8,
          maxOutputTokens: 40,
          stop: ['END'],
        },
      }),
      expect.any(String),
      expect.any(AbortSignal),
    ]);
    expect(service.usageRecords().records).toHaveLength(1);
    expect(service.usageRecords().records[0]).toMatchObject({
      status: 'completed',
      totalTokens: 5,
      retries: 0,
    });
  });

  it('forwards provider-neutral tool definitions and tool-result messages', async () => {
    const tools = [
      {
        name: 'get_invoice',
        description: 'Retrieve a tenant-scoped invoice.',
        inputSchema: {
          type: 'object',
          properties: { invoiceId: { type: 'string' } },
          required: ['invoiceId'],
          additionalProperties: false,
        },
      },
    ];
    await service.generate(
      {
        messages: [
          {
            role: 'assistant',
            content: '',
            toolCalls: [
              {
                id: 'call-1',
                name: 'get_invoice',
                arguments: { invoiceId: 'INV-1' },
              },
            ],
          },
          {
            role: 'tool',
            content: '{"status":"paid"}',
            toolName: 'get_invoice',
            toolCallId: 'call-1',
          },
        ],
        tools,
      },
      'client-a',
      new AbortController().signal,
    );
    // Jest's mock matcher intentionally inspects the mocked adapter method.
    // eslint-disable-next-line @typescript-eslint/unbound-method
    expect(adapter.generate).toHaveBeenCalledWith(
      expect.objectContaining({
        tools,
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        messages: expect.arrayContaining([
          expect.objectContaining({ role: 'tool' }),
        ]),
      }),
      expect.any(String),
      expect.any(AbortSignal),
    );
    expect(service.capabilities().toolCalling).toBe(true);
  });

  it('rejects missing messages, unsupported fields, invalid roles, and oversized input', async () => {
    for (const bad of [
      {},
      { ...input, rogue: true },
      { ...input, format: { type: 'object' } },
      { messages: [{ role: 'tool', content: 'x' }] },
      { messages: [{ role: 'user', content: 'x'.repeat(100001) }] },
    ]) {
      await expect(
        service.generate(bad, 'client-a', new AbortController().signal),
      ).rejects.toBeInstanceOf(HttpException);
    }
    expect(adapter.generate.mock.calls).toHaveLength(0);
  });

  it('rejects a model that is not installed', async () => {
    await expect(
      service.generate(
        { ...input, model: 'not-installed' },
        'client-a',
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(adapter.generate.mock.calls).toHaveLength(0);
  });

  it('retries only a classified transient provider error and records retry count', async () => {
    jest.spyOn(service as any, 'waitForRetry').mockResolvedValue(undefined);
    adapter.generate.mockRejectedValueOnce(
      new LlmProviderError('rate_limit', 'busy', 429, true, 0),
    );
    adapter.generate.mockResolvedValueOnce({ ...response });
    const result = await service.generate(
      input,
      'client-a',
      new AbortController().signal,
    );
    expect(result.content).toBe('Hello back');
    expect(adapter.generate.mock.calls).toHaveLength(2);
    expect(service.usageRecords().records[0].retries).toBe(1);
  });

  it('does not retry authentication and does not leak provider credentials or raw error text', async () => {
    adapter.generate.mockRejectedValue(
      new LlmProviderError('authentication', 'secret token abc', 502),
    );
    const rejection = service
      .generate(input, 'client-a', new AbortController().signal)
      .catch((error: unknown) => error);
    const error = await rejection;
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(502);
    expect((error as HttpException).getResponse()).toMatchObject({
      error: 'authentication',
      message: 'Provider authentication failed.',
    });
    expect(adapter.generate.mock.calls).toHaveLength(1);
    expect(service.usageRecords().records[0].errorCategory).toBe(
      'authentication',
    );
  });

  it('applies per-client rate limits and configured concurrency bounds', async () => {
    values.LLM_REQUESTS_PER_MINUTE = 1;
    const config = {
      get: (key: string) => values[key],
    } as unknown as ConfigService;
    service = new LlmApiService(config, adapter);
    await service.generate(input, 'client-a', new AbortController().signal);
    await expect(
      service.generate(input, 'client-a', new AbortController().signal),
    ).rejects.toMatchObject({ status: 429 });
    await expect(
      service.generate(input, 'client-b', new AbortController().signal),
    ).resolves.toMatchObject({ content: 'Hello back' });
  });

  it('rejects excess concurrent provider work and releases its slot after completion', async () => {
    values.LLM_MAX_CONCURRENT = 1;
    const config = {
      get: (key: string) => values[key],
    } as unknown as ConfigService;
    service = new LlmApiService(config, adapter);
    let release!: (value: typeof response) => void;
    adapter.generate.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const first = service.generate(
      input,
      'client-a',
      new AbortController().signal,
    );
    await new Promise((resolve) => setImmediate(resolve));
    await expect(
      service.generate(input, 'client-b', new AbortController().signal),
    ).rejects.toMatchObject({ status: 429 });
    release({ ...response });
    await expect(first).resolves.toMatchObject({ content: 'Hello back' });
    await expect(
      service.generate(input, 'client-c', new AbortController().signal),
    ).resolves.toMatchObject({ content: 'Hello back' });
  });

  it('stops a transient retry when the caller cancels during backoff', async () => {
    const controller = new AbortController();
    jest
      .spyOn(
        service as unknown as {
          waitForRetry: (...args: unknown[]) => Promise<void>;
        },
        'waitForRetry',
      )
      .mockImplementation(async () => {
        await Promise.resolve();
        controller.abort();
        throw new LlmProviderError('cancelled', 'cancelled', 499);
      });
    adapter.generate.mockRejectedValue(
      new LlmProviderError('rate_limit', 'busy', 429, true, 0),
    );
    await expect(
      service.generate(input, 'client-cancel', controller.signal),
    ).rejects.toMatchObject({ status: 499 });
    expect(adapter.generate.mock.calls).toHaveLength(1);
    expect(service.usageRecords().records[0].status).toBe('cancelled');
  });

  it('records normalized usage and lifecycle events for streaming', async () => {
    const stream = service.stream(
      input,
      'client-stream',
      new AbortController().signal,
    );
    const events: Array<{ name: string; data: Record<string, unknown> }> = [];
    for await (const event of stream.events) events.push(event);
    expect(events.map((event) => event.name)).toEqual([
      'stream_started',
      'text_delta',
      'usage',
      'stream_completed',
    ]);
    expect(service.usageRecords().records[0]).toMatchObject({
      streaming: true,
      status: 'completed',
      totalTokens: 5,
    });
  });

  it('reports only the actual Ollama adapter and current provider capabilities', async () => {
    const providers = service.listProviders();
    expect(providers.implementedAdapters).toEqual(['ollama']);
    expect(providers.unimplementedProviders).toContain('openai');
    expect(providers.unimplementedProviders).toContain('anthropic');
    expect(providers.unimplementedProviders).toContain('gemini');
    expect(providers.unimplementedProviders).toContain('huggingface');
    await expect(service.providerHealth()).resolves.toMatchObject({
      healthy: true,
      modelAvailable: true,
      status: 'healthy',
    });
  });
});
