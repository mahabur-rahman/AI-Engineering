import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { z } from 'zod';
import {
  EmbeddingService,
  type BatchEmbeddingResponse,
  type EmbeddingProfile,
} from './embedding.service';
import { VectorDbService } from './vector-db.service';
import {
  cosineSimilarity,
  dotProduct,
  euclideanDistance,
  validateVector,
} from './vector-metrics';

const modelField = z.string().min(1).max(128).optional();
const generateSchema = z
  .object({ text: z.string().trim().min(1), model: modelField })
  .strict();
const batchSchema = z
  .object({
    texts: z.array(z.string().trim().min(1)).min(1),
    model: modelField,
  })
  .strict();
const documentSchema = z
  .object({
    tenantId: z.string().trim().min(1).max(128),
    model: modelField,
  })
  .strict();
const searchSchema = z
  .object({
    query: z.string().trim().min(1),
    tenantId: z.string().trim().min(1).max(128),
    limit: z.number().int().min(1).max(100).optional(),
    minSimilarity: z.number().min(-1).max(1).optional(),
    model: modelField,
  })
  .strict();
const similaritySchema = z
  .object({
    vectorA: z.array(z.number().finite()).min(1).max(16_000),
    vectorB: z.array(z.number().finite()).min(1).max(16_000),
  })
  .strict();
const compareSchema = z
  .object({
    texts: z.array(z.string().trim().min(1)).min(2).max(8),
    modelA: z.string().min(1).max(128),
    modelB: z.string().min(1).max(128),
  })
  .strict();

function parseBody<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new BadRequestException(
      issue
        ? `${issue.path.join('.') || 'request'}: ${issue.message}`
        : 'Invalid request body.',
    );
  }
  return result.data;
}

@Controller('ai/embeddings')
export class EmbeddingController {
  constructor(
    private readonly embeddings: EmbeddingService,
    private readonly vectors: VectorDbService,
  ) {}

  @Get('models')
  async models() {
    const installedModels = await this.embeddings.getModelInfo();
    const configuredModel = this.embeddings.getModelName();
    const configured = installedModels.find(
      (model) =>
        model.supportsEmbeddings && this.sameModel(model.name, configuredModel),
    );
    return {
      provider: this.embeddings.getProviderName(),
      configuredModel,
      configuredModelAvailable: Boolean(configured),
      configuredDimensions:
        this.embeddings.getDimensions(configuredModel) ?? null,
      installedModels,
      dimensionsAreMeasured:
        'A model dimension is reported after a real embedding response.',
    };
  }

  @Post('generate')
  async generate(@Body() body: unknown) {
    return this.embeddings.embedText(parseBody(generateSchema, body));
  }

  @Post('generate-batch')
  async generateBatch(@Body() body: unknown) {
    return this.embeddings.embedBatch(parseBody(batchSchema, body));
  }

  @Post('similarity')
  similarity(@Body() body: unknown) {
    const request = parseBody(similaritySchema, body);
    const vectorA = validateVector(request.vectorA, 'vectorA');
    const vectorB = validateVector(request.vectorB, 'vectorB', vectorA.length);
    const cosine = cosineSimilarity(vectorA, vectorB);
    return {
      dimensions: vectorA.length,
      dotProduct: dotProduct(vectorA, vectorB),
      cosineSimilarity: cosine,
      cosineStatus: cosine === null ? 'undefined_for_zero_vector' : 'defined',
      euclideanDistance: euclideanDistance(vectorA, vectorB),
    };
  }

  @Post('documents/:documentId')
  async embedExistingDocument(
    @Param('documentId') documentId: string,
    @Body() body: unknown,
  ) {
    const request = parseBody(documentSchema, body);
    const chunks = await this.vectors.getDocumentChunksForEmbedding(
      documentId,
      request.tenantId,
    );
    if (!chunks.length)
      throw new NotFoundException(
        'Document or chunks not found for this tenant.',
      );

    const results: BatchEmbeddingResponse[] = [];
    for (
      let offset = 0;
      offset < chunks.length;
      offset += this.embeddings.maxBatchSize
    ) {
      const group = chunks.slice(offset, offset + this.embeddings.maxBatchSize);
      results.push(
        await this.embeddings.embedBatch({
          texts: group.map((chunk) => chunk.content),
          model: request.model,
        }),
      );
    }
    const first = results[0];
    if (!first)
      throw new NotFoundException('Document has no embeddable chunks.');
    for (const result of results) this.assertSameProfile(first, result);
    const entries = chunks.map((chunk, index) => {
      const batchIndex = Math.floor(index / this.embeddings.maxBatchSize);
      const localIndex = index % this.embeddings.maxBatchSize;
      const vector = results[batchIndex]?.embeddings[localIndex];
      if (!vector)
        throw new BadRequestException(
          'Embedding provider returned an incomplete document batch.',
        );
      return {
        chunkId: chunk.id,
        embedding: vector,
        metadata: { source: 'document-reembed' },
      };
    });
    const profile: EmbeddingProfile = {
      provider: first.provider,
      model: first.model,
      version: first.version,
      dimensions: first.dimensions,
    };
    const storedCount = await this.vectors.storeVersionedEmbeddings(
      request.tenantId,
      profile,
      entries,
    );
    return { documentId, chunkCount: chunks.length, storedCount, profile };
  }

