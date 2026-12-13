import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { Server } from 'node:http';
import { LlmApiAuthGuard } from '../llm-api/llm-api-auth.guard';
import { LlmApiService } from '../llm-api/llm-api.service';
import { ConfigService } from '@nestjs/config';
import { StructuredOutputController } from './structured-output.controller';
import { StructuredOutputService } from './structured-output.service';

describe('StructuredOutputController (HTTP)', () => {
  let app: INestApplication<Server>;
  const structured = {
    listSchemas: jest.fn(() => ({
      schemas: [{ id: 'support-ticket-classification', version: 1 }],
    })),
    getSchema: jest.fn((schemaId: string) => ({
      id: schemaId,
      version: 1,
      jsonSchema: { type: 'object' },
    })),
    validate: jest.fn(() => ({
      valid: true,
      schemaId: 'support-ticket-classification',
      schemaVersion: 1,
      errors: [],
      llmCall: false,
    })),
    generate: jest.fn(() =>
      Promise.resolve({
        validationStatus: 'passed',
        data: { category: 'billing' },
        attempts: 1,
      }),
    ),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [StructuredOutputController],
      providers: [
        { provide: StructuredOutputService, useValue: structured },
        {
          provide: LlmApiService,
          useValue: {
            capabilities: () => ({
              structuredOutput: { jsonMode: true, jsonSchema: true },
            }),
          },
        },
        { provide: ConfigService, useValue: { get: () => undefined } },
        LlmApiAuthGuard,
      ],
    }).compile();
    app = moduleRef.createNestApplication<INestApplication<Server>>();
    await app.init();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('lists and resolves versioned schemas', async () => {
    await request(app.getHttpServer())
      .get('/ai/llm/structured/schemas')
      .expect(200)
      .expect({
        schemas: [{ id: 'support-ticket-classification', version: 1 }],
      });
    await request(app.getHttpServer())
      .get('/ai/llm/structured/schemas/invoice-extraction')
      .expect(200)
      .expect({
        id: 'invoice-extraction',
        version: 1,
        jsonSchema: { type: 'object' },
      });
  });

  it('generates validated output through the structured endpoint', async () => {
    await request(app.getHttpServer())
      .post('/ai/llm/structured/generate')
      .send({
        schemaId: 'support-ticket-classification',
        messages: [{ role: 'user', content: 'classify' }],
      })
      .expect(201)
      .expect((response) =>
        expect(response.body).toMatchObject({
          validationStatus: 'passed',
          data: { category: 'billing' },
        }),
      );
    expect(structured.generate).toHaveBeenCalledWith(
      expect.objectContaining({ schemaId: 'support-ticket-classification' }),
      expect.any(String),
      expect.any(AbortSignal),
    );
  });

  it('provides independent validation without a generation call', async () => {
    await request(app.getHttpServer())
      .post('/ai/llm/structured/validate')
      .send({
        schemaId: 'support-ticket-classification',
        data: { category: 'billing' },
      })
      .expect(201)
      .expect({
        valid: true,
        schemaId: 'support-ticket-classification',
        schemaVersion: 1,
        errors: [],
        llmCall: false,
      });
    expect(structured.validate).toHaveBeenCalled();
  });

  it('exposes structured provider capability details', async () => {
    await request(app.getHttpServer())
      .get('/ai/llm/structured/capabilities')
      .expect(200)
      .expect({ structuredOutput: { jsonMode: true, jsonSchema: true } });
  });
});
