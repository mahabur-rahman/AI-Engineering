export class SelfAttentionExplorerRequestDto {
  text?: string;
  embeddingDimension?: number;
  inputVectors?: number[][];
  queryWeights?: number[][];
  keyWeights?: number[][];
  valueWeights?: number[][];
  causalMask?: boolean;
}
