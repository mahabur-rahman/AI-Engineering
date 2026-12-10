import { BadRequestException, Injectable } from '@nestjs/common';
import { TransformerExplorerService } from './transformer-explorer.service';

export interface SelfAttentionExplorerRequest {
  text?: string;
  embeddingDimension?: number;
  inputVectors?: number[][];
  queryWeights?: number[][];
  keyWeights?: number[][];
  valueWeights?: number[][];
  causalMask?: boolean;
}

type Matrix = number[][];

export interface AttentionCalculation {
  rawScores: Matrix;
  scaledScores: Matrix;
  maskedScores: (number | null)[][];
  weights: Matrix;
  rowSums: number[];
  output: Matrix;
  dK: number;
  scaleFactor: number;
}

const round = (value: number) => Number(value.toFixed(6));

@Injectable()
export class SelfAttentionExplorerService {
  constructor(
    private readonly transformerExplorer: TransformerExplorerService,
  ) {}

  explore(request: SelfAttentionExplorerRequest = {}) {
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      throw new BadRequestException('request body must be a JSON object');
    }

    const text = request.text ?? 'tokens learn context';
    if (typeof text !== 'string') {
      throw new BadRequestException('text must be a string');
    }
    const dimension = request.embeddingDimension ?? 4;
    if (!Number.isInteger(dimension) || dimension < 2 || dimension > 16) {
      throw new BadRequestException(
        'embeddingDimension must be an integer between 2 and 16',
      );
    }
    if (
      request.causalMask !== undefined &&
      typeof request.causalMask !== 'boolean'
    ) {
      throw new BadRequestException('causalMask must be a boolean');
    }

    // Reuse Day 1's tokenizer and deterministic token+position representations.
    const dayOne = this.transformerExplorer.explore({
      text,
      embeddingDimension: dimension,
    });
    const tokens = dayOne.tokenizer.tokens.map(
      (token: { text: string }) => token.text,
    );
    if (tokens.length === 0) {
      throw new BadRequestException('text must contain at least one token');
    }
    if (tokens.length > 32) {
      throw new BadRequestException('at most 32 tokens are supported');
    }

    const input =
      request.inputVectors ??
      dayOne.embeddings.representations.map(
        (representation: { embeddingPlusPosition: number[] }) =>
          representation.embeddingPlusPosition,
      );
    this.validateMatrix(input, 'inputVectors', tokens.length);
    const inputDimension = input[0].length;
    if (inputDimension !== dimension) {
      throw new BadRequestException(
        'inputVectors dimension must match embeddingDimension',
      );
    }

    const queryWeights = request.queryWeights ?? this.identity(dimension);
    const keyWeights = request.keyWeights ?? this.defaultKeyWeights(dimension);
    const valueWeights =
      request.valueWeights ?? this.defaultValueWeights(dimension);
    this.validateProjection(queryWeights, 'queryWeights', dimension);
    this.validateProjection(keyWeights, 'keyWeights', dimension);
    this.validateProjection(valueWeights, 'valueWeights', dimension);

    const queries = this.multiply(input, queryWeights);
    const keys = this.multiply(input, keyWeights);
    const values = this.multiply(input, valueWeights);
    const causalMask = request.causalMask ?? false;
    const mask = tokens.map((_, queryIndex) =>
      tokens.map((__, keyIndex) => causalMask && keyIndex > queryIndex),
    );
    const attention = this.calculateAttention(queries, keys, values, mask);

