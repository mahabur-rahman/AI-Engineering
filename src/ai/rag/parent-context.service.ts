import { Injectable, Logger } from '@nestjs/common';
import { VectorDbService } from '../../vectors/vector-db.service';
import type { ParentContextRecord } from '../../vectors/vector-db.service';
import type { HybridResult } from '../../retrieval/retrieval.types';

export type RankedChild = HybridResult & {
  rerankerScore: number | null;
  rerankerRank: number;
};

export type ParentExpandedContext = RankedChild & {
  content: string;
  parentExpanded: boolean;
  parentTitle?: string;
  parentSource?: string;
  childChunkIds: string[];
};

export interface ParentExpansionResult {
  results: Array<RankedChild | ParentExpandedContext>;
  expandedParentCount: number;
  fallbackParentCount: number;
  fallbackReason?: 'lookup_failure';
}

@Injectable()
export class ParentContextService {
  private readonly logger = new Logger(ParentContextService.name);

  constructor(private readonly vectorDb: VectorDbService) {}

  async expand(
    rankedChildren: RankedChild[],
    tenantId: string,
    maxParents: number,
    maxContextChars: number,
  ): Promise<ParentExpansionResult> {
    if (rankedChildren.length === 0) {
      return {
        results: [],
        expandedParentCount: 0,
        fallbackParentCount: 0,
      };
    }

    const groups = groupByDocument(
      rankedChildren.filter((child) => child.tenantId === tenantId),
    );
    const eligibleGroups = groups.slice(0, maxParents);
    const documentIds = eligibleGroups.map(([documentId]) => documentId);
    const childIds = eligibleGroups.flatMap(([, children]) =>
      children.map((child) => child.chunkId),
    );

    let parentRows: ParentContextRecord[];
    try {
      parentRows = await this.vectorDb.getParentContexts(
        documentIds,
        childIds,
        tenantId,
      );
    } catch (error) {
      this.logger.warn(
        `parent context lookup failed; keeping retrieved child chunks tenantId=${tenantId} errorType=${errorType(error)}`,
      );
      return {
        results: rankedChildren,
        expandedParentCount: 0,
        fallbackParentCount: eligibleGroups.length,
        fallbackReason: 'lookup_failure',
      };
    }

    const rowByChunkId = new Map<string, ParentContextRecord>(
      parentRows.map((row) => [row.childChunkId, row]),
    );
    const perParentBudget = Math.max(
      1,
      Math.floor(maxContextChars / Math.max(eligibleGroups.length, 1)) - 24,
    );
    const expandedByDocument = new Map<string, ParentExpandedContext>();
    const fallbackDocumentIds = new Set<string>();

    for (const [documentId, children] of eligibleGroups) {
      const parent = children
        .map((child) => rowByChunkId.get(child.chunkId))
        .find((row) => row?.parentContent?.trim());

      // Legacy parent rows have NULL content; keep their real retrieved child text.
      if (!parent || parent.tenantId !== tenantId) {
        fallbackDocumentIds.add(documentId);
        continue;
      }

      const content = buildParentWindow(
        parent.parentContent!,
        children,
        rowByChunkId,
        perParentBudget,
      );
      if (!content) {
        fallbackDocumentIds.add(documentId);
        continue;
      }

      const primary = children[0];
      if (!primary) continue;
      const usedChildren = children.filter((child) =>
        rowByChunkId.has(child.chunkId),
      );
      expandedByDocument.set(documentId, {
        ...primary,
        content,
        parentExpanded: true,
        parentTitle: parent.title,
        parentSource: parent.source,
        childChunkIds: usedChildren.map((child) => child.chunkId),
      });
    }

    const results: Array<RankedChild | ParentExpandedContext> = [];
    const emittedDocuments = new Set<string>();
    for (const child of rankedChildren) {
      if (child.tenantId !== tenantId) continue;
      const expanded = expandedByDocument.get(child.documentId);
      if (expanded) {
        if (!emittedDocuments.has(child.documentId)) {
          results.push(expanded);
          emittedDocuments.add(child.documentId);
        }
      } else {
        results.push(child);
      }
    }

    return {
      results,
      expandedParentCount: expandedByDocument.size,
      fallbackParentCount: new Set([
        ...fallbackDocumentIds,
        ...groups.slice(maxParents).map(([documentId]) => documentId),
      ]).size,
    };
  }
}

function groupByDocument(children: RankedChild[]) {
  const groups = new Map<string, RankedChild[]>();
  for (const child of children) {
    const group = groups.get(child.documentId) ?? [];
    group.push(child);
    groups.set(child.documentId, group);
  }
  return [...groups.entries()];
}

function buildParentWindow(
  parentContent: string,
  children: RankedChild[],
  rowByChunkId: Map<string, ParentContextRecord>,
  maxChars: number,
): string {
  const parent = parentContent.trim();
  if (!parent) return '';
  if (parent.length <= maxChars) return parent;

  const pieces: string[] = [];
  const seen = new Set<string>();
  let remaining = maxChars;
  for (let index = 0; index < children.length; index++) {
    const child = children[index];
    if (!child) continue;
    const row = rowByChunkId.get(child.chunkId);
    const offsets = readOffsets(row?.metadata);
    const remainingChildren = children.length - index;
    const separator = pieces.length ? 2 : 0;
    const budget = Math.max(
      1,
      Math.floor((remaining - separator) / remainingChildren),
    );
    // If the parent is too large and offsets are missing, do not label a child
    // excerpt as parent expansion. Keep the caller's original child result.
    if (!offsets) continue;
    const piece = extractWindow(
      parent,
      offsets.startChar,
      offsets.endChar,
      budget,
    );
    const normalized = piece.trim().replace(/\s+/g, ' ');
    if (!normalized || seen.has(normalized)) continue;
    if (separator + piece.length > remaining) continue;
    pieces.push(piece);
    seen.add(normalized);
    remaining -= separator + piece.length;
    if (remaining <= 0) break;
  }
  return pieces.join('\n\n');
}

function extractWindow(
  parent: string,
  startChar: number,
  endChar: number,
  maxChars: number,
): string {
  const budget = Math.max(1, Math.min(maxChars, parent.length));
  const start = Math.max(0, Math.min(startChar, parent.length - 1));
  const end = Math.max(start + 1, Math.min(endChar, parent.length));
  const childLength = end - start;
  let windowStart =
    childLength >= budget
      ? start + Math.floor((childLength - budget) / 2)
      : Math.max(0, start - Math.floor((budget - childLength) / 2));
  let windowEnd = Math.min(parent.length, windowStart + budget);
  if (windowEnd < end) {
    windowStart = Math.max(0, end - budget);
    windowEnd = Math.min(parent.length, windowStart + budget);
  }
  return parent.slice(windowStart, windowEnd);
}

function readOffsets(
  metadata: unknown,
): { startChar: number; endChar: number } | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined;
  const value = metadata as Record<string, unknown>;
  const { startChar, endChar } = value;
  if (
    typeof startChar !== 'number' ||
    typeof endChar !== 'number' ||
    !Number.isInteger(startChar) ||
    !Number.isInteger(endChar) ||
    startChar < 0 ||
    endChar <= startChar
  ) {
    return undefined;
  }
  return { startChar, endChar };
}

function errorType(error: unknown): string {
  return error instanceof Error ? error.name : 'UnknownError';
}
