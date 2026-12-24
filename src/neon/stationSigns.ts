import * as THREE from 'three';
import { MATERIAL, NEON, type NeonName } from '../core/palette';
import type { Quality } from '../core/types';
import type { StreetProp } from '../buildings/streetProps';
import type { ParkItem } from '../infra/riverPark';
export { planRiverPark } from '../infra/riverPark'; // neonCore는 부팅 청크라 직접 가져오지 않는다
import type { NeonUniforms } from './glsl';
import type { FlatSign } from './signBase';
import type { buildFlatSigns } from './signs';

// 지하철 입구 기둥 위 이름판(#291)의 양면 글자와 한강공원 매점 간판 띠의 글자. 첫 프레임 뒤에 불러온다.
// neonCore와 같이 쓰는 모듈을 값으로 import하면 부팅 청크가 갈라져 first load가 는다. 필요한 것은 인자로 받는다
const CELL_W = 256;
const CELL_H = 88;
const COLS = 8;
const INSET = 0.92; // 판 테두리를 남긴다
const LIFT = 0.004; // m, 판 겉면에서 띄움
const CELL = 40; // m, 카메라가 이 칸을 넘을 때만 다시 고른다
const KIOSK_H = 200; // px, 매점 간판은 한 줄 전체(2048 px)를 쓴다. 띠 6 × 0.6 m와 비율을 맞춘다
export const KIOSK_NAMES = [
  '한강 편의점',
  '한강매점',
  '라면 · 치킨',
  '편의점 24시',
  '컵밥 · 음료',
  '쉼터매점',
];
const LINES: readonly NeonName[] = ['neonCyan', 'neonAmber', 'neonMagenta', 'neonTeal', 'neonRed'];

interface StationFace {
  name: string;
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
  w: number;
  h: number;
  kiosk?: boolean;
}

// 입구마다 판의 앞뒤 두 면. 각 면은 바깥(n 또는 -n)을 본다
export function stationFaces(props: readonly StreetProp[]): StationFace[] {
  const out: StationFace[] = [];
  for (const p of props) {
    const s = p.sign;
    if (p.kind !== 'subway' || !s || !p.station) continue;
    for (const k of [1, -1]) {
      const off = s.t / 2 + LIFT;
      out.push({
        name: p.station,
        x: s.x + s.nx * off * k,
        y: s.y,
        z: s.z + s.nz * off * k,
        nx: s.nx * k,
        nz: s.nz * k,
        w: s.w * INSET,
        h: s.h * INSET,
      });
    }
  }
  return out;
}

// 편의점 컨테이너(infra/riverPark.ts의 kiosk) 물 쪽 간판 띠: 가운데, 바깥 1.33 m, 높이 2.02~2.62 m
export function kioskFaces(items: readonly ParkItem[], parkY: number): StationFace[] {
  return items
    .filter((it) => it.kind === 'kiosk')
    .map((it) => {
      const off = 1.33 + LIFT;
      return {
        name:
          KIOSK_NAMES[Math.abs(Math.round(it.p[0] * 7 + it.p[2] * 13)) % KIOSK_NAMES.length] ??
          '매점',
        x: it.p[0] + it.out[0] * off,
        y: parkY + 2.32,
        z: it.p[2] + it.out[2] * off,
        nx: it.out[0],
        nz: it.out[2],
        w: 6 * 0.96,
        h: 0.6 * INSET,
        kiosk: true,
      };
    });
}

export function lineColor(name: string): NeonName {
  let h = 0;
  for (const ch of name) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return LINES[h % LINES.length] ?? 'neonCyan';
}

const css = (hex: number): string => `#${hex.toString(16).padStart(6, '0')}`;

