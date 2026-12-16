import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { HybridRetrievalService } from '../../retrieval/hybrid-retrieval.service';
import type {
  HybridResult,
  HybridOptions,
} from '../../retrieval/retrieval.types';
import { validateRetrievalFilters } from '../../retrieval/retrieval.types';
import { VectorDbService } from '../../vectors/vector-db.service';
import { Reranker } from '../reranking/reranker.types';
import { applyReranking } from '../reranking/reranker';
import { HyDEService } from './hyde.service';
import { QueryRewriteService } from './query-rewrite.service';
import { mapSettledWithConcurrency } from './bounded-map';
import {
  mergeMultiQueryResults,
  MultiQueryService,
} from './multi-query.service';
import {
  ParentContextService,
  type ParentExpandedContext,
  type RankedChild,
} from './parent-context.service';

export type RetrievalStrategy = 'vector' | 'hybrid';
export type RetrievalStageStatus =
  'success' | 'failed' | 'skipped' | 'fallback' | 'partial';

export interface RetrievalOrchestrationRequest {
  question: string;
  tenantId: string;
  topK: number;
  candidateTopK: number;
  queryCount: number;
  similarityThreshold: number;
  maxContextChars: number;
  vectorTopK?: number;
  keywordTopK?: number;
  keywordMinScore?: number;
  rrfK?: number;
  sourceDocumentId?: string;
  filters?: import('../../retrieval/retrieval.types').RetrievalFilters;
  documentType?: 'txt' | 'markdown' | 'html' | 'pdf' | 'docx';
  source?: string;
  createdAfter?: string;
  createdBefore?: string;
  retrievalStrategy?: RetrievalStrategy;
  useMultiQuery?: boolean;
  useQueryRewrite?: boolean;
  useContextCompression?: boolean;
  useHyde?: boolean;
  useReranker?: boolean;
  expandParentContext?: boolean;
  maxExpandedParents?: number;
  requestId?: string;
}

export interface RetrievalStageTimingsMs {
  queryProcessing: number;
  queryGeneration: number;
  queryRewriting: number;
  queryEmbeddingGeneration: number;
  hydeGeneration: number;
  embeddingGeneration: number;
  hydeGenerationEmbedding: number;
  vectorRetrieval: number;
  keywordRetrieval: number;
  retrieval: number;
  candidateMerging: number;
  reranking: number;
  parentExpansion: number;
}

export interface RetrievalRunMetadata {
  requestId: string;
  strategy: string;
  retrievalStrategy: RetrievalStrategy;
  strategiesUsed: string[];
  multiQueryEnabled: boolean;
  queryGenerationFallback: boolean;
  queryRewriteEnabled: boolean;
  queryRewriteApplied: boolean;
  queryRewriteFallback: boolean;
  contextCompressionEnabled: boolean;
  successfulQueryCount: number;
  hydeEnabled: boolean;
  hydeFallback?: boolean;
  hydeFallbackReason?: string;
  rerankerEnabled: boolean;
  rerankerFallback: boolean;
  parentContextEnabled: boolean;
  expandedParentCount: number;
  parentExpansionFallbackCount: number;
  stageStatus: {
    queryProcessing: RetrievalStageStatus;
    queryRewriting: RetrievalStageStatus;
    multiQueryGeneration: RetrievalStageStatus;
    queryEmbeddingGeneration: RetrievalStageStatus;
    hydeGeneration: RetrievalStageStatus;
    embeddingGeneration: RetrievalStageStatus;
    hydeGenerationEmbedding: RetrievalStageStatus;
    vectorRetrieval: RetrievalStageStatus;
    keywordRetrieval: RetrievalStageStatus;
    candidateMerging: RetrievalStageStatus;
    reranking: RetrievalStageStatus;
    parentExpansion: RetrievalStageStatus;
  };
}

export interface RetrievalExecution {
  candidates: HybridResult[];
  results: Array<RankedChild | ParentExpandedContext>;
  metadata: RetrievalRunMetadata;
  timingsMs: RetrievalStageTimingsMs;
}

type Timed<T> =
  | { success: true; value: T; elapsedMs: number }
  | { success: false; error: unknown; elapsedMs: number };

@Injectable()
export class RetrievalOrchestrator {
  private readonly logger = new Logger(RetrievalOrchestrator.name);

