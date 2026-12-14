import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { LlmProviderError, isAbortError } from './llm-api.errors';
import { LlmProviderAdapter } from './llm-provider.adapter';
import {
  LlmMessage,
  LlmModelInfo,
  LlmNormalizedResponse,
  LlmRequest,
  LlmStreamEvent,
  LlmToolCall,
  LlmUsage,
} from './llm-api.types';

type OllamaToolCall = {
  id?: string;
  function?: { name?: string; arguments?: unknown };
};

type OllamaChatResponse = {
  model?: string;
  message?: {
    role?: string;
    content?: string;
    tool_calls?: OllamaToolCall[];
  };
  done?: boolean;
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
  total_duration?: number;
  error?: string;
};

@Injectable()
export class OllamaAdapter implements LlmProviderAdapter {
  readonly provider = 'ollama' as const;
  readonly capabilities = {
    streaming: true,
    cancellation: true,
    usageMetadata: true,
    toolCalling: true,
    structuredOutput: {
      jsonMode: true,
      jsonSchema: true,
      // Ollama forwards schemas for constrained decoding, but results still
      // require independent validation and model/version behavior can vary.
      strictSchemaEnforcement: false,
      supportedSchemaFeatures: [
        'type',
        'properties',
        'required',
        'additionalProperties',
        'items',
        'enum',
        'const',
        'minimum',
        'maximum',
        'exclusiveMinimum',
        'exclusiveMaximum',
        'minLength',
        'maxLength',
        'pattern',
        'minItems',
        'maxItems',
        'format',
        'anyOf',
        'oneOf',
        '$defs',
        '$ref',
        '$schema',
        '$id',
        'title',
        'description',
      ],
      limitations: [
        'Schema-constrained decoding depends on the installed Ollama version and model.',
        'Strict semantic correctness is not guaranteed; the application validates every result.',
      ],
    },
    roles: ['system', 'user', 'assistant', 'tool'] as const,
    parameters: ['temperature', 'topP', 'maxOutputTokens', 'stop'] as const,
  };
  private readonly logger = new Logger(OllamaAdapter.name);
  private readonly baseUrl: string;

  constructor(private readonly config: ConfigService) {
    this.baseUrl = (
      this.config.get<string>('OLLAMA_BASE_URL') ?? 'http://127.0.0.1:11434'
    ).replace(/\/$/, '');
  }

  toProviderMessages(messages: LlmMessage[]): unknown[] {
    return messages.map((message) => ({
      role: message.role,
      content: message.content,
      ...(message.toolName ? { tool_name: message.toolName } : {}),
      ...(message.toolCalls?.length
        ? {
            tool_calls: message.toolCalls.map((call) => ({
              function: { name: call.name, arguments: call.arguments },
            })),
          }
        : {}),
    }));
  }

