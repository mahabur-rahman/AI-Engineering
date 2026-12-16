// Week 3 Day 2 - Hybrid retrieval orchestration (retrieval only, no LLM).
// vector (dense) + keyword (lexical/sparse) -> RRF fusion -> dedupe by chunk id -> final Top-K.

import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { performance } from 'node:perf_hooks';
import { VectorDbService } from '../vectors/vector-db.service';
import type { SearchResult } from '../vectors/vector-db.service';
import { KeywordRetrievalService } from './keyword-retrieval.service';
import { reciprocalRankFusion } from './fusion';
import {
  DEFAULT_HYBRID_OPTIONS,
  type HybridOptions,
  type HybridResult,
  type KeywordResult,
  validateRetrievalFilters,
} from './retrieval.types';

export interface HybridSearchDiagnostics {
  results: HybridResult[];
  timingsMs: {
    embeddingGeneration: number;
    vectorRetrieval: number;
    keywordRetrieval: number;
    fusion: number;
    total: number;
  };
  stageStatus: {
    vector: 'success' | 'failed' | 'fallback';
    keyword: 'success' | 'failed' | 'fallback';
    fusion: 'success';
  };
}

@Injectable()
export class HybridRetrievalService {
  private readonly logger = new Logger(HybridRetrievalService.name);

  constructor(
    private readonly vectorDb: VectorDbService,
    private readonly keywordRetrieval: KeywordRetrievalService,
  ) {}

  resolveOptions(overrides: Partial<HybridOptions> = {}): HybridOptions {
    const defined = Object.fromEntries(
      Object.entries(overrides).filter(([, value]) => value !== undefined),
    ) as Partial<HybridOptions>;
    const options = {
      ...DEFAULT_HYBRID_OPTIONS,
      ...defined,
      filters: validateRetrievalFilters(defined.filters),
    };

    for (const key of ['vectorTopK', 'keywordTopK', 'finalTopK'] as const) {
      if (
        !Number.isInteger(options[key]) ||
        options[key] < 1 ||
        options[key] > 100
      ) {
        throw new BadRequestException(
          `${key} must be an integer between 1 and 100`,
        );
      }
    }
    if (
      !Number.isFinite(options.similarityThreshold) ||
      options.similarityThreshold < 0 ||
      options.similarityThreshold > 1
    ) {
      throw new BadRequestException(
        'similarityThreshold must be between 0 and 1',
      );
    }
    if (
      !Number.isFinite(options.keywordMinScore) ||
      options.keywordMinScore < 0
    ) {
      throw new BadRequestException('keywordMinScore must be >= 0');
    }
    if (!Number.isFinite(options.rrfK) || options.rrfK < 1) {
      throw new BadRequestException('rrfK must be >= 1');
    }
    return options;
  }

  async search(
    query: string,
    tenantId: string,
    overrides: Partial<HybridOptions> = {},
  ): Promise<HybridResult[]> {
    return (await this.searchWithDiagnostics(query, tenantId, overrides))
      .results;
  }

  async searchWithDiagnostics(
    query: string,
    tenantId: string,
    overrides: Partial<HybridOptions> = {},
  ): Promise<HybridSearchDiagnostics> {
    return this.searchInternal(query, query, tenantId, overrides);
  }

  async searchWithEmbedding(
    keywordQuery: string,
    tenantId: string,
    queryEmbedding: number[],
    overrides: Partial<HybridOptions> = {},
  ): Promise<HybridResult[]> {
    return (
      await this.searchWithEmbeddingDiagnostics(
        keywordQuery,
        tenantId,
        queryEmbedding,
        overrides,
      )
    ).results;
  }

  async searchWithEmbeddingDiagnostics(
    keywordQuery: string,
    tenantId: string,
    queryEmbedding: number[],
    overrides: Partial<HybridOptions> = {},
  ): Promise<HybridSearchDiagnostics> {
    return this.searchInternal(
      keywordQuery,
      keywordQuery,
      tenantId,
      overrides,
      queryEmbedding,
    );
  }

