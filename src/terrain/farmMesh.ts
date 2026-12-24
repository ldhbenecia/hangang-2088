import * as THREE from 'three';
import { FARM_COLORS as FC } from '../core/palette';
import { FARM, FARM_STRIDE } from './greenbeltFormat';

const REFRESH = 25; // m, 카메라가 이만큼 움직이면 다시 고른다
const SINK = 0.25; // m, 기운 땅에서 밑이 뜨지 않게 묻는 깊이

interface Spec {
  build(b: Builder): void;
  far(b: Builder): void; // 들판 전체를 한 메시로 합쳐 늘 그리는 단순한 형태
  range: number; // m, 이보다 멀면 far로 그린다
  max: number;
}

type P3 = readonly [number, number, number];

// 색은 정점에, 불빛 세기는 aLeaf의 음수에 싣는다(greenbeltMesh.ts의 재질)
class Builder {
  readonly pos: number[] = [];
  readonly col: number[] = [];
  readonly glow: number[] = [];
  shade = 1;
  private readonly c = new THREE.Color();

  quad(a: P3, b: P3, c: P3, d: P3, hex: number, glow = 0): void {
    this.tri(a, b, c, hex, glow);
    this.tri(a, c, d, hex, glow);
  }

  tri(a: P3, b: P3, c: P3, hex: number, glow = 0): void {
    this.pos.push(...a, ...b, ...c);
    this.c.setHex(hex);
    for (const p of [a, b, c]) {
      const v = this.shade * (p[1] < 0.35 ? 0.62 : 1); // 땅에 닿는 밑동은 어둡게
      this.col.push(this.c.r * v, this.c.g * v, this.c.b * v);
      this.glow.push(-glow);
    }
  }

  // 가운데 x, z와 밑면 높이 y
  box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    hex: number,
    glow = 0,
  ): void {
    const [x0, x1, y1, z0, z1] = [x - w / 2, x + w / 2, y + h, z - d / 2, z + d / 2];
    this.quad([x0, y, z1], [x1, y, z1], [x1, y1, z1], [x0, y1, z1], hex, glow);
    this.quad([x1, y, z0], [x0, y, z0], [x0, y1, z0], [x1, y1, z0], hex, glow);
    this.quad([x1, y, z1], [x1, y, z0], [x1, y1, z0], [x1, y1, z1], hex, glow);
    this.quad([x0, y, z0], [x0, y, z1], [x0, y1, z1], [x0, y1, z0], hex, glow);
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], hex, glow);
  }

  // 중심에서 r만큼 떨어져 바깥을 보는 면. side 0..3은 +z, +x, -z, -x
  face(
    side: number,
    r: number,
    u: number,
    y: number,
    w: number,
    h: number,
    hex: number,
    glow = 0,
  ): void {
    const at = (a: number, b: number): P3 => {
      if (side === 0) return [a, b, r];
      if (side === 1) return [r, b, -a];
      return side === 2 ? [-a, b, -r] : [-r, b, a];
    };
    const [a, c] = [u - w / 2, u + w / 2];
    this.quad(at(a, y), at(c, y), at(c, y + h), at(a, y + h), hex, glow);
  }

  // 세로 골판 벽
  ribbed(w: number, h: number, d: number, step: number, hex: number): void {
    for (let side = 0; side < 4; side++) {
      const [len, r] = side % 2 ? [d, w / 2] : [w, d / 2];
      const n = Math.round(len / step);
      for (let i = 0; i < n; i++) {
        this.shade = i % 2 ? 0.8 : 1.05;
        this.face(side, r, ((i + 0.5) / n - 0.5) * len, 0, len / n, h, hex);
      }
    }
    this.shade = 1;
  }

  // 다진 마당. 기운 땅에서도 뜨지 않게 아래로 두껍다
  yard(x: number, z: number, w: number, d: number, hex: number): void {
    this.box(x, -2.4, z, w, 2.72, d, hex);
  }

  // 용마루가 x 방향인 박공지붕
  gable(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    hex: number,
    end: number,
  ): void {
    const [x0, x1, z0, z1] = [x - w / 2, x + w / 2, z - d / 2, z + d / 2];
    const n = Math.round(w / 0.9);
    for (let i = 0; i < n; i++) {
      const a = x0 + (w * i) / n;
      const c = x0 + (w * (i + 1)) / n;
      this.shade = i % 2 ? 0.82 : 1.08; // 기와 골과 지붕 이음
      this.quad([a, y, z1], [c, y, z1], [c, y + h, z], [a, y + h, z], hex);
      this.quad([c, y, z0], [a, y, z0], [a, y + h, z], [c, y + h, z], hex);
    }
    this.shade = 1;
    this.box(x, y + h - 0.08, z, w, 0.22, 0.4, hex);
    this.tri([x1, y, z1], [x1, y, z0], [x1, y + h, z], end);
    this.tri([x0, y, z0], [x0, y, z1], [x0, y + h, z], end);
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aLeaf', new THREE.Float32BufferAttribute(this.glow, 1));
    g.computeVertexNormals();
    return g;
  }
}