  constructor(
    private readonly vectorDb: VectorDbService,
    private readonly hybrid: HybridRetrievalService,
    private readonly multiQuery: MultiQueryService,
    private readonly hyde: HyDEService,
    private readonly reranker: Reranker,
    private readonly parentContext: ParentContextService,
    private readonly config: ConfigService,
    private readonly queryRewrite: QueryRewriteService,
  ) {}

  async execute(
    request: RetrievalOrchestrationRequest,
  ): Promise<RetrievalExecution> {
    const totalStartedAt = performance.now();
    const requestId = request.requestId ?? randomUUID();
    const query = request.question.trim();
    const tenantId = request.tenantId.trim();
    if (!query) throw new BadRequestException('question is required');
    if (!tenantId) throw new BadRequestException('tenantId is required');

    const settings = this.resolveSettings(request);
    const retrievalFilters = validateRetrievalFilters({
      ...(request.filters ?? {}),
      ...(request.sourceDocumentId
        ? { sourceDocumentId: request.sourceDocumentId }
        : {}),
      ...(request.documentType ? { documentType: request.documentType } : {}),
      ...(request.source ? { source: request.source } : {}),
      ...(request.createdAfter ? { createdAfter: request.createdAfter } : {}),
      ...(request.createdBefore
        ? { createdBefore: request.createdBefore }
        : {}),
    });
    // Validate the concurrency limit before spending tokens on optional LLM stages.
    const concurrency = this.resolveRetrievalConcurrency();
    const queryProcessingMs = performance.now() - totalStartedAt;
    const queryGenerationPromise = this.measure(() =>
      settings.useMultiQuery
        ? this.multiQuery.generateQueries(query, request.queryCount)
        : Promise.resolve({ queries: [query], usedFallback: false }),
    );
    const hydePromise = settings.useHyde
      ? this.measure(() => this.hyde.createRetrievalEmbedding(query))
      : Promise.resolve({
          success: true as const,
          value: undefined,
          elapsedMs: 0,
        });
    const queryRewritePromise = settings.useQueryRewrite
      ? this.measure(() => this.queryRewrite.rewrite(query))
      : Promise.resolve({
          success: true as const,
          value: { query, rewritten: false, usedFallback: false },
          elapsedMs: 0,
        });
    const [queryExpansionTimed, hydeTimed, queryRewriteTimed] =
      await Promise.all([
        queryGenerationPromise,
        hydePromise,
        queryRewritePromise,
      ]);
    if (!queryExpansionTimed.success) {
      this.logger.warn(
        `query generation failed requestId=${requestId}; using original query errorType=${errorType(queryExpansionTimed.error)}`,
      );
    }
    if (!hydeTimed.success && settings.useHyde) {
      this.logger.warn(
        `HyDE preparation failed requestId=${requestId}; continuing with regular retrieval errorType=${errorType(hydeTimed.error)}`,
      );
    }
    const queryExpansion = queryExpansionTimed.success
      ? queryExpansionTimed.value
      : { queries: [query], usedFallback: true };
    const hydeResult =
      settings.useHyde && hydeTimed.success ? hydeTimed.value : undefined;
    const rewriteResult = queryRewriteTimed.success
      ? queryRewriteTimed.value
      : { query, rewritten: false, usedFallback: true };
    const queryList = uniqueQueries([
      query,
      ...(rewriteResult.rewritten ? [rewriteResult.query] : []),
      ...queryExpansion.queries,
    ]).slice(
      0,
      Math.min(6, request.queryCount + (rewriteResult.rewritten ? 1 : 0)),
    );

    const searchOptions: Partial<HybridOptions> = {
      finalTopK: request.candidateTopK,
      vectorTopK: request.vectorTopK,
      keywordTopK: request.keywordTopK,
      keywordMinScore: request.keywordMinScore,
      rrfK: request.rrfK,
      similarityThreshold: request.similarityThreshold,
      filters: retrievalFilters,
    };
    const retrievalStartedAt = performance.now();
    const queryOutcomes = await mapSettledWithConcurrency(
      queryList,
      concurrency,
      (text) =>
        this.search(
          text,
          tenantId,
          settings.retrievalStrategy,
          request,
          searchOptions,
        ),
    );

    const resultSets: HybridResult[][] = [];
    let vectorRetrievalMs = 0;
    let keywordRetrievalMs = 0;
    let queryEmbeddingGenerationMs = 0;
    const vectorStageStatuses: RetrievalStageStatus[] = [];
    const keywordStageStatuses: RetrievalStageStatus[] = [];
    const queryEmbeddingStageStatuses: RetrievalStageStatus[] = [];
    queryOutcomes.forEach((outcome) => {
      if (outcome.status === 'fulfilled') {
        resultSets.push(outcome.value.results);
        vectorRetrievalMs += outcome.value.timingsMs.vectorRetrieval;
        keywordRetrievalMs += outcome.value.timingsMs.keywordRetrieval;
        queryEmbeddingGenerationMs +=
          outcome.value.timingsMs.embeddingGeneration;
        vectorStageStatuses.push(outcome.value.stageStatus.vector);
        keywordStageStatuses.push(outcome.value.stageStatus.keyword);
        queryEmbeddingStageStatuses.push(
          outcome.value.stageStatus.vector === 'failed' ? 'failed' : 'success',
        );
      } else {
        vectorStageStatuses.push('failed');
        queryEmbeddingStageStatuses.push('failed');
        keywordStageStatuses.push(
          settings.retrievalStrategy === 'vector' ? 'skipped' : 'failed',
        );
        this.logger.warn(
          `retrieval query failed requestId=${requestId} tenantId=${tenantId} errorType=${errorType(outcome.reason)}`,
        );
      }
    });

    if (hydeResult) {
      try {
        const hydeSearch = await this.searchWithEmbedding(
          query,
          tenantId,
          hydeResult.embedding,
          settings.retrievalStrategy,
          request,
          searchOptions,
        );
        resultSets.push(hydeSearch.results);
        vectorRetrievalMs += hydeSearch.timingsMs.vectorRetrieval;
        keywordRetrievalMs += hydeSearch.timingsMs.keywordRetrieval;
        queryEmbeddingGenerationMs += hydeSearch.timingsMs.embeddingGeneration;
        vectorStageStatuses.push(hydeSearch.stageStatus.vector);
        keywordStageStatuses.push(hydeSearch.stageStatus.keyword);
        queryEmbeddingStageStatuses.push(
          hydeSearch.stageStatus.vector === 'failed' ? 'failed' : 'success',
        );
      } catch (error) {
        vectorStageStatuses.push('failed');
        queryEmbeddingStageStatuses.push('failed');
        keywordStageStatuses.push(
          settings.retrievalStrategy === 'vector' ? 'skipped' : 'failed',
        );
        this.logger.warn(
          `HyDE retrieval failed requestId=${requestId} tenantId=${tenantId} errorType=${errorType(error)}`,
        );
      }
    }

    const invalidInput = queryOutcomes.find(
      (outcome) =>
        outcome.status === 'rejected' &&
        outcome.reason instanceof BadRequestException,
    );
    if (invalidInput?.status === 'rejected') throw invalidInput.reason;
    if (resultSets.length === 0) {
      throw new ServiceUnavailableException(
        'Retrieval failed. Please try again.',
      );
    }

    const retrievalMs = performance.now() - retrievalStartedAt;
    const mergeStartedAt = performance.now();
    const candidates = mergeMultiQueryResults(
      resultSets,
      request.candidateTopK,
      request.rrfK ?? 60,
    );
    const candidateMergingMs = performance.now() - mergeStartedAt;

    let rerankerFallback = false;
    let reranked: RankedChild[];
    let rerankingMs = 0;
    if (settings.useReranker && candidates.length > 0) {
      const rerankStartedAt = performance.now();
      let scores: Map<string, number> | null;
      try {
        scores = await this.reranker.rerank(
          query,
          candidates.map((candidate) => ({
            chunkId: candidate.chunkId,
            content: candidate.content,
          })),
        );
      } catch (error) {
        scores = null;
        this.logger.warn(
          `reranker failed requestId=${requestId} tenantId=${tenantId} errorType=${errorType(error)}`,
        );
      }
      rerankingMs = performance.now() - rerankStartedAt;
      const ranked = applyReranking(candidates, scores, request.topK);
      rerankerFallback = ranked.usedFallback;
      reranked = ranked.items.map((entry) => ({
        ...entry.item,
        rerankerScore: entry.rerankerScore,
        rerankerRank: entry.rerankerRank,
      }));
    } else {
      reranked = candidates.slice(0, request.topK).map((candidate, index) => ({
        ...candidate,
        rerankerScore: null,
        rerankerRank: index + 1,
      }));
    }

    let results: Array<RankedChild | ParentExpandedContext> = reranked;
    let expandedParentCount = 0;
    let parentExpansionFallbackCount = 0;
    let parentExpansionMs = 0;
    if (settings.expandParentContext && reranked.length > 0) {
      const expansionStartedAt = performance.now();
      try {
        const expansion = await this.parentContext.expand(
          reranked,
          tenantId,
          Math.min(settings.maxExpandedParents, request.topK),
          request.maxContextChars,
        );
        results = expansion.results;
        expandedParentCount = expansion.expandedParentCount;
        parentExpansionFallbackCount = expansion.fallbackParentCount;
      } catch (error) {
        parentExpansionFallbackCount = new Set(
          reranked.map((result) => result.documentId),
        ).size;
        this.logger.warn(
          `parent expansion failed requestId=${requestId} tenantId=${tenantId} errorType=${errorType(error)}`,
        );
      }
      parentExpansionMs = performance.now() - expansionStartedAt;
    }

    const strategiesUsed: string[] = [settings.retrievalStrategy];
    if (settings.useMultiQuery) strategiesUsed.push('multi-query');
    if (settings.useQueryRewrite && rewriteResult.rewritten)
      strategiesUsed.push('query-rewrite');
    if (settings.useHyde) strategiesUsed.push('hyde');
    if (settings.useReranker) strategiesUsed.push('reranker');
    if (settings.expandParentContext) strategiesUsed.push('parent-child');
    const strategy = this.strategyLabel({
      ...settings,
      queryRewriteApplied: rewriteResult.rewritten,
    });
    const metadata: RetrievalRunMetadata = {
      requestId,
      strategy,
      retrievalStrategy: settings.retrievalStrategy,
      strategiesUsed,
      multiQueryEnabled: settings.useMultiQuery,
      queryGenerationFallback: queryExpansion.usedFallback,
      queryRewriteEnabled: settings.useQueryRewrite,
      queryRewriteApplied: rewriteResult.rewritten,
      queryRewriteFallback:
        settings.useQueryRewrite &&
        (!queryRewriteTimed.success || rewriteResult.usedFallback),
      successfulQueryCount: resultSets.length,
      hydeEnabled: settings.useHyde,
      contextCompressionEnabled: settings.useContextCompression,
      ...(settings.useHyde
        ? {
            hydeFallback: hydeResult?.usedFallback ?? true,
            hydeFallbackReason:
              hydeResult?.fallbackReason ??
              (!hydeTimed.success ? 'hyde_preparation_failure' : undefined),
          }
        : {}),
      rerankerEnabled: settings.useReranker,
      rerankerFallback,
      parentContextEnabled: settings.expandParentContext,
      expandedParentCount,
      parentExpansionFallbackCount,
      stageStatus: {
        queryProcessing: 'success',
        queryRewriting: !settings.useQueryRewrite
          ? 'skipped'
          : !queryRewriteTimed.success || rewriteResult.usedFallback
            ? 'fallback'
            : 'success',
        multiQueryGeneration: !settings.useMultiQuery
          ? 'skipped'
          : !queryExpansionTimed.success || queryExpansion.usedFallback
            ? 'fallback'
            : 'success',
        queryEmbeddingGeneration: combineStageStatuses(
          queryEmbeddingStageStatuses,
        ),
        hydeGeneration: !settings.useHyde
          ? 'skipped'
          : !hydeTimed.success ||
              hydeResult?.fallbackReason === 'generation_failure'
            ? 'fallback'
            : 'success',
        embeddingGeneration: !settings.useHyde
          ? 'skipped'
          : !hydeTimed.success
            ? 'failed'
            : hydeResult?.fallbackReason === 'embedding_failure'
              ? 'fallback'
              : 'success',
        hydeGenerationEmbedding: !settings.useHyde
          ? 'skipped'
          : !hydeTimed.success || hydeResult?.usedFallback
            ? 'fallback'
            : 'success',
        vectorRetrieval: combineStageStatuses(vectorStageStatuses),
        keywordRetrieval:
          settings.retrievalStrategy === 'vector'
            ? 'skipped'
            : combineStageStatuses(keywordStageStatuses),
        candidateMerging: 'success',
        reranking:
          !settings.useReranker || candidates.length === 0
            ? 'skipped'
            : rerankerFallback
              ? 'fallback'
              : 'success',
        parentExpansion:
          !settings.expandParentContext || reranked.length === 0
            ? 'skipped'
            : parentExpansionFallbackCount > 0
              ? 'fallback'
              : 'success',
      },
    };
    const timingsMs: RetrievalStageTimingsMs = {
      queryProcessing: queryProcessingMs,
      queryGeneration: queryExpansionTimed.elapsedMs,
      queryRewriting: queryRewriteTimed.elapsedMs,
      queryEmbeddingGeneration: queryEmbeddingGenerationMs,
      hydeGeneration: hydeTimed.success
        ? (hydeTimed.value?.timingsMs?.generation ?? 0)
        : (readHydeFailureTimings(hydeTimed.error)?.generation ??
          hydeTimed.elapsedMs),
      embeddingGeneration: hydeTimed.success
        ? (hydeTimed.value?.timingsMs?.embedding ?? 0)
        : (readHydeFailureTimings(hydeTimed.error)?.embedding ?? 0),
      hydeGenerationEmbedding: hydeTimed.elapsedMs,
      vectorRetrieval: vectorRetrievalMs,
      keywordRetrieval: keywordRetrievalMs,
      retrieval: retrievalMs,
      candidateMerging: candidateMergingMs,
      reranking: rerankingMs,
      parentExpansion: parentExpansionMs,
    };

    this.logger.log(
      `orchestration complete requestId=${requestId} tenantId=${tenantId} strategy=${strategy} ` +
        `queries=${queryList.length} candidates=${candidates.length} results=${results.length} ` +
        `queryProcessingMs=${timingsMs.queryProcessing} queryGenerationMs=${timingsMs.queryGeneration} ` +
        `queryEmbeddingMs=${timingsMs.queryEmbeddingGeneration} ` +
        `hydeGenerationMs=${timingsMs.hydeGeneration} embeddingMs=${timingsMs.embeddingGeneration} ` +
        `vectorMs=${timingsMs.vectorRetrieval} ` +
        `keywordMs=${timingsMs.keywordRetrieval} retrievalMs=${timingsMs.retrieval} ` +
        `mergeMs=${timingsMs.candidateMerging} rerankMs=${timingsMs.reranking} ` +
        `parentExpansionMs=${timingsMs.parentExpansion} ` +
        `stageStatus=${Object.entries(metadata.stageStatus)
          .map(([stage, status]) => `${stage}:${status}`)
          .join(',')}`,
    );
    return { candidates, results, metadata, timingsMs };
  }