  async generate(
    request: LlmRequest,
    requestId: string,
    signal: AbortSignal,
  ): Promise<LlmNormalizedResponse> {
    const started = Date.now();
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs());
    const providerSignal = AbortSignal.any([signal, timeoutSignal]);
    let data: OllamaChatResponse;
    try {
      const response = await this.fetchChat(request, false, providerSignal);
      data = await this.readJson(response);
    } catch (error) {
      if (signal.aborted)
        throw new LlmProviderError(
          'cancelled',
          'The request was cancelled.',
          499,
        );
      if (timeoutSignal.aborted || isAbortError(error))
        throw new LlmProviderError(
          'timeout',
          'The provider request timed out.',
          504,
        );
      if (error instanceof LlmProviderError) throw error;
      this.logConnectionFailure(error);
      throw new LlmProviderError(
        'provider_unavailable',
        'The configured provider is unavailable.',
        503,
      );
    }
    const content = data.message?.content;
    const toolCalls = this.normalizeToolCalls(data.message?.tool_calls);
    if ((!content || !content.trim()) && toolCalls.length === 0) {
      throw new LlmProviderError(
        'malformed_response',
        'Provider returned an empty or invalid generation response.',
        502,
      );
    }
    return {
      requestId,
      provider: this.provider,
      model: data.model ?? request.model,
      content: typeof content === 'string' ? content : '',
      ...(toolCalls.length ? { toolCalls } : {}),
      finishReason: data.done_reason ?? (data.done === true ? 'stop' : null),
      usage: this.normalizeUsage(data),
      latencyMs: Date.now() - started,
      status: 'completed',
    };
  }

  stream(
    request: LlmRequest,
    _requestId: string,
    signal: AbortSignal,
  ): AsyncIterable<LlmStreamEvent> {
    return this.readStream(request, signal);
  }

  private async *readStream(
    request: LlmRequest,
    signal: AbortSignal,
  ): AsyncGenerator<LlmStreamEvent> {
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs());
    const providerSignal = AbortSignal.any([signal, timeoutSignal]);
    let response: Response;
    try {
      response = await this.fetchChat(request, true, providerSignal);
    } catch (error) {
      if (signal.aborted)
        throw new LlmProviderError(
          'cancelled',
          'The request was cancelled.',
          499,
        );
      if (timeoutSignal.aborted || isAbortError(error))
        throw new LlmProviderError(
          'timeout',
          'The provider request timed out.',
          504,
        );
      if (error instanceof LlmProviderError) throw error;
      this.logConnectionFailure(error);
      throw new LlmProviderError(
        'provider_unavailable',
        'The configured provider is unavailable.',
        503,
      );
    }
    if (!response.body) {
      throw new LlmProviderError(
        'malformed_response',
        'Provider did not return a stream.',
        502,
      );
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let gotDone = false;
    let gotText = false;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          const data = this.parseNdjson(line);
          if (
            typeof data.message?.content === 'string' &&
            data.message.content
          ) {
            gotText = true;
            yield { type: 'text_delta', text: data.message.content };
          }
          if (data.done === true) {
            gotDone = true;
            yield {
              type: 'provider_metadata',
              finishReason: data.done_reason ?? 'stop',
            };
            yield { type: 'usage', usage: this.normalizeUsage(data) };
          }
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) {
        const data = this.parseNdjson(buffer.trim());
        if (typeof data.message?.content === 'string' && data.message.content) {
          gotText = true;
          yield { type: 'text_delta', text: data.message.content };
        }
        if (data.done === true) {
          gotDone = true;
          yield {
            type: 'provider_metadata',
            finishReason: data.done_reason ?? 'stop',
          };
          yield { type: 'usage', usage: this.normalizeUsage(data) };
        }
      }
      if (!gotDone) {
        throw new LlmProviderError(
          'provider_error',
          'Provider stream ended before its completion event.',
          502,
        );
      }
      if (!gotText) {
        throw new LlmProviderError(
          'malformed_response',
          'Provider completed with an empty response.',
          502,
        );
      }
    } catch (error) {
      if (signal.aborted) {
        throw new LlmProviderError(
          'cancelled',
          'The request was cancelled.',
          499,
        );
      }
      if (timeoutSignal.aborted || isAbortError(error))
        throw new LlmProviderError(
          'timeout',
          'The provider request timed out.',
          504,
        );
      throw error;
    } finally {
      try {
        await reader.cancel();
      } catch {
        // The stream may already be closed or cancelled by the provider.
      }
      reader.releaseLock();
    }
  }

  async listModels(signal?: AbortSignal): Promise<LlmModelInfo[]> {
    const response = await this.fetchWithTimeout(
      `${this.baseUrl}/api/tags`,
      {
        method: 'GET',
        signal,
      },
      this.healthTimeoutMs(),
    );
    if (!response.ok) throw this.httpError(response.status, response.headers);
    let data: { models?: Array<Record<string, unknown>> };
    try {
      data = (await response.json()) as typeof data;
    } catch {
      throw new LlmProviderError(
        'malformed_response',
        'Provider returned invalid model data.',
        502,
      );
    }
    if (!Array.isArray(data.models)) {
      throw new LlmProviderError(
        'malformed_response',
        'Provider returned invalid model data.',
        502,
      );
    }
    return data.models.flatMap((model) => {
      if (typeof model.name !== 'string' || !model.name) return [];
      return [
        {
          name: model.name,
          sizeBytes: typeof model.size === 'number' ? model.size : null,
          modifiedAt:
            typeof model.modified_at === 'string' ? model.modified_at : null,
          digest: typeof model.digest === 'string' ? model.digest : null,
        },
      ];
    });
  }

  async checkHealth(
    signal?: AbortSignal,
  ): Promise<{ healthy: boolean; version?: string }> {
    try {
      const response = await this.fetchWithTimeout(
        `${this.baseUrl}/api/version`,
        {
          method: 'GET',
          signal,
        },
        this.healthTimeoutMs(),
      );
      if (!response.ok) return { healthy: false };
      const data = (await response.json()) as { version?: unknown };
      return {
        healthy: true,
        ...(typeof data.version === 'string' ? { version: data.version } : {}),
      };
    } catch {
      return { healthy: false };
    }
  }

  private async fetchChat(
    request: LlmRequest,
    stream: boolean,
    signal: AbortSignal,
  ): Promise<Response> {
    const response = await fetch(`${this.baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/x-ndjson',
      },
      body: JSON.stringify({
        model: request.model,
        messages: this.toProviderMessages(request.messages),
        stream,
        ...(request.format ? { format: request.format } : {}),
        ...(request.tools?.length
          ? {
              tools: request.tools.map((tool) => ({
                type: 'function',
                function: {
                  name: tool.name,
                  description: tool.description,
                  parameters: tool.inputSchema,
                },
              })),
            }
          : {}),
        options: {
          temperature: request.options.temperature,
          top_p: request.options.topP,
          num_predict: request.options.maxOutputTokens,
          ...(request.options.stop?.length
            ? { stop: request.options.stop }
            : {}),
        },
      }),
      signal,
    });
    if (!response.ok) throw this.httpError(response.status, response.headers);
    return response;
  }

  private timeoutMs(): number {
    const raw = this.config.get<string | number>('LLM_TIMEOUT_MS');
    const value = raw === undefined ? 120_000 : Number(raw);
    return Number.isFinite(value) && value > 0 ? value : 120_000;
  }

  private normalizeToolCalls(
    calls: OllamaToolCall[] | undefined,
  ): LlmToolCall[] {
    if (!Array.isArray(calls)) return [];
    return calls.map((call, index) => {
      const name = call?.function?.name;
      const args = call?.function?.arguments;
      if (
        typeof name !== 'string' ||
        !name ||
        typeof args !== 'object' ||
        args === null ||
        Array.isArray(args)
      ) {
        throw new LlmProviderError(
          'malformed_response',
          'Provider returned an invalid tool call.',
          502,
        );
      }
      return {
        id:
          typeof call.id === 'string' && call.id.trim()
            ? call.id
            : `ollama-tool-${index + 1}-${randomUUID()}`,
        name,
        arguments: args,
      };
    });
  }

  private healthTimeoutMs(): number {
    const raw = this.config.get<string | number>('LLM_HEALTH_TIMEOUT_MS');
    const value = raw === undefined ? 5_000 : Number(raw);
    return Number.isFinite(value) && value > 0 ? value : 5_000;
  }

  private logConnectionFailure(error: unknown): void {
    this.logger.warn(
      `provider connection failed errorType=${error instanceof Error ? error.name : 'Unknown'}`,
    );
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
    timeoutOverrideMs?: number,
  ): Promise<Response> {
    const timeoutMs = timeoutOverrideMs ?? this.timeoutMs();
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = init.signal
      ? AbortSignal.any([init.signal, timeoutSignal])
      : timeoutSignal;
    try {
      return await fetch(url, { ...init, signal });
    } catch (error) {
      if (init.signal?.aborted) {
        throw new LlmProviderError(
          'cancelled',
          'The request was cancelled.',
          499,
        );
      }
      if (
        isAbortError(error) ||
        (error instanceof Error && error.name === 'TimeoutError')
      ) {
        throw new LlmProviderError(
          'timeout',
          'The provider request timed out.',
          504,
        );
      }
      this.logger.warn(
        `provider connection failed errorType=${error instanceof Error ? error.name : 'Unknown'}`,
      );
      throw new LlmProviderError(
        'provider_unavailable',
        'The configured provider is unavailable.',
        503,
      );
    }
  }

  private httpError(status: number, headers: Headers): LlmProviderError {
    const retryAfter = headers.get('retry-after');
    let retryAfterMs: number | null = null;
    if (retryAfter) {
      const retrySeconds = Number(retryAfter);
      if (Number.isFinite(retrySeconds)) {
        retryAfterMs = Math.max(0, retrySeconds * 1000);
      } else {
        const retryDate = Date.parse(retryAfter);
        if (Number.isFinite(retryDate))
          retryAfterMs = Math.max(0, retryDate - Date.now());
      }
    }
    if (status === 401)
      return new LlmProviderError(
        'authentication',
        'Provider authentication failed.',
        502,
      );
    if (status === 403)
      return new LlmProviderError(
        'forbidden',
        'Provider rejected access.',
        502,
      );
    if (status === 404)
      return new LlmProviderError(
        'model_not_found',
        'The requested model is not installed or available.',
        404,
      );
    if (status === 429)
      return new LlmProviderError(
        'rate_limit',
        'Provider rate limit exceeded.',
        429,
        true,
        retryAfterMs,
      );
    if (status >= 500 && status <= 599)
      return new LlmProviderError(
        'provider_error',
        'Provider returned a temporary server error.',
        502,
        status === 503,
        retryAfterMs,
      );
    return new LlmProviderError(
      'invalid_request',
      'Provider rejected the generation request.',
      400,
    );
  }

  private async readJson(response: Response): Promise<OllamaChatResponse> {
    try {
      const data = (await response.json()) as OllamaChatResponse;
      if (!data || typeof data !== 'object') throw new Error('invalid');
      return data;
    } catch {
      throw new LlmProviderError(
        'malformed_response',
        'Provider returned invalid JSON.',
        502,
      );
    }
  }

  private parseNdjson(line: string): OllamaChatResponse {
    try {
      const data = JSON.parse(line) as OllamaChatResponse;
      if (!data || typeof data !== 'object' || Array.isArray(data))
        throw new Error('invalid');
      if (typeof data.error === 'string') {
        throw new LlmProviderError(
          'provider_error',
          'Provider reported a stream error.',
          502,
        );
      }
      return data;
    } catch (error) {
      if (error instanceof LlmProviderError) throw error;
      throw new LlmProviderError(
        'malformed_response',
        'Provider returned a malformed stream chunk.',
        502,
      );
    }
  }

  private normalizeUsage(data: OllamaChatResponse): LlmUsage {
    const inputTokens =
      Number.isInteger(data.prompt_eval_count) && data.prompt_eval_count! >= 0
        ? data.prompt_eval_count!
        : null;
    const outputTokens =
      Number.isInteger(data.eval_count) && data.eval_count! >= 0
        ? data.eval_count!
        : null;
    return {
      inputTokens,
      outputTokens,
      totalTokens:
        inputTokens !== null && outputTokens !== null
          ? inputTokens + outputTokens
          : null,
      source:
        inputTokens !== null || outputTokens !== null
          ? 'provider'
          : 'unavailable',
    };
  }
}
