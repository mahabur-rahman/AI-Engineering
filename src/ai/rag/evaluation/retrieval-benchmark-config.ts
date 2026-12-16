import type { RetrievalOrchestrationRequest } from '../retrieval-orchestrator';

export interface BenchmarkStrategyDefinition {
  name: string;
  options: Pick<
    RetrievalOrchestrationRequest,
    | 'retrievalStrategy'
    | 'useMultiQuery'
    | 'useHyde'
    | 'useQueryRewrite'
    | 'useReranker'
    | 'expandParentContext'
  >;
}

export const retrievalBenchmarkStrategies: BenchmarkStrategyDefinition[] = [
  {
    name: 'vector',
    options: {
      retrievalStrategy: 'vector',
      useMultiQuery: false,
      useHyde: false,
      useReranker: false,
      expandParentContext: false,
    },
  },
  {
    name: 'hybrid',
    options: {
      retrievalStrategy: 'hybrid',
      useMultiQuery: false,
      useHyde: false,
      useReranker: false,
      expandParentContext: false,
    },
  },
  {
    name: 'hybrid-reranker',
    options: {
      retrievalStrategy: 'hybrid',
      useMultiQuery: false,
      useHyde: false,
      useReranker: true,
      expandParentContext: false,
    },
  },
  {
    name: 'multi-query-hybrid',
    options: {
      retrievalStrategy: 'hybrid',
      useMultiQuery: true,
      useHyde: false,
      useReranker: false,
      expandParentContext: false,
    },
  },
  {
    name: 'rewrite-multi-query-hybrid',
    options: {
      retrievalStrategy: 'hybrid',
      useMultiQuery: true,
      useQueryRewrite: true,
      useHyde: false,
      useReranker: false,
      expandParentContext: false,
    },
  },
  {
    name: 'hyde-hybrid',
    options: {
      retrievalStrategy: 'hybrid',
      useMultiQuery: false,
      useHyde: true,
      useReranker: false,
      expandParentContext: false,
    },
  },
  {
    name: 'parent-child',
    options: {
      retrievalStrategy: 'hybrid',
      useMultiQuery: false,
      useHyde: false,
      useReranker: true,
      expandParentContext: true,
    },
  },
  {
    name: 'combined',
    options: {
      retrievalStrategy: 'hybrid',
      useMultiQuery: true,
      useHyde: true,
      useReranker: true,
      expandParentContext: true,
    },
  },
];
