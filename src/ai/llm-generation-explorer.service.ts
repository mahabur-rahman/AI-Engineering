import { BadRequestException, Injectable } from '@nestjs/common';

export type GenerationStrategy = 'sample' | 'greedy';

export interface LlmGenerationExplorerRequest {
  promptTokens?: string[];
  vocabulary?: string[];
  logits?: number[];
  stepLogits?: number[][];
  maxNewTokens?: number;
  strategy?: GenerationStrategy;
  temperature?: number;
  topK?: number;
  topP?: number;
  seed?: number;
  stopSequences?: string[][];
}

const DEFAULT_VOCABULARY = ['the', 'answer', 'is', 'known', '<eos>'];
const DEFAULT_LOGITS = [2.2, 1.4, 0.8, 0.2, -0.5];
const DEFAULT_MAX_NEW_TOKENS = 6;
const MAX_NEW_TOKENS = 32;

interface DistributionResult {
  temperatureScaledLogits: number[];
  topKLogits: number[];
  probabilitiesBeforeTemperature: number[];
  probabilitiesAfterTemperature: number[];
  topKProbabilities: number[];
  finalProbabilities: number[];
  appliedTopK: number | null;
  topKCandidates: number[];
  topPCandidates: number[];
}

@Injectable()
export class LlmGenerationExplorerService {
  explore(request: LlmGenerationExplorerRequest = {}) {
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      throw new BadRequestException('request body must be a JSON object');
    }

    const vocabulary = request.vocabulary ?? DEFAULT_VOCABULARY;
    if (
      !Array.isArray(vocabulary) ||
      vocabulary.length === 0 ||
      !vocabulary.every(
        (token) => typeof token === 'string' && token.length > 0,
      ) ||
      new Set(vocabulary).size !== vocabulary.length
    ) {
      throw new BadRequestException(
        'vocabulary must contain unique, non-empty token strings',
      );
    }
    const promptTokens = request.promptTokens ?? ['<prompt>'];
    if (
      !Array.isArray(promptTokens) ||
      !promptTokens.every((token) => typeof token === 'string')
    ) {
      throw new BadRequestException('promptTokens must be an array of strings');
    }
    const maxNewTokens = request.maxNewTokens ?? DEFAULT_MAX_NEW_TOKENS;
    if (
      !Number.isInteger(maxNewTokens) ||
      maxNewTokens < 1 ||
      maxNewTokens > MAX_NEW_TOKENS
    ) {
      throw new BadRequestException(
        `maxNewTokens must be an integer between 1 and ${MAX_NEW_TOKENS}`,
      );
    }
    const strategy = request.strategy ?? 'sample';
    if (strategy !== 'sample' && strategy !== 'greedy') {
      throw new BadRequestException('strategy must be sample or greedy');
    }
    const temperature = request.temperature ?? 1;
    if (!Number.isFinite(temperature) || temperature <= 0 || temperature > 5) {
      throw new BadRequestException(
        'temperature must be greater than 0 and at most 5',
      );
    }
    if (
      request.topK !== undefined &&
      (!Number.isInteger(request.topK) || request.topK < 1)
    ) {
      throw new BadRequestException('topK must be a positive integer');
    }
    const topP = request.topP;
    if (
      topP !== undefined &&
      (!Number.isFinite(topP) || topP <= 0 || topP > 1)
    ) {
      throw new BadRequestException(
        'topP must be greater than 0 and at most 1',
      );
    }
    if (
      request.seed !== undefined &&
      (!Number.isInteger(request.seed) ||
        request.seed < 0 ||
        request.seed > 0xffffffff)
    ) {
      throw new BadRequestException(
        'seed must be an integer between 0 and 4294967295',
      );
    }
    const stopSequences = request.stopSequences ?? [];
    if (
      !Array.isArray(stopSequences) ||
      stopSequences.some(
        (sequence) =>
          !Array.isArray(sequence) ||
          sequence.length === 0 ||
          !sequence.every(
            (token) => typeof token === 'string' && token.length > 0,
          ),
      )
    ) {
      throw new BadRequestException(
        'stopSequences must be arrays of one or more non-empty tokens',
      );
    }

    const stepLogits = this.resolveStepLogits(request, vocabulary.length);
    let rngState = request.seed;
    const generatedTokens: string[] = [];
    const steps: Array<Record<string, unknown>> = [];
    let stopReason: 'eos' | 'stop_sequence' | 'max_new_tokens' =
      'max_new_tokens';
    let matchedStopSequence: string[] | null = null;

