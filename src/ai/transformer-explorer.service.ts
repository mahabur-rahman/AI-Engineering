import { BadRequestException, Injectable } from '@nestjs/common';

const EDUCATIONAL_VOCABULARY = [
  '<pad>',
  '<unk>',
  '<eos>',
  'transformer',
  'transformers',
  'process',
  'language',
  'tokens',
  'token',
  'embeddings',
  'embedding',
  'position',
  'positions',
  'attention',
  'encoder',
  'decoder',
  'models',
  'model',
  'learn',
  'patterns',
  'from',
  'context',
  'the',
  'a',
  'is',
  'are',
  'an',
  'and',
  'of',
  'to',
  'next',
  'word',
  'hello',
  'world',
  'small',
  'text',
  'cat',
  'sat',
  'on',
  'mat',
  'what',
  'does',
  'mean',
  'residual',
  'feed-forward',
  'network',
  'layer',
  'normalization',
];

const TOKEN_ID_BY_TEXT = new Map(
  EDUCATIONAL_VOCABULARY.map((token, tokenId) => [token, tokenId]),
);

const TOY_GENERATION_SEQUENCE = ['learn', 'patterns', 'from', 'context'];

export interface TransformerExplorerRequest {
  text?: string;
  embeddingDimension?: number;
  maxNewTokens?: number;
  feedForwardInput?: number[];
  feedForwardHiddenDimension?: number;
  layerNormalizationInput?: number[];
}

export interface EducationalToken {
  text: string;
  tokenId: number;
  vocabularyToken: string;
  isUnknown: boolean;
}

export interface ArchitectureConfiguration {
  id: 'encoder-only' | 'decoder-only' | 'encoder-decoder';
  familyExample: string;
  hasEncoder: boolean;
  hasDecoder: boolean;
  usesCausalMask: boolean;
  attentionPattern: string;
  commonTasks: string[];
  informationFlow: string;
}

export interface GenerationStep {
  step: number;
  currentInputTokens: string[];
  currentContextTokens: string[];
  previouslyGeneratedTokens: string[];
  selectedNextToken: string;
  stop: boolean;
}

export const TRANSFORMER_ARCHITECTURES: ArchitectureConfiguration[] = [
  {
    id: 'encoder-only',
    familyExample: 'BERT-style',
    hasEncoder: true,
    hasDecoder: false,
    usesCausalMask: false,
    attentionPattern:
      'Bidirectional self-attention: each input position can use both left and right context.',
    commonTasks: [
      'classification',
      'token labeling',
      'masked-token representations',
    ],
    informationFlow:
      'Token IDs → token embeddings + positional information → stacked bidirectional encoder blocks → contextual output representations.',
  },
  {
    id: 'decoder-only',
    familyExample: 'GPT-style',
    hasEncoder: false,
    hasDecoder: true,
    usesCausalMask: true,
    attentionPattern:
      'Causal self-attention: a position can use only earlier positions and itself.',
    commonTasks: ['autoregressive text generation', 'completion'],
    informationFlow:
      'Prompt/generated token IDs → token embeddings + positional information → stacked causal decoder blocks → next-token prediction.',
  },
  {
    id: 'encoder-decoder',
    familyExample: 'T5-style',
    hasEncoder: true,
    hasDecoder: true,
    usesCausalMask: true,
    attentionPattern:
      'Bidirectional encoder self-attention; causal decoder self-attention; decoder can attend to encoder output.',
    commonTasks: ['translation', 'summarization', 'text-to-text tasks'],
    informationFlow:
      'Source token IDs → embeddings + positional information → stacked encoder blocks → decoder blocks with cross-attention to encoder output → generated target tokens.',
  },
];

