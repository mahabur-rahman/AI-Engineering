export type LlmErrorCategory =
  | 'invalid_request'
  | 'authentication'
  | 'forbidden'
  | 'model_not_found'
  | 'rate_limit'
  | 'timeout'
  | 'provider_unavailable'
  | 'provider_error'
  | 'malformed_response'
  | 'cancelled'
  | 'application_rate_limit'
  | 'concurrency_limit';

export class LlmProviderError extends Error {
  constructor(
    readonly category: LlmErrorCategory,
    message: string,
    readonly httpStatus: number,
    readonly retryable = false,
    readonly retryAfterMs: number | null = null,
  ) {
    super(message);
    this.name = 'LlmProviderError';
  }
}

export const isAbortError = (error: unknown): boolean =>
  error instanceof Error && error.name === 'AbortError';