    for (let step = 0; step < maxNewTokens; step += 1) {
      const logits = stepLogits[Math.min(step, stepLogits.length - 1)];
      const distribution = this.createDistribution(
        logits,
        temperature,
        request.topK,
        topP,
      );
      const greedyIndex = this.argmax(logits);
      let selectedIndex: number;
      let randomDraw: number | null = null;
      if (strategy === 'greedy') {
        selectedIndex = greedyIndex;
      } else {
        const draw = this.random01(rngState);
        randomDraw = draw.value;
        if (rngState !== undefined) rngState = draw.nextState;
        selectedIndex = this.sample(
          distribution.finalProbabilities,
          draw.value,
        );
      }
      const selectedToken = vocabulary[selectedIndex];
      generatedTokens.push(selectedToken);
      const sequence = [...promptTokens, ...generatedTokens];
      matchedStopSequence =
        stopSequences.find((candidate) =>
          this.endsWithSequence(sequence, candidate),
        ) ?? null;
      const stopTokenSelected = selectedToken === '<eos>';
      const shouldStop = matchedStopSequence !== null || stopTokenSelected;
      steps.push({
        step: step + 1,
        inputTokens: [...promptTokens],
        previouslyGeneratedTokens: generatedTokens.slice(0, -1),
        currentContextTokens: [
          ...promptTokens,
          ...generatedTokens.slice(0, -1),
        ],
        logits: [...logits],
        probabilitiesBeforeTemperature:
          distribution.probabilitiesBeforeTemperature,
        temperature,
        temperatureScaledLogits: distribution.temperatureScaledLogits,
        probabilitiesAfterTemperature:
          distribution.probabilitiesAfterTemperature,
        appliedTopK: distribution.appliedTopK,
        topKLogits: distribution.topKLogits,
        topKProbabilities: distribution.topKProbabilities,
        topKCandidates: distribution.topKCandidates.map(
          (index) => vocabulary[index],
        ),
        appliedTopP: topP ?? null,
        topPCandidates: distribution.topPCandidates.map(
          (index) => vocabulary[index],
        ),
        finalProbabilities: distribution.finalProbabilities,
        strategy,
        selectedToken,
        selectedByGreedy:
          strategy === 'greedy' ? vocabulary[greedyIndex] : null,
        randomDraw,
        stop: shouldStop,
        stopSequence: matchedStopSequence,
        stopTokenSelected,
      });
      if (shouldStop) {
        stopReason = matchedStopSequence
          ? 'stop_sequence'
          : stopTokenSelected
            ? 'eos'
            : 'max_new_tokens';
        break;
      }
    }

