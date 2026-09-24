/**
 * The ZIP writer (replay/zip.ts) must produce a REAL archive, not just bytes.
 *
 * So this file never takes the implementation's word for anything: it parses the output with its own
 * reader (EOCD → central directory → local headers), inflates method-8 entries with node:zlib, and
 * checks CRCs against a reference computed here (and against `zlib.crc32` where the runtime has it).
 * An entry only passes when the bytes that come back out are the bytes that went in.
 */
import { describe, expect, it } from 'vitest';
import { crc32 as zlibCrc32, deflateRawSync, inflateRawSync } from 'node:zlib';
import { buildZip } from '../replay/zip';

const PINNED_AT = Date.UTC(2026, 8, 21, 13, 45, 22); // a fixed instant; DOS fields are read back in local time

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;

// ---------------------------------------------------------------------------
// An independent ZIP reader. Deliberately shares no code with the writer.
// ---------------------------------------------------------------------------

interface ParsedEntry {
  readonly name: string;
  readonly method: number;
  readonly crc: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly localOffset: number;
  readonly flags: number;
  readonly versionNeeded: number;
  readonly dosDate: number;
  readonly dosTime: number;
  readonly body: Uint8Array;
}

function viewOf(zip: Uint8Array): DataView {
  return new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
}

/** Scan backwards for the end-of-central-directory signature, exactly as an unzipper does. */
function findEocd(zip: Uint8Array): number {
  const view = viewOf(zip);
  for (let i = zip.length - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === SIG_EOCD) return i;
  }
  throw new Error('no EOCD record found');
}

function parseZip(zip: Uint8Array): readonly ParsedEntry[] {
  const view = viewOf(zip);
  const eocd = findEocd(zip);
  expect(view.getUint16(eocd + 4, true)).toBe(0); // this disk
  expect(view.getUint16(eocd + 6, true)).toBe(0); // disk holding the central directory
  const onThisDisk = view.getUint16(eocd + 8, true);
  const totalEntries = view.getUint16(eocd + 10, true);
  const centralSize = view.getUint32(eocd + 12, true);
  const centralStart = view.getUint32(eocd + 16, true);
  expect(view.getUint16(eocd + 20, true)).toBe(0); // archive comment length
  expect(onThisDisk).toBe(totalEntries);
  expect(centralStart + centralSize).toBe(eocd); // the central directory ends exactly where the EOCD begins

  const decoder = new TextDecoder('utf-8', { fatal: true });
  const entries: ParsedEntry[] = [];
  let at = centralStart;
  for (let i = 0; i < totalEntries; i++) {
    expect(view.getUint32(at, true)).toBe(SIG_CENTRAL);
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const dosTime = view.getUint16(at + 12, true);
    const dosDate = view.getUint16(at + 14, true);
    const crc = view.getUint32(at + 16, true);
    const compressedSize = view.getUint32(at + 20, true);
    const uncompressedSize = view.getUint32(at + 24, true);
    const nameLen = view.getUint16(at + 28, true);
    const extraLen = view.getUint16(at + 30, true);
    const commentLen = view.getUint16(at + 32, true);
    const localOffset = view.getUint32(at + 42, true);
    const name = decoder.decode(zip.subarray(at + 46, at + 46 + nameLen));

    // …and now the local header, which must agree with the central one in every shared field.
    const local = localOffset;
    expect(view.getUint32(local, true)).toBe(SIG_LOCAL);
    const versionNeeded = view.getUint16(local + 4, true);
    expect(view.getUint16(local + 6, true)).toBe(flags);
    expect(view.getUint16(local + 8, true)).toBe(method);
    expect(view.getUint16(local + 10, true)).toBe(dosTime);
    expect(view.getUint16(local + 12, true)).toBe(dosDate);
    expect(view.getUint32(local + 14, true)).toBe(crc);
    expect(view.getUint32(local + 18, true)).toBe(compressedSize);
    expect(view.getUint32(local + 22, true)).toBe(uncompressedSize);
    const localNameLen = view.getUint16(local + 26, true);
    const localExtraLen = view.getUint16(local + 28, true);
    expect(localNameLen).toBe(nameLen);
    expect(decoder.decode(zip.subarray(local + 30, local + 30 + localNameLen))).toBe(name);
    const dataStart = local + 30 + localNameLen + localExtraLen;
    expect(dataStart + compressedSize).toBeLessThanOrEqual(centralStart);

    entries.push({
      name,
      method,
      crc,
      compressedSize,
      uncompressedSize,
      localOffset,
      flags,
      versionNeeded,
      dosDate,
      dosTime,
      body: zip.subarray(dataStart, dataStart + compressedSize),
    });
    at += 46 + nameLen + extraLen + commentLen;
  }
  expect(at).toBe(centralStart + centralSize);
  return entries;
}

