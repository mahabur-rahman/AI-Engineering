import { BadRequestException, Injectable } from '@nestjs/common';
import { SelfAttentionExplorerService } from './self-attention-explorer.service';
import { TransformerExplorerService } from './transformer-explorer.service';

export interface MultiHeadAttentionExplorerRequest {
  text?: string;
  dModel?: number;
  numHeads?: number;
  headDim?: number;
  inputVectors?: number[][];
  queryWeights?: number[][];
  keyWeights?: number[][];
  valueWeights?: number[][];
  outputWeights?: number[][];
  causalMask?: boolean;
  validTokens?: boolean[];
}

type Matrix = number[][];

const MAX_SEQUENCE_LENGTH = 32;
const MAX_MODEL_DIMENSION = 16;
const round = (value: number) => Number(value.toFixed(6));

@Injectable()
export class MultiHeadAttentionExplorerService {
  constructor(
    private readonly transformerExplorer: TransformerExplorerService,
    private readonly attentionCore: SelfAttentionExplorerService,
  ) {}

  explore(request: MultiHeadAttentionExplorerRequest = {}) {
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      throw new BadRequestException('request body must be a JSON object');
    }

    const dModel = request.dModel ?? 4;
    const numHeads = request.numHeads ?? 2;
    if (
      !Number.isInteger(dModel) ||
      dModel < 2 ||
      dModel > MAX_MODEL_DIMENSION
    ) {
      throw new BadRequestException(
        `dModel must be an integer between 2 and ${MAX_MODEL_DIMENSION}`,
      );
    }
    if (!Number.isInteger(numHeads) || numHeads < 1 || numHeads > dModel) {
      throw new BadRequestException(
        'numHeads must be an integer from 1 to dModel',
      );
    }
    if (dModel % numHeads !== 0) {
      throw new BadRequestException(
        'dModel must be divisible by numHeads for standard multi-head attention',
      );
    }
    const headDim = dModel / numHeads;
    if (
      request.headDim !== undefined &&
      (!Number.isInteger(request.headDim) || request.headDim !== headDim)
    ) {
      throw new BadRequestException(
        'headDim must equal dModel divided by numHeads',
      );
    }
    if (
      request.causalMask !== undefined &&
      typeof request.causalMask !== 'boolean'
    ) {
      throw new BadRequestException('causalMask must be a boolean');
    }

    const text = request.text ?? 'tokens learn context';
    if (typeof text !== 'string') {
      throw new BadRequestException('text must be a string');
    }
    const dayOne = this.transformerExplorer.explore({
      text,
      embeddingDimension: dModel,
    });
    const tokens = dayOne.tokenizer.tokens.map((token) => token.text);
    if (tokens.length === 0) {
      throw new BadRequestException('text must contain at least one token');
    }
    if (tokens.length > MAX_SEQUENCE_LENGTH) {
      throw new BadRequestException(
        `at most ${MAX_SEQUENCE_LENGTH} tokens are supported`,
      );
    }

    const inputVectors =
      request.inputVectors ??
      dayOne.embeddings.representations.map(
        (representation) => representation.embeddingPlusPosition,
      );
    this.validateMatrix(inputVectors, 'inputVectors', tokens.length);
    if (inputVectors[0].length !== dModel) {
      throw new BadRequestException('inputVectors width must match dModel');
    }

    const queryWeights =
      request.queryWeights ?? this.defaultProjection(dModel, 0);
    const keyWeights = request.keyWeights ?? this.defaultProjection(dModel, 1);
    const valueWeights =
      request.valueWeights ?? this.defaultProjection(dModel, 2);
    const outputWeights =
      request.outputWeights ?? this.defaultOutputProjection(dModel);
    this.validateProjection(queryWeights, 'queryWeights', dModel, dModel);
    this.validateProjection(keyWeights, 'keyWeights', dModel, dModel);
    this.validateProjection(valueWeights, 'valueWeights', dModel, dModel);
    this.validateProjection(outputWeights, 'outputWeights', dModel, dModel);

    const projectedQ = this.multiply(inputVectors, queryWeights);
    const projectedK = this.multiply(inputVectors, keyWeights);
    const projectedV = this.multiply(inputVectors, valueWeights);
    const queryHeads = this.splitHeads(projectedQ, numHeads, headDim);
    const keyHeads = this.splitHeads(projectedK, numHeads, headDim);
    const valueHeads = this.splitHeads(projectedV, numHeads, headDim);

    const validTokens = request.validTokens ?? tokens.map(() => true);
    if (
      !Array.isArray(validTokens) ||
      validTokens.length !== tokens.length ||
      !validTokens.every((value) => typeof value === 'boolean')
    ) {
      throw new BadRequestException(
        'validTokens must be a boolean array with one value per input token',
      );
    }
    const causalMask = request.causalMask ?? false;
    // true means a query-key pair is blocked. Padding masks block padded keys;
    // a padded query may still produce an output, which callers should ignore.
    const causalMaskMatrix = tokens.map((_, queryIndex) =>
      tokens.map((__, keyIndex) => causalMask && keyIndex > queryIndex),
    );
    const paddingMaskMatrix = tokens.map(() =>
      validTokens.map((isValid) => !isValid),
    );
    const combinedMask = tokens.map((_, queryIndex) =>
      tokens.map(
        (__, keyIndex) =>
          causalMaskMatrix[queryIndex][keyIndex] ||
          paddingMaskMatrix[queryIndex][keyIndex],
      ),
    );

