import type {
  GroundingDocument,
  MockToolTopic,
} from '../grounding-explorer.service';
import type { GenerationStrategy } from '../llm-generation-explorer.service';

export class Week4ExplorerRequestDto {
  text?: string;
  embeddingDimension?: number;
  numHeads?: number;
  causalMask?: boolean;
  validTokens?: boolean[];
  generation?: {
    vocabulary?: string[];
    logits?: number[];
    stepLogits?: number[][];
    maxNewTokens?: number;
    strategy?: GenerationStrategy;
    temperature?: number;
    topK?: number;
    topP?: number;
    seed?: number;
    stopSequences?: string[][];
  };
  grounding?: {
    question?: string;
    documents?: GroundingDocument[];
    tenantId?: string;
    responseText?: string;
    toolTopic?: MockToolTopic;
  };
}
