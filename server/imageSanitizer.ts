/**
 * Pure-Node image validation and metadata stripping (EXIF, GPS, XMP, comments, text chunks).
 * Zero external native dependencies. Supports JPEG, PNG, and WebP.
 */

export type AllowedImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

export function detectImageMimeFromMagicBytes(buf: Buffer): AllowedImageMime | null {
  if (!buf || buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  // WebP: RIFF .... WEBP
  if (
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

/**
 * Strips JPEG APP1-APP15 (EXIF, XMP, IPTC, GPS, Adobe) and COM markers while preserving
 * SOI, APP0 (JFIF), DQT, DHT, DRI, SOF, SOS, entropy scan data, and EOI.
 */
function stripJpegMetadata(buf: Buffer): Buffer | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  const out: Buffer[] = [buf.subarray(0, 2)]; // SOI
  let offset = 2;

  while (offset + 1 < buf.length) {
    if (buf[offset] !== 0xff) {
      return null;
    }
    // Skip fill bytes 0xFF
    while (offset < buf.length && buf[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= buf.length) break;
    const marker = buf[offset];
    offset += 1;

    // EOI
    if (marker === 0xd9) {
      out.push(Buffer.from([0xff, 0xd9]));
      return Buffer.concat(out);
    }
    // Standalone markers (RST0-RST7, TEM)
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      out.push(Buffer.from([0xff, marker]));
      continue;
    }
    // Start of Scan: copy remaining bytes verbatim through EOI
    if (marker === 0xda) {
      out.push(Buffer.from([0xff, 0xda]));
      out.push(buf.subarray(offset));
      return Buffer.concat(out);
    }

    if (offset + 2 > buf.length) return null;
    const segLen = buf.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > buf.length) return null;

    // Strip APP1..APP15 (0xE1..0xEF) and COM (0xFE)
    const shouldStrip = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!shouldStrip) {
      out.push(Buffer.from([0xff, marker]));
      out.push(buf.subarray(offset, offset + segLen));
    }
    offset += segLen;
  }

  return Buffer.concat(out);
}

/**
 * Strips PNG metadata chunks: tEXt, zTXt, iTXt, eXIf, tIME, pHYs (optional metadata).
 */
function stripPngMetadata(buf: Buffer): Buffer | null {
  const sig = buf.subarray(0, 8);
  if (buf.length < 33) return null;
  const strippedTypes = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']);
  const out: Buffer[] = [sig];
  let offset = 8;
  let sawIhdr = false;
  let sawIend = false;

  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const chunkEnd = offset + 12 + length;
    if (chunkEnd > buf.length) return null;
    if (type === 'IHDR') sawIhdr = true;
    if (type === 'IEND') sawIend = true;
    if (!strippedTypes.has(type)) {
      out.push(buf.subarray(offset, chunkEnd));
    }
    offset = chunkEnd;
    if (type === 'IEND') break;
  }

  if (!sawIhdr || !sawIend) return null;
  return Buffer.concat(out);
}

/**
 * Strips EXIF and XMP chunks from WebP container while keeping image frames intact.
 */
function stripWebpMetadata(buf: Buffer): Buffer | null {
  if (buf.length < 16) return null;
  const chunks: Buffer[] = [];
  let offset = 12;

  while (offset + 8 <= buf.length) {
    const fourCC = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const paddedSize = size + (size % 2);
    const chunkEnd = offset + 8 + paddedSize;
    if (chunkEnd > buf.length) return null;

    if (fourCC !== 'EXIF' && fourCC !== 'XMP ') {
      const copy = Buffer.from(buf.subarray(offset, chunkEnd));
      if (fourCC === 'VP8X' && size >= 10) {
        // Clear XMP (bit 2 -> 0x04) and EXIF (bit 3 -> 0x08) metadata flags
        copy[8] = copy[8] & ~(0x04 | 0x08);
      }
      chunks.push(copy);
    }
    offset = chunkEnd;
  }

  if (chunks.length === 0) return null;
  const payload = Buffer.concat(chunks);
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(4 + payload.length, 4);
  header.write('WEBP', 8, 'ascii');
  return Buffer.concat([header, payload]);
}

export function sanitizeUploadedImageMetadata(
  buf: Buffer,
  maxBytes = 2 * 1024 * 1024,
): { buffer: Buffer; mimeType: AllowedImageMime; ext: string } | null {
  if (!buf || buf.length < 12 || buf.length > maxBytes) return null;
  const mimeType = detectImageMimeFromMagicBytes(buf);
  if (!mimeType) return null;

  let cleaned: Buffer | null = null;
  let ext = 'jpg';
  if (mimeType === 'image/jpeg') {
    cleaned = stripJpegMetadata(buf);
    ext = 'jpg';
  } else if (mimeType === 'image/png') {
    cleaned = stripPngMetadata(buf);
    ext = 'png';
  } else if (mimeType === 'image/webp') {
    cleaned = stripWebpMetadata(buf);
    ext = 'webp';
  }

  if (!cleaned || cleaned.length === 0) return null;
  return { buffer: cleaned, mimeType, ext };
}
