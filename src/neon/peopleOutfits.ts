import { ARM, HAND, HIP, HIP_X, LEG, SHOULDER, SHOULDER_X, Chain } from './peopleFormat';
import {
  Part,
  Bone,
  Sewing,
  type P3,
  type Ring,
  type At,
  TORSO,
  HEAD,
  upperArm,
  foreArm,
  thigh,
  shin,
  foot,
  ring,
  smooth,
  type Cut,
  type Puff,
  type Spot,
  UMB_RIM,
  UMB_R,
  UMB_TOP,
} from './peopleSewing';

export type Hair =
  'short' | 'crop' | 'bob' | 'long' | 'tail' | 'bun' | 'mohawk' | 'twin' | 'shaved' | 'none';
export interface Outfit {
  name: string;
  female: boolean;
  suit: Cut;
  puff: Puff;
  hair: Hair;
  shoe: 'sneaker' | 'boot' | 'heel' | 'none';
  hands?: number; // 손에 칠할 부위(장갑)
  skirted?: true; // 옷자락이 골반을 덮는다
  over?: Cut; // 몸 위에 한 겹 더 띄우는 옷
  wear: (B: Sewing) => void;
}

const isTorso = (s: Spot): boolean => s.chain === Chain.torso;
export const isLeg = (s: Spot): boolean => s.chain === Chain.leg;
export const isArm = (s: Spot): boolean => s.chain === Chain.arm;
const NECK = 1.475; // m, 이 위는 깃

export function shoes(B: Sewing, kind: Outfit['shoe']): void {
  if (kind === 'none') return;
  const boot = kind === 'boot';
  if (B.lod > 1) {
    const tone = kind === 'heel' || boot ? Part.gear : Part.shoe;
    B.both((sx) =>
      B.loft([ring(0, 0.055, 0.14, 0.045), ring(boot ? 0.2 : 0.1, 0.052, 0.062)], tone, foot, {
        n: 9,
        x: sx * HIP_X,
      }),
    );
    return;
  }
  B.both((sx) => {
    const x = sx * HIP_X;
    if (kind === 'heel') {
      B.loft(
        [
          ring(0, 0.034, 0.105, 0.055),
          ring(0.035, 0.038, 0.11, 0.05),
          ring(0.075, 0.036, 0.06, 0.005),
          ring(0.12, 0.034, 0.042, -0.005),
        ],
        Part.shoe,
        foot,
        { n: 8, x },
      );
      return;
    }
    const w = boot ? 0.056 : 0.05;
    B.loft(
      [ring(0, w, 0.142, 0.045), ring(0.028, w + 0.003, 0.147, 0.045)],
      boot ? Part.gear : Part.glow,
      foot,
      { n: 9, x },
    );
    B.loft(
      [
        ring(0.028, w, 0.143, 0.045),
        ring(0.07, w - 0.002, 0.125, 0.035),
        ring(0.105, w - 0.006, 0.072, 0),
        ring(boot ? 0.22 : 0.125, w + (boot ? 0.006 : -0.008), 0.064, -0.004),
      ],
      Part.shoe,
      foot,
      { n: 9, x },
    );
    if (boot && B.lod < 2)
      B.loft(
        [ring(0.19, w + 0.012, 0.076, -0.004), ring(0.23, w + 0.012, 0.076, -0.004)],
        Part.gear,
        foot,
        { n: 9, x },
      );
  });
}

// 머리 모양은 두피 면을 그대로 띄워 이마선과 귀 둘레가 맞는다
export function scalp(eye: P3, kind: Hair): { on: (s: Spot) => boolean; lift: Puff } {
  const [, ey, ez] = eye;
  const line = (s: Spot): number => {
    const back = smooth(0.01, -0.045, s.z);
    const front = smooth(0.02, ez - 0.02, s.z);
    if (kind === 'mohawk' || kind === 'shaved')
      return ey + 0.028 + smooth(0.02, 0.06, Math.abs(s.x)) * (kind === 'mohawk' ? 0.2 : 0.045);
    const lock = front * 0.011 * Math.sin(s.x * 210 + 1.3) + back * 0.008 * Math.sin(s.x * 160);
    return (
      ey +
      0.012 +
      lock +
      front * (kind === 'crop' ? 0.05 : 0.036) -
      back * (kind === 'crop' ? 0.05 : 0.088)
    );
  };
  const deep = {
    short: 0.027,
    crop: 0.008,
    bob: 0.027,
    long: 0.022,
    tail: 0.012,
    bun: 0.012,
    mohawk: 0.006,
    twin: 0.016,
    shaved: 0.003,
    none: 0,
  }[kind];
  return {
    on: (s) => kind !== 'none' && s.y > line(s),
    lift: (s) =>
      kind !== 'none' && s.y > line(s) - 0.006
        ? deep *
          (0.5 +
            0.5 * smooth(line(s), line(s) + 0.05, s.y) +
            0.22 * Math.sin(s.x * 130 + s.z * 70 + s.y * 60))
        : 0,
  };
}

