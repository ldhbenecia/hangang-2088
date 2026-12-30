import { Joint, Part, type Builder } from './robotBuilder';

const { shell, dark, accent, beacon, screen, ring, metal, trim, lamp } = Part;
type P3 = readonly [number, number, number];

// 얼굴을 감싸는 휜 유리와 그 안의 빛 띠. (y, z)는 머리 가운데, r은 머리 반지름
function visor(B: Builder, y: number, z: number, r: number, h: number, light: number): void {
  const n = B.near ? 6 : 2;
  const span = 1.15; // rad, 앞을 감싸는 반각
  const at = (i: number, k: number, up: number): P3 => {
    const a = -span + (2 * span * i) / n;
    return [Math.sin(a) * r * k, y + up, z + Math.cos(a) * r * k];
  };
  for (let i = 0; i < n; i++) {
    B.quad(at(i, 1.03, -h), at(i + 1, 1.03, -h), at(i + 1, 1.03, h), at(i, 1.03, h), dark);
    const s = B.near ? h * 0.3 : h * 0.7;
    B.quad(at(i, 1.06, -s), at(i + 1, 1.06, -s), at(i + 1, 1.06, s), at(i, 1.06, s), light);
  }
}

function skull(B: Builder, y: number, r: number, z = 0): void {
  B.lathe(
    [
      [y - r * 1.1, r * 0.55],
      [y - r * 0.6, r * 0.88],
      [y, r],
      [y + r * 0.65, r * 0.8],
      [y + r * 1.05, r * 0.3],
    ],
    B.near ? 10 : 5,
    shell,
    shell,
    0,
    z,
  );
}

// 팔꿈치를 굽혀 앞으로 내민 팔
function arm(B: Builder, shoulder: P3, elbow: P3, hand: P3, skin: number = shell): void {
  const n = B.near ? 7 : 3;
  B.tube(shoulder, elbow, 0.052, 0.038, n, skin);
  B.tube(elbow, hand, 0.045, 0.032, n, B.near ? dark : skin);
  if (!B.near) return;
  B.tube(
    [shoulder[0] * 0.86, shoulder[1], shoulder[2]],
    [shoulder[0] * 1.12, shoulder[1], shoulder[2]],
    0.075,
    0.06,
    8,
    trim,
  );
}

