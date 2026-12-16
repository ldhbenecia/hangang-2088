import { describe, expect, it } from 'vitest';
import { LAYOUT, placeAt, zoneAt } from '../src/city/layout';
import { pointSegmentDistance } from '../src/city/math';
import { buildingCard } from '../src/ux/cardInfo';

const landmark = (id: string) => LAYOUT.landmarks.find((l) => l.id === id)!;

describe('places', () => {
  it('names 숭례문 and 서울역 inside their district', () => {
    for (const [id, name] of [
      ['sungnyemun', '숭례문'],
      ['seoul-station', '서울역'],
    ] as const) {
      const lm = landmark(id);
      expect(placeAt(LAYOUT, lm.x, lm.z)?.name, id).toBe(name);
      expect(zoneAt(lm.x, lm.z).name).not.toBe(name);
    }
    expect(placeAt(LAYOUT, 0, 0)).toBeNull();
  });

  it('shows the place on nearby building cards but keeps the zone on the landmark itself', () => {
    const station = landmark('seoul-station');
    const self = LAYOUT.buildings[station.buildingId!]!;
    expect(buildingCard(self).zone).not.toBe('서울역');
    const near = LAYOUT.buildings.find(
      (b) => !b.tags.landmark && placeAt(LAYOUT, b.x, b.z)?.landmark === 'seoul-station',
    );
    if (near) expect(buildingCard(near).zone).toBe('서울역');
  });

  it('puts 숭례문 on 세종대로 north-east of 서울역, as in real Seoul', () => {
    const gate = landmark('sungnyemun');
    const station = landmark('seoul-station');
    expect(gate.z).toBeLessThan(station.z - 40);
    expect(gate.x).toBeGreaterThan(station.x + 40);
    expect(Math.hypot(gate.x - station.x, gate.z - station.z)).toBeLessThan(200);
    const sejong = LAYOUT.namedRoads.find((r) => r.id === 'rd-sejong')!;
    const near = Math.min(
      ...sejong.points.slice(1).map((b, i) => pointSegmentDistance(gate, sejong.points[i]!, b)),
    );
    expect(near).toBeLessThan(60);
    expect(zoneAt(station.x, station.z).id).toBe('yongsan');
  });

  it('keeps places plain data', () => {
    expect(structuredClone(LAYOUT.places)).toEqual(LAYOUT.places);
  });
});
