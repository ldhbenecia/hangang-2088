import * as THREE from 'three';

export const Part = {
  shell: 0,
  dark: 1,
  accent: 2,
  beacon: 3,
  screen: 4,
  ring: 5,
  metal: 6,
  trim: 7, // 몸과 강조색을 섞은 두 번째 도장
  lamp: 8, // 흰 작업등, 전조등
} as const;

// pivot.w: 셰이더(robotMesh.ts robotJoint)가 정점마다 고르는 관절. 다리와 팔은 소수부가 걸음 위상(0..0.99)
export const Joint = {
  none: -1,
  thigh: 0, // len = 골반 높이. 음수면 무릎이 뒤로 꺾인다
  shin: 10,
  foot: 20,
  swing: 30, // 걸음에 맞춰 흔드는 팔. len = 골반 높이
  turn: 40, // 좌우로 둘러본다
  wheel: 41, // len = 반지름
  spin: 42, // len = rad/s, 세로축 회전
  crawl: 43, // 벽에 붙은 다리. 소수부 위상, len = 한 걸음
  pedal: 60, // 페달을 밟는 다리(위, 아래 61, 발 62). len = 한 마디 길이. 곧게 늘어뜨린 자세로 만든다
  reach: 50, // 일하는 두 마디 팔(위, 아래 51, 집게 52). len = 한 마디 길이. 어깨에서 곧게 늘어뜨린 자세로 만든다. len이 음수면 위로 뻗는다
} as const;

export type Face = 'px' | 'nx' | 'py' | 'ny' | 'pz' | 'nz';
export const SIDES: readonly Face[] = ['px', 'nx', 'pz', 'nz'];
const NO_BOTTOM: readonly Face[] = ['px', 'nx', 'py', 'pz', 'nz'];

type P3 = readonly [number, number, number];

export class Builder {
  pos: number[] = [];
  nrm: number[] = [];
  part: number[] = [];
  pivot: number[] = [];
  len: number[] = [];
  piv: readonly [number, number, number, number] = [0, 0, 0, Joint.none];
  ln = 0;

  constructor(readonly near = true) {}

  // f가 넣는 정점을 관절 하나에 묶는다
  joint(at: P3, code: number, len: number, f: () => void): void {
    const [p, l] = [this.piv, this.ln];
    this.piv = [...at, code];
    this.ln = len;
    f();
    [this.piv, this.ln] = [p, l];
  }

  private vert(q: P3, n: P3, p: number): void {
    this.pos.push(...q);
    this.nrm.push(...n);
    this.part.push(p);
    this.pivot.push(...this.piv);
    this.len.push(this.ln);
  }

  quad(a: P3, b: P3, c: P3, d: P3, p: number): void {
    const u = new THREE.Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    const v = new THREE.Vector3(d[0] - b[0], d[1] - b[1], d[2] - b[2]);
    const n = u.cross(v).normalize();
    const nn: P3 = [n.x, n.y, n.z];
    for (const q of [a, b, c, a, c, d]) this.vert(q, nn, p);
  }

  tri(a: P3, b: P3, c: P3, p: number): void {
    const u = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const v = new THREE.Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    const n = u.cross(v).normalize();
    for (const q of [a, b, c]) this.vert(q, [n.x, n.y, n.z], p);
  }