  private async search(
    query: string,
    tenantId: string,
    strategy: RetrievalStrategy,
    request: RetrievalOrchestrationRequest,
    options: Partial<HybridOptions>,
  ): Promise<{
    results: HybridResult[];
    timingsMs: {
      embeddingGeneration: number;
      vectorRetrieval: number;
      keywordRetrieval: number;
    };
    stageStatus: {
      vector: RetrievalStageStatus;
      keyword: RetrievalStageStatus;
    };
  }> {
    if (strategy === 'hybrid') {
      const result = await this.hybrid.searchWithDiagnostics(
        query,
        tenantId,
        options,
      );
      return {
        results: result.results,
        timingsMs: {
          embeddingGeneration: result.timingsMs.embeddingGeneration,
          vectorRetrieval: result.timingsMs.vectorRetrieval,
          keywordRetrieval: result.timingsMs.keywordRetrieval,
        },
        stageStatus: {
          vector: result.stageStatus.vector,
          keyword: result.stageStatus.keyword,
        },
      };
    }
    const result = await this.vectorDb.semanticSearchWithDiagnostics(
      query,
      tenantId,
      request.vectorTopK ?? request.candidateTopK,
      request.similarityThreshold,
      options.filters,
    );
    return {
      results: result.results.map((result, index) => ({
        chunkId: result.id,
        documentId: result.sourceDocumentId,
        tenantId: result.tenantId,
        content: result.content,
        pageNumber: result.pageNumber,
        chunkIndex: result.chunkIndex,
        vectorScore: result.similarity,
        vectorRank: index + 1,
        fusedScore: result.similarity,
      })),
      timingsMs: {
        embeddingGeneration: result.timingsMs.embeddingGeneration,
        vectorRetrieval: result.timingsMs.vectorSearch,
        keywordRetrieval: 0,
      },
      stageStatus: { vector: 'success', keyword: 'skipped' },
    };
  }

