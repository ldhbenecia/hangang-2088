import { NEON } from '../core/palette';
import { createRng } from '../core/random';
import type { Layout } from '../city/layout';
import { PROP_STREET as C } from './colors';
import { Kit, glow, plain } from './streetKit';
import type { NearItem } from './streetNear';

// 둔치 포장마차의 가까운 모습. 천막 껍데기, 간판, 전등은 neon/street.ts가 멀리서도 그린다.
// 천막은 폭 3 m, 깊이 2.4 m, 벽 높이 1.9 m이고 로컬 -z 쪽이 열려 있다
const HW = 1.5;
const HD = 1.2;
const WALL = 1.9;

const FRAME = plain(0x2a2c2e, 0.5);
const STEEL = plain(C.cartSteel, 0.35);
const SEAM = plain(0x9a3c10, 0.8);
const SKIRT = plain(0x3a1a0c, 0.9);
const STOOL = plain(C.stool, 0.6);
const STOOL_BLUE = plain(C.tarpBlue, 0.6);
const VINYL = glow(0xffe2b0, 0.45);
const WARM = glow(0xffb060, 0.3);
const BOTTLE = plain(0x1f6b3a, 0.25);
const PAPER = glow(0xfff0d8, 0.35);
const LINING = plain(0x8c4a22, 0.9);
const STRIPE = glow(0xffe8c8, 0.4);
const INK = plain(0x7a1410, 0.8);

function shell(K: Kit): void {
  for (const x of [-HW, HW]) for (const z of [-HD, HD]) K.box(x, 0, z, 0.06, 2.0, 0.06, FRAME);
  for (const z of [-HD, HD]) K.box(0, WALL, z, 2 * HW + 0.06, 0.05, 0.05, FRAME);
  for (const x of [-HW, HW]) {
    const out = Math.sign(x) * 0.028;
    K.box(x + out, WALL, 0, 0.05, 0.05, 2 * HD, FRAME);
    K.box(x + out, 0, 0, 0.012, 0.28, 2 * HD - 0.08, SKIRT);
    for (const z of [-0.6, 0, 0.6]) K.box(x + out, 0.28, z, 0.012, WALL - 0.28, 0.035, SEAM);
    K.box(x + out, 0.85, 0, 0.008, 0.62, 1.7, VINYL); // 비닐 창. 솔기가 창살처럼 앞에 온다
  }
  K.box(0, 0, HD + 0.03, 2 * HW - 0.08, 0.28, 0.012, SKIRT);
  // 안쪽 면은 빛나지 않는 천이라 불빛을 받는 조리대와 차림표가 도드라진다
  K.panel(0, 0, HD - 0.05, 2 * HW - 0.1, WALL - 0.02, LINING);
  for (const x of [-HW + 0.05, HW - 0.05]) K.box(x, 0, 0, 0.012, WALL - 0.02, 2 * HD - 0.1, LINING);
  K.mat(0, 0.02, 0, 2 * HW - 0.1, 2 * HD - 0.1, plain(0x33302c, 0.95));
  for (let k = 0; k < 5; k++) K.panel(-1.2 + k * 0.6, 1.58, -HD - 0.015, 0.3, 0.32, STRIPE);
  for (const x of [-0.9, -0.3, 0.3, 0.9])
    K.box(x, 0.28, HD + 0.03, 0.035, WALL - 0.28, 0.012, SEAM);
  for (const x of [-HW - 0.12, HW + 0.12]) K.box(x, 0, HD - 0.2, 0.22, 0.24, 0.22, plain(0x4a4c4c)); // 바람에 버티는 누름돌
}