export function hairdo(B: Sewing, kind: Hair): void {
  const [, ey] = B.eye;
  const open = { a0: Math.PI * 0.4, a1: Math.PI * 1.6 };
  if (kind === 'bob')
    B.loft(
      [
        ring(ey - 0.1, 0.094, 0.1, -0.008),
        ring(ey - 0.03, 0.1, 0.112, -0.004),
        ring(ey + 0.05, 0.092, 0.108, -0.002),
      ],
      (k) => (k === 0 ? Part.hairGlow : Part.hair),
      HEAD,
      { n: 12, ...open },
    );
  if (kind === 'long') {
    B.loft(
      [
        ring(ey - 0.12, 0.09, 0.1, -0.02),
        ring(ey - 0.02, 0.097, 0.112, -0.008),
        ring(ey + 0.05, 0.09, 0.108, -0.002),
      ],
      Part.hair,
      HEAD,
      { n: 12, a0: Math.PI * 0.45, a1: Math.PI * 1.55 },
    );
    B.loft(
      [
        ring(ey - 0.36, 0.05, 0.016, -0.12),
        ring(ey - 0.25, 0.1, 0.05, -0.105),
        ring(ey - 0.1, 0.088, 0.075, -0.045),
      ],
      (k) => (k === 0 ? Part.hairGlow : Part.hair),
      { bone: Bone.head, u: 0.55 },
      { n: 10, a0: Math.PI * 0.45, a1: Math.PI * 1.55 },
    );
  }
  if (kind === 'tail') {
    B.rod([0, ey + 0.075, -0.09], [0, ey + 0.06, -0.135], 0.024, Part.glow, HEAD);
    B.rod([0, ey + 0.06, -0.13], [0, ey - 0.08, -0.165], 0.034, Part.hair, HEAD, 0.03);
    B.rod([0, ey - 0.08, -0.165], [0, ey - 0.26, -0.13], 0.03, Part.hairGlow, HEAD, 0.006);
  }
  if (kind === 'bun')
    B.loft(
      [
        ring(ey + 0.09, 0, 0, -0.075),
        ring(ey + 0.1, 0.034, 0.034, -0.078),
        ring(ey + 0.13, 0.044, 0.044, -0.08),
        ring(ey + 0.162, 0.028, 0.028, -0.08),
        ring(ey + 0.172, 0, 0, -0.08),
      ],
      Part.hair,
      HEAD,
      { n: 8 },
    );
  if (kind === 'twin')
    B.both((sx) => {
      B.rod([sx * 0.075, ey + 0.07, -0.05], [sx * 0.105, ey + 0.075, -0.06], 0.02, Part.glow, HEAD);
      B.rod(
        [sx * 0.1, ey + 0.075, -0.06],
        [sx * 0.15, ey - 0.08, -0.06],
        0.033,
        Part.hair,
        HEAD,
        0.028,
      );
      B.rod(
        [sx * 0.15, ey - 0.08, -0.06],
        [sx * 0.13, ey - 0.28, -0.03],
        0.028,
        Part.hairGlow,
        HEAD,
        0.006,
      );
    });
  if (kind === 'mohawk')
    for (let i = 0; i < 6; i++) {
      const a = 0.55 - i * 0.42;
      const [s, c] = [Math.sin(a), Math.cos(a)];
      const o: P3 = [0, ey + 0.02 + c * 0.095, s * 0.098 - 0.005];
      B.rod(
        o,
        [0, o[1] + c * 0.075 + 0.01, o[2] + s * 0.07 - 0.02],
        0.026,
        i % 2 ? Part.hairGlow : Part.hair,
        HEAD,
        0.006,
      );
    }
}

function collar(B: Sewing, part: number, high = 1.53, open = 0.16, r = 0.07): void {
  B.loft(
    [ring(1.425, r + 0.036, r + 0.024, -0.012), ring(high, r + 0.006, r + 0.01, -0.006)],
    part,
    TORSO,
    { n: 10, a0: Math.PI * open, a1: Math.PI * (2 - open) },
  );
}

// 허리에서 내려오는 옷자락. open은 앞을 벌리는 각(π의 몫)
function skirt(B: Sewing, shape: readonly Ring[], part: number, open: number, edge = -1): void {
  const rings = shape.map(([y, rx, rz, z = 0]) => ring(y, rx + 0.012, rz + 0.014, z));
  const top = rings[rings.length - 1]?.[0] ?? 1;
  const hem = (p: P3): At => ({ bone: Bone.hem, u: Math.min(Math.max((top - p[1]) / 0.42, 0), 1) });
  const [a0, a1] = [Math.PI * open, Math.PI * (2 - open)];
  B.loft(rings, part, hem, { n: 14, a0, a1 });
  if (edge < 0) return;
  const lo = rings[0] as Ring;
  const lip: Ring[] = [
    ring(lo[0] - 0.004, lo[1] + 0.004, lo[2] + 0.004, lo[3] ?? 0),
    ring(lo[0] + 0.014, lo[1] + 0.004, lo[2] + 0.004, lo[3] ?? 0),
  ];
  B.loft(lip, edge, hem, { n: 14, a0, a1 });
  if (open <= 0 || B.lod > 1) return;
  for (const a of [a0, a1])
    for (let k = 0; k + 1 < rings.length; k++) {
      const p = ([y, rx, rz, z = 0]: Ring): P3 => [
        Math.sin(a) * (rx + 0.003),
        y,
        z + Math.cos(a) * (rz + 0.003),
      ];
      const [q, r] = [p(rings[k] as Ring), p(rings[k + 1] as Ring)];
      const w = a === a0 ? 0.012 : -0.012;
      const side: [P3, P3, P3, P3] = [q, [q[0] + w, q[1], q[2]], [r[0] + w, r[1], r[2]], r];
      const pts = w > 0 ? side : ([side[1], side[0], side[3], side[2]] as const);
      const n: P3 = [0, 0, 1];
      for (const i of [0, 1, 2, 0, 2, 3]) B.vert(pts[i] as P3, n, edge, hem(pts[i] as P3));
    }
}

function hood(B: Sewing, part: number, up: boolean): void {
  const [, ey] = B.eye;
  if (!up) {
    B.loft(
      [
        ring(1.36, 0.08, 0.03, -0.115),
        ring(1.42, 0.125, 0.07, -0.075),
        ring(1.49, 0.11, 0.075, -0.055),
        ring(1.5, 0.075, 0.05, -0.035),
      ],
      part,
      TORSO,
      { n: 12, a0: Math.PI * 0.36, a1: Math.PI * 1.64 },
    );
    return;
  }
  const open = { n: 12, a0: Math.PI * 0.235, a1: Math.PI * 1.765 };
  B.loft(
    [
      ring(1.43, 0.12, 0.105, -0.02),
      ring(1.5, 0.094, 0.102, -0.005),
      ring(ey - 0.03, 0.106, 0.124, 0.002),
      ring(ey + 0.05, 0.112, 0.13, 0),
      ring(ey + 0.115, 0.092, 0.112, -0.008),
    ],
    part,
    HEAD,
    open,
  );
  B.loft(
    [
      ring(ey + 0.085, 0.112, 0.132, 0.002),
      ring(ey + 0.125, 0.092, 0.112, -0.004),
      ring(ey + 0.155, 0.05, 0.065, -0.014),
      ring(ey + 0.162, 0, 0, -0.02),
    ],
    part,
    HEAD,
    { n: 12 },
  );
}

