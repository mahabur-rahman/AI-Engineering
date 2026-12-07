import {
  calculateRetrievalMetrics,
  ndcgAtK,
  precisionAtK,
  recallAtK,
  reciprocalRank,
} from './retrieval-metrics';

describe('retrieval metrics', () => {
  it('calculates P@K, Recall@K, MRR and nDCG@K for binary labels', () => {
    const labels = new Map([
      ['doc-a', 1],
      ['doc-c', 1],
    ]);
    const result = calculateRetrievalMetrics(
      ['doc-b', 'doc-a', 'doc-c'],
      labels,
      3,
    );

    expect(result.precisionAtK).toBeCloseTo(2 / 3);
    expect(result.recallAtK).toBe(1);
    expect(result.reciprocalRank).toBe(0.5);
    expect(result.ndcgAtK).toBeGreaterThan(0);
    expect(result.ndcgAtK).toBeLessThan(1);
  });

  it('uses graded gains for nDCG', () => {
    const grades = new Map([
      ['best', 3],
      ['good', 1],
    ]);
    expect(ndcgAtK(['best', 'good'], grades, 2)).toBeCloseTo(1);
    expect(ndcgAtK(['good', 'best'], grades, 2)).toBeLessThan(1);
  });

  it('validates K even when the query has no relevant labels', () => {
    expect(() => precisionAtK([], new Set(), 0)).toThrow(
      'k must be a positive integer',
    );
    expect(() => recallAtK([], new Set(), 0)).toThrow(
      'k must be a positive integer',
    );
    expect(() => ndcgAtK([], new Map(), 0)).toThrow(
      'k must be a positive integer',
    );
  });

  it('returns zero for a labeled query with no retrieved relevant items', () => {
    expect(precisionAtK(['x', 'y'], new Set(['a']), 3)).toBe(0);
    expect(recallAtK([], new Set(['a']), 3)).toBe(0);
    expect(reciprocalRank(['x'], new Set(['a']))).toBe(0);
    expect(ndcgAtK([], new Map([['a', 1]]), 3)).toBe(0);
  });

  it('marks a query with no relevant labels as not applicable', () => {
    const emptyLabels = new Map<string, number>();
    expect(calculateRetrievalMetrics(['noise'], emptyLabels, 3)).toEqual({
      precisionAtK: null,
      recallAtK: null,
      reciprocalRank: null,
      ndcgAtK: null,
    });
  });

  it('validates K and relevance grades', () => {
    expect(() => precisionAtK([], new Set(['a']), 0)).toThrow(
      'k must be a positive integer',
    );
    expect(() => ndcgAtK(['a'], new Map([['a', -1]]), 1)).toThrow(
      'relevance grades must be finite and between 0 and 30',
    );
    expect(() => ndcgAtK(['a'], new Map([['a', 31]]), 1)).toThrow(
      'relevance grades must be finite and between 0 and 30',
    );
  });
});
