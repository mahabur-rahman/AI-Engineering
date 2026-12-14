import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  HttpException,
} from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { LlmProviderError } from './llm-api.errors';
import { LLM_PROVIDER_ADAPTER } from './llm-provider.adapter';
import type { LlmProviderAdapter } from './llm-provider.adapter';
import {
  LlmGenerationOptions,
  LlmModelInfo,
  LlmNormalizedResponse,
  LlmProviderCapabilities,
  LlmRequest,
  LlmStreamEvent,
  LlmUsage,
  LlmUsageRecord,
} from './llm-api.types';

const toolCallSchema = z
  .object({
    id: z.string().trim().min(1).max(200),
    name: z.string().trim().min(1).max(128),
    arguments: z.record(z.string(), z.unknown()),
  })
  .strict();

const messageSchema = z
  .object({
    role: z.enum(['system', 'user', 'assistant', 'tool']),
    content: z.string().max(50_000),
    toolName: z.string().trim().min(1).max(128).optional(),
    toolCallId: z.string().trim().min(1).max(200).optional(),
    toolCalls: z.array(toolCallSchema).max(8).optional(),
  })
  .strict()
  .refine(
    (message) =>
      Boolean(message.content.trim()) ||
      (message.role === 'assistant' && Boolean(message.toolCalls?.length)),
    'Message content must be non-empty unless it contains tool calls.',
  )
  .refine(
    (message) =>
      message.role !== 'tool' ||
      Boolean(message.toolName && message.toolCallId),
    'Tool result messages require a tool name and tool-call ID.',
  );

const requestSchema = z
  .object({
    provider: z.literal('ollama').optional(),
    model: z.string().trim().min(1).max(200).optional(),
    messages: z.array(messageSchema).min(1).max(100),
    temperature: z.number().min(0).max(2).optional(),
    topP: z.number().gt(0).lte(1).optional(),
    maxOutputTokens: z.number().int().min(1).max(32_768).optional(),
    stop: z.array(z.string().min(1).max(200)).max(4).optional(),
    tools: z
      .array(
        z
          .object({
            name: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
            description: z.string().trim().min(1).max(1_000),
            inputSchema: z.record(z.string(), z.unknown()),
          })
          .strict(),
      )
      .max(32)
      .optional(),
  })
  .strict()
  .refine(
    (request) =>
      (!request.messages.some((message) => message.role === 'tool') &&
        !request.messages.some((message) => message.toolCalls?.length)) ||
      Boolean(request.tools?.length),
    'Tool messages and prior tool calls require available tool definitions.',
  );

type ParsedInput = z.infer<typeof requestSchema>;

@Injectable()
export class LlmApiService {
  private readonly logger = new Logger(LlmApiService.name);
  private readonly history: LlmUsageRecord[] = [];
  private readonly requestWindows = new Map<
    string,
    { start: number; count: number }
  >();
  private activeRequests = 0;
  private readonly historyLimit = 1000;

  constructor(
    private readonly config: ConfigService,
    @Inject(LLM_PROVIDER_ADAPTER)
    private readonly ollama: LlmProviderAdapter,
  ) {}

  listProviders() {
    return {
      providers: [
        {
          provider: 'ollama',
          configured: this.providerConfigured(),
          configurationProblems: this.configurationProblems(),
          enabled: this.enabled(),
          defaultModel: this.config.get<string>('OLLAMA_MODEL') ?? null,
          capabilities: this.capabilities(),
        },
      ],
      implementedAdapters: ['ollama'],
      unimplementedProviders: ['openai', 'anthropic', 'gemini', 'huggingface'],
    };
  }

  capabilities(): LlmProviderCapabilities {
    const adapterCapabilities = this.ollama.capabilities;
    return {
      provider: 'ollama',
      configured: this.providerConfigured(),
      enabled: this.enabled(),
      streaming: adapterCapabilities.streaming,
      cancellation: adapterCapabilities.cancellation,
      usageMetadata: adapterCapabilities.usageMetadata,
      toolCalling: adapterCapabilities.toolCalling,
      roles: [...adapterCapabilities.roles],
      parameters: [...adapterCapabilities.parameters],
      authentication: 'local-runtime',
      structuredOutput: {
        ...adapterCapabilities.structuredOutput,
        supportedSchemaFeatures: [
          ...adapterCapabilities.structuredOutput.supportedSchemaFeatures,
        ],
        limitations: [...adapterCapabilities.structuredOutput.limitations],
      },
    };
  }

