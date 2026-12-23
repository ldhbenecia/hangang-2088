import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { buildRoads, buildSidewalks } from '../src/buildings/roadGeo';
import { addLanes } from '../src/buildings/wetSurface';

describe('바닥 무늬 속성', () => {
  it('도로 사각형에서 진행 방향, 옆 거리, 반폭을 되찾는다', () => {
    const g = new THREE.BufferGeometry();
    // 동쪽으로 가는 폭 10 m 도로: 첫 변이 진행 방향이고 +l 쪽(남쪽)이 먼저다
    const pos = [0, 0, 5, 40, 0, 5, 40, 0, -5, 0, 0, -5];
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute(
      'normal',
      new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3),
    );
    addLanes(g, true);
    const a = g.getAttribute('aLane');
    expect([a.getX(0), a.getY(0)]).toEqual([32767, 0]);
    expect([0, 1, 2, 3].map((i) => a.getZ(i))).toEqual([500, 500, -500, -500]);
    expect(a.getW(0)).toBe(500);
    expect(g.getAttribute('normal').getY(0)).toBeCloseTo(1, 5);
  });

  it('차도의 반폭은 가장 넓은 도로를 넘지 않고, 보도 옆면(경계석)에는 무늬 폭이 없다', () => {
    const roads = buildRoads(LAYOUT);
    addLanes(roads, true);
    const widest = Math.max(...LAYOUT.roads.map((r) => r.width));
    const lane = roads.getAttribute('aLane');
    let max = 0;
    for (let i = 0; i < lane.count; i++) max = Math.max(max, lane.getW(i));
    expect(max).toBeGreaterThan(1000);
    expect(max / 100).toBeLessThanOrEqual(widest / 2 + 0.01);

    const walks = buildSidewalks(LAYOUT);
    const flat = Array.from({ length: walks.getAttribute('normal').count }, (_, i) =>
      walks.getAttribute('normal').getY(i),
    );
    addLanes(walks, false);
    const w = walks.getAttribute('aLane');
    flat.forEach((ny, i) => {
      if (ny < 0.5) expect(w.getW(i)).toBeLessThan(50);
    });
  });
});
