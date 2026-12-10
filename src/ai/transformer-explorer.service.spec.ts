import { BadRequestException } from '@nestjs/common';
import { TransformerExplorerService } from './transformer-explorer.service';

describe('TransformerExplorerService', () => {
  const service = new TransformerExplorerService();

  it('tokenizes text with the documented educational tokenizer', () => {
    const result = service.explore({ text: 'Transformers process language.' });

    expect(result.tokenizer.name).toBe('Educational regex tokenizer');
    expect(result.tokenizer.productionGrade).toBe(false);
    expect(result.tokenizer.tokenToId.transformers).toBe(4);
    expect(result.tokenizer.idToToken['4']).toBe('transformers');
    expect(result.tokenizer.specialTokens).toMatchObject({
      padding: { token: '<pad>', tokenId: 0 },
      unknown: { token: '<unk>', tokenId: 1 },
      endOfSequence: { token: '<eos>', tokenId: 2 },
    });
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

  it('assigns the same vocabulary ID to repeated tokens and handles empty input', () => {
    const repeated = service.explore({ text: 'hello hello HELLO' });
    const empty = service.explore({ text: '' });

    expect(repeated.tokenizer.tokenIds).toEqual([32, 32, 32]);
    expect(empty.tokenizer.tokens).toEqual([]);
    expect(empty.tokenizer.tokenIds).toEqual([]);
    expect(empty.embeddings.representations).toEqual([]);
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
    expect(service.createEducationalEmbeddingTable(6)[32]).toEqual(
      service.createEducationalEmbeddingTable(6)[32],
    );
    expect(
      representation?.tokenEmbedding.every((value) => Math.abs(value) <= 0.1),
    ).toBe(true);
  });

  it('adds positional information at a visible scale to the token vector', () => {
    const result = service.explore({
      text: 'hello world',
      embeddingDimension: 4,
    });
    const representation = result.embeddings.representations[0];

    expect(
      representation?.embeddingPlusPosition.map((value, index) =>
        Number(
          (value - (representation.tokenEmbedding[index] ?? 0)).toFixed(6),
        ),
      ),
    ).toEqual(representation?.positionalEncoding);
  });

  it('uses the unknown-token embedding row for an invalid token ID', () => {
    const table = service.createEducationalEmbeddingTable(4);

    expect(table).toHaveLength(48);
    expect(service.lookupEducationalEmbedding(table, 999)).toEqual(table[1]);
    expect(service.lookupEducationalEmbedding(table, -1)).toEqual(table[1]);
  });

  it('computes sinusoidal positional values independently of attention', () => {
    expect(service.sinusoidalPositionEncoding(0, 4)).toEqual([0, 1, 0, 1]);
    expect(service.sinusoidalPositionEncoding(1, 4)).toEqual([
      0.841471, 0.540302, 0.01, 0.99995,
    ]);
    expect(service.sinusoidalPositionEncoding(2, 4)).toEqual([
      0.909297, -0.416147, 0.019999, 0.9998,
    ]);
    expect(service.sinusoidalPositionEncoding(1, 6)).toHaveLength(6);
    expect(service.sinusoidalPositionEncoding(0, 6)).not.toEqual(
      service.sinusoidalPositionEncoding(1, 6),
    );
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
    expect(architectures[2]?.informationFlow).toContain('cross-attention');
    expect(architectures[0]?.informationFlow).toContain(
      'positional information',
    );
    expect(result.simplifiedTransformerBlock.implementedAsModel).toBe(false);
    expect(result.trainingVsInference.training.implemented).toBe(false);
    expect(result.generation.actualLlmInference).toBe(false);
  });

  it('computes the educational feed-forward network with deterministic weights', () => {
    const result = service.demonstrateFeedForwardNetwork([1, -1]);
    const configured = service.explore({ feedForwardHiddenDimension: 4 });

    expect(result.hiddenPreActivation).toEqual([1, -1, 2]);
    expect(result.hiddenActivation).toEqual([1, 0, 2]);
    expect(result.output).toEqual([2, -1]);
    expect(result.operatesPerToken).toBe(true);
    expect(
      configured.simplifiedTransformerBlock.feedForwardNetwork.demonstration
        .hiddenDimension,
    ).toBe(4);
    expect(
      configured.simplifiedTransformerBlock.feedForwardNetwork.demonstration,
    ).toMatchObject({
      hiddenPreActivation: [1, -1, 2, 0.5],
      hiddenActivation: [1, 0, 2, 0.5],
      output: [2.125, -0.875],
    });
  });

  it('adds a residual input element-wise to the sublayer output', () => {
    expect(service.demonstrateResidualConnection()).toMatchObject({
      formula: 'output[i] = input[i] + sublayerOutput[i]',
      input: [1, 2, 3],
      sublayerOutput: [0.1, 0.2, 0.3],
      output: [1.1, 2.2, 3.3],
    });
  });

  it('normalizes across features using population variance and epsilon', () => {
    const result = service.demonstrateLayerNormalization([1, 2, 3]);

    expect(result.mean).toBe(2);
    expect(result.variance).toBe(0.666667);
    expect(result.output).toEqual([-1.224736, 0, 1.224736]);
    expect(result.epsilon).toBe(1e-5);
    expect(service.demonstrateLayerNormalization([4, 4, 4]).output).toEqual([
      0, 0, 0,
    ]);
  });

  it('supports a dimension-preserving educational FFN for Transformer block composition', () => {
    const result = service.demonstrateFeedForwardVector([1, -1, 0.5, 2], 4);
    expect(result.inputDimension).toBe(4);
    expect(result.hiddenActivation).toHaveLength(4);
    expect(result.output).toHaveLength(4);
    expect(result.output.every(Number.isFinite)).toBe(true);
  });

  it('rejects invalid values for generalized FFN and layer normalization', () => {
    expect(() => service.demonstrateFeedForwardVector([Number.NaN])).toThrow(
      BadRequestException,
    );
    expect(() => service.demonstrateLayerNormalization([])).toThrow(
      BadRequestException,
    );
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
    expect(result.steps[1]?.currentContextTokens).toEqual(['hello', 'learn']);
    expect(result.finalContextTokens).toEqual([
      'hello',
      'learn',
      'patterns',
      'from',
      'context',
    ]);
    expect(result.actualLlmInference).toBe(false);
  });

  it('stops generation at the configured maximum when EOS was not selected', () => {
    const result = service.simulateAutoregressiveGeneration(['hello'], 2);

    expect(result.generatedTokens).toEqual(['learn', 'patterns']);
    expect(result.steps).toHaveLength(2);
    expect(result.stopReason).toBe('max_new_tokens');
  });

  it('rejects invalid text and out-of-range simulation settings', () => {
    expect(service.explore({ text: '  ' }).tokenizer.tokens).toEqual([]);
    expect(() => service.explore(null as unknown as { text?: string })).toThrow(
      BadRequestException,
    );
    expect(() => service.explore({ feedForwardInput: [1] })).toThrow(
      BadRequestException,
    );
    expect(() => service.explore({ feedForwardHiddenDimension: 9 })).toThrow(
      BadRequestException,
    );
    expect(() =>
      service.explore({ layerNormalizationInput: [1, Number.NaN] }),
    ).toThrow(BadRequestException);
    expect(() => service.explore({ embeddingDimension: 1 })).toThrow(
      BadRequestException,
    );
    expect(() => service.explore({ maxNewTokens: 0 })).toThrow(
      BadRequestException,
    );
  });
});
