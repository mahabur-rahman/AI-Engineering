import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { LlmApiAuthGuard } from './llm-api-auth.guard';
import { LlmApiController } from './llm-api.controller';
import { LlmApiService } from './llm-api.service';
import { OllamaAdapter } from './ollama.adapter';
import { LLM_PROVIDER_ADAPTER } from './llm-provider.adapter';

@Module({
  imports: [ConfigModule],
  controllers: [LlmApiController],
  providers: [
    LlmApiService,
    OllamaAdapter,
    { provide: LLM_PROVIDER_ADAPTER, useExisting: OllamaAdapter },
    LlmApiAuthGuard,
  ],
  exports: [LlmApiService],
})
export class LlmApiModule {}
