import { BadRequestException } from '@nestjs/common';
import { PromptEngineeringService } from './prompt-engineering.service';

describe('PromptEngineeringService', () => {
  let service: PromptEngineeringService;
  beforeEach(() => {
    service = new PromptEngineeringService();
  });

  it('assembles non-empty prompt sections in stable hierarchy-aware order', () => {
    const result = service.assembleStructure({
      system: 'Be accurate.',
      developer: 'Use the supplied policy.',
      context: 'Policy: 30 days.',
      examples: [{ input: '  refund?  ', output: '  billing  ' }],
      user: 'Classify this.',
      outputRequirements: 'One label.',
    });
    expect(result.sectionOrder).toEqual([
      'system',
      'developer',
      'context',
      'examples',
      'user',
      'outputRequirements',
    ]);
    expect(result.assembledPrompt.indexOf('SYSTEM INSTRUCTIONS')).toBeLessThan(
      result.assembledPrompt.indexOf('DEVELOPER INSTRUCTIONS'),
    );
    expect(result.assembledPrompt).toContain(
      'Example 1\nInput: refund?\nOutput: billing',
    );
    expect(result.conflictDemo).toBeNull();
  });

  it('handles empty and missing sections without phantom headings', () => {
    const result = service.assembleStructure({
      system: '  ',
      user: '  Hello  ',
    });
    expect(result.sections.system).toBe('');
    expect(result.sections.user).toBe('Hello');
    expect(result.assembledPrompt).toBe('USER INSTRUCTIONS / INPUT:\nHello');
    expect(service.assembleStructure().assembledPrompt).toBe('');
  });

  it('rejects malformed sections and excessive examples', () => {
    expect(() =>
      service.assembleStructure({ user: 42 as unknown as string }),
    ).toThrow(BadRequestException);
    expect(() =>
      service.assembleStructure({
        examples: Array.from({ length: 11 }, () => ({
          input: 'i',
          output: 'o',
        })),
      }),
    ).toThrow(BadRequestException);
  });

  it('shows mock instruction conflicts without emulating provider enforcement', () => {
    const result = service.demonstrateConflict('user_requests_secret');
    expect(result.emulatesProviderHierarchy).toBe(false);
    expect(result.teachingPoint).toContain('provider-specific');
    expect(() => service.demonstrateConflict('unknown')).toThrow(
      BadRequestException,
    );
  });

  it('builds every prompting technique and compares prompts side by side', () => {
    const techniques = [
      'zero-shot',
      'one-shot',
      'few-shot',
      'role-task-context',
      'delimiter',
      'constraints',
    ] as const;
    const result = service.buildTechnique({
      scenario: 'sentiment',
      compareTechniques: [...techniques],
    });
    expect(result.comparisons.map((item) => item.technique)).toEqual(
      techniques,
    );
    expect(result.comparisons.map((item) => item.includedExampleCount)).toEqual(
      [0, 1, 1, 0, 0, 0],
    );
    expect(
      result.comparisons.find((item) => item.technique === 'delimiter')?.prompt,
    ).toContain('"The delivery was late');
    expect(result.mockOutputDisclaimer).toContain('not an LLM response');
  });

  it('loads five teaching scenarios and allows edited examples', () => {
    expect(service.getExamples().scenarios).toHaveLength(5);
    const result = service.buildTechnique({
      technique: 'few-shot',
      scenario: 'email_summary',
      examples: [
        { input: 'one', output: 'two' },
        { input: 'three', output: 'four' },
      ],
    });
    expect(result.comparisons[0].includedExampleCount).toBe(2);
    expect(result.comparisons[0].prompt).toContain('Input: "three"');
  });

  it('builds object, nested, array, enum, and constrained-text prompt schemas', () => {
    const fields = [
      {
        name: 'customer',
        type: 'object' as const,
        required: true,
        properties: [{ name: 'name', type: 'string' as const, required: true }],
      },
      {
        name: 'tags',
        type: 'array' as const,
        required: false,
        itemType: 'string' as const,
      },
    ];
    const nested = service.buildStructuredPrompt({
      fields,
      exampleOutput: { customer: { name: 'Amina' } },
    });
    expect(nested.schema).toMatchObject({
      type: 'object',
      additionalProperties: false,
    });
    expect(nested.assembledPrompt).toContain('a request, not enforcement');
    expect(
      service.buildStructuredPrompt({ outputType: 'array', fields }).schema,
    ).toMatchObject({ type: 'array' });
    expect(
      service.buildStructuredPrompt({
        outputType: 'enum',
        enumValues: ['positive', 'negative'],
      }).schema,
    ).toMatchObject({ enum: ['positive', 'negative'] });
    expect(
      service.buildStructuredPrompt({
        outputType: 'text',
        constraints: ['Maximum 20 words'],
      }).assembledPrompt,
    ).toContain('Maximum 20 words');
  });

  it('distinguishes JSON syntax errors from schema errors and validates nested data', () => {
    const fields = [
      { name: 'name', type: 'string' as const, required: true },
      {
        name: 'status',
        type: 'enum' as const,
        required: true,
        enumValues: ['open', 'closed'],
      },
      {
        name: 'meta',
        type: 'object' as const,
        required: false,
        properties: [
          { name: 'count', type: 'number' as const, required: true },
        ],
      },
    ];
    const invalidJson = service.validateStructuredOutput({
      rawOutput: '{no',
      fields,
    });
    expect(invalidJson.syntaxValid).toBe(false);
    const valid = service.validateStructuredOutput({
      rawOutput: '{"name":"A","status":"open","meta":{"count":2}}',
      fields,
    });
    expect(valid).toMatchObject({
      syntaxValid: true,
      structureValid: true,
      missingRequiredFields: [],
      invalidTypes: [],
      invalidEnumValues: [],
      unexpectedFields: [],
    });
    const bad = service.validateStructuredOutput({
      rawOutput: '{"name":4,"status":"pending","extra":true}',
      fields,
    });
    expect(bad).toMatchObject({ syntaxValid: true, structureValid: false });
    expect(bad.missingRequiredFields).toEqual([]);
    expect(bad.invalidTypes).toContain('$.name: expected string');
    expect(bad.invalidEnumValues).toContain('$.status: pending');
    expect(bad.unexpectedFields).toContain('$.extra');
  });

  it('validates array rows and enum output and rejects malformed schemas', () => {
    const fields = [{ name: 'id', type: 'string' as const, required: true }];
    expect(
      service.validateStructuredOutput({
        rawOutput: '[{"id":"1"},{"id":"2"}]',
        outputType: 'array',
        fields,
      }).structureValid,
    ).toBe(true);
    expect(
      service.validateStructuredOutput({
        rawOutput: '[{}]',
        outputType: 'array',
        fields,
      }).missingRequiredFields,
    ).toEqual(['$[0].id']);
    expect(
      service.validateStructuredOutput({
        rawOutput: '"unknown"',
        outputType: 'enum',
        enumValues: ['billing'],
      }).invalidEnumValues,
    ).toEqual(['unknown']);
    expect(() =>
      service.buildStructuredPrompt({ outputType: 'enum', enumValues: [] }),
    ).toThrow(BadRequestException);
    expect(() =>
      service.buildStructuredPrompt({
        fields: [{ name: 'bad-name', type: 'string' }],
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      service.buildStructuredPrompt({
        fields: [{ name: 'state', type: 'enum' }],
      }),
    ).toThrow(BadRequestException);
    const tags = [
      {
        name: 'tags',
        type: 'array' as const,
        required: true,
        itemType: 'enum' as const,
        itemEnumValues: ['new', 'done'],
      },
    ];
    expect(
      service.validateStructuredOutput({
        rawOutput: '{"tags":["new","done"]}',
        fields: tags,
      }).structureValid,
    ).toBe(true);
    expect(
      service.validateStructuredOutput({
        rawOutput: '{"tags":["other"]}',
        fields: tags,
      }).invalidEnumValues,
    ).toEqual(['$.tags[0]: other']);
    expect(
      service.validateStructuredOutput({
        rawOutput: '{"tags":[1]}',
        fields: [{ name: 'tags', type: 'array', required: true }],
      }).invalidTypes,
    ).toEqual(['$.tags[0]: expected string']);
    expect(() => service.buildTechnique(null as never)).toThrow(
      BadRequestException,
    );
  });
});