  private async searchWithEmbedding(
    keywordQuery: string,
    tenantId: string,
    embedding: number[],
    strategy: RetrievalStrategy,
    request: RetrievalOrchestrationRequest,
    options: Partial<HybridOptions>,
  ): Promise<{
    results: HybridResult[];
    timingsMs: {
      embeddingGeneration: number;
      vectorRetrieval: number;
      keywordRetrieval: number;
    };
    stageStatus: {
      vector: RetrievalStageStatus;
      keyword: RetrievalStageStatus;
    };
  }> {
    if (strategy === 'hybrid') {
      const result = await this.hybrid.searchWithEmbeddingDiagnostics(
        keywordQuery,
        tenantId,
        embedding,
        options,
      );
      return {
        results: result.results,
        timingsMs: {
          embeddingGeneration: result.timingsMs.embeddingGeneration,
          vectorRetrieval: result.timingsMs.vectorRetrieval,
          keywordRetrieval: result.timingsMs.keywordRetrieval,
        },
        stageStatus: {
          vector: result.stageStatus.vector,
          keyword: result.stageStatus.keyword,
        },
      };
    }
    const startedAt = performance.now();
    const results = await this.vectorDb.semanticSearchByEmbedding(
      embedding,
      tenantId,
      request.vectorTopK ?? request.candidateTopK,
      request.similarityThreshold,
      options.filters,
      keywordQuery.length,
    );
    const elapsedMs = performance.now() - startedAt;
    return {
      results: results.map((result, index) => ({
        chunkId: result.id,
        documentId: result.sourceDocumentId,
        tenantId: result.tenantId,
        content: result.content,
        pageNumber: result.pageNumber,
        chunkIndex: result.chunkIndex,
        vectorScore: result.similarity,
        vectorRank: index + 1,
        fusedScore: result.similarity,
      })),
      timingsMs: {
        embeddingGeneration: 0,
        vectorRetrieval: elapsedMs,
        keywordRetrieval: 0,
      },
      stageStatus: { vector: 'success', keyword: 'skipped' },
    };
  }

