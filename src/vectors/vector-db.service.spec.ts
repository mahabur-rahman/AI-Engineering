import { EmbeddingService } from './embedding.service';
import { VectorDbService } from './vector-db.service';

describe('VectorDbService parent-child storage', () => {
  const embedding = Array.from({ length: 768 }, () => 0.25);

  function makeService() {
    const executeRaw = jest.fn().mockResolvedValue(1);
    const transaction = jest.fn((callback: (tx: unknown) => unknown) =>
      Promise.resolve(callback({ $executeRaw: executeRaw })),
    );
    const service = new VectorDbService({} as EmbeddingService);
    Object.assign(service, {
      prisma: { $transaction: transaction },
    });
    return { service, executeRaw, transaction };
  }

  it('writes the parent and every child through one transaction', async () => {
    const { service, executeRaw, transaction } = makeService();
    const documentId = await service.storeDocument({
      title: 'Policy',
      content: 'Parent source text.',
      tenantId: 'tenant-a',
      chunks: [
        { content: 'First child.', embedding, chunkIndex: 0 },
        { content: 'Second child.', embedding, chunkIndex: 1 },
      ],
    });

    expect(documentId).toBeTruthy();
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(executeRaw).toHaveBeenCalledTimes(3);
  });

  it('rejects malformed child embeddings before opening a transaction', async () => {
    const { service, transaction } = makeService();

    await expect(
      service.storeDocument({
        title: 'Policy',
        content: 'Parent source text.',
        tenantId: 'tenant-a',
        chunks: [{ content: 'Child.', embedding: [0.1] }],
      }),
    ).rejects.toThrow('embedding must contain 768 finite values');
    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects non-finite embedding values before opening a transaction', async () => {
    const { service, transaction } = makeService();

    await expect(
      service.storeDocument({
        title: 'Policy',
        content: 'Parent source text.',
        tenantId: 'tenant-a',
        chunks: [
          { content: 'Child.', embedding: [...embedding.slice(1), NaN] },
        ],
      }),
    ).rejects.toThrow('embedding must contain 768 finite values');
    expect(transaction).not.toHaveBeenCalled();
  });
});
