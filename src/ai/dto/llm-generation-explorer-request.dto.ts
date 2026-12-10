import type { GenerationStrategy } from '../llm-generation-explorer.service';

export class LlmGenerationExplorerRequestDto {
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
