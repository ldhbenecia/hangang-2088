import { expect, it } from 'vitest';
import { mergeCells, runsOf } from '../src/world/future/cluster';
import type { FutureMesh } from '../src/world/future/mesh';

const tri = (x: number): FutureMesh => ({
  position: new Float32Array([x, 0, 0, x + 1, 0, 0, x, 1, 0]),
  normal: new Int8Array(9).fill(x),
  color: new Uint8Array(9).fill(x),
  face: new Float32Array(6).fill(x),
  skin: new Uint8Array(12).fill(x),
  index: new Uint16Array([0, 1, 2]),
  min: [x, 0, 0],
  max: [x + 1, 1, 0],
});

it('칸을 묶으면 정점과 색인과 상자가 칸의 자리만큼 옮겨진다', () => {
  const { mesh, ranges } = mergeCells([
    { mesh: tri(1), dx: -10, dz: 5 },
    { mesh: tri(2), dx: 20, dz: 0 },
  ]);
  expect([...mesh.position.slice(0, 3), ...mesh.position.slice(9, 12)]).toEqual([
    -9, 0, 5, 22, 0, 0,
  ]);
  expect([...mesh.index]).toEqual([0, 1, 2, 3, 4, 5]);
  expect([mesh.skin[0], mesh.skin[12], mesh.face[6]]).toEqual([1, 2, 2]);
  expect([mesh.min, mesh.max]).toEqual([
    [-9, 0, 0],
    [23, 1, 5],
  ]);
  expect(ranges).toEqual([
    { start: 0, count: 3 },
    { start: 3, count: 3 },
  ]);
});

it('이웃한 범위는 한 번에 그리고 빠진 칸에서만 끊는다', () => {
  const ranges = [0, 3, 6, 9].map((start) => ({ start, count: 3 }));
  expect(runsOf(ranges, () => true)).toEqual([{ start: 0, count: 12 }]);
  expect(runsOf(ranges, (i) => i !== 1)).toEqual([
    { start: 0, count: 3 },
    { start: 6, count: 6 },
  ]);
  expect(runsOf(ranges, () => false)).toEqual([]);
});
