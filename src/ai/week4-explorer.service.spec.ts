import { BadRequestException } from '@nestjs/common';
import { GroundingExplorerService } from './grounding-explorer.service';
import { LlmGenerationExplorerService } from './llm-generation-explorer.service';
import { MultiHeadAttentionExplorerService } from './multi-head-attention-explorer.service';
import { TransformerExplorerService } from './transformer-explorer.service';
import { SelfAttentionExplorerService } from './self-attention-explorer.service';
import { Week4ExplorerService } from './week4-explorer.service';
import { HybridRetrievalService } from '../retrieval/hybrid-retrieval.service';

describe('Week4ExplorerService', () => {
  let service: Week4ExplorerService;

  beforeEach(() => {
    const transformer = new TransformerExplorerService();
    const attention = new MultiHeadAttentionExplorerService(
      transformer,
      new SelfAttentionExplorerService(transformer),
    );
    const grounding = new GroundingExplorerService({
      search: jest.fn().mockResolvedValue([]),
    } as unknown as HybridRetrievalService);
    service = new Week4ExplorerService(
      transformer,
      attention,
      new LlmGenerationExplorerService(),
      grounding,
    );
  });

  it('composes tokenization, multi-head block, sampling, and grounding with consistent shapes', async () => {
    const result = await service.explore({
      text: 'hello world',
      embeddingDimension: 4,
      numHeads: 2,
      causalMask: true,
      generation: {
        strategy: 'greedy',
        vocabulary: ['done', '<eos>'],
        logits: [2, 0],
        maxNewTokens: 2,
      },
      grounding: {
        question: 'How long for refund review?',
        toolTopic: 'refund',
      },
    });
    expect(result.stages.architecture.tokenizer.tokens).toHaveLength(2);
    expect(result.stages.attention.heads).toHaveLength(2);
    expect(result.stages.transformerBlock.outputShape).toEqual([2, 4]);
    expect(
      result.stages.transformerBlock.feedForwardResidual[0][0],
    ).toBeCloseTo(
      result.stages.transformerBlock.attentionResidual[0][0] +
        result.stages.transformerBlock.feedForward[0].output[0],
      5,
    );
    expect(
      result.stages.transformerBlock.output.flat().every(Number.isFinite),
    ).toBe(true);
    expect(result.stages.generation.generatedTokens).toEqual(['done', 'done']);
    expect(result.stages.grounding.toolResult?.acceptedTopic).toBe('refund');
    expect(result.integration.order).toContain(
      'toy logits and next-token decoding',
    );
  });

  it('rejects empty integrated input', async () => {
    await expect(service.explore({ text: '  ' })).rejects.toThrow(
      BadRequestException,
    );
  });
});