function visor(B: Sewing, wide = 0.62): void {
  const [, y, z] = B.eye;
  const [a0, a1] = [-Math.PI * wide * 0.5, Math.PI * wide * 0.5];
  B.loft(
    [
      ring(y - 0.024, 0.081, z + 0.012, 0.004),
      ring(y - 0.008, 0.085, z + 0.018, 0.004),
      ring(y + 0.014, 0.085, z + 0.018, 0.004),
      ring(y + 0.026, 0.081, z + 0.012, 0.004),
    ],
    (k) => (k === 1 ? Part.visor : Part.gear),
    HEAD,
    { n: 12, a0, a1 },
  );
}

function mask(B: Sewing, part: number): void {
  const [, y, z] = B.eye;
  B.loft(
    [
      ring(y - 0.125, 0.03, 0.04, z - 0.062),
      ring(y - 0.095, 0.062, 0.06, z - 0.05),
      ring(y - 0.05, 0.07, 0.068, z - 0.045),
      ring(y - 0.022, 0.066, 0.06, z - 0.052),
    ],
    part,
    HEAD,
    { n: 12, a0: -Math.PI * 0.56, a1: Math.PI * 0.56 },
  );
  if (B.lod < 2)
    B.both((sx) =>
      B.rod(
        [sx * 0.044, y - 0.07, z + 0.004],
        [sx * 0.05, y - 0.074, z + 0.02],
        0.016,
        Part.glow,
        HEAD,
      ),
    );
}

function lens(B: Sewing, sx: 1 | -1): void {
  const [x, y, z] = B.eye;
  B.rod([sx * x, y, z - 0.012], [sx * x, y, z + 0.014], 0.019, Part.metal, HEAD);
  B.rod([sx * x, y, z + 0.01], [sx * x, y, z + 0.019], 0.011, Part.glow, HEAD, 0.004);
  B.box([sx * 0.072, y, 0.03], [0.012, 0.02, 0.1], Part.metal, HEAD);
}

function temple(B: Sewing): void {
  const [, y] = B.eye;
  if (B.lod > 1) return;
  B.both((sx) => B.box([sx * 0.074, y + 0.03, 0.018], [0.008, 0.012, 0.04], Part.glow, HEAD));
  B.box([0, 1.485, -0.072], [0.03, 0.05, 0.014], Part.metal, TORSO);
  B.box([0, 1.485, -0.081], [0.01, 0.034, 0.006], Part.glow, TORSO);
}

function robotArm(B: Sewing, sx: 1 | -1): void {
  const x = sx * SHOULDER_X;
  const elbow = SHOULDER - ARM;
  B.loft(
    [
      ring(SHOULDER - 0.05, 0.05, 0.058),
      ring(SHOULDER + 0.01, 0.066, 0.07),
      ring(SHOULDER + 0.055, 0.045, 0.05),
      ring(SHOULDER + 0.062, 0, 0),
    ],
    Part.metal,
    upperArm,
    { n: 8, x },
  );
  B.loft(
    [ring(elbow + 0.035, 0.034, 0.038), ring(SHOULDER - 0.055, 0.046, 0.05)],
    Part.metal,
    upperArm,
    {
      n: 7,
      x,
    },
  );
  B.loft(
    [ring(SHOULDER - 0.072, 0.049, 0.054), ring(SHOULDER - 0.056, 0.049, 0.054)],
    Part.glow,
    upperArm,
    { n: 8, x },
  );
  B.rod([x - 0.042, elbow, 0], [x + 0.042, elbow, 0], 0.032, Part.gear, foreArm);
  B.loft(
    [
      ring(elbow - HAND, 0.03, 0.034),
      ring(elbow - 0.13, 0.038, 0.042),
      ring(elbow - 0.03, 0.044, 0.05),
    ],
    Part.metal,
    foreArm,
    { n: 7, x },
  );
  B.loft(
    [ring(elbow - 0.055, 0.046, 0.051), ring(elbow - 0.042, 0.046, 0.051)],
    Part.glow,
    foreArm,
    {
      n: 8,
      x,
    },
  );
  if (B.lod < 2) B.box([x + sx * 0.038, elbow - 0.14, 0], [0.008, 0.12, 0.014], Part.glow, foreArm);
}

function robotLeg(B: Sewing, sx: 1 | -1, blade: boolean): void {
  const x = sx * HIP_X;
  const knee = HIP - LEG;
  B.loft(
    [
      ring(knee + 0.03, 0.045, 0.052),
      ring(HIP - 0.2, 0.068, 0.076),
      ring(HIP - 0.12, 0.074, 0.082),
    ],
    Part.metal,
    thigh,
    { n: 8, x },
  );
  B.loft([ring(HIP - 0.14, 0.077, 0.085), ring(HIP - 0.122, 0.077, 0.085)], Part.glow, thigh, {
    n: 8,
    x,
  });
  B.rod([x - 0.052, knee, 0], [x + 0.052, knee, 0], 0.042, Part.gear, shin);
  B.loft(
    [
      ring(0.13, 0.026, 0.03, -0.01),
      ring(knee - 0.15, 0.044, 0.056, -0.012),
      ring(knee - 0.03, 0.05, 0.058),
    ],
    Part.metal,
    shin,
    { n: 8, x },
  );
  if (B.lod < 2) B.box([x, knee - 0.15, 0.047], [0.014, 0.16, 0.008], Part.glow, shin);
  if (blade) {
    B.box([x, 0.075, -0.03], [0.05, 0.11, 0.03], Part.gear, foot);
    B.box([x, 0.02, 0.05], [0.055, 0.035, 0.19], Part.gear, foot);
    B.box([x, 0.006, 0.05], [0.06, 0.012, 0.18], Part.glow, foot);
  }
}

