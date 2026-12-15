import {
  cosineSimilarity,
  dotProduct,
  euclideanDistance,
  validateVector,
} from './vector-metrics';

describe('embedding vector metrics', () => {
  it('validates dimensions and finite numeric values', () => {
    expect(validateVector([1, 2], 'vector', 2)).toEqual([1, 2]);
    expect(() => validateVector([], 'vector')).toThrow('non-empty');
    expect(() => validateVector([1, Number.NaN])).toThrow('finite numbers');
    expect(() => validateVector([1, Number.POSITIVE_INFINITY])).toThrow(
      'finite numbers',
    );
    expect(() => validateVector(['1', 2])).toThrow('finite numbers');
    expect(() => validateVector([1], 'vector', 2)).toThrow(
      'dimension mismatch',
    );
  });

  it('calculates cosine for identical, orthogonal, and opposite vectors', () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0);
    expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1);
  });

  it('returns null for undefined cosine of a zero vector', () => {
    expect(cosineSimilarity([0, 0], [1, 2])).toBeNull();
    expect(cosineSimilarity([0, 0], [0, 0])).toBeNull();
  });

  it('calculates dot product and euclidean distance', () => {
    expect(dotProduct([1, 2, 3], [4, -1, 2])).toBe(8);
    expect(euclideanDistance([1, 2], [4, 6])).toBe(5);
  });

  it('rejects vectors with mismatched dimensions for every metric', () => {
    expect(() => dotProduct([1], [1, 2])).toThrow('dimension mismatch');
    expect(() => cosineSimilarity([1], [1, 2])).toThrow('dimension mismatch');
    expect(() => euclideanDistance([1], [1, 2])).toThrow('dimension mismatch');
  });
});
