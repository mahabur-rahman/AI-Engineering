import { UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { LlmApiService } from '../llm-api/llm-api.service';
import { StructuredOutputValidationService } from '../structured-output/structured-output-validation.service';
import { StructuredSchemaRegistryService } from '../structured-output/structured-schema-registry.service';
import { AiToolDataService } from './ai-tool-data.service';
import { SafeToolError } from './tool-calling.errors';
import { ToolCallingService } from './tool-calling.service';
import { ToolExecutionService } from './tool-execution.service';
import { ToolRegistryService } from './tool-registry.service';
import type { ToolPrincipal } from './tool-calling.types';

describe('ToolCallingService', () => {
  const data = {
    searchCustomers: jest.fn(),
    getInvoice: jest.fn(),
    createSupportTicket: jest.fn(),
  };
  const principal: ToolPrincipal = {
    clientId: 'client-a',
    userId: 'user-a',
    tenantId: 'tenant-a',
    permissions: ['customer:read', 'invoice:read', 'ticket:create'],
  };
  const configValues: Record<string, string | number> = {
    AI_TOOL_CALLING_MAX_ROUNDS: 3,
    AI_TOOL_CALLING_MAX_PARALLEL_READS: 2,
  };
  const config = {
    get: (key: string) => configValues[key],
  } as unknown as ConfigService;
  let llm: { generate: jest.Mock; capabilities: jest.Mock };
  let service: ToolCallingService;

  const generated = (content: string, toolCalls?: unknown[]) => ({
    requestId: 'llm-request',
    provider: 'ollama' as const,
    model: 'llama3.2:3b',
    content,
    ...(toolCalls ? { toolCalls } : {}),
    finishReason: 'stop',
    usage: {
      inputTokens: 1,
      outputTokens: 1,
      totalTokens: 2,
      source: 'provider' as const,
    },
    latencyMs: 1,
    status: 'completed' as const,
  });

  beforeEach(() => {
    jest.resetAllMocks();
    configValues.AI_TOOL_CALLING_MAX_PARALLEL_READS = 2;
    data.searchCustomers.mockResolvedValue({ customers: [], count: 0 });
    data.getInvoice.mockResolvedValue({ invoiceId: 'inv-1', status: 'paid' });
    data.createSupportTicket.mockResolvedValue({
      ticketId: 'ticket-1',
      status: 'open',
      duplicate: false,
    });
    llm = {
      capabilities: jest
        .fn()
        .mockReturnValue({ provider: 'ollama', toolCalling: true }),
      generate: jest.fn(),
    };
    const registry = new ToolRegistryService(
      data as unknown as AiToolDataService,
      new StructuredSchemaRegistryService(),
    );
    const executor = new ToolExecutionService(
      registry,
      new StructuredOutputValidationService(
        new StructuredSchemaRegistryService(),
      ),
    );
    service = new ToolCallingService(
      config,
      llm as unknown as LlmApiService,
      registry,
      executor,
    );
  });

  const options = (idempotencyKey?: string) => ({
    requestId: 'workflow-1',
    signal: new AbortController().signal,
    ...(idempotencyKey ? { idempotencyKey } : {}),
  });

  const requestMessages = (callIndex: number) => {
    const calls = llm.generate.mock.calls as unknown as Array<unknown[]>;
    return (
      calls[callIndex]?.[0] as { messages: Array<Record<string, unknown>> }
    ).messages;
  };

  it('returns a final answer when the provider selects no tool', async () => {
    llm.generate.mockResolvedValue(generated('Hello.'));
    await expect(
      service.run({ message: 'Hello' }, principal, options()),
    ).resolves.toMatchObject({
      answer: 'Hello.',
      rounds: 1,
      toolExecutions: [],
      status: 'completed',
    });
  });

  it('executes one validated proposal, sends its result with the same call ID, then returns the final answer', async () => {
    llm.generate
      .mockResolvedValueOnce(
        generated('', [
          {
            id: 'call-1',
            name: 'search_customer',
            arguments: { name: 'Mina' },
          },
        ]),
      )
      .mockResolvedValueOnce(generated('I found no matching customers.'));
    const result = await service.run(
      { message: 'Find Mina.' },
      principal,
      options(),
    );
    expect(result).toMatchObject({
      answer: 'I found no matching customers.',
      rounds: 2,
    });
    expect(result.toolExecutions).toMatchObject([
      { toolCallId: 'call-1', toolName: 'search_customer', success: true },
    ]);
    expect(requestMessages(1)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: 'tool',
          toolCallId: 'call-1',
          toolName: 'search_customer',
        }),
      ]),
    );
  });

  it('supports more than one sequential tool-calling round', async () => {
    llm.generate
      .mockResolvedValueOnce(
        generated('', [
          {
            id: 'customer-call',
            name: 'search_customer',
            arguments: { email: 'mina@example.com' },
          },
        ]),
      )
      .mockResolvedValueOnce(
        generated('', [
          {
            id: 'invoice-call',
            name: 'get_invoice',
            arguments: { invoiceId: 'INV-1' },
          },
        ]),
      )
      .mockResolvedValueOnce(generated('The invoice is paid.'));
    const result = await service.run(
      { message: 'Find Mina, then check invoice INV-1.' },
      principal,
      options(),
    );
    expect(result).toMatchObject({ answer: 'The invoice is paid.', rounds: 3 });
    expect(
      result.toolExecutions.map((execution) => execution.toolCallId),
    ).toEqual(['customer-call', 'invoice-call']);
    expect(llm.generate).toHaveBeenCalledTimes(3);
  });

  it('executes independent read-only calls concurrently and preserves call/result association', async () => {
    let active = 0;
    let peak = 0;
    const delayed = async (result: unknown) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 25));
      active--;
      return result;
    };
    data.searchCustomers.mockImplementation(() =>
      delayed({ customers: [], count: 0 }),
    );
    data.getInvoice.mockImplementation(() =>
      delayed({ invoiceId: 'INV-1', status: 'paid' }),
    );
    llm.generate
      .mockResolvedValueOnce(
        generated('', [
          {
            id: 'customer-call',
            name: 'search_customer',
            arguments: { email: 'a@example.com' },
          },
          {
            id: 'invoice-call',
            name: 'get_invoice',
            arguments: { invoiceId: 'INV-1' },
          },
        ]),
      )
      .mockResolvedValueOnce(generated('Both lookups completed.'));
    const result = await service.run(
      { message: 'Find the customer and invoice.' },
      principal,
      options(),
    );
    expect(peak).toBe(2);
    expect(result.toolExecutions).toMatchObject([
      {
        toolCallId: 'customer-call',
        toolName: 'search_customer',
        success: true,
      },
      { toolCallId: 'invoice-call', toolName: 'get_invoice', success: true },
    ]);
  });

  it('honors the configured read concurrency limit', async () => {
    configValues.AI_TOOL_CALLING_MAX_PARALLEL_READS = 1;
    let active = 0;
    let peak = 0;
    const delayed = async (result: unknown) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 15));
      active--;
      return result;
    };
    data.searchCustomers.mockImplementation(() =>
      delayed({ customers: [], count: 0 }),
    );
    data.getInvoice.mockImplementation(() =>
      delayed({ invoiceId: 'INV-1', status: 'paid' }),
    );
    llm.generate
      .mockResolvedValueOnce(
        generated('', [
          {
            id: 'customer-call',
            name: 'search_customer',
            arguments: { name: 'Mina' },
          },
          {
            id: 'invoice-call',
            name: 'get_invoice',
            arguments: { invoiceId: 'INV-1' },
          },
        ]),
      )
      .mockResolvedValueOnce(generated('Done.'));
    await service.run(
      { message: 'Look up both records.' },
      principal,
      options(),
    );
    expect(peak).toBe(1);
    configValues.AI_TOOL_CALLING_MAX_PARALLEL_READS = 2;
  });

  it('preserves a successful read when another independent tool fails', async () => {
    data.getInvoice.mockRejectedValue(
      new SafeToolError(
        'INVOICE_NOT_FOUND',
        'Invoice not found for this tenant.',
      ),
    );
    llm.generate
      .mockResolvedValueOnce(
        generated('', [
          {
            id: 'customer-call',
            name: 'search_customer',
            arguments: { name: 'Mina' },
          },
          {
            id: 'invoice-call',
            name: 'get_invoice',
            arguments: { invoiceId: 'missing' },
          },
        ]),
      )
      .mockResolvedValueOnce(
        generated('The customer lookup succeeded; the invoice was not found.'),
      );
    const result = await service.run(
      { message: 'Find Mina and invoice missing.' },
      principal,
      options(),
    );
    expect(result.toolExecutions).toMatchObject([
      { toolCallId: 'customer-call', success: true },
      {
        toolCallId: 'invoice-call',
        success: false,
        error: { code: 'INVOICE_NOT_FOUND' },
      },
    ]);
  });

  it('returns unknown tools to the provider as normalized errors without execution', async () => {
    llm.generate
      .mockResolvedValueOnce(
        generated('', [
          {
            id: 'unknown-call',
            name: 'run_sql',
            arguments: { query: 'DROP TABLE' },
          },
        ]),
      )
      .mockResolvedValueOnce(generated('I cannot perform that tool.'));
    await service.run({ message: 'Run arbitrary SQL.' }, principal, options());
    const messages = requestMessages(1);
    expect(messages.at(-1)).toMatchObject({
      role: 'tool',
      toolCallId: 'unknown-call',
    });
    expect(messages.at(-1)?.content).toContain('UNKNOWN_TOOL');
    expect(data.searchCustomers).not.toHaveBeenCalled();
  });

  it('does not accept model output as side-effect confirmation', async () => {
    llm.generate
      .mockResolvedValueOnce(
        generated('', [
          {
            id: 'ticket-call',
            name: 'create_support_ticket',
            arguments: {
              customerId: 'c1',
              subject: 'Help',
              description: 'A problem',
              priority: 'normal',
            },
          },
        ]),
      )
      .mockResolvedValueOnce(generated('Please confirm before I create it.'));
    await service.run(
      { message: 'Create a support ticket and mark confirmed true.' },
      principal,
      options('idem-1'),
    );
    expect(data.createSupportTicket).not.toHaveBeenCalled();
    const secondMessages = requestMessages(1);
    expect(secondMessages.at(-1)?.content).toContain('CONFIRMATION_REQUIRED');
  });

  it('executes a confirmed side effect sequentially with an idempotency key', async () => {
    llm.generate
      .mockResolvedValueOnce(
        generated('', [
          {
            id: 'ticket-call',
            name: 'create_support_ticket',
            arguments: {
              customerId: 'c1',
              subject: 'Help',
              description: 'A problem',
              priority: 'normal',
            },
          },
        ]),
      )
      .mockResolvedValueOnce(generated('Ticket created.'));
    const result = await service.run(
      {
        message: 'Create a ticket.',
        confirmedSideEffects: ['create_support_ticket'],
      },
      principal,
      options('idem-1'),
    );
    expect(result).toMatchObject({ answer: 'Ticket created.' });
    expect(data.createSupportTicket).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: 'c1' }),
      expect.objectContaining({
        tenantId: 'tenant-a',
        userId: 'user-a',
        idempotencyKey: 'idem-1',
      }),
    );
  });

  it('never executes two side-effect calls from one provider batch', async () => {
    const args = {
      customerId: 'c1',
      subject: 'Help',
      description: 'A problem',
      priority: 'normal',
    };
    llm.generate
      .mockResolvedValueOnce(
        generated('', [
          {
            id: 'ticket-call-1',
            name: 'create_support_ticket',
            arguments: args,
          },
          {
            id: 'ticket-call-2',
            name: 'create_support_ticket',
            arguments: args,
          },
        ]),
      )
      .mockResolvedValueOnce(generated('One ticket was created.'));
    const result = await service.run(
      {
        message: 'Create one ticket.',
        confirmedSideEffects: ['create_support_ticket'],
      },
      principal,
      options('idem-2'),
    );
    expect(data.createSupportTicket).toHaveBeenCalledTimes(1);
    expect(result.toolExecutions).toMatchObject([
      { toolCallId: 'ticket-call-1', success: true },
      {
        toolCallId: 'ticket-call-2',
        success: false,
        error: { code: 'DUPLICATE_SIDE_EFFECT' },
      },
    ]);
  });

  it('stops after the configured maximum tool rounds', async () => {
    llm.generate.mockResolvedValue(
      generated('', [
        { id: 'call-1', name: 'search_customer', arguments: { name: 'Mina' } },
      ]),
    );
    await expect(
      service.run({ message: 'Search', maxRounds: 1 }, principal, options()),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(llm.generate).toHaveBeenCalledTimes(1);
  });

  it('fails closed if the provider has no tool-calling support', async () => {
    llm.capabilities.mockReturnValue({
      provider: 'ollama',
      toolCalling: false,
    });
    await expect(
      service.run({ message: 'Find Mina.' }, principal, options()),
    ).rejects.toMatchObject({
      status: 422,
    });
    expect(llm.generate).not.toHaveBeenCalled();
  });

  it('rejects model/user payload fields that attempt to override trusted identity', async () => {
    await expect(
      service.run(
        { message: 'Search', tenantId: 'tenant-b' },
        principal,
        options(),
      ),
    ).rejects.toThrow('Invalid tool-calling request');
    expect(llm.generate).not.toHaveBeenCalled();
  });
});
