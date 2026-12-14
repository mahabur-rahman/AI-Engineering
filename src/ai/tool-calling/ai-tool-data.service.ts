import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import type { ToolExecutionContext } from './tool-calling.types';
import { SafeToolError } from './tool-calling.errors';

export const AI_TOOL_PRISMA = Symbol('AI_TOOL_PRISMA');

@Injectable()
export class AiToolDataService implements OnModuleDestroy {
  private readonly logger = new Logger(AiToolDataService.name);

  constructor(@Inject(AI_TOOL_PRISMA) private readonly prisma: PrismaClient) {}

  async searchCustomers(
    input: { customerId?: string; email?: string; name?: string },
    context: ToolExecutionContext,
  ) {
    const where: Prisma.CustomerWhereInput = { tenantId: context.tenantId };
    if (input.customerId) where.id = input.customerId;
    else if (input.email)
      where.email = { equals: input.email, mode: 'insensitive' };
    else if (input.name)
      where.name = { contains: input.name, mode: 'insensitive' };
    else
      throw new SafeToolError(
        'INVALID_ARGUMENTS',
        'Provide a customer ID, email, or name.',
      );

    const rows = await this.runDatabase(() =>
      this.prisma.customer.findMany({
        where,
        select: { id: true, name: true, email: true },
        orderBy: { name: 'asc' },
        take: 5,
      }),
    );
    return {
      customers: rows.map((row) => ({
        id: row.id,
        name: row.name,
        email: this.maskEmail(row.email),
      })),
      count: rows.length,
    };
  }

  async getInvoice(invoiceId: string, context: ToolExecutionContext) {
    const invoice = await this.runDatabase(() =>
      this.prisma.invoice.findFirst({
        where: {
          tenantId: context.tenantId,
          OR: [{ id: invoiceId }, { invoiceNumber: invoiceId }],
        },
        select: {
          id: true,
          invoiceNumber: true,
          status: true,
          total: true,
          currency: true,
          dueAt: true,
          customer: { select: { id: true, name: true } },
        },
      }),
    );
    if (!invoice)
      throw new SafeToolError(
        'INVOICE_NOT_FOUND',
        'Invoice not found for this tenant.',
      );
    return {
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      status: invoice.status,
      total: Number(invoice.total),
      currency: invoice.currency,
      dueAt: invoice.dueAt?.toISOString() ?? null,
      customer: invoice.customer,
    };
  }

  async createSupportTicket(
    input: {
      customerId: string;
      subject: string;
      description: string;
      priority: 'low' | 'normal' | 'high';
    },
    context: ToolExecutionContext,
  ) {
    const idempotencyKey = context.idempotencyKey;
    if (!idempotencyKey)
      throw new SafeToolError(
        'IDEMPOTENCY_KEY_REQUIRED',
        'A request idempotency key is required.',
      );
    try {
      const existing = await this.prisma.supportTicket.findUnique({
        where: {
          tenantId_idempotencyKey: {
            tenantId: context.tenantId,
            idempotencyKey,
          },
        },
      });
      if (existing) {
        if (
          existing.createdByUserId !== context.userId ||
          existing.customerId !== input.customerId ||
          existing.subject !== input.subject ||
          existing.description !== input.description ||
          existing.priority !== input.priority
        )
          throw new SafeToolError(
            'IDEMPOTENCY_KEY_REUSED',
            'This idempotency key was already used for a different request.',
          );
        return {
          ticketId: existing.id,
          status: existing.status,
          duplicate: true,
        };
      }

      const customer = await this.prisma.customer.findUnique({
        where: {
          id_tenantId: { id: input.customerId, tenantId: context.tenantId },
        },
        select: { id: true },
      });
      if (!customer)
        throw new SafeToolError(
          'CUSTOMER_NOT_FOUND',
          'Customer not found for this tenant.',
        );

      const ticket = await this.prisma.supportTicket.create({
        data: {
          tenantId: context.tenantId,
          customerId: customer.id,
          createdByUserId: context.userId,
          idempotencyKey,
          subject: input.subject,
          description: input.description,
          priority: input.priority,
        },
        select: { id: true, status: true },
      });
      return { ticketId: ticket.id, status: ticket.status, duplicate: false };
    } catch (error) {
      if (error instanceof SafeToolError) throw error;
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2002') {
          const existing = await this.prisma.supportTicket.findUnique({
            where: {
              tenantId_idempotencyKey: {
                tenantId: context.tenantId,
                idempotencyKey,
              },
            },
            select: {
              id: true,
              status: true,
              createdByUserId: true,
              customerId: true,
              subject: true,
              description: true,
              priority: true,
            },
          });
          if (
            existing?.createdByUserId === context.userId &&
            existing.customerId === input.customerId &&
            existing.subject === input.subject &&
            existing.description === input.description &&
            existing.priority === input.priority
          )
            return {
              ticketId: existing.id,
              status: existing.status,
              duplicate: true,
            };
          throw new SafeToolError(
            'IDEMPOTENCY_KEY_REUSED',
            'This idempotency key was already used for a different request.',
          );
        }
        if (error.code === 'P2021' || error.code === 'P2022')
          throw new SafeToolError(
            'DATA_SOURCE_NOT_READY',
            'Week 8 database migration has not been applied.',
          );
      }
      this.logger.error('tool data write failed errorType=DatabaseError');
      throw new SafeToolError(
        'DATA_SOURCE_UNAVAILABLE',
        'Tool data is temporarily unavailable.',
      );
    }
  }

  async onModuleDestroy() {
    await this.prisma.$disconnect();
  }

  private async runDatabase<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2021' || error.code === 'P2022')
          throw new SafeToolError(
            'DATA_SOURCE_NOT_READY',
            'Week 8 database migration has not been applied.',
          );
      }
      this.logger.error('tool data read failed errorType=DatabaseError');
      throw new SafeToolError(
        'DATA_SOURCE_UNAVAILABLE',
        'Tool data is temporarily unavailable.',
      );
    }
  }

  private maskEmail(email: string): string {
    const [local, domain] = email.split('@');
    if (!local || !domain) return 'redacted';
    return `${local.slice(0, 1)}***@${domain}`;
  }
}
