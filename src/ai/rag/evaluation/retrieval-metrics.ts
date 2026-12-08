export type RetrievalMetric = number | null;

export interface RetrievalMetrics {
  precisionAtK: RetrievalMetric;
  recallAtK: RetrievalMetric;
  reciprocalRank: RetrievalMetric;
  ndcgAtK: RetrievalMetric;
}

function uniquePrefix<T>(values: T[], k: number): T[] {
  if (!Number.isInteger(k) || k < 1) {
    throw new RangeError('k must be a positive integer');
  }
  return [...new Set(values)].slice(0, k);
}

function validateK(k: number): void {
  if (!Number.isInteger(k) || k < 1) {
    throw new RangeError('k must be a positive integer');
  }
}

export function precisionAtK<T>(
  retrieved: T[],
  relevant: ReadonlySet<T>,
  k: number,
): RetrievalMetric {
  validateK(k);
  if (relevant.size === 0) return null;
  const prefix = uniquePrefix(retrieved, k);
  return prefix.filter((id) => relevant.has(id)).length / k;
}

export function recallAtK<T>(
  retrieved: T[],
  relevant: ReadonlySet<T>,
  k: number,
): RetrievalMetric {
  validateK(k);
  if (relevant.size === 0) return null;
  const prefix = uniquePrefix(retrieved, k);
  return prefix.filter((id) => relevant.has(id)).length / relevant.size;
}

export function reciprocalRank<T>(
  retrieved: T[],
  relevant: ReadonlySet<T>,
): RetrievalMetric {
  if (relevant.size === 0) return null;
  const rank = retrieved.findIndex((id) => relevant.has(id));
  return rank < 0 ? 0 : 1 / (rank + 1);
}

export function ndcgAtK<T>(
  retrieved: T[],
  relevanceGrades: ReadonlyMap<T, number>,
  k: number,
): RetrievalMetric {
  validateK(k);
  for (const grade of relevanceGrades.values()) {
    if (!Number.isFinite(grade) || grade < 0 || grade > 30) {
      throw new RangeError(
        'relevance grades must be finite and between 0 and 30',
      );
    }
  }
  const relevantGrades = [...relevanceGrades.values()].filter(
    (grade) => grade > 0,
  );
  if (relevantGrades.length === 0) return null;
  const prefix = uniquePrefix(retrieved, k);
  const dcg = prefix.reduce((sum, id, index) => {
    const grade = relevanceGrades.get(id) ?? 0;
    return sum + (2 ** grade - 1) / Math.log2(index + 2);
  }, 0);
  const ideal = relevantGrades
    .sort((a, b) => b - a)
    .slice(0, k)
    .reduce(
      (sum, grade, index) => sum + (2 ** grade - 1) / Math.log2(index + 2),
      0,
    );
  return ideal === 0 ? null : dcg / ideal;
}

export function calculateRetrievalMetrics<T>(
  retrieved: T[],
  relevanceGrades: ReadonlyMap<T, number>,
  k: number,
): RetrievalMetrics {
  const relevant = new Set(
    [...relevanceGrades.entries()]
      .filter(([, grade]) => grade > 0)
      .map(([id]) => id),
  );
  return {
    precisionAtK: precisionAtK(retrieved, relevant, k),
    recallAtK: recallAtK(retrieved, relevant, k),
    reciprocalRank: reciprocalRank(retrieved, relevant),
    ndcgAtK: ndcgAtK(retrieved, relevanceGrades, k),
  };
}
