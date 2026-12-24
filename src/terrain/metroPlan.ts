// 수도권 원경: 가까운 능선(near)과 중간 능선(mid) 사이에 서는 근교 도시 실루엣. 지도 밖이라 layout을 거치지 않고
// 능선 반지름과 실제 방위로 놓는다. 순수 함수라 워커와 테스트에서 같은 결과를 낸다.
import type { Ridge } from '../city/layout';
import { createRng } from '../core/random';
import { ridgeProfile } from './shape';

type MetroLit = 0 | 1; // 0 불 없음, 1 창 불빛. 글자와 조명선(MetroGlyph)은 통째로 빛난다

interface MetroCluster {
  name: string;
  bearing: number; // 나침 방위(도), 0 = 북(-Z)
  spread: number; // 방위 폭(도)
  depth: number; // 반지름 방향 폭(m)
  t: number; // near(0)..mid(1) 사이 위치
  fog: number; // 능선 aFog와 같은 뜻: 지평선 색으로 섞는 비율
  count: number;
  height: readonly [number, number];
  width: readonly [number, number];
  kind: 'tower' | 'apartment' | 'office';
  sign?: readonly string[]; // 가장 높은 동부터 옥상 글자
}

// 방위는 서울 도심에서 본 실제 방향. 가까운 능선이 낮은 틈 뒤에 둔다(SEOUL.md 원경)
export const METRO_CLUSTERS: readonly MetroCluster[] = [
  {
    name: 'pangyo',
    bearing: 146,
    spread: 7,
    depth: 420,
    t: 0.4,
    fog: 0.42,
    count: 60,
    height: [45, 170],
    width: [16, 32],
    kind: 'office',
    sign: ['KAKAO', 'NAVER'],
  },
  {
    name: 'gwacheon',
    bearing: 176,
    spread: 5,
    depth: 200,
    t: 0.3,
    fog: 0.42,
    count: 40,
    height: [45, 115],
    width: [14, 24],
    kind: 'apartment',
  },
  {
    name: 'anyang',
    bearing: 218,
    spread: 6,
    depth: 260,
    t: 0.6,
    fog: 0.52,
    count: 56,
    height: [60, 155],
    width: [14, 26],
    kind: 'apartment',
  },
  {
    name: 'songdo',
    bearing: 250,
    spread: 5,
    depth: 300,
    t: 0.75,
    fog: 0.6,
    count: 36,
    height: [90, 300],
    width: [14, 28],
    kind: 'tower',
  },
  {
    name: 'ilsan',
    bearing: 306,
    spread: 8,
    depth: 260,
    t: 0.55,
    fog: 0.5,
    count: 70,
    height: [55, 135],
    width: [14, 24],
    kind: 'apartment',
  },
  {
    name: 'hanam',
    bearing: 112,
    spread: 6,
    depth: 220,
    t: 0.4,
    fog: 0.45,
    count: 56,
    height: [60, 145],
    width: [14, 24],
    kind: 'apartment',
  },
];

export const INCHEON_BRIDGE = {
  bearing: 258,
  t: 0.85,
  fog: 0.64,
  height: 238, // 인천대교 주탑 실제 높이
  span: 300, // 주탑 사이(화면용, 실제 800 m)
} as const;

interface MetroBox {
  x: number;
  z: number;
  w: number; // 중심을 향한 면의 폭
  d: number;
  h: number;
  rotY: number;
  fog: number;
  lit: MetroLit;
  shade: number; // 낮 실루엣 밝기(지평선 색 배율), 능선은 0.28
}

interface MetroGlyph {
  x: number;
  z: number;
  y: number;
  w: number;
  h: number;
  rotY: number;
  fog: number;
  color: number; // sRGB hex
}

// near와 mid 능선 사이를 메우는 땅(고리). 없으면 높은 카메라가 앞 능선 너머로 보는 틈이 연무뿐이라 동이 떠 보인다
interface MetroGround {
  r0: number;
  r1: number;
  fog0: number; // 안쪽 가장자리 aFog
  fog1: number;
}

interface MetroPlan {
  boxes: MetroBox[];
  glyphs: MetroGlyph[];
  ground: MetroGround | null;
}

const HAZE_DEPTH = 0.12;

const bearingAngle = (deg: number): number => ((deg - 90) * Math.PI) / 180; // ridgeProfile의 atan2(z, x)

