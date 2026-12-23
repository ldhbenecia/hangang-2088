import { Builder, Joint, Part, SIDES, packTemplates, type Templates } from './robotBuilder';
import { RobotKind, YardKind } from './robots';

const { shell, dark, accent, beacon, screen, ring, metal, trim, lamp } = Part;

// 두 마디 다리. 골반 높이 L이 곧 디딘 발까지 거리다. bend가 음수면 무릎이 뒤로 꺾인다
function leg(
  B: Builder,
  x: number,
  L: number,
  z: number,
  phase: number,
  w: number,
  bend: 1 | -1 = 1,
  skin: number = dark,
): void {
  const l = L * 0.52;
  const at = [x, L, z] as const;
  const len = L * bend;
  const h = w / 2;
  B.joint(at, Joint.thigh + phase, len, () => {
    B.box(x - h, x + h, L - l, L, z - h * 1.2, z + h * 1.2, skin, SIDES);
    if (B.near)
      B.box(
        x - h * 1.25,
        x + h * 1.25,
        L - l - h * 0.6,
        L - l + h * 0.9,
        z - h * 0.9,
        z + h * 0.9,
        accent,
        ['px', 'nx'],
      ); // 무릎 관절
  });
  B.joint(at, Joint.shin + phase, len, () => {
    B.box(x - h * 0.75, x + h * 0.75, L - 2 * l, L - l, z - h * 0.8, z + h * 0.8, metal, SIDES);
  });
  if (B.near)
    B.joint(at, Joint.foot + phase, len, () => {
      const y = L - 2 * l;
      B.box(x - h * 1.2, x + h * 1.2, y, y + h * 0.9, z - h * 1.4, z + h * 2.4, dark);
    });
}

// 일하는 두 마디 팔. 어깨 (x, y, z), 한 마디 l
function workArm(
  B: Builder,
  x: number,
  y: number,
  z: number,
  l: number,
  w: number,
  skin: number,
  tool: (y: number) => void,
): void {
  const at = [x, y, z] as const;
  const h = w / 2;
  B.joint(at, Joint.reach, l, () => {
    B.box(x - h, x + h, y - l, y + h, z - h * 1.2, z + h * 1.2, skin, [...SIDES, 'py']);
    if (B.near)
      B.box(x - h * 1.3, x + h * 1.3, y - l - h, y - l + h, z - h, z + h, dark, [...SIDES, 'py']);
  });
  B.joint(at, Joint.reach + 1, l, () => {
    B.box(x - h * 0.75, x + h * 0.75, y - 2 * l, y - l, z - h * 0.8, z + h * 0.8, skin, SIDES);
    if (B.near)
      B.box(
        x - h * 0.8,
        x + h * 0.8,
        y - 1.65 * l,
        y - 1.5 * l,
        z - h * 0.85,
        z + h * 0.85,
        accent,
        SIDES,
      );
  });
  B.joint(at, Joint.reach + 2, l, () => tool(y - 2 * l));
}

// 앞을 보는 두 눈
function eyes(B: Builder, y: number, z: number, gap: number, s: number): void {
  if (!B.near) {
    B.box(-gap - s, gap + s, y - s, y + s, z, z, screen, ['pz']);
    return;
  }
  for (const x of [-gap, gap]) B.box(x - s, x + s, y - s, y + s, z, z, screen, ['pz']);
}

