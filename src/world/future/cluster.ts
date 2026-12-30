import type { FutureMesh } from './mesh';

// 먼 칸 여럿을 한 메시로 묶는다. 가까운 단계로 바뀐 칸은 그 칸의 색인 범위만 빼고 그린다
export interface ClusterPart {
  mesh: FutureMesh;
  dx: number; // m, 묶음 원점에서 칸의 원점까지
  dz: number;
}

export interface Range {
  start: number;
  count: number;
}

export function mergeCells(parts: readonly ClusterPart[]): { mesh: FutureMesh; ranges: Range[] } {
  const sum = (f: (m: FutureMesh) => number): number => parts.reduce((n, p) => n + f(p.mesh), 0);
  const mesh: FutureMesh = {
    position: new Float32Array(sum((m) => m.position.length)),
    normal: new Int8Array(sum((m) => m.normal.length)),
    color: new Uint8Array(sum((m) => m.color.length)),
    face: new Float32Array(sum((m) => m.face.length)),
    skin: new Uint8Array(sum((m) => m.skin.length)),
    index: new Uint32Array(sum((m) => m.index.length)),
    min: [Infinity, Infinity, Infinity],
    max: [-Infinity, -Infinity, -Infinity],
  };
  const ranges: Range[] = [];
  let first = 0;
  let start = 0;
  for (const { mesh: m, dx, dz } of parts) {
    const n = m.position.length / 3;
    mesh.position.set(m.position, first * 3);
    for (let i = first; i < first + n; i++) {
      mesh.position[i * 3] = (mesh.position[i * 3] as number) + dx;
      mesh.position[i * 3 + 2] = (mesh.position[i * 3 + 2] as number) + dz;
    }
    mesh.normal.set(m.normal, first * 3);
    mesh.color.set(m.color, first * 3);
    mesh.face.set(m.face, first * 2);
    mesh.skin.set(m.skin, first * 4);
    m.index.forEach((v, i) => (mesh.index[start + i] = v + first));
    [dx, 0, dz].forEach((d, k) => {
      mesh.min[k] = Math.min(mesh.min[k] as number, (m.min[k] as number) + d);
      mesh.max[k] = Math.max(mesh.max[k] as number, (m.max[k] as number) + d);
    });
    ranges.push({ start, count: m.index.length });
    first += n;
    start += m.index.length;
  }
  return { mesh, ranges };
}

// 이어진 범위를 붙여 드로콜을 줄인다
export function runsOf(ranges: readonly Range[], shown: (i: number) => boolean): Range[] {
  const out: Range[] = [];
  ranges.forEach((r, i) => {
    if (!shown(i)) return;
    const last = out[out.length - 1];
    if (last && last.start + last.count === r.start) last.count += r.count;
    else out.push({ ...r });
  });
  return out;
}