// 5×7 픽셀 글자: 행마다 5비트, 위에서 아래로
const FONT: Readonly<Record<string, readonly number[]>> = {
  K: [0b10001, 0b10010, 0b10100, 0b11000, 0b10100, 0b10010, 0b10001],
  A: [0b01110, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b10001],
  O: [0b01110, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110],
  N: [0b10001, 0b11001, 0b10101, 0b10011, 0b10001, 0b10001, 0b10001],
  V: [0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01010, 0b00100],
  E: [0b11111, 0b10000, 0b10000, 0b11110, 0b10000, 0b10000, 0b11111],
  R: [0b11110, 0b10001, 0b10001, 0b11110, 0b10100, 0b10010, 0b10001],
};

const SIGN_COLORS: Readonly<Record<string, number>> = {
  KAKAO: 0xffd23c,
  NAVER: 0x2ee07a,
};

const SIGN_PIXEL = 2.6; // m, 글자 높이 7픽셀 = 18 m
const SIGN_LIFT = 4; // 옥상 위 간격(m)

// 같은 행에서 이어진 픽셀은 사각형 하나로 합친다
export function signRuns(text: string): { col: number; row: number; len: number }[] {
  const runs: { col: number; row: number; len: number }[] = [];
  let x0 = 0;
  for (const ch of text) {
    const rows = FONT[ch];
    if (rows) {
      rows.forEach((bits, row) => {
        let c = 0;
        while (c < 5) {
          if ((bits >> (4 - c)) & 1) {
            let len = 1;
            while (c + len < 5 && (bits >> (4 - c - len)) & 1) len++;
            runs.push({ col: x0 + c, row, len });
            c += len;
          } else c++;
        }
      });
    }
    x0 += 6;
  }
  return runs;
}

const signWidth = (text: string): number => (text.length * 6 - 1) * SIGN_PIXEL;

function placeSign(text: string, top: MetroBox, out: MetroGlyph[]): void {
  const color = SIGN_COLORS[text] ?? 0xffffff;
  const W = signWidth(text);
  // 도심에서 바깥을 볼 때 오른쪽 방향. 로컬 +X(cos, -sin)는 왼쪽이라 뒤집는다
  const ux = -Math.cos(top.rotY);
  const uz = Math.sin(top.rotY);
  const nx = -top.x / Math.hypot(top.x, top.z);
  const nz = -top.z / Math.hypot(top.x, top.z);
  const front = top.d / 2 - 2; // 중심 쪽 벽 바로 안쪽 옥상 위
  for (const r of signRuns(text)) {
    const along = -W / 2 + (r.col + r.len / 2) * SIGN_PIXEL;
    out.push({
      x: top.x + ux * along + nx * front,
      z: top.z + uz * along + nz * front,
      y: top.h + SIGN_LIFT + (6.5 - r.row) * SIGN_PIXEL,
      w: r.len * SIGN_PIXEL,
      h: SIGN_PIXEL,
      rotY: top.rotY,
      fog: top.fog,
      color,
    });
  }
}

