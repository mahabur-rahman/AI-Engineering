import {
  LlmMessage,
  LlmModelInfo,
  LlmNormalizedResponse,
  LlmRequest,
  LlmStreamEvent,
} from './llm-api.types';

export const LLM_PROVIDER_ADAPTER = Symbol('LLM_PROVIDER_ADAPTER');

export interface LlmProviderAdapter {
  readonly provider: 'ollama';
  readonly capabilities: {
    streaming: boolean;
    cancellation: boolean;
    usageMetadata: boolean;
    toolCalling: boolean;
    structuredOutput: {
      jsonMode: boolean;
      jsonSchema: boolean;
      strictSchemaEnforcement: boolean;
      supportedSchemaFeatures: readonly string[];
      limitations: readonly string[];
    };
    roles: readonly ('system' | 'user' | 'assistant' | 'tool')[];
    parameters: readonly string[];
  };
  generate(
    request: LlmRequest,
    requestId: string,
    signal: AbortSignal,
  ): Promise<LlmNormalizedResponse>;
  stream(
    request: LlmRequest,
    requestId: string,
    signal: AbortSignal,
  ): AsyncIterable<LlmStreamEvent>;
  listModels(signal?: AbortSignal): Promise<LlmModelInfo[]>;
  checkHealth(
    signal?: AbortSignal,
  ): Promise<{ healthy: boolean; version?: string }>;
  toProviderMessages(messages: LlmMessage[]): unknown[];
}