    return {
      educationalOnly: true,
      disclaimer:
        'Deterministic educational simulation with hand-set weights; not a trained Transformer or production LLM inference.',
      tokenizer: {
        reusedFrom: 'Week 4 Day 1 TransformerExplorerService',
        tokens,
        tokenIds: dayOne.tokenizer.tokenIds,
        inputVectorSource: request.inputVectors
          ? 'request'
          : 'Day 1 embedding + position',
        inputVectors: input.map((row) => row.map(round)),
      },
      projection: {
        queryWeights,
        keyWeights,
        valueWeights,
        queries: queries.map((row) => row.map(round)),
        keys: keys.map((row) => row.map(round)),
        values: values.map((row) => row.map(round)),
        shapes: {
          input: [input.length, inputDimension],
          queries: [queries.length, queries[0].length],
          keys: [keys.length, keys[0].length],
          values: [values.length, values[0].length],
        },
      },
      attention: {
        formula: 'softmax((Q × Kᵀ) / √dK) × V',
        rawScores: attention.rawScores.map((row) => row.map(round)),
        dK: attention.dK,
        scaleFactor: round(attention.scaleFactor),
        scaledScores: attention.scaledScores.map((row) => row.map(round)),
        causalMask: causalMask
          ? 'enabled: future positions are masked'
          : 'disabled',
        mask,
        maskedScores: attention.maskedScores,
        weights: attention.weights.map((row) => row.map(round)),
        rowSums: attention.rowSums.map(round),
        output: attention.output.map((row) => row.map(round)),
        outputByToken: tokens.map((token, index) => ({
          token,
          vector: attention.output[index].map(round),
        })),
      },
      heads: {
        implemented: 1,
        limitation:
          'Single-head only keeps the Q/K/V and masking arithmetic visible; multi-head attention repeats this calculation with separate projections and combines the head outputs.',
      },
      complexity: {
        scoreMatrix: 'n × n',
        attentionWork: 'approximately O(n² × dK)',
        note: 'Self-attention compares each token position with every permitted key position.',
      },
    };
  }

  /** Shared scaled-dot-product core used by both single-head and multi-head demos. */
  calculateAttention(
    queries: Matrix,
    keys: Matrix,
    values: Matrix,
    blockedMask?: boolean[][],
  ): AttentionCalculation {
    this.validateMatrix(queries, 'queries');
    this.validateMatrix(keys, 'keys');
    this.validateMatrix(values, 'values');
    const sequenceLength = queries.length;
    if (keys.length !== sequenceLength || values.length !== sequenceLength) {
      throw new BadRequestException(
        'queries, keys, and values must have the same sequence length',
      );
    }
    if (queries[0].length !== keys[0].length) {
      throw new BadRequestException('query and key dimensions must match');
    }
    if (blockedMask !== undefined) {
      if (
        !Array.isArray(blockedMask) ||
        blockedMask.length !== sequenceLength ||
        blockedMask.some(
          (row) =>
            !Array.isArray(row) ||
            row.length !== sequenceLength ||
            !row.every((value) => typeof value === 'boolean'),
        )
      ) {
        throw new BadRequestException(
          'blockedMask must be a square boolean matrix matching sequence length',
        );
      }
    }

    const rawScores = this.multiply(queries, this.transpose(keys));
    const dK = keys[0].length;
    if (!Number.isInteger(dK) || dK <= 0) {
      throw new BadRequestException('key projection must have a positive dK');
    }
    const scaleFactor = Math.sqrt(dK);
    const scaledScores = rawScores.map((row) =>
      row.map((score) => score / scaleFactor),
    );
    const mask =
      blockedMask ??
      Array.from({ length: sequenceLength }, () =>
        Array.from({ length: sequenceLength }, () => false),
      );
    const maskedScores = scaledScores.map((row, queryIndex) =>
      row.map((score, keyIndex) => (mask[queryIndex][keyIndex] ? null : score)),
    );
    const weights = scaledScores.map((row, queryIndex) => {
      // A fully blocked row has no valid probability distribution; define it as zero.
      if (mask[queryIndex].every(Boolean)) {
        return row.map(() => 0);
      }
      return this.softmax(
        row.map((score, keyIndex) =>
          mask[queryIndex][keyIndex] ? Number.NEGATIVE_INFINITY : score,
        ),
      );
    });
    const output = this.multiply(weights, values);

    return {
      rawScores,
      scaledScores,
      maskedScores,
      weights,
      rowSums: weights.map((row) => row.reduce((sum, value) => sum + value, 0)),
      output,
      dK,
      scaleFactor,
    };
  }

  /** Stable row softmax: subtracting the maximum prevents exponential overflow. */
  softmax(scores: number[]): number[] {
    if (!Array.isArray(scores) || scores.length === 0) {
      throw new BadRequestException('softmax row must not be empty');
    }
    if (scores.some((score) => Number.isNaN(score) || score === Infinity)) {
      throw new BadRequestException(
        'softmax scores must not contain NaN or positive Infinity',
      );
    }
    const finite = scores.filter(Number.isFinite);
    if (finite.length === 0) {
      throw new BadRequestException('softmax row must have an unmasked score');
    }
    const maximum = Math.max(...finite);
    const exponentials = scores.map((score) =>
      Number.isFinite(score) ? Math.exp(score - maximum) : 0,
    );
    const total = exponentials.reduce((sum, value) => sum + value, 0);
    if (!Number.isFinite(total) || total === 0) {
      throw new BadRequestException(
        'softmax could not normalize the score row',
      );
    }
    return exponentials.map((value) => value / total);
  }

  private validateMatrix(matrix: Matrix, name: string, expectedRows?: number) {
    if (
      !Array.isArray(matrix) ||
      matrix.length === 0 ||
      (expectedRows !== undefined && matrix.length !== expectedRows) ||
      !Array.isArray(matrix[0]) ||
      matrix[0].length === 0
    ) {
      throw new BadRequestException(
        `${name} must be a non-empty rectangular matrix`,
      );
    }
    const columns = matrix[0].length;
    if (
      matrix.some(
        (row) =>
          !Array.isArray(row) ||
          row.length !== columns ||
          !row.every(
            (value) => typeof value === 'number' && Number.isFinite(value),
          ),
      )
    ) {
      throw new BadRequestException(
        `${name} must contain finite numbers in a rectangular matrix`,
      );
    }
  }

  private validateProjection(
    matrix: Matrix,
    name: string,
    inputDimension: number,
  ) {
    this.validateMatrix(matrix, name, inputDimension);
  }

  private multiply(left: Matrix, right: Matrix): Matrix {
    if (!left.length || !right.length || left[0].length !== right.length) {
      throw new BadRequestException(
        'matrix dimensions do not match for multiplication',
      );
    }
    const result = left.map((row) =>
      right[0].map((_, column) =>
        row.reduce(
          (sum, value, index) => sum + value * right[index][column],
          0,
        ),
      ),
    );
    if (result.some((row) => row.some((value) => !Number.isFinite(value)))) {
      throw new BadRequestException(
        'matrix multiplication produced a non-finite result; use smaller finite values',
      );
    }
    return result;
  }

  private transpose(matrix: Matrix): Matrix {
    return matrix[0].map((_, column) => matrix.map((row) => row[column]));
  }

  private identity(dimension: number): Matrix {
    return Array.from({ length: dimension }, (_, row) =>
      Array.from({ length: dimension }, (_, column) => Number(row === column)),
    );
  }

  private defaultKeyWeights(dimension: number): Matrix {
    return Array.from({ length: dimension }, (_, row) =>
      Array.from({ length: dimension }, (_, column) =>
        row === column ? 1 : column === row + 1 ? 0.25 : 0,
      ),
    );
  }

  private defaultValueWeights(dimension: number): Matrix {
    return Array.from({ length: dimension }, (_, row) =>
      Array.from({ length: dimension }, (_, column) =>
        row === column ? 1 / (row + 1) : 0,
      ),
    );
  }
}
