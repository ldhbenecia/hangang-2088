import { EMBANK_SLOPE, RIVER, type Layout } from '../city/layout';
import { LEVEE, planRiverPark } from '../infra/riverPark';
import { facing, parkBenches, parkStairs, turns, type At } from './riverPlan';
import { glow, plain } from './shapes';
import { GLYPH, Kit, METAL, glyphRects } from './streetKit';
import type { NearItem } from './streetNear';

// 한강공원의 잔 소품: 벤치, 쓰레기통, 자전거 도로 표시, 제방 계단, 매점과 운동 기구 둘레. 길과 큰 소품은 infra/riverPark.ts가 그린다
const PARK = RIVER.parkY;
const WOOD = plain(0x7a5a3a, 0.8);
const CONCRETE = plain(0x474743, 0.9);
const TREAD = plain(0x3d3d3a, 0.9);
const PAINT = plain(0xb8b8ae, 0.8);
const EDGE = plain(0xa08018, 0.8);
const RUBBER = plain(0x2c4a3a, 0.95);
const BIN = plain(0x33403c, 0.6);
const LID = plain(0x2a6a9a, 0.5);
const CRATE = plain(0x9a2a22, 0.6);
const WHITE = plain(0xc8ccca, 0.5);
const STRIP = glow(0xffdca0, 0.5);
const STEEL = plain(0x8a9094, 0.35);
const DARK = plain(0x1a1e20, 0.4);
const SEAM = plain(0x9aa2a2, 0.6);
const DOOR = glow(0xffe6c0, 0.4);
const COLD = glow(0xc8f0ff, 0.45);
const SCREEN = glow(0x40e0d0, 0.8);
const DRINKS = [0xd03a2a, 0x2a8a4a, 0xe0a020, 0x2a6ad0].map((c) => glow(c, 0.35));

const BIKE_LANE = 0.8;

export const STAIR = { w: 3, steps: 12 } as const;

const BICYCLE = [
  '...##...##.',
  '....#...#..',
  '....#####..',
  '.###.#.###.',
  '#..##.##..#',
  '#...#.#...#',
  '#..#...#..#',
  '.##.....##.',
];

// 길 위에 눕힌 글자. 로컬 -z로 달리는 사람이 바로 읽는다
function paint(K: Kit, x: number, z: number, dot: number, rows: readonly string[]): void {
  const w = (rows[0]?.length ?? 0) / 2;
  for (const [c, r, gw, gh] of glyphRects(rows))
    K.mat(x + (c + gw / 2 - w) * dot, 0.05, z + (r + gh / 2) * dot, gw * dot, gh * dot, PAINT);
}

function bikeMark(K: Kit): void {
  paint(K, 0, 0, 0.11, BICYCLE);
  paint(K, -0.24, 1.5, 0.12, GLYPH[2] ?? []);
  paint(K, 0.24, 1.5, 0.12, GLYPH[0] ?? []);
}

function bench(K: Kit, bin: boolean): void {
  K.mat(0, 0.03, 0.1, 2.6, 1.5, CONCRETE);
  for (const x of [-0.75, 0.75]) {
    K.box(x, 0, 0, 0.07, 0.42, 0.44, METAL);
    K.box(x, 0.42, 0.24, 0.05, 0.42, 0.05, METAL);
  }
  for (const z of [-0.17, 0, 0.17]) K.box(0, 0.42, z, 1.9, 0.045, 0.14, WOOD);
  for (const x of [-0.88, 0.88]) K.box(x, 0.62, 0, 0.05, 0.04, 0.42, METAL); // 팔걸이
  for (const y of [0.58, 0.74]) K.box(0, y, 0.21, 1.9, 0.11, 0.035, WOOD);
  if (!bin) return;
  for (const [x, lid] of [
    [1.75, LID],
    [2.3, METAL],
  ] as const) {
    K.box(x, 0, 0.1, 0.46, 0.8, 0.46, BIN);
    K.box(x, 0.8, 0.1, 0.5, 0.06, 0.5, lid);
  }
}

