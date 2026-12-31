import { Cloud, Move, type CloudData, type V3 } from './cloud';

// 모두 m, y는 위, 앞은 +z. 발밑이나 가운데가 원점이다
const PI2 = Math.PI * 2;

// 민화의 호랑이와 까치. 앉은키 44 m
export function tiger(): CloudData {
  const c = new Cloud(2088, 0.34);
  const k = 4.4;
  const at = (x: number, y: number, z: number): V3 => [x * k, y * k, z * k];
  const r = (x: number, y: number, z: number): V3 => [x * k, y * k, z * k];
  // 줄무늬: 옆구리에서 등으로 휘어 오르는 어두운 띠
  const striped = (p: V3): boolean => {
    const [x, y] = [Math.abs(p[0]) / k, p[1] / k];
    return Math.sin(y * 5.2 + x * 1.6 + Math.sin(x * 3) * 0.5) > -0.45 || x < 0.5;
  };
  const fur = { color: 'neonOrange', keep: striped } as const;
  c.ball(at(0, 3.5, -0.7), r(2.1, 3.3, 2.1), 5200, fur);
  for (const m of [-1, 1]) {
    c.ball(at(m * 1.85, 1.42, -0.1), r(1.25, 1.4, 1.9), 1700, fur);
    c.tube(
      [at(m * 1.0, 4.6, 0.9), at(m * 1.12, 2.4, 1.6), at(m * 1.05, 0.5, 1.9)],
      () => 0.56 * k,
      1500,
      fur,
    );
    c.ball(at(m * 1.08, 0.36, 2.25), r(0.72, 0.38, 0.85), 700, { color: 'neonAmber' });
    c.ball(at(m * 2.0, 0.34, 1.75), r(0.62, 0.34, 0.9), 500, { color: 'neonAmber' });
    for (let i = -1; i <= 1; i++)
      c.line([at(m * 1.08 + i * 0.24, 0.5, 2.95), at(m * 1.08 + i * 0.24, 0.12, 3.08)], 24, {
        color: 'neonWhite',
      });
    // 귀, 부리부리한 눈, 눈썹, 수염
    c.ball(at(m * 1.45, 9.55, 0.5), r(0.6, 0.62, 0.32), 600, { color: 'neonOrange' });
    c.ring(at(m * 1.45, 9.55, 0.84), 0.3 * k, 90, { color: 'neonRed' });
    const eye = at(m * 0.82, 8.3, 2.38);
    for (const [q, n] of [
      [0.56, 260],
      [0.5, 220],
      [0.44, 180],
    ] as const)
      c.ring(eye, q * k, n, { color: 'neonAmber', gain: 1.6 });
    for (let q = 0.03; q < 0.2; q += 0.035)
      c.ring([eye[0] + m * 0.1 * k, eye[1] + 0.06 * k, eye[2] + 0.4], q * k, 60, {
        color: 'neonCyan',
        gain: 1.8,
      });
    for (let i = 0; i < 3; i++)
      c.line(
        [
          at(m * 0.35, 9.0 + i * 0.13, 2.2),
          at(m * 0.95, 9.25 + i * 0.17, 2.0),
          at(m * 1.6, 8.95 + i * 0.2, 1.45),
        ],
        90,
        { color: 'neonWhite' },
      );
    for (let i = 0; i < 4; i++)
      c.line(
        [
          at(m * 0.75, 7.25 - i * 0.12, 2.6),
          at(m * 2.1, 7.45 - i * 0.28, 2.9),
          at(m * 3.3, 7.2 - i * 0.5, 2.5),
        ],
        110,
        { color: 'neonWhite', gain: 0.8 },
      );
    c.ball(at(m * 0.55, 7.15, 2.15), r(0.72, 0.52, 0.55), 700, { color: 'neonWhite', gain: 0.8 });
    // 볼과 어깨의 굽은 무늬
    for (let i = 0; i < 4; i++)
      c.line(
        [
          at(m * 2.02, 8.9 - i * 0.5, 0.9),
          at(m * 1.7, 8.7 - i * 0.48, 1.75),
          at(m * 1.35, 8.75 - i * 0.48, 2.05),
        ],
        80,
        { color: 'neonRed', gain: 1.2 },
      );
  }
  c.ball(at(0, 7.95, 0.85), r(2.05, 1.8, 1.6), 3400, fur);
  c.ball(at(0, 3.9, 0.75), r(1.15, 2.2, 1.05), 1500, { color: 'neonWhite', gain: 0.7 });
  c.ball(at(0, 7.62, 2.72), r(0.34, 0.2, 0.2), 260, { color: 'neonMagenta', gain: 1.6 });
  c.line(
    [
      at(-0.95, 6.95, 2.55),
      at(-0.45, 6.72, 2.8),
      at(0, 7.35, 2.85),
      at(0.45, 6.72, 2.8),
      at(0.95, 6.95, 2.55),
    ],
    220,
    {
      color: 'neonRed',
      gain: 1.5,
    },
  );
  const bands = (p: V3): boolean => Math.sin((p[1] / k) * 6 + p[0] / k) > -0.3;
  c.tube(
    [
      at(1.4, 0.8, -2),
      at(3.4, 0.9, -2),
      at(4.6, 2.6, -1.6),
      at(3.6, 4.4, -1.4),
      at(4.3, 6.2, -1.2),
      at(5.6, 6.6, -1),
    ],
    (t) => (0.36 - 0.1 * t) * k,
    2200,
    { color: 'neonOrange', keep: bands },
  );
  // 소나무 가지와 까치
  c.tube(
    [at(-9, 6.4, -1.5), at(-7, 7.6, -1), at(-5, 7.5, -0.4), at(-3.4, 8.3, 0.2)],
    (t) => (0.3 - 0.2 * t) * k,
    1200,
    {
      color: 'neonRed',
      gain: 0.7,
    },
  );
  for (const [x, y, z] of [
    [-8, 7.9, -1.2],
    [-6.2, 8.4, -0.9],
    [-5.2, 7, -0.6],
    [-3.6, 8.9, 0.1],
  ] as const)
    for (let i = 0; i < 46; i++) {
      const a = (i / 46) * Math.PI;
      c.line(
        [at(x, y, z), at(x + Math.cos(a) * 1.05, y + Math.sin(a) * 0.7, z + ((i % 5) - 2) * 0.12)],
        14,
        {
          color: 'neonTeal',
        },
      );
    }
  c.ball(at(-5.4, 9.2, -0.2), r(0.75, 0.42, 0.4), 700, { color: 'neonCyan' });
  c.ball(at(-4.72, 9.72, -0.1), r(0.32, 0.3, 0.28), 300, { color: 'neonCyan' });
  c.line([at(-4.45, 9.72, -0.1), at(-4.05, 9.62, -0.1)], 40, { color: 'neonAmber', gain: 1.6 });
  c.line([at(-5.9, 9.15, -0.2), at(-7.0, 8.95, -0.3), at(-8.0, 9.25, -0.4)], 160, {
    color: 'neonWhite',
  });
  c.line([at(-5.9, 9.05, -0.2), at(-7.0, 8.8, -0.3), at(-7.9, 8.95, -0.4)], 160, {
    color: 'neonCyan',
  });
  for (const m of [-1, 1])
    for (let f = 0; f < 7; f++)
      c.line(
        [at(-5.3, 9.35, -0.2 + m * 0.3), at(-5.7 - f * 0.16, 9.7, -0.2 + m * (1.9 - f * 0.17))],
        60,
        {
          color: f < 2 ? 'neonWhite' : 'neonCyan',
          move: [Move.flap, 5, m],
        },
      );
  return c.done();
}

