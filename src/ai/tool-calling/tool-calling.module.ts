import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import { LlmApiModule } from '../llm-api/llm-api.module';
import { StructuredOutputModule } from '../structured-output/structured-output.module';
import { AI_TOOL_PRISMA, AiToolDataService } from './ai-tool-data.service';
import { ToolClientAuthGuard } from './tool-client-auth.guard';
import { ToolCallingController } from './tool-calling.controller';
import { ToolCallingService } from './tool-calling.service';
import { ToolExecutionService } from './tool-execution.service';
import { ToolRegistryService } from './tool-registry.service';

@Module({
  imports: [ConfigModule, LlmApiModule, StructuredOutputModule],
  controllers: [ToolCallingController],
  providers: [
    AiToolDataService,
    { provide: AI_TOOL_PRISMA, useFactory: () => new PrismaClient() },
    ToolClientAuthGuard,
    ToolRegistryService,
    ToolExecutionService,
    ToolCallingService,
  ],
  exports: [ToolRegistryService, ToolExecutionService, ToolCallingService],
})
export class ToolCallingModule {}