  async listModels(signal?: AbortSignal): Promise<{
    provider: 'ollama';
    models: LlmModelInfo[];
    defaultModel: string | null;
  }> {
    this.assertProviderReady();
    let models: LlmModelInfo[];
    try {
      models = await this.ollama.listModels(signal);
    } catch (error) {
      const normalized = this.asProviderError(error);
      const requestId = randomUUID();
      throw new HttpException(
        {
          statusCode: normalized.httpStatus,
          error: normalized.category,
          message: normalized.message,
          requestId,
          ...(normalized.retryAfterMs !== null
            ? { retryAfterMs: normalized.retryAfterMs }
            : {}),
        },
        normalized.httpStatus,
      );
    }
    return {
      provider: 'ollama',
      models,
      defaultModel: this.config.get<string>('OLLAMA_MODEL') ?? null,
    };
  }

  async providerHealth(signal?: AbortSignal) {
    const enabled = this.enabled();
    const configured = this.providerConfigured();
    if (!enabled || !configured) {
      return {
        provider: 'ollama',
        healthy: false,
        enabled,
        configured,
        modelAvailable: false,
        status: enabled ? 'misconfigured' : 'disabled',
      };
    }
    const health = await this.ollama.checkHealth(signal);
    if (!health.healthy) {
      return {
        provider: 'ollama',
        healthy: false,
        enabled,
        configured,
        modelAvailable: false,
        status: 'unavailable',
      };
    }
    let models: LlmModelInfo[] = [];
    let modelListAvailable = true;
    try {
      models = await this.ollama.listModels(signal);
    } catch {
      modelListAvailable = false;
    }
    const defaultModel = this.config.get<string>('OLLAMA_MODEL') ?? '';
    const modelAvailable = models.some((model) => model.name === defaultModel);
    return {
      provider: 'ollama',
      healthy: health.healthy && modelAvailable,
      enabled,
      configured,
      status: !modelListAvailable
        ? 'model_check_unavailable'
        : modelAvailable
          ? 'healthy'
          : 'model_missing',
      version: health.version ?? null,
      configuredModel: defaultModel,
      modelAvailable,
    };
  }

  usageRecords() {
    return {
      records: this.history.map((record) => ({ ...record })),
      retainedRecords: this.history.length,
      persistence: 'in-memory-process-local',
    };
  }

  async generate(
    input: unknown,
    clientKey: string,
    signal: AbortSignal,
  ): Promise<LlmNormalizedResponse> {
    return this.generateInternal(input, clientKey, signal);
  }

  /** Internal application seam for allowlisted structured schemas. */
  async generateStructured(
    input: unknown,
    clientKey: string,
    signal: AbortSignal,
    format?: LlmRequest['format'],
  ): Promise<LlmNormalizedResponse> {
    return this.generateInternal(input, clientKey, signal, format);
  }