const BODY: Record<number, (B: Builder) => void> = {
  // 바퀴 여섯 배달 상자, 허리 높이. 뚜껑 이음매가 빛나고 깃대가 선다
  [RobotKind.delivery](B) {
    for (const x of [-0.27, 0.27])
      for (const z of [-0.33, 0, 0.33]) B.wheel(x, 0.14, z, 0.14, 0.08, dark, metal);
    B.shell(
      [
        { y: 0.17, x: 0.22, z0: -0.44, z1: 0.42 },
        { y: 0.3, x: 0.22, z0: -0.46, z1: 0.45 },
      ],
      dark,
    );
    B.shell(
      [
        { y: 0.3, x: 0.27, z0: -0.48, z1: 0.47, c: 0.05 },
        { y: 0.5, x: 0.3, z0: -0.5, z1: 0.5, c: 0.07 },
        { y: 0.78, x: 0.3, z0: -0.5, z1: 0.46, c: 0.07 },
      ],
      shell,
      { cap: dark },
    );
    B.shell(
      [
        { y: 0.78, x: 0.29, z0: -0.49, z1: 0.45, c: 0.06 },
        { y: 0.82, x: 0.29, z0: -0.49, z1: 0.45, c: 0.06 },
      ],
      accent,
    );
    B.shell(
      [
        { y: 0.82, x: 0.3, z0: -0.5, z1: 0.46, c: 0.07 },
        { y: 0.95, x: 0.24, z0: -0.42, z1: 0.36, c: 0.07 },
      ],
      trim,
    );
    eyes(B, 0.6, 0.492, 0.12, 0.035);
    if (B.near) {
      for (const x of [-0.2, 0.2])
        B.box(x - 0.045, x + 0.045, 0.38, 0.43, 0.488, 0.488, lamp, ['pz']);
      B.box(-0.2, 0.2, 0.36, 0.7, -0.502, -0.502, dark, ['nz']);
      B.box(0.2, 0.22, 0.9, 1.6, -0.4, -0.38, metal, SIDES);
    }
    B.box(0.19, 0.23, 1.55, 1.72, -0.5, -0.38, accent, [...SIDES, 'py']);
  },
  // 낮고 앞이 기운 청소 로봇: 앞 솔 둘이 돈다
  [RobotKind.cleaner](B) {
    for (const x of [-0.27, 0.27]) B.wheel(x, 0.16, -0.3, 0.16, 0.08, dark, metal);
    B.shell(
      [
        { y: 0.1, x: 0.28, z0: -0.56, z1: 0.56, c: 0.05 },
        { y: 0.34, x: 0.3, z0: -0.58, z1: 0.6, c: 0.08 },
        { y: 0.62, x: 0.26, z0: -0.54, z1: 0.2, c: 0.08 },
      ],
      shell,
      { cap: trim },
    );
    B.box(-0.18, 0.18, 0.63, 0.63, -0.45, 0.1, accent, ['py']);
    eyes(B, 0.27, 0.604, 0.13, 0.03);
    for (const x of [-0.18, 0.18])
      B.joint([x, 0, 0.56], Joint.spin, x > 0 ? 7 : -7, () => {
        B.prism(B.near ? 6 : 4, 0.2, 0.08, 0.02, 0.12, metal, dark, 1, 1, x, 0.56);
      });
    B.box(-0.05, 0.05, 0.62, 0.78, -0.5, -0.4, beacon);
  },
  // 두 큰 바퀴로 서는 순찰 로봇, 2.2 m. 머리가 둘러본다
  [RobotKind.patrol](B) {
    for (const x of [-0.27, 0.27]) B.wheel(x, 0.34, 0, 0.34, 0.1, dark, accent);
    B.shell(
      [
        { y: 0.22, x: 0.18, z0: -0.2, z1: 0.2 },
        { y: 0.62, x: 0.18, z0: -0.18, z1: 0.18 },
      ],
      dark,
    );
    B.shell(
      [
        { y: 0.6, x: 0.17, z0: -0.17, z1: 0.17, c: 0.05 },
        { y: 1.2, x: 0.27, z0: -0.2, z1: 0.23, c: 0.08 },
        { y: 1.62, x: 0.3, z0: -0.2, z1: 0.2, c: 0.09 },
        { y: 1.72, x: 0.18, z0: -0.14, z1: 0.14, c: 0.06 },
      ],
      shell,
      { cap: dark },
    );
    B.box(-0.13, 0.13, 1.3, 1.36, 0.232, 0.232, accent, ['pz']);
    B.box(-0.31, 0.31, 1.5, 1.55, -0.12, 0.12, accent, ['px', 'nx']);
    if (B.near) {
      B.box(-0.09, 0.09, 0.75, 1.15, 0.216, 0.226, trim);
      B.prism(5, 0.07, 0.07, 1.7, 1.8, metal);
    }
    B.joint([0, 1.8, 0], Joint.turn, 0, () => {
      B.shell(
        [
          { y: 1.78, x: 0.15, z0: -0.14, z1: 0.16, c: 0.05 },
          { y: 1.92, x: 0.19, z0: -0.17, z1: 0.2, c: 0.07 },
          { y: 2.06, x: 0.14, z0: -0.13, z1: 0.12, c: 0.06 },
        ],
        shell,
        { cap: dark },
      );
      B.box(-0.13, 0.13, 1.88, 1.96, 0.205, 0.205, screen, ['pz']);
      B.box(-0.16, 0.16, 2.06, 2.14, -0.05, 0.03, beacon);
    });
  },
  // 외기둥에 큰 화면, 머리 위 고리: 길 안내, 2.35 m
  [RobotKind.guide](B) {
    B.prism(B.near ? 10 : 6, 0.36, 0.32, 0, 0.08, dark, dark);
    B.ring(B.near ? 12 : 6, 0.36, 0.44, 0.03, ring);
    B.prism(B.near ? 8 : 4, 0.2, 0.09, 0.08, 1.0, shell);
    B.shell(
      [
        { y: 0.98, x: 0.22, z0: -0.07, z1: 0.07, c: 0.03 },
        { y: 1.1, x: 0.31, z0: -0.09, z1: 0.09, c: 0.04 },
        { y: 1.95, x: 0.31, z0: -0.09, z1: 0.09, c: 0.04 },
      ],
      shell,
      { cap: trim, floor: true },
    );
    B.box(-0.26, 0.26, 1.16, 1.88, 0.093, 0.093, dark, ['pz']);
    B.box(-0.26, 0.26, 1.16, 1.88, -0.093, -0.093, dark, ['nz']);
    for (const [y0, y1, w] of B.near
      ? ([
          [1.7, 1.82, 0.22],
          [1.56, 1.62, 0.22],
          [1.44, 1.5, 0.14],
          [1.22, 1.36, 0.08],
        ] as const)
      : ([[1.3, 1.8, 0.2]] as const)) {
      B.box(-0.22, -0.22 + 2 * w, y0, y1, 0.096, 0.096, screen, ['pz']);
      B.box(0.22 - 2 * w, 0.22, y0, y1, -0.096, -0.096, screen, ['nz']);
    }
    if (B.near) B.prism(5, 0.03, 0.03, 1.95, 2.24, metal);
    B.prism(B.near ? 10 : 6, 0.26, 0.26, 2.24, 2.32, accent);
    B.ring(B.near ? 10 : 6, 0.17, 0.26, 2.32, dark);
  },
  // 사족 보행, 등에 짐
  [RobotKind.quad](B) {
    const L = 0.72;
    for (const [x, z, ph] of [
      [-0.2, 0.42, 0],
      [0.2, 0.42, 0.5],
      [-0.2, -0.42, 0.5],
      [0.2, -0.42, 0],
    ] as const)
      leg(B, x, L, z, ph, 0.11, z > 0 ? -1 : 1);
    B.shell(
      [
        { y: 0.64, x: 0.13, z0: -0.52, z1: 0.52 },
        { y: 0.76, x: 0.2, z0: -0.58, z1: 0.56, c: 0.07 },
        { y: 0.93, x: 0.16, z0: -0.52, z1: 0.46, c: 0.06 },
      ],
      shell,
      { floor: true },
    );
    B.box(-0.202, 0.202, 0.75, 0.79, -0.42, 0.4, accent, ['px', 'nx']);
    B.shell(
      [
        { y: 0.93, x: 0.19, z0: -0.44, z1: 0.14 },
        { y: 1.2, x: 0.19, z0: -0.44, z1: 0.14 },
      ],
      trim,
    );
    if (B.near) {
      B.box(-0.192, 0.192, 1.04, 1.08, -0.445, 0.145, dark, SIDES);
      B.box(-0.06, 0.06, 0.84, 1.02, 0.4, 0.52, metal, SIDES);
    }
    B.joint([0, 1, 0.5], Joint.turn, 0, () => {
      B.shell(
        [
          { y: 0.92, x: 0.09, z0: 0.42, z1: 0.68, c: 0.03 },
          { y: 1.02, x: 0.13, z0: 0.4, z1: 0.76, c: 0.05 },
          { y: 1.12, x: 0.1, z0: 0.42, z1: 0.66, c: 0.04 },
        ],
        shell,
        { floor: true },
      );
      eyes(B, 1.02, 0.765, 0.05, 0.022);
    });
  },
  // 이족, 2.05 m
  [RobotKind.biped](B) {
    const L = 0.98;
    for (const [sx, ph] of [
      [-1, 0],
      [1, 0.5],
    ] as const) {
      leg(B, sx * 0.12, L, 0, ph, 0.13, 1, shell);
      const x = sx * 0.3;
      B.joint([x, 1.6, 0], Joint.swing + 0.5 - ph, L, () => {
        B.box(x - 0.055, x + 0.055, 1.3, 1.63, -0.06, 0.06, metal, SIDES);
        B.box(x - 0.065, x + 0.065, 0.98, 1.3, -0.04, 0.09, shell, [...SIDES, 'py']);
        if (B.near) {
          B.box(x - 0.068, x + 0.068, 1.05, 1.08, -0.045, 0.095, accent, SIDES);
          B.box(x - 0.045, x + 0.045, 0.86, 0.98, -0.01, 0.07, dark, SIDES);
        }
      });
    }
    B.shell(
      [
        { y: 0.94, x: 0.18, z0: -0.1, z1: 0.1 },
        { y: 1.12, x: 0.12, z0: -0.08, z1: 0.08 },
      ],
      dark,
      { floor: true },
    );
    B.shell(
      [
        { y: 1.1, x: 0.14, z0: -0.1, z1: 0.1, c: 0.04 },
        { y: 1.42, x: 0.25, z0: -0.14, z1: 0.17, c: 0.07 },
        { y: 1.62, x: 0.24, z0: -0.13, z1: 0.13, c: 0.06 },
        { y: 1.7, x: 0.1, z0: -0.08, z1: 0.08 },
      ],
      shell,
      { floor: true, cap: dark },
    );
    B.box(-0.14, 0.14, 1.42, 1.46, 0.172, 0.172, accent, ['pz']);
    B.shell(
      [
        { y: 1.18, x: 0.16, z0: -0.27, z1: -0.1 },
        { y: 1.58, x: 0.16, z0: -0.25, z1: -0.1 },
      ],
      trim,
    );
    B.joint([0, 1.75, 0], Joint.turn, 0, () => {
      B.shell(
        [
          { y: 1.72, x: 0.09, z0: -0.09, z1: 0.11, c: 0.03 },
          { y: 1.86, x: 0.13, z0: -0.13, z1: 0.14, c: 0.05 },
          { y: 2.02, x: 0.09, z0: -0.1, z1: 0.08, c: 0.04 },
        ],
        shell,
        { floor: true },
      );
      B.box(-0.1, 0.1, 1.84, 1.9, 0.142, 0.142, screen, ['pz']);
    });
  },
  [RobotKind.dock](B) {
    B.ring(B.near ? 14 : 8, 0.6, 0.72, 0.03, ring);
  },
  // 무한궤도에 선반 기둥: 물류 짐꾼, 2.1 m
  [RobotKind.porter](B) {
    for (const x of [-0.24, 0.24]) {
      B.shell(
        [
          { y: 0, x: 0.07, z0: -0.36, z1: 0.36, c: 0.02 },
          { y: 0.14, x: 0.07, z0: -0.52, z1: 0.52, c: 0.02 },
          { y: 0.28, x: 0.07, z0: -0.4, z1: 0.4, c: 0.02 },
        ],
        dark,
        { dx: x },
      );
      if (B.near)
        for (const z of [-0.3, 0, 0.3])
          B.wheel(x + Math.sign(x) * 0.055, 0.14, z, 0.1, 0.04, metal, accent);
    }
    B.shell(
      [
        { y: 0.18, x: 0.2, z0: -0.42, z1: 0.42 },
        { y: 0.42, x: 0.26, z0: -0.44, z1: 0.44 },
      ],
      shell,
      { cap: dark },
    );
    for (const x of [-0.24, 0.24])
      B.box(x - 0.035, x + 0.035, 0.42, 2.1, -0.42, -0.34, metal, SIDES);
    B.box(-0.28, 0.28, 2.04, 2.14, -0.44, -0.32, shell);
    B.box(-0.24, 0.24, 2.07, 2.11, -0.318, -0.318, accent, ['pz']);
    for (const [y, z1, p] of [
      [0.46, 0.36, trim],
      [1.0, 0.28, shell],
      [1.5, 0.2, trim],
    ] as const) {
      B.box(-0.27, 0.27, y, y + 0.04, -0.36, z1 + 0.06, metal);
      B.shell(
        [
          { y: y + 0.04, x: 0.23, z0: -0.32, z1 },
          { y: y + 0.4, x: 0.23, z0: -0.32, z1 },
        ],
        p,
      );
      if (B.near) B.box(-0.06, 0.06, y + 0.16, y + 0.26, z1 + 0.002, z1 + 0.002, screen, ['pz']);
    }
    eyes(B, 0.33, 0.445, 0.14, 0.03);
  },
  // 공 하나 위에 서는 날씬한 접객 로봇, 쟁반을 든다
  [RobotKind.ballbot](B) {
    const n = B.near ? 10 : 6;
    B.joint([0, 0.26, 0], Joint.wheel, 0.26, () => {
      B.prism(n, 0.1, 0.24, 0.02, 0.15, dark);
      B.prism(n, 0.24, 0.26, 0.15, 0.27, metal);
      B.prism(n, 0.26, 0.2, 0.27, 0.42, dark);
    });
    B.prism(n, 0.25, 0.27, 0.36, 0.44, accent);
    B.prism(n, 0.27, 0.11, 0.44, 1.25, shell);
    B.prism(n, 0.11, 0.2, 1.25, 1.5, shell, dark);
    B.joint([0, 1.6, 0], Joint.turn, 0, () => {
      if (B.near) B.prism(6, 0.05, 0.05, 1.5, 1.58, metal);
      B.prism(n, 0.12, 0.2, 1.56, 1.66, shell);
      B.prism(n, 0.2, 0.12, 1.66, 1.84, shell, shell);
      B.box(-0.12, 0.12, 1.64, 1.71, 0.2, 0.2, screen, ['pz']);
    });
    for (const x of [-0.2, 0.2])
      B.box(x - 0.025, x + 0.025, 1.1, 1.36, 0, 0.34, metal, ['px', 'nx', 'py', 'ny']);
    B.box(-0.26, 0.26, 1.1, 1.13, 0.2, 0.5, trim, ['py', 'ny', ...SIDES]);
    if (B.near)
      for (const x of [-0.12, 0.1]) B.prism(6, 0.05, 0.06, 1.13, 1.27, accent, dark, 1, 1, x, 0.36);
  },
  // 머리 위로 짐을 매달고 가는 저공 드론. 땅에 닿지 않는다
  [RobotKind.hover](B) {
    const y = 2.75;
    B.shell(
      [
        { y: y - 0.1, x: 0.12, z0: -0.22, z1: 0.22, c: 0.04 },
        { y, x: 0.19, z0: -0.3, z1: 0.3, c: 0.07 },
        { y: y + 0.12, x: 0.11, z0: -0.2, z1: 0.18, c: 0.05 },
      ],
      shell,
      { floor: true },
    );
    for (const x of [-0.42, 0.42])
      for (const z of [-0.36, 0.36]) {
        B.box(
          Math.min(x, 0),
          Math.max(x, 0),
          y - 0.02,
          y + 0.03,
          z * 0.7 - 0.03,
          z * 0.7 + 0.03,
          metal,
          ['py', 'pz', 'nz', 'ny'],
        );
        B.prism(B.near ? 8 : 4, 0.21, 0.21, y - 0.03, y + 0.06, trim, -1, 1, 1, x, z);
        B.ring(B.near ? 8 : 4, 0.17, 0.215, y + 0.06, accent, x, z);
        if (B.near)
          B.joint([x, y, z], Joint.spin, 31, () => {
            B.box(x - 0.18, x + 0.18, y + 0.02, y + 0.02, z - 0.02, z + 0.02, dark, ['py', 'ny']);
          });
      }
    for (const x of [-0.14, 0.14])
      B.box(x - 0.012, x + 0.012, y - 0.4, y - 0.06, -0.012, 0.012, metal, SIDES);
    B.shell(
      [
        { y: y - 0.72, x: 0.2, z0: -0.2, z1: 0.2 },
        { y: y - 0.38, x: 0.2, z0: -0.2, z1: 0.2 },
      ],
      trim,
      { floor: true },
    );
    B.box(-0.03, 0.03, y - 0.72, y - 0.379, -0.202, 0.202, accent, ['pz', 'nz', 'py']);
    eyes(B, y, 0.305, 0.07, 0.025);
    B.box(-0.05, 0.05, y + 0.12, y + 0.2, -0.05, 0.05, beacon);
  },
  // 여섯 다리로 낮게 걷는 짐판
  [RobotKind.hexa](B) {
    const L = 0.5;
    [-0.4, 0, 0.4].forEach((z, i) => {
      leg(B, -0.24, L, z, i % 2 ? 0.5 : 0, 0.09, 1, trim);
      leg(B, 0.24, L, z, i % 2 ? 0 : 0.5, 0.09, 1, trim);
    });
    B.shell(
      [
        { y: 0.42, x: 0.16, z0: -0.48, z1: 0.48 },
        { y: 0.52, x: 0.29, z0: -0.56, z1: 0.56, c: 0.12 },
        { y: 0.62, x: 0.27, z0: -0.52, z1: 0.52, c: 0.12 },
      ],
      shell,
      { cap: dark, floor: true },
    );
    B.shell(
      [
        { y: 0.62, x: 0.23, z0: -0.44, z1: 0.02 },
        { y: 0.98, x: 0.23, z0: -0.44, z1: 0.02 },
      ],
      trim,
    );
    B.shell(
      [
        { y: 0.62, x: 0.2, z0: 0.06, z1: 0.42 },
        { y: 0.84, x: 0.2, z0: 0.06, z1: 0.42 },
      ],
      shell,
    );
    B.box(-0.03, 0.03, 0.62, 0.982, -0.442, 0.022, accent, ['pz', 'nz', 'py']);
    B.box(-0.2, 0.2, 0.52, 0.56, 0.563, 0.563, screen, ['pz']);
  },
  // 다리 끝이 바퀴인 키 큰 화물 로봇
  [RobotKind.strider](B) {
    for (const x of [-0.25, 0.25]) {
      B.wheel(x, 0.24, 0, 0.24, 0.09, dark, accent);
      B.quad(
        [x + 0.05, 0.24, 0.05],
        [x + 0.05, 0.24, -0.05],
        [x + 0.05, 0.78, -0.38],
        [x + 0.05, 0.78, -0.26],
        metal,
      );
      B.quad(
        [x - 0.05, 0.24, -0.05],
        [x - 0.05, 0.24, 0.05],
        [x - 0.05, 0.78, -0.26],
        [x - 0.05, 0.78, -0.38],
        metal,
      );
      B.quad(
        [x - 0.05, 0.24, 0.05],
        [x + 0.05, 0.24, 0.05],
        [x + 0.05, 0.78, -0.26],
        [x - 0.05, 0.78, -0.26],
        metal,
      );
      B.quad(
        [x + 0.05, 0.24, -0.05],
        [x - 0.05, 0.24, -0.05],
        [x - 0.05, 0.78, -0.38],
        [x + 0.05, 0.78, -0.38],
        metal,
      );
      B.quad(
        [x + 0.06, 0.7, -0.26],
        [x + 0.06, 0.7, -0.38],
        [x + 0.06, 1.24, -0.06],
        [x + 0.06, 1.24, 0.08],
        shell,
      );
      B.quad(
        [x - 0.06, 0.7, -0.38],
        [x - 0.06, 0.7, -0.26],
        [x - 0.06, 1.24, 0.08],
        [x - 0.06, 1.24, -0.06],
        shell,
      );
      B.quad(
        [x - 0.06, 0.7, -0.26],
        [x + 0.06, 0.7, -0.26],
        [x + 0.06, 1.24, 0.08],
        [x - 0.06, 1.24, 0.08],
        shell,
      );
      B.quad(
        [x + 0.06, 0.7, -0.38],
        [x - 0.06, 0.7, -0.38],
        [x - 0.06, 1.24, -0.06],
        [x + 0.06, 1.24, -0.06],
        shell,
      );
    }
    B.shell(
      [
        { y: 1.14, x: 0.17, z0: -0.34, z1: 0.34 },
        { y: 1.3, x: 0.28, z0: -0.4, z1: 0.42, c: 0.07 },
        { y: 1.42, x: 0.28, z0: -0.4, z1: 0.4, c: 0.07 },
      ],
      shell,
      { cap: dark, floor: true },
    );
    B.shell(
      [
        { y: 1.42, x: 0.25, z0: -0.38, z1: 0.24 },
        { y: 1.88, x: 0.25, z0: -0.38, z1: 0.24 },
      ],
      trim,
    );
    B.box(-0.252, 0.252, 1.6, 1.65, -0.382, 0.242, accent, SIDES);
    eyes(B, 1.33, 0.423, 0.12, 0.035);
  },
  // 뚜껑이 열린 분리수거 통. 사람을 따라다닌다
  [RobotKind.recycler](B) {
    const n = B.near ? 10 : 6;
    if (B.near) for (const x of [-0.24, 0.24]) B.wheel(x, 0.1, 0, 0.1, 0.07, metal, dark);
    B.prism(n, 0.24, 0.27, 0.06, 0.2, dark);
    B.prism(n, 0.27, 0.31, 0.2, 1.05, trim);
    B.prism(n, 0.315, 0.315, 0.86, 0.93, accent);
    B.prism(n, 0.32, 0.32, 1.05, 1.12, shell);
    B.ring(n, 0.2, 0.32, 1.12, shell);
    B.ring(n, 0.02, 0.2, 1.08, dark);
    B.quad([-0.3, 1.1, -0.22], [0.3, 1.1, -0.22], [0.24, 1.6, -0.4], [-0.24, 1.6, -0.4], shell);
    B.quad([0.3, 1.1, -0.25], [-0.3, 1.1, -0.25], [-0.24, 1.6, -0.43], [0.24, 1.6, -0.43], shell);
    B.box(-0.13, 0.13, 0.56, 0.72, 0.302, 0.302, screen, ['pz']);
  },

  // 공장 마당의 산업 로봇 팔
  [YardKind.arm](B) {
    if (!B.near) B.ring(6, 1.5, 1.9, 0.06, ring);
    B.prism(B.near ? 10 : 4, 0.85, 0.7, 0, 0.4, dark, dark);
    if (B.near) B.ring(12, 1.35, 1.5, 0.04, ring);
    B.prism(B.near ? 10 : 4, 0.52, 0.44, 0.4, 1.05, shell, shell);
    B.shell(
      [
        { y: 0.9, x: 0.42, z0: -0.7, z1: 0.34, c: 0.08 },
        { y: 1.75, x: 0.36, z0: -0.5, z1: 0.3, c: 0.08 },
      ],
      shell,
    );
    B.box(-0.43, 0.43, 1.1, 1.18, -0.6, 0.2, accent, ['px', 'nx']);
    workArm(B, 0, 1.6, 0, 1.55, 0.36, shell, (y) => {
      B.box(-0.18, 0.18, y - 0.1, y + 0.12, -0.18, 0.18, dark, [
        'px',
        'nx',
        'pz',
        'nz',
        'py',
        'ny',
      ]);
      for (const z of [-0.14, 0.14])
        B.box(-0.1, 0.1, y - 0.42, y - 0.1, z - 0.035, z + 0.035, metal, [...SIDES, 'ny']);
      B.box(-0.24, 0.24, y - 0.72, y - 0.36, -0.22, 0.22, accent, [
        'px',
        'nx',
        'pz',
        'nz',
        'py',
        'ny',
      ]);
    });
    B.box(-0.08, 0.08, 1.75, 1.95, -0.4, -0.24, beacon);
  },
  [YardKind.agv](B) {
    B.shell(
      [
        { y: 0.06, x: 0.46, z0: -0.72, z1: 0.72 },
        { y: 0.38, x: 0.52, z0: -0.8, z1: 0.8, c: 0.1 },
      ],
      shell,
      { cap: dark },
    );
    B.shell(
      [
        { y: 0.24, x: 0.505, z0: -0.785, z1: 0.785, c: 0.1 },
        { y: 0.29, x: 0.515, z0: -0.795, z1: 0.795, c: 0.1 },
      ],
      accent,
    );
    if (B.near)
      for (const x of [-0.47, 0.47])
        for (const z of [-0.45, 0.45]) B.wheel(x, 0.13, z, 0.13, 0.08, dark, metal);
    for (const x of [-0.42, 0.42])
      for (const z of B.near ? [-0.62, 0.55] : [])
        B.box(x - 0.03, x + 0.03, 0.38, 1.5, z - 0.03, z + 0.03, metal, SIDES);
    B.shell(
      [
        { y: 0.38, x: 0.4, z0: -0.6, z1: 0.53 },
        { y: 1.0, x: 0.4, z0: -0.6, z1: 0.53 },
      ],
      dark,
    );
    B.box(-0.46, 0.46, 1.5, 1.56, -0.66, 0.6, trim, ['px', 'nx', 'pz', 'nz', 'py', 'ny']);
    if (B.near)
      for (const y of [0.55, 0.7, 0.85])
        B.box(-0.34, 0.34, y, y + 0.05, 0.532, 0.532, screen, ['pz']);
    B.box(-0.3, 0.3, 1.57, 1.57, -0.5, 0.5, accent, ['py']);
  },
  // 마당 화물 보행 로봇
  [YardKind.cargo](B) {
    const L = 1.05;
    for (const [x, z, ph] of [
      [-0.42, 0.62, 0],
      [0.42, 0.62, 0.5],
      [-0.42, -0.62, 0.5],
      [0.42, -0.62, 0],
    ] as const)
      leg(B, x, L, z, ph, 0.18, z > 0 ? -1 : 1, metal);
    B.shell(
      [
        { y: 0.92, x: 0.26, z0: -0.8, z1: 0.8 },
        { y: 1.1, x: 0.4, z0: -0.9, z1: 0.9, c: 0.12 },
        { y: 1.32, x: 0.36, z0: -0.86, z1: 0.84, c: 0.12 },
      ],
      shell,
      { cap: dark, floor: true },
    );
    B.box(-0.402, 0.402, 1.08, 1.14, -0.7, 0.7, accent, ['px', 'nx']);
    B.shell(
      [
        { y: 1.32, x: 0.38, z0: -0.8, z1: 0.36 },
        { y: 2.0, x: 0.38, z0: -0.8, z1: 0.36 },
      ],
      trim,
    );
    B.box(-0.05, 0.05, 1.32, 2.004, -0.804, 0.364, accent, ['pz', 'nz', 'py']);
    eyes(B, 1.16, 0.905, 0.16, 0.045);
  },
  [YardKind.mower](B) {
    B.prism(B.near ? 10 : 5, 0.52, 0.5, 0.06, 0.2, dark, -1, 1, 1.3);
    B.prism(B.near ? 10 : 5, 0.5, 0.36, 0.2, 0.4, shell, trim, 1, 1.3);
    B.prism(B.near ? 10 : 5, 0.525, 0.525, 0.17, 0.21, accent, -1, 1, 1.3);
    if (B.near) for (const x of [-0.42, 0.42]) B.wheel(x, 0.2, -0.3, 0.2, 0.1, dark, metal);
    B.box(-0.06, 0.06, 0.4, 0.58, -0.06, 0.06, beacon);
  },
  // 앞에 지게를 단 하역 로봇
  [YardKind.loader](B) {
    if (B.near)
      for (const x of [-0.5, 0.5])
        for (const z of [-0.6, 0.2]) B.wheel(x, 0.22, z, 0.22, 0.14, dark, metal);
    B.shell(
      [
        { y: 0.16, x: 0.44, z0: -0.86, z1: 0.42 },
        { y: 0.6, x: 0.55, z0: -0.92, z1: 0.45, c: 0.1 },
        { y: 1.1, x: 0.48, z0: -0.84, z1: 0.2, c: 0.1 },
      ],
      shell,
      { cap: dark },
    );
    B.box(-0.552, 0.552, 0.6, 0.67, -0.8, 0.35, accent, ['px', 'nx']);
    for (const x of [-0.4, 0.4]) B.box(x - 0.06, x + 0.06, 0.05, 2.5, 0.48, 0.62, metal, SIDES);
    B.box(-0.46, 0.46, 2.4, 2.52, 0.46, 0.64, dark);
    B.box(-0.42, 0.42, 0.12, 0.18, 0.62, 1.5, metal, [...SIDES, 'py']);
    B.shell(
      [
        { y: 0.18, x: 0.42, z0: 0.68, z1: 1.44 },
        { y: 0.86, x: 0.42, z0: 0.68, z1: 1.44 },
      ],
      trim,
    );
    B.box(-0.3, 0.3, 2.26, 2.36, 0.625, 0.625, lamp, ['pz']);
    B.box(-0.09, 0.09, 1.1, 1.3, -0.6, -0.42, beacon);
  },
  [YardKind.skimmer](B) {
    const n = B.near ? 10 : 5;
    B.prism(n, 0.95, 1.05, -0.08, 0.14, shell, -1, 1, 1.4);
    B.prism(n, 1.05, 0.8, 0.14, 0.26, shell, dark, 1, 1.4);
    B.ring(n, 0.9, 1.05, 0.27, ring);
    B.prism(n, 0.4, 0.18, 0.26, 0.62, trim, dark);
    B.box(-0.06, 0.06, 0.62, 0.8, -0.06, 0.06, beacon);
  },
  [YardKind.inspector](B) {
    B.shell(
      [
        { y: -0.16, x: 0.2, z0: -0.24, z1: 0.24 },
        { y: 0, x: 0.3, z0: -0.36, z1: 0.36, c: 0.1 },
        { y: 0.16, x: 0.18, z0: -0.22, z1: 0.2, c: 0.06 },
      ],
      shell,
      { floor: true },
    );
    B.box(-0.31, 0.31, -0.03, 0.03, -0.24, 0.24, accent, ['px', 'nx']);
    for (const x of [-0.75, 0.75])
      for (const z of [-0.7, 0.7]) {
        B.box(Math.min(x, 0), Math.max(x, 0), 0, 0.06, z * 0.5 - 0.04, z * 0.5 + 0.04, metal, [
          'py',
          'pz',
          'nz',
        ]);
        if (B.near) B.prism(8, 0.36, 0.36, 0, 0.12, trim, -1, 1, 1, x, z);
        B.ring(B.near ? 8 : 4, 0.29, 0.37, 0.12, B.near ? ring : accent, x, z);
      }
    B.box(-0.12, 0.12, -0.34, -0.16, 0.04, 0.26, dark, ['px', 'nx', 'pz', 'nz', 'ny']);
    B.box(-0.07, 0.07, -0.3, -0.2, 0.262, 0.262, lamp, ['pz']);
    B.box(-0.08, 0.08, 0.16, 0.34, -0.08, 0.08, beacon);
  },
  [YardKind.tank](B) {
    if (B.near)
      for (const x of [-0.42, 0.42])
        for (const z of [-0.45, 0.45]) B.wheel(x, 0.14, z, 0.14, 0.09, dark, metal);
    B.shell(
      [
        { y: 0.12, x: 0.44, z0: -0.72, z1: 0.72 },
        { y: 0.34, x: 0.46, z0: -0.74, z1: 0.74 },
      ],
      shell,
      { cap: dark },
    );
    B.shell(
      [
        { y: 0.34, x: 0.4, z0: -0.6, z1: 0.64 },
        { y: 1.0, x: 0.4, z0: -0.6, z1: 0.64 },
      ],
      ring,
    );
    B.shell(
      [
        { y: 1.0, x: 0.43, z0: -0.64, z1: 0.68 },
        { y: 1.08, x: 0.43, z0: -0.64, z1: 0.68 },
      ],
      shell,
    );
    B.box(-0.14, 0.14, 0.34, 1.4, -0.84, -0.68, shell);
    B.box(-0.09, 0.09, 1.2, 1.32, -0.679, -0.679, screen, ['pz']);
  },
};

export const BODY_KINDS: readonly number[] = Object.keys(BODY).map(Number);

export function robotBody(kind: number, near: boolean): Builder {
  const B = new Builder(near);
  BODY[kind]?.(B);
  return B;
}

let cache: Templates | null = null;
export function robotTemplates(): Templates {
  return (cache ??= packTemplates(BODY_KINDS, robotBody));
}
