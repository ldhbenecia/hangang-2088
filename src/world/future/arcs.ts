import { spineModules } from './posts';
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

// 척추의 배 밑: 갈비, 빛의 줄, 매달린 복도. 길은 그 아래로 지나간다
function vault(k: Kit, u: number, step: number): void {
  const { a, rng } = k;
  const steel: Skin = { ...k.shell, param: 0 };
  const put = (p: Beam['a'], q: Beam['b'], size: number, s: Skin, depth = size): void => {
    k.shape.beams.push({ a: p, b: q, size, depth, skin: s, near: true });
  };
  const half = a.d / 2;
  for (const e of [-0.5, 0]) {
    const x = u + e * step;
    put([x, 23, -half], [x, 23, half], 1.1, steel, 2);
    for (const s of [-1, 1]) put([x, 23, s * (half - 9)], [x, 17.5, s * (half - 1)], 0.8, steel);
  }
  for (const v of [-0.3, 0, 0.3])
    put(
      [u - step * 0.44, 22.4, v * a.d],
      [u + step * 0.44, 22.4, v * a.d],
      0.35,
      glow(v === 0 ? HUE.white : k.hue, v === 0 ? 0.35 : 0.5),
    );
  for (const v of [-0.17, 0.15])
    put([u - step / 2, 21.6, v * a.d], [u + step / 2, 21.6, v * a.d], 0.8, steel);
  // 땅이 높아져 머리 위가 좁은 곳에는 복도를 달지 않는다
  const near = [...a.feet].sort(
    (p, q) => Math.abs(toLocal(a, p.x, p.z)[0] - u) - Math.abs(toLocal(a, q.x, q.z)[0] - u),
  )[0];
  if ((near?.ground ?? a.ground) - a.ground > 6) return;
  // 양옆에 매달린 복도
  for (const s of [-1, 1]) {
    const v = s * (half - 3.4);
    put([u - step / 2, 14, v], [u + step / 2, 14, v], 3.4, steel, 0.5);
    put([u - step / 2, 15.2, v - s * 1.6], [u + step / 2, 15.2, v - s * 1.6], 0.14, steel);
    put(
      [u - step / 2, 13.7, v - s * 1.5],
      [u + step / 2, 13.7, v - s * 1.5],
      0.18,
      glow(k.hue, 0.45),
    );
    for (const e of [-0.33, 0.33]) put([u + e * step, 14, v], [u + e * step, 23, v], 0.18, steel);
  }
  if (rng.chance(0.5)) {
    const v = rng.range(-0.25, 0.25) * a.d;
    put([u, 22, v], [u, 17, v], 0.12, steel);
    put([u - 2.6, 16.4, v], [u + 2.6, 16.4, v], 1.6, k.hive, 1.2);
  }
}

const BUILD: Record<PlanArc['form'], (k: Kit) => void> = {
  // 1 km를 이어 가는 척추. 길 위에서는 떠서 지나가고 남쪽으로 갈수록 등이 솟는다
  spine(k) {
    const { a, rng } = k;
    for (const f of a.feet) {
      const [u, v] = toLocal(a, f.x, f.z);
      const y = f.ground - a.ground;
      if (f.w < 8) add(k, box(y - 3, 25, f.w, f.d, { u, v, r: 1 }), k.shell);
      else
        add(k, box(y - 2, y + 9, f.w, f.d, { u, v, r: 1 }), k.hive, {
          top: k.garden,
          belts: { hue: k.hue, at: [1], power: 0.5 },
        });
    }
    const n = spineModules(a.w);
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
      vault(k, u, step);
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
    const n = 72;
    const wide = 15;
    const step = (Math.PI * 2) / n;
    const rise = 26; // m, 고리의 기울기. cos의 합이라 고리 전체가 평면 하나에 놓인다
    const tilt = [(rise * Math.cos(0.7)) / R, (rise * Math.sin(0.7)) / R] as const;
    const mid = a.height - 40;
    const yAt = (t: number): number => mid + rise * Math.cos(t + 0.7);
    const on = (t: number, r: number): [number, number] => [Math.cos(t) * r, -Math.sin(t) * r];
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) * step;
      const bay = Math.floor(i / 3);
      const [u, v] = on(t, R);
      const wedge = {
        u,
        v,
        turn: t + Math.PI / 2,
        tilt,
        pts: [
          on(i * step, R + wide),
          on((i + 1) * step, R + wide),
          on((i + 1) * step, R - wide),
          on(i * step, R - wide),
        ],
      };
      const s = bay % 12 === 0 ? k.pale : bay % 6 < 2 ? k.shell : bay % 6 < 4 ? k.glass : k.hive;
      add(k, box(mid - 15, mid + 13, (R + wide) * step, wide * 2, wedge), s, {
        round: 0,
        from: i * (R + wide) * step,
        top: bay % 4 === 0 ? { ...k.garden, type: SKIN.farm } : k.garden,
        belts: { hue: k.hue, at: [0, 1], power: 0.6 },
      });
      if (i % 12 === 5)
        add(
          k,
          box(yAt(t) + 10, yAt(t) + 44 + (bay % 3) * 16, 17, 17, {
            u,
            v,
            turn: t + Math.PI / 2,
            r: 6,
          }),
          k.glass,
          { round: 3, belts: { hue: k.hue, at: [1], power: 0.6 } },
        );
    }
    for (const f of a.feet) {
      const [u, v] = toLocal(a, f.x, f.z);
      const t = Math.atan2(-v, u);
      const y = yAt(t) - 11;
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
