export type ToolPermission = 'customer:read' | 'invoice:read' | 'ticket:create';

export interface ToolPrincipal {
  clientId: string;
  userId: string;
  tenantId: string;
  permissions: readonly ToolPermission[];
}

export interface ToolExecutionContext extends ToolPrincipal {
  requestId: string;
  signal: AbortSignal;
  idempotencyKey?: string;
}

export interface ToolExecutionResult {
  success: boolean;
  toolName: string;
  toolCallId?: string;
  data?: unknown;
  error?: { code: string; message: string };
  durationMs: number;
}
