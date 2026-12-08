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
      'Input tokens → encoder stack → contextual representations.',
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
      'Prompt and generated tokens → causal decoder stack → next-token distribution.',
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
      'Source tokens → encoder representations → decoder generates target tokens.',
  },
];

@Injectable()
export class TransformerExplorerService {
  explore(request: TransformerExplorerRequest = {}) {
    if (!request || typeof request !== 'object') {
      throw new BadRequestException('request body must be a JSON object');
    }
    const text = request.text ?? 'Transformers process language.';
    if (typeof text !== 'string' || text.trim().length === 0) {
      throw new BadRequestException('text must be a non-empty string');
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

    const tokenRepresentations = tokens.map((token, position) => {
      const tokenEmbedding = this.educationalEmbedding(
        token.tokenId,
        embeddingDimension,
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
        unknownToken: { text: '<unk>', tokenId: 1 },
        tokens,
        tokenIds: tokens.map((token) => token.tokenId),
        tokenIdExplanation:
          'A token ID is an integer lookup key in this small vocabulary; it is not the token meaning or a vector.',
      },
      embeddings: {
        kind: 'deterministic educational vectors',
        dimension: embeddingDimension,
        tokenIdVsEmbedding:
          'Token IDs are discrete integers. Embeddings are dense numeric vectors derived deterministically from each ID for demonstration; these are not learned model weights.',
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
          structure:
            'linear expansion → activation (e.g. GELU) → linear projection',
          role: 'Transforms each position representation independently after attention mixing.',
          computed: false,
        },
        residualConnections:
          'Add a sublayer input to its output to provide a direct information and gradient path.',
        layerNormalization:
          'Normalizes features within a token representation to help stabilize model optimization.',
        note: 'Real models differ in normalization order and implementation details.',
      },
      generation,
    };
  }

  educationalEmbedding(tokenId: number, dimension: number): number[] {
    return Array.from({ length: dimension }, (_, index) =>
      round(Math.sin((tokenId + 1) * (index + 1) * 12.9898) * 10000),
    );
  }

  sinusoidalPositionEncoding(position: number, dimension: number): number[] {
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
