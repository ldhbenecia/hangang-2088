import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Box } from '../src/world/buildings/outline';
import { inputFromTile } from '../src/world/buildings/fromTile';
import { orientedBox, toShape } from '../src/world/buildings/outline';
import { decodeTile } from '../src/world/format/codec';
import { landmarksIn } from '../src/world/landmarks/seats';
import { LANDMARK_IDS } from '../src/world/buildings/landmarks';
import { seatOf } from '../src/world/landmarks/fit';
import { LANDMARK_SEATS } from '../src/world/landmarks/table';

const box = (w: number, d: number, rotY: number): Box => ({ x: 5, z: 7, w, d, rotY, fill: 1 });
const front = (rotY: number) => [Math.sin(rotY), Math.cos(rotY)] as const;

describe('seatOf', () => {
  it('정면을 가장 가까운 쪽으로 돌리고 긴 변을 정면으로 둔다', () => {
    for (const rot of [-0.04, 3.1, -3.14]) {
      const s = seatOf(box(49.6, 13.2, rot), [0, 1]);
      expect(front(s.rotY)[1]).toBeGreaterThan(0.99);
      expect([s.w, s.d]).toEqual([49.6, 13.2]);
    }
  });

  it('남북으로 긴 서울역은 동쪽을 본다', () => {
    for (const rot of [-1.55, 1.59]) {
      const s = seatOf(box(138.5, 28.1, rot), [1, 0]);
      expect(front(s.rotY)[0]).toBeGreaterThan(0.99);
      expect(s.w).toBe(138.5);
    }
  });

  it('거의 정사각형이면 돌아간 상자에서도 정면을 찾고 폭과 깊이를 바꾼다', () => {
    const s = seatOf(box(37.9, 36.1, 1.54), [0, 1]);
    expect(front(s.rotY)[1]).toBeGreaterThan(0.99);
    expect([s.w, s.d]).toEqual([36.1, 37.9]);
  });
});

it('형태를 앉히는 건물은 모두 헐지 않는 목록에 있다', () => {
  for (const [id, l] of LANDMARK_SEATS) expect(LANDMARK_IDS.get(id)).toBe(l.name);
});

it('광화문 타일에서 형태로 대신할 윤곽과 그 부분을 비운다', async () => {
  const tile = await decodeTile(new Uint8Array(readFileSync('public/world/v0/tiles/-1_-3.bin')));
  const seats = landmarksIn(tile);
  expect(seats.map((s) => s.landmark.name)).toEqual(
    expect.arrayContaining(['광화문', '흥례문', '근정전', '경회루']),
  );
  const left = inputFromTile(tile).buildings;
  expect(left.length).toBeGreaterThan(50);
  for (const b of left) {
    const o = orientedBox(toShape(b.rings)!.outer);
    for (const s of seats) {
      expect(b.id).not.toBe(s.id);
      expect(Math.hypot(o.x - s.seat.x, o.z - s.seat.z)).toBeGreaterThan(3);
    }
  }
  tile.buildings.flags.fill(16);
  expect(landmarksIn(tile)).toEqual([]);
});