  box(
    x0: number,
    x1: number,
    y0: number,
    y1: number,
    z0: number,
    z1: number,
    p: number,
    faces: readonly Face[] = NO_BOTTOM,
  ): void {
    const has = (f: Face): boolean => faces.includes(f);
    if (has('px')) this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], p);
    if (has('nx')) this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], p);
    if (has('py')) this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], p);
    if (has('ny')) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], p);
    if (has('pz')) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], p);
    if (has('nz')) this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], p);
  }

  // 여덟모 단면을 쌓은 껍데기: 모서리를 깎아 가까이서 각진 상자로 보이지 않게 한다. 먼 몸은 그냥 상자
  shell(
    levels: readonly {
      y: number;
      x: number; // 반폭
      z0: number;
      z1: number;
      c?: number; // m, 모서리 깎기
    }[],
    p: number,
    opt: { cap?: number; floor?: boolean; dx?: number } = {},
  ): void {
    const dx = opt.dx ?? 0;
    const lv = this.near ? levels : [levels[0], levels[levels.length - 1]].filter((l) => !!l);
    const rings = lv.map(({ y, x, z0, z1, c = 0.04 }): P3[] =>
      this.near
        ? [
            [dx + x, y, z0 + c],
            [dx + x, y, z1 - c],
            [dx + x - c, y, z1],
            [dx - x + c, y, z1],
            [dx - x, y, z1 - c],
            [dx - x, y, z0 + c],
            [dx - x + c, y, z0],
            [dx + x - c, y, z0],
          ]
        : [
            [dx + x, y, z0],
            [dx + x, y, z1],
            [dx - x, y, z1],
            [dx - x, y, z0],
          ],
    );
    for (let k = 1; k < rings.length; k++) {
      const lo = rings[k - 1] as P3[];
      const hi = rings[k] as P3[];
      const n = lo.length;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        this.quad(lo[j] as P3, lo[i] as P3, hi[i] as P3, hi[j] as P3, p);
      }
    }
    const top = rings[rings.length - 1] as P3[];
    for (let i = 1; i + 1 < top.length; i++)
      this.tri(top[0] as P3, top[i + 1] as P3, top[i] as P3, opt.cap ?? p);
    if (!opt.floor) return;
    const low = rings[0] as P3[];
    for (let i = 1; i + 1 < low.length; i++)
      this.tri(low[0] as P3, low[i] as P3, low[i + 1] as P3, p);
  }

  // 두 점을 잇는 각재
  bar(a: P3, b: P3, w: number, p: number): void {
    const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    const u = new THREE.Vector3(0, 1, 0);
    if (Math.abs(d.y) > 0.9) u.set(0, 0, 1);
    const s = new THREE.Vector3()
      .crossVectors(d, u)
      .normalize()
      .multiplyScalar(w / 2);
    const t = new THREE.Vector3()
      .crossVectors(s, d)
      .normalize()
      .multiplyScalar(w / 2);
    const at = (q: P3, i: number, j: number): P3 => [
      q[0] + s.x * i + t.x * j,
      q[1] + s.y * i + t.y * j,
      q[2] + s.z * i + t.z * j,
    ];
    const ring = [
      [1, 1],
      [-1, 1],
      [-1, -1],
      [1, -1],
    ] as const;
    ring.forEach(([i, j], k) => {
      const [m, n] = ring[(k + 1) % 4] as readonly [number, number];
      this.quad(at(a, i, j), at(b, i, j), at(b, m, n), at(a, m, n), p);
    });
    this.quad(at(b, 1, 1), at(b, 1, -1), at(b, -1, -1), at(b, -1, 1), p);
  }

  prism(
    n: number,
    r0: number,
    r1: number,
    y0: number,
    y1: number,
    p: number,
    cap = -1,
    sx = 1,
    sz = 1,
    cx = 0,
    cz = 0,
  ): void {
    const at = (i: number, r: number, y: number): P3 => {
      const a = (i / n) * Math.PI * 2 + Math.PI / n;
      return [cx + Math.sin(a) * r * sx, y, cz + Math.cos(a) * r * sz];
    };
    for (let i = 0; i < n; i++) {
      this.quad(at(i, r0, y0), at(i + 1, r0, y0), at(i + 1, r1, y1), at(i, r1, y1), p);
    }
    if (cap < 0) return;
    for (let i = 0; i < n; i++) this.tri([cx, y1, cz], at(i, r1, y1), at(i + 1, r1, y1), cap);
  }

  // [높이, 반지름]을 이어 돌린 몸. 먼 몸은 처음, 가장 굵은 곳, 끝만 쓴다
  lathe(
    profile: readonly (readonly [number, number])[],
    n: number,
    p: number,
    cap = -1,
    cx = 0,
    cz = 0,
  ): void {
    const wide = profile.reduce((m, q, i) => (q[1] > (profile[m]?.[1] ?? 0) ? i : m), 0);
    const keep = this.near
      ? profile
      : profile.filter((_, i) => i === 0 || i === wide || i === profile.length - 1);
    for (let i = 1; i < keep.length; i++) {
      const [a, b] = [keep[i - 1], keep[i]];
      if (!a || !b) continue;
      this.prism(n, a[1], b[1], a[0], b[0], p, i === keep.length - 1 ? cap : -1, 1, 1, cx, cz);
    }
  }

  // 두 점을 잇는 끝이 가는 원통. 끝쪽만 막는다
  tube(a: P3, b: P3, r0: number, r1: number, n: number, p: number): void {
    const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    const u = Math.abs(d.y) > 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
    const s = u.clone().cross(d).normalize();
    const t = d.clone().cross(s);
    const at = (q: P3, i: number, r: number): P3 => {
      const k = (i / n) * Math.PI * 2;
      const [x, y] = [Math.cos(k) * r, Math.sin(k) * r];
      return [q[0] + s.x * x + t.x * y, q[1] + s.y * x + t.y * y, q[2] + s.z * x + t.z * y];
    };
    for (let i = 0; i < n; i++) {
      this.quad(at(a, i, r0), at(a, i + 1, r0), at(b, i + 1, r1), at(b, i, r1), p);
      this.tri(b, at(b, i, r1), at(b, i + 1, r1), p);
    }
  }

  // 완만하게 꺾인 면끼리 법선을 이어 둥글게 보이게 한다. 상자의 모서리는 그대로 남는다
  soften(crease = 0.62): void {
    const groups = new Map<string, number[]>();
    for (let i = 0; i < this.part.length; i++) {
      const at = this.pos.slice(i * 3, i * 3 + 3).map((v) => Math.round(v * 2000));
      const key = `${at.join()}:${this.part[i]}:${this.pivot[i * 4 + 3]}`;
      const g = groups.get(key);
      if (g) g.push(i);
      else groups.set(key, [i]);
    }
    const old = this.nrm.slice();
    const of = (i: number): P3 => [old[i * 3] ?? 0, old[i * 3 + 1] ?? 0, old[i * 3 + 2] ?? 0];
    for (const g of groups.values())
      for (const i of g) {
        const n = of(i);
        const sum = [0, 0, 0];
        const seen = new Set<string>(); // 한 면의 두 삼각형을 두 번 세지 않는다
        for (const j of g) {
          const m = of(j);
          const id = m.map((v) => v.toFixed(3)).join();
          if (seen.has(id) || n[0] * m[0] + n[1] * m[1] + n[2] * m[2] < crease) continue;
          seen.add(id);
          m.forEach((v, k) => (sum[k] = (sum[k] ?? 0) + v));
        }
        const l = Math.hypot(...sum);
        if (l > 1e-6) sum.forEach((v, k) => (this.nrm[i * 3 + k] = v / l));
      }
  }

  ring(n: number, r0: number, r1: number, y: number, p: number, cx = 0, cz = 0): void {
    const at = (i: number, r: number): P3 => {
      const a = (i / n) * Math.PI * 2;
      return [cx + Math.sin(a) * r, y, cz + Math.cos(a) * r];
    };
    for (let i = 0; i < n; i++) this.quad(at(i, r1), at(i + 1, r1), at(i + 1, r0), at(i, r0), p);
  }

  // x축 원통 바퀴. 바깥쪽 면에 발광 허브
  wheel(cx: number, cy: number, cz: number, r: number, w: number, tire: number, hub: number): void {
    const n = this.near ? 10 : 4;
    const out = cx >= 0 ? 1 : -1;
    const at = (i: number, x: number, k: number): P3 => {
      const a = (i / n) * Math.PI * 2 + Math.PI / n;
      return [x, cy + Math.cos(a) * r * k, cz + Math.sin(a) * r * k];
    };
    this.joint([cx, cy, cz], Joint.wheel, r, () => {
      const [x0, x1] = [cx - w / 2, cx + w / 2];
      const face = out > 0 ? x1 : x0;
      for (let i = 0; i < n; i++) {
        this.quad(at(i + 1, x0, 1), at(i + 1, x1, 1), at(i, x1, 1), at(i, x0, 1), tire);
        const [a, b] = out > 0 ? [i, i + 1] : [i + 1, i];
        this.tri([face, cy, cz], at(a, face, 1), at(b, face, 1), tire);
        const back = out > 0 ? x0 : x1;
        if (this.near && i > 0 && i < n - 1) {
          const [c, d] = out > 0 ? [i + 1, i] : [i, i + 1];
          this.tri(at(0, back, 1), at(c, back, 1), at(d, back, 1), tire); // 안쪽 면
        }
        if (this.near && i % 2 === 0)
          this.tri(
            [face + out * 0.004, cy, cz],
            at(a, face + out * 0.004, 0.6),
            at(b, face + out * 0.004, 0.6),
            hub,
          );
      }
    });
  }
}

