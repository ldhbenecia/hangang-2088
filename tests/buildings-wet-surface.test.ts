import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { EDGE_UNIT, QUIET } from '../src/buildings/edgeSpan';
import { buildRoads, buildSidewalks } from '../src/buildings/roadGeo';
import { pavedBlocks } from '../src/buildings/roads';
import { addLanes } from '../src/buildings/groundLanes';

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

  it('차도의 반폭은 가장 넓은 도로를 넘지 않는다', () => {
    const roads = buildRoads(LAYOUT);
    addLanes(roads, true);
    const widest = Math.max(...LAYOUT.roads.map((r) => r.width));
    const lane = roads.getAttribute('aLane');
    let max = 0;
    for (let i = 0; i < lane.count; i++) max = Math.max(max, lane.getW(i));
    expect(max).toBeGreaterThan(1000);
    expect(max / 100).toBeLessThanOrEqual(widest / 2 + 0.01);
  });

  it('보도는 판의 네 변까지 거리를 싣고, 턱에는 무늬가 없다', () => {
    const longest = Math.max(
      ...pavedBlocks(LAYOUT).map(({ rect: r }) => Math.max(r.x1 - r.x0, r.z1 - r.z0)),
    );
    expect(longest).toBeLessThan(QUIET); // 넘으면 점자블록 표시와 거리가 섞인다
    const walks = buildSidewalks(LAYOUT);
    const n = walks.getAttribute('normal');
    const top = Array.from({ length: n.count }, (_, i) => n.getY(i) > 0.5);
    addLanes(walks, false);
    expect(walks.getAttribute('edge')).toBeUndefined();
    const a = walks.getAttribute('aLane');
    let busy = 0;
    let quiet = 0;
    let bad = 0;
    top.forEach((up, i) => {
      const e = [a.getX(i), a.getY(i), a.getZ(i), a.getW(i)].map((v) => v * EDGE_UNIT);
      if (!up) {
        if (e.some((v) => v > -0.5)) bad++;
        return;
      }
      if (e.some((v) => v < -0.01 || v > 2 * QUIET)) bad++;
      if (e.some((v) => v < QUIET)) busy++;
      else quiet++;
    });
    expect(bad).toBe(0);
    expect(busy).toBeGreaterThan(1000);
    expect(quiet).toBeGreaterThan(0);
  });
});
