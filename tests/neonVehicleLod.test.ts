import { describe, expect, it } from 'vitest';
import type { Path, Vehicle } from '../src/neon/lanes';
import { carPosition, nearCars } from '../src/neon/vehicleLod';
import { farBoxGeometry } from '../src/neon/vehicleModels';

const road: Path = {
  id: 'r',
  points: [
    { x: 0, y: 0, z: 0 },
    { x: 1000, y: 0, z: 0 },
  ],
  length: 1000,
  closed: false,
  kind: 'ground',
  fade: 0,
};
const car = (u0: number, dir: 1 | -1 = 1, seed = 1): Vehicle => ({
  path: 0,
  u0,
  speed: 0.01,
  dir,
  lane: 0,
  lift: 0,
  seed,
});

describe('vehicle distance levels', () => {
  it('places a car where the shader does, both directions, wrapping past the end', () => {
    expect(carPosition(car(0.2), road, 10)?.x).toBeCloseTo(300);
    expect(carPosition(car(0.2, -1), road, 10)?.x).toBeCloseTo(700);
    expect(carPosition(car(0.95), road, 10)?.x).toBeCloseTo(50);
  });

  it('picks only cars inside the radius, within the drawn share, nearest first when capped', () => {
    const list = [0.1, 0.2, 0.3, 0.5, 0.52].map((u, i) => car(u, 1, i));
    const cam = { x: 500, y: 0, z: 0 };
    expect(nearCars(list, [road], 0, cam, 120, list.length, 10)).toEqual([3, 4]);
    expect(nearCars(list, [road], 0, cam, 250, list.length, 10)).toEqual([2, 3, 4]);
    expect(nearCars(list, [road], 0, cam, 250, 3, 10)).toEqual([2]);
    expect(nearCars(list, [road], 0, cam, 250, list.length, 2)).toEqual([3, 4]);
  });

  it('draws far cars as an 18-triangle hull with outward faces and a glass band', () => {
    const g = farBoxGeometry();
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    expect(p.count / 3).toBe(18);
    const glass = g.getAttribute('aGlass');
    let glassTris = 0;
    for (let i = 0; i < p.count; i += 3) glassTris += glass.getX(i);
    expect(glassTris).toBe(4);
    for (let i = 0; i < p.count; i += 3) {
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (let k = 0; k < 3; k++) {
        cx += p.getX(i + k) / 3;
        cy += p.getY(i + k) / 3;
        cz += p.getZ(i + k) / 3;
      }
      expect(cx * n.getX(i) + (cy - 0.57) * n.getY(i) + cz * n.getZ(i)).toBeGreaterThan(0);
    }
    g.dispose();
  });
});
