import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import { RagService } from './rag.service';
import type { AskRequest, AskResponse } from './rag.service';
import { DocumentIngestionService } from './document-ingestion.service';
import { VectorDbService } from '../../vectors/vector-db.service';

const tenantBody = z
  .object({ tenantId: z.string().trim().min(1).max(128) })
  .strict();

interface UploadedRagFile {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
  size: number;
}

@Controller()
export class RagController {
  constructor(
    private readonly ragService: RagService,
    private readonly ingestion: DocumentIngestionService,
    private readonly vectors: VectorDbService,
  ) {}

  @Post('ai/rag/documents')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    }),
  )
  async uploadDocument(
    @UploadedFile() file: UploadedRagFile,
    @Body() body: unknown,
  ) {
    const parsed = tenantBody.safeParse(body);
    if (!parsed.success || !file)
      throw new BadRequestException('A file and tenantId are required.');
    return this.ingestion.ingest(file, parsed.data.tenantId);
  }

  @Get('ai/rag/documents')
  async listDocuments(
    @Query('tenantId') tenantId: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const parsed = tenantBody.safeParse({ tenantId });
    if (!parsed.success) throw new BadRequestException('tenantId is required.');
    return this.vectors.listDocuments(
      parsed.data.tenantId,
      limit ? Number(limit) : 50,
      offset ? Number(offset) : 0,
    );
  }

  @Get('ai/rag/documents/:documentId')
  async getDocument(
    @Param('documentId') documentId: string,
    @Query('tenantId') tenantId: string,
  ) {
    const parsed = tenantBody.safeParse({ tenantId });
    if (!parsed.success) throw new BadRequestException('tenantId is required.');
    const document = await this.vectors.getDocument(
      documentId,
      parsed.data.tenantId,
    );
    if (!document) return { document: null, chunks: [] };
    const chunks = await this.vectors.listDocumentChunks(
      documentId,
      parsed.data.tenantId,
    );
    return { document, chunks };
  }

  @Delete('ai/rag/documents/:documentId')
  async deleteDocument(
    @Param('documentId') documentId: string,
    @Body() body: unknown,
  ) {
    const parsed = tenantBody.safeParse(body);
    if (!parsed.success) throw new BadRequestException('tenantId is required.');
    return {
      documentId,
      deleted: await this.vectors.deleteDocument(
        documentId,
        parsed.data.tenantId,
      ),
    };
  }

  @Post('ask')
  ask(@Body() request: AskRequest): Promise<AskResponse> {
    return this.ragService.ask(request);
  }
}
