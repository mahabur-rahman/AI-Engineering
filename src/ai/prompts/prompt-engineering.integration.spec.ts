import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PromptEngineeringModule } from './prompt-engineering.module';

describe('Prompt Engineering Learning Lab API', () => {
  let app: INestApplication;
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [PromptEngineeringModule],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(async () => {
    await app.close();
  });

  it('exposes prompt structure and technique playground routes', async () => {
    const structure = await httpRequest(app)
      .post('/ai/prompts/structure')
      .send({ system: 'Be concise', user: 'Summarize this' })
      .expect(201);
    const structureBody = parseJson<{ assembledPrompt: string }>(
      structure.body,
    );
    expect(structureBody.assembledPrompt).toContain('SYSTEM INSTRUCTIONS');
    const technique = await httpRequest(app)
      .post('/ai/prompts/techniques')
      .send({ technique: 'one-shot', scenario: 'sentiment' })
      .expect(201);
    const techniqueBody = parseJson<{
      comparisons: Array<{ includedExampleCount: number }>;
    }>(technique.body);
    expect(techniqueBody.comparisons[0].includedExampleCount).toBe(1);
  });

  it('connects templates, version snapshots, rendering, and regression reports', async () => {
    const created = await httpRequest(app)
      .post('/ai/prompts/templates')
      .send({
        name: 'Integration prompt',
        template: 'Task {{task}}',
        variables: [{ name: 'task', required: true }],
      })
      .expect(201);
    const templateId = parseJson<{ id: string }>(created.body).id;
    await httpRequest(app)
      .post(`/ai/prompts/templates/${templateId}/tests`)
      .send({
        name: 'contains task',
        inputs: { task: 'summarize' },
        expectedPromptContains: ['Task', 'summarize'],
      })
      .expect(201);
    await httpRequest(app)
      .patch(`/ai/prompts/templates/${templateId}`)
      .send({ template: 'New Task {{task}}' })
      .expect(200);
    const report = await httpRequest(app)
      .post(`/ai/prompts/templates/${templateId}/tests/run`)
      .send({})
      .expect(201);
    expect(parseJson<unknown>(report.body)).toMatchObject({
      total: 1,
      passed: 1,
      actualModelEvaluation: 'not_run',
    });
    const rendered = await httpRequest(app)
      .post(`/ai/prompts/templates/${templateId}/render`)
      .send({ values: { task: '<hello>' } })
      .expect(201);
    expect(
      parseJson<{ renderedPrompt: string }>(rendered.body).renderedPrompt,
    ).toBe('New Task &lt;hello&gt;');
  });

  it('connects structured validation and security demonstration routes', async () => {
    const validation = await httpRequest(app)
      .post('/ai/prompts/structured/validate')
      .send({
        rawOutput: '{"label":"billing"}',
        fields: [
          {
            name: 'label',
            type: 'enum',
            required: true,
            enumValues: ['billing', 'account'],
          },
        ],
      })
      .expect(201);
    expect(parseJson<unknown>(validation.body)).toMatchObject({
      syntaxValid: true,
      structureValid: true,
    });
    const security = await httpRequest(app)
      .post('/ai/prompts/security/inspect')
      .send({ scenarioId: 'indirect-injection' })
      .expect(201);
    expect(parseJson<unknown>(security.body)).toMatchObject({
      sourceType: 'retrieved-document',
      retrievedContextReused: true,
      delimiterGuaranteesSecurity: false,
    });
  });
});

function httpRequest(app: INestApplication) {
  const server = app.getHttpServer() as unknown as Parameters<
    typeof request
  >[0];
  return request(server);
}

function parseJson<T>(body: unknown): T {
  return JSON.parse(JSON.stringify(body)) as T;
}
