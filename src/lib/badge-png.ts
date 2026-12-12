/**
 * Baked PNG support: embed the Open Badges credential JSON in a PNG iTXt
 * chunk (keyword "openbadges"), per the Open Badges baked-badge convention,
 * and read it back. Pure byte manipulation — no dependencies.
 */
export const BAKED_PNG_KEYWORD = "openbadges";
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

type PngChunk = { type: string; data: Uint8Array; start: number; end: number };

export function parsePngChunks(png: Uint8Array): PngChunk[] {
  if (png.length < 8 || PNG_SIGNATURE.some((byte, i) => png[i] !== byte)) {
    throw new Error("Not a PNG file.");
  }
  const chunks: PngChunk[] = [];
  let offset = 8;
  while (offset + 12 <= png.length) {
    const length =
      ((png[offset] ?? 0) << 24) |
      ((png[offset + 1] ?? 0) << 16) |
      ((png[offset + 2] ?? 0) << 8) |
      (png[offset + 3] ?? 0);
    const type = String.fromCharCode(
      png[offset + 4] ?? 0,
      png[offset + 5] ?? 0,
      png[offset + 6] ?? 0,
      png[offset + 7] ?? 0,
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (length < 0 || dataEnd + 4 > png.length) throw new Error("Corrupt PNG chunk.");
    chunks.push({ type, data: png.slice(dataStart, dataEnd), start: offset, end: dataEnd + 4 });
    offset = dataEnd + 4;
    if (type === "IEND") break;
  }
  return chunks;
}

function buildChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i += 1) chunk[4 + i] = type.charCodeAt(i);
  chunk.set(data, 8);
  view.setUint32(8 + data.length, crc32(chunk.slice(4, 8 + data.length)));
  return chunk;
}

/** iTXt payload: keyword \0 compressionFlag(0) compressionMethod(0) language \0 translated \0 text */
function iTXtData(keyword: string, text: string): Uint8Array {
  const encoder = new TextEncoder();
  const keywordBytes = encoder.encode(keyword);
  const textBytes = encoder.encode(text);
  const data = new Uint8Array(keywordBytes.length + 1 + 2 + 1 + 1 + textBytes.length);
  let offset = 0;
  data.set(keywordBytes, offset);
  offset += keywordBytes.length + 1; // keyword + NUL
  data[offset] = 0; // uncompressed
  data[offset + 1] = 0; // compression method
  offset += 2;
  offset += 1; // empty language tag + NUL
  offset += 1; // empty translated keyword + NUL
  data.set(textBytes, offset);
  return data;
}

function readITXt(data: Uint8Array): { keyword: string; text: string } | null {
  const keywordEnd = data.indexOf(0);
  if (keywordEnd < 0 || data.length < keywordEnd + 5) return null;
  const keyword = new TextDecoder().decode(data.slice(0, keywordEnd));
  const compressionFlag = data[keywordEnd + 1];
  if (compressionFlag !== 0) return null; // compressed iTXt: not produced by us
  let offset = keywordEnd + 3;
  const languageEnd = data.indexOf(0, offset);
  if (languageEnd < 0) return null;
  offset = languageEnd + 1;
  const translatedEnd = data.indexOf(0, offset);
  if (translatedEnd < 0) return null;
  offset = translatedEnd + 1;
  return { keyword, text: new TextDecoder().decode(data.slice(offset)) };
}

/**
 * Return a new PNG with the credential JSON baked in. Any existing
 * "openbadges" iTXt chunk is replaced, so re-baking never stacks copies.
 */
export function bakeCredentialIntoPng(png: Uint8Array, credentialJson: string): Uint8Array {
  const chunks = parsePngChunks(png);
  const iend = chunks.find((chunk) => chunk.type === "IEND");
  if (!iend) throw new Error("PNG has no IEND chunk.");
  const kept = chunks.filter((chunk) => {
    if (chunk.type === "IEND") return false;
    if (chunk.type !== "iTXt") return true;
    return readITXt(chunk.data)?.keyword !== BAKED_PNG_KEYWORD;
  });
  const baked = buildChunk("iTXt", iTXtData(BAKED_PNG_KEYWORD, credentialJson));
  const parts: Uint8Array[] = [png.slice(0, 8)];
  for (const chunk of kept) parts.push(png.slice(chunk.start, chunk.end));
  parts.push(baked);
  parts.push(png.slice(iend.start, iend.end));
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Extract the baked credential JSON, or null when the PNG carries none. */
export function extractBakedCredential(png: Uint8Array): string | null {
  for (const chunk of parsePngChunks(png)) {
    if (chunk.type !== "iTXt") continue;
    const parsed = readITXt(chunk.data);
    if (parsed?.keyword === BAKED_PNG_KEYWORD) return parsed.text;
  }
  return null;
}
