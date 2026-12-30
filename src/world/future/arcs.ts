import { createRng } from '../../core/random';
import type { PlanArc } from './plan';
import { section, type Beam, type Section, type Shape, type Volume } from './shape';
import { toLocal } from './siting';
import { glow, HUE, SKIN, type Hue, type Skin, type SkinType } from './skin';

const skin = (type: SkinType, hex: number, hue: Hue, seed: number, param = 0.5): Skin => ({
  type,
  hex,
  hue,
  seed,
  param,
});

const seedOf = (name: string): number =>
  Array.from(name).reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);

interface Kit {
  a: PlanArc;
  shape: Shape;
  hue: Hue;
  shell: Skin;
  pale: Skin; // 밝은 판은 몇 군데에만
  glass: Skin;
  hive: Skin;
  under: Skin;
  garden: Skin;
  rng: ReturnType<typeof createRng>;
}

export function arcShape(a: PlanArc): Shape {
  const seed = seedOf(a.name);
  const hue: Hue = {
    spine: HUE.magenta,
    terrace: HUE.cyan,
    ring: HUE.cyan,
    bridge: HUE.amber,
    spire: HUE.teal,
  }[a.form];
  const k: Kit = {
    a,
    hue,
    rng: createRng(seed),
    shape: { volumes: [], beams: [] },
    shell: skin(SKIN.panel, 0x2f383c, hue, seed & 255),
    glass: skin(SKIN.glass, 0x141a1e, hue, (seed >> 3) & 255, 0.8),
    pale: skin(SKIN.ceramic, 0x74736c, hue, seed & 255),
    hive: skin(SKIN.hive, 0x333c40, hue, (seed >> 5) & 255),
    under: skin(SKIN.under, 0x20272a, hue, (seed >> 7) & 255, 0.8),
    garden: skin(SKIN.garden, 0x39444a, hue, (seed >> 9) & 255),
  };
  BUILD[a.form](k);
  return k.shape;
}

const add = (k: Kit, secs: Section[], s: Skin, o: Partial<Volume> = {}): void => {
  k.shape.volumes.push({ secs, skin: s, round: 2, solid: true, under: k.under, ...o });
};
const box = (y0: number, y1: number, w: number, d: number, o: Partial<Section> = {}): Section[] => [
  section(y0, w, d, o),
  section(y1, w, d, o),
];