const ARC = 6;
function vault(b: Builder, glow: number): void {
  const R = 3.05; // m
  const H = 2.9;
  const L = 34.3;
  const at = (i: number): [number, number] => {
    const a = (i / ARC) * Math.PI;
    return [Math.cos(a) * R, Math.sin(a) * H];
  };
  const bays = 6;
  for (let i = 0; i < ARC; i++) {
    const [x0, y0] = at(i);
    const [x1, y1] = at(i + 1);
    for (let n = 0; n < bays; n++) {
      const z0 = -L + (n * 2 * L) / bays;
      const rib = z0 + 0.35; // 칸 사이 골조
      const z1 = z0 + (2 * L) / bays;
      b.quad([x0, y0, rib], [x0, y0, z0], [x1, y1, z0], [x1, y1, rib], FC.rib);
      const side = i === 0 || i === ARC - 1; // 걷어 올린 옆 비닐
      b.quad(
        [x0, y0, z1],
        [x0, y0, rib],
        [x1, y1, rib],
        [x1, y1, z1],
        side ? FC.filmSide : FC.film,
        glow,
      );
    }
    b.tri([0, 0, L], [x0, y0, L], [x1, y1, L], FC.filmSide, glow);
    b.tri([0, 0, -L], [x1, y1, -L], [x0, y0, -L], FC.filmSide, glow);
  }
  for (const s of [-1, 1]) b.box(0, 0, s * L, 1.8, 2, 0.12, FC.rib);
}

function farVault(b: Builder, glow: number): void {
  const at = (i: number): [number, number] => {
    const a = (i / 4) * Math.PI;
    return [Math.cos(a) * 3.05, Math.sin(a) * 2.9];
  };
  for (let i = 0; i < 4; i++) {
    const [x0, y0] = at(i);
    const [x1, y1] = at(i + 1);
    const hex = i === 0 || i === 3 ? FC.filmSide : FC.film;
    b.quad([x0, y0, 34.3], [x0, y0, -34.3], [x1, y1, -34.3], [x1, y1, 34.3], hex, glow);
    b.tri([0, 0, 34.3], [x0, y0, 34.3], [x1, y1, 34.3], FC.filmSide, glow);
    b.tri([0, 0, -34.3], [x1, y1, -34.3], [x0, y0, -34.3], FC.filmSide, glow);
  }
}