// 일월오봉: 해와 달, 다섯 봉우리, 폭포, 물결, 양쪽의 소나무. 폭 170 m
export function sunMoonPeaks(): CloudData {
  const c = new Cloud(5, 0.7 / 1.9);
  const PEAKS = [
    { x: 0, h: 66, w: 40, z: 0 },
    { x: -31, h: 52, w: 30, z: 5 },
    { x: 31, h: 52, w: 30, z: 5 },
    { x: -58, h: 40, w: 26, z: 10 },
    { x: 58, h: 40, w: 26, z: 10 },
  ];
  for (const p of PEAKS) {
    const edge = (t: number, s: number): V3 => {
      const a = Math.abs(t);
      return [
        p.x + t * p.w * 0.62,
        8 + (p.h - 8) * s * (1 - a ** 1.7) + Math.sin(t * 9 + p.x) * 1.1 * a,
        p.z + (1 - a) * 6 * s,
      ];
    };
    for (let q = 0; q < 9; q++) {
      const s = 1 - q * 0.115;
      const path = Array.from({ length: 21 }, (_, i) => edge(i / 10 - 1, s));
      c.line(path, q === 0 ? 700 : 200, {
        color: q === 0 ? 'neonCyan' : 'neonTeal',
        gain: q === 0 ? 1.5 : 0.55 - q * 0.03,
      });
    }
  }
  const disc = (x: number, y: number, r: number, color: 'neonRed' | 'neonWhite'): void => {
    c.ring([x, y, 0], r, 500, { color, gain: 1.6 });
    for (let i = 0; i < 700; i++) {
      const q = r * Math.sqrt((i + 0.5) / 700);
      const a = i * 2.39996;
      c.add([x + Math.cos(a) * q, y + Math.sin(a) * q, 0], [0, 0, 0], { color, gain: 0.8 });
    }
  };
  disc(52, 74, 10, 'neonRed'); // 그림에서 해는 오른쪽, 달은 왼쪽이다
  disc(-52, 74, 10, 'neonWhite');
  for (const m of [-1, 1]) {
    for (let i = 0; i < 7; i++)
      c.line(
        [
          [m * 17 + i * 0.5, 36, 9],
          [m * 18 + i * 0.6, 20, 11],
          [m * 19 + i * 0.8, 8, 13],
        ],
        130,
        {
          color: 'neonWhite',
          move: [Move.drift, 0.4, i],
        },
      );
    for (const [x, y] of [
      [80, 0],
      [88, -2],
    ] as const) {
      c.tube(
        [
          [m * x, y, 14],
          [m * (x - 2), y + 20, 14],
          [m * (x + 1), y + 44, 14],
        ],
        (t) => 1.5 - t,
        900,
        {
          color: 'neonRed',
          gain: 0.8,
        },
      );
      for (let q = 0; q < 5; q++)
        c.ball([m * (x - 4 + (q % 2) * 8), y + 24 + q * 6, 14], [7 - q * 0.6, 2.4, 4], 240, {
          color: 'neonTeal',
          gain: 0.8,
        });
    }
  }
  for (let row = 0; row < 4; row++)
    for (let i = 0; i < 26; i++) {
      const x = -90 + i * 7.2 + (row % 2) * 3.6;
      for (const r of [3.4, 2.3, 1.2])
        for (let q = 0; q < 16; q++) {
          const a = (q / 15) * Math.PI;
          c.add([x + Math.cos(a) * r, 6 - row * 2 + Math.sin(a) * r, 16 + row * 2], [0, 0, 0], {
            color: r > 3 ? 'neonWhite' : 'neonCyan',
            gain: 0.7,
            move: [Move.drift, 1.4, row],
          });
        }
    }
  return c.done();
}

