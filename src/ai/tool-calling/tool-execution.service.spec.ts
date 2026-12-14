import { z } from 'zod';
import { StructuredOutputValidationService } from '../structured-output/structured-output-validation.service';
import { StructuredSchemaRegistryService } from '../structured-output/structured-schema-registry.service';
import { AiToolDataService } from './ai-tool-data.service';
import { ToolExecutionService } from './tool-execution.service';
import { ToolRegistryService } from './tool-registry.service';
import type { ToolExecutionContext } from './tool-calling.types';

describe('ToolExecutionService', () => {
  let service: ToolExecutionService;
  let registry: ToolRegistryService;
  const data = {
    searchCustomers: jest.fn(),
    getInvoice: jest.fn(),
    createSupportTicket: jest.fn(),
  };
  const context = (
    overrides: Partial<ToolExecutionContext> = {},
  ): ToolExecutionContext => ({
    clientId: 'test-client',
    userId: 'user-1',
    tenantId: 'tenant-a',
    permissions: ['customer:read', 'invoice:read', 'ticket:create'],
    requestId: 'request-1',
    signal: new AbortController().signal,
    ...overrides,
  });

  beforeEach(() => {
    jest.resetAllMocks();
    registry = new ToolRegistryService(
      data as unknown as AiToolDataService,
      new StructuredSchemaRegistryService(),
    );
    service = new ToolExecutionService(
      registry,
      new StructuredOutputValidationService(
        new StructuredSchemaRegistryService(),
      ),
    );
  });

  it('executes a valid registered tool with trusted actor context', async () => {
    data.searchCustomers.mockResolvedValue({
      count: 1,
      customers: [{ id: 'c1', name: 'Mina' }],
    });
    await expect(
      service.execute('search_customer', { name: 'Mina' }, context()),
    ).resolves.toMatchObject({
      success: true,
      data: { count: 1 },
    });
    expect(data.searchCustomers).toHaveBeenCalledWith(
      { name: 'Mina' },
      expect.objectContaining({ tenantId: 'tenant-a', userId: 'user-1' }),
    );
  });

  it('rejects unknown tools without executing arbitrary names', async () => {
    await expect(
      service.execute('run_sql', {}, context()),
    ).resolves.toMatchObject({
      success: false,
      error: { code: 'UNKNOWN_TOOL' },
    });
    expect(data.searchCustomers).not.toHaveBeenCalled();
  });

  it('rejects invalid, missing, extra, and oversized tool arguments', async () => {
    for (const args of [
      {},
      { name: '' },
      { name: 'Mina', tenantId: 'tenant-b' },
      { name: 'x'.repeat(16_001) },
    ]) {
      await expect(
        service.execute('search_customer', args, context()),
      ).resolves.toMatchObject({
        success: false,
        error: { code: 'INVALID_ARGUMENTS' },
      });
    }
    expect(data.searchCustomers).not.toHaveBeenCalled();
  });

  it('checks permission before the database handler', async () => {
    await expect(
      service.execute(
        'get_invoice',
        { invoiceId: 'INV-1' },
        context({ permissions: ['customer:read'] }),
      ),
    ).resolves.toMatchObject({ success: false, error: { code: 'FORBIDDEN' } });
    expect(data.getInvoice).not.toHaveBeenCalled();
  });

  it('requires caller confirmation and idempotency for support ticket creation', async () => {
    const args = {
      customerId: 'customer-1',
      subject: 'Billing issue',
      description: 'Please review this invoice.',
      priority: 'normal',
    };
    await expect(
      service.execute('create_support_ticket', args, context(), {
        confirmedSideEffects: ['create_support_ticket'],
      }),
    ).resolves.toMatchObject({
      success: false,
      error: { code: 'IDEMPOTENCY_KEY_REQUIRED' },
    });
    await expect(
      service.execute('create_support_ticket', args, context(), {
        toolCallId: 'call-1',
      }),
    ).resolves.toMatchObject({
      success: false,
      error: { code: 'CONFIRMATION_REQUIRED' },
    });
    expect(data.createSupportTicket).not.toHaveBeenCalled();
  });

  it('handles timeout and handler failures without exposing internals', async () => {
    registry.register({
      name: 'slow_read',
      description: 'A bounded test handler.',
      inputSchema: z.object({}).strict(),
      permission: 'customer:read',
      readOnly: true,
      confirmationRequired: false,
      timeoutMs: 100,
      parallelSafe: true,
      handler: () =>
        new Promise((resolve) => setTimeout(() => resolve({ ok: true }), 200)),
    });
    await expect(
      service.execute('slow_read', {}, context()),
    ).resolves.toMatchObject({
      success: false,
      error: { code: 'TOOL_TIMEOUT' },
    });

    data.searchCustomers.mockRejectedValue(
      new Error('database password=secret'),
    );
    const failure = await service.execute(
      'search_customer',
      { email: 'a@example.com' },
      context(),
    );
    expect(failure).toMatchObject({
      success: false,
      error: { code: 'TOOL_EXECUTION_FAILED' },
    });
    expect(JSON.stringify(failure)).not.toContain('secret');
  });

  it('validates tool results before exposing them to the model or caller', async () => {
    registry.register({
      name: 'oversized_result',
      description: 'A test tool returning an oversized value.',
      inputSchema: z.object({}).strict(),
      permission: 'customer:read',
      readOnly: true,
      confirmationRequired: false,
      parallelSafe: true,
      timeoutMs: 1_000,
      handler: () => Promise.resolve({ value: 'x'.repeat(70_000) }),
    });
    await expect(
      service.execute('oversized_result', {}, context()),
    ).resolves.toMatchObject({
      success: false,
      error: { code: 'INVALID_TOOL_RESULT' },
    });
  });
});
