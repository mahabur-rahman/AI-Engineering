import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { Response } from 'express';
import { LlmApiAuthGuard } from '../llm-api/llm-api-auth.guard';
import { LlmApiService } from '../llm-api/llm-api.service';
import { StructuredOutputService } from './structured-output.service';

@Controller('ai/llm/structured')
@UseGuards(LlmApiAuthGuard)
export class StructuredOutputController {
  constructor(
    private readonly structured: StructuredOutputService,
    private readonly llm: LlmApiService,
  ) {}

  @Get('schemas')
  listSchemas() {
    return this.structured.listSchemas();
  }

  @Get('schemas/:schemaId')
  getSchema(@Param('schemaId') schemaId: string) {
    return this.structured.getSchema(schemaId);
  }

  @Get('capabilities')
  capabilities() {
    return this.llm.capabilities();
  }

  @Post('validate')
  validate(@Body() body: unknown) {
    return this.structured.validate(body);
  }

  @Post('generate')
  generate(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const abort = new AbortController();
    const onClose = () => {
      if (!response.writableEnded) abort.abort();
    };
    response.once('close', onClose);
    return this.structured
      .generate(
        body,
        request.ip ?? request.socket.remoteAddress ?? 'unknown',
        abort.signal,
      )
      .finally(() => response.off('close', onClose));
  }
}
