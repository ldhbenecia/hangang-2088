// 2088년 대교 보강: 교각의 강재 재킷과 수면 발광 칼라, 센서 포드, 경간 하나 아래 유지보수 갠트리. 대교마다 조합이 달라 서로 닮지 않는다.
import { RIVER, type Bridge } from '../city/layout';
import {
  bridgePoint,
  bridgeShape,
  deckYAt,
  lowerDeckY,
  pierStations,
  type BridgeFrame,
  type BridgeParts,
} from './bridgeFrame';
import type { InfraColors } from './colors';
import type { RGB, V3 } from './mesh';
import type { ColumnInstance } from './parts';
import { DECK_THICKNESS } from './profile';

type Tint = 'cyan' | 'amber' | 'magenta' | 'white';

interface Retrofit {
  tint: Tint; // 칼라와 포드 색
  jacket: boolean;
  gantry: number | null; // 다리 길이의 이 비율(0..1)에 가장 가까운 경간, null이면 없음
  pulse: boolean; // 칼라가 숨 쉬듯 밝기를 바꾼다
}

const NONE: Retrofit = { tint: 'cyan', jacket: false, gantry: null, pulse: false };

export const RETROFIT: Readonly<Record<string, Retrofit>> = {
  'br-seongsan': { tint: 'cyan', jacket: true, gantry: null, pulse: false },
  'br-yanghwa': { tint: 'white', jacket: false, gantry: 0.3, pulse: false },
  'br-seogang': { tint: 'magenta', jacket: true, gantry: null, pulse: true },
  'br-mapo': { tint: 'amber', jacket: true, gantry: 0.65, pulse: false },
  'br-hangang-rail': { tint: 'cyan', jacket: true, gantry: null, pulse: false },
  'br-hangang': { tint: 'white', jacket: false, gantry: 0.75, pulse: true },
  'br-banpo': { tint: 'cyan', jacket: false, gantry: null, pulse: true },
  'br-dongho': { tint: 'amber', jacket: true, gantry: 0.35, pulse: false },
  'br-seongsu': { tint: 'amber', jacket: true, gantry: null, pulse: true },
  'br-cheongdam': { tint: 'magenta', jacket: false, gantry: null, pulse: false },
  'br-olympic': { tint: 'cyan', jacket: true, gantry: 0.2, pulse: false },
};

export function retrofitOf(b: Bridge): Retrofit {
  const r = RETROFIT[b.id] ?? NONE;
  const blocked = bridgeShape(b) === 'deckArch' || lowerDeckY(b) !== undefined;
  return blocked ? { ...r, gantry: null } : r; // 데크 아치 리브나 아래층 데크가 갠트리 자리를 차지한다
}

function tintOf(c: InfraColors, t: Tint): { collar: RGB; pod: RGB } {
  switch (t) {
    case 'amber':
      return { collar: c.collarAmber, pod: c.podAmber };
    case 'magenta':
      return { collar: c.collarMagenta, pod: c.podMagenta };
    case 'white':
      return { collar: c.collarWhite, pod: c.podWhite };
    default:
      return { collar: c.collarCyan, pod: c.podCyan };
  }
}

function riverPiers(b: Bridge, columns: readonly ColumnInstance[]): ColumnInstance[] {
  return columns.filter((col) => col.owner === b.id && col.y0 === -8); // pushPiers가 강 속 교각을 y0 -8로 묻는다
}

const COLLAR_Y = RIVER.waterY + 0.35;

