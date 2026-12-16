import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { obbOverlap, pointSegmentDistance, toLocal } from '../src/city/math';
import { terrainHeight } from '../src/city/mountains';
import { PALACE_AXIS_X, palaceCenter, PALACE_BUILDINGS } from '../src/city/palace';
import {
  PLAZA,
  bendStub,
  nearPlaza,
  plazaSite,
  plazaWallLots,
  sungnyemunIsland,
} from '../src/city/plaza';
import { landmarkViewById } from '../src/ux/presets';

const site = plazaSite();
const plaza = () => LAYOUT.landmarks.find((l) => l.id === 'gwanghwamun-plaza')!;
const box = (b: { x: number; z: number; w: number; d: number; rotY: number }) => ({
  x: b.x,
  z: b.z,
  hw: b.w / 2,
  hd: b.d / 2,
  rotY: b.rotY,
});

describe('광화문광장', () => {
  it('runs south from the gate on the palace axis', () => {
    const lm = plaza();
    expect(lm.name).toBe('광화문광장');
    expect(lm.buildingId).toBeNull();
    expect(lm.x).toBe(PALACE_AXIS_X);
    const gate = palaceCenter(PALACE_BUILDINGS.find((b) => b.id === 'gwanghwamun')!);
    expect(lm.z - lm.d / 2 - gate.z).toBeLessThan(60);
    expect(lm.d).toBeGreaterThanOrEqual(120);
    expect(lm.w).toBeGreaterThanOrEqual(35);
  });

  it('keeps buildings, roads and slots off the plaza', () => {
    for (const b of LAYOUT.buildings)
      expect(obbOverlap(box(b), site, -1e-6), b.tags.name).toBe(false);
    for (const r of LAYOUT.roads) {
      for (let z = PLAZA.z0; z <= PLAZA.z1; z += 5) {
        for (const dx of [-site.hw, 0, site.hw]) {
          const d = pointSegmentDistance({ x: site.x + dx, z }, r.a, r.b);
          expect(d, `road ${r.id}`).toBeGreaterThan(r.width / 2);
        }
      }
    }
    for (const s of LAYOUT.slots) {
      const inside = Math.abs(s.x - site.x) < site.hw && Math.abs(s.z - site.z) < site.hd;
      expect(inside, `${s.kind} ${s.x},${s.z}`).toBe(false);
    }
  });

  it('is flat ground', () => {
    for (let z = PLAZA.z0; z <= PLAZA.z1; z += 10) {
      for (const dx of [-site.hw, 0, site.hw]) expect(terrainHeight(site.x + dx, z)).toBe(0);
    }
  });

  it('lines both sides with named mid-rise walls and no rooftop crosses nearby', () => {
    for (const { name } of plazaWallLots()) {
      const b = LAYOUT.buildings.find((s) => s.tags.name === name);
      expect(b, name).toBeDefined();
      expect(b!.h).toBeGreaterThanOrEqual(20);
      expect(b!.h).toBeLessThanOrEqual(40);
    }
    const sides = plazaWallLots().map(({ obb }) => Math.sign(obb.x - site.x));
    expect(new Set(sides)).toEqual(new Set([-1, 1]));
    for (const b of LAYOUT.buildings) {
      if (nearPlaza(b.x, b.z)) expect(b.tags.cross, b.tags.name).toBeUndefined();
    }
  });

  it('starts 세종대로 at the palace front and keeps it beside the plaza', () => {
    const sejong = LAYOUT.namedRoads.find((r) => r.id === 'rd-sejong')!;
    const [a, b] = sejong.points as [{ x: number; z: number }, { x: number; z: number }];
    expect(a.x).toBe(b.x);
    expect(Math.abs(a.x - site.x)).toBeGreaterThan(site.hw + sejong.width / 2);
    expect(b.z).toBeGreaterThan(PLAZA.z0 + 70); // 꺾임 원호는 광장 남쪽 끝 40 m 앞에서 시작한다
  });

  it('leaves no short street stubs beside the bent 세종대로 or inside the 숭례문 island', () => {
    const sejong = LAYOUT.namedRoads.find((r) => r.id === 'rd-sejong')!;
    const station = sejong.points.at(-1)!;
    const gate = LAYOUT.landmarks.find((l) => l.id === 'sungnyemun')!;
    const isl = sungnyemunIsland(gate);
    for (const r of LAYOUT.roads) {
      if (r.kind !== 'street') continue;
      expect(bendStub(station, r.a, r.b), `road ${r.id}`).toBe(false);
      for (const p of [r.a, r.b]) {
        const l = toLocal(p.x - isl.x, p.z - isl.z, isl.rotY);
        const inside = Math.abs(l.x) < isl.hw && Math.abs(l.z) < isl.hd;
        expect(inside, `road ${r.id}`).toBe(false);
      }
    }
    for (const b of LAYOUT.buildings) {
      if (b.tags.landmark === 'sungnyemun') continue;
      expect(obbOverlap(box(b), isl, -1e-6), b.tags.name).toBe(false);
    }
  });

  it('frames the chip view from above the south end looking north at the gate', () => {
    const v = landmarkViewById('gwanghwamun-plaza')!;
    expect(v.position.x).toBeCloseTo(PALACE_AXIS_X);
    expect(v.position.z).toBeGreaterThan(PLAZA.z1);
    expect(v.position.y).toBeGreaterThan(35);
    expect(v.position.y).toBeLessThan(60);
    expect(v.target.z).toBeLessThan(v.position.z - 100);
  });
});
