import { ParentContextService } from './parent-context.service';
import type { RankedChild } from './parent-context.service';
import type { VectorDbService } from '../../vectors/vector-db.service';

const child = (overrides: Partial<RankedChild> = {}) => ({
  chunkId: 'child-1',
  documentId: 'document-1',
  tenantId: 'tenant-a',
  content: 'Matching child content.',
  fusedScore: 0.03,
  rerankerScore: 9,
  rerankerRank: 1,
  ...overrides,
});

const row = (overrides: Record<string, unknown> = {}) => ({
  documentId: 'document-1',
  title: 'Refund policy',
  source: 'policy.txt',
  tenantId: 'tenant-a',
  parentContent:
    'Opening policy context. Matching child content. Closing detail.',
  childChunkId: 'child-1',
  childContent: 'Matching child content.',
  chunkIndex: 0,
  metadata: { startChar: 24, endChar: 48 },
  ...overrides,
});

function build(getParentContexts = jest.fn()) {
  const vectorDb = { getParentContexts };
  return {
    service: new ParentContextService(vectorDb as unknown as VectorDbService),
    vectorDb,
  };
}

describe('ParentContextService', () => {
  it('expands child hits to parent text and deduplicates same-parent children', async () => {
    const childOne = child();
    const childTwo = child({
      chunkId: 'child-2',
      content: 'Second matching child.',
      rerankerScore: 8,
      rerankerRank: 2,
    });
    const { service, vectorDb } = build(
      jest.fn().mockResolvedValue([
        row(),
        row({
          childChunkId: 'child-2',
          childContent: 'Second matching child.',
          chunkIndex: 1,
        }),
      ]),
    );

    const result = await service.expand(
      [childOne, childTwo],
      'tenant-a',
      3,
      6000,
    );

    expect(vectorDb.getParentContexts).toHaveBeenCalledWith(
      ['document-1'],
      ['child-1', 'child-2'],
      'tenant-a',
    );
    expect(result.results).toHaveLength(1);
    expect(result.results[0]).toMatchObject({
      content:
        'Opening policy context. Matching child content. Closing detail.',
      parentExpanded: true,
      parentTitle: 'Refund policy',
      parentSource: 'policy.txt',
      childChunkIds: ['child-1', 'child-2'],
    });
    expect(result.expandedParentCount).toBe(1);
    expect(result.fallbackParentCount).toBe(0);
  });

  it('uses the child offset to take a bounded window from a large parent', async () => {
    const parentContent = `${'A'.repeat(500)}IMPORTANT POLICY DETAIL${'B'.repeat(1000)}`;
    const startChar = 500;
    const endChar = startChar + 'IMPORTANT POLICY DETAIL'.length;
    const { service } = build(
      jest.fn().mockResolvedValue([
        row({
          parentContent,
          childContent: 'IMPORTANT POLICY DETAIL',
          metadata: { startChar, endChar },
        }),
      ]),
    );

    const result = await service.expand(
      [child({ content: 'IMPORTANT POLICY DETAIL' })],
      'tenant-a',
      1,
      600,
    );

    expect(result.results[0]?.content).toContain('IMPORTANT POLICY DETAIL');
    expect(result.results[0]?.content.length).toBeLessThanOrEqual(576);
  });

  it('keeps the child when a large parent has no usable offsets', async () => {
    const original = child();
    const { service } = build(
      jest.fn().mockResolvedValue([
        row({
          parentContent: 'A'.repeat(2000),
          metadata: {},
        }),
      ]),
    );

    const result = await service.expand([original], 'tenant-a', 1, 600);

    expect(result.results).toEqual([original]);
    expect(result.expandedParentCount).toBe(0);
    expect(result.fallbackParentCount).toBe(1);
  });

  it('falls back to retrieved children when parent is missing or legacy content is null', async () => {
    const original = child();
    const { service } = build(
      jest
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([row({ parentContent: null })]),
    );

    const missing = await service.expand([original], 'tenant-a', 2, 6000);
    expect(missing.results).toEqual([original]);
    expect(missing.fallbackParentCount).toBe(1);

    const legacy = await service.expand([original], 'tenant-a', 2, 6000);
    expect(legacy.results).toEqual([original]);
    expect(legacy.expandedParentCount).toBe(0);
    expect(legacy.fallbackParentCount).toBe(1);
  });

  it('keeps child retrieval when the parent database lookup fails', async () => {
    const original = child();
    const { service } = build(
      jest.fn().mockRejectedValue(new Error('DB down')),
    );
    const result = await service.expand([original], 'tenant-a', 2, 6000);
    expect(result.results).toEqual([original]);
    expect(result.fallbackReason).toBe('lookup_failure');
    expect(result.fallbackParentCount).toBe(1);
  });

  it('never asks parent storage for another tenant child', async () => {
    const local = child();
    const foreign = child({
      chunkId: 'foreign-child',
      documentId: 'foreign-document',
      tenantId: 'tenant-b',
    });
    const { service, vectorDb } = build(jest.fn().mockResolvedValue([row()]));
    const result = await service.expand([local, foreign], 'tenant-a', 2, 6000);
    expect(vectorDb.getParentContexts).toHaveBeenCalledWith(
      ['document-1'],
      ['child-1'],
      'tenant-a',
    );
    expect(result.results.map((item) => item.tenantId)).toEqual(['tenant-a']);
  });

  it('returns no context for empty child retrieval without a database call', async () => {
    const { service, vectorDb } = build(jest.fn());
    await expect(service.expand([], 'tenant-a', 3, 6000)).resolves.toEqual({
      results: [],
      expandedParentCount: 0,
      fallbackParentCount: 0,
    });
    expect(vectorDb.getParentContexts).not.toHaveBeenCalled();
  });
});
