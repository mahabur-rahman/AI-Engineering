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

describe('VectorDbService versioned embedding storage and search', () => {
  const profile = {
    provider: 'ollama' as const,
    model: 'nomic-embed-text',
    version: 'sha256:model-digest',
    dimensions: 3,
  };

  function makeVersionedService() {
    const executeRaw = jest.fn().mockResolvedValue(1);
    const transaction = jest.fn((callback: (tx: unknown) => unknown) =>
      Promise.resolve(callback({ $executeRaw: executeRaw })),
    );
    const queryRaw = jest.fn();
    const service = new VectorDbService({} as EmbeddingService);
    Object.assign(service, {
      prisma: {
        $transaction: transaction,
        $queryRaw: queryRaw,
        $executeRaw: executeRaw,
      },
    });
    return { service, executeRaw, transaction, queryRaw };
  }

  it('upserts vectors with tenant, model, version, and dimension metadata in one transaction', async () => {
    const { service, executeRaw, transaction } = makeVersionedService();
    const stored = await service.storeVersionedEmbeddings('tenant-a', profile, [
      { chunkId: 'chunk-a', embedding: [0.1, 0.2, 0.3] },
      { chunkId: 'chunk-b', embedding: [0.3, 0.2, 0.1] },
    ]);
    expect(stored).toBe(2);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(executeRaw).toHaveBeenCalledTimes(2);
    const calls = executeRaw.mock.calls as unknown as Array<
      [TemplateStringsArray]
    >;
    const sql = calls[0]?.[0];
    expect(sql.join('')).toContain('ON CONFLICT');
    expect(sql.join('')).toContain('DocumentEmbedding');
  });

  it('rejects invalid dimensions and duplicate chunks before opening a transaction', async () => {
    const { service, transaction } = makeVersionedService();
    await expect(
      service.storeVersionedEmbeddings('tenant-a', profile, [
        { chunkId: 'chunk-a', embedding: [1, 2] },
      ]),
    ).rejects.toThrow('dimension mismatch');
    await expect(
      service.storeVersionedEmbeddings('tenant-a', profile, [
        { chunkId: 'chunk-a', embedding: [1, 2, 3] },
        { chunkId: 'chunk-a', embedding: [3, 2, 1] },
      ]),
    ).rejects.toThrow('only once');
    expect(transaction).not.toHaveBeenCalled();
  });

  it('selects only the caller tenant and exact compatible model profile', async () => {
    const { service, queryRaw } = makeVersionedService();
    queryRaw.mockResolvedValue([
      {
        chunkId: 'chunk-a',
        documentId: 'doc-a',
        tenantId: 'tenant-a',
        content: 'Refunds take five days.',
        similarity: '0.91',
        model: profile.model,
        version: profile.version,
        dimensions: 3,
        chunkIndex: 0,
        pageNumber: 1,
      },
    ]);
    const results = await service.searchVersionedEmbeddings(
      [0.1, 0.2, 0.3],
      'tenant-a',
      profile,
      5,
    );
    expect(results[0]).toMatchObject({
      similarity: 0.91,
      chunkId: 'chunk-a',
      tenantId: 'tenant-a',
    });
    const calls = queryRaw.mock.calls as unknown as Array<
      [TemplateStringsArray]
    >;
    const sql = calls[0]?.[0];
    expect(sql.join('')).toContain('e."tenantId" =');
    expect(sql.join('')).toContain('e.version =');
    expect(sql.join('')).toContain('e.dimensions =');
  });

  it('rejects query dimension mismatches before database search', async () => {
    const { service, queryRaw } = makeVersionedService();
    await expect(
      service.searchVersionedEmbeddings([1, 2], 'tenant-a', profile, 5),
    ).rejects.toThrow('dimension mismatch');
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('loads existing chunks only under the provided tenant and active document', async () => {
    const { service, queryRaw } = makeVersionedService();
    queryRaw.mockResolvedValue([
      { id: 'chunk-a', content: 'policy text', chunkIndex: 0, pageNumber: 1 },
    ]);
    await expect(
      service.getDocumentChunksForEmbedding('doc-a', 'tenant-a'),
    ).resolves.toEqual([
      { id: 'chunk-a', content: 'policy text', chunkIndex: 0, pageNumber: 1 },
    ]);
    const calls = queryRaw.mock.calls as unknown as Array<
      [TemplateStringsArray]
    >;
    const sql = calls[0]?.[0];
    expect(sql.join('')).toContain('d."tenantId" =');
    expect(sql.join('')).toContain('d."isActive" = true');
  });

  it('deletes a document by both document and tenant id so FK cascades clear vectors', async () => {
    const { service, executeRaw } = makeVersionedService();
    executeRaw.mockResolvedValueOnce(1);
    await expect(service.deleteDocument('doc-a', 'tenant-a')).resolves.toBe(
      true,
    );
    const calls = executeRaw.mock.calls as unknown as Array<
      [TemplateStringsArray, ...unknown[]]
    >;
    expect(calls[0]?.[0].join('')).toContain('"tenantId" =');
  });

  it('lists HNSW indexes using catalog metadata', async () => {
    const { service, queryRaw } = makeVersionedService();
    queryRaw.mockResolvedValueOnce([
      {
        name: 'DocumentChunk_embedding_cosine_hnsw_idx',
        table: 'DocumentChunk',
        definition: 'USING hnsw',
      },
    ]);
    await expect(service.getVectorIndexes()).resolves.toMatchObject([
      { name: 'DocumentChunk_embedding_cosine_hnsw_idx' },
    ]);
    const calls = queryRaw.mock.calls as unknown as Array<
      [TemplateStringsArray, ...unknown[]]
    >;
    expect(calls[0]?.[0].join('')).toContain('pg_indexes');
  });

  it('lists documents with tenant scoping and bounded pagination', async () => {
    const { service, queryRaw } = makeVersionedService();
    queryRaw.mockResolvedValueOnce([{ id: 'doc-a', chunkCount: 2 }]);
    await expect(service.listDocuments('tenant-a', 10, 5)).resolves.toEqual([
      { id: 'doc-a', chunkCount: 2 },
    ]);
    const calls = queryRaw.mock.calls as unknown as Array<
      [TemplateStringsArray, ...unknown[]]
    >;
    expect(calls[0]?.[0].join('')).toContain('d."tenantId" =');
    await expect(service.listDocuments('tenant-a', 101, 0)).rejects.toThrow(
      'Invalid document pagination',
    );
  });

  it('gets a document and its chunks only within the requested tenant', async () => {
    const { service, queryRaw } = makeVersionedService();
    queryRaw
      .mockResolvedValueOnce([{ id: 'doc-a', chunkCount: 1 }])
      .mockResolvedValueOnce([{ chunkId: 'chunk-a', content: 'policy' }]);
    await expect(
      service.getDocument('doc-a', 'tenant-a'),
    ).resolves.toMatchObject({ id: 'doc-a' });
    await expect(
      service.listDocumentChunks('doc-a', 'tenant-a'),
    ).resolves.toEqual([{ chunkId: 'chunk-a', content: 'policy' }]);
    const calls = queryRaw.mock.calls as unknown as Array<
      [TemplateStringsArray, ...unknown[]]
    >;
    expect(calls).toHaveLength(2);
    expect(
      calls.every(([sql]) => sql.join('').includes('d."tenantId" =')),
    ).toBe(true);
    await expect(
      service.listDocumentChunks('doc-a', 'tenant-a', 501),
    ).rejects.toThrow('limit must be between');
  });

  it('applies parameterized metadata/date filters to tenant-scoped vector search', async () => {
    const { service, queryRaw } = makeVersionedService();
    queryRaw.mockResolvedValueOnce([]);
    await service.semanticSearchByEmbedding(
      Array.from({ length: 768 }, () => 0.1),
      'tenant-a',
      5,
      0.4,
      {
        documentType: 'pdf',
        source: 'policy.pdf',
        createdAfter: '2026-01-01T00:00:00.000Z',
      },
    );
    const calls = queryRaw.mock.calls as unknown as Array<
      [TemplateStringsArray, ...unknown[]]
    >;
    const sql = calls[0]?.[0].join('');
    expect(sql).toContain('d.metadata->>');
    expect(sql).toContain('d.source =');
    expect(sql).toContain('d."createdAt" >=');
    expect(sql).toContain('c."tenantId" =');
    expect(calls[0]?.slice(1)).toContain('tenant-a');
    expect(calls[0]?.slice(1)).toContain('pdf');
  });
});
