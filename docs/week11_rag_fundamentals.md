# Week 11 — RAG Fundamentals

## Reused architecture

This project already had Week 3 chunking, Ollama embedding, PostgreSQL/pgvector, tenant-filtered retrieval, Week 3 hybrid search, and Week 3 RAG `/ask` with a grounded prompt, no-answer response, and retrieved chunk IDs/page references. Week 11 adds file ingestion and document lifecycle APIs around that pipeline. It does not introduce another vector store or chunker.

```mermaid
flowchart TD
  U[TXT / Markdown / HTML / PDF / DOCX] --> V[10 MB and media type validation]
  V --> P[Text extraction and normalization]
  P --> C[Existing character-based chunking]
  C --> E[Ollama bounded embedding batches]
  E --> T[One PostgreSQL transaction]
  T --> S[Document + chunks + legacy and versioned vectors]
  Q[Question + tenant] --> R[Existing vector / hybrid / optional Week 12 strategies]
  S --> R
  R --> G[Grounded local LLM prompt]
  G --> A[Answer + chunk/document/page citations]
```

## Upload and document endpoints

`POST /ai/rag/documents` accepts multipart fields `file` and `tenantId`. Supported extensions are `.txt`, `.md`, `.markdown`, `.html`, `.htm`, `.pdf`, `.docx`. Extension and media type must agree. Files are limited to 10 MB in Multer and parser validation; extracted text is limited to 2 million characters. TXT/Markdown/HTML parse in Node. PDF uses local `pdftotext` from `poppler-utils`; DOCX reads `word/document.xml` using the system `unzip` command. Temporary files are removed after processing. Install the corresponding system utility yourself if absent; the application does not install OS packages.

Extraction preserves plain text, not complete layout, tables, styles, or all document structure. PDF page count is approximate based on text form-feed boundaries; page mapping for chunks is estimated by relative character position, not an exact page parser. DOCX pagination is not available. Image-only/scanned PDFs need OCR, which is not included.

Chunks use the existing fixed-size chunker, configured by `RAG_CHUNK_SIZE` (default 1,200 characters; allowed 100–10,000) and `RAG_CHUNK_OVERLAP` (default 120; must be non-negative and smaller than chunk size). These are characters, not tokenizer-measured tokens. Exact duplicate chunk text within an upload is embedded and stored once; repeated uploads still create new document records because there is no document content-hash deduplication. Embeddings use the existing provider's bounded batch sizes. The document plus all chunks and vectors are stored in one transaction only after parsing and embedding succeed.

```bash
curl -i -X POST http://localhost:3000/ai/rag/documents \
  -F 'tenantId=week11-demo' \
  -F 'file=@./sample.txt;type=text/plain'
```

List a tenant's documents (maximum 100 per page):

```bash
curl -sS 'http://localhost:3000/ai/rag/documents?tenantId=week11-demo&limit=20&offset=0'
```

Get one document and up to 100 chunks; an unknown ID under this tenant returns `{ "document": null, "chunks": [] }`:

```bash
curl -sS 'http://localhost:3000/ai/rag/documents/DOCUMENT_ID?tenantId=week11-demo'
```

Delete one tenant-owned document and cascade chunks/embedding profiles:

```bash
curl -i -X DELETE http://localhost:3000/ai/rag/documents/DOCUMENT_ID \
  -H 'Content-Type: application/json' -d '{"tenantId":"week11-demo"}'
```

## Ask a grounded question

Use existing `POST /ask`; default behavior is the current hybrid/multi-query/RAG pipeline. For a simple baseline:

```bash
curl -sS -X POST http://localhost:3000/ask \
  -H 'Content-Type: application/json' \
  -d '{"question":"How long does a refund review take?","tenantId":"week11-demo","retrievalStrategy":"hybrid","useMultiQuery":false,"useHyde":false,"useReranker":false,"queryCount":1,"candidateTopK":10,"topK":3}'
```

Response includes a grounded answer and source filename (when stored), chunk/document/tenant IDs, page/chunk positions where present, and retrieval relevance/rank metadata. Retrieved text is inside an explicit untrusted reference-data block; the LLM is told to ignore instructions inside it and to answer with the existing no-context wording when evidence is insufficient. Citations point only to retrieved chunks. The generation model does not authorize data access.

## Tenant and file safety

Every list/get/delete query scopes by `tenantId`; document/chunk and versioned vector relations also retain tenant keys. This educational API follows existing project routes and accepts tenant ID in request parameters. Production authentication should bind tenant identity server-side. Upload uses a single bounded in-memory file (maximum 10 MB) then temporary-file processing for PDF/DOCX. No file content is logged. HTML scripts/styles are removed before chunking. Archive extraction does not unpack arbitrary DOCX archive paths; `unzip -p` reads only `word/document.xml`.

## Automated verification

```bash
npx jest --runInBand --silent src/ai/rag/rag.controller.spec.ts src/ai/rag/document-parser.service.spec.ts src/ai/rag/document-ingestion.service.spec.ts src/ai/rag/rag.service.spec.ts src/vectors/vector-db.service.spec.ts
npx tsc --noEmit
npm run build
```

The parser/ingestion/controller unit tests mock vector and embedding services. A live uploaded-document test requires the learner's running database and Ollama. Automated coverage includes format/size validation, failed extraction and embedding, chunk size/overlap configuration, duplicate chunk removal, tenant-filtered list/detail/delete, and the existing grounded answer/no-answer behavior.

## Known limitations

- File uploads need system `pdftotext` and `unzip` for PDF and DOCX respectively; HTML extraction is basic.
- No OCR for scanned PDFs, no DOCX page numbering, no exact token-aware chunking, and no file content deduplication.
- Tenant ID is caller supplied in this learning API; production must derive it from authenticated identity.
- `/ask` citations identify retrieved chunk/document IDs, stored source filename where available, and page number when data provides one.
- Do not interpret a successful LLM answer as proof of correctness; inspect its returned source chunks.
