import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { performance } from 'node:perf_hooks';

export interface EmbeddingProfile {
  provider: 'ollama';
  model: string;
  version: string;
  dimensions: number;
}

export interface EmbeddingRequest {
  text: string;
  model?: string;
  signal?: AbortSignal;
}

export interface EmbeddingResponse extends EmbeddingProfile {
  embedding: number[];
  inputLength: number;
  latencyMs: number;
  usage?: { promptTokens: number };
}

export interface BatchEmbeddingRequest {
  texts: string[];
  model?: string;
  signal?: AbortSignal;
}

export interface BatchEmbeddingResponse extends EmbeddingProfile {
  embeddings: number[][];
  batchSize: number;
  inputLengths: number[];
  latencyMs: number;
  usage?: { promptTokens: number };
}

export interface OllamaModelInfo {
  name: string;
  digest: string;
  size: number;
  modifiedAt?: string;
  details?: Record<string, unknown>;
  configured: boolean;
  capabilities: string[];
  supportsEmbeddings: boolean;
  knownDimensions?: number;
}

interface OllamaTagsResponse {
  models?: Array<{
    name?: string;
    model?: string;
    digest?: string;
    size?: number;
    modified_at?: string;
    details?: Record<string, unknown>;
  }>;
}

interface OllamaEmbedResponse {
  model?: string;
  embeddings?: unknown;
  prompt_eval_count?: number;
  total_duration?: number;
}

interface OllamaShowResponse {
  capabilities?: unknown;
}

@Injectable()
export class EmbeddingService {
  private readonly logger = new Logger(EmbeddingService.name);
  private readonly baseUrl: string;
  private readonly embeddingModel: string;
  private readonly timeoutMs: number;
  private readonly maxTextChars: number;
  readonly maxBatchSize: number;
  private readonly dimensionsByModel = new Map<string, number>();
  private modelCache?: { expiresAt: number; models: OllamaModelInfo[] };

  constructor(private readonly config: ConfigService) {
    this.baseUrl = (
      this.config.get<string>('OLLAMA_BASE_URL') || 'http://127.0.0.1:11434'
    ).replace(/\/$/, '');
    this.embeddingModel =
      this.config.get<string>('EMBEDDING_MODEL') || 'nomic-embed-text';
    this.timeoutMs = this.readInteger(
      'EMBEDDING_TIMEOUT_MS',
      60_000,
      1_000,
      180_000,
    );
    this.maxTextChars = this.readInteger(
      'EMBEDDING_MAX_TEXT_CHARS',
      12_000,
      1,
      100_000,
    );
    this.maxBatchSize = this.readInteger('EMBEDDING_MAX_BATCH_SIZE', 16, 1, 64);
  }

  getProviderName(): 'ollama' {
    return 'ollama';
  }

  getModelName(): string {
    return this.embeddingModel;
  }

  getDimensions(model = this.embeddingModel): number | undefined {
    return this.dimensionsByModel.get(model);
  }

  getMaxTextChars(): number {
    return this.maxTextChars;
  }

  async embedText(request: EmbeddingRequest): Promise<EmbeddingResponse> {
    const result = await this.embedBatch({
      texts: [request.text],
      model: request.model,
      signal: request.signal,
    });
    const embedding = result.embeddings[0];
    if (!embedding)
      throw new BadGatewayException('Embedding provider returned no vector.');
    return {
      provider: result.provider,
      model: result.model,
      version: result.version,
      dimensions: result.dimensions,
      embedding,
      inputLength: result.inputLengths[0] ?? 0,
      latencyMs: result.latencyMs,
      ...(result.usage ? { usage: result.usage } : {}),
    };
  }

  /** Existing Week 2 callers use this method; it now uses the current /api/embed endpoint. */
  async generateEmbedding(
    request: EmbeddingRequest,
  ): Promise<EmbeddingResponse> {
    return this.embedText(request);
  }