/** The bytes an unzipper would write to disk for this entry. */
function extract(entry: ParsedEntry): Uint8Array {
  if (entry.method === 0) return Uint8Array.from(entry.body);
  expect(entry.method).toBe(8);
  return Uint8Array.from(inflateRawSync(entry.body));
}

/**
 * Reference CRC-32, written bit by bit (no table) so it shares nothing with the implementation's
 * table-driven routine. Cross-checked against zlib.crc32 below where the runtime provides it.
 */
function referenceCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i]!;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// ---------------------------------------------------------------------------
// The sample archive: ASCII, non-ASCII name + content, binary, empty, and a big compressible one.
// ---------------------------------------------------------------------------

const utf8 = new TextEncoder();

/** ~200 KB of JSON-ish text – highly compressible, like a real replay export. */
function bigJson(): string {
  const rows: string[] = [];
  for (let i = 0; i < 2600; i++) {
    rows.push(`{"moveIndex":${i},"card":"T","move":"COL_${i % 4}","value":${(i % 97) / 10},"exact":false,"reasons":["best of four columns","streak kept"]}`);
  }
  return `{"schemaVersion":1,"gameId":"21-replay-test","decisions":[${rows.join(',')}]}`;
}

const BIG_JSON = bigJson();

/** 4 KB from a fixed LCG: deterministic, but with nothing for deflate to squeeze. */
const BINARY = (() => {
  const out = new Uint8Array(4096);
  let state = 0x2545f491;
  for (let i = 0; i < out.length; i++) {
    state = (Math.imul(state, 1103515245) + 12345) | 0;
    out[i] = (state >>> 16) & 0xff;
  }
  return out;
})();

function samples(): { readonly path: string; readonly data: Uint8Array | string; readonly bytes: Uint8Array }[] {
  const list: { path: string; data: Uint8Array | string }[] = [
    { path: 'replays/21-replay-0001.json', data: '{"schemaVersion":1,"gameId":"0001","moves":[]}' },
    { path: 'replays/é · 日本.json', data: '{"note":"é · 日本 – üñïçødé stays intact"}' },
    { path: 'replays/big.json', data: BIG_JSON },
    { path: 'replays/random.bin', data: BINARY },
    { path: 'replays/empty.txt', data: '' },
  ];
  return list.map((e) => ({ ...e, bytes: typeof e.data === 'string' ? utf8.encode(e.data) : e.data }));
}

