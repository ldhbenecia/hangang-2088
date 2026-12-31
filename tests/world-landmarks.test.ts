import { readFileSync } from 'node:fs';
import { Box3, Mesh, MeshBasicMaterial } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { Box } from '../src/world/buildings/outline';
import { inputFromTile } from '../src/world/buildings/fromTile';
import { orientedBox, toShape } from '../src/world/buildings/outline';
import { decodeTile } from '../src/world/format/codec';
import { createLandmarkLayer } from '../src/world/landmarks';
import { tileKey } from '../src/world/rings';
import { landmarksIn } from '../src/world/landmarks/seats';
import { LANDMARK_IDS } from '../src/world/buildings/landmarks';
import { seatOf } from '../src/world/landmarks/fit';
import { landmarkMesh, mergeLandmarks } from '../src/world/landmarks/forms';
import { LANDMARK_SEATS } from '../src/world/landmarks/table';

describe('궁궐의 행각', () => {
  it('겹친 부분은 빼고 윤곽을 부분의 꼭대기 높이로 짓는다', async () => {
    const t = await decodeTile(new Uint8Array(readFileSync('public/world/v0/tiles/-1_-3.bin')));
    const { buildings } = inputFromTile(t);
    const hall = buildings.find((b) => b.id === 279961010);
    expect([hall?.use, hall?.height]).toEqual(['heritage', 8]);
    expect(buildings.some((b) => b.id === 1583598367 || b.id === 1583598369)).toBe(false);
  });
});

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

it('석조전의 계단 조각은 이웃 타일에서도 빼고, 종묘의 월랑은 덧대지 않는다', async () => {
  const at = async (key: string) =>
    decodeTile(new Uint8Array(readFileSync(`public/world/v0/tiles/${key}.bin`)));
  const steps = await at('-1_0');
  expect(steps.buildings.id).toContain(19360995);
  expect(inputFromTile(steps).buildings.some((b) => b.id === 19360995)).toBe(false);
  const shrine = await at('2_-2');
  const wing = inputFromTile(shrine).buildings.find((b) => b.id === 382428476);
  expect([wing?.use, wing?.role]).toEqual(['heritage', 'keep']);
  const hall = landmarksIn(shrine).find((s) => s.landmark.name === '종묘 정전')!;
  const i = shrine.buildings.id.indexOf(hall.id);
  expect(hall.y).toBeGreaterThan(shrine.buildings.base[i]! / 32);
});

it('명동대성당의 짧은 정면은 종탑이 있는 북북서쪽을 본다', async () => {
  const tile = await decodeTile(new Uint8Array(readFileSync('public/world/v0/tiles/1_0.bin')));
  const { seat } = landmarksIn(tile).find((s) => s.landmark.name === '명동대성당')!;
  const [x, z] = front(seat.rotY);
  expect(x).toBeLessThan(-0.4);
  expect(z).toBeLessThan(-0.8);
  expect(seat.w).toBeLessThan(seat.d);
});

it('석조전과 독립문의 돌에는 벽 질감이 있고 지붕 꼭대기가 표의 높이와 같다', () => {
  const material = new MeshBasicMaterial();
  for (const l of LANDMARK_SEATS.values()) {
    if (!['석조전', '독립문', '종묘 정전', '세종문화회관'].includes(l.name)) continue;
    const mesh = landmarkMesh(l, { x: 0, z: 0, rotY: 0, w: 60, d: 30 }, 0, material)!;
    expect(new Box3().setFromObject(mesh).max.y).toBeCloseTo(l.h, 1);
    const wall = mesh.geometry.getAttribute('aWall');
    const layers = new Set(Array.from({ length: wall.count }, (_, i) => wall.getZ(i)));
    expect(layers.size).toBeGreaterThan(1);
    mesh.geometry.dispose();
  }
});

it('남산서울타워는 탑 자리에 서고 낮은 기단 건물은 남긴다', async () => {
  const tile = await decodeTile(new Uint8Array(readFileSync('public/world/v0/tiles/1_3.bin')));
  const seat = landmarksIn(tile).find((s) => s.landmark.name === '남산서울타워')!.seat;
  expect(seat.x + 512).toBeCloseTo(911.9, 0);
  expect(seat.z + 1536).toBeCloseTo(1676.1, 0);
  const ids = inputFromTile(tile).buildings.map((b) => b.id);
  expect(ids).toContain(5501624);
  expect(ids).not.toContain(370286010);
  expect(ids).not.toContain(1214950316);
  expect(inputFromTile(tile).buildings.find((b) => b.id === 238866254)?.use).toBe('mast');
});

