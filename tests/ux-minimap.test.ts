import { describe, expect, it } from 'vitest';
import { CITY, LAYOUT, zoneAt } from '../src/city/layout';
import { LANDMARK_PICK_R, landmarkAt, mapRect, mapTransform } from '../src/ux/minimap';

describe('minimap transform', () => {
  const t = mapTransform({ minX: -2000, maxX: 2000, minZ: -1300, maxZ: 1300 }, 400, 260);

  it('puts the map corners on the canvas corners, north up', () => {
    expect(t.toMap(-2000, -1300)).toEqual({ px: 0, py: 0 });
    expect(t.toMap(2000, 1300)).toEqual({ px: 400, py: 260 });
    expect(t.toMap(0, 0)).toEqual({ px: 200, py: 130 });
  });

  it('maps a canvas point back to the same world point', () => {
    for (const [x, z] of [
      [-1234, 567],
      [1800, -1200],
      [0, 0],
    ] as const) {
      const p = t.toMap(x, z);
      const w = t.toWorld(p.px, p.py);
      expect(w.x).toBeCloseTo(x, 6);
      expect(w.z).toBeCloseTo(z, 6);
    }
  });

  it('maps an off-centre rect: the west strip past the old edge lands on the left border', () => {
    const r = mapRect({ minX: -2412, maxX: 2100, minZ: -1760, maxZ: 1200 }, 2200, 1300);
    expect(r).toEqual({ minX: -2412, maxX: 2200, minZ: -1760, maxZ: 1300 });
    const m = mapTransform(r, 4612, 3060);
    expect(m.toMap(-2412, -1760)).toEqual({ px: 0, py: 0 });
    expect(m.toMap(2200, 1300)).toEqual({ px: 4612, py: 3060 });
  });
});

describe('minimap picking', () => {
  const rect = mapRect(LAYOUT.bounds, CITY.halfX, CITY.halfZ);
  const width = 288; // 데스크톱 패널의 미니맵 폭(css px)
  const t = mapTransform(rect, width, (width * (rect.maxZ - rect.minZ)) / (rect.maxX - rect.minX));

  it('a landmark dot picks its landmark', () => {
    const lm = LAYOUT.landmarks.find((l) => l.id === 'yeouido-gold');
    if (!lm) throw new Error('no 63 building landmark');
    const p = t.toMap(lm.x, lm.z);
    expect(landmarkAt(t, p.px + 1, p.py, 1)?.id).toBe('yeouido-gold');
    expect(landmarkAt(t, p.px + LANDMARK_PICK_R * 3, p.py + LANDMARK_PICK_R * 3, 1)?.id).not.toBe(
      'yeouido-gold',
    );
  });

  // 경계에서 3 px 안쪽: 손이 조금 빗나가도 옆 구역(영등포)으로 날아가지 않는 자리. 예전 7 px 반경은 9칸뿐이었다
  it('the crowded 여의도 zones keep room to pick the zone, not a landmark', () => {
    let spots = 0;
    for (let px = 0; px < width; px += 1) {
      for (let py = 0; py < t.toMap(0, rect.maxZ).py; py += 1) {
        const w0 = t.toWorld(px, py);
        const id = zoneAt(w0.x, w0.z).id;
        if (id !== 'yeouido' && id !== 'yeouido-west') continue;
        const inside = [-3, 0, 3].every((dx) =>
          [-3, 0, 3].every((dy) => {
            const w = t.toWorld(px + dx, py + dy);
            return zoneAt(w.x, w.z).id === id;
          }),
        );
        if (inside && landmarkAt(t, px, py, 1) === null) spots++;
      }
    }
    expect(spots).toBeGreaterThanOrEqual(30);
  });
});