function bake(
  names: readonly string[],
  kiosks: readonly string[],
  font: string,
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  const top = CELL_H * Math.ceil(names.length / COLS);
  canvas.width = CELL_W * COLS;
  canvas.height = top + KIOSK_H * kiosks.length;
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  names.forEach((name, i) => {
    const x0 = CELL_W * (i % COLS);
    const y0 = CELL_H * Math.floor(i / COLS);
    g.fillStyle = css(MATERIAL.facadeDark);
    g.fillRect(x0, y0, CELL_W, CELL_H);
    g.fillStyle = css(NEON[lineColor(name)].hex);
    g.beginPath();
    g.arc(x0 + CELL_H * 0.42, y0 + CELL_H / 2, CELL_H * 0.24, 0, Math.PI * 2); // 노선 색 원
    g.fill();
    g.fillStyle = css(NEON.neonWhite.hex);
    g.font = `700 ${CELL_H * 0.46}px ${font}`;
    const left = CELL_H * 0.78;
    g.fillText(name, x0 + left + (CELL_W - left) / 2 - 4, y0 + CELL_H / 2, CELL_W - left - 12);
  });
  kiosks.forEach((name, i) => {
    const y0 = top + KIOSK_H * i;
    g.fillStyle = css(NEON.neonCyan.hex); // 띠 본래의 청록 바탕을 살린다
    g.fillRect(0, y0, canvas.width, KIOSK_H);
    g.fillStyle = css(MATERIAL.facadeDark);
    g.fillRect(0, y0 + KIOSK_H * 0.12, canvas.width, KIOSK_H * 0.76);
    g.fillStyle = css(NEON.neonWhite.hex);
    g.font = `800 ${KIOSK_H * 0.8}px ${font}`;
    g.letterSpacing = `${KIOSK_H * 0.12}px`;
    g.fillText(name, canvas.width / 2, y0 + KIOSK_H / 2 + 4, canvas.width * 0.8);
    g.letterSpacing = '0px';
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = 4;
  return tex;
}

export interface StationSigns {
  mesh: THREE.Mesh;
  update(camera: THREE.Vector3, quality: Quality): void;
  dispose(): void;
}

interface StationSignDeps {
  props: readonly StreetProp[];
  parkItems: readonly ParkItem[];
  parkY: number;
  font: string;
  reach: (q: Quality) => number; // 입구 소품과 같은 LOD0 거리, low는 0
  buildFlatSigns: typeof buildFlatSigns;
}

export function buildStationSigns(
  shared: NeonUniforms,
  deps: StationSignDeps,
): StationSigns | null {
  const faces = [...stationFaces(deps.props), ...kioskFaces(deps.parkItems, deps.parkY)];
  if (faces.length === 0) return null;
  const names = [...new Set(faces.filter((f) => !f.kiosk).map((f) => f.name))];
  const kiosks = [...new Set(faces.filter((f) => f.kiosk).map((f) => f.name))];
  const tex = bake(names, kiosks, deps.font);
  if (!tex) return null;
  const W = CELL_W * COLS;
  const top = CELL_H * Math.ceil(names.length / COLS);
  const H = top + KIOSK_H * kiosks.length;
  const cells = [
    ...names.map((text, i) => {
      const x0 = CELL_W * (i % COLS);
      const y0 = CELL_H * Math.floor(i / COLS);
      return {
        text,
        chars: Array.from(text).length,
        aspect: CELL_W / CELL_H,
        uv: [x0 / W, 1 - (y0 + CELL_H) / H, CELL_W / W, CELL_H / H] as const,
      };
    }),
    ...kiosks.map((text, i) => ({
      text,
      chars: Array.from(text).length,
      aspect: W / KIOSK_H,
      uv: [0, 1 - (top + KIOSK_H * (i + 1)) / H, 1, KIOSK_H / H] as const,
    })),
  ];
  const index = new Map([...names, ...kiosks.map((k) => `kiosk:${k}`)].map((n, i) => [n, i]));
  const signs: FlatSign[] = faces.map((f, i) => ({
    kind: 'panel',
    building: -1,
    face: 0,
    x: f.x,
    y: f.y,
    z: f.z,
    nx: f.nx,
    nz: f.nz,
    w: f.w,
    h: f.h,
    cell: index.get(f.kiosk ? `kiosk:${f.name}` : f.name) ?? 0,
    color: 'neonWhite',
    anim: 0, // Anim.none
    zone: 0,
    seed: i * 7919,
    doubleSided: false,
    u0: 0,
    u1: 1,
    y0: f.y - f.h / 2,
    y1: f.y + f.h / 2,
    vol: null,
  }));
  const mesh = deps.buildFlatSigns(shared, tex, { cells }, signs);
  mesh.name = 'neon-station-signs';
  const geo = mesh.geometry;
  if (!(geo instanceof THREE.InstancedBufferGeometry)) throw new Error('flat signs not instanced');
  const attrs = Object.values(geo.attributes).filter(
    (a): a is THREE.InstancedBufferAttribute => a instanceof THREE.InstancedBufferAttribute,
  );
  const full = attrs.map((a) => (a.array as Float32Array).slice());
  geo.instanceCount = 0;
  let cellX = Number.NaN;
  let cellZ = Number.NaN;
  let reach = -1;
  return {
    mesh,
    update(camera, quality) {
      const cx = Math.floor(camera.x / CELL);
      const cz = Math.floor(camera.z / CELL);
      const r = deps.reach(quality);
      if (cx === cellX && cz === cellZ && r === reach) return;
      cellX = cx;
      cellZ = cz;
      reach = r;
      let n = 0;
      faces.forEach((f, i) => {
        if (Math.hypot(f.x - camera.x, f.z - camera.z) > r) return;
        attrs.forEach((a, k) => {
          const s = a.itemSize;
          (a.array as Float32Array).set(
            (full[k] as Float32Array).subarray(i * s, i * s + s),
            n * s,
          );
        });
        n++;
      });
      for (const a of attrs) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, n * a.itemSize);
        a.needsUpdate = true;
      }
      geo.instanceCount = n;
    },
    dispose() {
      geo.dispose();
      (mesh.material as THREE.Material).dispose();
      tex.dispose();
    },
  };
}
