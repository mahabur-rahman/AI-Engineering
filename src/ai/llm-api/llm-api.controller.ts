import {
  Controller,
  Get,
  Post,
  Body,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { LlmApiAuthGuard } from './llm-api-auth.guard';
import { LlmApiService } from './llm-api.service';
import { LlmProviderError } from './llm-api.errors';

@Controller('ai/llm')
@UseGuards(LlmApiAuthGuard)
export class LlmApiController {
  constructor(private readonly llm: LlmApiService) {}

  @Get('providers')
  listProviders() {
    return this.llm.listProviders();
  }

  @Get('providers/ollama/health')
  providerHealth() {
    return this.llm.providerHealth();
  }

  @Get('models')
  listModels() {
    return this.llm.listModels();
  }

  @Get('capabilities')
  capabilities() {
    return this.llm.capabilities();
  }

  @Get('usage')
  usage() {
    return this.llm.usageRecords();
  }

  @Post('generate')
  async generate(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const abort = new AbortController();
    const onClose = () => {
      if (!response.writableEnded) abort.abort();
    };
    response.once('close', onClose);
    try {
      const result = await this.llm.generate(
        body,
        request.ip ?? request.socket.remoteAddress ?? 'unknown',
        abort.signal,
      );
      response.setHeader('X-Request-ID', result.requestId);
      return result;
    } finally {
      response.off('close', onClose);
    }
  }

  @Post('stream')
  async stream(
    @Body() body: unknown,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const abort = new AbortController();
    let closed = false;
    const onClose = () => {
      if (!response.writableEnded) {
        closed = true;
        abort.abort();
      }
    };
    response.once('close', onClose);
    const stream = this.llm.stream(
      body,
      request.ip ?? request.socket.remoteAddress ?? 'unknown',
      abort.signal,
    );
    response.status(200);
    response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    response.setHeader('Cache-Control', 'no-cache, no-transform');
    response.setHeader('Connection', 'keep-alive');
    response.setHeader('X-Accel-Buffering', 'no');
    response.setHeader('X-Request-ID', stream.requestId);
    response.flushHeaders();
    try {
      for await (const event of stream.events) {
        if (closed || abort.signal.aborted) break;
        await this.writeSse(
          response,
          stream.requestId,
          event.name,
          event.data,
          abort.signal,
        );
      }
    } catch (error) {
      if (!closed && !response.destroyed) {
        const message =
          error instanceof LlmProviderError
            ? error.message
            : 'Streaming request failed.';
        const category =
          error instanceof LlmProviderError ? error.category : 'provider_error';
        await this.writeSse(
          response,
          stream.requestId,
          'stream_error',
          { category, message },
          abort.signal,
        ).catch(() => undefined);
      }
    } finally {
      response.off('close', onClose);
      if (!response.destroyed && !response.writableEnded) response.end();
    }
  }

  private async writeSse(
    response: Response,
    requestId: string,
    event: string,
    data: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<void> {
    if (signal.aborted || response.destroyed) return;
    const frame = `id: ${requestId}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    if (response.write(frame)) return;
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        response.off('drain', onDrain);
        response.off('close', onClose);
        signal.removeEventListener('abort', onAbort);
      };
      const onDrain = () => {
        cleanup();
        resolve();
      };
      const onClose = () => {
        cleanup();
        reject(new Error('Client disconnected.'));
      };
      const onAbort = () => {
        cleanup();
        reject(new Error('Stream cancelled.'));
      };
      response.once('drain', onDrain);
      response.once('close', onClose);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }
}