  private resolveSettings(request: RetrievalOrchestrationRequest) {
    const configuredStrategy =
      request.retrievalStrategy ??
      this.config.get<string>('RETRIEVAL_STRATEGY') ??
      'hybrid';
    if (configuredStrategy !== 'vector' && configuredStrategy !== 'hybrid') {
      if (request.retrievalStrategy !== undefined) {
        throw new BadRequestException(
          'retrievalStrategy must be vector or hybrid',
        );
      }
      throw new InternalServerErrorException(
        'RETRIEVAL_STRATEGY must be vector or hybrid',
      );
    }
    const retrievalStrategy: RetrievalStrategy = configuredStrategy;
    const expandParentContext = this.resolveBoolean(
      request.expandParentContext,
      'PARENT_CONTEXT_ENABLED',
      false,
    );
    return {
      retrievalStrategy,
      useMultiQuery: this.resolveBoolean(
        request.useMultiQuery,
        'MULTI_QUERY_ENABLED',
        true,
      ),
      useQueryRewrite: this.resolveBoolean(
        request.useQueryRewrite,
        'QUERY_REWRITE_ENABLED',
        false,
      ),
      useContextCompression: this.resolveBoolean(
        request.useContextCompression,
        'CONTEXT_COMPRESSION_ENABLED',
        false,
      ),
      useHyde: this.resolveBoolean(request.useHyde, 'HYDE_ENABLED', false),
      useReranker: this.resolveBoolean(
        request.useReranker,
        'RERANKER_ENABLED',
        true,
      ),
      expandParentContext,
      maxExpandedParents:
        expandParentContext || request.maxExpandedParents !== undefined
          ? this.resolveMaxExpandedParents(request.maxExpandedParents)
          : 3,
    };
  }

