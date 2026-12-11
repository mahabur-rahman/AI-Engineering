import { Module } from '@nestjs/common';
import { PromptEngineeringController } from './prompt-engineering.controller';
import { PromptEngineeringService } from './prompt-engineering.service';
import { PromptSecurityService } from './prompt-security.service';
import { PromptTemplateService } from './prompt-template.service';

@Module({
  controllers: [PromptEngineeringController],
  providers: [
    PromptEngineeringService,
    PromptSecurityService,
    PromptTemplateService,
  ],
  exports: [
    PromptEngineeringService,
    PromptSecurityService,
    PromptTemplateService,
  ],
})
export class PromptEngineeringModule {}
