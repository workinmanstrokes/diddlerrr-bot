import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp']);

export function describeFile(file: string): string {
  const stat = fs.statSync(file);
  if (!stat.isFile()) throw new Error('That path is a folder. Use list_files.');
  if (stat.size > 8_000_000) throw new Error('File is larger than 8 MB.');
  const ext = path.extname(file).toLowerCase();
  if (IMAGE_EXT.has(ext)) return describeImage(file, stat.size);
  if (ext === '.pdf') return extractPdfText(file);
  if (stat.size > 1_000_000) throw new Error('Text file is larger than 1 MB.');
  return fs.readFileSync(file, 'utf8');
}

export function describeImage(file: string, size = fs.statSync(file).size): string {
  const buf = fs.readFileSync(file);
  const kind = imageKind(buf);
  const dims = imageSize(buf);
  const where = dims ? `${dims.width}×${dims.height}` : 'size unknown';
  return `${kind} image, ${where}, ${size} bytes. No visual model is loaded, so this is the file itself rather than a scene description.`;
}

function imageKind(buf: Buffer): string {
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'PNG';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'JPEG';
  if (buf.subarray(0, 3).toString() === 'GIF') return 'GIF';
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'WEBP';
  if (buf[0] === 0x42 && buf[1] === 0x4d) return 'BMP';
  return 'Image';
}

export function imageSize(buf: Buffer): { width: number; height: number } | null {
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && buf.length >= 24) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 8 < buf.length) {
      if (buf[offset] !== 0xff) break;
      const marker = buf[offset + 1] ?? 0;
      const length = buf.readUInt16BE(offset + 2);
      if (marker >= 0xc0 && marker <= 0xc3) {
        return { height: buf.readUInt16BE(offset + 5), width: buf.readUInt16BE(offset + 7) };
      }
      offset += 2 + length;
    }
  }
  if (buf.subarray(0, 3).toString() === 'GIF' && buf.length >= 10) {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  }
  return null;
}

export function extractPdfText(file: string): string {
  const buf = fs.readFileSync(file);
  const chunks: string[] = [];
  const raw = buf.toString('latin1');
  const stream = /stream\r?\n([\s\S]*?)endstream/g;
  let match: RegExpExecArray | null;
  while ((match = stream.exec(raw))) {
    const body = Buffer.from(match[1] ?? '', 'latin1');
    const header = raw.slice(Math.max(0, match.index - 200), match.index);
    let decoded = body;
    if (/FlateDecode/.test(header)) {
      try {
        decoded = zlib.inflateSync(body);
      } catch {
        try {
          decoded = zlib.inflateRawSync(body);
        } catch {
          decoded = body;
        }
      }
    }
    chunks.push(stringsFromPdf(decoded.toString('latin1')));
  }
  chunks.push(stringsFromPdf(raw));
  const text = chunks.join('\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!text) return 'PDF with no extractable text.';
  return text.slice(0, 12_000);
}

function stringsFromPdf(source: string): string {
  const found: string[] = [];
  const pattern = /\((?:\\.|[^\\)])*\)\s*Tj|\[(.*?)\]\s*TJ/gs;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source))) {
    const piece = match[0].includes('TJ') ? match[1] ?? '' : match[0];
    const parts = piece.match(/\((?:\\.|[^\\)])*\)/g) ?? [];
    found.push(parts.map(unescapePdf).join(''));
  }
  return found.join('\n');
}

function unescapePdf(value: string): string {
  const inner = value.slice(1, -1);
  return inner
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\');
}
