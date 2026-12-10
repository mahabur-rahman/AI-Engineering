import { BadRequestException } from '@nestjs/common';
import { GroundingExplorerService } from './grounding-explorer.service';
import { HybridRetrievalService } from '../retrieval/hybrid-retrieval.service';

describe('GroundingExplorerService', () => {
  let hybrid: { search: jest.Mock };
  let service: GroundingExplorerService;

  beforeEach(() => {
    hybrid = { search: jest.fn().mockResolvedValue([]) };
    service = new GroundingExplorerService(
      hybrid as unknown as HybridRetrievalService,
    );
  });

  const docs = [
    {
      id: 'refund-1',
      title: 'Refund policy',
      content: 'Refund requests are reviewed within five business days.',
    },
    {
      id: 'parking-1',
      title: 'Parking policy',
      content: 'Employees register vehicles before using staff parking.',
    },
  ];

  it('ranks supplied context, formats sources, and distinguishes evidence from a draft answer', async () => {
    const result = await service.explore({
      question: 'How many business days to review refund requests?',
      documents: docs,
    });
    expect(result.retrieval.mode).toBe('provided-documents');
    expect(result.retrieval.sources.map((source) => source.id)).toEqual([
      'refund-1',
    ]);
    expect(result.retrieval.context).toContain('[Source 1]');
    expect(result.retrieval.evidenceIsSeparateFromAnswer).toBe(true);
    expect(result.comparison.withRetrievedContext.sourceIds).toEqual([
      'refund-1',
    ]);
  });

  it('reuses existing hybrid retrieval when a tenant is supplied', async () => {
    hybrid.search.mockResolvedValue([
      {
        chunkId: 'chunk-1',
        documentId: 'doc-1',
        tenantId: 'tenant-a',
        content: docs[0].content,
        fusedScore: 0.03,
      },
    ]);
    const result = await service.explore({
      question: 'refund review time?',
      tenantId: 'tenant-a',
    });
    expect(hybrid.search).toHaveBeenCalledWith(
      'refund review time?',
      'tenant-a',
      expect.objectContaining({ finalTopK: 5 }),
    );
    expect(result.retrieval.mode).toBe('hybrid-retrieval');
    expect(result.retrieval.sources[0].id).toBe('chunk-1');
  });

  it('flags unsupported claims and missing or invalid source references', () => {
    const supported = service.validateEvidence(
      'Refund requests are reviewed within five business days. [Source 1]',
      docs,
    );
    const unsupported = service.validateEvidence(
      'Refund requests get a 100 percent bonus tomorrow. [Source 9]',
      docs,
    );
    expect(supported.verdict).toBe('heuristically_supported');
    expect(supported.missingCitation).toBe(false);
    expect(unsupported.verdict).toBe('review_needed');
    expect(unsupported.invalidCitations).toEqual([9]);
    expect(unsupported.unsupportedClaims).toHaveLength(1);
    const missingCitation = service.validateEvidence(
      'Refund requests are reviewed within five business days.',
      [docs[0]],
    );
    expect(missingCitation.missingCitation).toBe(true);
    expect(missingCitation.verdict).toBe('review_needed');
  });

  it('shows no-context unsupported response as an educational hallucination example', async () => {
    const result = await service.explore({
      question: 'What refund timeframe?',
    });
    expect(result.comparison.withoutContext.validation.verdict).toBe(
      'no_evidence',
    );
    expect(
      result.comparison.withoutContext.validation.unsupportedClaims.length,
    ).toBeGreaterThan(0);
    expect(
      result.hallucinationExamples.conflictingContext.evidence,
    ).toHaveLength(2);
  });

  it('runs only an allowlisted local mock tool and validates its result', async () => {
    const result = await service.explore({
      question: 'When is refund reviewed?',
      toolTopic: 'refund',
    });
    expect(result.toolResult).toMatchObject({
      toolName: 'lookupPolicy',
      acceptedTopic: 'refund',
      trusted: true,
    });
    expect(result.comparison.withToolInformation?.toolContext).toContain(
      'five business days',
    );
    expect(
      result.comparison.withToolInformation?.arbitraryExecutionAllowed,
    ).toBe(false);
    expect(result.comparison.withToolInformation?.validation?.verdict).toBe(
      'heuristically_supported',
    );
  });

  it('rejects invalid question, documents, tenant, and tool input', async () => {
    await expect(service.explore({ question: ' ' })).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      service.explore({
        question: 'help',
        documents: [{ id: '', title: '', content: 'x' }],
      }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.explore({ question: 'help', tenantId: ' ' }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.explore({ question: 'help', toolTopic: 'exec' as never }),
    ).rejects.toThrow(BadRequestException);
  });
});