const SPANS = 10;
const SPAN = 9.4; // m
const GLASS_D = 31; // m, 온실 길이의 절반
// 칸마다 유리와 살을 나눈다. bays가 1이면 살이 없다
function glasshouse(b: Builder, bays: number): void {
  const half = (SPANS * SPAN) / 2;
  b.box(0, -2.4, 0, SPANS * SPAN + 0.6, 3, GLASS_D * 2 + 0.6, FC.stone);
  for (let n = 0; n < SPANS; n++) {
    const x0 = n * SPAN - half;
    const xm = x0 + SPAN / 2;
    const x1 = x0 + SPAN;
    const glow = n % 5 === 1 ? 0.36 : 0.06; // 몇 칸만 밤새 생육등을 켠다
    for (let i = 0; i < bays; i++) {
      const z0 = -GLASS_D + (i * 2 * GLASS_D) / bays;
      const z1 = z0 + (2 * GLASS_D) / bays;
      const rib = bays > 1 ? z0 + 0.3 : z0;
      b.quad([x0, 5, z1], [xm, 7, z1], [xm, 7, rib], [x0, 5, rib], FC.glaze, glow);
      b.quad([xm, 7, z1], [x1, 5, z1], [x1, 5, rib], [xm, 7, rib], FC.film, glow);
      if (bays === 1) continue;
      b.quad([x0, 5, rib], [xm, 7, rib], [xm, 7, z0], [x0, 5, z0], FC.rib);
      b.quad([xm, 7, rib], [x1, 5, rib], [x1, 5, z0], [xm, 7, z0], FC.rib);
    }
    for (const s of [1, -1]) {
      const z = s * GLASS_D;
      const [a, c] = s > 0 ? [x0, x1] : [x1, x0];
      b.quad([a, 0.6, z], [c, 0.6, z], [c, 5, z], [a, 5, z], FC.glaze, glow);
      b.tri([a, 5, z], [c, 5, z], [xm, 7, z], FC.film, glow);
      if (bays === 1) continue;
      for (const x of [x0, x0 + SPAN / 3, x0 + (SPAN * 2) / 3])
        b.box(x, 0.6, z, 0.16, 4.4, 0.2, FC.rib);
      if (n % 3 === 1) b.box(xm, 0.3, z + s * 0.1, 2.8, 3, 0.16, FC.metal); // 농업 로봇이 드나드는 문
    }
    if (bays > 1) b.box(x0, 4.9, 0, 0.5, 0.25, GLASS_D * 2, FC.metal); // 물받이
  }
  for (const side of [1, 3]) b.face(side, half, 0, 0.6, GLASS_D * 2, 4.4, FC.glaze, 0.1);
}

// 한 줄의 태양광. y는 판 아래 끝 높이
function panels(b: Builder, n: number, y: number, d: number): void {
  const w = 92 / n;
  for (let i = 0; i < n; i++) {
    const x0 = -46 + i * w;
    const x1 = x0 + w - (n > 1 ? 0.25 : 0);
    const [lo, hi] = [y, y + d * 0.5];
    b.quad([x0, lo, d / 2], [x1, lo, d / 2], [x1, hi, -d / 2], [x0, hi, -d / 2], FC.panel); // 남쪽(+z)을 본다
    b.quad(
      [x1, lo - 0.05, d / 2],
      [x0, lo - 0.05, d / 2],
      [x0, hi - 0.05, -d / 2],
      [x1, hi - 0.05, -d / 2],
      FC.rib,
    );
    if (n > 1 && i % 2 === 0) b.box(x0 + w / 2, -0.4, 0, 0.18, y + d * 0.25 + 0.4, 0.18, FC.rib);
  }
}

function farHouse(b: Builder, w: number, h: number, d: number, wall: number, roof: number): void {
  b.box(0, -1, 0, w, h + 1, d, wall);
  const [x, z] = [w / 2 + 0.6, d / 2 + 0.7];
  b.quad([-x, h, z], [x, h, z], [x, h + 2.2, 0], [-x, h + 2.2, 0], roof);
  b.quad([x, h, -z], [-x, h, -z], [-x, h + 2.2, 0], [x, h + 2.2, 0], roof);
  b.tri([x, h, z], [x, h, -z], [x, h + 2.2, 0], wall);
  b.tri([-x, h, -z], [-x, h, z], [-x, h + 2.2, 0], wall);
}

function windows(b: Builder, z: number, xs: readonly number[], y: number): void {
  for (const x of xs) {
    b.box(x, y - 0.08, z, 1.72, 1.36, 0.06, FC.rib);
    for (const s of [-0.38, 0.38]) b.box(x + s, y, z, 0.68, 1.2, 0.14, FC.glass, 0.8);
  }
}

