import { ConfigService } from '@nestjs/config';
import { OllamaAdapter } from './ollama.adapter';
import { LlmRequest, LlmStreamEvent } from './llm-api.types';

describe('OllamaAdapter', () => {
  const originalFetch = global.fetch;
  let adapter: OllamaAdapter;
  const config = {
    get: (key: string) =>
      ({
        OLLAMA_BASE_URL: 'http://localhost:11434/',
        LLM_TIMEOUT_MS: 5000,
      })[key],
  } as unknown as ConfigService;
  const request: LlmRequest = {
    provider: 'ollama',
    model: 'llama3.2:3b',
    messages: [
      { role: 'system', content: 'Be concise' },
      { role: 'user', content: 'Hello' },
    ],
    options: {
      temperature: 0.3,
      topP: 0.8,
      maxOutputTokens: 80,
      stop: ['END'],
    },
  };

  beforeEach(() => {
    adapter = new OllamaAdapter(config);
    global.fetch = jest.fn() as typeof fetch;
  });
  afterEach(() => {
    global.fetch = originalFetch;
    jest.resetAllMocks();
  });

  it('normalizes chat output and provider-reported usage without estimating missing values', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(
      new Response(
        JSON.stringify({
          model: 'llama3.2:3b',
          message: { role: 'assistant', content: 'Hi there' },
          done: true,
          done_reason: 'stop',
          prompt_eval_count: 12,
          eval_count: 4,
        }),
        { status: 200 },
      ),
    );
    const result = await adapter.generate(
      request,
      'req-1',
      new AbortController().signal,
    );
    expect(result).toMatchObject({
      requestId: 'req-1',
      provider: 'ollama',
      model: 'llama3.2:3b',
      content: 'Hi there',
      finishReason: 'stop',
      usage: {
        inputTokens: 12,
        outputTokens: 4,
        totalTokens: 16,
        source: 'provider',
      },
    });
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).toBe('http://localhost:11434/api/chat');
    expect(
      JSON.parse(typeof init.body === 'string' ? init.body : ''),
    ).toMatchObject({
      model: 'llama3.2:3b',
      stream: false,
      messages: [
        { role: 'system', content: 'Be concise' },
        { role: 'user', content: 'Hello' },
      ],
      options: { temperature: 0.3, top_p: 0.8, num_predict: 80, stop: ['END'] },
    });
  });

  it('parses real NDJSON stream chunks incrementally and emits final usage once', async () => {
    const ndjson =
      [
        JSON.stringify({
          message: { role: 'assistant', content: 'Hello' },
          done: false,
        }),
        JSON.stringify({
          message: { role: 'assistant', content: ' world' },
          done: false,
        }),
        JSON.stringify({
          done: true,
          done_reason: 'stop',
          prompt_eval_count: 7,
          eval_count: 2,
        }),
      ].join('\n') + '\n';
    const bytes = new TextEncoder().encode(ndjson);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, 19));
        controller.enqueue(bytes.slice(19));
        controller.close();
      },
    });
    (global.fetch as jest.Mock).mockResolvedValue(
      new Response(body, { status: 200 }),
    );
    const events: LlmStreamEvent[] = [];
    for await (const event of adapter.stream(
      request,
      'req-stream',
      new AbortController().signal,
    ))
      events.push(event);
    expect(events).toEqual([
      { type: 'text_delta', text: 'Hello' },
      { type: 'text_delta', text: ' world' },
      { type: 'provider_metadata', finishReason: 'stop' },
      {
        type: 'usage',
        usage: {
          inputTokens: 7,
          outputTokens: 2,
          totalTokens: 9,
          source: 'provider',
        },
      },
    ]);
  });

  it('normalizes missing usage as unavailable rather than inventing a count', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(
      new Response(JSON.stringify({ message: { content: 'ok' }, done: true }), {
        status: 200,
      }),
    );
    const result = await adapter.generate(
      request,
      'req-2',
      new AbortController().signal,
    );
    expect(result.usage).toEqual({
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      source: 'unavailable',
    });
  });

  it.each([
    ['json', 'json'],
    [
      {
        type: 'object',
        properties: { answer: { type: 'string' } },
        required: ['answer'],
      },
      {
        type: 'object',
        properties: { answer: { type: 'string' } },
        required: ['answer'],
      },
    ],
  ] as const)(
    'forwards structured format to Ollama without rewriting the schema',
    async (format, expectedFormat) => {
      (global.fetch as jest.Mock).mockResolvedValue(
        new Response(
          JSON.stringify({
            message: { content: '{"answer":"ok"}' },
            done: true,
          }),
          { status: 200 },
        ),
      );
      await adapter.generate(
        { ...request, format },
        'req-structured',
        new AbortController().signal,
      );
      const [, init] = (global.fetch as jest.Mock).mock.calls[0] as [
        string,
        RequestInit,
      ];
      expect(
        JSON.parse(typeof init.body === 'string' ? init.body : '') as unknown,
      ).toMatchObject({
        format: expectedFormat,
        stream: false,
      });
    },
  );

  it('reports Ollama JSON and JSON Schema support without claiming strict enforcement', () => {
    expect(adapter.capabilities.toolCalling).toBe(true);
    expect(adapter.capabilities.structuredOutput).toMatchObject({
      jsonMode: true,
      jsonSchema: true,
      strictSchemaEnforcement: false,
    });
    expect(
      adapter.capabilities.structuredOutput.limitations.length,
    ).toBeGreaterThan(0);
  });

  it('forwards registered tools and normalizes Ollama tool proposals', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(
      new Response(
        JSON.stringify({
          model: 'llama3.2:3b',
          message: {
            role: 'assistant',
            content: '',
            tool_calls: [
              {
                id: 'call-1',
                function: {
                  name: 'get_invoice',
                  arguments: { invoiceId: 'INV-1' },
                },
              },
            ],
          },
          done: true,
        }),
        { status: 200 },
      ),
    );
    const toolRequest = {
      ...request,
      tools: [
        {
          name: 'get_invoice',
          description: 'Get one tenant invoice.',
          inputSchema: {
            type: 'object',
            properties: { invoiceId: { type: 'string' } },
            required: ['invoiceId'],
            additionalProperties: false,
          },
        },
      ],
    };
    const result = await adapter.generate(
      toolRequest,
      'req-tool',
      new AbortController().signal,
    );
    expect(result.toolCalls).toEqual([
      { id: 'call-1', name: 'get_invoice', arguments: { invoiceId: 'INV-1' } },
    ]);
    const [, init] = (global.fetch as jest.Mock).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(
      JSON.parse(typeof init.body === 'string' ? init.body : ''),
    ).toMatchObject({
      tools: [
        {
          type: 'function',
          function: {
            name: 'get_invoice',
            parameters: toolRequest.tools[0].inputSchema,
          },
        },
      ],
    });
    expect(
      adapter.toProviderMessages([
        {
          role: 'tool',
          toolName: 'get_invoice',
          toolCallId: 'call-1',
          content: '{"ok":true}',
        },
      ]),
    ).toEqual([
      { role: 'tool', content: '{"ok":true}', tool_name: 'get_invoice' },
    ]);
  });

  it('generates an internal correlation ID when Ollama omits a call ID and rejects malformed arguments', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          message: {
            tool_calls: [
              {
                function: {
                  name: 'get_invoice',
                  arguments: { invoiceId: 'INV-1' },
                },
              },
            ],
          },
          done: true,
        }),
        { status: 200 },
      ),
    );
    const result = await adapter.generate(
      {
        ...request,
        tools: [
          {
            name: 'get_invoice',
            description: 'Get invoice.',
            inputSchema: { type: 'object' },
          },
        ],
      },
      'req-missing-tool-id',
      new AbortController().signal,
    );
    expect(result.toolCalls?.[0].id).toMatch(/^ollama-tool-1-/);

    (global.fetch as jest.Mock).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          message: {
            tool_calls: [
              { function: { name: 'get_invoice', arguments: 'not-an-object' } },
            ],
          },
          done: true,
        }),
        { status: 200 },
      ),
    );
    await expect(
      adapter.generate(
        {
          ...request,
          tools: [
            {
              name: 'get_invoice',
              description: 'Get invoice.',
              inputSchema: { type: 'object' },
            },
          ],
        },
        'req-malformed-tool',
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ category: 'malformed_response' });
  });

  it('normalizes Retry-After from provider rate limits', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(
      new Response('busy', { status: 429, headers: { 'Retry-After': '2' } }),
    );
    await expect(
      adapter.generate(request, 'req-3', new AbortController().signal),
    ).rejects.toMatchObject({
      category: 'rate_limit',
      httpStatus: 429,
      retryable: true,
      retryAfterMs: 2000,
    });
  });

  it.each([
    [400, 'invalid_request', 400, false],
    [401, 'authentication', 502, false],
    [403, 'forbidden', 502, false],
    [404, 'model_not_found', 404, false],
    [500, 'provider_error', 502, false],
    [503, 'provider_error', 502, true],
  ] as const)(
    'normalizes provider HTTP %i without leaking provider response text',
    async (status, category, httpStatus, retryable) => {
      (global.fetch as jest.Mock).mockResolvedValue(
        new Response('do not expose this upstream body', { status }),
      );
      await expect(
        adapter.generate(
          request,
          `req-${status}`,
          new AbortController().signal,
        ),
      ).rejects.toMatchObject({ category, httpStatus, retryable });
    },
  );

  it('classifies ambiguous network failures as unavailable and does not label them retryable', async () => {
    (global.fetch as jest.Mock).mockRejectedValue(
      new TypeError('connection refused'),
    );
    await expect(
      adapter.generate(request, 'req-network', new AbortController().signal),
    ).rejects.toMatchObject({
      category: 'provider_unavailable',
      httpStatus: 503,
      retryable: false,
    });
  });

  it('lists only verified installed model tags', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(
      new Response(
        JSON.stringify({
          models: [
            {
              name: 'llama3.2:3b',
              size: 1024,
              modified_at: '2026-12-01T00:00:00Z',
              digest: 'abc',
            },
            { name: 5 },
          ],
        }),
        { status: 200 },
      ),
    );
    await expect(adapter.listModels()).resolves.toEqual([
      {
        name: 'llama3.2:3b',
        sizeBytes: 1024,
        modifiedAt: '2026-12-01T00:00:00Z',
        digest: 'abc',
      },
    ]);
  });

  it('fails closed on malformed stream chunks', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{not-json}\n'));
        controller.close();
      },
    });
    (global.fetch as jest.Mock).mockResolvedValue(
      new Response(body, { status: 200 }),
    );
    const consume = async () => {
      const received: LlmStreamEvent[] = [];
      for await (const _event of adapter.stream(
        request,
        'req-bad',
        new AbortController().signal,
      )) {
        received.push(_event);
      }
      return received;
    };
    await expect(consume()).rejects.toMatchObject({
      category: 'malformed_response',
    });
  });

  it('cancels the provider stream reader when the consumer disconnects early', async () => {
    const cancel = jest.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode('{"message":{"content":"part"}}\n'),
        );
      },
      cancel,
    });
    (global.fetch as jest.Mock).mockResolvedValue(
      new Response(body, { status: 200 }),
    );
    const iterator = adapter
      .stream(request, 'req-cancel', new AbortController().signal)
      [Symbol.asyncIterator]();
    await expect(iterator.next()).resolves.toMatchObject({
      value: { type: 'text_delta', text: 'part' },
    });
    await iterator.return?.();
    expect(cancel).toHaveBeenCalled();
  });

  it('distinguishes an elapsed provider timeout from client cancellation', async () => {
    const timedConfig = {
      get: (key: string) =>
        ({ OLLAMA_BASE_URL: 'http://localhost:11434', LLM_TIMEOUT_MS: '5' })[
          key
        ],
    } as unknown as ConfigService;
    const timedAdapter = new OllamaAdapter(timedConfig);
    (global.fetch as jest.Mock).mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () =>
            reject(new DOMException('timed out', 'AbortError')),
          );
        }),
    );
    await expect(
      timedAdapter.generate(
        request,
        'req-timeout',
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ category: 'timeout', httpStatus: 504 });
  });

  it('rejects an empty successful provider response', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(
      new Response(JSON.stringify({ message: { content: '  ' }, done: true }), {
        status: 200,
      }),
    );
    await expect(
      adapter.generate(request, 'req-empty', new AbortController().signal),
    ).rejects.toMatchObject({ category: 'malformed_response' });
  });
});
