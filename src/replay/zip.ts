/**
 * A ZIP writer with no dependencies (this app ships zero runtime deps beyond React, so jszip/fflate
 * are deliberately not used) – it turns the replay JSON documents into one downloadable archive.
 *
 * INVARIANT: what `buildZip` returns is a REAL archive, readable by any unzipper (Explorer, Finder,
 * `unzip`, node:zlib), not merely a plausible-looking blob:
 *  - every entry gets a local file header, then its bytes, and the central directory + EOCD describe
 *    exactly those bytes: CRC-32 of the UNCOMPRESSED data, the compressed and uncompressed sizes,
 *    and the local header's own offset, all agreeing between the local and central copies;
 *  - the compression method is decided PER ENTRY and always matches the header that announces it.
 *    Deflate is attempted through `CompressionStream('deflate-raw')`; if that is missing, throws, or
 *    does not actually make the entry smaller, that entry falls back to STORE. Nothing else changes;
 *  - sizes are known before anything is written, so there are no data descriptors and no streaming
 *    guesswork, and the whole archive is assembled into ONE Uint8Array (no binary string building);
 *  - names are UTF-8 with general purpose bit 11 set, so 'é · 日本' survives the round trip;
 *  - the timestamp is a PARAMETER (`at`), never a hidden `Date.now()`, so the same entries and the
 *    same `at` produce byte-identical output – tests pin it and exports stay reproducible.
 *
 * Nothing here imports the engine, the store or the DOM: it must stay usable in Node (tests, offline
 * analysis) and inside a worker.
 */

export interface ZipEntry {
  readonly path: string;            // e.g. 'replays/21-replay-….json'; forward slashes only
  readonly data: Uint8Array | string; // strings are encoded as UTF-8
}

export interface ZipOptions {
  /** Epoch ms used for every entry's DOS timestamp (tests pin this). Default: Date.now(). */
  readonly at?: number;
  /** false forces STORE (no compression). Default: compress when CompressionStream is available. */
  readonly compress?: boolean;
}

/** Compression methods this writer emits. Anything else would need a reader we do not ship. */
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;

const LOCAL_HEADER_SIZE = 30;
const CENTRAL_HEADER_SIZE = 46;
const EOCD_SIZE = 22;

/** 2.0: the minimum that understands deflate. We never write anything needing more. */
const VERSION_NEEDED = 20;
/** Bit 11: the file name (and comment) are UTF-8. */
const FLAG_UTF8 = 0x0800;

const MAX_U16 = 0xffff;
const MAX_U32 = 0xffffffff;

/** 1980-01-01 in the packed DOS date field – the earliest a ZIP can express. */
const DOS_MIN_DATE = (1 << 5) | 1;

const TEXT_ENCODER = new TextEncoder();

const CRC_TABLE = buildCrcTable();

function buildCrcTable(): Uint32Array {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
}

/** CRC-32 (IEEE 802.3, the one ZIP uses) of the uncompressed bytes. */
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** The packed MS-DOS date/time pair. Local time is what ZIP has always meant; pre-1980 clamps. */
function dosDateTime(at: number): { readonly date: number; readonly time: number } {
  if (!Number.isFinite(at)) return { date: DOS_MIN_DATE, time: 0 };
  const d = new Date(at);
  const year = d.getFullYear();
  if (!Number.isFinite(year) || year < 1980) return { date: DOS_MIN_DATE, time: 0 };
  const date = (Math.min(year - 1980, 127) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >>> 1);
  return { date, time };
}

/**
 * Raw deflate through the platform stream, or null when that is not available or fails – the caller
 * then stores the entry. Never throws: a missing codec must not cost the user their export.
 */
async function deflateRaw(data: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const stream = new CompressionStream('deflate-raw');
    const writer = stream.writable.getWriter();
    const pump = (async (): Promise<void> => {
      // `BufferSource` is typed as ArrayBuffer-backed only; a view over any buffer deflates the same,
      // and the caller's array is passed through untouched (no defensive copy of a 200 KB export).
      await writer.write(data as BufferSource);
      await writer.close();
    })();
    // The write only drains as we read; keep the rejection handled in case the read loop throws first.
    void pump.catch(() => undefined);
    const reader = stream.readable.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      chunks.push(chunk.value);
      total += chunk.value.length;
    }
    await pump;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  } catch {
    return null;
  }
}

/** One entry after its bytes, CRC and method are settled – everything the headers need. */
interface PreparedEntry {
  readonly path: string;
  readonly name: Uint8Array;
  /** What actually goes into the archive: the deflated bytes, or the original ones when STORE. */
  readonly body: Uint8Array;
  readonly method: number;
  readonly crc: number;
  readonly size: number;
}

