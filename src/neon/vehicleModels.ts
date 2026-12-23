import * as THREE from 'three';

export interface Station {
  x: number; // m, 앞이 +x
  w: number; // 단면 폭 비율
  h: number; // 단면 높이 비율
  lift: number; // 바닥을 들어 올리는 비율(끝을 둥글게)
}

export const LITE = {
  none: 0,
  head: 1, // 앞 LED 띠
  tail: 2, // 뒤 LED 띠
  patrolRed: 3, // 순찰차 경광등, 파랑과 번갈아
  patrolBlue: 4,
  beacon: 5, // 청소차 호박색 회전등
  sensor: 6, // 로보택시 지붕 라이다, 화물 포드 옆 표시
  pad: 7, // 배달 밴 지붕 드론 착륙판
  tire: 8, // 여기부터는 빛나지 않는다
  hub: 9,
  shadow: 10, // 차 밑 그늘, aGlass가 짙기
  pane: 11, // 여기부터는 aWheel.xy를 무늬 좌표로 쓴다. 창틀과 승객이 있는 유리(x는 창 칸 수)
  door: 12, // 두 짝 유리문(x는 -1~1)
  sign: 13, // 노선 번호판(x는 높이의 배수)
  rib: 14, // 골 진 화물칸(x는 m)
  hazard: 15, // 빗금 띠(x는 높이의 배수)
  seam: 16, // 문짝 이음선(x는 -1~1)
} as const;

type Section = readonly (readonly [number, number])[];

export interface Panel {
  face: 'front' | 'back' | 'left' | 'right'; // right가 인도 쪽(+z)
  at: number; // m, 차 가운데에서 면까지
  c: number; // m, 면 위 가운데 자리(앞뒤 면은 z, 옆면은 x)
  w: number;
  y0: number;
  y1: number;
  kind: number; // LITE, none이면 통유리
}

export interface HullSpec {
  len: number;
  wid: number;
  hgt: number;
  base: number; // 바닥 높이 m
  z?: number;
  stations: readonly Station[];
  glass: readonly number[]; // 유리인 단면 변(SECTION 인덱스)
  glassFrom?: number; // 유리가 시작하는 스테이션 칸
  glassTo?: number;
  lite?: number; // LITE, 면 전체가 빛나는 부품
  section?: Section; // 없으면 위가 좁은 SECTION
  pane?: number; // m, 유리를 나누는 창 칸 길이
  ribs?: readonly number[]; // 골 진 단면 변
}

export interface CarModel {
  name: 'pod' | 'taxi' | 'van' | 'shuttle' | 'bus' | 'double' | 'cargo' | 'patrol' | 'sweeper';
  share: number; // 100칸 중 몫
  hulls: readonly HullSpec[]; // 첫째가 차체, 나머지는 부품
  lightY: number; // 라이트 바 높이 m
  livery?: 'patrol' | 'sweeper'; // 무작위 도색 대신
  wheels: { x: readonly number[]; r: number }; // m, 차축 자리와 바퀴 반지름
  panels?: readonly Panel[]; // 가까운 단계에만 붙는 면
}

// 단면 (z/폭, y/높이), 오른쪽 아래부터 반시계. 변 k는 점 k→k+1
const SECTION: Section = [
  [0.42, 0],
  [0.5, 0.2],
  [0.5, 0.52],
  [0.36, 1],
  [-0.36, 1],
  [-0.5, 0.52],
  [-0.5, 0.2],
  [-0.42, 0],
];
const SIDE_GLASS = [2, 4];