  private resolveRetrievalConcurrency(): number {
    const configured = this.config.get<string>('RAG_RETRIEVAL_CONCURRENCY');
    const value = configured === undefined ? 2 : Number(configured);
    if (!Number.isInteger(value) || value < 1 || value > 4) {
      throw new InternalServerErrorException(
        'RAG_RETRIEVAL_CONCURRENCY must be an integer between 1 and 4',
      );
    }
    return value;
  }

  private resolveMaxExpandedParents(requestValue?: number): number {
    const configured = this.config.get<string>('PARENT_CONTEXT_MAX_PARENTS');
    const value =
      requestValue ?? (configured === undefined ? 3 : Number(configured));
    if (!Number.isInteger(value) || value < 1 || value > 20) {
      if (requestValue !== undefined) {
        throw new BadRequestException(
          'maxExpandedParents must be an integer between 1 and 20',
        );
      }
      throw new InternalServerErrorException(
        'PARENT_CONTEXT_MAX_PARENTS must be an integer between 1 and 20',
      );
    }
    return value;
  }

  private resolveBoolean(
    requestValue: boolean | undefined,
    envKey: string,
    defaultValue: boolean,
  ): boolean {
    if (requestValue !== undefined) {
      if (typeof requestValue !== 'boolean') {
        throw new BadRequestException(`${envKey} override must be boolean`);
      }
      return requestValue;
    }
    const value = this.config.get<string>(envKey);
    if (value === undefined) return defaultValue;
    if (value === 'true') return true;
    if (value === 'false') return false;
    throw new InternalServerErrorException(`${envKey} must be true or false`);
  }

