import { parseStructuredJson } from './structured-json.parser';
import { StructuredOutputFailure } from './structured-output.errors';

describe('parseStructuredJson', () => {
  const captureFailure = (action: () => unknown): StructuredOutputFailure => {
    try {
      action();
    } catch (error) {
      if (error instanceof StructuredOutputFailure) return error;
      throw error;
    }
    throw new Error('Expected parser to reject the value');
  };

  it('parses JSON and surrounding whitespace', () => {
    expect(parseStructuredJson('  {"answer":42}  ').value).toEqual({
      answer: 42,
    });
  });

  it('accepts one complete JSON markdown fence', () => {
    expect(parseStructuredJson('```json\n{"items":[1]}\n```')).toEqual({
      value: { items: [1] },
      extraction: 'json_fence',
    });
  });

  it.each([
    ['', 'empty_response'],
    ['not JSON', 'unexpected_text'],
    ['{"a":', 'truncated_response'],
    ['{"a":1} {"b":2}', 'ambiguous_json'],
    ['prefix {"a":1}', 'unexpected_text'],
    ['{"a":,}', 'json_syntax_error'],
  ])('classifies invalid response (%s)', (raw: string, category: string) => {
    expect(captureFailure(() => parseStructuredJson(raw)).category).toBe(
      category,
    );
  });

  it('classifies provider refusal and token truncation', () => {
    expect(
      captureFailure(() => parseStructuredJson('no', 'refusal')).category,
    ).toBe('provider_refusal');
    expect(
      captureFailure(() => parseStructuredJson('{"a":1}', 'length')).category,
    ).toBe('truncated_response');
  });

  it('rejects oversized output before parsing', () => {
    expect(
      captureFailure(() => parseStructuredJson(' '.repeat(64_001))).category,
    ).toBe('oversized_output');
  });
});