const SPECS: Record<number, Spec> = {
  [FARM.vault]: { build: (b) => vault(b, 0), far: (b) => farVault(b, 0), range: 200, max: 90 },
  [FARM.vaultLit]: {
    build: (b) => vault(b, 0.16),
    far: (b) => farVault(b, 0.16),
    range: 200,
    max: 90,
  },
  [FARM.glass]: {
    build: (b) => glasshouse(b, 10),
    far: (b) => glasshouse(b, 1),
    range: 260,
    max: 8,
  },
  [FARM.post]: {
    range: 260,
    max: 24,
    far(b) {
      b.box(0, 4.9, -0.9, 0.5, 0.2, 1.5, FC.lamp, 3); // 기둥은 이 거리에서 한 픽셀이 안 된다
    },
    build(b) {
      b.box(0, -0.6, 0, 0.7, 0.9, 0.7, FC.stone);
      b.box(0, 0.3, 0, 0.16, 4.8, 0.16, FC.metal);
      b.box(0, 5, -0.8, 0.12, 0.12, 1.7, FC.metal);
      b.box(0, 4.88, -1.2, 0.34, 0.12, 0.9, FC.lamp, 3);
      b.box(0, 5.3, 0.2, 1.1, 0.06, 0.8, FC.panel);
      b.box(1.5, -0.4, 0, 0.7, 1.7, 0.5, FC.wallNew); // 농업 로봇 충전기
      b.box(1.5, 0.95, -0.27, 0.44, 0.12, 0.06, FC.lamp, 1.6);
    },
  },
  [FARM.agri]: {
    build: (b) => panels(b, 15, 4.2, 3.6),
    far: (b) => panels(b, 1, 4.2, 3.6),
    range: 220,
    max: 60,
  },
  [FARM.gable]: {
    range: 300,
    max: 40,
    far(b) {
      farHouse(b, 12, 3, 7.5, FC.wall, FC.roof);
      b.face(0, 3.8, 0, 1, 8, 1.2, FC.glass, 0.8);
      b.face(2, 3.8, -2, 1, 6, 1.2, FC.glass, 0.8);
    },
    build(b) {
      b.yard(0, -3, 22, 17, FC.yard);
      b.box(0, 0, 0, 12, 3, 7.5, FC.wall);
      b.box(0, 0, 0, 12.1, 0.75, 7.6, FC.stone); // 기단
      for (const x of [-5.9, -2.2, 0.6, 5.9]) b.box(x, 0, -3.78, 0.2, 3, 0.14, FC.door); // 나무 기둥
      b.gable(0, 3, 0, 13.2, 2.3, 9, FC.roof, FC.wall);
      b.box(-1, 0, -3.8, 1.1, 2.2, 0.1, FC.door);
      windows(b, -3.78, [-4, 2, 4.4], 1);
      windows(b, 3.78, [-3.6, 0, 3.6], 1);
      b.box(-1, 0, -4.6, 5, 0.3, 1.6, FC.stone); // 툇마루
      b.box(4.2, 4.2, 1.6, 0.7, 1.7, 0.7, FC.stone);
      b.box(8.6, 0, -1, 2.4, 2.1, 2.4, FC.door); // 창고
      for (let i = 0; i < 6; i++) b.box(-7.8, 0, -4 + i * 0.75, 0.55, 0.75, 0.55, FC.jar); // 장독대
    },
  },
  [FARM.flat]: {
    range: 300,
    max: 40,
    far(b) {
      b.box(0, -1, 0, 11.6, 4.4, 8.6, FC.wallNew);
      b.box(-2.4, 3.4, 0.6, 6.6, 2.8, 6.6, FC.wallNew);
      b.face(2, 4.4, -2, 0.5, 4.6, 2, FC.glass, 0.9);
      b.face(0, 4.4, 0, 1.1, 6, 1.2, FC.glass, 0.7);
    },
    build(b) {
      b.yard(1.5, -3, 20, 18, FC.stone);
      b.box(0, 0, 0, 11, 3.2, 8, FC.wallNew);
      b.box(3.6, 0, 0, 3.9, 3.22, 8.06, FC.door); // 나무 외장
      b.box(-2.4, 3.2, 0.6, 6, 2.8, 6, FC.wallNew);
      b.box(0, 3.2, 0, 11.6, 0.22, 8.6, FC.stone);
      b.box(-2.4, 6, 0.6, 6.6, 0.22, 6.6, FC.stone);
      for (const x of [2.2, 3.9]) b.box(x, 3.6, 0.4, 1.5, 0.1, 5.4, FC.panel);
      b.box(2, 0.5, -4.02, 4.6, 2, 0.08, FC.glass, 0.9);
      b.box(-2.4, 4, -2.44, 3.6, 1.3, 0.08, FC.glass, 0.7);
      b.box(-3.4, 0, -4.04, 1.1, 2.2, 0.1, FC.door);
      windows(b, 4.02, [-3, 0.4, 3.4], 1.1);
      b.box(7.8, 2.5, -0.5, 4.4, 0.15, 6, FC.panel); // 태양광 차고
      for (const z of [-3.2, 2.2]) b.box(9.7, 0, z, 0.15, 2.5, 0.15, FC.rib);
    },
  },
  [FARM.shed]: {
    range: 300,
    max: 40,
    far(b) {
      farHouse(b, 14, 4.6, 10, FC.shed, FC.shedRoof);
      b.face(2, 5.1, 0, 3.75, 12, 0.3, FC.lamp, 2.4);
    },
    build(b) {
      b.ribbed(14, 4.6, 10, 0.7, FC.shed);
      b.gable(0, 4.6, 0, 14.6, 1.5, 10.8, FC.shedRoof, FC.shed);
      for (const x of [-3.5, 3.5]) {
        b.box(x, 0, -5.02, 5, 3.6, 0.1, FC.rib); // 농기계가 드나드는 문
        b.box(x, 3.75, -5.06, 5, 0.14, 0.1, FC.lamp, 2.4);
      }
      b.yard(0, -4, 18, 19, FC.yard);
    },
  },
  [FARM.silo]: {
    range: 300,
    max: 40,
    far(b) {
      b.box(0, -1, 0, 3.4, 8.4, 3.4, FC.metal);
      b.box(4.6, -1, 0, 3.4, 7, 3.4, FC.metal);
    },
    build(b) {
      b.box(2.3, -3, 0, 10, 3.4, 5.4, FC.stone); // 비탈에서도 밑이 뜨지 않는 기초
      const n = 10;
      const at = (i: number, r: number, x: number, y: number): P3 => {
        const a = (i / n) * Math.PI * 2;
        return [x + Math.cos(a) * r, y, Math.sin(a) * r];
      };
      for (const [x, r, h] of [
        [0, 1.9, 7],
        [4.6, 1.9, 5.6],
      ] as const) {
        for (let i = 0; i < n; i++) {
          const rings = 5;
          for (let k = 0; k < rings; k++) {
            const [y0, y1] = [(h * k) / rings, (h * (k + 1)) / rings];
            b.shade = k % 2 ? 0.86 : 1.04;
            b.quad(
              at(i + 1, r, x, y0),
              at(i, r, x, y0),
              at(i, r, x, y1),
              at(i + 1, r, x, y1),
              FC.metal,
            );
          }
          b.shade = 1;
          b.tri(at(i + 1, r, x, h), at(i, r, x, h), [x, h + 1.1, 0], FC.rib);
        }
      }
    },
  },
  [FARM.solar]: {
    build: (b) => panels(b, 15, 1, 3.4),
    far: (b) => panels(b, 1, 1, 3.4),
    range: 220,
    max: 60,
  },
  [FARM.tower]: {
    range: 420,
    max: 12,
    far(b) {
      b.box(0, -2.4, 0, 19, 6.8, 19, FC.wallNew);
      for (let f = 0; f < 9; f++) {
        const y = 4.4 + f * 3.6;
        b.box(0, y, 0, 15, 0.5, 15, FC.stone);
        for (let side = 0; side < 4; side++) {
          b.face(side, 6.3, 0, y + 0.5, 12.6, 0.9, FC.leaf);
          b.face(side, 6, 0, y + 1.4, 12, 1.9, FC.glass, 0.12 + 0.05 * ((f * 7 + side * 3) % 5));
          b.face(side, 6.5, 0, y + 3.3, 13, 0.2, f % 3 === 1 ? FC.growPink : FC.lamp, 1.6);
        }
      }
      b.box(0, 36.8, 0, 16, 0.6, 16, FC.stone);
      b.box(-3, 37.4, 0, 6, 2.6, 6, FC.metal);
    },
    build(b) {
      const W = 15;
      b.yard(0, -4, W + 12, W + 18, FC.stone);
      b.ribbed(W + 4, 4.4, W + 4, 1.9, FC.wallNew);
      b.box(0, 4, 0, W + 4, 0.4, W + 4, FC.stone);
      b.box(0, 0.4, -(W + 4) / 2 - 0.04, 9, 3, 0.08, FC.glass, 1);
      for (let f = 0; f < 9; f++) {
        const y = 4.4 + f * 3.6;
        b.box(0, y, 0, W, 0.5, W, FC.stone);
        b.box(0, y + 0.5, 0, W - 2.4, 0.9, W - 2.4, FC.leaf); // 작물 선반
        for (let side = 0; side < 4; side++)
          for (let i = 0; i < 5; i++) {
            const lit = 0.06 + 0.034 * ((f * 7 + i * 5 + side * 3) % 11); // 칸마다 밝기가 다르다
            b.face(side, 6, (i - 2) * 2.4, y + 1.4, 2.2, 1.9, FC.glass, lit);
          }
        b.box(0, y + 3.3, 0, W - 2, 0.16, W - 2, f % 3 === 1 ? FC.growPink : FC.lamp, 1.6); // 생육등
      }
      for (const x of [-1, 1])
        for (const z of [-1, 1]) b.box((x * W) / 2, 4.4, (z * W) / 2, 0.7, 33, 0.7, FC.metal);
      b.box(0, 36.8, 0, W + 1, 0.6, W + 1, FC.stone);
      b.box(-3, 37.4, 0, 6, 2.6, 6, FC.metal);
      b.box(4, 38.2, 0, 5, 0.15, 11, FC.panel);
    },
  },
};