  private async generateInternal(
    input: unknown,
    clientKey: string,
    signal: AbortSignal,
    format?: LlmRequest['format'],
  ): Promise<LlmNormalizedResponse> {
    const requestId = randomUUID();
    const started = Date.now();
    let slotReserved = false;
    let model = this.config.get<string>('OLLAMA_MODEL') ?? 'unknown';
    let retryCount = 0;
    try {
      this.reserveRequest(clientKey);
      slotReserved = true;
      const request = await this.prepare(input, signal, format);
      model = request.model;
      const result = await this.withRetries(
        () => this.ollama.generate(request, requestId, signal),
        signal,
        (count) => {
          retryCount = count;
        },
      );
      result.latencyMs = Date.now() - started;
      this.record({
        requestId,
        provider: 'ollama',
        model: result.model,
        timestamp: new Date().toISOString(),
        latencyMs: result.latencyMs,
        status: 'completed',
        streaming: false,
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        totalTokens: result.usage.totalTokens,
        usageSource: result.usage.source,
        retries: retryCount,
      });
      this.logger.log(
        `generation completed requestId=${requestId} provider=ollama model=${result.model} latencyMs=${result.latencyMs} retries=${retryCount} usageSource=${result.usage.source}`,
      );
      return result;
    } catch (error) {
      const normalized = this.asProviderError(error);
      this.record({
        requestId,
        provider: 'ollama',
        model,
        timestamp: new Date().toISOString(),
        latencyMs: Date.now() - started,
        status: normalized.category === 'cancelled' ? 'cancelled' : 'failed',
        streaming: false,
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
        usageSource: 'unavailable',
        retries: retryCount,
        errorCategory: normalized.category,
      });
      this.logger.warn(
        `generation failed requestId=${requestId} provider=ollama model=${model} category=${normalized.category} retries=${retryCount}`,
      );
      if (
        error instanceof HttpException &&
        normalized.category === 'invalid_request'
      ) {
        const response = error.getResponse();
        const originalMessage =
          typeof response === 'object' &&
          response !== null &&
          'message' in response
            ? response.message
            : normalized.message;
        throw new HttpException(
          {
            statusCode: error.getStatus(),
            error: normalized.category,
            message: originalMessage,
            requestId,
          },
          error.getStatus(),
        );
      }
      if (error instanceof HttpException)
        throw new HttpException(
          {
            statusCode: error.getStatus(),
            error: normalized.category,
            message: normalized.message,
            requestId,
            ...(normalized.retryAfterMs !== null
              ? { retryAfterMs: normalized.retryAfterMs }
              : {}),
          },
          error.getStatus(),
        );
      throw new HttpException(
        {
          statusCode: normalized.httpStatus,
          error: normalized.category,
          message: normalized.message,
          requestId,
          ...(normalized.retryAfterMs !== null
            ? { retryAfterMs: normalized.retryAfterMs }
            : {}),
        },
        normalized.httpStatus,
      );
    } finally {
      if (slotReserved) this.activeRequests--;
    }
  }

  stream(
    input: unknown,
    clientKey: string,
    signal: AbortSignal,
  ): {
    requestId: string;
    provider: 'ollama';
    model: string;
    events: AsyncIterable<{ name: string; data: Record<string, unknown> }>;
  } {
    const requestId = randomUUID();
    const model = this.config.get<string>('OLLAMA_MODEL') ?? 'unknown';
    const events = this.streamEvents(input, clientKey, signal, requestId);
    return { requestId, provider: 'ollama', model, events };
  }

  private async *streamEvents(
    input: unknown,
    clientKey: string,
    signal: AbortSignal,
    requestId: string,
  ): AsyncGenerator<{ name: string; data: Record<string, unknown> }> {
    const started = Date.now();
    const configuredModel =
      this.config.get<string>('OLLAMA_MODEL') ?? 'unknown';
    let request: LlmRequest | undefined;
    let retryCount = 0;
    let usage: LlmUsage = {
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      source: 'unavailable',
    };
    let finishReason: string | null = null;
    let completed = false;
    let recorded = false;
    let slotReserved = false;
    try {
      this.reserveRequest(clientKey);
      slotReserved = true;
      request = await this.prepare(input, signal);
      if (request.tools?.length)
        throw new BadRequestException(
          'Tool calling uses the non-streaming generation endpoint in this implementation.',
        );
      yield {
        name: 'stream_started',
        data: { requestId, provider: 'ollama', model: request.model },
      };
      const source = this.ollama.stream(request, requestId, signal);
      // Retry is only attempted before any event is yielded to avoid duplicate partial text.
      const iterator = source[Symbol.asyncIterator]();
      let first = await this.nextWithRetry(
        iterator,
        request,
        requestId,
        signal,
        (count) => {
          retryCount = count;
        },
      );
      while (!first.done) {
        const event = first.value;
        if (event.type === 'text_delta')
          yield {
            name: 'text_delta',
            data: {
              requestId,
              provider: 'ollama',
              model: request.model,
              text: event.text,
            },
          };
        else if (event.type === 'usage') {
          usage = event.usage;
          yield {
            name: 'usage',
            data: {
              requestId,
              provider: 'ollama',
              model: request.model,
              usage,
            },
          };
        } else if (event.type === 'provider_metadata')
          finishReason = event.finishReason;
        first = await iterator.next();
      }
      completed = true;
      this.record({
        requestId,
        provider: 'ollama',
        model: request.model,
        timestamp: new Date().toISOString(),
        latencyMs: Date.now() - started,
        status: 'completed',
        streaming: true,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        totalTokens: usage.totalTokens,
        usageSource: usage.source,
        retries: retryCount,
      });
      recorded = true;
      this.logger.log(
        `stream completed requestId=${requestId} provider=ollama model=${request.model} latencyMs=${Date.now() - started} retries=${retryCount} usageSource=${usage.source}`,
      );
      yield {
        name: 'stream_completed',
        data: {
          requestId,
          provider: 'ollama',
          model: request.model,
          finishReason,
          usage,
          latencyMs: Date.now() - started,
        },
      };
    } catch (error) {
      const normalized = this.asProviderError(error);
      const status =
        normalized.category === 'cancelled' ? 'cancelled' : 'failed';
      this.record({
        requestId,
        provider: 'ollama',
        model: request?.model ?? configuredModel,
        timestamp: new Date().toISOString(),
        latencyMs: Date.now() - started,
        status,
        streaming: true,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        totalTokens: usage.totalTokens,
        usageSource: usage.source,
        retries: retryCount,
        errorCategory: normalized.category,
      });
      recorded = true;
      this.logger.warn(
        `stream ${status} requestId=${requestId} provider=ollama category=${normalized.category} retries=${retryCount}`,
      );
      yield {
        name: 'stream_error',
        data: {
          requestId,
          provider: 'ollama',
          category: normalized.category,
          message: normalized.message,
        },
      };
    } finally {
      if (!recorded && !completed) {
        const cancelledModel = request?.model ?? configuredModel;
        this.record({
          requestId,
          provider: 'ollama',
          model: cancelledModel,
          timestamp: new Date().toISOString(),
          latencyMs: Date.now() - started,
          status: 'cancelled',
          streaming: true,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          totalTokens: usage.totalTokens,
          usageSource: usage.source,
          retries: retryCount,
          errorCategory: 'cancelled',
        });
      }
      if (slotReserved) this.activeRequests--;
      if (!completed && signal.aborted) {
        this.logger.log(
          `stream cancelled requestId=${requestId} provider=ollama`,
        );
      }
    }
  }

