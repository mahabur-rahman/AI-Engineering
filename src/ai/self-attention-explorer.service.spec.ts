import { BadRequestException } from '@nestjs/common';
import { SelfAttentionExplorerService } from './self-attention-explorer.service';
import { TransformerExplorerService } from './transformer-explorer.service';

describe('SelfAttentionExplorerService', () => {
  let service: SelfAttentionExplorerService;

  beforeEach(() => {
    service = new SelfAttentionExplorerService(
      new TransformerExplorerService(),
    );
  });

  const request = {
    text: 'alpha beta',
    embeddingDimension: 2,
    inputVectors: [
      [1, 0],
      [0, 1],
    ],
    queryWeights: [
      [1, 0],
      [0, 1],
    ],
    keyWeights: [
      [1, 0],
      [0, 1],
    ],
    valueWeights: [
      [1, 0],
      [0, 1],
    ],
  };

  it('reuses Day 1 tokenization and returns expected Q/K/V dimensions', () => {
    const result = service.explore(request);
    expect(result.tokenizer.tokens).toEqual(['alpha', 'beta']);
    expect(result.projection.queries).toHaveLength(2);
    expect(result.projection.queries[0]).toHaveLength(2);
    expect(result.projection.keys).toHaveLength(2);
    expect(result.projection.values).toHaveLength(2);
    expect(result.projection.shapes).toEqual({
      input: [2, 2],
      queries: [2, 2],
      keys: [2, 2],
      values: [2, 2],
    });
  });

  it('calculates raw and sqrt(dK)-scaled attention scores', () => {
    const result = service.explore(request);
    expect(result.attention.rawScores).toEqual([
      [1, 0],
      [0, 1],
    ]);
    expect(result.attention.dK).toBe(2);
    expect(result.attention.scaleFactor).toBe(1.414214);
    expect(result.attention.scaledScores[0][0]).toBeCloseTo(
      1 / Math.sqrt(2),
      5,
    );
  });

  it('normalizes softmax rows and remains stable for large scores', () => {
    expect(service.softmax([1000, 1001])).toEqual([
      expect.closeTo(0.268941, 5),
      expect.closeTo(0.731059, 5),
    ]);
    const result = service.explore(request);
    result.attention.rowSums.forEach((sum) => expect(sum).toBeCloseTo(1, 6));
  });

  it('computes the weighted sum of values', () => {
    const result = service.explore(request);
    expect(result.attention.weights[0]).toEqual([
      expect.closeTo(0.669762, 5),
      expect.closeTo(0.330238, 5),
    ]);
    expect(result.attention.output[0]).toEqual([
      expect.closeTo(0.669762, 5),
      expect.closeTo(0.330238, 5),
    ]);
  });

  it('blocks future positions with causal mask and preserves row normalization', () => {
    const result = service.explore({ ...request, causalMask: true });
    expect(result.attention.mask[0]).toEqual([false, true]);
    expect(result.attention.weights[0]).toEqual([1, 0]);
    expect(result.attention.output[0]).toEqual([1, 0]);
    result.attention.weights.forEach((row) => {
      expect(row.reduce((sum, value) => sum + value, 0)).toBeCloseTo(1, 6);
    });
  });

  it('rejects empty token input', () => {
    expect(() => service.explore({ text: '   ' })).toThrow(BadRequestException);
  });

  it('rejects malformed, mismatched, and non-finite input vectors', () => {
    expect(() =>
      service.explore({ ...request, inputVectors: [[1, 0]] }),
    ).toThrow(BadRequestException);
    expect(() =>
      service.explore({
        ...request,
        inputVectors: [
          [1, 0],
          [Number.NaN, 1],
        ],
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      service.explore({ ...request, inputVectors: [[1], [0, 1]] }),
    ).toThrow(BadRequestException);
  });

  it('rejects malformed projections and query/key dimension mismatch', () => {
    expect(() =>
      service.explore({ ...request, queryWeights: [[1], [0]] }),
    ).toThrow(BadRequestException);
    expect(() =>
      service.explore({
        ...request,
        keyWeights: [[1], [0]],
      }),
    ).toThrow(BadRequestException);
  });

  it('rejects invalid embedding dimensions and causal mask type', () => {
    expect(() =>
      service.explore({ ...request, embeddingDimension: 0 }),
    ).toThrow(BadRequestException);
    expect(() =>
      service.explore({ ...request, causalMask: 'yes' as never }),
    ).toThrow(BadRequestException);
  });
});
