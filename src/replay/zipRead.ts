/**
 * A ZIP READER with no dependencies – the counterpart of ./zip.ts, used to restore a "Back up all history" archive.
 *
 * It reads the central directory (authoritative sizes and offsets), then each local header, and inflates DEFLATE
 * entries through `DecompressionStream('deflate-raw')` (browsers and Node ≥ 18). STORE entries are copied. The CRC-32
 * of every entry is checked, so a damaged archive is reported instead of half-imported. ZIP64, encryption and other
 * methods are refused with a clear message – this app's own archives never use them.
 */

export interface ZipFile {
  readonly path: string;
  readonly data: Uint8Array;
}

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;

export async function readZip(bytes: Uint8Array): Promise<ZipFile[]> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEocd(view);
  if (eocd < 0) throw new Error('not a ZIP archive (no end-of-central-directory record)');
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const files: ZipFile[] = [];
  const decoder = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== SIG_CENTRAL) throw new Error('damaged ZIP archive (central directory)');
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const crc = view.getUint32(p + 16, true);
    const compSize = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const path = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (flags & 1) throw new Error(`${path}: encrypted ZIP entries are not supported`);
    if (compSize === 0xffffffff || size === 0xffffffff) throw new Error(`${path}: ZIP64 archives are not supported`);
    if (path.endsWith('/')) continue; // a directory entry
    if (view.getUint32(local, true) !== SIG_LOCAL) throw new Error(`damaged ZIP archive (local header of ${path})`);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const raw = bytes.subarray(start, start + compSize);
    let data: Uint8Array;
    if (method === 0) data = raw.slice();
    else if (method === 8) data = await inflateRaw(raw);
    else throw new Error(`${path}: compression method ${method} is not supported`);
    if (data.length !== size) throw new Error(`${path}: size mismatch after decompression – the archive is damaged`);
    if (crc32(data) !== crc) throw new Error(`${path}: checksum mismatch – the archive is damaged`);
    files.push({ path, data });
  }
  return files;
}

function findEocd(view: DataView): number {
  for (let i = view.byteLength - 22; i >= Math.max(0, view.byteLength - 22 - 0xffff); i--) if (view.getUint32(i, true) === SIG_EOCD) return i;
  return -1;
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') throw new Error('this browser cannot decompress ZIP files (no DecompressionStream)');
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

let table: Uint32Array | null = null;
function crc32(data: Uint8Array): number {
  if (table === null) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = table[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