/** Writes little-endian fields into one preallocated buffer; the archive is never concatenated. */
class ByteWriter {
  readonly bytes: Uint8Array;
  private readonly view: DataView;
  private pos = 0;

  constructor(size: number) {
    const bytes = new Uint8Array(size);
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get offset(): number {
    return this.pos;
  }

  u16(value: number): void {
    this.view.setUint16(this.pos, value & MAX_U16, true);
    this.pos += 2;
  }

  u32(value: number): void {
    this.view.setUint32(this.pos, value >>> 0, true);
    this.pos += 4;
  }

  raw(chunk: Uint8Array): void {
    this.bytes.set(chunk, this.pos);
    this.pos += chunk.length;
  }
}

function toBytes(data: Uint8Array | string): Uint8Array {
  return typeof data === 'string' ? TEXT_ENCODER.encode(data) : data;
}

/**
 * Build a ZIP archive from `entries`. Rejects (this is async, so a bad path surfaces as a rejected
 * promise) on an empty or duplicated path, or on data too large for a plain 32-bit ZIP.
 */
export async function buildZip(entries: readonly ZipEntry[], options?: ZipOptions): Promise<Uint8Array> {
  const at = options?.at ?? Date.now();
  const allowCompression = options?.compress !== false;
  const { date, time } = dosDateTime(at);

  if (entries.length > MAX_U16) throw new Error(`ZIP: too many entries (${entries.length}); the end-of-central-directory record holds at most ${MAX_U16}`);

  const seen = new Set<string>();
  const prepared: PreparedEntry[] = [];
  for (const entry of entries) {
    if (entry.path === '') throw new Error('ZIP: empty entry path');
    if (seen.has(entry.path)) throw new Error(`ZIP: duplicate entry path: ${entry.path}`);
    seen.add(entry.path);

    const source = toBytes(entry.data);
    if (source.length > MAX_U32) throw new Error(`ZIP: entry too large for a 32-bit ZIP (${source.length} bytes): ${entry.path}`);
    const deflated = allowCompression ? await deflateRaw(source) : null;
    // Deflate only when it actually paid off – otherwise the header would promise a worse deal.
    const compressed = deflated !== null && deflated.length < source.length ? deflated : null;
    prepared.push({
      path: entry.path,
      name: TEXT_ENCODER.encode(entry.path),
      body: compressed ?? source,
      method: compressed === null ? METHOD_STORE : METHOD_DEFLATE,
      crc: crc32(source),
      size: source.length,
    });
  }

  let localSize = 0;
  let centralSize = 0;
  for (const entry of prepared) {
    localSize += LOCAL_HEADER_SIZE + entry.name.length + entry.body.length;
    centralSize += CENTRAL_HEADER_SIZE + entry.name.length;
  }
  const total = localSize + centralSize + EOCD_SIZE;
  if (total > MAX_U32) throw new Error(`ZIP: archive too large for a 32-bit ZIP (${total} bytes)`);

  const writer = new ByteWriter(total);
  const offsets: number[] = [];

  for (const entry of prepared) {
    offsets.push(writer.offset);
    writer.u32(SIG_LOCAL);
    writer.u16(VERSION_NEEDED);
    writer.u16(FLAG_UTF8);
    writer.u16(entry.method);
    writer.u16(time);
    writer.u16(date);
    writer.u32(entry.crc);
    writer.u32(entry.body.length);
    writer.u32(entry.size);
    writer.u16(entry.name.length);
    writer.u16(0); // extra field length
    writer.raw(entry.name);
    writer.raw(entry.body);
  }

  const centralStart = writer.offset;
  for (let i = 0; i < prepared.length; i++) {
    const entry = prepared[i]!;
    writer.u32(SIG_CENTRAL);
    writer.u16(VERSION_NEEDED); // version made by (MS-DOS host, 2.0)
    writer.u16(VERSION_NEEDED);
    writer.u16(FLAG_UTF8);
    writer.u16(entry.method);
    writer.u16(time);
    writer.u16(date);
    writer.u32(entry.crc);
    writer.u32(entry.body.length);
    writer.u32(entry.size);
    writer.u16(entry.name.length);
    writer.u16(0); // extra field length
    writer.u16(0); // file comment length
    writer.u16(0); // disk number start
    writer.u16(0); // internal file attributes
    writer.u32(0); // external file attributes
    writer.u32(offsets[i]!);
    writer.raw(entry.name);
  }

  writer.u32(SIG_EOCD);
  writer.u16(0); // this disk
  writer.u16(0); // disk with the central directory
  writer.u16(prepared.length);
  writer.u16(prepared.length);
  writer.u32(centralSize);
  writer.u32(centralStart);
  writer.u16(0); // archive comment length

  return writer.bytes;
}
