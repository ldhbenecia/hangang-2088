import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { smoothstep } from '../src/city/math';
import { buildBeltField, clumpRadius, treeSpots } from '../src/terrain/greenbelt';
import { fieldAt, fromField, planFields, toField } from '../src/terrain/fieldPlan';
import { FIELD, FIELD_SIZE } from '../src/terrain/greenbeltFormat';
import {
  groundRadius,
  groundWaterDistance,
  nearRidge,
  outsideMap,
  rimBand,
} from '../src/terrain/shape';

const parks = LAYOUT.districts.filter((d) => d.kind === 'park').map((d) => d.polygon);
const field = buildBeltField(LAYOUT.buildings, parks, groundRadius(), 256);
const { cells } = field;
const kinds = (): number[] => {
  const n = [0, 0, 0, 0, 0, 0];
  for (let k = 0; k < cells.data.length; k += 4) n[cells.data[k]!]!++;
  return n;
};

describe('field plan', () => {
  it('rotates back and forth', () => {
    const [u, v] = toField(812, -1430);
    const [x, z] = fromField(u, v);
    expect(x).toBeCloseTo(812, 6);
    expect(z).toBeCloseTo(-1430, 6);
  });

  it('has every kind of plot, mostly paddies and dry fields', () => {
    const n = kinds();
    for (const k of Object.values(FIELD)) expect(n[k]).toBeGreaterThan(0);
    expect(n[FIELD.paddy]! + n[FIELD.dry]!).toBeGreaterThan(n[FIELD.greenhouse]! * 2);
  });

  it('lies in clear air next to the city, not only in the far haze', () => {
    const rim = rimBand(nearRidge());
    let near = 0;
    let all = 0;
    for (let j = 0; j < cells.h; j++)
      for (let i = 0; i < cells.w; i++) {
        if (cells.data[(j * cells.w + i) * 4] === FIELD.none) continue;
        const [x, z] = fromField(
          (i - cells.w / 2 + 0.5) * FIELD_SIZE[0],
          (j - cells.h / 2 + 0.5) * FIELD_SIZE[1],
        );
        all++;
        if (outsideMap(x, z) < 700) near++;
        expect(smoothstep(rim.start, rim.end, Math.hypot(x, z))).toBeLessThan(0.4);
      }
    expect(near).toBeGreaterThan(all * 0.3);
  });

  it('keeps plots off the river', () => {
    for (let j = 0; j < cells.h; j++)
      for (let i = 0; i < cells.w; i++) {
        if (cells.data[(j * cells.w + i) * 4] === FIELD.none) continue;
        const [x, z] = fromField(
          (i - cells.w / 2 + 0.5) * FIELD_SIZE[0],
          (j - cells.h / 2 + 0.5) * FIELD_SIZE[1],
        );
        expect(groundWaterDistance(x, z)).toBeGreaterThan(20);
      }
  });

  it('grows trees on the banks only, not in the crops', () => {
    const inside = treeSpots(field, groundRadius()).filter((t) => {
      const f = fieldAt(cells, t.x, t.z);
      const edge = Math.min(f.u, FIELD_SIZE[0] - f.u, f.v, FIELD_SIZE[1] - f.v);
      return f.kind !== FIELD.none && edge > 1.5;
    });
    expect(inside).toHaveLength(0);
    expect(clumpRadius(5, 0.85)).toBeLessThan(6);
  });

  it('is the same for the same seed', () => {
    const a = planFields(1500, () => 1);
    expect(planFields(1500, () => 1).data).toEqual(a.data);
  });
});