  private async nextWithRetry(
    iterator: AsyncIterator<LlmStreamEvent>,
    request: LlmRequest,
    requestId: string,
    signal: AbortSignal,
    onRetry: (count: number) => void,
  ): Promise<IteratorResult<LlmStreamEvent>> {
    let retries = 0;
    while (true) {
      try {
        return await iterator.next();
      } catch (error) {
        const normalized = this.asProviderError(error);
        const maxRetries = this.numberSetting('LLM_MAX_RETRIES', 2);
        if (!normalized.retryable || retries >= maxRetries || signal.aborted)
          throw normalized;
        retries++;
        onRetry(retries);
        await this.waitForRetry(normalized.retryAfterMs, retries, signal);
        iterator = this.ollama
          .stream(request, requestId, signal)
          [Symbol.asyncIterator]();
      }
    }
  }

  private async prepare(
    input: unknown,
    signal: AbortSignal,
    providerFormat?: LlmRequest['format'],
  ): Promise<LlmRequest> {
    if (!this.enabled())
      throw new LlmProviderError(
        'provider_unavailable',
        'The Ollama provider is disabled.',
        503,
      );
    if (!this.providerConfigured())
      throw new ServiceUnavailableException(
        'Ollama provider configuration is incomplete.',
      );
    let parsed: ParsedInput;
    try {
      parsed = requestSchema.parse(input);
    } catch (error) {
      if (error instanceof z.ZodError)
        throw new BadRequestException({
          message: 'Invalid LLM generation request.',
          issues: error.issues.map((issue) => ({
            path: issue.path.join('.'),
            code: issue.code,
          })),
        });
      throw error;
    }
    if (parsed.tools?.length && !this.ollama.capabilities.toolCalling)
      throw new ServiceUnavailableException(
        'The configured provider does not support tool calling.',
      );
    const totalChars = parsed.messages.reduce(
      (sum, message) => sum + message.content.length,
      0,
    );
    if (totalChars > this.numberSetting('LLM_MAX_INPUT_CHARS', 100_000))
      throw new BadRequestException(
        'Combined message content exceeds the configured input limit.',
      );
    const defaultModel = this.config.get<string>('OLLAMA_MODEL');
    if (!defaultModel)
      throw new ServiceUnavailableException('OLLAMA_MODEL is not configured.');
    const model = parsed.model ?? defaultModel;
    const models = await this.ollama.listModels(signal);
    if (!models.some((entry) => entry.name === model))
      throw new LlmProviderError(
        'model_not_found',
        'The requested model is not installed in Ollama.',
        404,
      );
    const options: LlmGenerationOptions = {
      temperature:
        parsed.temperature ??
        this.numberSetting('LLM_DEFAULT_TEMPERATURE', 0.2),
      topP: parsed.topP ?? this.numberSetting('LLM_DEFAULT_TOP_P', 0.9),
      maxOutputTokens:
        parsed.maxOutputTokens ??
        this.numberSetting('LLM_DEFAULT_MAX_OUTPUT_TOKENS', 512),
      ...(parsed.stop?.length ? { stop: parsed.stop } : {}),
    };
    return {
      provider: 'ollama',
      model,
      messages: parsed.messages,
      options,
      ...(parsed.tools?.length ? { tools: parsed.tools } : {}),
      ...(providerFormat ? { format: providerFormat } : {}),
    };
  }