// 등뼈와 다리를 잇는 외골격
function exo(B: Sewing, legs: boolean): void {
  B.box([0, 1.2, -0.155], [0.07, 0.42, 0.045], Part.metal, TORSO);
  if (B.lod < 2)
    for (let i = 0; i < 4; i++)
      B.box([0, 1.06 + i * 0.095, -0.182], [0.044, 0.022, 0.012], Part.glow, TORSO);
  B.both((sx) => {
    B.rod([sx * 0.03, 1.36, -0.15], [sx * 0.2, 1.47, -0.03], 0.018, Part.metal, TORSO);
    B.rod([sx * 0.03, 1.02, -0.15], [sx * 0.185, 0.95, 0], 0.018, Part.metal, TORSO);
    if (!legs) return;
    const x = sx * (HIP_X + 0.105);
    const knee = HIP - LEG;
    B.rod([x, 0.93, 0], [x - sx * 0.01, knee, 0], 0.017, Part.metal, thigh);
    B.rod([x - sx * 0.03, knee, 0], [x + sx * 0.012, knee, 0], 0.034, Part.glow, shin);
    B.rod([x - sx * 0.01, knee, 0], [x - sx * 0.035, 0.1, 0], 0.015, Part.metal, shin);
    if (B.lod < 2)
      B.loft([ring(HIP - 0.24, 0.1, 0.112), ring(HIP - 0.2, 0.102, 0.114)], Part.gear, thigh, {
        n: 9,
        x: sx * HIP_X,
      });
  });
}

// 등에 새긴 발광 무늬. 뒤에서 걷는 사람도 빛점으로 읽힌다
function crest(B: Sewing, kind: 'line' | 'chevron' | 'ring', back: number): void {
  if (kind === 'line') B.box([0, 1.2, -back], [0.014, 0.4, 0.006], Part.glow, TORSO);
  if (kind === 'chevron')
    for (let i = 0; i < (B.lod < 2 ? 3 : 1); i++)
      B.both((sx) =>
        B.rod(
          [sx * 0.085, 1.36 - i * 0.055, -back],
          [0, 1.31 - i * 0.055, -back],
          0.007,
          Part.glow,
          TORSO,
        ),
      );
  if (kind === 'ring') {
    const n = B.lod < 2 ? 10 : 5;
    const at = (i: number): P3 => {
      const a = (i / n) * Math.PI * 2;
      return [Math.sin(a) * 0.075, 1.27 + Math.cos(a) * 0.075, -back];
    };
    for (let i = 0; i < n; i++) if (i !== 2) B.rod(at(i), at(i + 1), 0.007, Part.glow, TORSO);
  }
}

function harness(B: Sewing, r = 0.02): void {
  const f = 0.108 + r;
  B.both((sx) => {
    B.rod([sx * 0.12, 1.42, 0.05 + r], [sx * 0.085, 1.27, f], 0.014, Part.gear, TORSO);
    B.rod([sx * 0.085, 1.27, f], [sx * -0.02, 1.13, f - 0.005], 0.014, Part.gear, TORSO);
    B.rod([sx * 0.12, 1.42, 0.04 + r], [sx * 0.05, 1.2, -0.1 - r], 0.014, Part.gear, TORSO);
  });
  B.box([0, 1.2, f + 0.006], [0.05, 0.05, 0.02], Part.metal, TORSO);
  if (B.lod < 2) B.box([0, 1.2, f + 0.019], [0.022, 0.022, 0.006], Part.glow, TORSO);
}

function belt(B: Sewing, r = 0.02, pouches = true): void {
  B.loft([ring(0.965, 0.158 + r, 0.118 + r), ring(1.005, 0.154 + r, 0.114 + r)], Part.gear, TORSO, {
    n: 12,
  });
  if (!pouches || B.lod > 1) return;
  B.both((sx) => B.box([sx * (0.15 + r), 0.945, 0.055], [0.055, 0.1, 0.085], Part.gear, TORSO));
}

function pack(B: Sewing, part: number, w = 0.28, h = 0.38, d = 0.13): void {
  B.box([0, 1.22, -0.13 - d / 2], [w, h, d], part, TORSO);
  if (B.lod < 2) {
    B.box([0, 1.14, -0.13 - d - 0.012], [w * 0.7, h * 0.35, 0.03], Part.gear, TORSO);
    B.box([0, 1.34, -0.133 - d], [w * 0.62, 0.016, 0.008], Part.glow, TORSO);
  }
  B.both((sx) =>
    B.rod([sx * 0.105, 1.45, 0.03], [sx * 0.115, 1.16, 0.118], 0.017, Part.gear, TORSO),
  );
}

export function umbrella(B: Sewing): void {
  B.loft(
    [
      ring(UMB_RIM, UMB_R, UMB_R),
      ring(1.97, 0.41, 0.41),
      ring(2.05, 0.23, 0.23),
      ring(UMB_TOP, 0, 0),
    ],
    Part.umbrella,
    TORSO,
    { n: 14 },
  );
  B.loft(
    [
      ring(UMB_RIM - 0.006, UMB_R + 0.003, UMB_R + 0.003),
      ring(UMB_RIM + 0.01, UMB_R - 0.006, UMB_R - 0.006),
    ],
    Part.shaft,
    TORSO,
    { n: 14 },
  );
  if (B.lod < 2) B.rod([SHOULDER_X, 1.12, 0.33], [0, 2.05, 0], 0.008, Part.shaft, TORSO);
}

// 자세 셰이더가 든 손 자리로 옮긴다
export function device(B: Sewing): void {
  const y = SHOULDER - ARM - HAND - 0.1;
  B.box([SHOULDER_X - 0.012, y, 0.045], [0.075, 0.14, 0.01], Part.device, foreArm);
}

