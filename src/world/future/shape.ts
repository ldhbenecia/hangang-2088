import type { Hue, Skin } from './skin';

// 타워와 아크는 자료로 먼저 만든다: 그리기, 충돌 상자, 스카이브리지가 붙을 자리가 모두 여기서 나온다
export interface Section {
  y: number; // m, 구조물의 땅에서 잰다
  u: number; // m, 구조물 로컬 중심
  v: number;
  w: number;
  d: number;
  r: number; // m, 모서리 반지름
  turn: number; // rad
  pts?: readonly (readonly [u: number, v: number])[]; // 네모가 아닌 단면. 있으면 r과 turn 대신 쓴다
  tilt?: readonly [du: number, dv: number]; // 기운 단면. 로컬 u, v로 1 m 갈 때 오르는 높이
}

export interface Volume {
  secs: Section[]; // 아래에서 위로
  skin: Skin;
  round: number; // 모서리를 나누는 수. 1이면 모따기
  top?: Skin;
  under?: Skin;
  seams?: { hue: Hue; every: number; power: number }; // 모서리를 타고 오르는 발광선. every개마다 하나
  belts?: { hue: Hue; at: number[]; power: number }; // 단면 번호마다 두르는 발광 띠
  ribs?: { skin: Skin; out: number; size: number; step: number }; // 바깥으로 띄운 외골격
  from?: number; // m, 외피 무늬가 시작하는 가로 자리. 이어 붙인 마디의 무늬를 잇는다
  solid: boolean; // 충돌과 스카이브리지가 쓰는 덩어리
}

export interface Beam {
  a: readonly [u: number, y: number, v: number];
  b: readonly [u: number, y: number, v: number];
  size: number;
  depth?: number;
  skin: Skin;
  near?: boolean; // 가까이서만 그린다
}

export interface Shape {
  volumes: Volume[];
  beams: Beam[];
}

export const section = (
  y: number,
  w: number,
  d: number,
  o: Partial<Omit<Section, 'y' | 'w' | 'd'>> = {},
): Section => ({ y, w, d, u: 0, v: 0, r: 2, turn: 0, ...o });

export function sectionAt(v: Volume, y: number): Section | null {
  const first = v.secs[0];
  const last = v.secs[v.secs.length - 1];
  if (!first || !last || y < first.y || y > last.y) return null;
  for (let i = 1; i < v.secs.length; i++) {
    const a = v.secs[i - 1] as Section;
    const b = v.secs[i] as Section;
    if (y > b.y) continue;
    const t = b.y - a.y < 1e-6 ? 0 : (y - a.y) / (b.y - a.y);
    const mix = (p: number, q: number): number => p + (q - p) * t;
    return {
      y,
      u: mix(a.u, b.u),
      v: mix(a.v, b.v),
      w: mix(a.w, b.w),
      d: mix(a.d, b.d),
      r: mix(a.r, b.r),
      turn: mix(a.turn, b.turn),
    };
  }
  return last;
}

export const riseOf = (s: Section, u: number, v: number): number =>
  s.tilt ? s.tilt[0] * u + s.tilt[1] * v : 0;

export function growSection(s: Section, out: number): Section {
  const grown = { ...s, w: s.w + 2 * out, d: s.d + 2 * out, r: s.r + out };
  if (!s.pts) return grown;
  const n = s.pts.length;
  const cu = s.pts.reduce((q, p) => q + p[0], 0) / n;
  const cv = s.pts.reduce((q, p) => q + p[1], 0) / n;
  const pts = s.pts.map(([u, v]): [number, number] => {
    const k = 1 + (out * 1.5) / (Math.hypot(u - cu, v - cv) || 1);
    return [cu + (u - cu) * k, cv + (v - cv) * k];
  });
  return { ...grown, pts };
}

// 모서리를 둥글린 단면. 위에서 볼 때 반시계이고 점 수는 (round + 1) × 4
export function sectionRing(s: Section, round: number): [u: number, v: number][] {
  if (s.pts) return s.pts.map(([u, v]) => [u, v]);
  const r = Math.min(s.r, s.w / 2, s.d / 2);
  const out: [number, number][] = [];
  const c = Math.cos(s.turn);
  const n = Math.sin(s.turn);
  for (let q = 0; q < 4; q++) {
    const cx = (q === 0 || q === 3 ? 1 : -1) * (s.w / 2 - r);
    const cv = (q < 2 ? -1 : 1) * (s.d / 2 - r);
    for (let k = 0; k <= round; k++) {
      const a = ((q + k / round) * Math.PI) / 2;
      const x = cx + Math.cos(a) * r;
      const z = cv - Math.sin(a) * r;
      out.push([s.u + c * x + n * z, s.v - n * x + c * z]);
    }
  }
  return out;
}
