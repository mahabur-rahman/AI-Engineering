import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { Server } from 'node:http';
import { ToolClientAuthGuard } from './tool-client-auth.guard';
import { ToolCallingController } from './tool-calling.controller';
import { ToolCallingService } from './tool-calling.service';

describe('Tool calling HTTP API', () => {
  let app: INestApplication<Server>;
  const key = 'b'.repeat(64);
  const config = {
    get: (name: string) =>
      name === 'AI_TOOL_CLIENTS_JSON'
        ? JSON.stringify([
            {
              clientId: 'client-a',
              key,
              userId: 'user-a',
              tenantId: 'tenant-a',
              permissions: ['customer:read'],
            },
          ])
        : undefined,
  };
  const tools = {
    listTools: jest
      .fn()
      .mockReturnValue({ tools: [{ name: 'search_customer' }] }),
    executeDirect: jest
      .fn()
      .mockResolvedValue({ success: true, toolName: 'search_customer' }),
    run: jest.fn().mockResolvedValue({ answer: 'ok', rounds: 1 }),
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [ToolCallingController],
      providers: [
        ToolClientAuthGuard,
        { provide: ConfigService, useValue: config },
        { provide: ToolCallingService, useValue: tools },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => app.close());

  beforeEach(() => jest.clearAllMocks());

  it('protects routes and lists tools only after server-side credential resolution', async () => {
    await request(app.getHttpServer()).get('/ai/tools').expect(401);
    const result = await request(app.getHttpServer())
      .get('/ai/tools')
      .set('Authorization', `Bearer ${key}`)
      .expect(200);
    expect(result.body).toEqual({ tools: [{ name: 'search_customer' }] });
    expect(tools.listTools).toHaveBeenCalledWith({
      clientId: 'client-a',
      userId: 'user-a',
      tenantId: 'tenant-a',
      permissions: ['customer:read'],
    });
  });

  it('routes direct execution and full tool calling through the same protected API', async () => {
    await request(app.getHttpServer())
      .post('/ai/tools/execute')
      .set('Authorization', `Bearer ${key}`)
      .set('Idempotency-Key', 'test-idem-0001')
      .send({ toolName: 'search_customer', arguments: { name: 'Mina' } })
      .expect(200);
    expect(tools.executeDirect).toHaveBeenCalledWith(
      { toolName: 'search_customer', arguments: { name: 'Mina' } },
      expect.objectContaining({ tenantId: 'tenant-a' }),
      expect.objectContaining({ idempotencyKey: 'test-idem-0001' }),
    );

    await request(app.getHttpServer())
      .post('/ai/tool-calling')
      .set('Authorization', `Bearer ${key}`)
      .send({ message: 'Find Mina.' })
      .expect(200);
    expect(tools.run).toHaveBeenCalledWith(
      { message: 'Find Mina.' },
      expect.objectContaining({ userId: 'user-a', tenantId: 'tenant-a' }),
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      expect.objectContaining({ requestId: expect.any(String) }),
    );
  });

  it('rejects unsafe idempotency keys before tool execution', async () => {
    await request(app.getHttpServer())
      .post('/ai/tools/execute')
      .set('Authorization', `Bearer ${key}`)
      .set('Idempotency-Key', 'bad key')
      .send({ toolName: 'search_customer', arguments: { name: 'Mina' } })
      .expect(400);
    expect(tools.executeDirect).not.toHaveBeenCalled();
  });
});
