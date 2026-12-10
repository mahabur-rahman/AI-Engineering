import { BadRequestException, Injectable } from '@nestjs/common';
import {
  GroundingExplorerService,
  type GroundingExplorerRequest,
} from './grounding-explorer.service';
import {
  LlmGenerationExplorerService,
  type LlmGenerationExplorerRequest,
} from './llm-generation-explorer.service';
import { MultiHeadAttentionExplorerService } from './multi-head-attention-explorer.service';
import { TransformerExplorerService } from './transformer-explorer.service';

export interface Week4ExplorerRequest {
  text?: string;
  embeddingDimension?: number;
  numHeads?: number;
  causalMask?: boolean;
  validTokens?: boolean[];
  generation?: LlmGenerationExplorerRequest;
  grounding?: Omit<GroundingExplorerRequest, 'question'> & {
    question?: string;
  };
}

@Injectable()
export class Week4ExplorerService {
  constructor(
    private readonly transformerExplorer: TransformerExplorerService,
    private readonly multiHeadAttention: MultiHeadAttentionExplorerService,
    private readonly generationExplorer: LlmGenerationExplorerService,
    private readonly groundingExplorer: GroundingExplorerService,
  ) {}

  async explore(request: Week4ExplorerRequest = {}) {
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      throw new BadRequestException('request body must be a JSON object');
    }
    const text = request.text ?? 'Transformers process language.';
    const embeddingDimension = request.embeddingDimension ?? 4;
    const numHeads = request.numHeads ?? 2;
    if (
      request.causalMask !== undefined &&
      typeof request.causalMask !== 'boolean'
    ) {
      throw new BadRequestException('causalMask must be a boolean');
    }

    const architecture = this.transformerExplorer.explore({
      text,
      embeddingDimension,
    });
    const tokens = architecture.tokenizer.tokens.map((token) => token.text);
    const input = architecture.embeddings.representations.map(
      (representation) => representation.embeddingPlusPosition,
    );
    if (input.length === 0) {
      throw new BadRequestException('text must contain at least one token');
    }

    // Pre-normalization block: x + MHA(LN(x)), then x2 + FFN(LN(x2)).
    const normalizedInput = input.map(
      (row) =>
        this.transformerExplorer.demonstrateLayerNormalization(row).output,
    );
    const multiHead = this.multiHeadAttention.explore({
      text,
      dModel: embeddingDimension,
      numHeads,
      inputVectors: normalizedInput,
      causalMask: request.causalMask,
      validTokens: request.validTokens,
    });
    const attentionResidual = input.map((row, rowIndex) =>
      row.map((value, column) =>
        Number(
          (value + multiHead.combination.finalOutput[rowIndex][column]).toFixed(
            6,
          ),
        ),
      ),
    );
    const normalizedAttentionResidual = attentionResidual.map(
      (row) =>
        this.transformerExplorer.demonstrateLayerNormalization(row).output,
    );
    const feedForward = normalizedAttentionResidual.map((row) =>
      this.transformerExplorer.demonstrateFeedForwardVector(
        row,
        embeddingDimension,
      ),
    );
    const feedForwardResidual = attentionResidual.map((row, rowIndex) =>
      row.map((value, column) =>
        Number((value + feedForward[rowIndex].output[column]).toFixed(6)),
      ),
    );
    const finalBlockOutput = feedForwardResidual.map(
      (row) =>
        this.transformerExplorer.demonstrateLayerNormalization(row).output,
    );

    const generation = this.generationExplorer.explore({
      ...request.generation,
      promptTokens: request.generation?.promptTokens ?? tokens,
    });
    const groundingRequest = request.grounding ?? {};
    const grounding = await this.groundingExplorer.explore({
      ...groundingRequest,
      question:
        groundingRequest.question ??
        `What information is available about ${text}?`,
      documents: groundingRequest.documents ?? [
        {
          id: 'week4-example-policy',
          title: 'Example policy context',
          content:
            'This educational context says refund requests are reviewed within five business days.',
        },
      ],
    });

    return {
      educationalOnly: true,
      disclaimer:
        'This composes small deterministic teaching modules. It is not a pretrained Transformer, trained LLM, or production factuality guarantee.',
      stages: {
        architecture: {
          tokenizer: architecture.tokenizer,
          embeddings: architecture.embeddings,
          architectureConfigurations: architecture.architectureConfigurations,
        },
        attention: multiHead,
        transformerBlock: {
          architecture:
            'pre-LayerNorm: x + MultiHeadAttention(LayerNorm(x)); x2 + FeedForward(LayerNorm(x2)); final LayerNorm shown for stable inspection',
          input: input.map((row) => [...row]),
          normalizedInput,
          attentionOutput: multiHead.combination.finalOutput,
          attentionResidual,
          normalizedAttentionResidual,
          feedForward: feedForward.map((result) => result),
          feedForwardResidual,
          output: finalBlockOutput,
          outputShape: [finalBlockOutput.length, embeddingDimension],
          educationalOnly: true,
        },
        generation,
        grounding,
      },
      integration: {
        order: [
          'tokenization',
          'token ids and embedding + positions',
          'multi-head self-attention with masks',
          'residual and layer normalization',
          'feed-forward and residual',
          'toy logits and next-token decoding',
          'retrieved/provided evidence, validation, and mock tool',
        ],
        trainingLifecycle: {
          topics: [
            'pre-training',
            'supervised fine-tuning',
            'instruction tuning',
            'RLHF',
            'distillation',
            'quantization',
          ],
          implementation: false,
          note: 'These lifecycle stages are conceptual only; no model training or quantization runs here.',
        },
        modelSelection: {
          factors: [
            'capability',
            'latency',
            'context length',
            'cost',
            'reliability',
            'tool support',
            'structured output',
            'privacy',
            'hosting constraints',
          ],
          recommendationForThisLaptop:
            'Use small local CPU-compatible models for actual inference; educational endpoints here do not load a model.',
        },
      },
    };
  }
}