  private async searchInternal(
    vectorQuery: string,
    keywordQuery: string,
    tenantId: string,
    overrides: Partial<HybridOptions>,
    queryEmbedding?: number[],
  ): Promise<HybridSearchDiagnostics> {
    if (!vectorQuery?.trim() || !keywordQuery?.trim()) {
      throw new BadRequestException('Query cannot be empty');
    }
    if (!tenantId?.trim()) {
      throw new BadRequestException('Tenant ID cannot be empty');
    }
    const options = this.resolveOptions(overrides);

    const totalStartedAt = performance.now();
    let embeddingGenerationMs = 0;
    let vectorRetrievalMs = 0;
    let vectorSearchTimingProvided = false;
    let keywordRetrievalMs = 0;
    const vectorStartedAt = performance.now();
    const vectorPromise = (async () => {
      if (queryEmbedding) {
        return this.vectorDb.semanticSearchByEmbedding(
          queryEmbedding,
          tenantId,
          options.vectorTopK,
          options.similarityThreshold,
          options.filters,
          vectorQuery.length,
        );
      }
      const diagnostics = await this.vectorDb.semanticSearchWithDiagnostics(
        vectorQuery,
        tenantId,
        options.vectorTopK,
        options.similarityThreshold,
        options.filters,
      );
      embeddingGenerationMs = diagnostics.timingsMs.embeddingGeneration;
      vectorRetrievalMs = diagnostics.timingsMs.vectorSearch;
      vectorSearchTimingProvided = true;
      return diagnostics.results;
    })().finally(() => {
      if (vectorSearchTimingProvided) return;
      vectorRetrievalMs = performance.now() - vectorStartedAt;
    });
    const keywordStartedAt = performance.now();
    const keywordPromise = this.keywordRetrieval
      .search(
        keywordQuery,
        tenantId,
        options.keywordTopK,
        options.keywordMinScore,
        options.filters,
      )
      .finally(() => {
        keywordRetrievalMs = performance.now() - keywordStartedAt;
      });
    const [vectorOutcome, keywordOutcome] = await Promise.allSettled([
      vectorPromise,
      keywordPromise,
    ]);

    // Invalid input is the caller's fault, not a retrieval outage: surface it.
    for (const outcome of [vectorOutcome, keywordOutcome]) {
      if (
        outcome.status === 'rejected' &&
        outcome.reason instanceof BadRequestException
      ) {
        throw outcome.reason;
      }
    }

    if (
      vectorOutcome.status === 'rejected' &&
      keywordOutcome.status === 'rejected'
    ) {
      throw new Error(
        `Hybrid retrieval failed: vector=${errorMessage(vectorOutcome.reason)}; keyword=${errorMessage(keywordOutcome.reason)}`,
      );
    }

    let vectorResults: SearchResult[] = [];
    let keywordResults: KeywordResult[] = [];

    if (vectorOutcome.status === 'fulfilled') {
      vectorResults = vectorOutcome.value;
    } else {
      this.logger.warn(
        `vector retrieval failed, using keyword only: ${errorMessage(vectorOutcome.reason)}`,
      );
    }
    if (keywordOutcome.status === 'fulfilled') {
      keywordResults = keywordOutcome.value;
    } else {
      this.logger.warn(
        `keyword retrieval failed, using vector only: ${errorMessage(keywordOutcome.reason)}`,
      );
    }

    const fusionStartedAt = performance.now();
    const fused = reciprocalRankFusion(
      vectorResults,
      keywordResults,
      options.rrfK,
      options.finalTopK,
    );
    const fusionMs = performance.now() - fusionStartedAt;
    const totalMs = performance.now() - totalStartedAt;

    this.logger.log(
      `hybrid tenantId=${tenantId} queryLength=${vectorQuery.length} keywordQueryLength=${keywordQuery.length} vectorTopK=${options.vectorTopK} keywordTopK=${options.keywordTopK} ` +
        `finalTopK=${options.finalTopK} threshold=${options.similarityThreshold} rrfK=${options.rrfK} ` +
        `embeddingLatencyMs=${embeddingGenerationMs} vectorLatencyMs=${vectorRetrievalMs} keywordLatencyMs=${keywordRetrievalMs} fusionLatencyMs=${fusionMs} totalLatencyMs=${totalMs} ` +
        `vectorCount=${vectorResults.length} keywordCount=${keywordResults.length} finalCount=${fused.length} ` +
        `selected=${fused
          .map(
            (r) =>
              `${r.chunkId}(v#${r.vectorRank ?? '-'},k#${r.keywordRank ?? '-'},f=${r.fusedScore.toFixed(4)})`,
          )
          .join(',')}`,
    );

    return {
      results: fused,
      timingsMs: {
        embeddingGeneration: embeddingGenerationMs,
        vectorRetrieval: vectorRetrievalMs,
        keywordRetrieval: keywordRetrievalMs,
        fusion: fusionMs,
        total: totalMs,
      },
      stageStatus: {
        vector:
          vectorOutcome.status === 'rejected'
            ? 'failed'
            : keywordOutcome.status === 'rejected'
              ? 'fallback'
              : 'success',
        keyword:
          keywordOutcome.status === 'rejected'
            ? 'failed'
            : vectorOutcome.status === 'rejected'
              ? 'fallback'
              : 'success',
        fusion: 'success',
      },
    };
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