// 옆면이 곧은 차체. levels는 벽을 나누는 높이 비율이고, 변 k의 맞은편은 2 * levels.length + 2 - k다
const upright = (...levels: number[]): Section => {
  const right: [number, number][] = [
    [0.46, 0],
    ...levels.map((y): [number, number] => [0.5, y]),
    [0.43, 1],
  ];
  return [...right, ...right.map(([z, y]): [number, number] => [-z, y]).reverse()];
};
const BUS_WALL = upright(0.06, 0.4, 0.86);
const BUS_GLASS = [2, 6];
const DOUBLE_WALL = upright(0.05, 0.22, 0.45, 0.58, 0.9);
const DOUBLE_GLASS = [2, 4, 8, 10];
const CARGO_WALL = upright(0.08, 0.94);
const CARGO_RIBS = [1, 5];

const doors = (at: number, w: number, y0: number, y1: number, ...xs: number[]): Panel[] =>
  xs.map((c) => ({ face: 'right', at, c, w, y0, y1, kind: LITE.door }));
const both = (p: Omit<Panel, 'face'>): Panel[] => [
  { ...p, face: 'left' },
  { ...p, face: 'right' },
];

const ends = (half: number, cap: number, w: number, h: number, lift: number): Station[] => [
  { x: -half, w, h, lift },
  { x: -half + cap, w: 1, h: 1, lift: 0 },
  { x: half - cap, w: 1, h: 1, lift: 0 },
  { x: half, w, h, lift },
];

// 모서리를 깎은 상자 부품(28 삼각형)
const box = (
  x0: number,
  x1: number,
  wid: number,
  hgt: number,
  base: number,
  o: {
    z?: number;
    lite?: number;
    glass?: readonly number[];
    section?: Section;
    ribs?: readonly number[];
  } = {},
): HullSpec => ({
  len: x1 - x0,
  wid,
  hgt,
  base,
  ...(o.z !== undefined ? { z: o.z } : {}),
  ...(o.lite ? { lite: o.lite } : {}),
  ...(o.section ? { section: o.section } : {}),
  ...(o.ribs ? { ribs: o.ribs } : {}),
  stations: [
    { x: x0, w: 1, h: 1, lift: 0 },
    { x: x1, w: 1, h: 1, lift: 0 },
  ],
  glass: o.glass ?? [],
});

// 앞뒤 끝에 붙는 얇은 LED 띠
const strips = (front: number, back: number, wid: number, y: number): HullSpec[] => [
  box(front - 0.02, front + 0.03, wid, 0.07, y, { lite: LITE.head }),
  box(back - 0.03, back + 0.02, wid, 0.07, y, { lite: LITE.tail }),
];

const POD: HullSpec = {
  len: 4.4,
  wid: 1.9,
  hgt: 1.35,
  base: 0.22,
  stations: [
    { x: -2.2, w: 0.74, h: 0.55, lift: 0.25 },
    { x: -1.4, w: 1, h: 1, lift: 0 },
    { x: 1.4, w: 1, h: 1, lift: 0 },
    { x: 2.2, w: 0.74, h: 0.55, lift: 0.25 },
  ],
  glass: SIDE_GLASS,
  pane: 1.4,
};

