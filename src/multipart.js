import { Buffer } from 'node:buffer';

function indexOf(haystack, needle, from = 0) {
  return haystack.indexOf(needle, from);
}

function parseHeaders(text) {
  const headers = {};
  for (const line of text.split(/\r\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    headers[key] = line.slice(idx + 1).trim();
  }
  return headers;
}

function parseDisposition(value) {
  const out = { name: '', filename: '', filenameStar: '' };
  if (!value) return out;
  const name = value.match(/(?:^|;)\s*name="([^"]*)"/i);
  const filename = value.match(/(?:^|;)\s*filename="([^"]*)"/i);
  const filenameStar = value.match(/(?:^|;)\s*filename\*=([^;]+)/i);
  if (name) out.name = name[1];
  if (filename) out.filename = filename[1];
  if (filenameStar) out.filenameStar = filenameStar[1];
  return out;
}

function decodeFilename(disposition) {
  let name = disposition.filename || '';
  if (!name && disposition.filenameStar) {
    const m = disposition.filenameStar.match(/^UTF-8''(.+)$/i);
    if (m) {
      try { name = decodeURIComponent(m[1]); } catch { name = m[1]; }
    }
  }
  return name;
}

/**
 * Parse a multipart/form-data body held in memory.
 * Returns { fields, files } where each file exposes name, type, size,
 * buffer and arrayBuffer() so it can be passed to the library module.
 */
export function parseMultipart(buffer, boundary) {
  const dash = Buffer.from(`--${boundary}`);
  const headerEndMark = Buffer.from('\r\n\r\n');
  const fields = {};
  const files = [];
  let pos = 0;

  while (pos < buffer.length) {
    const start = indexOf(buffer, dash, pos);
    if (start < 0) break;
    let cursor = start + dash.length;
    if (buffer[cursor] === 45 && buffer[cursor + 1] === 45) break;
    if (buffer[cursor] === 13 && buffer[cursor + 1] === 10) cursor += 2;

    const headEnd = indexOf(buffer, headerEndMark, cursor);
    if (headEnd < 0) break;
    const headText = buffer.subarray(cursor, headEnd).toString('utf8');
    const headers = parseHeaders(headText);
    const dataStart = headEnd + 4;

    let next = indexOf(buffer, Buffer.from(`\r\n--${boundary}`), dataStart);
    const dataEnd = next < 0 ? buffer.length : next;
    const data = buffer.subarray(dataStart, dataEnd);
    const disposition = parseDisposition(headers['content-disposition']);
    const filename = decodeFilename(disposition);
    const name = disposition.name;

    if (filename) {
      const fileBuffer = data;
      files.push({
        name: filename,
        type: headers['content-type'] || 'application/octet-stream',
        size: fileBuffer.length,
        buffer: fileBuffer,
        async arrayBuffer() {
          return fileBuffer.buffer.slice(fileBuffer.byteOffset, fileBuffer.byteOffset + fileBuffer.byteLength);
        },
      });
    } else if (name) {
      fields[name] = data.toString('utf8');
    }

    if (next < 0) break;
    pos = next + 2;
  }

  return { fields, files };
}

export function getBoundary(contentType = '') {
  const match = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  return match ? (match[1] || match[2] || '').trim() : '';
}
