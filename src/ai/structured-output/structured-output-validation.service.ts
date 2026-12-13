import { Injectable } from '@nestjs/common';
import type { ErrorObject } from 'ajv';
import { StructuredOutputFailure } from './structured-output.errors';
import { StructuredSchemaRegistryService } from './structured-schema-registry.service';
import type {
  CustomerInformation,
  InvoiceExtractionV1,
  SalesLeadQualification,
  SupportTicketClassification,
} from './structured-output.schemas';

export type ValidatedStructuredData =
  | CustomerInformation
  | InvoiceExtractionV1
  | SupportTicketClassification
  | SalesLeadQualification;

const MAX_JSON_BYTES = 64_000;
const MAX_DEPTH = 32;
const MAX_ARRAY_ITEMS = 500;
const MAX_STRING_CHARS = 16_000;
const DANGEROUS_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

export type ValidationLayer =
  'json_schema_validation_error' | 'zod_validation_error';

export interface NormalizedValidationIssue {
  path: string;
  code: string;
  expected?: string;
  actualType?: string;
  message: string;
}

@Injectable()
export class StructuredOutputValidationService {
  constructor(private readonly registry: StructuredSchemaRegistryService) {}

  validate(schemaId: string, data: unknown) {
    const schema = this.registry.get(schemaId);
    this.assertSafeValue(data);
    const validJsonSchema = schema.validateJsonSchema(data);
    if (!validJsonSchema) {
      const issues: NormalizedValidationIssue[] = (
        schema.validateJsonSchema.errors ?? []
      ).map((error: ErrorObject) => {
        const params = error.params as unknown as Record<string, unknown>;
        const path = this.pointerToPath(
          error.instancePath,
          error.keyword,
          params,
        );
        const valuePointer =
          error.keyword === 'required' &&
          typeof params.missingProperty === 'string'
            ? `${error.instancePath}/${params.missingProperty.replaceAll('~', '~0').replaceAll('/', '~1')}`
            : error.instancePath;
        return {
          path,
          code: `json_schema_${error.keyword}`,
          expected: this.expected(error.keyword, params),
          actualType: this.valueTypeAtPath(data, valuePointer),
          message: this.safeIssueMessage(error.keyword, error.message),
        };
      });
      return {
        valid: false as const,
        layer: 'json_schema_validation_error' as const,
        schemaId: schema.id,
        schemaVersion: schema.version,
        errors: issues,
      };
    }

    const result = schema.zodSchema.safeParse(data);
    if (!result.success) {
      return {
        valid: false as const,
        layer: 'zod_validation_error' as const,
        schemaId: schema.id,
        schemaVersion: schema.version,
        errors: result.error.issues.map((issue) => ({
          path: issue.path.map(String).join('.'),
          code: `zod_${issue.code}`,
          ...(issue.code === 'invalid_type'
            ? {
                expected: issue.expected,
                actualType: this.valueType(issue.input),
              }
            : {}),
          message: issue.message,
        })),
      };
    }

    const businessIssues = this.validateBusinessRules(schema.id, result.data);
    if (businessIssues.length) {
      return {
        valid: false as const,
        layer: 'business_validation_error' as const,
        schemaId: schema.id,
        schemaVersion: schema.version,
        errors: businessIssues,
      };
    }

    return {
      valid: true as const,
      layer: 'validated' as const,
      schemaId: schema.id,
      schemaVersion: schema.version,
      // This cast is the trust boundary: the registry has passed both Ajv and
      // the corresponding Zod schema immediately above.
      data: result.data as ValidatedStructuredData,
      errors: [],
    };
  }

  assertSafeValue(value: unknown): void {
    let serialized: string;
    try {
      serialized = JSON.stringify(value);
    } catch {
      throw new StructuredOutputFailure(
        'unsafe_json',
        'The value is not safely representable as JSON.',
        [],
        false,
      );
    }
    if (
      typeof serialized !== 'string' ||
      Buffer.byteLength(serialized, 'utf8') > MAX_JSON_BYTES
    ) {
      throw new StructuredOutputFailure(
        'oversized_output',
        'Structured JSON exceeds the 64000-byte limit.',
        [],
        false,
      );
    }
    const seen = new WeakSet<object>();
    const visit = (current: unknown, path: string, depth: number) => {
      if (depth > MAX_DEPTH) {
        throw new StructuredOutputFailure(
          'unsafe_json',
          'Structured JSON exceeds the maximum nesting depth.',
          [
            {
              path,
              code: 'maximum_depth',
              expected: `${MAX_DEPTH}`,
              message: 'Maximum JSON nesting depth exceeded.',
            },
          ],
          false,
        );
      }
      if (typeof current === 'string' && current.length > MAX_STRING_CHARS) {
        throw new StructuredOutputFailure(
          'oversized_output',
          'A structured string exceeds the configured length limit.',
          [
            {
              path,
              code: 'maximum_string_length',
              expected: `${MAX_STRING_CHARS}`,
              message: 'String length exceeds the safe limit.',
            },
          ],
          false,
        );
      }
      if (!current || typeof current !== 'object') return;
      if (seen.has(current)) {
        throw new StructuredOutputFailure(
          'unsafe_json',
          'Cyclic values are not valid JSON.',
          [],
          false,
        );
      }
      seen.add(current);
      if (Array.isArray(current)) {
        if (current.length > MAX_ARRAY_ITEMS) {
          throw new StructuredOutputFailure(
            'oversized_output',
            'An array exceeds the 500-item limit.',
            [
              {
                path,
                code: 'maximum_array_items',
                expected: `${MAX_ARRAY_ITEMS}`,
                message: 'Array length exceeds the safe limit.',
              },
            ],
            false,
          );
        }
        current.forEach((entry, index) =>
          visit(entry, `${path}[${index}]`, depth + 1),
        );
        return;
      }
      for (const [key, child] of Object.entries(current)) {
        if (DANGEROUS_KEYS.has(key)) {
          throw new StructuredOutputFailure(
            'unsafe_json',
            'Structured JSON contains a prohibited property name.',
            [
              {
                path: path ? `${path}.${key}` : key,
                code: 'unsafe_property',
                message: 'Prototype-related property names are not accepted.',
              },
            ],
            false,
          );
        }
        visit(child, path ? `${path}.${key}` : key, depth + 1);
      }
    };
    visit(value, '', 0);
  }

