export type LlmRole = 'system' | 'user' | 'assistant' | 'tool';

export interface LlmToolCall {
  id: string;
  name: string;
  arguments: unknown;
}

export interface LlmToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface LlmMessage {
  role: LlmRole;
  content: string;
  toolName?: string;
  toolCallId?: string;
  toolCalls?: LlmToolCall[];
}

export interface LlmGenerationOptions {
  temperature: number;
  topP: number;
  maxOutputTokens: number;
  stop?: string[];
}

export interface LlmRequest {
  provider: 'ollama';
  model: string;
  messages: LlmMessage[];
  options: LlmGenerationOptions;
  /** Ollama accepts either JSON mode or a JSON Schema object in `format`. */
  format?: 'json' | Record<string, unknown>;
  tools?: LlmToolDefinition[];
}

export interface LlmUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  source: 'provider' | 'unavailable';
}

export interface LlmNormalizedResponse {
  requestId: string;
  provider: 'ollama';
  model: string;
  content: string;
  toolCalls?: LlmToolCall[];
  finishReason: string | null;
  usage: LlmUsage;
  latencyMs: number;
  status: 'completed';
}

export type LlmStreamEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'usage'; usage: LlmUsage }
  | { type: 'provider_metadata'; finishReason: string | null };

export interface LlmStreamResult {
  model: string;
  events: AsyncIterable<LlmStreamEvent>;
}

export interface LlmModelInfo {
  name: string;
  sizeBytes: number | null;
  modifiedAt: string | null;
  digest: string | null;
}

export interface LlmUsageRecord {
  requestId: string;
  provider: 'ollama';
  model: string;
  timestamp: string;
  latencyMs: number;
  status: 'completed' | 'failed' | 'cancelled';
  streaming: boolean;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  usageSource: 'provider' | 'unavailable';
  retries: number;
  errorCategory?: string;
}

export interface LlmProviderCapabilities {
  provider: 'ollama';
  configured: boolean;
  enabled: boolean;
  streaming: boolean;
  cancellation: boolean;
  usageMetadata: boolean;
  toolCalling: boolean;
  roles: LlmRole[];
  parameters: string[];
  authentication: 'local-runtime';
  structuredOutput: {
    jsonMode: boolean;
    jsonSchema: boolean;
    strictSchemaEnforcement: boolean;
    supportedSchemaFeatures: string[];
    limitations: string[];
  };
}
