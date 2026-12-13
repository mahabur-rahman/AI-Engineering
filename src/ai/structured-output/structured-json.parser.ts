import { StructuredOutputFailure } from './structured-output.errors';

const MAX_OUTPUT_CHARS = 64_000;

export interface ParsedStructuredJson {
  value: unknown;
  extraction: 'raw_json' | 'json_fence';
}

export function parseStructuredJson(
  raw: string,
  finishReason?: string | null,
): ParsedStructuredJson {
  if (typeof raw !== 'string') {
    throw new StructuredOutputFailure(
      'empty_response',
      'The provider returned no structured content.',
    );
  }
  if (raw.length > MAX_OUTPUT_CHARS) {
    throw new StructuredOutputFailure(
      'oversized_output',
      'The provider output exceeds the 64000-character limit.',
      [],
      false,
    );
  }
  if (raw.trim().length === 0) {
    throw new StructuredOutputFailure(
      'empty_response',
      'The provider returned no structured content.',
    );
  }
  if (finishReason === 'refusal') {
    throw new StructuredOutputFailure(
      'provider_refusal',
      'The provider refused the structured-generation request.',
      [],
      false,
    );
  }
  if (finishReason === 'length' || finishReason === 'max_tokens') {
    throw new StructuredOutputFailure(
      'truncated_response',
      'The provider stopped because the output token limit was reached.',
    );
  }

  const trimmed = raw.trim();
  const fence = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = fence ? fence[1].trim() : trimmed;
  if (!fence && (trimmed.startsWith('```') || /```(?:json)?/i.test(trimmed))) {
    throw new StructuredOutputFailure(
      'unexpected_text',
      'Markdown fences must wrap the complete response with no surrounding text.',
    );
  }
  try {
    return {
      value: JSON.parse(candidate) as unknown,
      extraction: fence ? 'json_fence' : 'raw_json',
    };
  } catch {
    if (containsMultipleTopLevelValues(candidate)) {
      throw new StructuredOutputFailure(
        'ambiguous_json',
        'The response contains multiple possible JSON values.',
      );
    }
    if (looksTruncated(candidate)) {
      throw new StructuredOutputFailure(
        'truncated_response',
        'The JSON response appears incomplete.',
      );
    }
    const category = hasJsonOpening(candidate)
      ? 'json_syntax_error'
      : 'unexpected_text';
    throw new StructuredOutputFailure(
      category,
      category === 'json_syntax_error'
        ? 'The provider response is not valid JSON.'
        : 'The provider response contains text instead of a JSON value.',
    );
  }
}

function hasJsonOpening(value: string): boolean {
  return /^[\s]*[{[]/.test(value);
}

function containsMultipleTopLevelValues(value: string): boolean {
  const candidate = value.trim();
  return /}\s*\{/.test(candidate) || /]\s*\[/.test(candidate);
}

function looksTruncated(value: string): boolean {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (const char of value) {
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{' || char === '[') depth++;
    else if (char === '}' || char === ']') depth--;
  }
  return depth > 0 || inString || escaped;
}
