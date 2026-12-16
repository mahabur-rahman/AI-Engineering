// Week 3 Day 2 - shared retrieval types.

import { BadRequestException } from '@nestjs/common';

export interface RetrievalFilters {
  sourceDocumentId?: string;
  documentType?: 'txt' | 'markdown' | 'html' | 'pdf' | 'docx';
  source?: string;
  createdAfter?: string;
  createdBefore?: string;
}

export function validateRetrievalFilters(
  filters: RetrievalFilters | undefined,
): RetrievalFilters | undefined {
  if (filters === undefined) return undefined;
  if (!filters || typeof filters !== 'object' || Array.isArray(filters)) {
    throw new BadRequestException('filters must be an object.');
  }
  const allowedKeys = new Set([
    'sourceDocumentId',
    'documentType',
    'source',
    'createdAfter',
    'createdBefore',
  ]);
  if (Object.keys(filters).some((key) => !allowedKeys.has(key))) {
    throw new BadRequestException('filters contains unsupported fields.');
  }
  if (Object.keys(filters).length === 0) return undefined;
  const result: RetrievalFilters = {};
  if (filters.sourceDocumentId !== undefined) {
    result.sourceDocumentId = boundedString(
      filters.sourceDocumentId,
      'sourceDocumentId',
      128,
    );
  }
  if (filters.source !== undefined) {
    result.source = boundedString(filters.source, 'source', 255);
  }
  if (filters.documentType !== undefined) {
    if (
      !['txt', 'markdown', 'html', 'pdf', 'docx'].includes(filters.documentType)
    ) {
      throw new BadRequestException('documentType is not supported.');
    }
    result.documentType = filters.documentType;
  }
  for (const key of ['createdAfter', 'createdBefore'] as const) {
    const value = filters[key];
    if (value === undefined) continue;
    if (
      typeof value !== 'string' ||
      value.length > 40 ||
      !Number.isFinite(Date.parse(value))
    ) {
      throw new BadRequestException(`${key} must be a valid date string.`);
    }
    result[key] = new Date(value).toISOString();
  }
  if (
    result.createdAfter &&
    result.createdBefore &&
    Date.parse(result.createdAfter) > Date.parse(result.createdBefore)
  ) {
    throw new BadRequestException('createdAfter must be before createdBefore.');
  }
  return result;
}

function boundedString(value: unknown, name: string, maxLength: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength) {
    throw new BadRequestException(
      `${name} must be a string of 1-${maxLength} characters.`,
    );
  }
  return value.trim();
}

export interface KeywordResult {
  id: string;
  content: string;
  /** ts_rank_cd score (higher = better). Not comparable to vector scores. */
  keywordScore: number;
  sourceDocumentId: string;
  tenantId: string;
  source?: string;
  pageNumber?: number;
  chunkIndex?: number;
}

export interface HybridOptions {
  vectorTopK: number;
  keywordTopK: number;
  finalTopK: number;
  /** Applied to the vector side only (cosine score = 1 - distance). */
  similarityThreshold: number;
  /** Drops keyword hits whose ts_rank_cd is below this value. */
  keywordMinScore: number;
  /** RRF constant k in 1 / (k + rank). */
  rrfK: number;
  filters?: RetrievalFilters;
}

export const DEFAULT_HYBRID_OPTIONS: HybridOptions = {
  vectorTopK: 10,
  keywordTopK: 10,
  finalTopK: 5,
  similarityThreshold: 0.5,
  keywordMinScore: 0,
  rrfK: 60,
};

export interface HybridResult {
  chunkId: string;
  documentId: string;
  tenantId: string;
  source?: string;
  content: string;
  pageNumber?: number;
  chunkIndex?: number;
  vectorScore?: number;
  keywordScore?: number;
  vectorRank?: number;
  keywordRank?: number;
  fusedScore: number;
  /** One-based rank for this chunk in each query result set. */
  queryRanks?: number[];
  /** Original hybrid scores from each query before cross-query fusion. */
  queryScores?: number[];
  /** Number of distinct queries whose result set contained this chunk. */
  matchedQueryCount?: number;
}
