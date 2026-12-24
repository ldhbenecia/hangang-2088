import type { BuildingSpec, Layout } from '../city/layout';

type SkyHoloKind = 'column' | 'band';

export interface SkyHolo {
  kind: SkyHoloKind;
  zoneId: string;
  text: string;
  x: number;
  y: number; // 기둥은 바닥, 띠는 오르기 시작하는 높이
  z: number;
  r: number;
  h: number;
  rise: number; // 띠가 오르는 거리, 기둥은 0
  spin: number; // rad/s
  color: 'neonCyan' | 'neonMagenta' | 'neonOrange' | 'neonAmber';
  seed: number;
}

// 구역마다 가장 높은 타워 옆에 한글 글자 기둥, 랜드마크 타워에는 감싸고 오르는 띠
export const SKY_HOLO_ZONES: readonly {
  zoneId: string;
  text: string;
  band: string | null;
  color: SkyHolo['color'];
}[] = [
  { zoneId: 'yongsan', text: '용산', band: 'YONGSAN 2088', color: 'neonCyan' },
  { zoneId: 'yeouido', text: '여의도', band: null, color: 'neonMagenta' },
  { zoneId: 'jamsil', text: '잠실', band: 'SEOUL SKY 2088', color: 'neonAmber' },
  { zoneId: 'gangnam', text: '강남', band: null, color: 'neonCyan' },
];

const COLUMN_R = 24;
const COLUMN_GAP = 70; // 타워 외곽에서 기둥 축까지 m
const COLUMN_ANGLES = 24;
const BAND_H = 30;

function footprint(b: Pick<BuildingSpec, 'w' | 'd'>): number {
  return Math.hypot(b.w, b.d) / 2;
}

// 기둥 둘레에서 이 높이 위로 솟은 건물까지 가장 가까운 수평 거리
function clearance(
  x: number,
  z: number,
  above: number,
  list: readonly Pick<BuildingSpec, 'x' | 'z' | 'w' | 'd' | 'h' | 'baseY'>[],
): number {
  let best = Infinity;
  for (const b of list) {
    if (b.baseY + b.h < above) continue;
    const d = Math.hypot(b.x - x, b.z - z) - footprint(b);
    if (d < best) best = d;
  }
  return best;
}

export function skyHoloSpots(L: Pick<Layout, 'buildings'>): SkyHolo[] {
  const out: SkyHolo[] = [];
  SKY_HOLO_ZONES.forEach((zone, zi) => {
    const inZone = L.buildings.filter((b) => b.zoneId === zone.zoneId);
    const top = inZone.reduce<BuildingSpec | null>((m, b) => (!m || b.h > m.h ? b : m), null);
    if (!top || top.h < 150) return;
    const base = top.baseY + top.h * 0.3;
    const h = Math.min(240, top.h * 0.5);
    const reach = footprint(top) + COLUMN_GAP;
    const near = L.buildings.filter((b) => Math.hypot(b.x - top.x, b.z - top.z) < reach + 250);
    let pick = { x: top.x + reach, z: top.z, c: -Infinity };
    for (let i = 0; i < COLUMN_ANGLES; i++) {
      const a = (i / COLUMN_ANGLES) * Math.PI * 2;
      const x = top.x + Math.cos(a) * reach;
      const z = top.z + Math.sin(a) * reach;
      const c = clearance(x, z, base, near);
      if (c > pick.c) pick = { x, z, c };
    }
    out.push({
      kind: 'column',
      zoneId: zone.zoneId,
      text: zone.text,
      x: pick.x,
      y: base,
      z: pick.z,
      r: COLUMN_R,
      h,
      rise: 0,
      spin: zi % 2 === 0 ? 0.08 : -0.08,
      color: zone.color,
      seed: zi * 0.23 + 0.1,
    });
    if (zone.band) {
      const y0 = top.baseY + top.h * 0.2;
      out.push({
        kind: 'band',
        zoneId: zone.zoneId,
        text: zone.band,
        x: top.x,
        y: y0,
        z: top.z,
        r: footprint(top) + 6,
        h: BAND_H,
        rise: top.h * 0.6,
        spin: -0.03,
        color: zone.color,
        seed: zi * 0.23 + 0.6,
      });
    }
  });
  return out;
}