// 고래. 길이 120 m, 머리가 +x
export function whale(): CloudData {
  const c = new Cloud(77, 0.5);
  const L = 120;
  const x = (t: number): number => (0.5 - t) * L;
  const radius = (t: number): number =>
    13.5 * Math.sin(Math.PI * Math.min(1, t * 0.92 + 0.06) ** 0.72) ** 0.8 + 0.8;
  const swim = (t: number): readonly [number, number, number] => [Move.swim, t, 0];
  const RINGS = 150;
  const TURN = 72;
  for (let i = 0; i < RINGS; i++) {
    const t = (i + 0.5) / RINGS;
    const r = radius(t * 0.93);
    for (let q = 0; q < TURN; q++) {
      const a = ((q + (i % 2) / 2) / TURN) * PI2;
      const [ny, nz] = [Math.sin(a), Math.cos(a)];
      const belly = ny < -0.25 && t < 0.55;
      if (belly && q % 3 === 0) continue; // 배의 주름
      c.add([x(t * 0.93), ny * r * (ny < 0 ? 0.85 : 1), nz * r], [0, ny, nz], {
        color: belly ? 'neonWhite' : t % 0.12 < 0.012 ? 'neonMagenta' : 'neonCyan',
        gain: belly ? 0.8 : 1,
        move: swim(t * 0.93),
      });
    }
  }
  for (const m of [-1, 1]) {
    c.sheet(
      (u, v) => {
        const len = u * 24;
        return [x(0.93) - len * 0.75 - v * 9 * (1 - u * 0.75) + 4, 0, m * len];
      },
      40,
      16,
      (u) => ({ color: 'neonCyan', move: swim(0.94 + u * 0.08) }),
    );
    c.sheet(
      (u, v) => [x(0.27) - u * 16 - v * 8 * (1 - u * 0.6), -7 - u * 10, m * (11 + u * 24)],
      44,
      16,
      () => ({ color: 'neonCyan', move: swim(0.3) }),
    );
    for (const r of [0.5, 1, 1.5])
      c.ring([x(0.15), -1.5, m * radius(0.15) * 1.01], r, 40, {
        color: 'neonAmber',
        gain: 2,
        move: swim(0.15),
      });
    c.line(
      [
        [x(0.01), -2.5, m * 3],
        [x(0.08), -4.5, m * 10],
        [x(0.17), -4, m * 12.8],
      ],
      200,
      { color: 'neonWhite', gain: 1.4, move: swim(0.08) },
    );
  }
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * PI2;
    c.line(
      [
        [x(0.2), 12, 0],
        [x(0.2) + Math.cos(a) * 3, 27, Math.sin(a) * 3],
        [x(0.2) + Math.cos(a) * 9, 22, Math.sin(a) * 9],
      ],
      50,
      { color: 'neonWhite', move: [Move.drift, 0.8, i] },
    );
  }
  return c.done();
}