export const CAR_MODELS: readonly CarModel[] = [
  {
    name: 'pod', // 운전석 없는 로보택시 포드: 앞뒤가 거의 같다
    share: 26,
    lightY: 0.75,
    wheels: { x: [1.25, -1.25], r: 0.34 },
    hulls: [POD, ...strips(2.2, -2.2, 1.2, 0.8)],
  },
  {
    name: 'taxi', // 지붕 라이다를 단 호출형 로보택시
    share: 18,
    lightY: 0.75,
    wheels: { x: [1.25, -1.25], r: 0.34 },
    hulls: [
      POD,
      ...strips(2.2, -2.2, 1.2, 0.8),
      box(-0.28, 0.28, 0.56, 0.16, 1.57, { lite: LITE.sensor }),
    ],
  },
  {
    name: 'van', // 배송 로봇 밴: 짧은 앞머리, 창 없는 화물칸, 지붕 드론 착륙판
    share: 10,
    lightY: 0.8,
    wheels: { x: [1.65, -1.7], r: 0.38 },
    hulls: [
      {
        len: 5.4,
        wid: 2,
        hgt: 2.15,
        base: 0.25,
        stations: [
          { x: -2.7, w: 1, h: 1, lift: 0 },
          { x: 1.5, w: 1, h: 1, lift: 0 },
          { x: 2.3, w: 0.95, h: 0.72, lift: 0.05 },
          { x: 2.7, w: 0.8, h: 0.42, lift: 0.14 },
        ],
        glass: [2, 3, 4],
        glassFrom: 1,
        glassTo: 2,
      },
      ...strips(2.7, -2.7, 1.4, 0.85),
      box(-2.45, 0.95, 1.7, 0.06, 2.4),
      box(-1.25, -0.25, 1.1, 0.02, 2.46, { lite: LITE.pad }),
    ],
    panels: [
      { face: 'back', at: 2.71, c: 0, w: 1.3, y0: 1, y1: 2.2, kind: LITE.seam },
      ...both({ at: 1.01, c: -0.55, w: 1.7, y0: 0.72, y1: 1.34, kind: LITE.seam }),
    ],
  },
  {
    name: 'shuttle', // 무인 셔틀: 높은 상자, 넓은 유리
    share: 18,
    lightY: 0.85,
    wheels: { x: [1.6, -1.6], r: 0.36 },
    hulls: [
      {
        len: 5,
        wid: 2.1,
        hgt: 2.35,
        base: 0.22,
        stations: ends(2.5, 0.25, 0.9, 0.9, 0.05),
        section: BUS_WALL,
        glass: BUS_GLASS,
        pane: 1.1,
      },
      ...strips(2.5, -2.5, 1.6, 0.9),
    ],
    panels: [
      ...doors(1.06, 1.3, 0.36, 2.3, 0),
      { face: 'front', at: 2.51, c: 0, w: 1.7, y0: 1.08, y1: 1.98, kind: LITE.none },
      { face: 'back', at: 2.51, c: 0, w: 1.7, y0: 1.08, y1: 1.98, kind: LITE.none },
      { face: 'front', at: 2.52, c: 0, w: 1.1, y0: 2.02, y1: 2.22, kind: LITE.sign },
    ],
  },
  {
    name: 'bus',
    share: 8,
    lightY: 0.9,
    wheels: { x: [3.6, -3.1], r: 0.5 },
    hulls: [
      {
        len: 11,
        wid: 2.5,
        hgt: 3,
        base: 0.3,
        stations: ends(5.5, 0.25, 0.92, 0.93, 0.04),
        section: BUS_WALL,
        glass: BUS_GLASS,
        pane: 1.4,
      },
      ...strips(5.5, -5.5, 2, 1),
    ],
    panels: [
      ...doors(1.26, 1.25, 0.42, 2.8, 4.6, 0.2),
      { face: 'front', at: 5.51, c: 0, w: 2, y0: 1.25, y1: 2.6, kind: LITE.none },
      { face: 'front', at: 5.51, c: 0, w: 1.7, y0: 2.66, y1: 2.96, kind: LITE.sign },
      { face: 'back', at: 5.51, c: 0, w: 1.8, y0: 1.7, y1: 2.55, kind: LITE.none },
      { face: 'back', at: 5.51, c: 0, w: 1.4, y0: 2.64, y1: 2.9, kind: LITE.sign },
      { face: 'right', at: 1.265, c: 3, w: 1.3, y0: 2.5, y1: 2.76, kind: LITE.sign },
    ],
  },
  {
    name: 'double', // 2층 버스: 두 층 사이 옆면에 띠 조명
    share: 4,
    lightY: 0.9,
    wheels: { x: [3.6, -2.6, -3.8], r: 0.5 },
    hulls: [
      {
        len: 11,
        wid: 2.55,
        hgt: 4.1,
        base: 0.3,
        stations: ends(5.5, 0.3, 0.93, 0.95, 0.03),
        section: DOUBLE_WALL,
        glass: DOUBLE_GLASS,
        pane: 1.4,
      },
      ...strips(5.5, -5.5, 2, 1),
      box(-5.1, 5.1, 0.04, 0.06, 2.3, { z: 1.29, lite: LITE.sensor }),
      box(-5.1, 5.1, 0.04, 0.06, 2.3, { z: -1.29, lite: LITE.sensor }),
    ],
    panels: [
      ...doors(1.285, 1.25, 0.42, 2.2, 4.6, 0.2),
      { face: 'front', at: 5.51, c: 0, w: 2, y0: 1.2, y1: 2.2, kind: LITE.none },
      { face: 'front', at: 5.51, c: 0, w: 1.7, y0: 2.3, y1: 2.6, kind: LITE.sign },
      { face: 'front', at: 5.51, c: 0, w: 2, y0: 2.7, y1: 3.85, kind: LITE.none },
      { face: 'back', at: 5.51, c: 0, w: 1.4, y0: 2.3, y1: 2.56, kind: LITE.sign },
      { face: 'back', at: 5.51, c: 0, w: 1.9, y0: 2.75, y1: 3.75, kind: LITE.none },
    ],
  },
  {
    name: 'cargo', // 무인 화물 포드 세 칸 열차
    share: 10,
    lightY: 0.7,
    wheels: { x: [3.6, 0, -3.4], r: 0.36 },
    hulls: [
      {
        len: 3.2,
        wid: 1.9,
        hgt: 1.5,
        base: 0.28,
        stations: [
          { x: 1.8, w: 1, h: 1, lift: 0 },
          { x: 4.3, w: 1, h: 1, lift: 0 },
          { x: 5, w: 0.8, h: 0.6, lift: 0.1 },
        ],
        glass: [2, 3, 4],
        glassFrom: 1,
        glassTo: 2,
      },
      box(-1.6, 1.6, 1.9, 1.5, 0.28, { section: CARGO_WALL, ribs: CARGO_RIBS }),
      box(-5, -1.8, 1.9, 1.5, 0.28, { section: CARGO_WALL, ribs: CARGO_RIBS }),
      box(1.6, 1.8, 0.5, 0.25, 0.45),
      box(-1.8, -1.6, 0.5, 0.25, 0.45),
      ...strips(5, -5, 1.3, 0.75),
    ],
    panels: [
      { face: 'back', at: 5.01, c: 0, w: 1.6, y0: 0.9, y1: 1.68, kind: LITE.seam },
      { face: 'back', at: 5.01, c: 0, w: 1.6, y0: 0.42, y1: 0.6, kind: LITE.hazard },
    ],
  },
  {
    name: 'patrol', // 무인 순찰차: 지붕 경광등
    share: 3,
    lightY: 0.72,
    wheels: { x: [1.45, -1.45], r: 0.35 },
    livery: 'patrol',
    hulls: [
      {
        len: 4.8,
        wid: 1.95,
        hgt: 1.42,
        base: 0.2,
        stations: [
          { x: -2.4, w: 0.8, h: 0.6, lift: 0.2 },
          { x: -1.5, w: 1, h: 1, lift: 0 },
          { x: 1.3, w: 1, h: 1, lift: 0 },
          { x: 2.4, w: 0.78, h: 0.5, lift: 0.25 },
        ],
        glass: SIDE_GLASS,
        pane: 1.4,
      },
      ...strips(2.4, -2.4, 1.3, 0.78),
      box(-0.2, 0.2, 0.55, 0.12, 1.62, { z: -0.3, lite: LITE.patrolRed }),
      box(-0.2, 0.2, 0.55, 0.12, 1.62, { z: 0.3, lite: LITE.patrolBlue }),
    ],
  },
  {
    name: 'sweeper', // 무인 청소차: 앞 솔과 호박색 회전등
    share: 3,
    lightY: 0.85,
    wheels: { x: [1.35, -1.75], r: 0.4 },
    livery: 'sweeper',
    hulls: [
      {
        len: 5.4,
        wid: 2.1,
        hgt: 2.2,
        base: 0.3,
        stations: [
          { x: -2.7, w: 1, h: 1, lift: 0 },
          { x: 1.6, w: 1, h: 1, lift: 0 },
          { x: 1.9, w: 0.96, h: 0.98, lift: 0.02 },
          { x: 2.7, w: 0.9, h: 0.62, lift: 0.08 },
        ],
        glass: [2, 3, 4],
        glassFrom: 2,
        glassTo: 3,
      },
      ...strips(2.7, -2.7, 1.5, 0.95),
      box(2.0, 2.9, 2.3, 0.35, 0.05),
      box(-0.22, 0.22, 0.44, 0.18, 2.5, { lite: LITE.beacon }),
    ],
    panels: [
      ...both({ at: 1.06, c: -0.25, w: 3.2, y0: 0.95, y1: 1.2, kind: LITE.hazard }),
      { face: 'back', at: 2.71, c: 0, w: 1.7, y0: 0.62, y1: 0.87, kind: LITE.hazard },
      { face: 'back', at: 2.71, c: 0, w: 1.3, y0: 1.15, y1: 2.2, kind: LITE.seam },
    ],
  },
];

