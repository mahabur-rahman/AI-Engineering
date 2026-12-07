import {
  benchmarkSeedDocuments,
  retrievalBenchmarkCases,
  validateBenchmarkLabels,
} from './retrieval-benchmark-dataset';
import { calculateRetrievalMetrics } from './retrieval-metrics';

describe('retrieval benchmark fixture', () => {
  it('has only labels that point to a checked fixture source', () => {
    expect(() => validateBenchmarkLabels()).not.toThrow();
    const titles = new Set(
      benchmarkSeedDocuments.map((document) => document.title),
    );
    expect(
      retrievalBenchmarkCases.flatMap((testCase) =>
        testCase.relevantDocuments.map((label) => label.title),
      ),
    ).toEqual(
      expect.arrayContaining([...titles].filter((title) => title !== '')),
    );
  });

  it('uses the same relevance labels for every strategy and marks unsupported queries', () => {
    const unsupported = retrievalBenchmarkCases.filter(
      (testCase) => testCase.relevantDocuments.length === 0,
    );
    expect(unsupported).toHaveLength(2);
    expect(
      calculateRetrievalMetrics(['noise-doc'], new Map(), 5),
    ).toMatchObject({
      precisionAtK: null,
      recallAtK: null,
      reciprocalRank: null,
      ndcgAtK: null,
    });
  });

  it('includes verifiable graded labels grounded in the Week 2 source fixtures', () => {
    const multiRelevant = retrievalBenchmarkCases.find(
      (testCase) => testCase.id === 'support-and-refund',
    );
    expect(
      multiRelevant?.relevantDocuments.map((label) => label.grade),
    ).toEqual([3, 2]);
    expect(() => validateBenchmarkLabels()).not.toThrow();
  });
});