export function buildPierRetrofit(b: Bridge, parts: BridgeParts, c: InfraColors): void {
  const r = retrofitOf(b);
  const { collar, pod } = tintOf(c, r.tint);
  riverPiers(b, parts.columns).forEach((col, i) => {
    const lat: V3 = [Math.cos(col.rotY), 0, -Math.sin(col.rotY)];
    const along: V3 = [Math.sin(col.rotY), 0, Math.cos(col.rotY)];
    const at = (l: number, d: number, y: number): V3 => [
      col.x + lat[0] * l + along[0] * d,
      y,
      col.z + lat[2] * l + along[2] * d,
    ];
    const hw = col.w / 2 + 0.3;
    const hd = col.d / 2 + 0.3;
    const ring = (): void => {
      parts.glow.beam(at(-hw, -hd, COLLAR_Y), at(hw, -hd, COLLAR_Y), 0.18, 0.25, collar, along);
      parts.glow.beam(at(-hw, hd, COLLAR_Y), at(hw, hd, COLLAR_Y), 0.18, 0.25, collar, along);
      parts.glow.beam(at(-hw, -hd, COLLAR_Y), at(-hw, hd, COLLAR_Y), 0.18, 0.25, collar, lat);
      parts.glow.beam(at(hw, -hd, COLLAR_Y), at(hw, hd, COLLAR_Y), 0.18, 0.25, collar, lat);
    };
    if (r.pulse) parts.glow.withPulse(1 + i * 0.9, ring);
    else ring();
    if (r.jacket) {
      for (const y of [RIVER.waterY + 2.5, col.y1 - 2.2]) {
        if (y - RIVER.waterY < 1.5 || col.y1 - y < 1) continue;
        parts.detail.steel.beam(
          at(0, 0, y),
          at(0, 0, y + 0.9),
          col.w + 0.5,
          col.d + 0.5,
          c.jacket,
          lat,
        );
      }
    }
    const mid = (RIVER.waterY + col.y1) / 2;
    for (const sgn of [-1, 1] as const) {
      parts.points.push({
        p: at(sgn * (col.w / 2 + 0.25), 0, mid),
        size: [0.45, 0.45, 0.45],
        rotY: 0,
        color: pod,
      });
    }
  });
}

export function gantrySpan(b: Bridge, f: BridgeFrame, frac: number): [number, number] {
  const ends = [-f.spanHalf, ...pierStations(b, f), f.spanHalf];
  const target = -f.spanHalf + 2 * f.spanHalf * frac;
  let best: [number, number] = [ends[0] as number, ends[1] as number];
  for (let i = 0; i + 1 < ends.length; i++) {
    const s0 = ends[i] as number;
    const s1 = ends[i + 1] as number;
    if (Math.abs((s0 + s1) / 2 - target) < Math.abs((best[0] + best[1]) / 2 - target))
      best = [s0, s1];
  }
  return best;
}

export function buildGantry(b: Bridge, f: BridgeFrame, parts: BridgeParts, c: InfraColors): void {
  const r = retrofitOf(b);
  if (r.gantry === null) return;
  const [s0, s1] = gantrySpan(b, f, r.gantry);
  const railL = b.width / 2 - 1.5;
  const under = (s: number): number => deckYAt(b, f, s) - DECK_THICKNESS - 0.25;
  for (const sgn of [-1, 1] as const) {
    parts.detail.steel.beam(
      bridgePoint(f, s0 + 3, sgn * railL, under(s0 + 3)),
      bridgePoint(f, s1 - 3, sgn * railL, under(s1 - 3)),
      0.45,
      0.45,
      c.steel,
      f.v,
    );
  }
  const sc = s0 + 0.62 * (s1 - s0);
  const top = under(sc);
  const beamY = top - 2.6;
  const P = (l: number, y: number, ds = 0): V3 => bridgePoint(f, sc + ds, l, y);
  for (const ds of [-1.5, 1.5]) {
    parts.steel.beam(P(-railL, beamY, ds), P(railL, beamY, ds), 0.7, 0.7, c.gantry, f.u);
    for (const sgn of [-1, 1] as const) {
      parts.detail.steel.beam(
        P(sgn * railL, top, ds),
        P(sgn * railL, beamY, ds),
        0.35,
        0.35,
        c.gantry,
        f.v,
      );
    }
  }
  parts.steel.beam(
    P(railL * 0.35, beamY - 1.4),
    P(railL * 0.35, beamY + 0.2),
    3,
    3.2,
    c.gantry,
    f.v,
  );
  parts.glow.withPulse(2.2, () => {
    parts.glow.beam(
      P(-railL, beamY - 0.4, -1.5),
      P(railL, beamY - 0.4, -1.5),
      0.08,
      0.1,
      c.gantryLine,
      f.u,
    );
    parts.glow.beam(
      P(-railL, beamY - 0.4, 1.5),
      P(railL, beamY - 0.4, 1.5),
      0.08,
      0.1,
      c.gantryLine,
      f.u,
    );
  });
  for (const k of [-0.6, 0, 0.6]) {
    parts.points.push({
      p: P(k * railL, beamY - 0.55),
      size: [0.5, 0.18, 0.5],
      rotY: 0,
      color: c.workLamp,
    });
  }
}