export const FIGURES = {
  // 공 하나 위에 서서 쟁반을 나르는 접객, 1.8 m
  server: (B: Builder): void => {
    const n = B.near ? 12 : 5;
    B.joint([0, 0.24, 0], Joint.wheel, 0.24, () => {
      B.lathe(
        [
          [0.01, 0.07],
          [0.1, 0.19],
          [0.24, 0.24],
          [0.38, 0.19],
        ],
        B.near ? 10 : 5,
        dark,
      );
    });
    B.lathe(
      [
        [0.3, 0.27],
        [0.38, 0.26],
        [0.48, 0.17],
        [0.66, 0.1],
        [0.86, 0.085],
      ],
      n,
      shell,
    );
    B.prism(n, 0.274, 0.274, 0.28, 0.32, accent);
    B.shell(
      [
        { y: 0.84, x: 0.1, z0: -0.08, z1: 0.08, c: 0.04 },
        { y: 1.05, x: 0.15, z0: -0.1, z1: 0.12, c: 0.06 },
        { y: 1.3, x: 0.2, z0: -0.11, z1: 0.13, c: 0.07 },
        { y: 1.42, x: 0.11, z0: -0.08, z1: 0.08, c: 0.05 },
      ],
      shell,
      { cap: dark, floor: true },
    );
    if (B.near) {
      B.box(-0.09, 0.09, 1.16, 1.27, 0.128, 0.128, dark, ['pz']);
      B.box(-0.06, 0.06, 1.2, 1.225, 0.131, 0.131, screen, ['pz']);
      B.prism(8, 0.045, 0.045, 1.4, 1.52, metal);
    }
    for (const x of [-1, 1])
      arm(B, [x * 0.23, 1.32, 0], [x * 0.27, 1.07, 0.02], [x * 0.17, 1.1, 0.3]);
    B.prism(n, 0.22, 0.24, 1.12, 1.14, metal, trim, 1, 0.75, 0, 0.36);
    if (B.near)
      for (const [x, z, h] of [
        [-0.1, 0.36, 0.16],
        [0.02, 0.42, 0.11],
        [0.11, 0.33, 0.14],
      ] as const)
        B.prism(6, 0.032, 0.042, 1.14, 1.14 + h, accent, dark, 1, 1, x, z);
    B.joint([0, 1.62, 0], Joint.turn, 0, () => {
      skull(B, 1.64, 0.13);
      visor(B, 1.65, 0, 0.13, 0.055, screen);
      if (B.near) B.tube([0.12, 1.66, -0.02], [0.13, 1.84, -0.06], 0.008, 0.004, 4, metal);
    });
  },

  // 역과 가게 앞의 안내원: 옷자락 같은 몸, 손끝에 뜬 안내 화면, 머리 뒤의 빛 고리
  guide: (B: Builder): void => {
    const n = B.near ? 12 : 5;
    B.ring(B.near ? 14 : 6, 0.36, 0.44, 0.03, ring);
    B.lathe(
      [
        [0.04, 0.34],
        [0.12, 0.33],
        [0.5, 0.2],
        [0.9, 0.12],
        [1.02, 0.115],
      ],
      n,
      shell,
    );
    B.prism(n, 0.345, 0.34, 0.06, 0.1, accent);
    if (B.near)
      for (const x of [-0.045, 0.045])
        B.bar([x, 0.14, 0.33], [x * 0.6, 0.98, 0.115], 0.014, accent);
    B.shell(
      [
        { y: 1.0, x: 0.12, z0: -0.09, z1: 0.09, c: 0.05 },
        { y: 1.2, x: 0.16, z0: -0.1, z1: 0.13, c: 0.06 },
        { y: 1.44, x: 0.21, z0: -0.11, z1: 0.12, c: 0.07 },
        { y: 1.55, x: 0.1, z0: -0.07, z1: 0.07, c: 0.04 },
      ],
      trim,
      { floor: true },
    );
    if (B.near) {
      B.prism(8, 0.05, 0.045, 1.52, 1.66, dark);
      B.box(-0.1, 0.1, 1.4, 1.415, 0.126, 0.126, accent, ['pz']);
    }
    arm(B, [-0.24, 1.46, 0], [-0.28, 1.18, 0.02], [-0.18, 1.06, 0.2]);
    arm(B, [0.24, 1.46, 0], [0.31, 1.24, 0.1], [0.34, 1.42, 0.32]);
    B.joint([0, 1.76, 0], Joint.turn, 0, () => {
      skull(B, 1.78, 0.125);
      visor(B, 1.79, 0, 0.125, 0.05, screen);
      const m = B.near ? 16 : 6;
      const at = (i: number, r: number): P3 => {
        const a = (i / m) * Math.PI * 2;
        return [Math.sin(a) * r, 1.86 + Math.cos(a) * r, -0.13];
      };
      for (let i = 0; i < m; i++) {
        B.quad(at(i, 0.26), at(i, 0.29), at(i + 1, 0.29), at(i + 1, 0.26), accent);
        B.quad(at(i + 1, 0.26), at(i + 1, 0.29), at(i, 0.29), at(i, 0.26), accent);
      }
    });
    // 손 위에 뜬 화살표와 글줄. 뒤에서도 보인다
    const bars: readonly (readonly [number, number, number, number])[] = B.near
      ? [
          [0.2, 0.5, 1.94, 1.955],
          [0.2, 0.5, 1.55, 1.565],
          [0.24, 0.46, 1.63, 1.65],
          [0.24, 0.4, 1.68, 1.7],
          [0.24, 0.43, 1.73, 1.75],
        ]
      : [[0.2, 0.5, 1.56, 1.94]];
    for (const [x0, x1, y0, y1] of bars) B.box(x0, x1, y0, y1, 0.36, 0.36, screen, ['pz', 'nz']);
    if (B.near) {
      const tip: P3 = [0.35, 1.92, 0.36];
      B.tri([0.27, 1.8, 0.36], [0.43, 1.8, 0.36], tip, screen);
      B.tri([0.43, 1.8, 0.36], [0.27, 1.8, 0.36], tip, screen);
    }
  },

  // 두 큰 바퀴로 서는 순찰, 2.2 m. 넓은 어깨에 경광 띠
  patrol: (B: Builder): void => {
    for (const x of [-0.28, 0.28]) {
      B.wheel(x, 0.34, 0, 0.34, 0.1, dark, accent);
      if (B.near) B.tube([x * 0.62, 0.34, 0], [x * 0.55, 0.8, -0.02], 0.07, 0.085, 7, metal);
    }
    B.shell(
      [
        { y: 0.24, x: 0.15, z0: -0.17, z1: 0.17, c: 0.06 },
        { y: 0.5, x: 0.17, z0: -0.19, z1: 0.19, c: 0.08 },
        { y: 0.82, x: 0.12, z0: -0.12, z1: 0.12, c: 0.05 },
      ],
      dark,
      { floor: true },
    );
    B.shell(
      [
        { y: 0.8, x: 0.14, z0: -0.13, z1: 0.13, c: 0.05 },
        { y: 1.1, x: 0.2, z0: -0.16, z1: 0.2, c: 0.08 },
        { y: 1.5, x: 0.29, z0: -0.19, z1: 0.23, c: 0.11 },
        { y: 1.66, x: 0.26, z0: -0.17, z1: 0.17, c: 0.1 },
        { y: 1.76, x: 0.12, z0: -0.1, z1: 0.1, c: 0.05 },
      ],
      shell,
      { cap: dark, floor: true },
    );
    B.box(-0.17, 0.17, 1.4, 1.45, 0.225, 0.225, accent, ['pz']);
    B.box(-0.17, 0.17, 1.4, 1.45, -0.195, -0.195, accent, ['nz']);
    for (const x of [-1, 1]) {
      arm(B, [x * 0.32, 1.55, 0], [x * 0.33, 1.2, -0.03], [x * 0.31, 0.92, 0.1], metal);
      if (B.near) B.box(x * 0.2 - 0.04, x * 0.2 + 0.04, 1.57, 1.63, 0.19, 0.2, lamp, ['pz']);
    }
    if (B.near) {
      B.box(-0.11, 0.11, 1.12, 1.3, 0.21, 0.222, trim);
      B.prism(8, 0.06, 0.06, 1.72, 1.86, metal);
    }
    B.joint([0, 1.9, 0], Joint.turn, 0, () => {
      B.shell(
        [
          { y: 1.82, x: 0.11, z0: -0.12, z1: 0.12, c: 0.04 },
          { y: 1.93, x: 0.16, z0: -0.17, z1: 0.18, c: 0.07 },
          { y: 2.05, x: 0.13, z0: -0.15, z1: 0.12, c: 0.06 },
          { y: 2.09, x: 0.07, z0: -0.09, z1: 0.06, c: 0.03 },
        ],
        shell,
        { floor: true },
      );
      visor(B, 1.95, 0.015, 0.185, 0.045, screen);
      B.box(-0.1, 0.1, 2.09, 2.15, -0.06, 0, beacon);
    });
  },

  // 이족의 몸통과 머리, 2.05 m. 다리와 팔은 robotBodies.ts가 붙인다
  bipedTorso: (B: Builder): void => {
    B.shell(
      [
        { y: 0.92, x: 0.15, z0: -0.1, z1: 0.1, c: 0.05 },
        { y: 1.02, x: 0.17, z0: -0.11, z1: 0.11, c: 0.06 },
        { y: 1.14, x: 0.11, z0: -0.08, z1: 0.08, c: 0.04 },
      ],
      dark,
      { floor: true },
    );
    B.shell(
      [
        { y: 1.12, x: 0.12, z0: -0.09, z1: 0.09, c: 0.04 },
        { y: 1.3, x: 0.18, z0: -0.12, z1: 0.15, c: 0.07 },
        { y: 1.5, x: 0.24, z0: -0.13, z1: 0.16, c: 0.08 },
        { y: 1.63, x: 0.21, z0: -0.12, z1: 0.11, c: 0.08 },
        { y: 1.7, x: 0.09, z0: -0.07, z1: 0.07, c: 0.03 },
      ],
      shell,
      { floor: true, cap: dark },
    );
    B.box(-0.1, 0.1, 1.47, 1.5, 0.164, 0.164, accent, ['pz']);
    B.box(-0.03, 0.03, 1.2, 1.6, -0.225, -0.225, accent, ['nz']);
    B.shell(
      [
        { y: 1.18, x: 0.13, z0: -0.2, z1: -0.09, c: 0.03 },
        { y: 1.4, x: 0.15, z0: -0.22, z1: -0.09, c: 0.04 },
        { y: 1.6, x: 0.12, z0: -0.19, z1: -0.09, c: 0.03 },
      ],
      trim,
    );
    B.joint([0, 1.75, 0], Joint.turn, 0, () => {
      if (B.near) B.prism(8, 0.05, 0.05, 1.66, 1.78, metal);
      skull(B, 1.88, 0.13);
      visor(B, 1.89, 0, 0.13, 0.05, screen);
      if (B.near)
        for (const x of [-1, 1])
          B.tube([x * 0.12, 1.88, -0.01], [x * 0.15, 1.88, -0.01], 0.045, 0.035, 8, trim);
    });
  },
};
