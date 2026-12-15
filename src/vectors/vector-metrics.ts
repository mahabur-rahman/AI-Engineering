import { BadRequestException } from '@nestjs/common';

export const MAX_VECTOR_DIMENSIONS = 16_000;

export function validateVector(
  value: unknown,
  label = 'vector',
  expectedDimensions?: number,
): number[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new BadRequestException(
      `${label} must be a non-empty numeric vector.`,
    );
  }
  if (value.length > MAX_VECTOR_DIMENSIONS) {
    throw new BadRequestException(
      `${label} exceeds the ${MAX_VECTOR_DIMENSIONS}-dimension limit.`,
    );
  }
  if (
    !value.every((entry) => typeof entry === 'number' && Number.isFinite(entry))
  ) {
    throw new BadRequestException(`${label} must contain only finite numbers.`);
  }
  if (expectedDimensions !== undefined && value.length !== expectedDimensions) {
    throw new BadRequestException(
      `${label} dimension mismatch: got ${value.length}, expected ${expectedDimensions}.`,
    );
  }
  return value as number[];
}

function validatePair(
  leftValue: unknown,
  rightValue: unknown,
): [number[], number[]] {
  const left = validateVector(leftValue, 'vectorA');
  const right = validateVector(rightValue, 'vectorB', left.length);
  return [left, right];
}

export function dotProduct(leftValue: unknown, rightValue: unknown): number {
  const [left, right] = validatePair(leftValue, rightValue);
  return left.reduce(
    (sum, value, index) => sum + value * (right[index] ?? 0),
    0,
  );
}

/** Returns null because cosine is mathematically undefined if either magnitude is zero. */
export function cosineSimilarity(
  leftValue: unknown,
  rightValue: unknown,
): number | null {
  const [left, right] = validatePair(leftValue, rightValue);
  let product = 0;
  let leftSquared = 0;
  let rightSquared = 0;
  for (let index = 0; index < left.length; index++) {
    const a = left[index] ?? 0;
    const b = right[index] ?? 0;
    product += a * b;
    leftSquared += a * a;
    rightSquared += b * b;
  }
  const denominator = Math.sqrt(leftSquared) * Math.sqrt(rightSquared);
  if (denominator === 0) return null;
  return product / denominator;
}

export function euclideanDistance(
  leftValue: unknown,
  rightValue: unknown,
): number {
  const [left, right] = validatePair(leftValue, rightValue);
  let squaredDistance = 0;
  for (let index = 0; index < left.length; index++) {
    const delta = (left[index] ?? 0) - (right[index] ?? 0);
    squaredDistance += delta * delta;
  }
  return Math.sqrt(squaredDistance);
}
