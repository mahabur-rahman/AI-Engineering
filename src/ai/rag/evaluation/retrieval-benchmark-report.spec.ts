import { calculateRetrievalMetrics } from './retrieval-metrics';
import {
  buildBenchmarkOutput,
  summarizeBenchmarkStrategy,
} from './retrieval-benchmark-report';
import { retrievalBenchmarkStrategies } from './retrieval-benchmark-config';
import { retrievalBenchmarkCases } from './retrieval-benchmark-dataset';

describe('retrieval benchmark report', () => {
  const measurement = {
    caseId: 'refund-window',
    metrics: calculateRetrievalMetrics(
      ['refund-doc'],
      new Map([['refund-doc', 3]]),
      1,
    ),
    hasNoAnswerNoise: false,
    latencyMs: 20,
    candidateCount: 4,
    finalResultCount: 2,
    finalUniqueDocumentCount: 1,
    stageStatus: { vectorRetrieval: 'success', hyde: 'skipped' },
  };

  it('runs the same labelled case set through the eight implemented strategies', () => {
    expect(
      retrievalBenchmarkStrategies.map((strategy) => strategy.name),
    ).toEqual([
      'vector',
      'hybrid',
      'hybrid-reranker',
      'multi-query-hybrid',
      'rewrite-multi-query-hybrid',
      'hyde-hybrid',
      'parent-child',
      'combined',
    ]);
    for (const strategy of retrievalBenchmarkStrategies) {
      expect(strategy.options.retrievalStrategy).toBeDefined();
      expect(retrievalBenchmarkCases.map((testCase) => testCase.id)).toContain(
        'refund-window',
      );
    }
  });

  it('returns stable averages and a machine-readable output structure', () => {
    const summary = summarizeBenchmarkStrategy({
      strategy: 'vector',
      k: 1,
      measurements: [measurement, measurement],
    });
    expect(summary).toMatchObject({
      status: 'available',
      evaluatedCases: 2,
      precisionAtK: 1,
      recallAtK: 1,
      mrr: 1,
      ndcgAtK: 1,
      meanLatencyMs: 20,
      p50LatencyMs: 20,
      meanCandidateCount: 4,
      meanFinalResultCount: 2,
      meanFinalUniqueDocumentCount: 1,
      fallbackRuns: 0,
      failedStageRuns: 0,
    });
    expect(
      buildBenchmarkOutput({
        runTenantId: 'run-1',
        queryCount: 1,
        k: 1,
        repeats: 2,
        warmups: 1,
        strategies: [summary],
      }),
    ).toMatchObject({
      runTenantId: 'run-1',
      answerGenerationIncluded: false,
      unavailableStrategies: [],
      strategies: [summary],
    });
  });

  it('distinguishes unavailable strategies from runtime failures', () => {
    const failed = summarizeBenchmarkStrategy({
      strategy: 'hybrid',
      k: 5,
      measurements: [],
      failures: [
        { caseId: 'refund-window', errorType: 'ServiceUnavailableException' },
      ],
    });
    const unavailable = summarizeBenchmarkStrategy({
      strategy: 'hybrid',
      k: 5,
      measurements: [],
      unavailableReason: 'not registered in this build',
    });
    expect(failed.status).toBe('failed');
    expect(unavailable.status).toBe('unavailable');
    expect(
      buildBenchmarkOutput({
        runTenantId: 'run-1',
        queryCount: 0,
        k: 5,
        repeats: 1,
        warmups: 0,
        strategies: [unavailable],
      }).unavailableStrategies,
    ).toEqual([{ strategy: 'hybrid', reason: 'not registered in this build' }]);
  });
});