describe('buildZip: the archive is structurally a ZIP', () => {
  it('parses end to end and the headers describe the real bytes', async () => {
    const files = samples();
    const zip = await buildZip(files, { at: PINNED_AT });
    const parsed = parseZip(zip);

    expect(parsed.map((e) => e.name)).toEqual(files.map((f) => f.path));
    for (let i = 0; i < parsed.length; i++) {
      const entry = parsed[i]!;
      const source = files[i]!;
      expect(entry.versionNeeded).toBe(20);
      expect(entry.flags & 0x0800).toBe(0x0800); // bit 11: UTF-8 names
      expect(entry.flags & 0x0008).toBe(0); // bit 3: no data descriptors – sizes are known up front
      expect([0, 8]).toContain(entry.method);
      expect(entry.uncompressedSize).toBe(source.bytes.length);
      expect(entry.compressedSize).toBe(entry.body.length);
      expect(entry.crc).toBe(referenceCrc32(source.bytes));
    }

    // Local headers must appear in order and must not overlap.
    for (let i = 1; i < parsed.length; i++) expect(parsed[i]!.localOffset).toBeGreaterThan(parsed[i - 1]!.localOffset);
    expect(parsed[0]!.localOffset).toBe(0);
  });

  it('round-trips every entry: inflate method 8, copy method 0', async () => {
    const files = samples();
    const zip = await buildZip(files, { at: PINNED_AT });
    const parsed = parseZip(zip);

    for (let i = 0; i < parsed.length; i++) {
      const entry = parsed[i]!;
      const out = extract(entry);
      expect(out.length).toBe(files[i]!.bytes.length);
      expect(Array.from(out)).toEqual(Array.from(files[i]!.bytes));
      expect(referenceCrc32(out)).toBe(entry.crc);
    }

    // The non-ASCII name survived as UTF-8, and so did its non-ASCII content.
    const unicode = parsed.find((e) => e.name.includes('日本'));
    expect(unicode).toBeDefined();
    expect(new TextDecoder().decode(extract(unicode!))).toContain('é · 日本 – üñïçødé stays intact');
  });

  it('the ~200 KB JSON entry is actually deflated and shrinks a lot', async () => {
    const zip = await buildZip([{ path: 'replays/big.json', data: BIG_JSON }], { at: PINNED_AT });
    const entry = parseZip(zip)[0]!;
    expect(entry.uncompressedSize).toBeGreaterThan(200_000);
    expect(entry.method).toBe(8); // CompressionStream('deflate-raw') exists in Node 24
    expect(entry.compressedSize).toBeLessThan(entry.uncompressedSize / 4);
    expect(new TextDecoder().decode(extract(entry))).toBe(BIG_JSON);
  });

  it('an entry deflate cannot shrink is stored instead, and its header says so', async () => {
    expect(deflateRawSync(Buffer.from(BINARY)).length).toBeGreaterThanOrEqual(BINARY.length); // the sample really is incompressible
    const zip = await buildZip([{ path: 'a.bin', data: BINARY }, { path: 'empty.bin', data: new Uint8Array(0) }], { at: PINNED_AT });
    const parsed = parseZip(zip);
    for (const entry of parsed) {
      expect(entry.method).toBe(0); // incompressible / empty: deflate never wins
      expect(entry.compressedSize).toBe(entry.uncompressedSize);
    }
    expect(Array.from(extract(parsed[0]!))).toEqual(Array.from(BINARY));
    expect(extract(parsed[1]!).length).toBe(0);
  });

  it('no entries at all is still a valid (empty) archive', async () => {
    const zip = await buildZip([], { at: PINNED_AT });
    expect(zip.length).toBe(22);
    expect(parseZip(zip)).toEqual([]);
  });
});

describe('buildZip: compression is a per-entry decision the caller can veto', () => {
  it('compress: false produces only method 0 and the archive still parses', async () => {
    const files = samples();
    const zip = await buildZip(files, { at: PINNED_AT, compress: false });
    const parsed = parseZip(zip);
    expect(parsed).toHaveLength(files.length);
    for (let i = 0; i < parsed.length; i++) {
      const entry = parsed[i]!;
      expect(entry.method).toBe(0);
      expect(entry.compressedSize).toBe(entry.uncompressedSize);
      expect(Array.from(extract(entry))).toEqual(Array.from(files[i]!.bytes));
    }
  });

  it('falls back to STORE when CompressionStream is missing, and when it throws', async () => {
    const original = Reflect.get(globalThis, 'CompressionStream');
    const throwing = function CompressionStreamStub(): never {
      throw new Error('deflate-raw not supported here');
    };
    for (const replacement of [null, throwing]) {
      try {
        if (replacement === null) Reflect.deleteProperty(globalThis, 'CompressionStream');
        else Reflect.set(globalThis, 'CompressionStream', replacement);
        const zip = await buildZip([{ path: 'big.json', data: BIG_JSON }], { at: PINNED_AT });
        const entry = parseZip(zip)[0]!;
        expect(entry.method).toBe(0); // no codec: the entry is stored, and the header agrees
        expect(entry.compressedSize).toBe(entry.uncompressedSize);
        expect(new TextDecoder().decode(extract(entry))).toBe(BIG_JSON);
        expect(entry.crc).toBe(referenceCrc32(utf8.encode(BIG_JSON)));
      } finally {
        Reflect.defineProperty(globalThis, 'CompressionStream', { value: original, configurable: true, writable: true });
      }
    }
    // …and the real codec is back, so the next caller compresses again.
    expect(parseZip(await buildZip([{ path: 'big.json', data: BIG_JSON }], { at: PINNED_AT }))[0]!.method).toBe(8);
  });

  it('STORE and DEFLATE of the same content carry the same CRC and size', async () => {
    const stored = parseZip(await buildZip([{ path: 'big.json', data: BIG_JSON }], { at: PINNED_AT, compress: false }))[0]!;
    const deflated = parseZip(await buildZip([{ path: 'big.json', data: BIG_JSON }], { at: PINNED_AT }))[0]!;
    expect(stored.method).toBe(0);
    expect(deflated.method).toBe(8);
    expect(deflated.crc).toBe(stored.crc);
    expect(deflated.uncompressedSize).toBe(stored.uncompressedSize);
    expect(deflated.compressedSize).toBeLessThan(stored.compressedSize);
    expect(Array.from(extract(deflated))).toEqual(Array.from(extract(stored)));
  });
});

