import {
  BadRequestException,
  ConflictException,
  Controller,
  ForbiddenException,
  Headers,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  NotFoundException,
  Post,
  Req,
  Res,
  ServiceUnavailableException,
  UnprocessableEntityException,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { SafeToolError } from './tool-calling.errors';
import {
  ToolClientAuthGuard,
  getToolPrincipal,
} from './tool-client-auth.guard';
import { ToolCallingService } from './tool-calling.service';

@Controller('ai')
@UseGuards(ToolClientAuthGuard)
export class ToolCallingController {
  constructor(private readonly tools: ToolCallingService) {}

  @Get('tools')
  list(@Req() request: Request) {
    return this.tools.listTools(getToolPrincipal(request));
  }

  @Post('tools/execute')
  @HttpCode(HttpStatus.OK)
  async execute(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.withAbort(response, async (signal, requestId) => {
      const result = await this.tools.executeDirect(
        request.body,
        getToolPrincipal(request),
        {
          requestId,
          signal,
          ...(idempotencyKey
            ? { idempotencyKey: this.validateIdempotencyKey(idempotencyKey) }
            : {}),
        },
      );
      response.setHeader('X-Request-ID', requestId);
      return result;
    });
  }

  @Post('tool-calling')
  @HttpCode(HttpStatus.OK)
  async run(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.withAbort(response, async (signal, requestId) => {
      const result = await this.tools.run(
        request.body,
        getToolPrincipal(request),
        {
          requestId,
          signal,
          ...(idempotencyKey
            ? { idempotencyKey: this.validateIdempotencyKey(idempotencyKey) }
            : {}),
        },
      );
      response.setHeader('X-Request-ID', requestId);
      return result;
    });
  }

  private validateIdempotencyKey(value: string): string {
    const key = value.trim();
    if (key.length < 8 || key.length > 128 || !/^[a-zA-Z0-9._:-]+$/.test(key))
      throw new BadRequestException(
        'Idempotency-Key must be 8–128 safe characters.',
      );
    return key;
  }

  private async withAbort<T>(
    response: Response,
    operation: (signal: AbortSignal, requestId: string) => Promise<T>,
  ): Promise<T> {
    const requestId = randomUUID();
    const controller = new AbortController();
    const onClose = () => {
      if (!response.writableEnded) controller.abort();
    };
    response.once('close', onClose);
    try {
      return await operation(controller.signal, requestId);
    } catch (error) {
      if (error instanceof SafeToolError) throw this.httpError(error);
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException({
        requestId,
        category: 'tool_calling_failed',
        message: 'The tool-calling request could not be completed.',
      });
    } finally {
      response.off('close', onClose);
    }
  }

  private httpError(error: SafeToolError): HttpException {
    const body = { category: error.code.toLowerCase(), message: error.message };
    switch (error.code) {
      case 'INVALID_REQUEST':
      case 'INVALID_ARGUMENTS':
        return new BadRequestException(body);
      case 'FORBIDDEN':
      case 'NO_TOOLS_AVAILABLE':
        return new ForbiddenException(body);
      case 'UNKNOWN_TOOL':
        return new NotFoundException(body);
      case 'IDEMPOTENCY_KEY_REUSED':
        return new ConflictException(body);
      case 'CONFIRMATION_REQUIRED':
      case 'IDEMPOTENCY_KEY_REQUIRED':
        return new UnprocessableEntityException(body);
      case 'DATA_SOURCE_NOT_READY':
      case 'DATA_SOURCE_UNAVAILABLE':
        return new ServiceUnavailableException(body);
      default:
        return new UnprocessableEntityException(body);
    }
  }
}