// near, mid 능선이 있어야 한다. 없으면 빈 계획
export function planMetro(ridges: readonly Ridge[], seed = 7307): MetroPlan {
  const near = ridges.find((r) => r.id === 'ridge-near');
  const mid = ridges.find((r) => r.id === 'ridge-mid');
  const boxes: MetroBox[] = [];
  const glyphs: MetroGlyph[] = [];
  if (!near || !mid) return { boxes, glyphs, ground: null };
  const rng = createRng(seed);
  // 능선(0.28)보다 어둡게: 안개를 섞어도 뒤 mid 능선과 하늘보다 진해 불투명한 건물로 읽힌다
  const shadeOf = (kind: MetroCluster['kind']): number =>
    (kind === 'office' ? 0.17 : kind === 'tower' ? 0.16 : 0.15) * rng.range(0.7, 1.3);

  for (const c of METRO_CLUSTERS) {
    const r0 = near.radius + (mid.radius - near.radius) * c.t;
    const mine: MetroBox[] = [];
    for (let i = 0; i < c.count; i++) {
      const side = rng.range(-1, 1) * Math.sqrt(rng.next()); // 가운데가 빽빽하고 가장자리로 성기다
      const a = bearingAngle(c.bearing + side * c.spread);
      const back = rng.range(-1, 1);
      const r = r0 + (back * c.depth) / 2;
      // 앞 능선에 다 가리지 않게: 능선이 가리는 높이(원점에서 본 근사) 위로 최소 20 m
      const hidden = (ridgeProfile(near, a) * r) / near.radius;
      const crown = Math.exp(-3 * side * side); // 가장자리로 갈수록 낮아진다. 높이가 고르면 성벽처럼 보인다
      const tall = crown * rng.next() ** 1.6; // 낮은 동이 많고 높은 탑은 드물게
      const h = Math.max(
        c.height[0] + (c.height[1] - c.height[0]) * tall,
        hidden + 20 + 60 * crown * rng.next() ** 2,
      );
      const w = rng.range(c.width[0], c.width[1]);
      const d = c.kind === 'apartment' ? rng.range(12, 16) : rng.range(c.width[0], c.width[1]);
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      mine.push({
        x,
        z,
        w,
        d,
        h,
        rotY: Math.atan2(x, z), // 로컬 +Z(깊이 축)가 바깥, 넓은 면이 도심을 본다
        fog: c.fog + HAZE_DEPTH * back, // 뒤쪽 동이 더 옅어 앞뒤로 갈린다
        lit: 1,
        shade: shadeOf(c.kind),
      });
    }
    mine.sort((p, q) => q.h - p.h);
    const used: MetroBox[] = [];
    c.sign?.forEach((text) => {
      // 도심에서 볼 때 앞 글자와 겹치지 않게 방위가 충분히 떨어진 가장 높은 동
      const clear = (b: MetroBox): boolean =>
        used.every((u) => {
          const gap = Math.abs(Math.atan2(b.z, b.x) - Math.atan2(u.z, u.x)) * Math.hypot(b.x, b.z);
          return gap > (signWidth(text) + u.w) / 2 + 12;
        });
      const top = mine.find((b) => !used.includes(b) && clear(b));
      if (!top) return;
      used.push(top);
      top.w = Math.max(top.w, signWidth(text) + 8);
      top.d = Math.max(top.d, 30);
      placeSign(text, top, glyphs);
    });
    boxes.push(...mine);
  }

  const b = INCHEON_BRIDGE;
  const ra = near.radius + (mid.radius - near.radius) * b.t;
  const a = bearingAngle(b.bearing);
  const cx = Math.cos(a) * ra;
  const cz = Math.sin(a) * ra;
  const rotY = Math.atan2(cx, cz);
  const ux = Math.cos(rotY);
  const uz = -Math.sin(rotY);
  const nx = -cx / ra;
  const nz = -cz / ra;
  for (const s of [-1, 1]) {
    for (const leg of [-1, 1]) {
      const off = s * (b.span / 2) + leg * 9;
      const x = cx + ux * off;
      const z = cz + uz * off;
      boxes.push({ x, z, w: 6, d: 10, h: b.height, rotY, fog: b.fog, lit: 0, shade: 0.42 });
      // 주탑 앞면을 따라 오르는 조명선과 꼭대기 항공 경고등
      const fx = x + nx * 5.5;
      const fz = z + nz * 5.5;
      const strip = { x: fx, z: fz, rotY, fog: b.fog };
      glyphs.push({ ...strip, y: b.height / 2, w: 1.6, h: b.height - 8, color: 0xffe2b4 });
      glyphs.push({ ...strip, y: b.height + 2, w: 4, h: 4, color: 0xff2a3a });
    }
  }
  const ground = { r0: near.radius + 5, r1: mid.radius - 5, fog0: near.fog + 0.05, fog1: mid.fog };
  return { boxes, glyphs, ground };
}

const GROUND_SEGMENTS = 128;
const GROUND_TRIANGLES = GROUND_SEGMENTS * 2;
const BOX_TRIANGLES = 10; // 옆면 4 + 지붕 1, 바닥 없음
const GLYPH_TRIANGLES = 2;

export function metroTriangles(plan: MetroPlan): number {
  return (
    plan.boxes.length * BOX_TRIANGLES +
    plan.glyphs.length * GLYPH_TRIANGLES +
    (plan.ground ? GROUND_TRIANGLES : 0)
  );
}

interface MetroArrays {
  position: Float32Array;
  color: Float32Array;
  fog: Float32Array;
  top: Float32Array;
  metro: Float32Array; // x 낮 밝기, y 불빛 종류(MetroLit), z 창 격자용 가로 좌표(m)
  index: Uint32Array;
}

const NIGHT_BODY = [0.024, 0.07, 0.075] as const; // sRGB, 능선 mid보다 조금 어둡게
const GROUND_SHADE = 0.16; // 낮 땅 밝기: 능선(0.28)보다 어둡게
const GROUND_Y = 0; // m

const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const linearRgb = (r: number, g: number, b: number): [number, number, number] => [
  toLinear(r),
  toLinear(g),
  toLinear(b),
];

