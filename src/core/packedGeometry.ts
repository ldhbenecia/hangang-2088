// 워커가 만든 지오메트리를 복사 없이 주고받는다(transferable 배열을 그대로 다시 감싼다)
import { BufferAttribute, BufferGeometry, type TypedArray } from 'three';

type PackedArray = Float32Array | Int16Array | Int8Array;

export interface PackedGeometry {
  attributes: Record<string, { array: PackedArray; itemSize: number; normalized: boolean }>;
  index: Uint16Array | Uint32Array | null;
  groups: { start: number; count: number; materialIndex?: number }[];
}

export function packGeometry(g: BufferGeometry): PackedGeometry {
  if (g.drawRange.start !== 0 || g.drawRange.count !== Infinity) {
    throw new Error('packGeometry: drawRange is not packed');
  }
  if (Object.keys(g.morphAttributes).length > 0) {
    throw new Error('packGeometry: morph attributes are not packed');
  }
  const attributes: PackedGeometry['attributes'] = {};
  for (const [name, a] of Object.entries(g.attributes)) {
    if ('isInterleavedBufferAttribute' in a)
      throw new Error(`packGeometry: ${name} is interleaved`); // stride와 offset을 싣지 않는다
    const array = a.array;
    if (!(
      array instanceof Float32Array ||
      array instanceof Int16Array ||
      array instanceof Int8Array
    ))
      throw new Error(`packGeometry: ${name} is not Float32, Int16 or Int8`);
    attributes[name] = { array, itemSize: a.itemSize, normalized: a.normalized };
  }
  const idx: TypedArray | null = g.index?.array ?? null;
  if (idx && !(idx instanceof Uint16Array || idx instanceof Uint32Array)) {
    throw new Error('packGeometry: index is not Uint16 or Uint32');
  }
  return { attributes, index: idx, groups: g.groups.map((gr) => ({ ...gr })) };
}

export function packedBuffers(p: PackedGeometry): ArrayBuffer[] {
  const out = new Set(Object.values(p.attributes).map((a) => a.array.buffer as ArrayBuffer)); // 같은 버퍼가 두 번 실리면 postMessage가 DataCloneError를 낸다
  if (p.index) out.add(p.index.buffer as ArrayBuffer);
  return [...out];
}

export function unpackGeometry(p: PackedGeometry): BufferGeometry {
  const g = new BufferGeometry();
  for (const [name, a] of Object.entries(p.attributes)) {
    g.setAttribute(name, new BufferAttribute(a.array, a.itemSize, a.normalized));
  }
  if (p.index) g.setIndex(new BufferAttribute(p.index, 1));
  for (const gr of p.groups) g.addGroup(gr.start, gr.count, gr.materialIndex);
  g.computeBoundingSphere();
  return g;
}
