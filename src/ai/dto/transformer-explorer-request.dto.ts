export class TransformerExplorerRequestDto {
  text?: string;
  embeddingDimension?: number;
  maxNewTokens?: number;
  feedForwardInput?: number[];
  feedForwardHiddenDimension?: number;
  layerNormalizationInput?: number[];
}