export interface FarmMesh {
  group: THREE.Group;
  update(camera: THREE.Vector3): void;
  dispose(): void;
}

// 자세한 메시로 바뀐 물체의 삼각형을 인덱스에서 뺀다. 재질의 프로그램을 나누지 않게 인스턴스 하나로 그린다
function farMesh(
  farm: Float32Array,
  material: THREE.Material,
  matrix: (k: number, out: THREE.Matrix4) => void,
): { mesh: THREE.InstancedMesh; show(hidden: ReadonlySet<number>): void } {
  const pos: number[] = [];
  const col: number[] = [];
  const glow: number[] = [];
  const ends: number[] = []; // 물체마다 마지막 정점 번호 + 1
  const forms = new Map<number, Builder>();
  const m4 = new THREE.Matrix4();
  const p = new THREE.Vector3();
  for (let k = 0; k < farm.length; k += FARM_STRIDE) {
    const id = farm[k] ?? 0;
    let b = forms.get(id);
    if (!b) {
      b = new Builder();
      SPECS[id]?.far(b);
      forms.set(id, b);
    }
    matrix(k, m4);
    const tint = shadeOf(farm[k + 5] ?? 0);
    for (let i = 0; i < b.pos.length; i += 3) {
      p.fromArray(b.pos, i).applyMatrix4(m4).toArray(pos, pos.length);
      for (let c = 0; c < 3; c++) col.push((b.col[i + c] ?? 0) * tint);
      glow.push(b.glow[i / 3] ?? 0);
    }
    ends.push(pos.length / 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aLeaf', new THREE.Float32BufferAttribute(glow, 1));
  g.computeVertexNormals();
  const index = new Uint32Array(pos.length / 3);
  g.setIndex(new THREE.BufferAttribute(index, 1));
  const mesh = new THREE.InstancedMesh(g, material, 1);
  mesh.name = 'greenbelt-farm-far';
  mesh.setMatrixAt(0, new THREE.Matrix4());
  mesh.setColorAt(0, new THREE.Color(1, 1, 1));
  mesh.computeBoundingSphere();
  return {
    mesh,
    show(hidden) {
      let n = 0;
      let from = 0;
      ends.forEach((end, i) => {
        if (!hidden.has(i * FARM_STRIDE)) for (let v = from; v < end; v++) index[n++] = v;
        from = end;
      });
      g.setDrawRange(0, n);
      if (g.index) g.index.needsUpdate = true;
    },
  };
}

const shadeOf = (roll: number): number => 0.8 + 0.4 * roll;

export function createFarmMesh(farm: Float32Array, material: THREE.Material): FarmMesh {
  const group = new THREE.Group();
  group.name = 'greenbelt-farm';
  const kinds = Object.entries(SPECS).map(([id, spec]) => {
    const b = new Builder();
    spec.build(b);
    const mesh = new THREE.InstancedMesh(b.geometry(), material, spec.max);
    mesh.name = `greenbelt-farm-${id}`;
    mesh.setColorAt(0, new THREE.Color());
    mesh.count = 0;
    mesh.visible = false;
    group.add(mesh);
    const at: number[] = [];
    for (let k = 0; k < farm.length; k += FARM_STRIDE) if (farm[k] === Number(id)) at.push(k);
    return { spec, mesh, at };
  });
  const last = new THREE.Vector3(Infinity, 0, 0);
  const m4 = new THREE.Matrix4();
  const ex = new THREE.Vector3();
  const ey = new THREE.Vector3();
  const ez = new THREE.Vector3();
  const color = new THREE.Color();

  const matrix = (k: number, out: THREE.Matrix4): void => {
    const t = (n: number): number => farm[k + n] ?? 0;
    const co = Math.cos(t(4));
    const si = Math.sin(t(4));
    ex.set(co, t(6), -si); // 기울기만큼 민다. 벽은 곧게 선다
    ez.set(si, t(7), co);
    ey.set(0, 1, 0);
    out.makeBasis(ex, ey, ez).setPosition(t(1), t(2) - SINK, t(3));
  };
  const far = farMesh(farm, material, matrix);
  far.show(new Set());
  group.add(far.mesh);
  const place = (mesh: THREE.InstancedMesh, i: number, k: number): void => {
    matrix(k, m4);
    mesh.setMatrixAt(i, m4);
    mesh.setColorAt(i, color.setScalar(shadeOf(farm[k + 5] ?? 0)));
  };
  let hidden = new Set<number>();

  return {
    group,
    update(camera) {
      if (camera.distanceTo(last) < REFRESH) return;
      last.copy(camera);
      const next = new Set<number>();
      for (const { spec, mesh, at } of kinds) {
        const near: { k: number; d: number }[] = [];
        for (const k of at) {
          const d = Math.hypot(
            (farm[k + 1] ?? 0) - camera.x,
            (farm[k + 2] ?? 0) - camera.y,
            (farm[k + 3] ?? 0) - camera.z,
          );
          if (d < spec.range) near.push({ k, d });
        }
        near.sort((a, b) => a.d - b.d);
        mesh.count = Math.min(near.length, spec.max);
        mesh.visible = mesh.count > 0;
        if (!mesh.visible) continue;
        for (let i = 0; i < mesh.count; i++) {
          const k = near[i]?.k ?? 0;
          next.add(k);
          place(mesh, i, k);
        }
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        mesh.computeBoundingSphere();
      }
      if (next.size !== hidden.size || [...next].some((k) => !hidden.has(k))) far.show(next);
      hidden = next;
    },
    dispose() {
      far.mesh.geometry.dispose();
      far.mesh.dispose();
      for (const { mesh } of kinds) {
        mesh.geometry.dispose();
        mesh.dispose();
      }
    },
  };
}