// 모든 부품을 감싸는 크기(m): 먼 단계 상자, 줄 간격, 불빛 위치가 쓴다
export function modelSize(m: CarModel): { len: number; wid: number; hgt: number } {
  let x0 = Infinity;
  let x1 = -Infinity;
  let wid = 0;
  let top = 0;
  for (const h of m.hulls) {
    for (const st of h.stations) {
      x0 = Math.min(x0, st.x);
      x1 = Math.max(x1, st.x);
    }
    wid = Math.max(wid, 2 * Math.abs(h.z ?? 0) + h.wid);
    top = Math.max(top, h.base + h.hgt);
  }
  return { len: x1 - x0, wid, hgt: top };
}

// 하늘의 비행 차량은 대부분 멀리 보이므로 선체 하나(44 삼각형)
export const FLYER_HULLS: readonly HullSpec[] = [
  {
    len: 6,
    wid: 2.6,
    hgt: 1.15,
    base: -0.5,
    stations: [
      { x: -3, w: 0.55, h: 0.5, lift: 0.28 },
      { x: 0.6, w: 1, h: 1, lift: 0 },
      { x: 3, w: 0.5, h: 0.5, lift: 0.22 },
    ],
    glass: [2, 3, 4],
    glassFrom: 1,
    glassTo: 2,
  },
];

