import { BadRequestException } from '@nestjs/common';
import { RagController } from './rag.controller';
import { DocumentIngestionService } from './document-ingestion.service';
import { RagService } from './rag.service';
import { VectorDbService } from '../../vectors/vector-db.service';

describe('RagController document routes', () => {
  const rag = {} as RagService;
  const ingest = jest.fn();
  const ingestion = {
    ingest,
  } as unknown as DocumentIngestionService;
  const listDocuments = jest.fn();
  const getDocument = jest.fn();
  const listDocumentChunks = jest.fn();
  const deleteDocument = jest.fn();
  const vectors = {
    listDocuments,
    getDocument,
    listDocumentChunks,
    deleteDocument,
  } as unknown as VectorDbService;
  const controller = new RagController(rag, ingestion, vectors);

  beforeEach(() => jest.clearAllMocks());

  it('requires both a file and a strict tenant body before ingestion', async () => {
    await expect(
      controller.uploadDocument(undefined as never, { tenantId: 'tenant-a' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.uploadDocument(
        {} as Parameters<typeof controller.uploadDocument>[0],
        {
          tenantId: 'tenant-a',
          ownerId: 'untrusted',
        },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(ingest).not.toHaveBeenCalled();
  });

  it('forwards a valid tenant-owned upload', async () => {
    const file = {
      originalname: 'policy.txt',
      mimetype: 'text/plain',
      buffer: Buffer.from('policy'),
      size: 6,
    };
    ingest.mockResolvedValue({ documentId: 'doc-a' });
    await expect(
      controller.uploadDocument(file, { tenantId: ' tenant-a ' }),
    ).resolves.toEqual({ documentId: 'doc-a' });
    expect(ingest).toHaveBeenCalledWith(file, 'tenant-a');
  });

  it('passes tenant filters to list, detail, chunks, and delete operations', async () => {
    listDocuments.mockResolvedValue([]);
    await controller.listDocuments('tenant-a', '20', '5');
    expect(listDocuments).toHaveBeenCalledWith('tenant-a', 20, 5);

    getDocument.mockResolvedValue({ id: 'doc-a' });
    listDocumentChunks.mockResolvedValue([]);
    await controller.getDocument('doc-a', 'tenant-a');
    expect(getDocument).toHaveBeenCalledWith('doc-a', 'tenant-a');
    expect(listDocumentChunks).toHaveBeenCalledWith('doc-a', 'tenant-a');

    deleteDocument.mockResolvedValue(true);
    await expect(
      controller.deleteDocument('doc-a', { tenantId: 'tenant-a' }),
    ).resolves.toEqual({ documentId: 'doc-a', deleted: true });
    expect(deleteDocument).toHaveBeenCalledWith('doc-a', 'tenant-a');
  });

  it('returns no document details for an ID outside the requested tenant', async () => {
    getDocument.mockResolvedValue(null);
    await expect(
      controller.getDocument('other-doc', 'tenant-a'),
    ).resolves.toEqual({ document: null, chunks: [] });
    expect(listDocumentChunks).not.toHaveBeenCalled();
  });
});