const BUILD: Record<PlanArc['form'], (k: Kit) => void> = {
  // 1 km를 이어 가는 척추. 길 위에서는 떠서 지나가고 남쪽으로 갈수록 등이 솟는다
  spine(k) {
    const { a, rng } = k;
    for (const f of a.feet) {
      const [u, v] = toLocal(a, f.x, f.z);
      add(k, box(-3, 25, f.w * 0.9, f.d * 0.62, { u, v, r: 2 }), k.hive);
    }
    const n = Math.max(6, Math.round(a.w / 44));
    const step = a.w / n;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const u = -a.w / 2 + step * (i + 0.5);
      const wave = 0.5 + 0.5 * Math.sin(t * 9.4 + 0.6);
      const top = 44 + (a.height - 44) * (0.22 + 0.78 * t) * (0.35 + 0.65 * wave);
      const lean = (i % 2 ? 1 : -1) * 5;
      add(k, box(24, 42, step + 0.6, a.d, { u, r: 1 }), i % 3 === 1 ? k.glass : k.shell, {
        round: 1,
        top: k.garden,
        belts: { hue: k.hue, at: [0], power: 0.6 },
      });
      if (top < 62) continue;
      add(
        k,
        [
          section(42, step * 0.86, a.d * 0.8, { u, r: 4 }),
          section(top * 0.7, step * 0.8, a.d * 0.66, { u, v: lean, r: 6 }),
          section(top, step * 0.62, a.d * 0.42, { u, v: lean * 1.8, r: 8 }),
        ],
        i % 2 ? k.hive : k.glass,
        { round: 3, top: k.garden, seams: { hue: k.hue, every: 8, power: 0.5 } },
      );
      if (rng.chance(0.5)) mast(k, u, top, lean * 1.8, rng.range(14, 36));
    }
    for (const s of [-1, 1])
      k.shape.beams.push({
        a: [-a.w / 2, 41, s * (a.d / 2 + 0.6)],
        b: [a.w / 2, 41, s * (a.d / 2 + 0.6)],
        size: 1,
        skin: glow(k.hue, 0.65),
      });
  },

  // 두 봉우리로 갈라지는 계단식 산. 가운데 골짜기에 정원이 걸린다
  terrace(k) {
    const { a, rng } = k;
    for (const u of [-0.42, -0.14, 0.14, 0.42])
      for (const v of [-0.38, 0.38])
        add(k, box(-3, 27, 14, 14, { u: u * a.w, v: v * a.d, r: 7 }), k.shell);
    add(k, box(26, 62, a.w * 1.06, a.d * 1.06, { r: 16 }), k.glass, {
      round: 4,
      top: k.garden,
      belts: { hue: k.hue, at: [0, 1], power: 0.6 },
    });
    for (const s of [-1, 1]) {
      const peak = s > 0 ? a.height : a.height * 0.74;
      const n = 9;
      for (let i = 0; i < n; i++) {
        const t = i / n;
        const w = a.w * (0.5 - 0.36 * t);
        add(
          k,
          box(
            62 + (peak - 62) * t,
            62 + (peak - 62) * ((i + 1) / n) - 3,
            w,
            a.d * (0.96 - 0.62 * t),
            {
              u: s * (a.w * 0.52 - w / 2 - 10 * t),
              v: rng.range(-5, 5),
              r: 10,
            },
          ),
          i % 3 === 0 ? k.hive : i % 3 === 1 ? k.shell : k.glass,
          { round: 3, top: k.garden, belts: { hue: k.hue, at: [1], power: 0.45 } },
        );
        add(
          k,
          box(
            58 + (peak - 62) * ((i + 1) / n),
            63 + (peak - 62) * ((i + 1) / n),
            w * 0.7,
            a.d * (0.7 - 0.5 * t),
            {
              u: s * (a.w * 0.52 - w / 2 - 10 * t),
            },
          ),
          k.under,
          { solid: false },
        );
      }
      mast(k, s * a.w * 0.42, peak - 4, 0, 60);
    }
    for (const [y, h] of [
      [a.height * 0.34, 12],
      [a.height * 0.56, 16],
    ] as const)
      add(k, box(y, y + h, a.w * 0.8, a.d * 0.3, { r: 6 }), k.glass, {
        round: 3,
        top: k.garden,
        belts: { hue: k.hue, at: [0], power: 0.7 },
      });
  },

  // 비스듬히 기운 채 떠 있는 고리와 기댄 다리 셋
  ring(k) {
    const { a } = k;
    const R = a.w / 2 - 18;
    const n = 48;
    const tilt = 26;
    const yAt = (t: number): number => a.height - 40 + tilt * Math.cos(t + 0.7);
    for (let i = 0; i < n; i++) {
      const t = ((i + 0.5) / n) * Math.PI * 2;
      const y = yAt(t);
      const seg = (2 * Math.PI * (R + 14)) / n + 1.5;
      const at = { u: Math.cos(t) * R, v: -Math.sin(t) * R, turn: t + Math.PI / 2, r: 3 };
      const s = i % 24 < 2 ? k.pale : i % 12 < 4 ? k.shell : i % 12 < 9 ? k.glass : k.hive;
      add(k, box(y - 15, y + 13, seg, 30, at), s, {
        round: 1,
        top: i % 4 === 0 ? { ...k.garden, type: SKIN.farm } : k.garden,
        belts: { hue: k.hue, at: [0, 1], power: 0.6 },
      });
      if (i % 8 === 3)
        add(k, box(y + 12, y + 44 + (i % 3) * 16, 17, 17, { ...at, r: 6 }), k.glass, {
          belts: { hue: k.hue, at: [1], power: 0.6 },
        });
    }
    for (const f of a.feet) {
      const [u, v] = toLocal(a, f.x, f.z);
      const t = Math.atan2(-v, u);
      const y = yAt(t) - 14;
      const [ru, rv] = [Math.cos(t) * R, -Math.sin(t) * R];
      add(
        k,
        [
          section(-4, 30, 30, { u, v, r: 9 }),
          section(y * 0.5, 17, 17, { u: (u + ru) / 2, v: (v + rv) / 2, r: 7 }),
          section(y, 28, 28, { u: ru, v: rv, r: 10 }),
        ],
        { ...k.glass, type: SKIN.lift },
        { round: 3, seams: { hue: k.hue, every: 4, power: 0.6 } },
      );
    }
  },

  // 큰길을 타고 앉은 문. 다리 둘 위에 도시 한 조각이 얹힌다
  bridge(k) {
    const { a, rng } = k;
    for (const f of a.feet) {
      const [u, v] = toLocal(a, f.x, f.z);
      const s = Math.sign(v) || 1;
      add(
        k,
        [
          section(-3, f.w * 0.8, f.d * 0.8, { u, v, r: 5 }),
          section(a.height * 0.45, f.w * 0.62, f.d * 0.72, { u: u * 0.6, v: v + s * 8, r: 6 }),
          section(a.height * 0.8, f.w * 0.9, f.d, { u: 0, v: s * a.d * 0.36, r: 8 }),
        ],
        s > 0 ? k.shell : k.glass,
        { round: 3, seams: { hue: k.hue, every: 4, power: 0.6 } },
      );
    }
    for (let i = 0; i < 4; i++) {
      const y = a.height * (0.76 + 0.068 * i);
      add(
        k,
        box(y, y + a.height * 0.062, a.w * rng.range(0.8, 1.25), a.d * (1.16 - 0.2 * i), {
          v: rng.range(-8, 8),
          r: 7,
        }),
        [k.glass, k.hive, k.shell, k.glass][i] ?? k.glass,
        { round: 3, top: k.garden, belts: { hue: k.hue, at: [0], power: 0.65 } },
      );
    }
    add(k, box(a.height * 0.38, a.height * 0.41, a.w * 0.4, a.d * 0.86, { r: 4 }), k.glass, {
      top: k.garden,
      belts: { hue: k.hue, at: [0], power: 0.6 },
    });
    mast(k, a.w * 0.2, a.height * 1.01, 20, 54);
    mast(k, -a.w * 0.24, a.height * 1.01, -14, 30);
  },

  // 옛 탑을 가운데 두고 자란 첨탑. 버팀대 셋이 꼭대기에서 만나고 고리가 층층이 뜬다
  spire(k) {
    const { a } = k;
    const H = a.height;
    for (let i = 0; i < 3; i++) {
      const t = (i / 3) * Math.PI * 2 + 0.3;
      const at = (r: number): Partial<Section> => ({
        u: Math.cos(t) * r,
        v: -Math.sin(t) * r,
        turn: t,
      });
      add(
        k,
        [
          section(-6, 9, 6, { ...at(34), r: 2.5 }),
          section(H * 0.34, 6.5, 4.5, { ...at(19), r: 2 }),
          section(H * 0.72, 5, 4, { ...at(15), r: 2 }),
          section(H * 0.86, 3, 3, { ...at(1.5), r: 1.4 }),
        ],
        k.shell,
        { seams: { hue: k.hue, every: 6, power: 0.7 } },
      );
    }
    add(k, [section(H * 0.84, 6, 6, { r: 3 }), section(H * 1.12, 1, 1, { r: 0.5 })], k.shell, {
      belts: { hue: HUE.red, at: [1], power: 0.8 },
    });
    for (const [y, r, w] of [
      [0.3, 30, 4],
      [0.46, 25, 3],
      [0.6, 34, 6],
      [0.76, 20, 3],
    ] as const) {
      const n = 24;
      for (let i = 0; i < n; i++) {
        const t = (i / n) * Math.PI * 2;
        const q = ((i + 1) / n) * Math.PI * 2;
        const p = (x: number, dy: number, out: number): Beam['a'] => [
          Math.cos(x) * (r + out),
          H * y + dy,
          -Math.sin(x) * (r + out),
        ];
        k.shape.beams.push({
          a: p(t, 0, 0),
          b: p(q, 0, 0),
          size: w,
          depth: 2.4,
          skin: { ...k.shell, param: 0 },
        });
        k.shape.beams.push({
          a: p(t, -0.6, w / 2),
          b: p(q, -0.6, w / 2),
          size: 0.9,
          skin: glow(k.hue, 0.75),
        });
      }
    }
  },
};

function mast(k: Kit, u: number, y: number, v: number, h: number): void {
  k.shape.beams.push({
    a: [u, y - 1, v],
    b: [u, y + h, v],
    size: 1.3,
    skin: { ...k.shell, param: 0 },
  });
  k.shape.beams.push({
    a: [u, y + h, v],
    b: [u, y + h + 2, v],
    size: 2,
    skin: glow(HUE.red, 0.8, 1),
  });
}