export function carModel(seed: number): number {
  let b = (Math.abs(Math.floor(seed)) % 1000) % 100;
  for (let i = 0; i < CAR_MODELS.length; i++) {
    b -= (CAR_MODELS[i] as CarModel).share;
    if (b < 0) return i;
  }
  return CAR_MODELS.length - 1;
}

// 면마다 법선이 따로인 평면 음영 선체. aGlass 1은 유리, LITE.pane에서는 유리 높이(m)
export function hullGeometry(specs: readonly HullSpec[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const glass: number[] = [];
  const lite: number[] = [];
  const mark: number[] = [];
  let liteNow = 0;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  const tri = (
    p: THREE.Vector3,
    q: THREE.Vector3,
    r: THREE.Vector3,
    g: number,
    uv?: (v: THREE.Vector3) => readonly [number, number],
  ): void => {
    n.subVectors(q, p).cross(c.subVectors(r, p)).normalize();
    for (const v of [p, q, r]) {
      mark.push(...(uv?.(v) ?? [0, 0]), 0);
      pos.push(v.x, v.y, v.z);
      nor.push(n.x, n.y, n.z);
      glass.push(g);
      lite.push(liteNow);
    }
  };
  for (const s of specs) {
    const section = s.section ?? SECTION;
    const ring = (st: Station): THREE.Vector3[] =>
      section.map(
        ([sz, sy]) =>
          new THREE.Vector3(
            st.x,
            s.base + s.hgt * (st.lift + sy * st.h * (1 - st.lift)),
            (s.z ?? 0) + sz * s.wid * st.w,
          ),
      );
    const rings = s.stations.map(ring);
    const from = s.glassFrom ?? 0;
    const to = s.glassTo ?? rings.length - 1;
    for (let i = 0; i + 1 < rings.length; i++) {
      const r0 = rings[i] as THREE.Vector3[];
      const r1 = rings[i + 1] as THREE.Vector3[];
      for (let k = 0; k < section.length; k++) {
        const k1 = (k + 1) % section.length;
        const g = i >= from && i < to && s.glass.includes(k) ? 1 : 0;
        a.copy(r0[k] as THREE.Vector3);
        b.copy(r1[k] as THREE.Vector3);
        const p2 = (r1[k1] as THREE.Vector3).clone();
        const p3 = (r0[k1] as THREE.Vector3).clone();
        const rib = s.ribs?.includes(k);
        liteNow = g && s.pane ? LITE.pane : rib ? LITE.rib : (s.lite ?? 0);
        const rise =
          (section[k1] as readonly [number, number])[1] -
          (section[k] as readonly [number, number])[1];
        const gv = liteNow === LITE.pane ? Math.abs(rise) * s.hgt : g;
        const uv = (v: THREE.Vector3): readonly [number, number] => [
          v.x / (rib ? 1 : (s.pane ?? 1)),
          (v === p2 || v === p3) === rise > 0 ? 1 : 0,
        ];
        const mapped = liteNow >= LITE.pane ? uv : undefined;
        tri(a.clone(), b.clone(), p2, gv, mapped);
        tri(a.clone(), p2, p3, gv, mapped);
      }
    }
    liteNow = s.lite ?? 0;
    for (const [r, flip] of [
      [rings[0] as THREE.Vector3[], false],
      [rings[rings.length - 1] as THREE.Vector3[], true],
    ] as const) {
      for (let k = 1; k + 1 < r.length; k++) {
        const p = r[0] as THREE.Vector3;
        const q = r[k] as THREE.Vector3;
        const w = r[k + 1] as THREE.Vector3;
        if (flip) tri(p, w, q, 0);
        else tri(p, q, w, 0);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aGlass', new THREE.Float32BufferAttribute(glass, 1));
  g.setAttribute('aLite', new THREE.Float32BufferAttribute(lite, 1));
  g.setAttribute('aWheel', new THREE.Float32BufferAttribute(mark, 3));
  return g;
}

const WHEEL_SIDES = 10;
const WHEEL_W = 0.24; // m
const SHADOW_Y = 0.04; // m, 노면 위
const SHADOW_EDGE = 0.45; // m, 옅어지는 폭

// 가까운 단계의 차 한 대: 선체, 바퀴, 차 밑 그늘. aWheel은 바퀴 가운데 x, y와 반지름(0이면 바퀴가 아니라 무늬 좌표)
export function carGeometry(m: CarModel): THREE.BufferGeometry {
  const hull = hullGeometry(m.hulls);
  const pos = [...(hull.getAttribute('position').array as Float32Array)];
  const nor = [...(hull.getAttribute('normal').array as Float32Array)];
  const glass = [...(hull.getAttribute('aGlass').array as Float32Array)];
  const lite = [...(hull.getAttribute('aLite').array as Float32Array)];
  const wheel = [...(hull.getAttribute('aWheel').array as Float32Array)];
  hull.dispose();
  type P = readonly [x: number, y: number, z: number];
  const tri = (
    pts: readonly [P, P, P],
    n: readonly [P, P, P],
    kind: number,
    w: P,
    g: P = [0, 0, 0],
  ): void => {
    pts.forEach((p, i) => {
      pos.push(...p);
      nor.push(...(n[i] as P));
      glass.push(g[i] as number);
      lite.push(kind);
      wheel.push(...w);
    });
  };
  for (const q of m.panels ?? []) {
    const end = q.face === 'front' || q.face === 'back';
    const s = q.face === 'front' || q.face === 'right' ? 1 : -1;
    const n: P = end ? [s, 0, 0] : [0, 0, s];
    const h = q.y1 - q.y0;
    const corner = (u: number, y: number): P =>
      end ? [s * q.at, y, q.c - (s * u * q.w) / 2] : [q.c + (s * u * q.w) / 2, y, s * q.at]; // u는 밖에서 볼 때 오른쪽이 +
    const long = q.kind === LITE.sign || q.kind === LITE.hazard;
    const mark = (u: number, v: number): P => [long ? (((u + 1) / 2) * q.w) / h : u, v, 0];
    const g = q.kind === LITE.none || q.kind === LITE.door ? 1 : 0;
    for (const quad of [
      [-1, 0, 1, 0, 1, 1],
      [-1, 0, 1, 1, -1, 1],
    ] as const)
      for (let i = 0; i < 6; i += 2) {
        const u = quad[i] as number;
        const v = quad[i + 1] as number;
        pos.push(...corner(u, v ? q.y1 : q.y0));
        nor.push(...n);
        glass.push(g);
        lite.push(q.kind);
        wheel.push(...mark(u, v));
      }
  }
  const { r } = m.wheels;
  const half = (m.hulls[0] as HullSpec).wid / 2 + 0.02;
  for (const x of m.wheels.x)
    for (const side of [1, -1]) {
      const c: P = [x, r, r];
      const at = (k: number, rad: number, z: number): P => {
        const a = (k / WHEEL_SIDES) * Math.PI * 2;
        return [x + Math.cos(a) * rad, r + Math.sin(a) * rad, z * side];
      };
      const up = (k: number): P => {
        const a = (k / WHEEL_SIDES) * Math.PI * 2;
        return [Math.cos(a), Math.sin(a), 0];
      };
      const out: P = [0, 0, side];
      const flat = [out, out, out] as const;
      const put = (a: P, b: P, d: P, n: readonly [P, P, P], kind: number): void =>
        side > 0 ? tri([a, b, d], n, kind, c) : tri([a, d, b], [n[0], n[2], n[1]], kind, c);
      for (let k = 0; k < WHEEL_SIDES; k++) {
        const o0 = at(k, r, half);
        const o1 = at(k + 1, r, half);
        const i0 = at(k, r, half - WHEEL_W);
        const i1 = at(k + 1, r, half - WHEEL_W);
        put(o0, i0, i1, [up(k), up(k), up(k + 1)], LITE.tire);
        put(o0, i1, o1, [up(k), up(k + 1), up(k + 1)], LITE.tire);
        const h0 = at(k, r * 0.68, half);
        const h1 = at(k + 1, r * 0.68, half);
        put(h0, o0, o1, flat, LITE.tire);
        put(h0, o1, h1, flat, LITE.tire);
        put([x, r, half * side], h0, h1, flat, k % 5 ? LITE.hub : LITE.tire); // 휠 덮개의 두 홈으로 도는 것이 보인다
      }
    }
  const size = modelSize(m);
  const hx = size.len / 2;
  const hz = size.wid / 2;
  const up: P = [0, 1, 0];
  const ring = (d: number): P[] =>
    [
      [1, 1],
      [1, -1],
      [-1, -1],
      [-1, 1],
    ].map(([a, b]) => [(a as number) * (hx + d), SHADOW_Y, (b as number) * (hz + d)] as const);
  const inner = ring(-0.15);
  const outer = ring(SHADOW_EDGE - 0.15);
  const ups = [up, up, up] as const;
  const none: P = [0, 0, 0];
  const shade = (a: P, b: P, c: P, g: P): void => tri([a, b, c], ups, LITE.shadow, none, g);
  const [a, b, c, d] = inner as [P, P, P, P];
  shade(a, b, c, [1, 1, 1]);
  shade(a, c, d, [1, 1, 1]);
  for (let k = 0; k < 4; k++) {
    const i0 = inner[k] as P;
    const i1 = inner[(k + 1) % 4] as P;
    const o0 = outer[k] as P;
    const o1 = outer[(k + 1) % 4] as P;
    shade(i0, o0, o1, [1, 0, 0]);
    shade(i0, o1, i1, [1, 0, 1]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aGlass', new THREE.Float32BufferAttribute(glass, 1));
  g.setAttribute('aLite', new THREE.Float32BufferAttribute(lite, 1));
  g.setAttribute('aWheel', new THREE.Float32BufferAttribute(wheel, 3));
  return g;
}

// 먼 단계: 가까운 선체 단면을 줄인 바닥 없는 육각 기둥, 위쪽 경사면은 유리.
// 수직인 네 면 가운데 카메라를 등진 옆면과 끝면은 보일 수 없어 +x, +z 쪽만 둔다(12 삼각형). 셰이더가 카메라 쪽으로
// 뒤집는데, 한 축만 뒤집으면 감김이 반대가 되므로 그때는 삼각형의 둘째와 셋째를 바꾼 aAlt를 쓴다.
// 단위 차(길이·높이·폭 1)에 인스턴스 iDim(길이, 높이, 폭)을 곱한다
export function farBoxGeometry(): THREE.BufferGeometry {
  const y0 = 0.14; // 선체 바닥 높이 비율(base / (base + hgt))
  const yb = 0.59; // 옆면이 유리 경사로 꺾이는 높이
  const section: readonly (readonly [z: number, y: number])[] = [
    [0.5, y0],
    [0.5, yb],
    [0.36, 1],
    [-0.36, 1],
    [-0.5, yb],
    [-0.5, y0],
  ];
  const glassEdges = [1, 3];
  const pos: number[] = [];
  const nor: number[] = [];
  const glass: number[] = [];
  const alt: number[] = [];
  const center = new THREE.Vector3(0, 0.57, 0);
  const n = new THREE.Vector3();
  const e = new THREE.Vector3();
  const m = new THREE.Vector3();
  const tri = (p: THREE.Vector3, q: THREE.Vector3, r: THREE.Vector3, g: number): void => {
    n.subVectors(q, p).cross(e.subVectors(r, p)).normalize();
    m.copy(p).add(q).add(r).divideScalar(3).sub(center);
    const pts = n.dot(m) < 0 ? [p, r, q] : [p, q, r];
    if (n.dot(m) < 0) n.negate();
    for (const v of pts) {
      pos.push(v.x, v.y, v.z);
      nor.push(n.x, n.y, n.z);
      glass.push(g);
    }
    for (const v of [pts[0], pts[2], pts[1]] as THREE.Vector3[]) alt.push(v.x, v.y, v.z);
  };
  const ring = (x: number): THREE.Vector3[] => section.map(([z, y]) => new THREE.Vector3(x, y, z));
  const back = ring(-0.5);
  const front = ring(0.5);
  for (let k = 0; k + 2 < section.length; k++) {
    const g = glassEdges.includes(k) ? 1 : 0;
    const a = back[k] as THREE.Vector3;
    const b = front[k] as THREE.Vector3;
    const c = front[k + 1] as THREE.Vector3;
    const d = back[k + 1] as THREE.Vector3;
    tri(a, b, c, g);
    tri(a, c, d, g);
  }
  for (let k = 1; k + 1 < front.length; k++)
    tri(front[0] as THREE.Vector3, front[k] as THREE.Vector3, front[k + 1] as THREE.Vector3, 0);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aAlt', new THREE.Float32BufferAttribute(alt, 3));
  g.setAttribute('aGlass', new THREE.Float32BufferAttribute(glass, 1));
  return g;
}
