import { Module } from '@nestjs/common';
import { AiService } from './ai.service';
import { AiController } from './ai.controller';
import { VectorModule } from '../vectors/vector.module';
import { RetrievalModule } from '../retrieval/retrieval.module';
import { Reranker } from './reranking/reranker.types';
import { LlmRerankerService } from './reranking/llm-reranker.service';
import { RagController } from './rag/rag.controller';
import { RagService } from './rag/rag.service';
import { MultiQueryService } from './rag/multi-query.service';
import { HyDEService } from './rag/hyde.service';
import { ParentContextService } from './rag/parent-context.service';
import { RetrievalOrchestrator } from './rag/retrieval-orchestrator';
import { TransformerExplorerService } from './transformer-explorer.service';
import { SelfAttentionExplorerService } from './self-attention-explorer.service';
import { MultiHeadAttentionExplorerService } from './multi-head-attention-explorer.service';
import { LlmGenerationExplorerService } from './llm-generation-explorer.service';
import { GroundingExplorerService } from './grounding-explorer.service';
import { Week4ExplorerService } from './week4-explorer.service';
import { PromptEngineeringModule } from './prompts/prompt-engineering.module';
import { LlmApiModule } from './llm-api/llm-api.module';
import { StructuredOutputModule } from './structured-output/structured-output.module';
import { ToolCallingModule } from './tool-calling/tool-calling.module';
import { DocumentParserService } from './rag/document-parser.service';
import { DocumentIngestionService } from './rag/document-ingestion.service';
import { QueryRewriteService } from './rag/query-rewrite.service';

@Module({
  imports: [
    VectorModule,
    RetrievalModule,
    PromptEngineeringModule,
    LlmApiModule,
    StructuredOutputModule,
    ToolCallingModule,
  ],
  providers: [
    AiService,
    RagService,
    MultiQueryService,
    HyDEService,
    ParentContextService,
    RetrievalOrchestrator,
    DocumentParserService,
    DocumentIngestionService,
    QueryRewriteService,
    TransformerExplorerService,
    SelfAttentionExplorerService,
    MultiHeadAttentionExplorerService,
    LlmGenerationExplorerService,
    GroundingExplorerService,
    Week4ExplorerService,
    { provide: Reranker, useClass: LlmRerankerService },
  ],
  controllers: [AiController, RagController],
  exports: [AiService],
})
export class AiModule {}