// 원점이 제방 아래 끝, 로컬 +z가 제방 위. walk: 산책로 가장자리까지 거리
function stair(K: Kit, walk: number): void {
  const run = EMBANK_SLOPE / STAIR.steps;
  const rise = -PARK / STAIR.steps;
  for (let k = 0; k < STAIR.steps; k++) {
    K.box(0, 0, (k + 0.5) * run, STAIR.w, (k + 1) * rise, run, k % 2 ? TREAD : CONCRETE);
    K.mat(0, (k + 1) * rise + 0.004, k * run + 0.03, STAIR.w, 0.05, EDGE);
  }
  for (const x of [-STAIR.w / 2 + 0.06, STAIR.w / 2 - 0.06]) {
    for (const t of [0.04, 0.5, 0.96])
      K.box(x, t * -PARK, t * EMBANK_SLOPE, 0.05, 0.95, 0.05, METAL);
    const [y0, y1] = [0.92, 0.92 - PARK];
    const h = 0.06;
    for (const n of [-1, 1] as const) {
      const [a, b] = n > 0 ? [EMBANK_SLOPE, 0] : [0, EMBANK_SLOPE];
      const at = (z: number): number => (z === 0 ? y0 : y1);
      const px = x + n * 0.025;
      K.quad(
        [px, at(a), a],
        [px, at(b), b],
        [px, at(b) + h, b],
        [px, at(a) + h, a],
        [n, 0, 0],
        METAL,
      );
    }
    K.box(x, 0.2, 0.05, 0.07, 0.05, 0.07, STRIP); // 난간 첫 기둥의 발밑등
    K.box(x, 0.2 - PARK, EMBANK_SLOPE - 0.05, 0.07, 0.05, 0.07, STRIP);
  }
  K.mat(0, 0.012, -walk / 2, STAIR.w - 0.6, walk, CONCRETE); // 산책로까지 잇는 길. 자전거 도로 아래로 지난다
  const landing = LEVEE.back + 0.3;
  K.mat(0, 0.05 - PARK, EMBANK_SLOPE + landing / 2, STAIR.w, landing, CONCRETE); // 제방 위 길까지 잇는 참
}

// 매점 몸통, 유리창, 간판, 탁자 상판은 infra/riverPark.ts가 멀리서도 그린다. m: 강 방향이 로컬 +x면 1, 아니면 -1
function kioskYard(K: Kit, m: number): void {
  K.mat(0, 0.015, -3.15, 9, 3.7, CONCRETE);
  for (const x of [-1.5, 1.5]) K.mat(x, 0.02, -3.15, 0.03, 3.7, TREAD); // 줄눈
  for (const s of [-1, 1]) {
    for (const z of [-1.27, 1.27]) K.box(s * 2.97, 0, z, 0.1, 2.7, 0.1, STEEL);
    for (const z of [-0.65, 0, 0.65]) K.box(s * 3, 0.15, z, 0.03, 2.5, 0.03, SEAM); // 골판 이음
  }
  K.box(0, 0, 0, 6.1, 0.14, 2.7, DARK);
  K.panel(0, 2.66, -1.86, 6.4, 0.04, STRIP); // 처마 밑 등
  const door = m * 2.2;
  K.box(door, 0.02, -1.32, 1.1, 1.98, 0.06, DARK);
  K.panel(door, 0.12, -1.36, 0.92, 1.76, DOOR);
  K.box(door, 0.1, -1.37, 0.04, 1.8, 0.03, DARK);
  K.box(door - m * 0.1, 0.9, -1.39, 0.03, 0.35, 0.03, STEEL);
  K.box(m * -0.6, 0, -1.62, 2.6, 0.82, 0.5, STEEL); // 라면 조리대
  K.box(m * -0.6, 0.82, -1.62, 2.7, 0.04, 0.56, DARK);
  for (const x of [-1.4, -0.6, 0.2]) {
    K.box(m * x, 0.86, -1.6, 0.4, 0.1, 0.36, DARK);
    K.post(m * x, 0.96, -1.6, 0.13, 0.15, 0.1, 8, STEEL);
    K.panel(m * x, 0.885, -1.785, 0.16, 0.05, SCREEN);
  }
  const fridge = m * 3.55;
  K.box(fridge, 0, -0.9, 0.9, 1.95, 0.7, DARK);
  K.panel(fridge, 0.25, -1.255, 0.8, 1.45, COLD);
  for (let r = 0; r < 4; r++) {
    K.panel(fridge, 0.27 + r * 0.36, -1.262, 0.8, 0.025, DARK);
    for (let k = 0; k < 6; k++)
      K.panel(
        fridge - 0.32 + k * 0.128,
        0.295 + r * 0.36,
        -1.26,
        0.07,
        0.22,
        DRINKS[(r + (k >> 1)) % 4] ?? COLD,
      );
  }
  const box = m * -3.65;
  K.box(box, 0, -1, 1, 0.85, 0.62, WHITE); // 아이스크림 냉동고
  K.box(box, 0.85, -1, 1.04, 0.05, 0.66, LID);
  K.panel(box, 0.55, -1.315, 0.9, 0.18, STRIP);
  K.box(m * -3.2, 0.3, 0.6, 0.34, 0.6, 0.85, SEAM); // 실외기
  K.box(m * -1.6, 2.85, 0.3, 1.1, 0.5, 0.8, SEAM);
  K.post(m * 1.6, 2.85, 0.5, 0.12, 0.12, 0.8, 8, STEEL);
  for (const x of [-2, 0, 2]) {
    for (const s of [-1, 1]) K.post(x + s * 0.32, 0, -3.4 + s * 0.66, 0.15, 0.19, 0.44, 8, CRATE);
    if (x === 0) continue; // 가운데 파라솔은 간판 글자를 가린다
    K.post(x, 0.78, -3.4, 0.025, 0.025, 1.25, 4, METAL);
    K.post(x, 1.95, -3.4, 1.15, 0.05, 0.34, 8, x < 0 ? WHITE : CRATE); // 파라솔
    K.post(x, 0, -3.4, 0.26, 0.22, 0.09, 8, DARK);
  }
  for (const [x, lid] of [
    [-4.9, LID],
    [-5.42, METAL],
  ] as const) {
    K.box(m * x, 0, -1, 0.46, 0.85, 0.46, BIN);
    K.box(m * x, 0.85, -1, 0.5, 0.06, 0.5, lid);
  }
}