  @Post('search')
  async search(@Body() body: unknown) {
    const request = parseBody(searchSchema, body);
    if (request.query.length > this.embeddings.getMaxTextChars()) {
      throw new BadRequestException(
        `query exceeds the ${this.embeddings.getMaxTextChars()}-character limit.`,
      );
    }
    const generated = await this.embeddings.embedText({
      text: request.query,
      model: request.model,
    });
    const profile: EmbeddingProfile = {
      provider: generated.provider,
      model: generated.model,
      version: generated.version,
      dimensions: generated.dimensions,
    };
    const results = await this.vectors.searchVersionedEmbeddings(
      generated.embedding,
      request.tenantId,
      profile,
      request.limit ?? 5,
      request.minSimilarity,
    );
    const storedProfiles = results.length
      ? []
      : await this.vectors.getTenantEmbeddingProfiles(request.tenantId);
    const matchingProfile = storedProfiles.some(
      (stored) =>
        stored.provider === profile.provider &&
        stored.model === profile.model &&
        stored.version === profile.version &&
        stored.dimensions === profile.dimensions,
    );
    return {
      query: request.query,
      limit: request.limit ?? 5,
      profile,
      results,
      totalResults: results.length,
      noRelevantContext: results.length === 0,
      compatibility: results.length
        ? 'matching_profile'
        : storedProfiles.length > 0 && !matchingProfile
          ? 'model_or_version_mismatch'
          : matchingProfile
            ? 'compatible_profile_no_results'
            : 'no_matching_embeddings',
      ...(results.length === 0 && storedProfiles.length
        ? { availableTenantProfiles: storedProfiles }
        : {}),
    };
  }

  @Post('compare')
  async compareModels(@Body() body: unknown) {
    const request = parseBody(compareSchema, body);
    if (this.sameModel(request.modelA, request.modelB)) {
      throw new BadRequestException(
        'Choose two different installed models to compare.',
      );
    }
    const first = await this.embeddings.embedBatch({
      texts: request.texts,
      model: request.modelA,
    });
    const second = await this.embeddings.embedBatch({
      texts: request.texts,
      model: request.modelB,
    });
    return {
      texts: request.texts.map((text, index) => ({
        index,
        inputLength: text.length,
      })),
      comparison: [first, second].map((result) => ({
        provider: result.provider,
        model: result.model,
        version: result.version,
        dimensions: result.dimensions,
        latencyMs: result.latencyMs,
        outputValid:
          result.embeddings.length === request.texts.length &&
          result.embeddings.every(
            (vector) =>
              vector.length === result.dimensions &&
              vector.every(Number.isFinite),
          ),
        withinModelCosineScores: this.pairwiseCosines(result.embeddings),
      })),
      interpretation:
        'Compare latency, dimensions, output validity, and within-model pairwise scores. Raw scores from different models are not directly comparable and do not prove accuracy.',
    };
  }

  private pairwiseCosines(vectors: number[][]) {
    const pairs: Array<{
      leftIndex: number;
      rightIndex: number;
      cosineSimilarity: number | null;
    }> = [];
    for (let leftIndex = 0; leftIndex < vectors.length; leftIndex++) {
      for (
        let rightIndex = leftIndex + 1;
        rightIndex < vectors.length;
        rightIndex++
      ) {
        pairs.push({
          leftIndex,
          rightIndex,
          cosineSimilarity: cosineSimilarity(
            vectors[leftIndex],
            vectors[rightIndex],
          ),
        });
      }
    }
    return pairs;
  }

  private assertSameProfile(
    expected: {
      provider: string;
      model: string;
      version: string;
      dimensions: number;
    },
    actual: {
      provider: string;
      model: string;
      version: string;
      dimensions: number;
    },
  ) {
    if (
      expected.provider !== actual.provider ||
      expected.model !== actual.model ||
      expected.version !== actual.version ||
      expected.dimensions !== actual.dimensions
    ) {
      throw new BadRequestException(
        'Embedding model profile changed during document processing; no embeddings were stored.',
      );
    }
  }

  private sameModel(left: string, right: string): boolean {
    const normalize = (name: string) =>
      name.includes(':') ? name : `${name}:latest`;
    return normalize(left) === normalize(right);
  }
}
