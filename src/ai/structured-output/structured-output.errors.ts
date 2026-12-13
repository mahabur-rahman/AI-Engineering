export type StructuredOutputFailureCategory =
  | 'json_syntax_error'
  | 'empty_response'
  | 'truncated_response'
  | 'unexpected_text'
  | 'ambiguous_json'
  | 'wrong_top_level_type'
  | 'unsafe_json'
  | 'oversized_output'
  | 'json_schema_validation_error'
  | 'zod_validation_error'
  | 'business_validation_error'
  | 'provider_refusal'
  | 'unsupported_structured_output'
  | 'provider_error';

export interface StructuredOutputIssue {
  path: string;
  code: string;
  expected?: string;
  actualType?: string;
  message: string;
}

export class StructuredOutputFailure extends Error {
  constructor(
    readonly category: StructuredOutputFailureCategory,
    message: string,
    readonly issues: StructuredOutputIssue[] = [],
    readonly retryable = true,
    readonly httpStatus = 422,
  ) {
    super(message);
    this.name = 'StructuredOutputFailure';
  }
}