// 학 아홉 마리가 엇갈려 줄지어 난다. 타워 사이를 지나므로 폭을 70 m 안에 둔다. 앞이 +x
export function cranes(): CloudData {
  const c = new Cloud(9, 0.42);
  for (let i = 0; i < 9; i++) {
    const side = i % 2 ? 1 : -1;
    const n = Math.ceil(i / 2);
    const [ox, oy, oz] = [(4 - i) * 23, Math.sin(i * 2.3) * 7, i ? side * (9 + n * 1.5) : 0];
    const at = (x: number, y: number, z: number): V3 => [ox + x, oy + y, oz + z];
    c.ball(at(0, 0, 0), [6.5, 2.1, 2.1], 700, { color: 'neonWhite', gain: 0.6 });
    c.tube(
      [at(5.5, 0.6, 0), at(9, 2, 0), at(13, 1.6, 0), at(16, 2.2, 0)],
      (t) => 0.9 - 0.45 * t,
      420,
      {
        color: 'neonWhite',
      },
    );
    c.ball(at(16.6, 2.9, 0), [0.9, 0.5, 0.6], 90, { color: 'neonRed', gain: 2 });
    c.line([at(17, 2.2, 0), at(20.5, 1.7, 0)], 60, { color: 'neonAmber', gain: 1.4 });
    for (const m of [-1, 1]) {
      c.line([at(-5.5, -0.4, m * 0.5), at(-17, -1.2, m * 0.7)], 110, { color: 'neonRed' });
      for (let f = 0; f < 16; f++) {
        const u = f / 15;
        for (let q = 0; q < 34; q++) {
          const v = q / 33;
          const span = 1.6 + u * 17;
          const chord = (8.5 - u * 3.5) * v;
          c.add(at(3.6 - u * 2.4 - chord, 1, m * (span + v * u * 3)), [0, 0, 0], {
            color: v > 0.72 ? 'neonCyan' : 'neonWhite',
            gain: v > 0.72 ? 0.5 : 0.28,
            move: [Move.flap, span, i * 0.7],
          });
        }
      }
    }
  }
  return c.done();
}

