import { BadRequestException } from '@nestjs/common';
import { TransformerExplorerService } from './transformer-explorer.service';

describe('TransformerExplorerService', () => {
  const service = new TransformerExplorerService();

  it('tokenizes text with the documented educational tokenizer', () => {
    const result = service.explore({ text: 'Transformers process language.' });

    expect(result.tokenizer.name).toBe('Educational regex tokenizer');
    expect(result.tokenizer.productionGrade).toBe(false);
    expect(result.tokenizer.tokens.map(({ text }) => text)).toEqual([
      'Transformers',
      'process',
      'language',
      '.',
    ]);
    expect(result.tokenizer.tokens.map(({ tokenId }) => tokenId)).toEqual([
      4, 5, 6, 1,
    ]);
    expect(result.tokenizer.tokens[3]).toMatchObject({
      vocabularyToken: '<unk>',
      isUnknown: true,
    });
  });

  it('keeps token IDs discrete and creates the requested embedding dimension', () => {
    const result = service.explore({ text: 'hello', embeddingDimension: 6 });
    const token = result.tokenizer.tokens[0];
    const representation = result.embeddings.representations[0];

    expect(token?.tokenId).toBe(32);
    expect(representation?.tokenId).toBe(32);
    expect(representation?.tokenEmbedding).toHaveLength(6);
    expect(representation?.positionalEncoding).toHaveLength(6);
    expect(representation?.embeddingPlusPosition).toHaveLength(6);
    expect(result.embeddings.tokenIdVsEmbedding).toContain('discrete integers');
    expect(service.educationalEmbedding(32, 6)).toEqual(
      service.educationalEmbedding(32, 6),
    );
  });

  it('computes sinusoidal positional values independently of attention', () => {
    expect(service.sinusoidalPositionEncoding(0, 4)).toEqual([0, 1, 0, 1]);
    expect(service.sinusoidalPositionEncoding(1, 4)).toEqual([
      0.841471, 0.540302, 0.01, 0.99995,
    ]);
    expect(
      service.explore().embeddings.positionalEncoding.separateFromAttention,
    ).toBe(true);
  });

  it('describes encoder-only, decoder-only and encoder-decoder configurations', () => {
    const result = service.explore();
    const architectures = result.architectureConfigurations;

    expect(architectures.map(({ id }) => id)).toEqual([
      'encoder-only',
      'decoder-only',
      'encoder-decoder',
    ]);
    expect(architectures[0]).toMatchObject({
      hasEncoder: true,
      hasDecoder: false,
      usesCausalMask: false,
    });
    expect(architectures[1]).toMatchObject({
      hasEncoder: false,
      hasDecoder: true,
      usesCausalMask: true,
    });
    expect(architectures[2]).toMatchObject({
      hasEncoder: true,
      hasDecoder: true,
      usesCausalMask: true,
    });
    expect(result.simplifiedTransformerBlock.implementedAsModel).toBe(false);
  });

  it('stops the toy autoregressive trace when its EOS token is selected', () => {
    const result = service.simulateAutoregressiveGeneration(['hello'], 6);

    expect(result.generatedTokens).toEqual([
      'learn',
      'patterns',
      'from',
      'context',
    ]);
    expect(result.stopReason).toBe('eos');
    expect(result.steps.at(-1)).toMatchObject({
      selectedNextToken: '<eos>',
      stop: true,
      previouslyGeneratedTokens: ['learn', 'patterns', 'from', 'context'],
    });
    expect(result.actualLlmInference).toBe(false);
  });

  it('stops generation at the configured maximum when EOS was not selected', () => {
    const result = service.simulateAutoregressiveGeneration(['hello'], 2);

    expect(result.generatedTokens).toEqual(['learn', 'patterns']);
    expect(result.steps).toHaveLength(2);
    expect(result.stopReason).toBe('max_new_tokens');
  });

  it('rejects invalid text and out-of-range simulation settings', () => {
    expect(() => service.explore({ text: '  ' })).toThrow(BadRequestException);
    expect(() => service.explore(null as unknown as { text?: string })).toThrow(
      BadRequestException,
    );
    expect(() => service.explore({ embeddingDimension: 1 })).toThrow(
      BadRequestException,
    );
    expect(() => service.explore({ maxNewTokens: 0 })).toThrow(
      BadRequestException,
    );
  });
});