export const TPL_ROW = 512; // 몸 텍스처 한 줄의 정점 수(정점마다 텍셀 3개)

export interface Templates {
  data: Float32Array; // [위치 xyz, 부위] [법선 xyz, 길이] [회전축 xyz, 관절]
  rows: number;
  near: ReadonlyMap<number, readonly [start: number, count: number]>;
  far: ReadonlyMap<number, readonly [start: number, count: number]>;
  dot: ReadonlyMap<number, readonly [start: number, count: number]>; // 몇 픽셀로 보일 때
}

// 먼 몸을 감싸는 상자와 발광 띠. 종류마다 키와 폭이 달라 멀리서도 사람 점과 갈린다
function dotBody(far: Builder): Builder {
  // 뻗은 팔이 상자를 부풀리지 않게 양 끝 정점을 뺀다
  const end = (axis: number, q: number): number => {
    const v = far.pos.filter((_, i) => i % 3 === axis).sort((p, r) => p - r);
    return v[Math.round((v.length - 1) * q)] ?? 0;
  };
  const lo = [end(0, 0.1), 0, end(2, 0.1)] as const;
  const hi = [end(0, 0.9), end(1, 0.94), end(2, 0.9)] as const;
  const B = new Builder(false);
  const box = (k: number, y0: number, y1: number, p: number, faces?: readonly Face[]): void => {
    const y = (f: number): number => lo[1] + (hi[1] - lo[1]) * f;
    B.box(lo[0] * k, hi[0] * k, y(y0), y(y1), lo[2] * k, hi[2] * k, p, faces);
  };
  box(0.7, 0, 0.36, Part.dark, SIDES);
  box(0.95, 0.36, 1, Part.shell, [...SIDES, 'py']);
  box(1, 0.68, 0.82, Part.ring, SIDES);
  return B;
}

export function packTemplates(
  kinds: readonly number[],
  build: (kind: number, near: boolean) => Builder,
): Templates {
  const near = new Map<number, readonly [number, number]>();
  const far = new Map<number, readonly [number, number]>();
  const dot = new Map<number, readonly [number, number]>();
  const out: number[] = [];
  for (const [lod, map] of [
    [true, near],
    [false, far],
    [null, dot],
  ] as const) {
    for (const k of kinds) {
      const B = lod === null ? dotBody(build(k, false)) : build(k, lod);
      const n = B.part.length;
      map.set(k, [out.length / 12, n]);
      for (let i = 0; i < n; i++) {
        out.push(...B.pos.slice(i * 3, i * 3 + 3), B.part[i] as number);
        out.push(...B.nrm.slice(i * 3, i * 3 + 3), B.len[i] as number);
        out.push(...B.pivot.slice(i * 4, i * 4 + 4));
      }
    }
  }
  const verts = out.length / 12;
  const rows = Math.ceil(verts / TPL_ROW);
  const data = new Float32Array(rows * TPL_ROW * 12);
  data.set(out);
  return { data, rows, near, far, dot };
}
