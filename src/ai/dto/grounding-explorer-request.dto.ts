import type {
  GroundingDocument,
  MockToolTopic,
} from '../grounding-explorer.service';

export class GroundingExplorerRequestDto {
  question!: string;
  documents?: GroundingDocument[];
  tenantId?: string;
  responseText?: string;
  toolTopic?: MockToolTopic;
}
