import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { PromptEngineeringService } from './prompt-engineering.service';
import { PromptSecurityService } from './prompt-security.service';
import { PromptTemplateService } from './prompt-template.service';

@Controller('ai/prompts')
export class PromptEngineeringController {
  constructor(
    private readonly prompts: PromptEngineeringService,
    private readonly security: PromptSecurityService,
    private readonly templates: PromptTemplateService,
  ) {}

  @Get('examples')
  examples() {
    return this.prompts.getExamples();
  }

  @Post('structure')
  assemble(
    @Body() body: Parameters<PromptEngineeringService['assembleStructure']>[0],
  ) {
    return this.prompts.assembleStructure(body);
  }

  @Post('structure/conflict-demo')
  conflictDemo(@Body() body: { scenarioId: string }) {
    return this.prompts.demonstrateConflict(body?.scenarioId);
  }

  @Post('techniques')
  techniques(
    @Body() body: Parameters<PromptEngineeringService['buildTechnique']>[0],
  ) {
    return this.prompts.buildTechnique(body);
  }

  @Post('structured')
  structured(
    @Body()
    body: Parameters<PromptEngineeringService['buildStructuredPrompt']>[0],
  ) {
    return this.prompts.buildStructuredPrompt(body);
  }

  @Post('structured/validate')
  validateStructured(
    @Body()
    body: Parameters<PromptEngineeringService['validateStructuredOutput']>[0],
  ) {
    return this.prompts.validateStructuredOutput(body);
  }

  @Get('security/scenarios')
  securityScenarios() {
    return this.security.listScenarios();
  }

  @Post('security/inspect')
  inspect(@Body() body: Parameters<PromptSecurityService['inspect']>[0]) {
    return this.security.inspect(body);
  }

  @Post('security/validate-output')
  validateOutput(
    @Body() body: Parameters<PromptSecurityService['validateOutput']>[0],
  ) {
    return this.security.validateOutput(body);
  }

  @Get('templates')
  listTemplates() {
    return this.templates.list();
  }

  @Get('templates/examples')
  templateExamples() {
    return this.templates.listExamples();
  }

  @Post('templates/examples/:exampleId/load')
  loadTemplateExample(@Param('exampleId') exampleId: string) {
    return this.templates.loadExample(exampleId);
  }

  @Post('templates')
  createTemplate(@Body() body: Parameters<PromptTemplateService['create']>[0]) {
    return this.templates.create(body);
  }

  @Get('templates/:id')
  getTemplate(@Param('id') id: string) {
    return this.templates.get(id);
  }

  @Patch('templates/:id')
  updateTemplate(
    @Param('id') id: string,
    @Body() body: Parameters<PromptTemplateService['update']>[1],
  ) {
    return this.templates.update(id, body);
  }

  @Delete('templates/:id')
  deleteTemplate(@Param('id') id: string) {
    return this.templates.delete(id);
  }

  @Post('templates/:id/reset')
  resetTemplate(@Param('id') id: string) {
    return this.templates.resetExample(id);
  }

  @Post('templates/:id/duplicate')
  duplicateTemplate(@Param('id') id: string, @Body() body: { name?: string }) {
    return this.templates.duplicate(id, body?.name);
  }

  @Post('templates/:id/render')
  renderTemplate(
    @Param('id') id: string,
    @Body() body: Parameters<PromptTemplateService['render']>[1],
  ) {
    return this.templates.render(id, body);
  }

  @Get('templates/:id/versions')
  versions(@Param('id') id: string) {
    return this.templates.versions(id);
  }

  @Post('templates/:id/versions/compare')
  compareVersions(
    @Param('id') id: string,
    @Body() body: { fromVersionId: string; toVersionId: string },
  ) {
    return this.templates.compareVersions(
      id,
      body?.fromVersionId,
      body?.toVersionId,
    );
  }

  @Post('templates/:id/versions/:versionId/restore')
  restoreVersion(
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @Body() body: { changeNote?: string },
  ) {
    return this.templates.restoreVersion(id, versionId, body?.changeNote);
  }

  @Get('templates/:id/tests')
  listTests(@Param('id') id: string) {
    return this.templates.listTestCases(id);
  }

  @Post('templates/:id/tests')
  addTest(
    @Param('id') id: string,
    @Body() body: Parameters<PromptTemplateService['addTestCase']>[1],
  ) {
    return this.templates.addTestCase(id, body);
  }

  @Post('templates/:id/tests/run')
  runTests(
    @Param('id') id: string,
    @Body() body: Parameters<PromptTemplateService['runRegression']>[1],
  ) {
    return this.templates.runRegression(id, body);
  }
}
