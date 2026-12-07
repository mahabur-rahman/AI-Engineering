import type { RetrievalMetrics } from './retrieval-metrics';

export interface BenchmarkMeasurement {
  caseId: string;
  metrics: RetrievalMetrics;
  hasNoAnswerNoise: boolean;
  latencyMs: number;
  candidateCount: number;
  finalResultCount: number;
  finalUniqueDocumentCount: number;
  stageStatus: Record<string, string>;
}

export interface BenchmarkFailure {
  caseId: string;
  errorType: string;
}

export interface BenchmarkStrategyReport {
  strategy: string;
  status: 'available' | 'partial' | 'failed' | 'unavailable';
  k: number;
  evaluatedCases: number;
  failedCases: BenchmarkFailure[];
  unavailableReason?: string;
  fallbackRuns: number;
  failedStageRuns: number;
  stageOutcomes: Record<string, Record<string, number>>;
  precisionAtK: number | null;
  recallAtK: number | null;
  mrr: number | null;
  ndcgAtK: number | null;
  noAnswerNoiseRate: number | null;
  meanLatencyMs: number | null;
  p50LatencyMs: number | null;
  meanCandidateCount: number | null;
  meanFinalResultCount: number | null;
  meanFinalUniqueDocumentCount: number | null;
}

export function summarizeBenchmarkStrategy(args: {
  strategy: string;
  k: number;
  measurements: BenchmarkMeasurement[];
  failures?: BenchmarkFailure[];
  unavailableReason?: string;
}): BenchmarkStrategyReport {
  const failures = args.failures ?? [];
  const measurements = args.measurements;
  const status = args.unavailableReason
    ? 'unavailable'
    : measurements.length === 0
      ? 'failed'
      : failures.length > 0
        ? 'partial'
        : 'available';
  const noAnswerRuns = measurements.filter(
    (measurement) => measurement.metrics.precisionAtK === null,
  );
  const stageOutcomes: Record<string, Record<string, number>> = {};
  for (const measurement of measurements) {
    for (const [stage, outcome] of Object.entries(measurement.stageStatus)) {
      stageOutcomes[stage] ??= {};
      stageOutcomes[stage][outcome] = (stageOutcomes[stage][outcome] ?? 0) + 1;
    }
  }

  return {
    strategy: args.strategy,
    status,
    k: args.k,
    evaluatedCases: measurements.length,
    failedCases: failures,
    ...(args.unavailableReason
      ? { unavailableReason: args.unavailableReason }
      : {}),
    fallbackRuns: measurements.filter((measurement) =>
      Object.values(measurement.stageStatus).some(
        (outcome) => outcome === 'fallback' || outcome === 'partial',
      ),
    ).length,
    failedStageRuns: measurements.filter((measurement) =>
      Object.values(measurement.stageStatus).includes('failed'),
    ).length,
    stageOutcomes,
    precisionAtK: average(
      measurements.map((measurement) => measurement.metrics.precisionAtK),
    ),
    recallAtK: average(
      measurements.map((measurement) => measurement.metrics.recallAtK),
    ),
    mrr: average(
      measurements.map((measurement) => measurement.metrics.reciprocalRank),
    ),
    ndcgAtK: average(
      measurements.map((measurement) => measurement.metrics.ndcgAtK),
    ),
    noAnswerNoiseRate:
      noAnswerRuns.length === 0
        ? null
        : noAnswerRuns.filter((measurement) => measurement.hasNoAnswerNoise)
            .length / noAnswerRuns.length,
    meanLatencyMs: average(
      measurements.map((measurement) => measurement.latencyMs),
    ),
    p50LatencyMs: percentile50(
      measurements.map((measurement) => measurement.latencyMs),
    ),
    meanCandidateCount: average(
      measurements.map((measurement) => measurement.candidateCount),
    ),
    meanFinalResultCount: average(
      measurements.map((measurement) => measurement.finalResultCount),
    ),
    meanFinalUniqueDocumentCount: average(
      measurements.map((measurement) => measurement.finalUniqueDocumentCount),
    ),
  };
}

export function buildBenchmarkOutput(args: {
  runTenantId: string;
  queryCount: number;
  k: number;
  repeats: number;
  warmups: number;
  strategies: BenchmarkStrategyReport[];
}) {
  return {
    dataset: 'Week 2 RAG evaluation fixture documents',
    runTenantId: args.runTenantId,
    queryCount: args.queryCount,
    k: args.k,
    repeats: args.repeats,
    warmups: args.warmups,
    metricsMacroAverage:
      'queries with at least one relevant source; no-answer queries reported as noise',
    answerGenerationIncluded: false,
    unavailableStrategies: args.strategies
      .filter((strategy) => strategy.status === 'unavailable')
      .map((strategy) => ({
        strategy: strategy.strategy,
        reason: strategy.unavailableReason,
      })),
    strategies: args.strategies,
  };
}

function average(values: Array<number | null>): number | null {
  const applicable = values.filter((value): value is number => value !== null);
  if (applicable.length === 0) return null;
  return applicable.reduce((sum, value) => sum + value, 0) / applicable.length;
}

function percentile50(values: number[]): number | null {
  if (values.length === 0) return null;
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2
    ? (ordered[middle] ?? 0)
    : ((ordered[middle - 1] ?? 0) + (ordered[middle] ?? 0)) / 2;
}
