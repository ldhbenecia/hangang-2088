export const HIP = 0.87; // m, 고관절 높이
export const HIP_X = 0.088; // m
export const LEG = 0.4; // m, 허벅지와 정강이가 같다
export const ANKLE = HIP - LEG * 2; // m
export const SHOULDER = 1.4; // m
export const SHOULDER_X = 0.178; // m
export const ARM = 0.27; // m, 위팔
export const HAND = 0.25; // m, 팔꿈치에서 손목까지

export const Chain = { torso: 0, leg: 1, arm: 2, head: 3, eye: 4, lip: 5 } as const; // eye와 lip은 머리와 같이 움직인다

export interface BodyMesh {
  pos: number[]; // m, 팔다리를 곧게 늘어뜨린 자세
  chain: number[];
  u: number[]; // 0 몸통, 1 윗마디, 2 아랫마디, 3 발. 소수는 두 마디를 섞는 몫
  index: number[];
}

export const BODY_PARTS = ['suit', 'head', 'hands'] as const;
export type BodyPart = (typeof BODY_PARTS)[number];
const SCALE = 16000; // 1/16 mm. 좌표는 2 m를 넘지 않는다

// [메시 수] 다음에 메시마다 [정점 수, 삼각형 수] [xyz int16] [chain, u int8] [색인 uint16]. 성별 → 단계 → 부위 순서
export function encodePeople(meshes: readonly BodyMesh[]): Uint8Array {
  const size = meshes.reduce((n, m) => n + 8 + m.chain.length * 8 + m.index.length * 2, 4);
  const out = new DataView(new ArrayBuffer(size));
  let o = 0;
  out.setUint32(o, meshes.length, true);
  o += 4;
  for (const m of meshes) {
    out.setUint32(o, m.chain.length, true);
    out.setUint32(o + 4, m.index.length / 3, true);
    o += 8;
    for (let i = 0; i < m.chain.length; i++, o += 8) {
      for (let k = 0; k < 3; k++)
        out.setInt16(o + k * 2, Math.round((m.pos[i * 3 + k] ?? 0) * SCALE), true);
      out.setUint8(o + 6, m.chain[i] ?? 0);
      out.setUint8(o + 7, Math.round((m.u[i] ?? 0) * 80));
    }
    for (const i of m.index) {
      out.setUint16(o, i, true);
      o += 2;
    }
  }
  return new Uint8Array(out.buffer);
}

export type BodyKit = Record<BodyPart, BodyMesh>;

// [성별][단계]
export function decodePeople(buffer: ArrayBuffer): BodyKit[][] {
  const view = new DataView(buffer);
  let o = 4;
  const next = (): BodyMesh => {
    const [verts, tris] = [view.getUint32(o, true), view.getUint32(o + 4, true)];
    o += 8;
    const m: BodyMesh = { pos: [], chain: [], u: [], index: [] };
    for (let i = 0; i < verts; i++, o += 8) {
      for (let k = 0; k < 3; k++) m.pos.push(view.getInt16(o + k * 2, true) / SCALE);
      m.chain.push(view.getUint8(o + 6));
      m.u.push(view.getUint8(o + 7) / 80);
    }
    for (let i = 0; i < tris * 3; i++, o += 2) m.index.push(view.getUint16(o, true));
    return m;
  };
  const kit = (): BodyKit => ({ suit: next(), head: next(), hands: next() });
  const sexes = view.getUint32(0, true) / (2 * BODY_PARTS.length);
  return Array.from({ length: sexes }, () => [kit(), kit()]);
}
