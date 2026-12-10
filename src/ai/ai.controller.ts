import { Body, Controller, Post, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { AiService } from './ai.service';
import { GenerateRequestDto } from './dto/generate-request.dto';
import { TransformerExplorerRequestDto } from './dto/transformer-explorer-request.dto';
import { TransformerExplorerService } from './transformer-explorer.service';
import { SelfAttentionExplorerRequestDto } from './dto/self-attention-explorer-request.dto';
import { SelfAttentionExplorerService } from './self-attention-explorer.service';
import { MultiHeadAttentionExplorerRequestDto } from './dto/multi-head-attention-explorer-request.dto';
import { MultiHeadAttentionExplorerService } from './multi-head-attention-explorer.service';
import { LlmGenerationExplorerRequestDto } from './dto/llm-generation-explorer-request.dto';
import { LlmGenerationExplorerService } from './llm-generation-explorer.service';
import { GroundingExplorerRequestDto } from './dto/grounding-explorer-request.dto';
import { GroundingExplorerService } from './grounding-explorer.service';
import { Week4ExplorerRequestDto } from './dto/week4-explorer-request.dto';
import { Week4ExplorerService } from './week4-explorer.service';
import type {
  ClassificationExample,
  InvoiceData,
} from './prompts/prompt.types';
import type { z } from 'zod';
import type {
  FraudAssessmentSchema,
  InvoiceExtractionSchema,
} from './structured-output';

@Controller('ai')
export class AiController {
  constructor(
    private readonly aiService: AiService,
    private readonly transformerExplorer: TransformerExplorerService,
    private readonly selfAttentionExplorer: SelfAttentionExplorerService,
    private readonly multiHeadAttentionExplorer: MultiHeadAttentionExplorerService,
    private readonly generationExplorer: LlmGenerationExplorerService,
    private readonly groundingExplorer: GroundingExplorerService,
    private readonly week4Explorer: Week4ExplorerService,
  ) {}

  @Post('transformer/explorer')
  exploreTransformer(@Body() body: TransformerExplorerRequestDto = {}) {
    return this.transformerExplorer.explore(body);
  }

  @Post('transformer/self-attention')
  exploreSelfAttention(@Body() body: SelfAttentionExplorerRequestDto = {}) {
    return this.selfAttentionExplorer.explore(body);
  }

  @Post('transformer/multi-head-attention')
  exploreMultiHeadAttention(
    @Body() body: MultiHeadAttentionExplorerRequestDto = {},
  ) {
    return this.multiHeadAttentionExplorer.explore(body);
  }

  @Post('transformer/generation-explorer')
  exploreGeneration(@Body() body: LlmGenerationExplorerRequestDto = {}) {
    return this.generationExplorer.explore(body);
  }

  @Post('grounding/explorer')
  exploreGrounding(@Body() body: GroundingExplorerRequestDto) {
    return this.groundingExplorer.explore(body);
  }

  @Post('week4/explorer')
  exploreWeek4(@Body() body: Week4ExplorerRequestDto = {}) {
    return this.week4Explorer.explore(body);
  }

  @Post('generate')
  async generate(
    @Body() body: GenerateRequestDto,
  ): Promise<{ answer: string }> {
    const answer = await this.aiService.generate(body.prompt, {
      temperature: body.temperature,
      topP: body.topP,
      topK: body.topK,
      numPredict: body.numPredict,
      stream: body.stream,
    });
    return { answer };
  }

  @Post('classify/zero-shot')
  async classifyZeroShot(
    @Body('message') message: string,
  ): Promise<{ answer: string }> {
    return { answer: await this.aiService.classifyZeroShot(message) };
  }

  @Post('classify/one-shot')
  async classifyOneShot(
    @Body() body: { message: string; example: ClassificationExample },
  ): Promise<{ answer: string }> {
    return {
      answer: await this.aiService.classifyOneShot(body.message, body.example),
    };
  }

  @Post('classify/few-shot')
  async classifyFewShot(
    @Body() body: { message: string; examples: ClassificationExample[] },
  ): Promise<{ answer: string }> {
    return {
      answer: await this.aiService.classifyFewShot(body.message, body.examples),
    };
  }

  @Post('support/reply')
  async supportReply(
    @Body('customerMessage') customerMessage: string,
  ): Promise<{ answer: string }> {
    return { answer: await this.aiService.createSupportReply(customerMessage) };
  }

  @Post('invoice/summary')
  async invoiceSummary(
    @Body() invoice: InvoiceData,
  ): Promise<{ answer: string }> {
    return { answer: await this.aiService.summarizeInvoice(invoice) };
  }

  @Post('structured/invoice')
  async structuredInvoice(
    @Body('text') text: string,
  ): Promise<z.infer<typeof InvoiceExtractionSchema>> {
    return this.aiService.extractInvoiceFromText(text);
  }

  @Post('structured/fraud')
  async structuredFraud(
    @Body('invoiceText') invoiceText: string,
  ): Promise<z.infer<typeof FraudAssessmentSchema>> {
    return this.aiService.assessFraud(invoiceText);
  }

  @Post('stream')
  async stream(
    @Body('prompt') prompt: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const text = await this.aiService.streamPrompt(prompt);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return new StreamableFile(Buffer.from(text));
  }
}