describe('buildZip: CRC-32 is the real thing', () => {
  it('matches zlib.crc32 (or the reference implementation) for every entry', async () => {
    const files = samples();
    const zip = await buildZip(files, { at: PINNED_AT });
    const parsed = parseZip(zip);
    const hasZlibCrc = typeof zlibCrc32 === 'function';
    for (let i = 0; i < parsed.length; i++) {
      const bytes = files[i]!.bytes;
      const expected = hasZlibCrc ? zlibCrc32(Buffer.from(bytes)) >>> 0 : referenceCrc32(bytes);
      expect(parsed[i]!.crc).toBe(expected);
      expect(referenceCrc32(bytes)).toBe(expected); // the two references agree, so neither is the implementation
    }
  });

  it('a one-byte change changes the stored CRC', async () => {
    const a = parseZip(await buildZip([{ path: 'x.txt', data: 'hello world' }], { at: PINNED_AT }))[0]!;
    const b = parseZip(await buildZip([{ path: 'x.txt', data: 'hello worlD' }], { at: PINNED_AT }))[0]!;
    expect(a.crc).not.toBe(b.crc);
    expect(a.crc).toBe(referenceCrc32(utf8.encode('hello world')));
  });
});

describe('buildZip: paths are validated', () => {
  it('rejects a duplicate path, naming it', async () => {
    await expect(buildZip([{ path: 'replays/a.json', data: '1' }, { path: 'replays/a.json', data: '2' }], { at: PINNED_AT })).rejects.toThrow(/replays\/a\.json/);
  });

  it('rejects an empty path', async () => {
    await expect(buildZip([{ path: '', data: 'x' }], { at: PINNED_AT })).rejects.toThrow(/empty/i);
  });

  it('two entries whose paths differ only by case are both kept', async () => {
    const zip = await buildZip([{ path: 'A.json', data: '1' }, { path: 'a.json', data: '2' }], { at: PINNED_AT });
    expect(parseZip(zip).map((e) => e.name)).toEqual(['A.json', 'a.json']);
  });
});

describe('buildZip: timestamps come from `at`, never from the clock', () => {
  it('the same entries and the same `at` give byte-identical archives', async () => {
    const files = samples();
    const first = await buildZip(files, { at: PINNED_AT });
    const second = await buildZip(files, { at: PINNED_AT });
    expect(first.length).toBe(second.length);
    expect(Array.from(first)).toEqual(Array.from(second));
  });

  it('writes the DOS date/time of `at` (local time)', async () => {
    const zip = await buildZip([{ path: 'x.txt', data: 'x' }], { at: PINNED_AT });
    const entry = parseZip(zip)[0]!;
    const d = new Date(PINNED_AT);
    expect(entry.dosDate).toBe(((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate());
    expect(entry.dosTime).toBe((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >>> 1));
  });

  it('a different `at` changes the archive, and pre-1980 clamps to 1980-01-01', async () => {
    const later = await buildZip([{ path: 'x.txt', data: 'x' }], { at: PINNED_AT + 86_400_000 });
    const pinned = await buildZip([{ path: 'x.txt', data: 'x' }], { at: PINNED_AT });
    expect(Array.from(later)).not.toEqual(Array.from(pinned));

    for (const at of [0, -1, Date.UTC(1979, 0, 1)]) {
      const entry = parseZip(await buildZip([{ path: 'x.txt', data: 'x' }], { at }))[0]!;
      expect(entry.dosDate).toBe((1 << 5) | 1); // 1980-01-01
      expect(entry.dosTime).toBe(0);
    }
  });
});
