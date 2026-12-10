import { BadRequestException } from '@nestjs/common';
import { LlmGenerationExplorerService } from './llm-generation-explorer.service';

describe('LlmGenerationExplorerService', () => {
  const service = new LlmGenerationExplorerService();

  it('converts toy logits to a finite normalized probability distribution', () => {
    const probabilities = service.softmax([10000, 9999, -10000]);
    expect(probabilities.reduce((sum, value) => sum + value, 0)).toBeCloseTo(
      1,
      10,
    );
    expect(probabilities.every(Number.isFinite)).toBe(true);
    expect(probabilities[0]).toBeGreaterThan(probabilities[1]);
  });

  it('shows temperature-scaled distributions and keeps high temperature flatter', () => {
    const low = service.explore({
      vocabulary: ['a', 'b'],
      logits: [4, 1],
      strategy: 'greedy',
      maxNewTokens: 1,
      temperature: 0.5,
    });
    const high = service.explore({
      vocabulary: ['a', 'b'],
      logits: [4, 1],
      strategy: 'greedy',
      maxNewTokens: 1,
      temperature: 2,
    });
    const lowProbabilities = (
      low.steps[0] as { probabilitiesAfterTemperature: number[] }
    ).probabilitiesAfterTemperature;
    const highProbabilities = (
      high.steps[0] as { probabilitiesAfterTemperature: number[] }
    ).probabilitiesAfterTemperature;
    expect(lowProbabilities[0]).toBeGreaterThan(highProbabilities[0]);
  });

  it('filters with deterministic Top-K tie ordering and clips K to vocabulary size', () => {
    const result = service.explore({
      vocabulary: ['a', 'b', 'c'],
      logits: [3, 3, 1],
      topK: 9,
      strategy: 'greedy',
      maxNewTokens: 1,
    });
    expect(result.steps[0].appliedTopK).toBe(3);
    expect(
      (result.steps[0] as { topKCandidates: string[] }).topKCandidates,
    ).toEqual(['a', 'b', 'c']);

    const tied = service.explore({
      vocabulary: ['a', 'b', 'c'],
      logits: [3, 3, 1],
      topK: 1,
      strategy: 'greedy',
      maxNewTokens: 1,
    });
    expect(
      (tied.steps[0] as { topKCandidates: string[] }).topKCandidates,
    ).toEqual(['a']);
  });

  it('keeps the Top-P candidate that crosses the cumulative threshold and renormalizes', () => {
    const result = service.explore({
      vocabulary: ['a', 'b', 'c'],
      logits: [3, 2, 0],
      topP: 0.8,
      strategy: 'greedy',
      maxNewTokens: 1,
    });
    const step = result.steps[0];
    expect(step.topPCandidates).toEqual(['a', 'b']);
    const finalProbabilities = step.finalProbabilities as number[];
    expect(finalProbabilities[2]).toBe(0);
    expect(finalProbabilities.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
  });

  it('reproduces seeded sampling and exposes unseeded non-determinism status', () => {
    const request = {
      vocabulary: ['a', 'b', 'c'],
      logits: [0, 0, 0],
      maxNewTokens: 5,
      seed: 81,
    };
    expect(service.explore(request)).toEqual(service.explore(request));
    expect(service.explore({ ...request, seed: undefined }).reproducible).toBe(
      false,
    );
  });

  it('uses greedy argmax and creates an inspectable autoregressive loop', () => {
    const result = service.explore({
      promptTokens: ['hello'],
      vocabulary: ['no', 'yes'],
      stepLogits: [
        [0, 2],
        [3, 0],
      ],
      strategy: 'greedy',
      maxNewTokens: 2,
    });
    expect(result.generatedTokens).toEqual(['yes', 'no']);
    expect(result.steps[1].currentContextTokens).toEqual(['hello', 'yes']);
    expect(result.steps[0].selectedByGreedy).toBe('yes');
  });

  it('stops on a multi-token sequence across generated steps and includes it in output', () => {
    const result = service.explore({
      vocabulary: ['A', 'B', 'X'],
      stepLogits: [
        [10, 0, 0],
        [0, 10, 0],
        [0, 0, 10],
      ],
      strategy: 'greedy',
      maxNewTokens: 5,
      stopSequences: [['A', 'B']],
    });
    expect(result.generatedTokens).toEqual(['A', 'B']);
    expect(result.stopReason).toBe('stop_sequence');
    expect(result.matchedStopSequence).toEqual(['A', 'B']);
    expect(result.stopSequenceIncludedInOutput).toBe(true);
  });

  it('stops on EOS and on the maximum token limit', () => {
    const eos = service.explore({
      vocabulary: ['<eos>', 'more'],
      logits: [5, 0],
      maxNewTokens: 8,
      strategy: 'greedy',
    });
    const limit = service.explore({
      vocabulary: ['more', '<eos>'],
      logits: [5, 0],
      maxNewTokens: 2,
      strategy: 'greedy',
    });
    expect(eos.stopReason).toBe('eos');
    expect(eos.generatedTokens).toEqual(['<eos>']);
    expect(limit.generatedTokens).toHaveLength(2);
    expect(limit.stopReason).toBe('max_new_tokens');
  });

  it('rejects invalid vocabulary, logits, temperature, filters, seeds, and stop sequences', () => {
    expect(() => service.explore({ vocabulary: ['a', 'a'] })).toThrow(
      BadRequestException,
    );
    expect(() =>
      service.explore({ vocabulary: ['a'], logits: [Number.NaN] }),
    ).toThrow(BadRequestException);
    expect(() => service.explore({ temperature: 0 })).toThrow(
      BadRequestException,
    );
    expect(() => service.explore({ topK: 0 })).toThrow(BadRequestException);
    expect(() => service.explore({ topP: 0 })).toThrow(BadRequestException);
    expect(() => service.explore({ seed: -1 })).toThrow(BadRequestException);
    expect(() => service.explore({ stopSequences: [[]] })).toThrow(
      BadRequestException,
    );
  });
});
