import { BadRequestException } from '@nestjs/common';
import { MultiHeadAttentionExplorerService } from './multi-head-attention-explorer.service';
import { SelfAttentionExplorerService } from './self-attention-explorer.service';
import { TransformerExplorerService } from './transformer-explorer.service';

describe('MultiHeadAttentionExplorerService', () => {
  let service: MultiHeadAttentionExplorerService;
  const identity = (size: number) =>
    Array.from({ length: size }, (_, row) =>
      Array.from({ length: size }, (_, column) => Number(row === column)),
    );
  const baseRequest = {
    text: 'alpha beta',
    dModel: 4,
    numHeads: 2,
    inputVectors: [
      [1, 0, 0, 1],
      [0, 1, 1, 0],
    ],
  };

  beforeEach(() => {
    service = new MultiHeadAttentionExplorerService(
      new TransformerExplorerService(),
      new SelfAttentionExplorerService(new TransformerExplorerService()),
    );
  });

  it('splits projected Q/K/V into the configured number and dimensions of heads', () => {
    const result = service.explore(baseRequest);
    expect(result.configuration).toMatchObject({
      dModel: 4,
      numHeads: 2,
      headDim: 2,
      sequenceLength: 2,
      batchSupport: false,
    });
    expect(result.heads).toHaveLength(2);
    result.heads.forEach((head) => {
      expect(head.query).toHaveLength(2);
      expect(head.query[0]).toHaveLength(2);
      expect(head.key[0]).toHaveLength(2);
      expect(head.value[0]).toHaveLength(2);
      expect(head.weights).toHaveLength(2);
    });
    expect(result.configuration.shape.perHeadQKV).toEqual([2, 2, 2]);
  });

  it('uses separate Q/K/V projections and produces deterministic output', () => {
    const first = service.explore(baseRequest);
    const second = service.explore(baseRequest);
    expect(first.projections.weightMatrices.query).not.toEqual(
      first.projections.weightMatrices.key,
    );
    expect(first.projections.weightMatrices.key).not.toEqual(
      first.projections.weightMatrices.value,
    );
    expect(first).toEqual(second);
  });

  it('concatenates head outputs and applies output projection', () => {
    const headResult = service.explore({
      ...baseRequest,
      queryWeights: identity(4),
      keyWeights: identity(4),
      valueWeights: identity(4),
      outputWeights: identity(4),
    });
    expect(headResult.combination.concatenated).toHaveLength(2);
    expect(headResult.combination.concatenated[0]).toHaveLength(4);
    expect(headResult.combination.finalOutput).toEqual(
      headResult.combination.concatenated,
    );

    const projection = identity(4).map((row) => row.map((value) => value * 2));
    const projectedResult = service.explore({
      ...baseRequest,
      queryWeights: identity(4),
      keyWeights: identity(4),
      valueWeights: identity(4),
      outputWeights: projection,
    });
    expect(projectedResult.combination.finalOutput[0][0]).toBeCloseTo(
      projectedResult.combination.concatenated[0][0] * 2,
      5,
    );
  });

  it('masks future keys before softmax and normalizes visible positions', () => {
    const result = service.explore({ ...baseRequest, causalMask: true });
    result.heads.forEach((head) => {
      expect(head.appliedMask[0]).toEqual([false, true]);
      expect(head.weights[0][1]).toBe(0);
      expect(head.weights[0][0]).toBe(1);
      head.rowSums.forEach((sum) => expect(sum).toBeCloseTo(1, 6));
    });
    expect(result.masking.causalMask).toEqual([
      [false, true],
      [false, false],
    ]);
    expect(result.masking.paddingMask).toEqual([
      [false, false],
      [false, false],
    ]);
  });

  it('masks padded token positions as keys while keeping valid keys available', () => {
    const result = service.explore({
      ...baseRequest,
      validTokens: [true, false],
    });
    result.heads.forEach((head) => {
      expect(head.appliedMask.map((row) => row[1])).toEqual([true, true]);
      expect(head.weights.map((row) => row[1])).toEqual([0, 0]);
      expect(head.weights.map((row) => row[0])).toEqual([1, 1]);
    });
    expect(result.masking.paddingMask).toEqual([
      [false, true],
      [false, true],
    ]);
  });

  it('combines causal and padding masks and safely returns zeros for a fully masked row', () => {
    const result = service.explore({
      ...baseRequest,
      causalMask: true,
      validTokens: [false, true],
    });
    result.heads.forEach((head) => {
      expect(head.appliedMask[0]).toEqual([true, true]);
      expect(head.weights[0]).toEqual([0, 0]);
      expect(head.output[0]).toEqual([0, 0]);
      expect(head.rowSums[0]).toBe(0);
      expect(head.weights.flat().every(Number.isFinite)).toBe(true);
      expect(head.output.flat().every(Number.isFinite)).toBe(true);
    });
    expect(result.masking.combinedMask[0]).toEqual([true, true]);
  });

  it('handles all-padding input safely and supports a single head', () => {
    const allPadding = service.explore({
      ...baseRequest,
      validTokens: [false, false],
    });
    allPadding.heads.forEach((head) => {
      expect(head.weights).toEqual([
        [0, 0],
        [0, 0],
      ]);
      expect(head.output.flat().every(Number.isFinite)).toBe(true);
    });

    const singleHead = service.explore({
      ...baseRequest,
      numHeads: 1,
      headDim: 4,
    });
    expect(singleHead.heads).toHaveLength(1);
    expect(singleHead.heads[0].query[0]).toHaveLength(4);
    expect(singleHead.combination.finalOutput[0]).toHaveLength(4);
  });

  it('uses stable softmax for large but finite attention scores', () => {
    const core = new SelfAttentionExplorerService(
      new TransformerExplorerService(),
    );
    const result = core.calculateAttention(
      [[1000], [999]],
      [[1000], [999]],
      [[1], [0]],
    );
    expect(result.weights[0][0]).toBeCloseTo(1, 6);
    expect(result.weights[0][1]).toBeCloseTo(0, 6);
    expect(result.output.flat().every(Number.isFinite)).toBe(true);
  });

  it('supports one-token and three-token sequence masks', () => {
    const one = service.explore({
      text: 'alpha',
      dModel: 4,
      numHeads: 2,
      causalMask: true,
    });
    expect(one.heads[0].weights).toHaveLength(1);
    expect(one.heads[0].weights[0]).toEqual([1]);

    const three = service.explore({
      text: 'alpha beta gamma',
      dModel: 4,
      numHeads: 2,
      causalMask: true,
    });
    expect(three.heads[0].appliedMask).toEqual([
      [false, true, true],
      [false, false, true],
      [false, false, false],
    ]);
    three.heads[0].rowSums.forEach((sum) => expect(sum).toBeCloseTo(1, 6));
  });

  it('rejects invalid dModel, head count, non-divisible dimensions, and headDim', () => {
    expect(() => service.explore({ ...baseRequest, dModel: 1 })).toThrow(
      BadRequestException,
    );
    expect(() => service.explore({ ...baseRequest, numHeads: 0 })).toThrow(
      BadRequestException,
    );
    expect(() => service.explore({ ...baseRequest, numHeads: 3 })).toThrow(
      BadRequestException,
    );
    expect(() => service.explore({ ...baseRequest, headDim: 1 })).toThrow(
      BadRequestException,
    );
  });

  it('rejects empty sequence, mismatched vector dimensions, and invalid input values', () => {
    expect(() => service.explore({ ...baseRequest, text: '   ' })).toThrow(
      BadRequestException,
    );
    expect(() =>
      service.explore({ ...baseRequest, inputVectors: [[1, 0, 1, 0]] }),
    ).toThrow(BadRequestException);
    expect(() =>
      service.explore({
        ...baseRequest,
        inputVectors: [
          [1, 0, 0, 1],
          [0, 1, Number.POSITIVE_INFINITY, 0],
        ],
      }),
    ).toThrow(BadRequestException);
  });

  it('rejects invalid projection matrices and mask shapes', () => {
    expect(() =>
      service.explore({ ...baseRequest, queryWeights: [[1]] }),
    ).toThrow(BadRequestException);
    expect(() =>
      service.explore({ ...baseRequest, validTokens: [true] }),
    ).toThrow(BadRequestException);
  });

  it('rejects finite inputs whose matrix arithmetic overflows', () => {
    expect(() =>
      service.explore({
        ...baseRequest,
        inputVectors: [
          [1e308, 0, 0, 1],
          [0, 1, 1, 0],
        ],
      }),
    ).toThrow(BadRequestException);
  });
});