    return {
      educationalOnly: true,
      disclaimer:
        'Uses supplied or fixed toy logits. This is not a trained LLM and does not call Ollama or another model.',
      vocabulary,
      promptTokens,
      suppliedLogits: request.logits ?? null,
      suppliedStepLogits: request.stepLogits ?? null,
      maxNewTokens,
      strategy,
      seed: request.seed ?? null,
      reproducible: strategy === 'greedy' || request.seed !== undefined,
      samplingOrder:
        'raw logits → temperature division → Top-K filter → stable softmax → Top-P nucleus filter → renormalize → greedy selection or sampling',
      generatedTokens,
      finalTokens: [...promptTokens, ...generatedTokens],
      stopReason,
      matchedStopSequence,
      stopSequenceIncludedInOutput: true,
      actualLlmInference: false,
      steps,
    };
  }

  softmax(logits: number[]): number[] {
    if (!Array.isArray(logits) || logits.length === 0) {
      throw new BadRequestException('logits must be a non-empty array');
    }
    if (logits.some((value) => Number.isNaN(value) || value === Infinity)) {
      throw new BadRequestException(
        'logits must not contain NaN or positive Infinity',
      );
    }
    const finite = logits.filter(Number.isFinite);
    if (finite.length === 0) {
      throw new BadRequestException('at least one logit must be finite');
    }
    const maximum = Math.max(...finite);
    const exponentials = logits.map((value) =>
      Number.isFinite(value) ? Math.exp(value - maximum) : 0,
    );
    const total = exponentials.reduce((sum, value) => sum + value, 0);
    return exponentials.map((value) => value / total);
  }

  private resolveStepLogits(
    request: LlmGenerationExplorerRequest,
    vocabularySize: number,
  ): number[][] {
    const rows = request.stepLogits ?? [request.logits ?? DEFAULT_LOGITS];
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new BadRequestException(
        'stepLogits must contain at least one logits row',
      );
    }
    rows.forEach((row, index) => {
      if (
        !Array.isArray(row) ||
        row.length !== vocabularySize ||
        row.some((value) => !Number.isFinite(value))
      ) {
        throw new BadRequestException(
          `stepLogits[${index}] must contain ${vocabularySize} finite numbers`,
        );
      }
    });
    return rows;
  }

  private createDistribution(
    logits: number[],
    temperature: number,
    topK?: number,
    topP?: number,
  ): DistributionResult {
    const probabilitiesBeforeTemperature = this.softmax(logits);
    const temperatureScaledLogits = logits.map((value) => value / temperature);
    if (temperatureScaledLogits.some((value) => !Number.isFinite(value))) {
      throw new BadRequestException(
        'temperature scaling produced non-finite logits',
      );
    }
    const probabilitiesAfterTemperature = this.softmax(temperatureScaledLogits);
    const appliedTopK =
      topK === undefined ? null : Math.min(topK, logits.length);
    const topKCandidates =
      appliedTopK === null
        ? logits.map((_value, index) => index)
        : this.rank(logits).slice(0, appliedTopK);
    const retainedByK = new Set(topKCandidates);
    const topKLogits = temperatureScaledLogits.map((value, index) =>
      retainedByK.has(index) ? value : Number.NEGATIVE_INFINITY,
    );
    const topKProbabilities = this.softmax(topKLogits);

    let topPCandidates = [...topKCandidates];
    let finalProbabilities = topKProbabilities;
    if (topP !== undefined) {
      const ranked = topKCandidates
        .map((index) => ({ index, probability: topKProbabilities[index] }))
        .sort(
          (left, right) =>
            right.probability - left.probability || left.index - right.index,
        );
      topPCandidates = [];
      let cumulative = 0;
      for (const candidate of ranked) {
        topPCandidates.push(candidate.index);
        cumulative += candidate.probability;
        if (cumulative >= topP) break;
      }
      const retainedByP = new Set(topPCandidates);
      const filtered = topKProbabilities.map((value, index) =>
        retainedByP.has(index) ? value : 0,
      );
      const normalizer = filtered.reduce((sum, value) => sum + value, 0);
      finalProbabilities = filtered.map((value) => value / normalizer);
    }

    return {
      temperatureScaledLogits,
      topKLogits,
      probabilitiesBeforeTemperature,
      probabilitiesAfterTemperature,
      topKProbabilities,
      finalProbabilities,
      appliedTopK,
      topKCandidates,
      topPCandidates,
    };
  }

  private rank(values: number[]): number[] {
    return values
      .map((value, index) => ({ value, index }))
      .sort(
        (left, right) => right.value - left.value || left.index - right.index,
      )
      .map(({ index }) => index);
  }

  private argmax(values: number[]): number {
    return this.rank(values)[0];
  }

  private sample(probabilities: number[], draw: number): number {
    let cumulative = 0;
    for (let index = 0; index < probabilities.length; index += 1) {
      cumulative += probabilities[index];
      if (draw < cumulative) return index;
    }
    return probabilities.length - 1;
  }

  private endsWithSequence(tokens: string[], sequence: string[]): boolean {
    return (
      sequence.length <= tokens.length &&
      sequence.every(
        (token, index) =>
          tokens[tokens.length - sequence.length + index] === token,
      )
    );
  }

  private random01(state: number | undefined): {
    value: number;
    nextState: number;
  } {
    if (state === undefined) {
      const value = Math.random();
      return { value, nextState: 0 };
    }
    let nextState = state >>> 0;
    if (nextState === 0) nextState = 0x6d2b79f5;
    nextState = Math.imul(nextState ^ (nextState >>> 15), nextState | 1);
    nextState ^=
      nextState + Math.imul(nextState ^ (nextState >>> 7), nextState | 61);
    nextState >>>= 0;
    const value = ((nextState ^ (nextState >>> 14)) >>> 0) / 4294967296;
    return { value, nextState };
  }
}
