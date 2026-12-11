import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PromptTemplateService } from './prompt-template.service';

describe('PromptTemplateService', () => {
  let service: PromptTemplateService;
  beforeEach(() => {
    service = new PromptTemplateService();
  });

  const create = (
    template = 'Hello {{name}}. Again {{name}}.',
    required = true,
  ) =>
    service.create({
      name: 'Greeting',
      description: 'test',
      template,
      variables: [{ name: 'name', required }],
    });

  it('loads reusable support, invoice, lead, summary, and RAG templates', () => {
    const templates = service.list();
    expect(templates.map((template) => template.name)).toEqual([
      'Customer support reply',
      'Invoice extraction',
      'Lead qualification',
      'Document summarization',
      'RAG answer',
    ]);
    expect(templates.every((template) => template.currentVersion === 1)).toBe(
      true,
    );
  });

  it('loads fresh examples and resets built-in examples without deleting their version history', () => {
    const example = service.listExamples()[0];
    const copy = service.loadExample(example.exampleId);
    expect(copy.name).toBe(example.name);
    expect(copy.id).not.toBe(service.list()[0].id);
    const builtInId = service.list()[0].id;
    service.update(builtInId, { template: 'Changed {{customerMessage}}' });
    const reset = service.resetExample(builtInId);
    expect(reset.currentVersion).toBe(3);
    expect(reset.template).toBe(example.template);
    expect(reset.versions).toHaveLength(3);
  });

  it('creates, renders, updates, lists, and deletes a template', () => {
    const template = create();
    expect(
      service.render(template.id, { values: { name: 'Mahabur' } })
        .renderedPrompt,
    ).toBe('Hello Mahabur. Again Mahabur.');
    const updated = service.update(template.id, {
      template: 'Welcome {{name}}',
      changeNote: 'Use a warmer greeting',
    });
    expect(updated.currentVersion).toBe(2);
    expect(service.get(template.id).template).toBe('Welcome {{name}}');
    expect(service.delete(template.id)).toEqual({
      deleted: true,
      id: template.id,
    });
    expect(() => service.get(template.id)).toThrow(NotFoundException);
  });

  it('uses optional defaults, permits optional empty values, and rejects missing required values', () => {
    const required = create();
    expect(() => service.render(required.id)).toThrow(/Missing required/);
    const optional = service.create({
      name: 'Optional',
      template: 'Hello {{name}}',
      variables: [{ name: 'name', required: false, defaultValue: 'friend' }],
    });
    expect(service.render(optional.id).renderedPrompt).toBe('Hello friend');
    expect(
      service.render(optional.id, { values: { name: '' } }).renderedPrompt,
    ).toBe('Hello ');
  });

  it('escapes markup, preserves special characters, and never re-evaluates injected expressions', () => {
    const template = create('Data: {{name}}');
    const result = service.render(template.id, {
      values: { name: '</prompt><script>{{name}}</script>&' },
    });
    expect(result.renderedPrompt).toBe(
      'Data: &lt;/prompt&gt;&lt;script&gt;{{name}}&lt;/script&gt;&amp;',
    );
    expect(result.renderedPrompt).not.toContain('<script>');
  });

  it('rejects undeclared expressions, invalid names, duplicates, malformed placeholders, and unknown values', () => {
    expect(() => service.create(null as never)).toThrow(BadRequestException);
    expect(() =>
      service.create({ name: 'Bad', template: '{{missing}}', variables: [] }),
    ).toThrow(BadRequestException);
    expect(() =>
      service.create({
        name: 'Bad',
        template: '{{name}}',
        variables: [
          { name: 'name', required: true },
          { name: 'name', required: false },
        ],
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      service.create({
        name: 'Bad',
        template: '{{ name + 1 }}',
        variables: [{ name: 'name', required: true }],
      }),
    ).toThrow(BadRequestException);
    const template = create();
    expect(() =>
      service.render(template.id, { values: { other: 'x' } }),
    ).toThrow(/Unknown template variable/);
    expect(() =>
      service.create({
        name: 'Bad',
        template: '{{bad-name}}',
        variables: [{ name: 'bad-name', required: true }],
      }),
    ).toThrow(BadRequestException);
  });

  it('duplicates templates without sharing mutable version history', () => {
    const template = create();
    const copy = service.duplicate(template.id, 'Greeting copy');
    expect(copy.id).not.toBe(template.id);
    expect(copy.currentVersion).toBe(1);
    expect(copy.versions).toHaveLength(1);
    service.update(copy.id, { template: 'Hi {{name}}' });
    expect(service.get(template.id).template).toBe(template.template);
  });

  it('compares and restores versions by creating a new immutable history entry', () => {
    const template = create('Hello {{name}}');
    const firstVersionId = template.versions[0].id;
    const second = service.update(template.id, {
      template: 'Welcome {{name}}',
    });
    expect(
      service.compareVersions(
        template.id,
        firstVersionId,
        second.versions[1].id,
      ),
    ).toMatchObject({
      templateChanged: true,
      removedLines: ['Hello {{name}}'],
      addedLines: ['Welcome {{name}}'],
    });
    const restored = service.restoreVersion(template.id, firstVersionId);
    expect(restored.currentVersion).toBe(3);
    expect(restored.template).toBe('Hello {{name}}');
    expect(restored.versions).toHaveLength(3);
    expect(restored.versions[1].template).toBe('Welcome {{name}}');
  });

  it('runs deterministic prompt and mock-output regression cases without claiming model execution', () => {
    const seeded = service
      .list()
      .find((item) => item.name === 'Invoice extraction')!;
    const result = service.runRegression(seeded.id);
    expect(result).toMatchObject({
      total: 1,
      passed: 1,
      failed: 0,
      status: 'passed',
      actualModelEvaluation: 'not_run',
    });
    expect(result.results[0]).toMatchObject({
      status: 'passed',
      mockOutputEvaluation: 'passed',
      actualModelEvaluation: 'not_run',
    });
    const created = create('Task: {{name}}');
    service.addTestCase(created.id, {
      name: 'checks changed requirement',
      inputs: { name: 'refund' },
      expectedPromptContains: ['Task:', 'refund'],
      mockOutputFixture: 'wrong',
      expectedOutputEquals: 'right',
    });
    const failing = service.runRegression(created.id);
    expect(failing).toMatchObject({
      total: 1,
      passed: 0,
      failed: 1,
      status: 'failed',
    });
    expect(failing.results[0].mockOutputEvaluation).toBe('failed');
  });

  it('reports skipped mock evaluation, supports version-specific cases, and rejects invalid cases', () => {
    const template = create('Instruction: {{name}}');
    const original = template.versions[0].id;
    service.update(template.id, { template: 'Changed: {{name}}' });
    service.addTestCase(template.id, {
      name: 'old version still testable',
      inputs: { name: 'value' },
      versionId: original,
      expectedPromptContains: ['Instruction:'],
    });
    expect(service.runRegression(template.id).results[0]).toMatchObject({
      version: 1,
      mockOutputEvaluation: 'skipped',
      status: 'passed',
    });
    expect(() =>
      service.addTestCase(template.id, {
        name: 'bad',
        inputs: { name: 3 } as unknown as Record<string, string>,
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      service.runRegression(template.id, { testCaseIds: ['missing'] }),
    ).toThrow(NotFoundException);
    expect(() =>
      service.addTestCase(template.id, {
        name: 'empty assertions',
        inputs: { name: 'x' },
      }),
    ).toThrow(/needs at least one expected/);
    expect(() =>
      service.addTestCase(template.id, {
        name: 'fixture without assertion',
        inputs: { name: 'x' },
        expectedPromptContains: [],
        mockOutputFixture: 'mock only',
      }),
    ).toThrow(/needs at least one expected output assertion/);
  });
});
