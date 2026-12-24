import { describe, expect, it } from 'vitest';
import { CITY, LAYOUT } from '../src/city/layout';
import { collectChunks } from '../src/buildings/chunks';
import { chunkGrid, hostChunk } from '../src/buildings/params';
import { planStreetProps } from '../src/buildings/streetProps';
import { drivingSurfaces } from './surfaceAudit';

const grid = chunkGrid(LAYOUT, CITY.chunkSize);
const chunks = collectChunks(LAYOUT, grid, () => false);

describe('거리 소품이 서는 자리', () => {
  it('소품마다 그려 줄 청크가 있고, 건물이 없는 칸은 이웃이 맡는다', () => {
    const props = planStreetProps(LAYOUT);
    expect(props.filter((p) => !hostChunk(chunks, p.x, p.z, grid))).toEqual([]);
    const p = props[0]!;
    const own = hostChunk(chunks, p.x, p.z, grid)!;
    const rest = chunks.filter((c) => c !== own);
    const next = hostChunk(rest, p.x, p.z, grid)!;
    expect(Math.max(Math.abs(next.i - own.i), Math.abs(next.j - own.j))).toBe(1);
    expect(hostChunk([], p.x, p.z, grid)).toBeNull();
  });

  it('비탈에서도 바닥에 묻히지 않는다', () => {
    const ground = drivingSurfaces(LAYOUT);
    const bad = planStreetProps(LAYOUT).flatMap((p) => {
      const ys = ground
        .heightsAt(p.x, p.z)
        .filter((h) => h.kind !== 'infra' && h.kind !== 'site' && h.y < p.y + 3)
        .map((h) => h.y);
      const over = Math.max(...ys, -Infinity) - p.y;
      return over > 0.1 ? [`${p.kind} ${p.x.toFixed(1)},${p.z.toFixed(1)} ${over.toFixed(2)}`] : [];
    });
    expect(bad).toEqual([]);
  });
});