    const perHead = queryHeads.map((queries, headIndex) => {
      const result = this.attentionCore.calculateAttention(
        queries,
        keyHeads[headIndex],
        valueHeads[headIndex],
        combinedMask,
      );
      return {
        head: headIndex,
        query: queries,
        key: keyHeads[headIndex],
        value: valueHeads[headIndex],
        rawScores: result.rawScores,
        scaledScores: result.scaledScores,
        appliedMask: combinedMask,
        maskedScores: result.maskedScores,
        weights: result.weights,
        rowSums: result.rowSums,
        output: result.output,
      };
    });

    const concatenated = tokens.map((_, tokenIndex) =>
      perHead.flatMap((head) => head.output[tokenIndex]),
    );
    const finalOutput = this.multiply(concatenated, outputWeights);
    const shape = {
      input: [tokens.length, dModel],
      projectedQKV: [tokens.length, dModel],
      perHeadQKV: [numHeads, tokens.length, headDim],
      perHeadScores: [numHeads, tokens.length, tokens.length],
      concatenated: [tokens.length, dModel],
      finalOutput: [tokens.length, dModel],
    };

    return {
      educationalOnly: true,
      disclaimer:
        'Deterministic educational simulation with fixed demonstration weights; not a trained network or production LLM inference.',
      configuration: {
        dModel,
        numHeads,
        headDim,
        sequenceLength: tokens.length,
        batchSupport: false,
        tokenization: 'reused from Week 4 Day 1 educational tokenizer',
        shape,
      },
      input: {
        tokens,
        tokenIds: dayOne.tokenizer.tokenIds,
        vectors: inputVectors.map((row) => row.map(round)),
        vectorSource: request.inputVectors
          ? 'request'
          : 'Day 1 embedding + position',
      },
      projections: {
        weightMatrices: {
          query: queryWeights,
          key: keyWeights,
          value: valueWeights,
          output: outputWeights,
        },
        projectedQ: this.roundMatrix(projectedQ),
        projectedK: this.roundMatrix(projectedK),
        projectedV: this.roundMatrix(projectedV),
        note: 'Wq, Wk, and Wv are separate deterministic educational matrices; they are not trained parameters.',
      },
      heads: perHead.map((head) => ({
        head: head.head,
        query: this.roundMatrix(head.query),
        key: this.roundMatrix(head.key),
        value: this.roundMatrix(head.value),
        rawScores: this.roundMatrix(head.rawScores),
        scaledScores: this.roundMatrix(head.scaledScores),
        appliedMask: head.appliedMask,
        maskedScores: head.maskedScores,
        weights: this.roundMatrix(head.weights),
        rowSums: head.rowSums.map(round),
        output: this.roundMatrix(head.output),
      })),
      combination: {
        concatenated: this.roundMatrix(concatenated),
        outputWeights,
        finalOutput: this.roundMatrix(finalOutput),
        formula: 'Concat(head_1, ..., head_h) × Wᴼ',
      },
      masking: {
        causalEnabled: causalMask,
        validTokens,
        paddingConvention:
          'true means a real token; false means padding. Padding positions are blocked as keys.',
        causalMask: causalMaskMatrix,
        paddingMask: paddingMaskMatrix,
        combinedMask,
        fullyMaskedRowBehavior:
          'All weights and the resulting head output for a fully masked query row are zero, avoiding NaN/Infinity. This may occur when early causal queries have only padded keys available.',
      },
      complexity: {
        attentionScores: `${numHeads} matrices of ${tokens.length} × ${tokens.length}`,
        approximateWork: 'O(sequenceLength² × dModel)',
        note: 'Attention score storage grows with numHeads × sequenceLength²; total work remains roughly quadratic in sequence length for fixed dModel.',
      },
    };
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
    outputDimension: number,
  ) {
    this.validateMatrix(matrix, name, inputDimension);
    if (matrix[0].length !== outputDimension) {
      throw new BadRequestException(
        `${name} must have shape ${inputDimension} × ${outputDimension}`,
      );
    }
  }

  private multiply(left: Matrix, right: Matrix): Matrix {
    if (!left.length || !right.length || left[0].length !== right.length) {
      throw new BadRequestException(
        'matrix dimensions do not match for multiplication',
      );
    }
    return left.map((row) =>
      right[0].map((_, column) =>
        row.reduce(
          (sum, value, index) => sum + value * right[index][column],
          0,
        ),
      ),
    );
  }

  private splitHeads(matrix: Matrix, numHeads: number, headDim: number) {
    return Array.from({ length: numHeads }, (_, headIndex) =>
      matrix.map((row) =>
        row.slice(headIndex * headDim, (headIndex + 1) * headDim),
      ),
    );
  }

  private defaultProjection(dimension: number, projection: number): Matrix {
    // Three distinct, small, reproducible matrices stand in for learned Wq/Wk/Wv.
    const diagonals = [0.8, 0.7, 0.6];
    const offDiagonals = [0.1, -0.08, 0.06];
    return Array.from({ length: dimension }, (_, row) =>
      Array.from({ length: dimension }, (_, column) => {
        if (row === column) return diagonals[projection];
        if (column === (row + 1) % dimension) {
          return offDiagonals[projection];
        }
        return 0;
      }),
    );
  }

  private defaultOutputProjection(dimension: number): Matrix {
    return Array.from({ length: dimension }, (_, row) =>
      Array.from({ length: dimension }, (_, column) =>
        row === column ? 0.8 : column === (row + 1) % dimension ? 0.2 : 0,
      ),
    );
  }

  private roundMatrix(matrix: Matrix) {
    return matrix.map((row) => row.map(round));
  }
}
