import { BadRequestException } from '@nestjs/common';
import { validateRetrievalFilters } from './retrieval.types';

describe('validateRetrievalFilters', () => {
  it('trims bounded metadata values and normalizes date filters', () => {
    expect(
      validateRetrievalFilters({
        sourceDocumentId: ' doc-1 ',
        documentType: 'pdf',
        source: ' policy.pdf ',
        createdAfter: '2026-01-01',
        createdBefore: '2026-12-31',
      }),
    ).toEqual({
      sourceDocumentId: 'doc-1',
      documentType: 'pdf',
      source: 'policy.pdf',
      createdAfter: '2026-01-01T00:00:00.000Z',
      createdBefore: '2026-12-31T00:00:00.000Z',
    });
  });

  it('rejects unknown fields, unsafe values, and invalid date ranges', () => {
    expect(() =>
      validateRetrievalFilters({ tenantId: 'other-tenant' } as never),
    ).toThrow(BadRequestException);
    expect(() => validateRetrievalFilters({ source: 'x'.repeat(256) })).toThrow(
      BadRequestException,
    );
    expect(() =>
      validateRetrievalFilters({ createdAfter: 'not-a-date' }),
    ).toThrow(BadRequestException);
    expect(() =>
      validateRetrievalFilters({
        createdAfter: '2026-12-31',
        createdBefore: '2026-01-01',
      }),
    ).toThrow(BadRequestException);
  });
});
