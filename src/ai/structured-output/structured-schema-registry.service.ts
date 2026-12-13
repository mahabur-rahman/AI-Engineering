import { Injectable, NotFoundException } from '@nestjs/common';
import Ajv, { type AnySchema, type ValidateFunction } from 'ajv';
import addFormats from 'ajv-formats';
import { z } from 'zod';
import { StructuredSchemaDefinitions } from './structured-output.schemas';

export interface RegisteredStructuredSchema {
  id: string;
  name: string;
  version: number;
  description: string;
  zodSchema: z.ZodType;
  jsonSchema: AnySchema;
  validateJsonSchema: ValidateFunction<unknown>;
}

@Injectable()
export class StructuredSchemaRegistryService {
  private readonly ajv = new Ajv({
    allErrors: true,
    strict: true,
    validateSchema: true,
    coerceTypes: false,
    useDefaults: false,
    removeAdditional: false,
    ownProperties: true,
  });
  private readonly schemas = new Map<string, RegisteredStructuredSchema>();

  constructor() {
    addFormats(this.ajv);
    for (const definition of Object.values(StructuredSchemaDefinitions)) {
      const jsonSchema = z.toJSONSchema(definition.zodSchema, {
        target: 'draft-07',
      }) as AnySchema;
      if (!this.ajv.validateSchema(jsonSchema)) {
        throw new Error(`Invalid built-in JSON Schema: ${definition.id}`);
      }
      this.schemas.set(definition.id, {
        ...definition,
        jsonSchema,
        validateJsonSchema: this.ajv.compile<unknown>(jsonSchema),
      });
    }
  }

  list() {
    return [...this.schemas.values()].map(
      ({ id, name, version, description }) => ({
        id,
        name,
        version,
        description,
        schemaRef: `${id}@${version}`,
      }),
    );
  }

  get(schemaId: string): RegisteredStructuredSchema {
    const schema = this.schemas.get(schemaId);
    if (!schema)
      throw new NotFoundException(`Unknown structured schema: ${schemaId}`);
    return schema;
  }

  details(schemaId: string) {
    const schema = this.get(schemaId);
    return {
      id: schema.id,
      name: schema.name,
      version: schema.version,
      description: schema.description,
      schemaRef: `${schema.id}@${schema.version}`,
      jsonSchema: structuredClone(schema.jsonSchema),
      validation: {
        jsonSchema: 'draft-07',
        runtime: 'Zod 4 and Ajv 8',
        additionalProperties: 'rejected',
      },
    };
  }

  getProviderCompatibilityIssues(
    schemaId: string,
    supportedFeatures: readonly string[],
  ) {
    const schema = this.get(schemaId).jsonSchema;
    return this.findUnsupportedKeywords(schema, supportedFeatures);
  }

  findUnsupportedKeywords(
    schema: unknown,
    supportedFeatures: readonly string[],
  ): string[] {
    const supported = new Set(supportedFeatures);
    const unsupported: string[] = [];
    const visit = (value: unknown, path: string): void => {
      if (typeof value !== 'object' || value === null || Array.isArray(value))
        return;
      const record = value as Record<string, unknown>;
      for (const key of Object.keys(record)) {
        if (!supported.has(key)) unsupported.push(`${path}/${key}`);
      }
      const properties = record.properties;
      if (
        typeof properties === 'object' &&
        properties !== null &&
        !Array.isArray(properties)
      ) {
        for (const [propertyName, child] of Object.entries(properties)) {
          visit(child, `${path}/properties/${propertyName}`);
        }
      }
      if (record.items) visit(record.items, `${path}/items`);
      for (const keyword of [
        'anyOf',
        'oneOf',
        'allOf',
        '$defs',
        'definitions',
      ]) {
        const nested = record[keyword];
        if (Array.isArray(nested))
          nested.forEach((child, index) =>
            visit(child, `${path}/${keyword}/${index}`),
          );
        else if (typeof nested === 'object' && nested !== null) {
          for (const [name, child] of Object.entries(nested))
            visit(child, `${path}/${keyword}/${name}`);
        }
      }
    };
    visit(schema, '$');
    return [...new Set(unsupported)];
  }

  validateSchemaDefinition(schema: unknown): {
    valid: boolean;
    errors: string[];
  } {
    if (
      typeof schema !== 'object' ||
      schema === null ||
      Array.isArray(schema)
    ) {
      return { valid: false, errors: ['schema must be a JSON object'] };
    }
    const schemaObject = schema as AnySchema;
    if (!this.ajv.validateSchema(schemaObject)) {
      return {
        valid: false,
        errors: (this.ajv.errors ?? []).map(
          (error) => error.message ?? error.keyword,
        ),
      };
    }
    try {
      this.ajv.compile<unknown>(schemaObject);
      return { valid: true, errors: [] };
    } catch {
      return {
        valid: false,
        errors: ['schema uses invalid or unsupported keywords'],
      };
    }
  }
}
