import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { Request } from 'express';
import type { ToolPrincipal } from './tool-calling.types';

const permissions = z.array(
  z.enum(['customer:read', 'invoice:read', 'ticket:create']),
);
const clientSchema = z
  .object({
    clientId: z.string().min(1).max(100),
    key: z.string().min(32).max(256),
    userId: z.string().min(1).max(128),
    tenantId: z.string().min(1).max(128),
    permissions,
  })
  .strict();

type RegisteredClient = z.infer<typeof clientSchema>;
type ToolRequest = Request & { toolPrincipal?: ToolPrincipal };

@Injectable()
export class ToolClientAuthGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const raw = this.config.get<string>('AI_TOOL_CLIENTS_JSON');
    if (!raw || raw.length > 32_000) {
      throw new ServiceUnavailableException(
        'Tool calling is disabled until AI_TOOL_CLIENTS_JSON is configured.',
      );
    }
    const clients = this.parseClients(raw);
    const request = context.switchToHttp().getRequest<ToolRequest>();
    const header = request.headers.authorization ?? '';
    const supplied = header.startsWith('Bearer ') ? header.slice(7) : '';
    const client = clients.find((entry) => this.safeEqual(entry.key, supplied));
    if (!client)
      throw new UnauthorizedException('Invalid tool API credential.');
    request.toolPrincipal = {
      clientId: client.clientId,
      userId: client.userId,
      tenantId: client.tenantId,
      permissions: client.permissions,
    };
    return true;
  }

  private parseClients(raw: string): RegisteredClient[] {
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      throw new ServiceUnavailableException(
        'AI_TOOL_CLIENTS_JSON must contain a JSON array of server-side tool identities.',
      );
    }
    const parsed = z.array(clientSchema).min(1).max(100).safeParse(value);
    if (!parsed.success) {
      throw new ServiceUnavailableException(
        'AI_TOOL_CLIENTS_JSON contains an invalid tool identity configuration.',
      );
    }
    const clientIds = new Set<string>();
    for (const client of parsed.data) {
      if (clientIds.has(client.clientId)) {
        throw new ServiceUnavailableException(
          'AI_TOOL_CLIENTS_JSON clientId values must be unique.',
        );
      }
      clientIds.add(client.clientId);
    }
    return parsed.data;
  }

  private safeEqual(expected: string, supplied: string): boolean {
    const expectedBytes = Buffer.from(expected);
    const suppliedBytes = Buffer.from(supplied);
    return (
      expectedBytes.length === suppliedBytes.length &&
      timingSafeEqual(expectedBytes, suppliedBytes)
    );
  }
}

export function getToolPrincipal(request: Request): ToolPrincipal {
  const principal = (request as ToolRequest).toolPrincipal;
  if (!principal)
    throw new UnauthorizedException('Authenticated tool client missing.');
  return principal;
}