// 연꽃. 지름 44 m
export function lotus(): CloudData {
  const c = new Cloud(31, 0.3);
  for (let ring = 0; ring < 3; ring++) {
    const n = 8 + ring * 2;
    const len = 12 + ring * 4.5;
    for (let i = 0; i < n; i++) {
      const dir = ((i + (ring % 2) / 2) / n) * PI2;
      const [cx, sz] = [Math.cos(dir), Math.sin(dir)];
      c.sheet(
        (u, v) => {
          const out = 3 + u * len * 0.55;
          const w =
            Math.sin(Math.PI * Math.min(1, u * 0.86 + 0.1)) ** 0.8 * (4.6 + ring) * (v * 2 - 1);
          const y = 3 + u * len * 0.85 + (v * 2 - 1) ** 2 * 1.8;
          return [cx * out - sz * w, y, sz * out + cx * w];
        },
        34,
        17,
        (u, v) => {
          const rim = u > 0.93 || Math.abs(v - 0.5) > 0.45;
          return {
            color: rim ? 'neonWhite' : u < 0.35 ? 'neonAmber' : 'neonMagenta',
            gain: rim ? 1.4 : 0.9,
            move: [Move.bloom, u * (0.55 + ring * 0.35), dir],
          };
        },
      );
    }
  }
  c.ball([0, 5, 0], [3.2, 2, 3.2], 500, { color: 'neonAmber', gain: 1.5 });
  for (let r = 9; r < 24; r += 2.4)
    c.ring([0, 0.6, 0], r, 260, { color: 'neonTeal', gain: 0.7 }, 'flat');
  return c.done();
}

// 달에서 절구질하는 토끼 둘. 지름 130 m, 앞이 +z
export function moonRabbits(): CloudData {
  const c = new Cloud(15, 0.75 / 1.15);
  const R = 65;
  const craters = Array.from({ length: 15 }, () => {
    const a = c.rng.range(0, PI2);
    const y = c.rng.range(-0.8, 0.9);
    const k = Math.sqrt(1 - y * y);
    return { p: [Math.cos(a) * k, y, Math.sin(a) * k] as V3, r: c.rng.range(0.12, 0.3) };
  });
  const keep = (p: V3): boolean =>
    !craters.some((q) => {
      const d = Math.hypot(p[0] / R - q.p[0], p[1] / R - q.p[1], p[2] / R - q.p[2]);
      return d < q.r && d > q.r * 0.8;
    });
  c.ball([0, 0, 0], [R, R, R], 13000, { color: 'neonAmber', gain: 0.75, keep });
  const z = R + 6;
  for (const m of [-1, 1]) {
    const at = (x: number, y: number, d = 0): V3 => [m * x, y, z + d];
    const fur = { color: 'neonCyan', gain: 1.2 } as const;
    c.ball(at(25, -14), [10, 14, 8], 1500, fur);
    c.ball(at(20, 5, 1), [8, 7.5, 7], 1100, fur);
    c.tube(
      [at(22, 11), at(24, 21), at(28, 30)],
      (t) => 2.3 * Math.sin(Math.PI * (0.15 + t * 0.8)),
      500,
      fur,
    );
    c.tube(
      [at(17, 11), at(17, 22), at(19, 32)],
      (t) => 2.3 * Math.sin(Math.PI * (0.15 + t * 0.8)),
      500,
      fur,
    );
    c.ball(at(24, -28, 3), [11, 3.4, 5], 600, fur);
    c.ball(at(36, -18), [3.4, 3.4, 3.4], 240, { color: 'neonWhite' });
    c.ball(at(15, 6.5, 6.5), [1.2, 1.2, 1], 90, { color: 'neonRed', gain: 2 });
    const beat = [Move.pound, 7, m > 0 ? 0 : Math.PI] as const;
    c.tube([at(19, -7, 5), at(12, -1, 6), at(6, 4, 4)], () => 1.7, 420, { ...fur, move: beat });
    c.line([at(6, 24, 4), at(3.5, -12, 2)], 260, { color: 'neonWhite', gain: 1.6, move: beat });
    c.ball(at(3.5, -14, 2), [2.6, 5, 2.6], 320, { color: 'neonWhite', move: beat });
  }
  c.sheet(
    (u, v) => {
      const a = u * PI2;
      const r = 12 - Math.sin(v * Math.PI) * 4;
      return [Math.cos(a) * r, -34 + v * 18, z + 2 + Math.sin(a) * r * 0.7];
    },
    70,
    18,
    (_, v) => ({ color: v > 0.9 || v < 0.08 ? 'neonWhite' : 'neonMagenta', gain: 1.2 }),
  );
  return c.done();
}