  async embedBatch(
    request: BatchEmbeddingRequest,
  ): Promise<BatchEmbeddingResponse> {
    const { texts, signal } = request;
    this.validateTexts(texts);
    const model = this.validateModelName(request.model ?? this.embeddingModel);
    const models = await this.getModelInfo();
    const installed = models.find((entry) => this.sameModel(entry.name, model));
    if (!installed) {
      throw new NotFoundException(
        `Embedding model is not installed in Ollama: ${model}. Pull it manually, then retry.`,
      );
    }
    if (!installed.supportsEmbeddings) {
      throw new BadRequestException(
        `Installed Ollama model does not declare embedding capability: ${model}.`,
      );
    }

    const started = performance.now();
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/api/embed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, input: texts, truncate: false }),
        signal: this.requestSignal(signal),
      });
    } catch (error) {
      if (signal?.aborted)
        throw new ServiceUnavailableException(
          'Embedding request was cancelled.',
        );
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new ServiceUnavailableException(
          'Embedding provider request timed out.',
        );
      }
      this.logger.warn(
        `embedding provider unavailable model=${model} batchSize=${texts.length}`,
      );
      throw new ServiceUnavailableException(
        'Unable to reach the local embedding provider.',
      );
    }

    if (!response.ok) {
      if (response.status === 404) {
        this.modelCache = undefined;
        throw new NotFoundException(
          `Embedding model is unavailable: ${model}. Check installed model names.`,
        );
      }
      if (response.status >= 500) {
        throw new BadGatewayException(
          `Embedding provider failed with HTTP ${response.status}.`,
        );
      }
      throw new BadRequestException(
        `Embedding provider rejected the request with HTTP ${response.status}.`,
      );
    }

    let data: OllamaEmbedResponse;
    try {
      data = (await response.json()) as OllamaEmbedResponse;
    } catch {
      throw new BadGatewayException(
        'Embedding provider returned malformed JSON.',
      );
    }
    const embeddings = this.validateProviderEmbeddings(
      data.embeddings,
      texts.length,
    );
    const dimensions = embeddings[0]?.length ?? 0;
    if (!embeddings.every((vector) => vector.length === dimensions)) {
      throw new BadGatewayException(
        'Embedding provider returned inconsistent vector dimensions.',
      );
    }

    const resolvedModel = this.normalizeModelName(data.model ?? installed.name);
    const resolvedInstalled =
      models.find((entry) => this.sameModel(entry.name, resolvedModel)) ??
      installed;
    const version = resolvedInstalled.digest || resolvedModel;
    this.dimensionsByModel.set(resolvedModel, dimensions);
    this.dimensionsByModel.set(model, dimensions);
    if (this.modelCache) {
      this.modelCache.models = this.modelCache.models.map((entry) =>
        this.sameModel(entry.name, resolvedModel)
          ? { ...entry, knownDimensions: dimensions }
          : entry,
      );
    }
    const latencyMs = Math.round(performance.now() - started);
    this.logger.log(
      `embedding generated provider=ollama model=${resolvedModel} version=${version.slice(0, 16)} dimensions=${dimensions} inputCount=${texts.length} inputChars=${texts.reduce((sum, text) => sum + text.length, 0)} latencyMs=${latencyMs}`,
    );
    return {
      provider: 'ollama',
      model: resolvedModel,
      version,
      dimensions,
      embeddings,
      batchSize: texts.length,
      inputLengths: texts.map((text) => text.length),
      latencyMs,
      ...(Number.isInteger(data.prompt_eval_count)
        ? { usage: { promptTokens: data.prompt_eval_count as number } }
        : {}),
    };
  }

  async generateBatchEmbeddings(
    request: BatchEmbeddingRequest,
  ): Promise<BatchEmbeddingResponse> {
    return this.embedBatch(request);
  }

  async getModelInfo(forceRefresh = false): Promise<OllamaModelInfo[]> {
    if (
      !forceRefresh &&
      this.modelCache &&
      this.modelCache.expiresAt > Date.now()
    ) {
      return this.modelCache.models;
    }
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/api/tags`, {
        signal: AbortSignal.timeout(Math.min(this.timeoutMs, 10_000)),
      });
    } catch {
      throw new ServiceUnavailableException(
        'Unable to reach the local embedding provider.',
      );
    }
    if (!response.ok)
      throw new BadGatewayException(
        `Ollama model listing failed with HTTP ${response.status}.`,
      );
    let data: OllamaTagsResponse;
    try {
      data = (await response.json()) as OllamaTagsResponse;
    } catch {
      throw new BadGatewayException(
        'Ollama returned malformed model-list JSON.',
      );
    }
    if (!Array.isArray(data.models))
      throw new BadGatewayException('Ollama model list has an invalid shape.');
    const listed = data.models.flatMap((model) => {
      const name = model.name ?? model.model;
      if (!name || typeof model.digest !== 'string') return [];
      const normalizedName = this.normalizeModelName(name);
      return [
        {
          name: normalizedName,
          digest: model.digest,
          size: Number.isFinite(model.size) ? model.size! : 0,
          ...(model.modified_at ? { modifiedAt: model.modified_at } : {}),
          ...(model.details ? { details: model.details } : {}),
          configured: this.sameModel(normalizedName, this.embeddingModel),
        },
      ];
    });
    const models: OllamaModelInfo[] = [];
    // /api/show reports the model's actual capabilities without loading its weights.
    // Keep listing bounded so a large local model collection cannot fan out unbounded requests.
    for (let offset = 0; offset < listed.length; offset += 4) {
      const group = listed.slice(offset, offset + 4);
      const inspected = await Promise.all(
        group.map(async (model) => {
          try {
            const show = await fetch(`${this.baseUrl}/api/show`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ model: model.name }),
              signal: AbortSignal.timeout(Math.min(this.timeoutMs, 10_000)),
            });
            if (!show.ok) return [] as string[];
            const info = (await show.json()) as OllamaShowResponse;
            return Array.isArray(info.capabilities)
              ? info.capabilities.filter(
                  (capability): capability is string =>
                    typeof capability === 'string',
                )
              : [];
          } catch {
            return [] as string[];
          }
        }),
      );
      group.forEach((model, index) => {
        const capabilities = inspected[index] ?? [];
        models.push({
          ...model,
          capabilities,
          supportsEmbeddings: capabilities.includes('embedding'),
          ...(this.dimensionsByModel.get(model.name)
            ? { knownDimensions: this.dimensionsByModel.get(model.name) }
            : {}),
        });
      });
    }
    this.modelCache = { expiresAt: Date.now() + 10_000, models };
    return models;
  }

  async getAvailableModels(): Promise<string[]> {
    return (await this.getModelInfo())
      .filter((model) => model.supportsEmbeddings)
      .map((model) => model.name);
  }

  async checkHealth(): Promise<boolean> {
    try {
      await this.getModelInfo(true);
      return true;
    } catch {
      return false;
    }
  }

  private validateTexts(texts: unknown): asserts texts is string[] {
    if (!Array.isArray(texts) || texts.length === 0) {
      throw new BadRequestException('texts must be a non-empty array.');
    }
    if (texts.length > this.maxBatchSize) {
      throw new BadRequestException(
        `Batch size cannot exceed ${this.maxBatchSize}.`,
      );
    }
    for (const [index, text] of texts.entries()) {
      if (typeof text !== 'string' || !text.trim()) {
        throw new BadRequestException(
          `texts[${index}] must be a non-empty string.`,
        );
      }
      if (text.length > this.maxTextChars) {
        throw new BadRequestException(
          `texts[${index}] exceeds the ${this.maxTextChars}-character limit.`,
        );
      }
    }
  }

  private validateModelName(model: string): string {
    if (
      typeof model !== 'string' ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(model)
    ) {
      throw new BadRequestException('model must be a valid Ollama model name.');
    }
    return model.trim();
  }

  private validateProviderEmbeddings(
    value: unknown,
    expectedCount: number,
  ): number[][] {
    if (!Array.isArray(value) || value.length !== expectedCount) {
      throw new BadGatewayException(
        'Embedding provider returned an unexpected number of vectors.',
      );
    }
    return value.map((vector, index) => {
      if (
        !Array.isArray(vector) ||
        vector.length === 0 ||
        !vector.every(
          (entry) => typeof entry === 'number' && Number.isFinite(entry),
        )
      ) {
        throw new BadGatewayException(
          `Embedding provider returned an invalid vector at index ${index}.`,
        );
      }
      return vector as number[];
    });
  }

  private normalizeModelName(name: string): string {
    return name.trim();
  }

  private sameModel(installedName: string, requestedName: string): boolean {
    const normalize = (name: string) => {
      const trimmed = this.normalizeModelName(name);
      return trimmed.includes(':') ? trimmed : `${trimmed}:latest`;
    };
    return normalize(installedName) === normalize(requestedName);
  }

  private requestSignal(signal?: AbortSignal): AbortSignal {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    return signal ? AbortSignal.any([signal, timeout]) : timeout;
  }

  private readInteger(
    key: string,
    fallback: number,
    min: number,
    max: number,
  ): number {
    const value = Number(this.config.get<string | number>(key) ?? fallback);
    return Number.isInteger(value) && value >= min && value <= max
      ? value
      : fallback;
  }
}
