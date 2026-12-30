import { Joint, Part, SIDES, type Builder } from './robotBuilder';

const { shell, dark, accent, beacon, screen, ring, metal, trim, lamp } = Part;

function rotor(B: Builder, x: number, y: number, z: number, r: number, light: number): void {
  const n = B.near ? 10 : 4;
  B.prism(n, r, r, y - r * 0.16, y + r * 0.16, trim, -1, 1, 1, x, z);
  B.ring(n, r * 0.84, r * 1.02, y + r * 0.17, light, x, z);
  if (B.near)
    B.joint([x, y, z], Joint.spin, 27, () => {
      B.box(x - r * 0.85, x + r * 0.85, y, y, z - r * 0.09, z + r * 0.09, dark, ['py', 'ny']);
    });
}

export const AIR_BODIES = {
  // 외벽 간판을 고치는 여섯 다리 로봇, 폭 2.4 m. +z가 벽 바깥, y가 위
  fixer: (B: Builder): void => {
    B.shell(
      [
        { y: -0.55, x: 0.26, z0: 0.25, z1: 0.62, c: 0.09 },
        { y: -0.15, x: 0.46, z0: 0.22, z1: 0.82, c: 0.15 },
        { y: 0.3, x: 0.42, z0: 0.22, z1: 0.8, c: 0.15 },
        { y: 0.6, x: 0.2, z0: 0.26, z1: 0.58, c: 0.08 },
      ],
      shell,
      { cap: dark, floor: true },
    );
    B.box(-0.3, 0.3, 0, 0.09, 0.83, 0.83, accent, ['pz']);
    B.box(-0.17, 0.17, 0.32, 0.42, 0.8, 0.8, screen, ['pz']);
    if (B.near) {
      B.shell(
        [
          { y: -0.42, x: 0.2, z0: 0.7, z1: 0.96, c: 0.05 },
          { y: -0.08, x: 0.22, z0: 0.7, z1: 1.0, c: 0.06 },
        ],
        trim,
      );
      B.tube([0, 0.55, 0.45], [0, 5, 0.12], 0.02, 0.02, 3, dark); // 위에서 내려온 안전 줄
    }
    [0.62, 0, -0.62].forEach((y, i) => {
      for (const x of [-1, 1])
        B.joint([0, 0, 0], Joint.crawl + ((i % 2 === 0) === x > 0 ? 0 : 0.5), 0.45, () => {
          const knee = [x * 0.82, y * 1.05, 0.82] as const;
          const foot = [x * 1.16, y * 1.35, 0.05] as const;
          if (!B.near) {
            B.bar([x * 0.4, y * 0.5, 0.5], foot, 0.1, shell);
            return;
          }
          B.tube([x * 0.36, y * 0.5, 0.5], knee, 0.075, 0.055, 6, shell);
          B.tube(knee, foot, 0.055, 0.03, 6, metal);
          B.box(
            foot[0] - 0.09,
            foot[0] + 0.09,
            foot[1] - 0.09,
            foot[1] + 0.09,
            0.01,
            0.07,
            accent,
            [...SIDES, 'py'],
          );
        });
    });
    // 머리 위로 뻗어 용접하는 두 팔과 불꽃
    for (const x of [-0.2, 0.2]) {
      B.tube([x, 0.5, 0.5], [x * 1.9, 0.95, 0.75], 0.05, 0.04, B.near ? 6 : 3, metal);
      B.tube([x * 1.9, 0.95, 0.75], [x * 0.5, 1.34, 0.26], 0.042, 0.028, B.near ? 6 : 3, trim);
    }
    B.box(-0.09, 0.09, 1.3, 1.42, 0.14, 0.26, beacon, [...SIDES, 'py', 'ny']);
    B.box(-0.12, 0.12, 0.44, 0.52, 0.78, 0.8, lamp, ['pz']);
  },

  // 상자를 하나씩 든 작은 드론 일곱 대가 짝지어 난다
  flock: (B: Builder): void => {
    for (const [x, y, z] of [
      [0, 0.2, 2.6],
      [-1.2, 0, 1.2],
      [1.25, 0.35, 1.0],
      [-0.2, 0.5, -0.3],
      [-1.5, 0.3, -1.6],
      [1.4, -0.1, -1.5],
      [0.1, 0.1, -2.8],
    ] as const) {
      if (!B.near) {
        B.box(x - 0.3, x + 0.3, y - 0.2, y + 0.12, z - 0.3, z + 0.3, shell, [...SIDES, 'ny']);
        B.box(x - 0.31, x + 0.31, y - 0.02, y + 0.1, z - 0.31, z + 0.31, accent, SIDES);
        continue;
      }
      B.box(x - 0.1, x + 0.1, y, y + 0.1, z - 0.18, z + 0.18, shell);
      B.box(x - 0.07, x + 0.07, y + 0.03, y + 0.07, z + 0.183, z + 0.183, screen, ['pz']);
      B.box(x - 0.16, x + 0.16, y - 0.3, y - 0.02, z - 0.14, z + 0.14, trim, [...SIDES, 'ny']);
      B.box(x - 0.03, x + 0.03, y - 0.302, y - 0.02, z - 0.143, z + 0.143, accent, [
        'pz',
        'nz',
        'ny',
      ]);
      for (const s of [-1, 1]) {
        const cx = x + s * 0.3;
        B.prism(8, 0.17, 0.17, y + 0.03, y + 0.09, dark, -1, 1, 1, cx, z);
        B.ring(8, 0.13, 0.175, y + 0.095, accent, cx, z);
      }
    }
  },

  // 휜 화면을 앞뒤로 단 광고 드론, 폭 8 m
  adDrone: (B: Builder): void => {
    const n = B.near ? 10 : 3;
    const [h0, h1] = [-2.1, 1.7];
    const at = (u: number, y: number, out: number): readonly [number, number, number] => {
      const a = u * 0.62;
      return [Math.sin(a) * (6.2 + out), y, Math.cos(a) * (6.2 + out) - 5.4];
    };
    const face = (u0: number, u1: number, y0: number, y1: number, p: number, o = 0): void => {
      const m = Math.max(1, Math.round(((u1 - u0) / 2) * n));
      for (let i = 0; i < m; i++) {
        const [a, b] = [u0 + ((u1 - u0) * i) / m, u0 + ((u1 - u0) * (i + 1)) / m];
        B.quad(
          at(a, y0, 0.12 + o),
          at(b, y0, 0.12 + o),
          at(b, y1, 0.12 + o),
          at(a, y1, 0.12 + o),
          p,
        );
        B.quad(
          at(b, y0, -0.12 - o),
          at(a, y0, -0.12 - o),
          at(a, y1, -0.12 - o),
          at(b, y1, -0.12 - o),
          p,
        );
      }
    };
    face(-1, 1, h0, h1, dark);
    face(-0.98, 0.98, h1 - 0.12, h1, accent, 0.02);
    face(-0.98, 0.98, h0, h0 + 0.12, accent, 0.02);
    if (B.near) {
      [0.9, 1.5, 2.2, 1.7, 2.6, 2.1, 1.2, 0.7].forEach((v, i) =>
        face(
          -0.88 + i * 0.13,
          -0.79 + i * 0.13,
          h0 + 0.4,
          h0 + 0.4 + v,
          i % 3 === 0 ? ring : screen,
          0.03,
        ),
      );
      for (const [y, w] of [
        [0.9, 0.62],
        [0.45, 0.5],
        [0.0, 0.58],
        [-0.45, 0.36],
      ] as const)
        face(0.26, 0.26 + w, y, y + 0.2, screen, 0.03);
      face(0.26, 0.88, -1.6, -0.9, accent, 0.03);
    } else face(-0.8, 0.8, h0 + 0.5, h1 - 0.5, screen, 0.03);
    B.shell(
      [
        { y: 1.75, x: 2.2, z0: -0.35, z1: 0.75, c: 0.2 },
        { y: 2.1, x: 2.6, z0: -0.4, z1: 0.8, c: 0.3 },
        { y: 2.35, x: 1.6, z0: -0.2, z1: 0.6, c: 0.2 },
      ],
      shell,
      { floor: true },
    );
    for (const x of [-3.2, 3.2]) {
      B.bar([Math.sign(x) * 2, 2.1, 0.1], [x, 2.2, 0.1], 0.2, metal);
      rotor(B, x, 2.25, 0.1, 0.85, accent);
    }
    B.box(-0.12, 0.12, 2.35, 2.6, 0.1, 0.34, beacon);
  },
};
