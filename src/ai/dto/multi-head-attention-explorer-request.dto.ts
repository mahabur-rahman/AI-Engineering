export class MultiHeadAttentionExplorerRequestDto {
  text?: string;
  dModel?: number;
  numHeads?: number;
  headDim?: number;
  inputVectors?: number[][];
  queryWeights?: number[][];
  keyWeights?: number[][];
  valueWeights?: number[][];
  outputWeights?: number[][];
  causalMask?: boolean;
  validTokens?: boolean[];
}
