import { Injectable, Logger } from '@nestjs/common';
import { performance } from 'node:perf_hooks';
import { StructuredOutputValidationService } from '../structured-output/structured-output-validation.service';
import { SafeToolError } from './tool-calling.errors';
import type {
  ToolExecutionContext,
  ToolExecutionResult,
} from './tool-calling.types';
import { ToolRegistryService } from './tool-registry.service';

export interface ExecuteToolOptions {
  confirmedSideEffects?: readonly string[];
  toolCallId?: string;
}

@Injectable()
export class ToolExecutionService {
  private readonly logger = new Logger(ToolExecutionService.name);

  constructor(
    private readonly registry: ToolRegistryService,
    private readonly validation: StructuredOutputValidationService,
  ) {}

  async execute(
    name: string,
    argumentsValue: unknown,
    context: ToolExecutionContext,
    options: ExecuteToolOptions = {},
  ): Promise<ToolExecutionResult> {
    const started = performance.now();
    let status = 'failed';
    let toolName = name;
    try {
      const tool = this.registry.get(name);
      toolName = tool.name;
      if (!context.userId || !context.tenantId || !context.clientId)
        throw new SafeToolError(
          'AUTH_CONTEXT_REQUIRED',
          'Authenticated server context is required.',
        );
      if (!context.permissions.includes(tool.permission))
        throw new SafeToolError(
          'FORBIDDEN',
          'You are not authorized to use this tool.',
        );
      if (tool.confirmationRequired) {
        if (!options.confirmedSideEffects?.includes(tool.name))
          throw new SafeToolError(
            'CONFIRMATION_REQUIRED',
            'Explicit caller confirmation is required for this side effect.',
          );
        if (!context.idempotencyKey)
          throw new SafeToolError(
            'IDEMPOTENCY_KEY_REQUIRED',
            'An Idempotency-Key header is required for this side effect.',
          );
      }
      try {
        this.validation.assertSafeValue(argumentsValue);
      } catch {
        throw new SafeToolError(
          'INVALID_ARGUMENTS',
          'Tool arguments are unsafe or exceed the configured size limits.',
        );
      }
      const parsed = tool.inputSchema.safeParse(argumentsValue);
      if (!parsed.success)
        throw new SafeToolError(
          'INVALID_ARGUMENTS',
          `Tool arguments failed validation: ${parsed.error.issues
            .slice(0, 5)
            .map(
              (issue) =>
                `${issue.path.map(String).join('.') || 'input'} ${issue.code}`,
            )
            .join('; ')}`,
        );
      if (context.signal.aborted)
        throw new SafeToolError(
          'TOOL_CANCELLED',
          'Tool execution was cancelled.',
        );

      const timeoutController = new AbortController();
      const executionContext = {
        ...context,
        signal: AbortSignal.any([context.signal, timeoutController.signal]),
      };
      const result = await this.withTimeout(
        tool.handler(parsed.data, executionContext),
        context.signal,
        timeoutController,
        tool.timeoutMs,
      );
      try {
        this.validation.assertSafeValue(result);
      } catch {
        throw new SafeToolError(
          'INVALID_TOOL_RESULT',
          'Tool returned an unsafe or oversized result.',
        );
      }
      status = 'success';
      return {
        success: true,
        toolName: tool.name,
        ...(options.toolCallId ? { toolCallId: options.toolCallId } : {}),
        data: result,
        durationMs: Math.round(performance.now() - started),
      };
    } catch (error) {
      const safe =
        error instanceof SafeToolError
          ? error
          : new SafeToolError(
              'TOOL_EXECUTION_FAILED',
              'Tool execution failed.',
            );
      return {
        success: false,
        toolName,
        ...(options.toolCallId ? { toolCallId: options.toolCallId } : {}),
        error: { code: safe.code, message: safe.message },
        durationMs: Math.round(performance.now() - started),
      };
    } finally {
      const durationMs = Math.round(performance.now() - started);
      this.logger.log(
        `tool execution requestId=${context.requestId} userId=${context.userId || 'unknown'} tenantId=${context.tenantId || 'unknown'} tool=${toolName} toolCallId=${options.toolCallId ?? 'direct'} status=${status} durationMs=${durationMs}`,
      );
    }
  }

  private async withTimeout<T>(
    promise: Promise<T>,
    signal: AbortSignal,
    timeoutController: AbortController,
    timeoutMs: number,
  ): Promise<T> {
    if (signal.aborted)
      throw new SafeToolError(
        'TOOL_CANCELLED',
        'Tool execution was cancelled.',
      );
    return await new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        timeoutController.abort();
        reject(new SafeToolError('TOOL_TIMEOUT', 'Tool execution timed out.'));
      }, timeoutMs);
      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        cleanup();
        timeoutController.abort();
        reject(
          new SafeToolError('TOOL_CANCELLED', 'Tool execution was cancelled.'),
        );
      };
      signal.addEventListener('abort', onAbort, { once: true });
      promise.then(
        (value) => {
          cleanup();
          resolve(value);
        },
        (error: unknown) => {
          cleanup();
          reject(
            error instanceof Error
              ? error
              : new Error('Tool execution failed.'),
          );
        },
      );
    });
  }
}