export const OUTFITS: readonly Outfit[] = [
  {
    name: 'longcoat',
    female: false,
    skirted: true,
    hair: 'short',
    shoe: 'boot',
    hands: Part.gear,
    suit: (s) =>
      isLeg(s) || (s.y < 0.98 && isTorso(s))
        ? Part.pants
        : isTorso(s) && Math.abs(s.x) < 0.045 && s.z > 0.04
          ? Part.pale
          : Part.top,
    puff: (s) => (isLeg(s) ? 0.012 : isArm(s) ? 0.022 : s.y > NECK ? 0.004 : 0.024),
    wear: (B) => {
      crest(B, 'line', 0.138);
      collar(B, Part.top, 1.57, 0.2, 0.082);
      skirt(
        B,
        [ring(0.34, 0.262, 0.225, -0.02), ring(0.68, 0.224, 0.176, -0.01), ring(1.02, 0.172, 0.13)],
        Part.top,
        0.09,
        Part.glow,
      );
      belt(B, 0.016, false);
      visor(B);
      if (B.lod < 2)
        B.both((sx) => B.box([sx * 0.15, 1.455, 0], [0.13, 0.014, 0.085], Part.trim, TORSO));
    },
  },
  {
    name: 'hoodie',
    female: false,
    hair: 'none',
    shoe: 'sneaker',
    suit: (s) => (isLeg(s) ? Part.pants : isArm(s) && s.y < 1.12 ? Part.trim : Part.top),
    puff: (s) =>
      isLeg(s) ? 0.026 * smooth(0.14, 0.24, s.y) : isArm(s) ? 0.03 : s.y > NECK ? 0.012 : 0.036,
    wear: (B) => {
      crest(B, 'ring', 0.152);
      hood(B, Part.top, true);
      mask(B, Part.gear);
      harness(B, 0.034);
      if (B.lod < 2)
        B.both((sx) =>
          B.box([sx * (HIP_X + 0.098), 0.62, 0], [0.03, 0.13, 0.11], Part.gear, thigh),
        );
    },
  },
  {
    name: 'raincoat',
    female: true,
    skirted: true,
    hair: 'bob',
    shoe: 'boot',
    suit: (s) =>
      isLeg(s)
        ? s.y < 0.6
          ? Part.skin
          : Part.pants
        : isTorso(s) && s.y < 1.02
          ? Part.pants
          : Part.trim,
    puff: (s) => (isLeg(s) ? 0.016 * smooth(0.56, 0.64, s.y) : 0.006),
    over: (s) => (isLeg(s) || (s.y < 0.98 && isTorso(s)) || s.y > NECK ? -1 : Part.clear),
    wear: (B) => {
      hood(B, Part.clear, true);
      skirt(
        B,
        [
          ring(0.5, 0.31, 0.265, -0.01),
          ring(0.76, 0.252, 0.21, -0.005),
          ring(1.0, 0.196, 0.152, -0.002),
        ],
        Part.clear,
        0,
        Part.glow,
      );
    },
  },
  {
    name: 'poncho',
    female: false,
    hair: 'crop',
    shoe: 'boot',
    hands: Part.gear,
    suit: (s) => (isLeg(s) ? Part.pants : Part.top),
    puff: (s) => (isLeg(s) ? 0.02 : 0.012),
    wear: (B) => {
      crest(B, 'chevron', 0.19);
      hood(B, Part.clear, true);
      B.loft(
        [
          ring(0.8, 0.37, 0.26, -0.01),
          ring(1.05, 0.34, 0.225),
          ring(1.3, 0.295, 0.178),
          ring(1.42, 0.24, 0.136, -0.005),
          ring(1.475, 0.12, 0.1, -0.01),
        ],
        Part.clear,
        TORSO,
        { n: 16 },
      );
      B.loft(
        [ring(0.795, 0.364, 0.254, -0.01), ring(0.812, 0.364, 0.254, -0.01)],
        Part.glow,
        TORSO,
        {
          n: 16,
        },
      );
      lens(B, 1);
    },
  },
  {
    name: 'hanbok',
    female: true,
    skirted: true,
    hair: 'bun',
    shoe: 'sneaker',
    suit: (s) =>
      isLeg(s)
        ? Part.pants
        : isTorso(s) && s.y < 1.16
          ? -1
          : isArm(s) && s.y < 0.95
            ? Part.pale
            : Part.trim,
    puff: (s) => (isArm(s) ? 0.016 + 0.034 * smooth(1.3, 1.05, s.y) : isTorso(s) ? 0.022 : 0.01),
    wear: (B) => {
      crest(B, 'line', 0.138);
      const part = (_: number, a: number): number =>
        Math.round((a / Math.PI) * 9) % 4 === 0 ? Part.pale : Part.top;
      const rings: Ring[] = [
        ring(0.1, 0.34, 0.33, -0.01),
        ring(0.34, 0.315, 0.3, -0.005),
        ring(0.7, 0.245, 0.225),
        ring(1.02, 0.178, 0.15),
        ring(1.2, 0.146, 0.118),
      ];
      B.loft(
        rings,
        part,
        (p) => ({ bone: Bone.hem, u: Math.min(Math.max((1.1 - p[1]) / 1.2, 0), 0.6) }),
        { n: 18 },
      );
      B.loft(
        [ring(0.1, 0.344, 0.334, -0.01), ring(0.122, 0.342, 0.332, -0.01)],
        Part.glow,
        () => ({ bone: Bone.hem, u: 0.6 }),
        { n: 18 },
      );
      B.loft([ring(1.15, 0.152, 0.126), ring(1.172, 0.152, 0.126)], Part.glow, TORSO, { n: 14 });
      B.rod([-0.075, 1.47, 0.07], [0.05, 1.27, 0.142], 0.014, Part.pale, TORSO);
      B.rod([0.075, 1.47, 0.07], [0.0, 1.35, 0.13], 0.014, Part.pale, TORSO);
      B.box([0.05, 1.27, 0.15], [0.055, 0.035, 0.016], Part.glow, TORSO);
      B.box([0.036, 1.1, 0.165], [0.026, 0.32, 0.006], Part.glow, TORSO);
      temple(B);
    },
  },
  {
    name: 'durumagi',
    female: false,
    skirted: true,
    hair: 'crop',
    shoe: 'boot',
    suit: (s) => (isLeg(s) ? Part.pants : isArm(s) && s.y < 0.95 ? Part.pale : Part.top),
    puff: (s) => (isArm(s) ? 0.02 + 0.045 * smooth(1.25, 1.0, s.y) : isTorso(s) ? 0.026 : 0.022),
    wear: (B) => {
      crest(B, 'ring', 0.142);
      skirt(
        B,
        [ring(0.3, 0.272, 0.235, -0.01), ring(0.66, 0.226, 0.186, -0.005), ring(1.12, 0.166, 0.13)],
        Part.top,
        0.04,
        Part.trim,
      );
      B.rod([-0.075, 1.48, 0.065], [0.06, 1.24, 0.14], 0.016, Part.pale, TORSO);
      B.box([0.06, 1.23, 0.15], [0.03, 0.03, 0.016], Part.glow, TORSO);
      B.box([0.055, 1.05, 0.152], [0.022, 0.32, 0.006], Part.glow, TORSO);
      const y = B.eye[1] + 0.068;
      B.loft([ring(y, 0.23, 0.23, -0.005), ring(y + 0.012, 0.1, 0.115, -0.005)], Part.gear, HEAD, {
        n: 18,
      });
      B.loft(
        [
          ring(y + 0.005, 0.092, 0.108, -0.005),
          ring(y + 0.12, 0.074, 0.084, -0.005),
          ring(y + 0.125, 0, 0, -0.005),
        ],
        Part.gear,
        HEAD,
        { n: 12 },
      );
      B.loft(
        [ring(y - 0.004, 0.234, 0.234, -0.005), ring(y + 0.008, 0.234, 0.234, -0.005)],
        Part.glow,
        HEAD,
        { n: 18 },
      );
    },
  },
  {
    name: 'worker',
    female: false,
    hair: 'crop',
    shoe: 'boot',
    hands: Part.gear,
    suit: (s) =>
      isLeg(s) ? (s.y > 0.42 && s.y < 0.54 && s.z > 0 ? Part.gear : Part.trim) : Part.trim,
    puff: (s) => (isLeg(s) ? 0.026 : 0.024),
    wear: (B) => {
      B.loft([ring(1.17, 0.178, 0.146), ring(1.205, 0.182, 0.15)], Part.glow, TORSO, { n: 14 });
      B.both((sx) =>
        B.loft([ring(1.2, 0.075, 0.08), ring(1.23, 0.076, 0.081)], Part.glow, upperArm, {
          n: 9,
          x: sx * SHOULDER_X,
        }),
      );
      exo(B, true);
      belt(B, 0.026);
      const y = B.eye[1] + 0.045;
      B.loft(
        [
          ring(y, 0.104, 0.128, 0.004),
          ring(y + 0.06, 0.1, 0.12),
          ring(y + 0.105, 0.062, 0.075),
          ring(y + 0.118, 0, 0),
        ],
        Part.pale,
        HEAD,
        { n: 12 },
      );
      B.loft(
        [ring(y - 0.004, 0.112, 0.15, 0.018), ring(y + 0.012, 0.106, 0.13, 0.006)],
        Part.pale,
        HEAD,
        { n: 12 },
      );
      B.rod([0, y + 0.045, 0.11], [0, y + 0.045, 0.14], 0.024, Part.glow, HEAD);
    },
  },
  {
    name: 'courier',
    female: true,
    hair: 'tail',
    shoe: 'sneaker',
    hands: Part.gear,
    suit: (s) => (isLeg(s) ? Part.pants : isArm(s) && s.y > 1.22 ? Part.trim : Part.top),
    puff: (s) => (isLeg(s) ? 0.007 : isArm(s) ? 0.02 : s.y > NECK ? 0.008 : 0.026),
    wear: (B) => {
      B.box([0, 1.27, -0.37], [0.46, 0.46, 0.44], Part.trim, TORSO);
      for (const y of [1.2, 1.25, 1.34])
        B.box([0, y, -0.596], [y > 1.3 ? 0.14 : 0.32, 0.018, 0.008], Part.glow, TORSO);
      if (B.lod < 2) {
        B.box([0, 1.5, -0.37], [0.475, 0.02, 0.455], Part.gear, TORSO);
        B.box([0, 1.045, -0.37], [0.475, 0.02, 0.455], Part.gear, TORSO);
      }
      B.both((sx) =>
        B.rod([sx * 0.105, 1.45, 0.03], [sx * 0.12, 1.12, 0.12], 0.018, Part.gear, TORSO),
      );
      visor(B, 0.8);
      collar(B, Part.gear, 1.53, 0.1);
    },
  },
  {
    name: 'clubber',
    female: true,
    skirted: true,
    hair: 'twin',
    shoe: 'none',
    suit: (s) => {
      if (isLeg(s)) return s.y < 0.6 ? Part.shoe : Part.skin;
      if (isArm(s)) return s.x > 0 ? -1 : s.y < 1.08 ? Part.gear : Part.skin;
      return s.y > 1.17 && s.y < 1.4 ? Part.trim : s.y < 1.02 ? Part.pants : Part.skin;
    },
    puff: (s) =>
      isLeg(s)
        ? 0.012 * smooth(0.64, 0.58, s.y)
        : isTorso(s) && s.y > 1.17 && s.y < 1.41
          ? 0.008
          : 0,
    wear: (B) => {
      robotArm(B, 1);
      skirt(
        B,
        [ring(0.72, 0.232, 0.202), ring(0.86, 0.198, 0.162), ring(1.0, 0.152, 0.115)],
        Part.trim,
        0,
        Part.glow,
      );
      B.both((sx) => {
        const x = sx * HIP_X;
        B.loft([ring(0, 0.052, 0.142, 0.045), ring(0.06, 0.052, 0.142, 0.045)], Part.glow, foot, {
          n: 9,
          x,
        });
        B.loft(
          [ring(0.06, 0.05, 0.138, 0.043), ring(0.1, 0.048, 0.11, 0.03), ring(0.15, 0.046, 0.062)],
          Part.shoe,
          foot,
          { n: 9, x },
        );
        if (B.lod < 2)
          B.loft(
            [ring(HIP - 0.31, 0.084, 0.092), ring(HIP - 0.295, 0.084, 0.092)],
            Part.glow,
            thigh,
            {
              n: 9,
              x,
            },
          );
      });
      if (B.lod < 2)
        B.loft(
          [ring(1.445, 0.062, 0.064, -0.012), ring(1.462, 0.06, 0.062, -0.012)],
          Part.glow,
          TORSO,
          {
            n: 10,
          },
        );
      temple(B);
    },
  },
  {
    name: 'punk',
    female: false,
    hair: 'mohawk',
    shoe: 'boot',
    hands: Part.gear,
    suit: (s) =>
      isLeg(s) || (isTorso(s) && s.y < 1.03)
        ? Part.pants
        : isTorso(s) && Math.abs(s.x) < 0.05 && s.z > 0.03
          ? Part.gear
          : Part.top,
    puff: (s) => {
      if (isLeg(s)) return 0.008;
      if (isTorso(s) && s.y < 1.05) return 0.006;
      return (isArm(s) ? 0.042 : 0.045) + 0.011 * Math.sin((isArm(s) ? s.y : s.y) * 70);
    },
    wear: (B) => {
      crest(B, 'ring', 0.16);
      collar(B, Part.top, 1.55, 0.22, 0.094);
      lens(B, -1);
      temple(B);
      belt(B, 0.014, false);
      if (B.lod < 2)
        B.both((sx) =>
          B.box([sx * (HIP_X + 0.075), 0.7, 0.02], [0.01, 0.3, 0.014], Part.glow, thigh),
        );
    },
  },
  {
    name: 'trench',
    female: true,
    skirted: true,
    hair: 'bob',
    shoe: 'heel',
    suit: (s) =>
      isLeg(s)
        ? Part.pants
        : isTorso(s) && Math.abs(s.x) < 0.035 && s.z > 0.04 && s.y > 1.2
          ? Part.pale
          : Part.top,
    puff: (s) => (isLeg(s) ? 0.004 : isArm(s) ? 0.018 : s.y > NECK ? 0.003 : 0.018),
    wear: (B) => {
      crest(B, 'line', 0.13);
      collar(B, Part.top, 1.535, 0.24, 0.085);
      skirt(
        B,
        [
          ring(0.46, 0.262, 0.225, -0.015),
          ring(0.74, 0.216, 0.18, -0.005),
          ring(1.02, 0.152, 0.12),
        ],
        Part.top,
        0.05,
        Part.trim,
      );
      belt(B, 0, false);
      visor(B, 0.5);
      B.box([-0.235, 0.62, 0.0], [0.08, 0.22, 0.3], Part.gear, foreArm);
      if (B.lod < 2) B.box([-0.278, 0.66, 0.0], [0.004, 0.02, 0.22], Part.glow, foreArm);
    },
  },
  {
    name: 'suit',
    female: false,
    skirted: true,
    hair: 'short',
    shoe: 'heel',
    suit: (s) =>
      isLeg(s) || (s.y < 0.98 && isTorso(s))
        ? Part.pants
        : isTorso(s) && s.z > 0.04 && Math.abs(s.x) < 0.02 + smooth(1.12, 1.46, s.y) * 0.045
          ? Part.pale
          : Part.top,
    puff: (s) => (isLeg(s) ? 0.014 : isArm(s) ? 0.016 : s.y > NECK ? 0.003 : 0.018),
    wear: (B) => {
      crest(B, 'line', 0.13);
      skirt(
        B,
        [ring(0.79, 0.182, 0.148), ring(0.92, 0.176, 0.138), ring(1.06, 0.158, 0.122)],
        Part.top,
        0.07,
      );
      B.box([0, 1.28, 0.137], [0.022, 0.32, 0.008], Part.glow, TORSO);
      temple(B);
      collar(B, Part.trim, 1.5, 0.3, 0.076);
    },
  },
  {
    name: 'vendor',
    female: true,
    hair: 'crop',
    shoe: 'boot',
    suit: (s) => (isLeg(s) ? Part.pants : isArm(s) && s.y < 1.14 ? Part.skin : Part.top),
    puff: (s) => (isLeg(s) ? 0.03 : isArm(s) ? 0.026 * smooth(1.1, 1.18, s.y) : 0.03),
    wear: (B) => {
      crest(B, 'chevron', 0.146);
      B.loft(
        [ring(0.96, 0.196, 0.155), ring(1.12, 0.168, 0.135), ring(1.36, 0.14, 0.142)],
        Part.pale,
        TORSO,
        { n: 14, a0: -Math.PI * 0.42, a1: Math.PI * 0.42 },
      );
      B.loft(
        [ring(0.5, 0.235, 0.205), ring(0.96, 0.196, 0.155)],
        Part.pale,
        (p) => ({ bone: Bone.hem, u: p[1] < 0.7 ? 0.9 : 0 }),
        { n: 14, a0: -Math.PI * 0.42, a1: Math.PI * 0.42 },
      );
      B.box([0, 1.0, 0.163], [0.2, 0.012, 0.006], Part.glow, TORSO);
      const y = B.eye[1];
      B.loft(
        [
          ring(y + 0.04, 0.092, 0.11, -0.002),
          ring(y + 0.09, 0.09, 0.106, -0.004),
          ring(y + 0.13, 0.05, 0.06, -0.006),
          ring(y + 0.137, 0, 0, -0.008),
        ],
        Part.trim,
        HEAD,
        { n: 12 },
      );
      mask(B, Part.clear);
    },
  },
  {
    name: 'bladerunner',
    female: false,
    hair: 'shaved',
    shoe: 'none',
    suit: (s) => {
      if (isLeg(s)) return s.y < 0.6 ? -1 : Part.pants;
      if (isArm(s)) return s.y < 1.22 ? Part.skin : Part.top;
      return s.y < 1.0 ? Part.pants : Part.top;
    },
    puff: (s) => (isLeg(s) ? 0.04 : isArm(s) ? 0.036 * smooth(1.17, 1.25, s.y) : 0.034),
    wear: (B) => {
      crest(B, 'chevron', 0.15);
      B.both((sx) => {
        robotLeg(B, sx, true);
        B.loft([ring(0.55, 0.112, 0.12), ring(HIP - 0.05, 0.116, 0.126)], Part.pants, thigh, {
          n: 9,
          x: sx * HIP_X,
        });
      });
      visor(B, 0.66);
      if (B.lod < 2) B.box([0, 1.26, 0.146], [0.17, 0.03, 0.006], Part.glow, TORSO);
    },
  },
  {
    name: 'techskirt',
    female: true,
    skirted: true,
    hair: 'long',
    shoe: 'boot',
    suit: (s) => {
      if (isLeg(s)) return s.y > 0.74 ? Part.pants : s.x > 0 ? Part.gear : Part.skin;
      if (isArm(s)) return Part.top;
      return s.y < 1.0 ? Part.pants : Part.top;
    },
    puff: (s) =>
      isLeg(s)
        ? 0.004
        : isArm(s)
          ? 0.014 + 0.026 * smooth(1.2, 1.0, s.y)
          : s.y < 1.08
            ? 0.006
            : 0.02,
    wear: (B) => {
      crest(B, 'chevron', 0.135);
      skirt(
        B,
        [ring(0.62, 0.236, 0.21), ring(0.82, 0.2, 0.168), ring(1.01, 0.15, 0.116)],
        Part.trim,
        0,
        Part.glow,
      );
      harness(B, 0.014);
      mask(B, Part.gear);
      if (B.lod < 2)
        B.both((sx) => B.box([sx * 0.2, 0.76, 0.03], [0.02, 0.2, 0.03], Part.gear, TORSO));
    },
  },
  {
    name: 'cyborg',
    female: true,
    hair: 'shaved',
    shoe: 'boot',
    suit: (s) => {
      if (isArm(s)) return -1;
      if (isLeg(s))
        return (s.y > 0.66 && s.y < 0.74) || (s.y > 0.42 && s.y < 0.52) ? Part.metal : Part.gear;
      return s.y > 1.2 ? Part.top : s.y > 1.05 ? Part.metal : Part.gear;
    },
    puff: (s) => (isTorso(s) && s.y > 1.2 ? 0.016 : 0.004),
    wear: (B) => {
      B.both((sx) => {
        robotArm(B, sx);
        if (B.lod < 2)
          B.box([sx * (HIP_X + 0.072), 0.62, 0.01], [0.01, 0.22, 0.014], Part.glow, thigh);
      });
      exo(B, false);
      collar(B, Part.top, 1.52, 0.18, 0.074);
      temple(B);
    },
  },
  {
    name: 'puffer',
    female: true,
    skirted: true,
    hair: 'long',
    shoe: 'sneaker',
    suit: (s) => (isLeg(s) ? Part.pants : Part.top),
    puff: (s) =>
      isLeg(s) ? 0.008 : (isArm(s) ? 0.04 : s.y > NECK ? 0.01 : 0.046) + 0.012 * Math.sin(s.y * 62),
    wear: (B) => {
      crest(B, 'chevron', 0.165);
      const rings: Ring[] = [];
      for (let y = 0.4; y < 1.06; y += 0.055) {
        const w = 0.214 - (y - 0.4) * 0.03;
        rings.push([y, w - 0.014, w - 0.04], [y + 0.027, w + 0.012, w - 0.012]);
      }
      const few = rings.filter((_, i) => i % 6 === 0 || i === rings.length - 1);
      skirt(B, B.lod < 2 ? rings : few, Part.top, 0, Part.glow);
      hood(B, Part.trim, false);
      collar(B, Part.top, 1.56, 0.12, 0.086);
    },
  },
  {
    name: 'elder',
    female: false,
    hair: 'crop',
    shoe: 'sneaker',
    suit: (s) => (isLeg(s) ? Part.pants : isArm(s) ? Part.pale : Part.top),
    puff: (s) => (isLeg(s) ? 0.03 : isArm(s) ? 0.02 : 0.034),
    wear: (B) => {
      const y = B.eye[1] + 0.05;
      B.loft(
        [
          ring(y - 0.006, 0.088, 0.13, 0.02),
          ring(y + 0.004, 0.106, 0.138, 0.014),
          ring(y + 0.055, 0.106, 0.124, 0.002),
          ring(y + 0.085, 0.05, 0.06),
          ring(y + 0.088, 0, 0),
        ],
        Part.trim,
        HEAD,
        { n: 12 },
      );
      lens(B, 1);
      exo(B, true);
    },
  },
  {
    name: 'student',
    female: true,
    skirted: true,
    hair: 'long',
    shoe: 'sneaker',
    suit: (s) =>
      isLeg(s)
        ? s.y < 0.4
          ? Part.pale
          : s.y < 0.74
            ? Part.skin
            : Part.pants
        : isArm(s)
          ? Part.trim
          : Part.top,
    puff: (s) => (isLeg(s) ? 0.016 * smooth(0.44, 0.38, s.y) : 0.036),
    wear: (B) => {
      skirt(
        B,
        [ring(0.6, 0.24, 0.215), ring(0.8, 0.215, 0.185), ring(0.98, 0.19, 0.155)],
        Part.pants,
        0,
        Part.trim,
      );
      pack(B, Part.trim);
      if (B.lod < 2) B.box([0, 1.27, 0.152], [0.13, 0.05, 0.006], Part.glow, TORSO);
      B.both((sx) =>
        B.rod(
          [sx * 0.082, B.eye[1] - 0.005, 0],
          [sx * 0.104, B.eye[1] - 0.005, 0],
          0.038,
          Part.gear,
          HEAD,
        ),
      );
      B.both((sx) =>
        B.rod(
          [sx * 0.1, B.eye[1] - 0.005, 0],
          [sx * 0.107, B.eye[1] - 0.005, 0],
          0.027,
          Part.glow,
          HEAD,
        ),
      );
      B.loft(
        [
          ring(B.eye[1] + 0.02, 0.098, 0.02),
          ring(B.eye[1] + 0.09, 0.094, 0.02),
          ring(B.eye[1] + 0.142, 0.045, 0.02),
        ],
        Part.gear,
        HEAD,
        { n: 10 },
      );
    },
  },
];
