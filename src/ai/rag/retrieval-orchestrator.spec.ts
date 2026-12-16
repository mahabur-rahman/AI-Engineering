import {
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { HybridResult } from '../../retrieval/retrieval.types';
import type { VectorDbService } from '../../vectors/vector-db.service';
import type { HyDEService } from './hyde.service';
import type { MultiQueryService } from './multi-query.service';
import type {
  ParentContextService,
  RankedChild,
} from './parent-context.service';
import { RetrievalOrchestrator } from './retrieval-orchestrator';
import type { HybridRetrievalService } from '../../retrieval/hybrid-retrieval.service';

const hit: HybridResult = {
  chunkId: 'child-1',
  documentId: 'doc-1',
  tenantId: 'tenant-a',
  content: 'Refunds take five days.',
  vectorScore: 0.9,
  vectorRank: 1,
  fusedScore: 0.02,
};

function build() {
  const vectorDb = {
    semanticSearchWithDiagnostics: jest.fn().mockResolvedValue({
      results: [
        {
          id: 'child-1',
          sourceDocumentId: 'doc-1',
          tenantId: 'tenant-a',
          content: 'Refunds take five days.',
          similarity: 0.9,
        },
      ],
      timingsMs: { embeddingGeneration: 2, vectorSearch: 3 },
    }),
    semanticSearchByEmbedding: jest.fn().mockResolvedValue([]),
  };
  const timingsMs = {
    embeddingGeneration: 1,
    vectorRetrieval: 2,
    keywordRetrieval: 3,
    fusion: 1,
    total: 5,
  };
  const stageStatus = {
    vector: 'success' as const,
    keyword: 'success' as const,
    fusion: 'success' as const,
  };
  const hybrid = {
    searchWithDiagnostics: jest
      .fn()
      .mockResolvedValue({ results: [hit], timingsMs, stageStatus }),
    searchWithEmbeddingDiagnostics: jest
      .fn()
      .mockResolvedValue({ results: [], timingsMs, stageStatus }),
  };
  const multiQuery = {
    generateQueries: jest.fn((query: string, count: number) =>
      Promise.resolve({
        queries: [query, 'refund reimbursement timeline'].slice(0, count),
        usedFallback: false,
      }),
    ),
  };
  const hyde = {
    createRetrievalEmbedding: jest.fn().mockResolvedValue({
      embedding: Array.from({ length: 768 }, () => 0.1),
      usedFallback: false,
      fallbackReason: undefined,
    }),
  };
  const reranker = {
    rerank: jest.fn().mockResolvedValue(new Map([['child-1', 8]])),
  };
  const parentContext = {
    expand: jest.fn((ranked: RankedChild[]) =>
      Promise.resolve({
        results: [
          {
            ...ranked[0],
            content: 'Parent policy around the refund detail.',
            parentExpanded: true,
            parentTitle: 'Refund policy',
            childChunkIds: ['child-1'],
          },
        ],
        expandedParentCount: 1,
        fallbackParentCount: 0,
      }),
    ),
  };
  const config = {
    get: jest.fn((): string | undefined => undefined),
  };
  const queryRewrite = {
    rewrite: jest.fn((query: string) =>
      Promise.resolve({ query, rewritten: false, usedFallback: false }),
    ),
  };
  const service = new RetrievalOrchestrator(
    vectorDb as unknown as VectorDbService,
    hybrid as unknown as HybridRetrievalService,
    multiQuery as unknown as MultiQueryService,
    hyde as unknown as HyDEService,
    reranker,
    parentContext as unknown as ParentContextService,
    config as unknown as ConfigService,
    queryRewrite as never,
  );
  return {
    service,
    vectorDb,
    hybrid,
    multiQuery,
    hyde,
    reranker,
    parentContext,
    config,
    queryRewrite,
  };
}

const baseRequest = {
  question: 'How long do refunds take?',
  tenantId: 'tenant-a',
  topK: 3,
  candidateTopK: 10,
  queryCount: 2,
  similarityThreshold: 0.5,
  maxContextChars: 1000,
};

describe('RetrievalOrchestrator', () => {
  it('preserves the existing hybrid + multi-query + reranker defaults', async () => {
    const { service, hybrid, multiQuery, reranker, parentContext } = build();

    const result = await service.execute(baseRequest);

    expect(multiQuery.generateQueries).toHaveBeenCalledWith(
      baseRequest.question,
      2,
    );
    expect(hybrid.searchWithDiagnostics).toHaveBeenCalledTimes(2);
    expect(reranker.rerank).toHaveBeenCalledWith(baseRequest.question, [
      { chunkId: 'child-1', content: hit.content },
    ]);
    expect(parentContext.expand).not.toHaveBeenCalled();
    expect(result.metadata.strategy).toBe('multi-query-hybrid');
    expect(result.metadata.strategiesUsed).toEqual([
      'hybrid',
      'multi-query',
      'reranker',
    ]);
    expect(result.metadata.stageStatus).toMatchObject({
      queryProcessing: 'success',
      multiQueryGeneration: 'success',
      vectorRetrieval: 'success',
      keywordRetrieval: 'success',
      reranking: 'success',
      parentExpansion: 'skipped',
    });
    expect(Object.values(result.timingsMs).every((time) => time >= 0)).toBe(
      true,
    );
  });

  it('runs vector-only without query generation, HyDE, reranking or parent expansion', async () => {
    const {
      service,
      vectorDb,
      hybrid,
      multiQuery,
      hyde,
      reranker,
      parentContext,
    } = build();

    const result = await service.execute({
      ...baseRequest,
      retrievalStrategy: 'vector',
      useMultiQuery: false,
      useHyde: false,
      useReranker: false,
      expandParentContext: false,
    });

    expect(vectorDb.semanticSearchWithDiagnostics).toHaveBeenCalledTimes(1);
    expect(hybrid.searchWithDiagnostics).not.toHaveBeenCalled();
    expect(multiQuery.generateQueries).not.toHaveBeenCalled();
    expect(hyde.createRetrievalEmbedding).not.toHaveBeenCalled();
    expect(reranker.rerank).not.toHaveBeenCalled();
    expect(parentContext.expand).not.toHaveBeenCalled();
    expect(result.results[0]).toMatchObject({
      chunkId: 'child-1',
      rerankerScore: null,
      rerankerRank: 1,
    });
    expect(result.metadata.strategiesUsed).toEqual(['vector']);
    expect(result.metadata.stageStatus).toMatchObject({
      multiQueryGeneration: 'skipped',
      hydeGenerationEmbedding: 'skipped',
      vectorRetrieval: 'success',
      keywordRetrieval: 'skipped',
      reranking: 'skipped',
      parentExpansion: 'skipped',
    });
  });

  it('adds HyDE retrieval and parent expansion after reranking while preserving the original query', async () => {
    const { service, hyde, reranker, parentContext, hybrid } = build();
    const result = await service.execute({
      ...baseRequest,
      useMultiQuery: false,
      useHyde: true,
      useReranker: true,
      expandParentContext: true,
    });

    expect(hyde.createRetrievalEmbedding).toHaveBeenCalledWith(
      baseRequest.question,
    );
    expect(hybrid.searchWithEmbeddingDiagnostics).toHaveBeenCalledWith(
      baseRequest.question,
      'tenant-a',
      expect.any(Array),
      expect.objectContaining({ finalTopK: 10 }),
    );
    expect(reranker.rerank).toHaveBeenCalledWith(
      baseRequest.question,
      expect.any(Array),
    );
    expect(reranker.rerank.mock.invocationCallOrder[0]).toBeLessThan(
      parentContext.expand.mock.invocationCallOrder[0],
    );
    expect(result.results[0]).toMatchObject({ parentExpanded: true });
    expect(result.metadata).toMatchObject({
      strategy: 'hyde+hybrid',
      hydeEnabled: true,
      parentContextEnabled: true,
      expandedParentCount: 1,
    });
  });

  it('keeps tenant and source filters on every retrieval branch and returns its correlation ID', async () => {
    const { service, hybrid } = build();
    const result = await service.execute({
      ...baseRequest,
      queryCount: 1,
      useMultiQuery: false,
      useHyde: true,
      useReranker: false,
      sourceDocumentId: 'source-only',
      requestId: 'manual-request-7',
    });
    expect(hybrid.searchWithDiagnostics).toHaveBeenCalledWith(
      baseRequest.question,
      'tenant-a',
      expect.objectContaining({
        filters: { sourceDocumentId: 'source-only' },
      }),
    );
    expect(hybrid.searchWithEmbeddingDiagnostics).toHaveBeenCalledWith(
      baseRequest.question,
      'tenant-a',
      expect.any(Array),
      expect.objectContaining({
        filters: { sourceDocumentId: 'source-only' },
      }),
    );
    expect(result.metadata.requestId).toBe('manual-request-7');
  });

  it('uses a safe rewritten query alongside the original and bounded expansions', async () => {
    const { service, hybrid, queryRewrite, multiQuery } = build();
    queryRewrite.rewrite.mockResolvedValue({
      query: 'refund reimbursement duration',
      rewritten: true,
      usedFallback: false,
    });
    const result = await service.execute({
      ...baseRequest,
      useQueryRewrite: true,
      useMultiQuery: true,
      useHyde: false,
      useReranker: false,
    });
    expect(queryRewrite.rewrite).toHaveBeenCalledWith(baseRequest.question);
    expect(multiQuery.generateQueries).toHaveBeenCalledWith(
      baseRequest.question,
      baseRequest.queryCount,
    );
    expect(hybrid.searchWithDiagnostics).toHaveBeenCalledTimes(3);
    expect(result.metadata).toMatchObject({
      queryRewriteEnabled: true,
      queryRewriteApplied: true,
      queryRewriteFallback: false,
      stageStatus: { queryRewriting: 'success' },
    });
    expect(result.metadata.strategiesUsed).toContain('query-rewrite');
  });

  it('passes document metadata filters to vector-only search without accepting tenant filters', async () => {
    const { service, vectorDb } = build();
    await service.execute({
      ...baseRequest,
      retrievalStrategy: 'vector',
      useMultiQuery: false,
      useHyde: false,
      useReranker: false,
      filters: { documentType: 'pdf', source: 'refund.pdf' },
    });
    expect(vectorDb.semanticSearchWithDiagnostics).toHaveBeenCalledWith(
      baseRequest.question,
      'tenant-a',
      10,
      0.5,
      { documentType: 'pdf', source: 'refund.pdf' },
    );
  });

  it('rejects invalid environment strategy and reports complete retrieval failure', async () => {
    const invalid = build();
    invalid.config.get.mockImplementation((key?: string) =>
      key === 'RETRIEVAL_STRATEGY' ? 'bm25' : undefined,
    );
    await expect(invalid.service.execute(baseRequest)).rejects.toThrow(
      InternalServerErrorException,
    );

    const failed = build();
    failed.hybrid.searchWithDiagnostics.mockRejectedValue(
      new Error('storage unavailable'),
    );
    await expect(failed.service.execute(baseRequest)).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it('ignores invalid parent-count configuration while parent expansion is disabled', async () => {
    const disabled = build();
    disabled.config.get.mockImplementation((key?: string) =>
      key === 'PARENT_CONTEXT_MAX_PARENTS' ? 'not-a-number' : undefined,
    );
    await expect(
      disabled.service.execute({
        ...baseRequest,
        expandParentContext: false,
      }),
    ).resolves.toMatchObject({ metadata: { parentContextEnabled: false } });

    const enabled = build();
    enabled.config.get.mockImplementation((key?: string) =>
      key === 'PARENT_CONTEXT_MAX_PARENTS' ? 'not-a-number' : undefined,
    );
    await expect(
      enabled.service.execute({ ...baseRequest, expandParentContext: true }),
    ).rejects.toThrow(InternalServerErrorException);
  });
});