@Injectable()
export class TransformerExplorerService {
  explore(request: TransformerExplorerRequest = {}) {
    if (!request || typeof request !== 'object') {
      throw new BadRequestException('request body must be a JSON object');
    }
    const text =
      request.text === undefined
        ? 'Transformers process language.'
        : request.text;
    if (typeof text !== 'string') {
      throw new BadRequestException('text must be a string');
    }

    const embeddingDimension = request.embeddingDimension ?? 4;
    if (
      !Number.isInteger(embeddingDimension) ||
      embeddingDimension < 2 ||
      embeddingDimension > 16
    ) {
      throw new BadRequestException(
        'embeddingDimension must be an integer between 2 and 16',
      );
    }

    const maxNewTokens = request.maxNewTokens ?? 6;
    if (
      !Number.isInteger(maxNewTokens) ||
      maxNewTokens < 1 ||
      maxNewTokens > 12
    ) {
      throw new BadRequestException(
        'maxNewTokens must be an integer between 1 and 12',
      );
    }
    const feedForwardInput = request.feedForwardInput ?? [1, -1];
    if (
      !Array.isArray(feedForwardInput) ||
      feedForwardInput.length !== 2 ||
      !feedForwardInput.every(Number.isFinite)
    ) {
      throw new BadRequestException(
        'feedForwardInput must contain exactly 2 finite numbers',
      );
    }
    const feedForwardHiddenDimension = request.feedForwardHiddenDimension ?? 3;
    if (
      !Number.isInteger(feedForwardHiddenDimension) ||
      feedForwardHiddenDimension < 2 ||
      feedForwardHiddenDimension > 8
    ) {
      throw new BadRequestException(
        'feedForwardHiddenDimension must be an integer between 2 and 8',
      );
    }
    const layerNormalizationInput = request.layerNormalizationInput ?? [
      1, 2, 3,
    ];
    if (
      !Array.isArray(layerNormalizationInput) ||
      layerNormalizationInput.length < 1 ||
      !layerNormalizationInput.every(Number.isFinite)
    ) {
      throw new BadRequestException(
        'layerNormalizationInput must contain finite numbers',
      );
    }

    const lexicalPieces: string[] =
      text.match(/[A-Za-z]+(?:['’][A-Za-z]+)?|\d+(?:\.\d+)?|[^\s]/g) ?? [];
    const tokens: EducationalToken[] = lexicalPieces.map((piece) => {
      const normalized = piece.toLowerCase();
      const tokenId = TOKEN_ID_BY_TEXT.get(normalized) ?? 1;
      return {
        text: piece,
        tokenId,
        vocabularyToken: EDUCATIONAL_VOCABULARY[tokenId] ?? '<unk>',
        isUnknown: tokenId === 1,
      };
    });

    const embeddingTable =
      this.createEducationalEmbeddingTable(embeddingDimension);
    const tokenRepresentations = tokens.map((token, position) => {
      const tokenEmbedding = this.lookupEducationalEmbedding(
        embeddingTable,
        token.tokenId,
      );
      const positionalEncoding = this.sinusoidalPositionEncoding(
        position,
        embeddingDimension,
      );
      return {
        token: token.text,
        tokenId: token.tokenId,
        tokenEmbedding,
        positionalEncoding,
        embeddingPlusPosition: tokenEmbedding.map((value, index) =>
          round(value + (positionalEncoding[index] ?? 0)),
        ),
      };
    });

    const generation = this.simulateAutoregressiveGeneration(
      tokens.map((token) => token.text),
      maxNewTokens,
    );

    return {
      educationalOnly: true,
      disclaimer:
        'This is a deterministic teaching simulation, not a trained Transformer and not actual LLM inference. Attention/Q-K-V calculations are intentionally omitted.',
      tokenizer: {
        name: 'Educational regex tokenizer',
        productionGrade: false,
        rule: 'Splits words, numbers, and punctuation; it is not BPE, WordPiece, or a model tokenizer.',
        vocabularySize: EDUCATIONAL_VOCABULARY.length,
        tokenToId: Object.fromEntries(
          EDUCATIONAL_VOCABULARY.map((token, tokenId) => [token, tokenId]),
        ),
        idToToken: Object.fromEntries(
          EDUCATIONAL_VOCABULARY.map((token, tokenId) => [tokenId, token]),
        ),
        specialTokens: {
          padding: { token: '<pad>', tokenId: 0 },
          unknown: { token: '<unk>', tokenId: 1 },
          endOfSequence: { token: '<eos>', tokenId: 2 },
        },
        unknownToken: { text: '<unk>', tokenId: 1 },
        invalidEmbeddingIdPolicy:
          'Embedding lookup falls back to the <unk> row (ID 1); it does not mutate or silently change the tokenizer output.',
        emptyInputBehavior: 'Returns an empty token list and token ID list.',
        tokens,
        tokenIds: tokens.map((token) => token.tokenId),
        tokenIdExplanation:
          'A token ID is an integer lookup key in this small vocabulary; it is not the token meaning or a vector.',
      },
      embeddings: {
        kind: 'deterministic educational vectors',
        dimension: embeddingDimension,
        embeddingTableRows: embeddingTable.length,
        unknownTokenIdFallback: 1,
        tokenIdVsEmbedding:
          'Token IDs are discrete integers. Embeddings are rows in a deterministic educational lookup table; they are not learned or pretrained model weights.',
        positionalEncoding: {
          method: 'sinusoidal',
          separateFromAttention: true,
          combination: 'token embedding + position vector, element by element',
        },
        representations: tokenRepresentations,
      },
      architectureConfigurations: TRANSFORMER_ARCHITECTURES,
      simplifiedTransformerBlock: {
        implementedAsModel: false,
        diagram:
          'input → LayerNorm → self-attention (concept only) → residual add → LayerNorm → feed-forward network → residual add → output',
        attention:
          'Shown as an architectural component only. Q/K/V projections, attention scores, masking operations, and attention output are not calculated.',
        feedForwardNetwork: {
          structure: 'linear expansion → ReLU activation → linear projection',
          role: 'Transforms each position representation independently after attention mixing.',
          computed: true,
          demonstration: this.demonstrateFeedForwardNetwork(
            feedForwardInput,
            feedForwardHiddenDimension,
          ),
        },
        residualConnections:
          'Add a sublayer input to its output to provide a direct information and gradient path.',
        residualDemonstration: this.demonstrateResidualConnection(),
        layerNormalization:
          'Normalizes features within a token representation to help stabilize model optimization.',
        layerNormalizationDemonstration: this.demonstrateLayerNormalization(
          layerNormalizationInput,
        ),
        stacking:
          'A Transformer stack repeats blocks; depth means composing multiple such blocks. This explorer describes stacking but does not execute a stack.',
        note: 'Real models differ in normalization order and implementation details.',
      },
      trainingVsInference: {
        training: {
          forwardPass:
            'Run input through the model to produce predictions or representations.',
          lossCalculation:
            'Compare predictions with training targets using a loss function.',
          backpropagation:
            'Compute gradients of loss with respect to model parameters.',
          parameterUpdates:
            'An optimizer applies gradients to update learned parameters.',
          implemented: false,
        },
        inference: {
          forwardPass:
            'Run input through fixed learned parameters to produce outputs.',
          lossCalculation: 'Not required for ordinary prediction.',
          backpropagation: 'Not performed for ordinary prediction.',
          parameterUpdates: 'Parameters remain fixed.',
          autoregressiveGeneration:
            'For a decoder model, append each selected next token to the context and repeat until EOS or a length limit.',
        },
      },
      generation,
    };
  }

  createEducationalEmbeddingTable(dimension: number): number[][] {
    if (!Number.isInteger(dimension) || dimension < 2 || dimension > 16) {
      throw new RangeError('dimension must be an integer between 2 and 16');
    }
    return EDUCATIONAL_VOCABULARY.map((_, tokenId) =>
      Array.from({ length: dimension }, (_unused, index) =>
        round(Math.sin((tokenId + 1) * (index + 1) * 12.9898) * 0.1),
      ),
    );
  }

  lookupEducationalEmbedding(
    embeddingTable: number[][],
    tokenId: number,
  ): number[] {
    const validId =
      Number.isInteger(tokenId) &&
      tokenId >= 0 &&
      tokenId < embeddingTable.length
        ? tokenId
        : 1;
    return [...(embeddingTable[validId] ?? embeddingTable[1] ?? [])];
  }

  demonstrateFeedForwardNetwork(input: number[], hiddenDimension = 3) {
    const inputToHiddenWeights = Array.from(
      { length: hiddenDimension },
      (_, index) => {
        if (index === 0) return [1, 0];
        if (index === 1) return [0, 1];
        if (index === 2) return [1, -1];
        const weight = 1 / (index + 1);
        return [weight, (index % 2 === 0 ? 1 : -1) * weight];
      },
    );
    const hiddenToOutputWeights = [
      inputToHiddenWeights.map((_weights, index) => {
        if (index === 0) return 1;
        if (index === 2) return 0.5;
        if (index > 2) return 1 / (index + 1);
        return 0;
      }),
      inputToHiddenWeights.map((_weights, index) => {
        if (index === 1) return 1;
        if (index === 2) return -0.5;
        if (index > 2) return index % 2 === 0 ? -0.25 : 0.25;
        return 0;
      }),
    ];
    const hiddenPreActivation = inputToHiddenWeights.map((weights) =>
      round(
        weights.reduce(
          (sum, weight, index) => sum + weight * (input[index] ?? 0),
          0,
        ),
      ),
    );
    const hiddenActivation = hiddenPreActivation.map((value) =>
      Math.max(0, value),
    );
    const output = hiddenToOutputWeights.map((weights) =>
      round(
        weights.reduce(
          (sum, weight, index) => sum + weight * (hiddenActivation[index] ?? 0),
          0,
        ),
      ),
    );

    return {
      input: [...input],
      inputDimension: input.length,
      inputToHiddenWeights,
      hiddenPreActivation,
      activation: 'ReLU',
      hiddenActivation,
      hiddenDimension: hiddenActivation.length,
      hiddenToOutputWeights,
      output,
      outputDimension: output.length,
      operatesPerToken: true,
      educationalOnly: true,
    };
  }

  demonstrateResidualConnection() {
    const input = [1, 2, 3];
    const sublayerOutput = [0.1, 0.2, 0.3];
    return {
      formula: 'output[i] = input[i] + sublayerOutput[i]',
      input,
      sublayerOutput,
      output: input.map((value, index) =>
        round(value + (sublayerOutput[index] ?? 0)),
      ),
      educationalOnly: true,
    };
  }

  demonstrateLayerNormalization(input: number[], epsilon = 1e-5) {
    if (
      !Array.isArray(input) ||
      input.length === 0 ||
      !input.every((value) => Number.isFinite(value))
    ) {
      throw new BadRequestException(
        'layer normalization input must contain finite numbers',
      );
    }
    if (!Number.isFinite(epsilon) || epsilon <= 0) {
      throw new BadRequestException(
        'layer normalization epsilon must be positive and finite',
      );
    }
    const mean = input.reduce((sum, value) => sum + value, 0) / input.length;
    const variance =
      input.reduce((sum, value) => sum + (value - mean) ** 2, 0) / input.length;
    const normalized = input.map((value) =>
      round((value - mean) / Math.sqrt(variance + epsilon)),
    );
    return {
      input: [...input],
      featureCount: input.length,
      mean: round(mean),
      variance: round(variance),
      epsilon,
      gamma: 1,
      beta: 0,
      formula: '(x - mean) / sqrt(variance + epsilon) * gamma + beta',
      output: normalized,
      varianceConvention: 'population variance (divide by feature count)',
      educationalOnly: true,
    };
  }

  /** A dModel-preserving FFN used when composing the educational Transformer block. */
  demonstrateFeedForwardVector(
    input: number[],
    hiddenDimension = input.length,
  ) {
    if (
      !Array.isArray(input) ||
      input.length === 0 ||
      !input.every((value) => Number.isFinite(value))
    ) {
      throw new BadRequestException(
        'feed-forward input must contain finite numbers',
      );
    }
    if (
      !Number.isInteger(hiddenDimension) ||
      hiddenDimension < 1 ||
      hiddenDimension > 32
    ) {
      throw new BadRequestException(
        'feedForwardHiddenDimension must be an integer between 1 and 32',
      );
    }

    const inputWeights = Array.from({ length: hiddenDimension }, (_, hidden) =>
      input.map((_value, feature) => {
        if (hidden === feature) return 0.5;
        return (hidden + feature) % 2 === 0 ? 0.1 : -0.1;
      }),
    );
    const hidden = inputWeights.map((weights) =>
      Math.max(
        0,
        weights.reduce((sum, weight, index) => sum + weight * input[index], 0),
      ),
    );
    const outputWeights = input.map((_value, feature) =>
      hidden.map((_hiddenValue, hiddenIndex) =>
        hiddenIndex === feature ? 0.5 : 0.1 / (hiddenIndex + 1),
      ),
    );
    const output = outputWeights.map((weights) =>
      round(
        weights.reduce((sum, weight, index) => sum + weight * hidden[index], 0),
      ),
    );
    return {
      input: [...input],
      inputDimension: input.length,
      inputWeights,
      hiddenPreActivation: inputWeights.map((weights) =>
        round(
          weights.reduce(
            (sum, weight, index) => sum + weight * input[index],
            0,
          ),
        ),
      ),
      activation: 'ReLU',
      hiddenActivation: hidden.map(round),
      hiddenDimension,
      outputWeights,
      output,
      outputDimension: output.length,
      educationalOnly: true,
    };
  }

  sinusoidalPositionEncoding(position: number, dimension: number): number[] {
    if (!Number.isInteger(position) || position < 0) {
      throw new RangeError('position must be a non-negative integer');
    }
    if (!Number.isInteger(dimension) || dimension < 2 || dimension > 16) {
      throw new RangeError('dimension must be an integer between 2 and 16');
    }
    return Array.from({ length: dimension }, (_, index) => {
      const angle =
        position / 10000 ** ((2 * Math.floor(index / 2)) / dimension);
      return round(index % 2 === 0 ? Math.sin(angle) : Math.cos(angle));
    });
  }

  simulateAutoregressiveGeneration(
    inputTokens: string[],
    maxNewTokens: number,
  ): {
    mode: 'deterministic-toy-simulation';
    currentInputTokens: string[];
    finalContextTokens: string[];
    generatedTokens: string[];
    steps: GenerationStep[];
    stopReason: 'eos' | 'max_new_tokens';
    actualLlmInference: false;
  } {
    const generatedTokens: string[] = [];
    const steps: GenerationStep[] = [];
    let stopReason: 'eos' | 'max_new_tokens' = 'max_new_tokens';

    for (let index = 0; index < maxNewTokens; index += 1) {
      const selectedNextToken = TOY_GENERATION_SEQUENCE[index] ?? '<eos>';
      const stop = selectedNextToken === '<eos>';
      steps.push({
        step: index + 1,
        currentInputTokens: [...inputTokens],
        currentContextTokens: [...inputTokens, ...generatedTokens],
        previouslyGeneratedTokens: [...generatedTokens],
        selectedNextToken,
        stop,
      });
      if (stop) {
        stopReason = 'eos';
        break;
      }
      generatedTokens.push(selectedNextToken);
    }

    return {
      mode: 'deterministic-toy-simulation',
      currentInputTokens: [...inputTokens],
      finalContextTokens: [...inputTokens, ...generatedTokens],
      generatedTokens,
      steps,
      stopReason,
      actualLlmInference: false,
    };
  }
}

function round(value: number): number {
  return Number(value.toFixed(6));
}
