import { BadRequestException } from '@nestjs/common';
import { DocumentParserService } from './document-parser.service';

describe('DocumentParserService', () => {
  const parser = new DocumentParserService();

  it('extracts normalized TXT, Markdown, and HTML text while removing scripts', async () => {
    await expect(
      parser.parse('a.txt', 'text/plain', Buffer.from('hello\r\nworld')),
    ).resolves.toMatchObject({ text: 'hello\nworld', documentType: 'txt' });
    await expect(
      parser.parse('a.md', 'text/markdown', Buffer.from('# Heading')),
    ).resolves.toMatchObject({ text: '# Heading', documentType: 'markdown' });
    await expect(
      parser.parse(
        'a.html',
        'text/html',
        Buffer.from('<h1>Title</h1><script>secret()</script><p>Policy</p>'),
      ),
    ).resolves.toMatchObject({ text: 'Title Policy', documentType: 'html' });
  });

  it('rejects empty, unsupported, mismatched, and oversized inputs', async () => {
    await expect(
      parser.parse('empty.txt', 'text/plain', Buffer.alloc(0)),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      parser.parse('bad.exe', 'application/octet-stream', Buffer.from('x')),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      parser.parse('wrong.pdf', 'text/plain', Buffer.from('x')),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      parser.parse(
        'large.txt',
        'text/plain',
        Buffer.alloc(10 * 1024 * 1024 + 1, 1),
      ),
    ).rejects.toThrow('10 MB');
    await expect(
      parser.parse('blank.txt', 'text/plain', Buffer.from('  ')),
    ).rejects.toThrow('no extractable text');
  });

  it('reports malformed PDF and DOCX without returning partial text', async () => {
    await expect(
      parser.parse('bad.pdf', 'application/pdf', Buffer.from('not a pdf')),
    ).rejects.toThrow('Could not extract PDF');
    await expect(
      parser.parse(
        'bad.docx',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        Buffer.from('not a zip'),
      ),
    ).rejects.toThrow('Could not extract DOCX');
  });
});
