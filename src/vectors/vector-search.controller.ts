import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
} from '@nestjs/common';
import { z } from 'zod';
import { VectorDbService } from './vector-db.service';

const tenantSchema = z
  .object({ tenantId: z.string().trim().min(1).max(128) })
  .strict();

@Controller('vectors')
export class VectorSearchController {
  constructor(private readonly vectors: VectorDbService) {}

  @Get('indexes')
  async indexes() {
    return {
      strategy:
        'HNSW cosine for legacy fixed 768D vectors; exact search for versioned vectors',
      indexes: await this.vectors.getVectorIndexes(),
      note: 'HNSW is approximate; use EXPLAIN ANALYZE and a labeled recall set before claiming a speed or recall improvement.',
    };
  }

  @Delete('documents/:documentId')
  async deleteDocument(
    @Param('documentId') documentId: string,
    @Body() body: unknown,
  ) {
    const parsed = tenantSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException('tenantId is required.');
    }
    const deleted = await this.vectors.deleteDocument(
      documentId,
      parsed.data.tenantId,
    );
    return { documentId, deleted };
  }
}
