import { Joint, Part, SIDES, type Builder } from './robotBuilder';

const { shell, dark, accent, metal, trim, lamp } = Part;

const HIP = [0.09, 0.95, -0.18] as const; // m, 안장에 앉은 엉덩이
const LINK = 0.42; // m, 허벅지와 정강이

// 접지점이 z 하나에 있는 얇은 바퀴. wheel()은 바깥쪽 면만 있어 두 장을 맞댄다
function thinWheel(B: Builder, z: number, r: number): void {
  for (const x of [-0.012, 0.012]) B.wheel(x, r, z, r, 0.024, dark, metal);
}

function torso(B: Builder, y: number, z: number, lean: number): void {
  B.shell(
    [
      { y, x: 0.14, z0: z - 0.1, z1: z + 0.1, c: 0.04 },
      { y: y + 0.3, x: 0.17, z0: z + lean * 0.6 - 0.11, z1: z + lean * 0.6 + 0.1, c: 0.05 },
      { y: y + 0.5, x: 0.15, z0: z + lean - 0.09, z1: z + lean + 0.08, c: 0.05 },
    ],
    shell,
  );
  const [hy, hz] = [y + 0.55, z + lean + 0.05];
  B.shell(
    [
      { y: hy, x: 0.06, z0: hz - 0.07, z1: hz + 0.08, c: 0.03 },
      { y: hy + 0.12, x: 0.075, z0: hz - 0.09, z1: hz + 0.095, c: 0.03 },
    ],
    trim,
  );
  B.shell(
    [
      { y: hy + 0.11, x: 0.095, z0: hz - 0.13, z1: hz + 0.12, c: 0.04 },
      { y: hy + 0.23, x: 0.055, z0: hz - 0.08, z1: hz + 0.06, c: 0.03 },
    ],
    dark,
  );
}

function arms(B: Builder, y: number, z: number, grip: readonly [number, number, number]): void {
  for (const s of [-1, 1]) {
    const elbow = [s * 0.23, (y + grip[1]) / 2 - 0.05, (z + grip[2]) / 2] as const;
    B.bar([s * 0.17, y, z], elbow, 0.085, shell);
    B.bar(elbow, [s * grip[0], grip[1], grip[2]], 0.065, shell);
  }
}

// 자전거와 탄 사람. 다리는 셰이더가 페달에 맞춰 돌린다
export function bikeBody(B: Builder): void {
  for (const z of [-0.52, 0.52]) thinWheel(B, z, 0.33);
  B.bar([0, 0.3, 0], [0, 0.88, -0.22], 0.04, metal);
  B.bar([0, 0.3, 0], [0, 0.78, 0.38], 0.055, accent);
  B.bar([0, 0.33, 0.52], [0, 1.0, 0.36], 0.04, metal);
  if (B.near) B.bar([0, 0.33, -0.52], [0, 0.72, -0.16], 0.03, metal);
  if (B.near) B.bar([-0.24, 1.0, 0.38], [0.24, 1.0, 0.38], 0.03, dark);
  if (B.near) B.box(-0.07, 0.07, 0.88, 0.93, -0.36, -0.1, dark);
  B.box(-0.035, 0.035, 0.86, 0.92, 0.42, 0.46, lamp, ['pz']);
  B.box(-0.03, 0.03, 0.78, 0.83, -0.3, -0.28, accent, ['nz']);
  torso(B, 0.94, -0.2, 0.24);
  arms(B, 1.38, 0.04, [0.22, 1.02, 0.36]);
  const [, y] = HIP;
  for (const s of [-1, 1]) {
    const x = s * HIP[0];
    const at = [x, y, HIP[2]] as const;
    const z = HIP[2];
    B.joint(at, Joint.pedal, LINK, () =>
      B.box(x - 0.06, x + 0.06, y - LINK, y + 0.04, z - 0.07, z + 0.07, dark, SIDES),
    );
    B.joint(at, Joint.pedal + 1, LINK, () =>
      B.box(x - 0.045, x + 0.045, y - 2 * LINK, y - LINK, z - 0.05, z + 0.05, dark, SIDES),
    );
    if (B.near)
      B.joint(at, Joint.pedal + 2, LINK, () =>
        B.box(
          x - 0.045,
          x + 0.045,
          y - 2 * LINK - 0.03,
          y - 2 * LINK + 0.04,
          z - 0.07,
          z + 0.16,
          trim,
        ),
      );
  }
}

// 전동 킥보드와 선 사람
export function kickBody(B: Builder): void {
  for (const z of [-0.5, 0.5]) thinWheel(B, z, 0.11);
  B.box(-0.08, 0.08, 0.1, 0.16, -0.46, 0.42, dark, [...SIDES, 'py']);
  B.box(-0.082, 0.082, 0.115, 0.135, -0.44, 0.4, accent, ['px', 'nx']);
  B.bar([0, 0.14, 0.5], [0, 1.12, 0.4], 0.045, metal);
  if (B.near) B.bar([-0.22, 1.12, 0.4], [0.22, 1.12, 0.4], 0.03, dark);
  B.box(-0.03, 0.03, 0.98, 1.04, 0.43, 0.46, lamp, ['pz']);
  B.box(-0.03, 0.03, 0.17, 0.21, -0.5, -0.48, accent, ['nz']);
  for (const [x, z] of [
    [-0.06, 0.1],
    [0.06, -0.18],
  ] as const) {
    B.box(x - 0.045, x + 0.045, 0.16, 0.24, z - 0.09, z + 0.15, trim);
    B.bar([x, 0.22, z], [x * 1.3, 1.04, -0.06], 0.11, dark);
  }
  torso(B, 1.0, -0.06, 0.06);
  arms(B, 1.44, 0, [0.2, 1.14, 0.38]);
}