  private async withRetries<T>(
    operation: () => Promise<T>,
    signal: AbortSignal,
    onRetry: (count: number) => void,
  ): Promise<T> {
    const maxRetries = this.numberSetting('LLM_MAX_RETRIES', 2);
    let retries = 0;
    while (true) {
      try {
        return await operation();
      } catch (error) {
        const normalized = this.asProviderError(error);
        if (!normalized.retryable || retries >= maxRetries || signal.aborted)
          throw normalized;
        retries++;
        onRetry(retries);
        await this.waitForRetry(normalized.retryAfterMs, retries, signal);
      }
    }
  }

  private async waitForRetry(
    retryAfterMs: number | null,
    attempt: number,
    signal: AbortSignal,
  ): Promise<void> {
    if (signal.aborted)
      throw new LlmProviderError(
        'cancelled',
        'The request was cancelled.',
        499,
      );
    const base = this.numberSetting('LLM_RETRY_BASE_MS', 200);
    const max = this.numberSetting('LLM_RETRY_MAX_DELAY_MS', 3000);
    const exponential = Math.min(max, base * 2 ** (attempt - 1));
    const jittered = Math.floor(exponential * (0.75 + Math.random() * 0.5));
    const delay = Math.min(max, Math.max(jittered, retryAfterMs ?? 0));
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', abort);
        resolve();
      }, delay);
      const abort = () => {
        clearTimeout(timer);
        reject(
          new LlmProviderError('cancelled', 'The request was cancelled.', 499),
        );
      };
      signal.addEventListener('abort', abort, { once: true });
    });
  }

  private reserveRequest(clientKey: string): void {
    const now = Date.now();
    for (const [key, entry] of this.requestWindows) {
      if (now - entry.start >= 60_000) this.requestWindows.delete(key);
    }
    if (this.requestWindows.size > 10_000) {
      const oldest = [...this.requestWindows.keys()][0];
      if (oldest) this.requestWindows.delete(oldest);
    }
    const limit = this.numberSetting('LLM_REQUESTS_PER_MINUTE', 30);
    const windowMs = 60_000;
    const current = this.requestWindows.get(clientKey);
    const window =
      !current || now - current.start >= windowMs
        ? { start: now, count: 0 }
        : current;
    if (window.count >= limit)
      throw new LlmProviderError(
        'application_rate_limit',
        'Application request rate limit exceeded.',
        429,
      );
    window.count++;
    this.requestWindows.set(clientKey, window);
    const maxConcurrent = this.numberSetting('LLM_MAX_CONCURRENT', 4);
    if (this.activeRequests >= maxConcurrent)
      throw new LlmProviderError(
        'concurrency_limit',
        'Application concurrent generation limit reached.',
        429,
      );
    this.activeRequests++;
  }

  private enabled(): boolean {
    return (
      (this.config.get<string>('LLM_ENABLED') ?? 'true').toLowerCase() !==
      'false'
    );
  }

  private numberSetting(name: string, fallback: number): number {
    const raw = this.config.get<string | number>(name);
    if (raw === undefined || raw === null || raw === '') return fallback;
    const value = Number(raw);
    return Number.isFinite(value) ? value : fallback;
  }
  private providerConfigured(): boolean {
    return this.configurationProblems().length === 0;
  }

  private configurationProblems(): string[] {
    const problems: string[] = [];
    if (
      (this.config.get<string>('LLM_PROVIDER') ?? 'ollama').toLowerCase() !==
      'ollama'
    ) {
      problems.push(
        'LLM_PROVIDER must be ollama until another adapter is installed.',
      );
    }
    const baseUrl =
      this.config.get<string>('OLLAMA_BASE_URL') ?? 'http://127.0.0.1:11434';
    try {
      const parsed = new URL(baseUrl);
      if (
        !['http:', 'https:'].includes(parsed.protocol) ||
        parsed.username ||
        parsed.password
      ) {
        problems.push(
          'OLLAMA_BASE_URL must be an http(s) URL without embedded credentials.',
        );
      }
    } catch {
      problems.push('OLLAMA_BASE_URL must be a valid http(s) URL.');
    }
    if (!this.config.get<string>('OLLAMA_MODEL')?.trim()) {
      problems.push('OLLAMA_MODEL is required.');
    }
    const numericRules: Array<[string, number, number, boolean]> = [
      ['LLM_TIMEOUT_MS', 1, 600_000, true],
      ['LLM_HEALTH_TIMEOUT_MS', 1, 60_000, true],
      ['LLM_MAX_RETRIES', 0, 5, true],
      ['LLM_RETRY_BASE_MS', 0, 60_000, false],
      ['LLM_RETRY_MAX_DELAY_MS', 0, 60_000, false],
      ['LLM_REQUESTS_PER_MINUTE', 1, 100_000, true],
      ['LLM_MAX_CONCURRENT', 1, 10_000, true],
      ['LLM_MAX_INPUT_CHARS', 1, 1_000_000, true],
      ['LLM_DEFAULT_TEMPERATURE', 0, 2, false],
      ['LLM_DEFAULT_TOP_P', Number.MIN_VALUE, 1, false],
      ['LLM_DEFAULT_MAX_OUTPUT_TOKENS', 1, 32_768, true],
    ];
    for (const [key, min, max, integer] of numericRules) {
      const raw = this.config.get<string | number>(key);
      if (raw === undefined || raw === null || raw === '') continue;
      const value = Number(raw);
      if (
        !Number.isFinite(value) ||
        value < min ||
        value > max ||
        (integer && !Number.isInteger(value))
      ) {
        problems.push(`${key} is outside its supported range.`);
      }
    }
    return problems;
  }
  private assertProviderReady(): void {
    if (!this.enabled())
      throw new ServiceUnavailableException('The Ollama provider is disabled.');
    if (!this.providerConfigured())
      throw new ServiceUnavailableException(
        'OLLAMA_BASE_URL, OLLAMA_MODEL, and LLM_PROVIDER=ollama are required.',
      );
  }

  private asProviderError(error: unknown): LlmProviderError {
    if (error instanceof LlmProviderError) {
      const safeMessages: Record<LlmProviderError['category'], string> = {
        invalid_request: 'Invalid generation request.',
        authentication: 'Provider authentication failed.',
        forbidden: 'Provider rejected access.',
        model_not_found: 'The requested model is not installed or available.',
        rate_limit: 'Provider rate limit exceeded.',
        timeout: 'The provider request timed out.',
        provider_unavailable: 'The configured provider is unavailable.',
        provider_error: 'Generation failed due to a provider error.',
        malformed_response: 'Provider returned an invalid response.',
        cancelled: 'The request was cancelled.',
        application_rate_limit: 'Application request rate limit exceeded.',
        concurrency_limit: 'Application concurrent generation limit reached.',
      };
      return new LlmProviderError(
        error.category,
        safeMessages[error.category],
        error.httpStatus,
        error.retryable,
        error.retryAfterMs,
      );
    }
    if (error instanceof BadRequestException)
      return new LlmProviderError(
        'invalid_request',
        'Invalid generation request.',
        400,
      );
    if (error instanceof ServiceUnavailableException)
      return new LlmProviderError(
        'provider_unavailable',
        'Provider configuration is unavailable.',
        503,
      );
    return new LlmProviderError(
      'provider_error',
      'Generation failed due to a provider error.',
      502,
    );
  }

  private record(record: LlmUsageRecord): void {
    this.history.push(record);
    if (this.history.length > this.historyLimit)
      this.history.splice(0, this.history.length - this.historyLimit);
  }
}
