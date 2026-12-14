import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { StructuredSchemaRegistryService } from '../structured-output/structured-schema-registry.service';
import { AiToolDataService } from './ai-tool-data.service';
import { SafeToolError } from './tool-calling.errors';
import type {
  ToolExecutionContext,
  ToolPermission,
} from './tool-calling.types';

export interface RegisteredTool {
  name: string;
  description: string;
  inputSchema: z.ZodType;
  providerSchema: Record<string, unknown>;
  permission: ToolPermission;
  readOnly: boolean;
  confirmationRequired: boolean;
  timeoutMs: number;
  parallelSafe: boolean;
  handler: (input: unknown, context: ToolExecutionContext) => Promise<unknown>;
}

const searchCustomerSchema = z.union([
  z.object({ customerId: z.string().min(1).max(128) }).strict(),
  z.object({ email: z.email().max(254) }).strict(),
  z.object({ name: z.string().min(1).max(120) }).strict(),
]);
const getInvoiceSchema = z
  .object({ invoiceId: z.string().min(1).max(128) })
  .strict();
const createTicketSchema = z
  .object({
    customerId: z.string().min(1).max(128),
    subject: z.string().min(1).max(200),
    description: z.string().min(1).max(4_000),
    priority: z.enum(['low', 'normal', 'high']),
  })
  .strict();

@Injectable()
export class ToolRegistryService {
  private readonly tools = new Map<string, RegisteredTool>();

  constructor(
    private readonly data: AiToolDataService,
    private readonly schemaRegistry: StructuredSchemaRegistryService,
  ) {
    this.register({
      name: 'search_customer',
      description:
        'Search this authenticated tenant for one customer by customer ID, email, or name. Returns at most five minimal, email-masked records.',
      inputSchema: searchCustomerSchema,
      permission: 'customer:read',
      readOnly: true,
      confirmationRequired: false,
      timeoutMs: 5_000,
      parallelSafe: true,
      handler: (input, context) =>
        this.data.searchCustomers(
          input as z.infer<typeof searchCustomerSchema>,
          context,
        ),
    });
    this.register({
      name: 'get_invoice',
      description:
        'Retrieve a single invoice by its record ID or invoice number, scoped to the authenticated tenant.',
      inputSchema: getInvoiceSchema,
      permission: 'invoice:read',
      readOnly: true,
      confirmationRequired: false,
      timeoutMs: 5_000,
      parallelSafe: true,
      handler: (input, context) =>
        this.data.getInvoice(
          (input as z.infer<typeof getInvoiceSchema>).invoiceId,
          context,
        ),
    });
    this.register({
      name: 'create_support_ticket',
      description:
        'Create one support ticket for a customer in the authenticated tenant. Execute only after explicit caller confirmation; never infer confirmation from the model.',
      inputSchema: createTicketSchema,
      permission: 'ticket:create',
      readOnly: false,
      confirmationRequired: true,
      timeoutMs: 10_000,
      parallelSafe: false,
      handler: (input, context) =>
        this.data.createSupportTicket(
          input as z.infer<typeof createTicketSchema>,
          context,
        ),
    });
  }

  register(
    definition: Omit<RegisteredTool, 'providerSchema'> & {
      providerSchema?: Record<string, unknown>;
    },
  ): void {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(definition.name))
      throw new Error(
        'Tool name must use lowercase letters, numbers, and underscores.',
      );
    if (this.tools.has(definition.name))
      throw new Error(`Duplicate tool name: ${definition.name}`);
    if (!definition.description.trim() || definition.description.length > 1_000)
      throw new Error('Tool description must contain 1–1000 characters.');
    if (
      !Number.isInteger(definition.timeoutMs) ||
      definition.timeoutMs < 100 ||
      definition.timeoutMs > 30_000
    )
      throw new Error(
        'Tool timeout must be between 100 and 30000 milliseconds.',
      );
    if (definition.readOnly && definition.confirmationRequired)
      throw new Error(
        'Read-only tools cannot require side-effect confirmation.',
      );
    if (
      !['customer:read', 'invoice:read', 'ticket:create'].includes(
        definition.permission,
      )
    )
      throw new Error(`Tool ${definition.name} has an unknown permission.`);
    let providerSchema = definition.providerSchema;
    try {
      providerSchema ??= z.toJSONSchema(definition.inputSchema, {
        target: 'draft-07',
      }) as Record<string, unknown>;
    } catch {
      throw new Error(
        `Tool ${definition.name} input schema cannot be converted to JSON Schema.`,
      );
    }
    if (
      providerSchema.type !== 'object' &&
      !Array.isArray(providerSchema.oneOf) &&
      !Array.isArray(providerSchema.anyOf)
    )
      throw new Error(
        `Tool ${definition.name} schema must describe an object.`,
      );
    const validation =
      this.schemaRegistry.validateSchemaDefinition(providerSchema);
    if (!validation.valid)
      throw new Error(`Tool ${definition.name} JSON Schema is invalid.`);
    this.tools.set(definition.name, { ...definition, providerSchema });
  }

  get(name: string): RegisteredTool {
    const tool = this.tools.get(name);
    if (!tool)
      throw new SafeToolError(
        'UNKNOWN_TOOL',
        'The requested tool is not registered.',
      );
    return tool;
  }

  listForPermissions(permissions: readonly ToolPermission[]) {
    return [...this.tools.values()]
      .filter((tool) => permissions.includes(tool.permission))
      .map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: structuredClone(tool.providerSchema),
        permission: tool.permission,
        sideEffect: !tool.readOnly,
        parallelSafe: tool.parallelSafe,
        confirmationRequired: tool.confirmationRequired,
        timeoutMs: tool.timeoutMs,
      }));
  }

  getLlmTools(permissions: readonly ToolPermission[]) {
    return [...this.tools.values()]
      .filter((tool) => permissions.includes(tool.permission))
      .map(({ name, description, providerSchema }) => ({
        name,
        description,
        inputSchema: structuredClone(providerSchema),
      }));
  }

  allForPermissions(permissions: readonly ToolPermission[]) {
    return [...this.tools.values()].filter((tool) =>
      permissions.includes(tool.permission),
    );
  }
}
