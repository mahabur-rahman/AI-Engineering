import { KeywordRetrievalService } from './keyword-retrieval.service';

describe('KeywordRetrievalService metadata filters', () => {
  it('parameterizes metadata/date and tenant filters in the lexical query', async () => {
    const queryRaw = jest.fn().mockResolvedValue([]);
    const service = new KeywordRetrievalService();
    Object.assign(service, { prisma: { $queryRaw: queryRaw } });
    await service.search('refund', 'tenant-a', 5, 0, {
      documentType: 'pdf',
      source: 'policy.pdf',
      createdBefore: '2026-12-31T00:00:00.000Z',
    });
    const call = queryRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
    expect(call[0].join('')).toContain("d.metadata->>'documentType' =");
    expect(call[0].join('')).toContain('d.source =');
    expect(call[0].join('')).toContain('d."createdAt" <=');
    expect(call[0].join('')).toContain('c."tenantId" =');
    expect(call.slice(1)).toContain('tenant-a');
    expect(call.slice(1)).toContain('pdf');
  });
});
