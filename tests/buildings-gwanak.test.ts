import { describe, expect, it } from 'vitest';
import './setup-layout';
import { LAYOUT, SNU_GATE, buildingsInAabb, zoneAt } from '../src/city/layout';
import { GeoBuilder } from '../src/buildings/builder';
import { emitGate, emitLift, liftPoints } from '../src/buildings/gwanak';

describe('관악 정문과 케이블 리프트', () => {
  it('정문은 캠퍼스 북쪽 찻길 위에 걸치고 건물과 겹치지 않는다', () => {
    const { x, z, span } = SNU_GATE;
    expect(zoneAt(x, z).id).toBe('gwanak-campus');
    expect(buildingsInAabb(LAYOUT, x - span / 2 - 2, z - 2, x + span / 2 + 2, z + 2)).toEqual([]);
  });

  it('리프트는 산동네 위 정류장에서 꼭대기로 오르고 기둥은 건물 위에 서지 않는다', () => {
    const pts = liftPoints();
    expect(pts.length).toBeGreaterThanOrEqual(4);
    expect(pts.at(-1)!.ground).toBeGreaterThan(pts[0]!.ground + 80);
    for (const p of pts) {
      expect(zoneAt(p.x, p.z).id).toBe('gwanaksan');
      expect(buildingsInAabb(LAYOUT, p.x - 7, p.z - 7, p.x + 7, p.z + 7)).toEqual([]);
      expect(p.top).toBeGreaterThan(p.ground);
    }
  });

  it('한 메시로 그리고 삼각형이 작다', () => {
    const g = new GeoBuilder(0, 0);
    emitGate(g);
    emitLift(g);
    const geo = g.build()!;
    expect(geo.index!.count / 3).toBeLessThan(2000);
  });
});