  private validateBusinessRules(schemaId: string, value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
    const record = value as Record<string, unknown>;
    const errors: Array<{ path: string; code: string; message: string }> = [];
    const add = (path: string, code: string, message: string) =>
      errors.push({ path, code, message });
    if (schemaId === 'invoice-extraction') {
      const items = record.lineItems as Array<Record<string, number | string>>;
      const subtotal = record.subtotal as number;
      const tax = record.tax as number;
      const total = record.total as number;
      const tolerance = 0.01;
      const sum = items.reduce((acc, item) => acc + (item.amount as number), 0);
      items.forEach((item, index) => {
        const expected = (item.quantity as number) * (item.unitPrice as number);
        if (Math.abs(expected - (item.amount as number)) > tolerance) {
          add(
            `lineItems.${index}.amount`,
            'line_item_amount_mismatch',
            'Line amount must equal quantity multiplied by unit price within 0.01.',
          );
        }
      });
      if (Math.abs(sum - subtotal) > tolerance)
        add(
          'subtotal',
          'subtotal_mismatch',
          'Subtotal must equal the sum of line item amounts within 0.01.',
        );
      if (Math.abs(subtotal + tax - total) > tolerance)
        add(
          'total',
          'total_mismatch',
          'Total must equal subtotal plus tax within 0.01.',
        );
      if (String(record.dueDate) < String(record.invoiceDate))
        add('dueDate', 'date_order', 'Due date cannot be before invoice date.');
      try {
        const recognized = new Set(Intl.supportedValuesOf('currency'));
        if (!recognized.has(String(record.currency))) {
          add(
            'currency',
            'unrecognized_currency',
            'Currency must be recognized by the runtime Intl currency data.',
          );
        }
      } catch {
        add(
          'currency',
          'unrecognized_currency',
          'Currency must be recognized by the runtime Intl currency data.',
        );
      }
    }
    if (schemaId === 'sales-lead-qualification') {
      const score = record.score as number;
      const qualification = record.qualification;
      const reasons = record.reasons as unknown[];
      if (qualification === 'qualified' && score < 70)
        add(
          'qualification',
          'qualification_score_mismatch',
          'Qualified leads require a score from 70 to 100.',
        );
      if (qualification === 'nurture' && (score < 40 || score >= 70))
        add(
          'qualification',
          'qualification_score_mismatch',
          'Nurture leads require a score from 40 to 69.',
        );
      if (qualification === 'unqualified' && score >= 40)
        add(
          'qualification',
          'qualification_score_mismatch',
          'Unqualified leads require a score below 40.',
        );
      if (qualification === 'qualified' && reasons.length === 0)
        add(
          'reasons',
          'qualification_reason_required',
          'Qualified leads require at least one reason.',
        );
    }
    return errors;
  }

  private pointerToPath(
    pointer: string,
    keyword: string,
    params: Record<string, unknown>,
  ): string {
    const parts = pointer
      .split('/')
      .slice(1)
      .map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'));
    if (
      (keyword === 'required' || keyword === 'additionalProperties') &&
      typeof params.missingProperty === 'string'
    ) {
      parts.push(params.missingProperty);
    }
    if (
      keyword === 'additionalProperties' &&
      typeof params.additionalProperty === 'string'
    ) {
      parts.push(params.additionalProperty);
    }
    return parts.join('.');
  }

  private valueTypeAtPath(value: unknown, pointer: string): string {
    let current = value;
    for (const segment of pointer.split('/').slice(1)) {
      const key = segment.replaceAll('~1', '/').replaceAll('~0', '~');
      if (!current || typeof current !== 'object') return 'missing';
      current = (current as Record<string, unknown>)[key];
    }
    if (current === null) return 'null';
    if (Array.isArray(current)) return 'array';
    return typeof current;
  }

  private expected(
    keyword: string,
    params: Record<string, unknown>,
  ): string | undefined {
    if (keyword === 'type' && typeof params.type === 'string')
      return params.type;
    if (keyword === 'enum') return 'one of the configured enum values';
    if (keyword === 'required') return 'required property';
    return undefined;
  }

  private safeIssueMessage(keyword: string, message?: string): string {
    return `${keyword}: ${message ?? 'value does not satisfy the configured JSON Schema.'}`;
  }

  private valueType(value: unknown): string {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'array';
    return typeof value;
  }
}
