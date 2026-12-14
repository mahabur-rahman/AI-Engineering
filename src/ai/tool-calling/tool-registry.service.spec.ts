import { z } from 'zod';
import { StructuredSchemaRegistryService } from '../structured-output/structured-schema-registry.service';
import { AiToolDataService } from './ai-tool-data.service';
import { ToolRegistryService } from './tool-registry.service';

describe('ToolRegistryService', () => {
  let registry: ToolRegistryService;
  const data = {
    searchCustomers: jest.fn(),
    getInvoice: jest.fn(),
    createSupportTicket: jest.fn(),
  } as unknown as AiToolDataService;

  beforeEach(() => {
    registry = new ToolRegistryService(
      data,
      new StructuredSchemaRegistryService(),
    );
  });

  it('registers strict customer, invoice, and side-effect ticket schemas', () => {
    expect(
      registry.listForPermissions([
        'customer:read',
        'invoice:read',
        'ticket:create',
      ]),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'search_customer', sideEffect: false }),
        expect.objectContaining({ name: 'get_invoice', sideEffect: false }),
        expect.objectContaining({
          name: 'create_support_ticket',
          sideEffect: true,
          confirmationRequired: true,
        }),
      ]),
    );
    const customerSchema = registry.getLlmTools(['customer:read'])[0]
      .inputSchema;
    expect(
      Array.isArray(customerSchema.oneOf) ||
        Array.isArray(customerSchema.anyOf),
    ).toBe(true);
  });

  it('filters tool definitions by trusted permissions', () => {
    expect(
      registry.listForPermissions(['invoice:read']).map(({ name }) => name),
    ).toEqual(['get_invoice']);
  });

  it('rejects duplicate and invalid tool definitions', () => {
    const base = {
      name: 'unique_tool',
      description: 'A test tool.',
      inputSchema: z.object({ value: z.string() }).strict(),
      permission: 'customer:read' as const,
      readOnly: true,
      confirmationRequired: false,
      timeoutMs: 1_000,
      parallelSafe: true,
      handler: jest.fn().mockResolvedValue({}),
    };
    registry.register(base);
    expect(() => registry.register(base)).toThrow('Duplicate tool name');
    expect(() => registry.register({ ...base, name: 'Bad-name' })).toThrow(
      'Tool name',
    );
    expect(() =>
      registry.register({
        ...base,
        name: 'unconvertible_schema',
        inputSchema: z.any(),
      }),
    ).toThrow('schema must describe an object');
    expect(() =>
      registry.register({ ...base, name: 'bad_timeout', timeoutMs: 1 }),
    ).toThrow('timeout');
  });

  it('rejects unknown tool names', () => {
    expect(() => registry.get('run_sql')).toThrow(
      'The requested tool is not registered.',
    );
  });
});