function kitchen(K: Kit): void {
  K.box(0, 0.9, 0.35, 2.7, 0.04, 0.95, STEEL);
  K.panel(0, 0.12, -0.02, 2.5, 0.7, plain(C.cartRed, 0.6));
  K.box(-0.85, 0.94, 0.25, 0.7, 0.16, 0.5, STEEL); // 어묵 통
  K.mat(-0.85, 1.102, 0.25, 0.62, 0.42, WARM);
  for (let k = 0; k < 5; k++)
    K.box(-1.08 + k * 0.115, 1.0, 0.2 + (k % 2) * 0.1, 0.015, 0.34, 0.015, plain(0xb08a50, 0.8));
  K.box(0, 0.94, 0.25, 0.62, 0.06, 0.5, plain(0x18191a, 0.4)); // 철판
  K.mat(0, 1.003, 0.25, 0.5, 0.38, plain(0xa8280f, 0.4));
  K.post(0.75, 0.94, 0.28, 0.17, 0.19, 0.2, 8, STEEL); // 라면 냄비
  K.mat(0.75, 1.143, 0.28, 0.2, 0.2, WARM);
  for (let k = 0; k < 3; k++)
    K.post(1.1 + (k % 2) * 0.1, 0.94, 0.12 + k * 0.13, 0.035, 0.018, 0.22, 5, BOTTLE);
  K.post(HW - 0.25, 0, HD + 0.22, 0.15, 0.15, 0.62, 8, plain(0x8a9094, 0.5)); // 가스통
}

function menu(K: Kit, seed: number): void {
  const rng = createRng(seed ^ 0x3e9);
  const z = -0.03; // 조리대 앞면. 카메라가 늘 위에서 보므로 뒷벽에 걸면 조리대에 가린다
  for (let k = 0; k < 4; k++) {
    const x = 1.02 - k * 0.68;
    K.panel(x, 0.44, z, 0.56, 0.32, PAPER);
    if (k === 0) K.text(x + 0.12, 0.55, z - 0.01, 0.017, '라면', INK);
    else K.panel(x, 0.62, z - 0.01, 0.2 + rng.next() * 0.22, 0.06, INK);
    K.text(x + 0.12, 0.47, z - 0.01, 0.011, String(rng.int(4, 9)) + '000', INK);
  }
}

function seats(K: Kit, seed: number): void {
  const rng = createRng(seed ^ 0x77b);
  K.box(0, 0.75, -1.6, 1.64, 0.02, 0.74, plain(0x7e8486, 0.6)); // neon이 세운 상판 위에 얹는 판
  for (const x of [-0.7, 0.7])
    for (const dz of [-0.28, 0.28]) K.box(x, 0, -1.6 + dz, 0.04, 0.72, 0.04, FRAME);
  for (const x of [-0.6, 0.6]) K.post(x, 0.45, -2.2, 0.2, 0.17, 0.04, 8, STOOL);
  const extra = [
    [-1.15, -1.55],
    [1.15, -1.7],
  ] as const;
  for (const [x, z] of extra)
    if (rng.next() < 0.8)
      K.post(x, 0, z, 0.19, 0.14, 0.44, 8, rng.next() < 0.5 ? STOOL : STOOL_BLUE);
  K.post(-0.35, 0.77, -1.55, 0.035, 0.018, 0.22, 5, BOTTLE);
  for (const x of [-0.12, 0.42]) K.post(x, 0.77, -1.68, 0.07, 0.1, 0.06, 6, plain(0xc8ccca, 0.4));
  K.mat(0.42, 0.832, -1.68, 0.12, 0.12, plain(0xb84a12, 0.4));
}

export function stallNear(K: Kit, seed: number): void {
  shell(K);
  kitchen(K);
  menu(K, seed);
  seats(K, seed);
  for (let k = 0; k < 8; k++)
    K.box(-1.33 + k * 0.38, 1.5, -HD - 0.04, 0.05, 0.07, 0.05, glow(NEON.neonAmber.hex, 1.6));
}

export function stallDetails(L: Layout): NearItem[] {
  return L.slots
    .filter((s) => s.kind === 'pojangmacha')
    .map((s) => {
      const spot = { x: s.x, y: s.y, z: s.z, yaw: s.rotY };
      return { ...spot, emit: (g) => stallNear(new Kit(g, spot), s.seed) };
    });
}
