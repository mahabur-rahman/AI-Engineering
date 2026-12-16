import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const execFileAsync = promisify(execFile);
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_EXTRACTED_CHARS = 2_000_000;

export interface ParsedDocument {
  text: string;
  documentType: 'txt' | 'markdown' | 'html' | 'pdf' | 'docx';
  pageCount?: number;
}

@Injectable()
export class DocumentParserService {
  async parse(
    filename: string,
    mimeType: string,
    buffer: Buffer,
  ): Promise<ParsedDocument> {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new BadRequestException('Uploaded document is empty.');
    }
    if (buffer.length > MAX_BYTES) {
      throw new BadRequestException('Document exceeds the 10 MB upload limit.');
    }
    const extension = filename.toLowerCase().split('.').pop();
    const kind = (
      {
        txt: 'txt',
        md: 'markdown',
        markdown: 'markdown',
        html: 'html',
        htm: 'html',
        pdf: 'pdf',
        docx: 'docx',
      } as const
    )[extension ?? ''];
    if (!kind)
      throw new BadRequestException(
        'Supported formats: TXT, Markdown, HTML, PDF, DOCX.',
      );
    const expectedMime: Record<string, string[]> = {
      txt: ['text/plain', 'application/octet-stream'],
      markdown: ['text/markdown', 'text/plain', 'application/octet-stream'],
      html: ['text/html', 'application/xhtml+xml', 'application/octet-stream'],
      pdf: ['application/pdf', 'application/octet-stream'],
      docx: [
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/octet-stream',
      ],
    };
    if (!expectedMime[kind].includes(mimeType))
      throw new BadRequestException(
        'File extension and media type do not match.',
      );
    let text: string;
    let pageCount: number | undefined;
    if (kind === 'pdf' || kind === 'docx') {
      const dir = await mkdtemp(join(tmpdir(), 'ai-rag-'));
      const file = join(dir, kind === 'pdf' ? 'input.pdf' : 'input.docx');
      try {
        await writeFile(file, buffer, { flag: 'wx' });
        if (kind === 'pdf') {
          const { stdout } = await execFileAsync(
            'pdftotext',
            ['-layout', file, '-'],
            { timeout: 15_000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' },
          );
          text = stdout;
          pageCount = Math.max(
            1,
            text.split('\f').filter((page) => page.trim()).length,
          );
        } else {
          const { stdout } = await execFileAsync(
            'unzip',
            ['-p', file, 'word/document.xml'],
            { timeout: 10_000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' },
          );
          text = stdout
            .replace(/<w:tab\b[^>]*\/>/g, '\t')
            .replace(/<w:br\b[^>]*\/>|<\/w:p>/g, '\n')
            .replace(/<[^>]+>/g, ' ')
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&apos;/g, "'");
        }
      } catch (error) {
        if (error instanceof BadRequestException) throw error;
        throw new ServiceUnavailableException(
          `Could not extract ${kind.toUpperCase()} text; check local ${kind === 'pdf' ? 'poppler-utils' : 'unzip'} support.`,
        );
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    } else {
      text = buffer.toString('utf8');
      if (kind === 'html')
        text = text
          .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
          .replace(/<[^>]*>/g, ' ')
          .replace(/&nbsp;/gi, ' ')
          .replace(/&amp;/gi, '&')
          .replace(/&lt;/gi, '<')
          .replace(/&gt;/gi, '>');
    }
    text = text
      .replace(/\0/g, '')
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (!text)
      throw new BadRequestException('Document contains no extractable text.');
    if (text.length > MAX_EXTRACTED_CHARS)
      throw new BadRequestException(
        'Extracted text exceeds the 2,000,000-character limit.',
      );
    return { text, documentType: kind, ...(pageCount ? { pageCount } : {}) };
  }
}
