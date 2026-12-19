// woff2 파일의 cmap에서 글자 집합을 읽는다(형식 4, 12). cmap은 변환되지 않은 표라 brotli만 풀면 된다
import { brotliDecompressSync } from 'node:zlib';

const KNOWN = [
  'cmap',
  'head',
  'hhea',
  'hmtx',
  'maxp',
  'name',
  'OS/2',
  'post',
  'cvt ',
  'fpgm',
  'glyf',
  'loca',
];

function base128(b: Buffer, o: { at: number }): number {
  let v = 0;
  for (let i = 0; i < 5; i++) {
    const x = b.readUInt8(o.at++);
    v = v * 128 + (x & 0x7f);
    if (!(x & 0x80)) return v;
  }
  throw new Error('bad UIntBase128');
}

function woff2Tables(file: Buffer): Map<string, Buffer> {
  if (file.toString('latin1', 0, 4) !== 'wOF2') throw new Error('not woff2');
  const numTables = file.readUInt16BE(12);
  const o = { at: 48 };
  const tables: { tag: string; len: number }[] = [];
  for (let i = 0; i < numTables; i++) {
    const flags = file.readUInt8(o.at++);
    const idx = flags & 0x3f;
    let tag = KNOWN[idx] ?? '';
    if (idx === 63) {
      tag = file.toString('latin1', o.at, o.at + 4);
      o.at += 4;
    }
    const version = (flags >> 6) & 3;
    const orig = base128(file, o);
    const glyfLoca = tag === 'glyf' || tag === 'loca';
    const transformed = glyfLoca ? version !== 3 : version !== 0;
    const len = transformed ? base128(file, o) : orig;
    tables.push({ tag, len });
  }
  const data = brotliDecompressSync(file.subarray(o.at, o.at + file.readUInt32BE(20)));
  const out = new Map<string, Buffer>();
  let off = 0;
  for (const t of tables) {
    out.set(t.tag, data.subarray(off, off + t.len));
    off += t.len;
  }
  return out;
}

// name 표의 ID별 문자열(윈도 UTF-16BE 우선)
export function woff2Names(file: Buffer): Map<number, string> {
  const data = woff2Tables(file).get('name');
  if (!data) throw new Error('no name table');
  const count = data.readUInt16BE(2);
  const strings = data.readUInt16BE(4);
  const out = new Map<number, string>();
  for (let i = 0; i < count; i++) {
    const at = 6 + i * 12;
    const platform = data.readUInt16BE(at);
    const id = data.readUInt16BE(at + 6);
    const len = data.readUInt16BE(at + 8);
    const raw = data.subarray(
      strings + data.readUInt16BE(at + 10),
      strings + data.readUInt16BE(at + 10) + len,
    );
    const text =
      platform === 1 ? raw.toString('latin1') : Buffer.from(raw).swap16().toString('utf16le');
    if (platform === 3 || !out.has(id)) out.set(id, text);
  }
  return out;
}

export function woff2Chars(file: Buffer): Set<number> {
  const data = woff2Tables(file).get('cmap');
  if (!data) throw new Error('no cmap');
  const cmap = 0;
  const out = new Set<number>();
  const n = data.readUInt16BE(cmap + 2);
  for (let i = 0; i < n; i++) {
    const sub = cmap + data.readUInt32BE(cmap + 4 + i * 8 + 4);
    const format = data.readUInt16BE(sub);
    if (format === 4) {
      const segs = data.readUInt16BE(sub + 6) / 2;
      const ends = sub + 14;
      const starts = ends + segs * 2 + 2;
      const deltas = starts + segs * 2;
      const ranges = deltas + segs * 2;
      for (let s = 0; s < segs; s++) {
        const end = data.readUInt16BE(ends + s * 2);
        const start = data.readUInt16BE(starts + s * 2);
        const delta = data.readInt16BE(deltas + s * 2);
        const ro = data.readUInt16BE(ranges + s * 2);
        for (let c = start; c <= end && c !== 0xffff; c++) {
          const gid = ro
            ? data.readUInt16BE(ranges + s * 2 + ro + (c - start) * 2)
            : (c + delta) & 0xffff;
          if (gid) out.add(c);
        }
      }
    } else if (format === 12) {
      const groups = data.readUInt32BE(sub + 12);
      for (let g = 0; g < groups; g++) {
        const at = sub + 16 + g * 12;
        const start = data.readUInt32BE(at);
        const end = data.readUInt32BE(at + 4);
        for (let c = start; c <= end; c++) out.add(c);
      }
    }
  }
  return out;
}
