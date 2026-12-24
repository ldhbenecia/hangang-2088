import { describe, expect, it } from 'vitest';
import { CITY, LAYOUT } from '../src/city/layout';
import { collectChunks } from '../src/buildings/chunks';
import { chunkGrid, chunkIndex, hostChunk } from '../src/buildings/params';
import { planStreetProps } from '../src/buildings/streetProps';
import { drivingSurfaces } from './surfaceAudit';

const grid = chunkGrid(LAYOUT, CITY.chunkSize);
const chunks = collectChunks(LAYOUT, grid, () => false);

describe('거리 소품이 서는 자리', () => {
  it('건물이 없는 칸의 소품도 이웃 청크가 맡아 그린다', () => {
    const props = planStreetProps(LAYOUT);
    const own = props.filter((p) => {
      const { i, j } = chunkIndex(p.x, p.z, grid);
      return chunks.some((c) => c.i === i && c.j === j);
    });
    expect(own.length).toBeLessThan(props.length); // 빈 칸이 실제로 있다
    expect(props.filter((p) => !hostChunk(chunks, p.x, p.z, grid))).toEqual([]);
  });

  it('비탈에서도 바닥에 묻히지 않는다', () => {
    const ground = drivingSurfaces(LAYOUT);
    const bad = planStreetProps(LAYOUT).flatMap((p) => {
      const ys = ground
        .heightsAt(p.x, p.z)
        .filter((h) => h.kind !== 'infra' && h.y < p.y + 3)
        .map((h) => h.y);
      const over = Math.max(...ys, -Infinity) - p.y;
      return over > 0.1 ? [`${p.kind} ${p.x.toFixed(1)},${p.z.toFixed(1)} ${over.toFixed(2)}`] : [];
    });
    expect(bad).toEqual([]);
  });
});
