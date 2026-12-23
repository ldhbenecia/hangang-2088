import { describe, expect, it } from 'vitest';
import { LAYOUT, buildingsInAabb, districtAt, zoneAt } from '../src/city/layout';
import { ZONE_STATIONS, nameEntrances } from '../src/buildings/stations';
import { hasHangul, hasHanja } from '../src/neon/content';
import { GeoBuilder } from '../src/buildings/builder';
import {
  busStopStations,
  densityOf,
  planStreetProps,
  type PropKind,
} from '../src/buildings/streetProps';
import { streetProp } from '../src/buildings/streetFurniture';

describe('거리 소품', () => {
  const props = planStreetProps(LAYOUT);

  it('같은 layout은 같은 소품을 내고 여섯 종류가 모두 나온다', () => {
    const again = planStreetProps({ ...LAYOUT }); // 결과가 레이아웃마다 저장돼 있어 새 객체로 다시 구한다
    expect(again).not.toBe(props);
    expect(again).toEqual(props);
    const kinds = new Set<PropKind>(props.map((p) => p.kind));
    expect([...kinds].sort()).toEqual([
      'bench',
      'kiosk',
      'mobility',
      'robotPod',
      'subway',
      'vending',
    ]);
  });

  it('번화가가 주거지보다 촘촘하다', () => {
    const n = { dense: 0, mid: 0, sparse: 0 };
    for (const p of props) n[densityOf(districtAt(p.x, p.z))]++;
    expect(n.dense).toBeGreaterThan(n.mid);
    expect(n.mid).toBeGreaterThan(n.sparse);
  });

  it('소품은 건물과 겹치지 않고 서로 떨어져 있다', () => {
    for (const p of props)
      expect(buildingsInAabb(LAYOUT, p.x - 0.3, p.z - 0.3, p.x + 0.3, p.z + 0.3)).toEqual([]);
    for (let i = 0; i < props.length; i++) {
      for (let j = i + 1; j < props.length; j++) {
        const a = props[i]!;
        const b = props[j]!;
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.5);
      }
    }
  });

  it('지오메트리를 만든다', () => {
    const g = new GeoBuilder(0, 0);
    for (const p of props) streetProp(g, p);
    expect(g.vertexCount).toBeGreaterThan(0);
  });

  it('지하철 입구마다 구역의 실제 역 이름과 기둥 꼭대기 이름판 자리가 있다', () => {
    const subs = props.filter((p) => p.kind === 'subway');
    expect(subs.length).toBeGreaterThan(5);
    const all = new Set(Object.values(ZONE_STATIONS).flat());
    for (const p of subs) {
      expect(p.station).toBeDefined();
      const name = p.station ?? '';
      expect(name.endsWith('역')).toBe(true);
      expect(hasHangul(name) && !hasHanja(name)).toBe(true);
      const own = ZONE_STATIONS[zoneAt(p.x, p.z).id];
      if (own) expect(own).toContain(name);
      else expect(all.has(name) || name === '여의나루역').toBe(true);
      const s = p.sign!;
      expect(Math.hypot(s.nx, s.nz)).toBeCloseTo(1, 6);
      expect(s.y - p.y).toBeGreaterThan(2.2);
      expect(Math.hypot(s.x - p.x, s.z - p.z)).toBeLessThan(4);
    }
    for (const p of props) if (p.kind !== 'subway') expect(p.station).toBeUndefined();
    const zones = new Set(subs.map((p) => zoneAt(p.x, p.z).id));
    for (const id of ['jongno', 'gangnam', 'yeouido', 'hongdae', 'jamsil', 'yongsan'])
      expect(zones).toContain(id);
  });

  it('같은 구역의 입구는 서쪽부터 역 목록 순서로 이름을 받는다', () => {
    const pts = [
      { x: 900, z: 500 },
      { x: 600, z: 560 },
    ];
    const id = zoneAt(600, 560).id;
    if (zoneAt(900, 500).id !== id || !ZONE_STATIONS[id]) return;
    const names = ZONE_STATIONS[id];
    expect(nameEntrances(pts)).toEqual([names[1 % names.length], names[0]]);
  });

  it('버스 정류장마다 가까운 역 이름이 붙는다', () => {
    const stops = busStopStations(LAYOUT);
    expect(stops.length).toBe(LAYOUT.slots.filter((s) => s.kind === 'busStop').length);
    for (const s of stops) {
      expect(LAYOUT.slots[s.slot]?.kind).toBe('busStop');
      expect(s.station.endsWith('역')).toBe(true);
    }
  });
});
