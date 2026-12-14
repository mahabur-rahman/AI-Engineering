import type { PrismaClient } from '@prisma/client';
import { AiToolDataService } from './ai-tool-data.service';
import { SafeToolError } from './tool-calling.errors';
import type { ToolExecutionContext } from './tool-calling.types';

describe('AiToolDataService', () => {
  const prisma = {
    customer: { findMany: jest.fn(), findUnique: jest.fn() },
    invoice: { findFirst: jest.fn() },
    supportTicket: { findUnique: jest.fn(), create: jest.fn() },
  };
  const context: ToolExecutionContext = {
    clientId: 'client-a',
    userId: 'user-a',
    tenantId: 'tenant-a',
    permissions: ['customer:read', 'invoice:read', 'ticket:create'],
    requestId: 'req-1',
    signal: new AbortController().signal,
    idempotencyKey: 'idem-a',
  };
  let service: AiToolDataService;

  beforeEach(() => {
    jest.resetAllMocks();
    service = new AiToolDataService(prisma as unknown as PrismaClient);
  });

  it('always scopes customer searches to the authenticated tenant and masks email', async () => {
    prisma.customer.findMany.mockResolvedValue([
      { id: 'c1', name: 'Mina', email: 'mina@example.com' },
    ]);
    await expect(
      service.searchCustomers({ name: 'Mina' }, context),
    ).resolves.toEqual({
      customers: [{ id: 'c1', name: 'Mina', email: 'm***@example.com' }],
      count: 1,
    });
    expect(prisma.customer.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: 'tenant-a',
          name: { contains: 'Mina', mode: 'insensitive' },
        },
      }),
    );
  });

  it('scopes invoice ID and invoice number lookups to the authenticated tenant', async () => {
    prisma.invoice.findFirst.mockResolvedValue(null);
    await expect(service.getInvoice('INV-1', context)).rejects.toMatchObject({
      code: 'INVOICE_NOT_FOUND',
    });
    expect(prisma.invoice.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: 'tenant-a',
          OR: [{ id: 'INV-1' }, { invoiceNumber: 'INV-1' }],
        },
      }),
    );
  });

  it('rejects cross-tenant customer references before creating a ticket', async () => {
    prisma.supportTicket.findUnique.mockResolvedValue(null);
    prisma.customer.findUnique.mockResolvedValue(null);
    await expect(
      service.createSupportTicket(
        {
          customerId: 'foreign-customer',
          subject: 'Help',
          description: 'Issue',
          priority: 'normal',
        },
        context,
      ),
    ).rejects.toBeInstanceOf(SafeToolError);
    expect(prisma.customer.findUnique).toHaveBeenCalledWith({
      where: { id_tenantId: { id: 'foreign-customer', tenantId: 'tenant-a' } },
      select: { id: true },
    });
    expect(prisma.supportTicket.create).not.toHaveBeenCalled();
  });

  it('returns an idempotent prior ticket only to its creator for the same payload', async () => {
    prisma.supportTicket.findUnique.mockResolvedValue({
      id: 'ticket-1',
      tenantId: 'tenant-a',
      customerId: 'customer-1',
      createdByUserId: 'user-a',
      subject: 'Help',
      description: 'Issue',
      priority: 'normal',
      status: 'open',
    });
    await expect(
      service.createSupportTicket(
        {
          customerId: 'customer-1',
          subject: 'Help',
          description: 'Issue',
          priority: 'normal',
        },
        context,
      ),
    ).resolves.toEqual({
      ticketId: 'ticket-1',
      status: 'open',
      duplicate: true,
    });
    expect(prisma.supportTicket.create).not.toHaveBeenCalled();
  });

  it('rejects reusing an idempotency key for different content', async () => {
    prisma.supportTicket.findUnique.mockResolvedValue({
      id: 'ticket-1',
      createdByUserId: 'user-a',
      customerId: 'customer-1',
      subject: 'Different',
      description: 'Issue',
      priority: 'normal',
      status: 'open',
    });
    await expect(
      service.createSupportTicket(
        {
          customerId: 'customer-1',
          subject: 'Help',
          description: 'Issue',
          priority: 'normal',
        },
        context,
      ),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  });
});