  private strategyLabel(settings: {
    retrievalStrategy: RetrievalStrategy;
    useMultiQuery: boolean;
    useHyde: boolean;
    queryRewriteApplied: boolean;
  }): string {
    const retrieval =
      settings.useMultiQuery && settings.retrievalStrategy === 'hybrid'
        ? 'multi-query-hybrid'
        : settings.useMultiQuery
          ? `multi-query-${settings.retrievalStrategy}`
          : settings.retrievalStrategy;
    const rewritten = settings.queryRewriteApplied
      ? `query-rewrite+${retrieval}`
      : retrieval;
    return settings.useHyde ? `hyde+${rewritten}` : rewritten;
  }

  private async measure<T>(work: () => Promise<T>): Promise<Timed<T>> {
    const startedAt = performance.now();
    try {
      const value = await work();
      return { success: true, value, elapsedMs: performance.now() - startedAt };
    } catch (error) {
      return {
        success: false,
        error,
        elapsedMs: performance.now() - startedAt,
      };
    }
  }
}

function uniqueQueries(queries: string[]): string[] {
  const seen = new Set<string>();
  return queries
    .map((query) => query.trim())
    .filter((query) => {
      const normalized = query.replace(/\s+/g, ' ').toLowerCase();
      if (!normalized || normalized.length > 300 || seen.has(normalized))
        return false;
      seen.add(normalized);
      return true;
    });
}

function errorType(error: unknown): string {
  return error instanceof Error ? error.name : 'UnknownError';
}

function combineStageStatuses(
  statuses: RetrievalStageStatus[],
): RetrievalStageStatus {
  if (
    statuses.length === 0 ||
    statuses.every((status) => status === 'skipped')
  ) {
    return 'skipped';
  }
  const hasFailure = statuses.some((status) => status === 'failed');
  const hasWorkingPath = statuses.some(
    (status) => status === 'success' || status === 'fallback',
  );
  if (hasFailure && hasWorkingPath) return 'partial';
  if (hasFailure) return 'failed';
  if (statuses.some((status) => status === 'fallback')) return 'fallback';
  if (statuses.some((status) => status === 'partial')) return 'partial';
  return 'success';
}

function readHydeFailureTimings(
  error: unknown,
): { generation: number; embedding: number } | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const value = (error as { timingsMs?: unknown }).timingsMs;
  if (!value || typeof value !== 'object') return undefined;
  const timings = value as Record<string, unknown>;
  if (
    typeof timings.generation !== 'number' ||
    typeof timings.embedding !== 'number'
  ) {
    return undefined;
  }
  return {
    generation: timings.generation,
    embedding: timings.embedding,
  };
}
