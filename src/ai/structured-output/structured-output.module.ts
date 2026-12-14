import { Module } from '@nestjs/common';
import { LlmApiModule } from '../llm-api/llm-api.module';
import { StructuredOutputController } from './structured-output.controller';
import { StructuredSchemaRegistryService } from './structured-schema-registry.service';
import { StructuredOutputService } from './structured-output.service';
import { StructuredOutputValidationService } from './structured-output-validation.service';

@Module({
  imports: [LlmApiModule],
  controllers: [StructuredOutputController],
  providers: [
    StructuredSchemaRegistryService,
    StructuredOutputValidationService,
    StructuredOutputService,
  ],
  exports: [
    StructuredOutputService,
    StructuredOutputValidationService,
    StructuredSchemaRegistryService,
  ],
})
export class StructuredOutputModule {}