it('이웃 타일에 담긴 종로타워의 기둥도 뺀다', async () => {
  const tile = await decodeTile(new Uint8Array(readFileSync('public/world/v0/tiles/1_-1.bin')));
  const ids = inputFromTile(tile).buildings.map((b) => b.id);
  expect(tile.buildings.id).toContain(1203368744);
  expect(ids).not.toContain(1203368744);
  expect(ids).not.toContain(1203371173);
});

it('타일이 오면 랜드마크를 한 프레임에 하나씩 짓고 메시 하나로 묶으며, 내리면 해제한다', async () => {
  const tile = await decodeTile(new Uint8Array(readFileSync('public/world/v0/tiles/-1_-3.bin')));
  const material = new MeshBasicMaterial();
  const layer = createLandmarkLayer(material);
  const seated = landmarksIn(tile);
  layer.add(tile);
  layer.add(tile);
  expect(layer.pending()).toBe(seated.length);
  await vi.waitUntil(() => layer.update() || layer.pending() === 0, { timeout: 20000 });
  const meshes = layer.group.children[0]!.children.filter((m): m is Mesh => m instanceof Mesh);
  expect(meshes).toHaveLength(1);
  const whole = meshes[0]!;
  expect([...(whole.userData['landmarks'] as string[])].sort()).toEqual(
    seated.map((s) => s.landmark.name).sort(),
  );
  const box = new Box3().setFromObject(whole);
  expect(box.max.y).toBeCloseTo(Math.max(...seated.map((s) => s.y + s.landmark.h)), 1);
  const count = whole.geometry.getAttribute('position').count;
  expect(whole.geometry.getAttribute('aWall').count).toBe(count);
  let freed = 0;
  whole.geometry.addEventListener('dispose', () => freed++);
  layer.remove(tileKey(tile.tx, tile.tz));
  expect(freed).toBe(1);
  expect(layer.group.children).toHaveLength(0);
  layer.dispose();
});

it('형태의 꼭대기는 표의 높이와 같다', () => {
  const material = new MeshBasicMaterial();
  for (const l of LANDMARK_SEATS.values()) {
    const mesh = landmarkMesh(l, { x: 0, z: 0, rotY: 0, w: 40, d: 30 }, 0, material)!;
    expect(new Box3().setFromObject(mesh).max.y, l.name).toBeCloseTo(l.h, 1);
    expect(mesh.geometry.getAttribute('aWall').count).toBe(
      mesh.geometry.getAttribute('position').count,
    );
    mesh.geometry.dispose();
  }
});

it('하나로 묶어도 정점마다의 창과 조명 값이 그대로다', () => {
  const material = new MeshBasicMaterial();
  const names = ['근정문', '종묘 정전', '명동대성당'];
  const meshes = [...LANDMARK_SEATS.values()]
    .filter((l) => names.includes(l.name))
    .map((l) => landmarkMesh(l, { x: 0, z: 0, rotY: 0, w: 40, d: 30 }, 0, material)!);
  expect(meshes).toHaveLength(names.length);
  const valuesOf = (geo: Mesh['geometry'], name: string): number[] => {
    const a = geo.getAttribute(name);
    return Array.from({ length: a.count }, (_, i) => [
      a.getX(i),
      a.getY(i),
      a.getZ(i),
      a.getW(i),
    ]).flat();
  };
  const attributes = ['aWin', 'aInfo', 'aWall'];
  const before = attributes.map((n) => meshes.flatMap((m) => valuesOf(m.geometry, n)));
  const whole = mergeLandmarks(meshes, material);
  attributes.forEach((n, k) => expect(valuesOf(whole.geometry, n), n).toEqual(before[k]));
  whole.geometry.dispose();
});

it('tone은 표면 색만 낮추고 빛나는 면은 그대로 둔다', () => {
  const l = [...LANDMARK_SEATS.values()].find((s) => s.name === '63빌딩')!;
  const seat = { x: 0, z: 0, rotY: 0, w: 65, d: 43 };
  const colors = (tone: number): ArrayLike<number> =>
    landmarkMesh({ ...l, tone }, seat, 0, new MeshBasicMaterial())!.geometry.getAttribute('color')
      .array;
  const [full, half] = [colors(1), colors(0.5)];
  const ratios = new Set<number>();
  for (let i = 0; i < full.length; i++)
    if (full[i]! > 0) ratios.add(Math.round((half[i]! / full[i]!) * 20) / 20);
  expect([...ratios].sort()).toEqual([0.5, 1]);
});