// ridges.ts의 능선 셰이더 속성과 같은 배치로 쓴다
export function buildMetroArrays(plan: MetroPlan): MetroArrays {
  const ng = plan.ground ? GROUND_SEGMENTS : 0;
  const nv = plan.boxes.length * 20 + plan.glyphs.length * 4 + ng * 4;
  const ni = plan.boxes.length * 30 + plan.glyphs.length * 6 + ng * 6;
  const position = new Float32Array(nv * 3);
  const color = new Float32Array(nv * 3);
  const fog = new Float32Array(nv);
  const top = new Float32Array(nv);
  const metro = new Float32Array(nv * 3);
  const index = new Uint32Array(ni);
  const body = linearRgb(...NIGHT_BODY); // 능선 정점색처럼 선형
  let v = 0;
  let ii = 0;
  const quad = (
    p: readonly (readonly [number, number, number])[],
    u: readonly number[],
    tops: readonly number[],
    rgb: readonly [number, number, number],
    f: number | readonly number[],
    shade: number,
    lit: number,
  ): void => {
    for (let k = 0; k < 4; k++) {
      const q = p[k] as readonly [number, number, number];
      position.set(q, v * 3);
      color.set(rgb, v * 3);
      fog[v] = typeof f === 'number' ? f : (f[k] ?? 0);
      top[v] = tops[k] ?? 1;
      metro.set([shade, lit, u[k] ?? 0], v * 3);
      v++;
    }
    const b = v - 4;
    index.set([b, b + 1, b + 2, b, b + 2, b + 3], ii);
    ii += 6;
  };

  for (const bx of plan.boxes) {
    const c = Math.cos(bx.rotY);
    const s = Math.sin(bx.rotY);
    const at = (lx: number, y: number, lz: number): [number, number, number] => [
      bx.x + lx * c + lz * s,
      y,
      bx.z - lx * s + lz * c,
    ];
    const hw = bx.w / 2;
    const hd = bx.d / 2;
    const corners: [number, number][] = [
      [-hw, -hd],
      [hw, -hd],
      [hw, hd],
      [-hw, hd],
    ];
    let u0 = bx.x * 0.37 + bx.z * 0.61; // 동마다 창 격자를 어긋나게
    const base = -50; // 능선 baseY와 같게: 앞 능선 아래로 묻힌다
    const sideTop = [1, 1, 1, 1]; // 밑동 연무를 얹지 않는다: 얹으면 앞 능선 위로 드러난 밑동이 지평선 색에 녹아 동이 떠 보인다
    for (let k = 0; k < 4; k++) {
      const [ax, az] = corners[k] as [number, number];
      const [bx2, bz2] = corners[(k + 1) % 4] as [number, number];
      const len = Math.hypot(bx2 - ax, bz2 - az);
      quad(
        [at(ax, base, az), at(bx2, base, bz2), at(bx2, bx.h, bz2), at(ax, bx.h, az)],
        [u0, u0 + len, u0 + len, u0],
        sideTop,
        body,
        bx.fog,
        bx.shade * (k === 0 ? 1.12 : 1),
        bx.lit,
      );
      u0 += len;
    }
    quad(
      corners.map(([lx, lz]) => at(lx, bx.h, lz)),
      [0, 0, 0, 0],
      [1, 1, 1, 1],
      body,
      bx.fog,
      bx.shade * 1.2,
      0,
    );
  }

  const gr = plan.ground;
  for (let k = 0; gr && k < GROUND_SEGMENTS; k++) {
    const t0 = (k / GROUND_SEGMENTS) * Math.PI * 2;
    const t1 = ((k + 1) / GROUND_SEGMENTS) * Math.PI * 2;
    const at = (a: number, r: number): [number, number, number] => [
      Math.cos(a) * r,
      GROUND_Y,
      Math.sin(a) * r,
    ];
    quad(
      [at(t0, gr.r0), at(t0, gr.r1), at(t1, gr.r1), at(t1, gr.r0)],
      [0, 0, 0, 0],
      [1, 1, 1, 1],
      body,
      [gr.fog0, gr.fog1, gr.fog1, gr.fog0],
      GROUND_SHADE,
      0,
    );
  }

  for (const g of plan.glyphs) {
    const c = Math.cos(g.rotY);
    const s = Math.sin(g.rotY);
    const hw = g.w / 2;
    const hh = g.h / 2;
    const at = (lx: number, y: number): [number, number, number] => [g.x + lx * c, y, g.z - lx * s];
    const rgb = linearRgb(
      ((g.color >> 16) & 255) / 255,
      ((g.color >> 8) & 255) / 255,
      (g.color & 255) / 255,
    );
    quad(
      [at(-hw, g.y - hh), at(hw, g.y - hh), at(hw, g.y + hh), at(-hw, g.y + hh)],
      [0, 0, 0, 0],
      [1, 1, 1, 1],
      rgb,
      g.fog,
      0.3,
      2,
    );
  }
  return { position, color, fog, top, metro, index };
}
