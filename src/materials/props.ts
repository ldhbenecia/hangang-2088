// 벽 설비 모델(public/assets/models/walls.bin)의 형식. 굽는 스크립트와 타일 워커가 같이 쓰므로 three를 가져오지 않는다.
// 머리: 식별자 u32, 버전 u16, 모델 수 u16. 모델마다 정점 수 u16, 인덱스 수 u16 뒤에 표가 이어진다.
// 모델의 순서가 PROPS의 번호다. 원점은 벽에 닿는 면의 가운데, +z가 벽 바깥, +y가 위다
export const PROPS = {
  aircon: 0,
  airconRusted: 1,
  meterBox: 2,
  ductBend: 3,
  ductCap: 4,
  camera: 5,
} as const;

export interface PropMesh {
  position: Int16Array; // mm, 3개씩
  uv: Int16Array; // mm, 면마다 펼친 좌표, 2개씩
  normal: Int8Array; // 정규화, 3개씩
  color: Uint8Array; // sRGB, 3개씩
  layer: Uint8Array; // WALL 층 번호
  index: Uint16Array;
}

const MAGIC = 0x504f5250; // 'PROP'
const VERSION = 1;
const HEAD = 8;
const VERTEX_BYTES = 6 + 4 + 3 + 3 + 1;

const even = (n: number): number => n + (n & 1);
const meshBytes = (v: number, i: number): number => 4 + even(v * VERTEX_BYTES) + i * 2;

export function packProps(meshes: readonly PropMesh[]): Uint8Array<ArrayBuffer> {
  const count = (m: PropMesh): number => m.position.length / 3;
  const size = meshes.reduce((n, m) => n + meshBytes(count(m), m.index.length), HEAD);
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint16(4, VERSION, true);
  view.setUint16(6, meshes.length, true);
  let at = HEAD;
  for (const m of meshes) {
    const v = count(m);
    if (v > 65535 || m.index.length > 65535) throw new Error('props: too many vertices');
    view.setUint16(at, v, true);
    view.setUint16(at + 2, m.index.length, true);
    at += 4;
    const start = at;
    for (const a of [m.position, m.uv]) {
      for (const n of a) {
        view.setInt16(at, n, true);
        at += 2;
      }
    }
    for (const a of [m.normal, m.color, m.layer]) {
      for (const n of a) out[at++] = n & 255;
    }
    at = start + even(at - start);
    for (const n of m.index) {
      view.setUint16(at, n, true);
      at += 2;
    }
  }
  return out;
}

// 버전이나 길이가 맞지 않으면 null. 부르는 쪽은 상자로 그린다
export function unpackProps(bytes: Uint8Array): PropMesh[] | null {
  if (bytes.byteLength < HEAD) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== MAGIC || view.getUint16(4, true) !== VERSION) return null;
  const out: PropMesh[] = [];
  let at = HEAD;
  for (let n = view.getUint16(6, true); n > 0; n--) {
    if (at + 4 > bytes.byteLength) return null;
    const v = view.getUint16(at, true);
    const i = view.getUint16(at + 2, true);
    if (at + meshBytes(v, i) > bytes.byteLength) return null;
    at += 4;
    const start = at;
    const shorts = (len: number): Int16Array => {
      const a = Int16Array.from({ length: len }, (_, k) => view.getInt16(at + k * 2, true));
      at += len * 2;
      return a;
    };
    const take = (len: number): Uint8Array => bytes.slice(at, (at += len));
    const position = shorts(v * 3);
    const uv = shorts(v * 2);
    const normal = Int8Array.from(take(v * 3), (b) => (b << 24) >> 24);
    const color = take(v * 3);
    const layer = take(v);
    at = start + even(at - start);
    const from = at;
    const index = Uint16Array.from({ length: i }, (_, k) => view.getUint16(from + k * 2, true));
    at += i * 2;
    if (index.some((k) => k >= v)) return null;
    out.push({ position, uv, normal, color, layer, index });
  }
  return out;
}
