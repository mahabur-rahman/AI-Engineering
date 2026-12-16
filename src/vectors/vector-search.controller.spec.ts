import { BadRequestException } from '@nestjs/common';
import { VectorDbService } from './vector-db.service';
import { VectorSearchController } from './vector-search.controller';

describe('VectorSearchController', () => {
  const vectors = {
    deleteDocument: jest.fn(),
    getVectorIndexes: jest.fn(),
  };
  const controller = new VectorSearchController(
    vectors as unknown as VectorDbService,
  );

  beforeEach(() => jest.clearAllMocks());

  it('requires a tenant for document deletion', async () => {
    await expect(
      controller.deleteDocument('doc-a', { tenantId: ' ' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(vectors.deleteDocument).not.toHaveBeenCalled();
  });

  it('deletes a tenant-owned document and reports not found without leaking data', async () => {
    vectors.deleteDocument
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    await expect(
      controller.deleteDocument('doc-a', { tenantId: 'tenant-a' }),
    ).resolves.toEqual({ documentId: 'doc-a', deleted: true });
    await expect(
      controller.deleteDocument('doc-a', { tenantId: 'tenant-b' }),
    ).resolves.toEqual({ documentId: 'doc-a', deleted: false });
  });

  it('reports index strategy and catalog results', async () => {
    vectors.getVectorIndexes.mockResolvedValueOnce([
      { name: 'hnsw', table: 'DocumentChunk', definition: 'USING hnsw' },
    ]);
    await expect(controller.indexes()).resolves.toMatchObject({
      indexes: [{ name: 'hnsw' }],
    });
  });
});