function gymYard(K: Kit): void {
  K.mat(0.2, 0.015, 0, 9, 4, RUBBER);
  for (const [w, z] of [
    [9, -1.97],
    [9, 1.97],
  ] as const)
    K.mat(0.2, 0.02, z, w, 0.08, PAINT);
  K.box(-4, 0, 1.4, 0.07, 1.9, 0.07, METAL);
  K.box(-4, 1.1, 1.36, 0.9, 0.7, 0.04, WHITE); // 안내판
  K.box(-4, 1.62, 1.335, 0.78, 0.1, 0.01, LID, 'front');
  for (let i = 0; i < 4; i++)
    K.box(-4, 1.2 + i * 0.09, 1.335, 0.7 - (i % 2) * 0.2, 0.03, 0.01, BIN, 'front');
}

function lampFoot(K: Kit): void {
  K.box(0, 0, 0, 0.5, 0.06, 0.5, CONCRETE);
  K.box(0, 0.06, 0, 0.24, 0.34, 0.24, METAL);
  K.box(0, 3.95, 0, 0.18, 0.3, 0.18, METAL);
}

export function riverDetails(L: Layout): NearItem[] {
  const plan = planRiverPark(L);
  const out: NearItem[] = [];
  const add = (p: At, yaw: number, emit: (K: Kit) => void): void => {
    const spot = { x: p.x, y: PARK, z: p.z, yaw };
    out.push({ ...spot, emit: (g) => emit(new Kit(g, spot)) });
  };
  for (const path of plan.paths) {
    if (path.kind !== 'bike') continue;
    turns(path.pts).forEach(({ p, out: o }, i) => {
      if (i % 7 !== 3) return;
      for (const s of [-1, 1]) {
        const at = { x: p.x + o.x * s * BIKE_LANE, z: p.z + o.z * s * BIKE_LANE };
        add(at, facing({ x: -o.z * s, z: o.x * s }), bikeMark); // 오른쪽 통행
      }
    });
  }
  for (const b of parkBenches(L)) add(b, b.yaw, (K) => bench(K, b.bins));
  for (const s of parkStairs(L)) add(s, s.yaw, (K) => stair(K, s.walk));
  for (const i of plan.items) {
    const yaw = facing({ x: i.out[0], z: i.out[2] });
    const m = i.along[0] * Math.cos(yaw) - i.along[2] * Math.sin(yaw) > 0 ? 1 : -1;
    const at = { x: i.p[0], z: i.p[2] };
    if (i.kind === 'kiosk') add(at, yaw, (K) => kioskYard(K, m));
    else if (i.kind === 'gym') add(at, yaw, gymYard);
    else if (i.kind === 'lamp') add(at, yaw, lampFoot);
  }
  return out;
}
