import { StructuredSchemaRegistryService } from './structured-schema-registry.service';

describe('StructuredSchemaRegistryService', () => {
  let registry: StructuredSchemaRegistryService;

  beforeEach(() => {
    registry = new StructuredSchemaRegistryService();
  });

  it('registers versioned customer, invoice, support, and sales schemas', () => {
    expect(registry.list().map(({ id, version }) => [id, version])).toEqual([
      ['customer-information', 1],
      ['invoice-extraction', 1],
      ['support-ticket-classification', 1],
      ['sales-lead-qualification', 1],
    ]);
    const invoiceJsonSchema = registry.details('invoice-extraction')
      .jsonSchema as unknown as {
      type?: string;
      required?: unknown[];
      additionalProperties?: boolean;
    };
    expect(invoiceJsonSchema.type).toBe('object');
    expect(invoiceJsonSchema.required).toContain('invoiceNumber');
    expect(invoiceJsonSchema.required).toContain('lineItems');
    expect(invoiceJsonSchema.additionalProperties).toBe(false);
  });

  it('validates built-in JSON Schema definitions at construction', () => {
    for (const schema of registry.list()) {
      const details = registry.details(schema.id);
      expect(details.schemaRef).toBe(`${schema.id}@1`);
      expect(details.jsonSchema).toBeDefined();
    }
  });

  it('keeps support summary free of an Ollama-incompatible unanchored pattern', () => {
    const supportSchema = registry.details('support-ticket-classification')
      .jsonSchema as {
      properties?: { summary?: Record<string, unknown> };
    };
    expect(supportSchema.properties?.summary).toMatchObject({
      type: 'string',
      minLength: 1,
      maxLength: 1_000,
    });
    expect(supportSchema.properties?.summary).not.toHaveProperty('pattern');
  });

  it('rejects unknown schema IDs', () => {
    expect(() => registry.get('missing')).toThrow('Unknown structured schema');
  });

  it('validates JSON Schema definitions before use and rejects invalid keywords', () => {
    expect(
      registry.validateSchemaDefinition({
        type: 'object',
        properties: { name: { type: 'string' } },
        required: ['name'],
      }).valid,
    ).toBe(true);
    expect(
      registry.validateSchemaDefinition({ type: 'not-a-json-schema-type' })
        .valid,
    ).toBe(false);
    expect(registry.validateSchemaDefinition(null).valid).toBe(false);
  });

  it('reports no unsupported provider keywords for the built-in schemas', () => {
    const features = [
      'type',
      'properties',
      'required',
      'additionalProperties',
      'items',
      'enum',
      'const',
      'minimum',
      'maximum',
      'exclusiveMinimum',
      'exclusiveMaximum',
      'minLength',
      'maxLength',
      'pattern',
      'minItems',
      'maxItems',
      'format',
      'anyOf',
      'oneOf',
      '$defs',
      '$ref',
      '$schema',
      '$id',
      'title',
      'description',
    ];
    for (const schema of registry.list()) {
      expect(
        registry.getProviderCompatibilityIssues(schema.id, features),
      ).toEqual([]);
    }
  });

  it('identifies unsupported schema features without silently dropping them', () => {
    expect(
      registry.findUnsupportedKeywords(
        {
          type: 'object',
          properties: { x: { type: 'string', patternProperties: {} } },
        },
        ['type', 'properties'],
      ),
    ).toEqual(['$/properties/x/patternProperties']);
  });
});
