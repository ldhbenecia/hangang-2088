import { expect, it } from 'vitest';
import { collectChunks, streetTest } from '../src/buildings/chunks';
import { chunkGrid } from '../src/buildings/params';
import { CITY, LAYOUT } from '../src/city/layout';

const build = (): unknown[] =>
  collectChunks(LAYOUT, chunkGrid(LAYOUT, CITY.chunkSize), streetTest(LAYOUT.roads)).flatMap((c) =>
    [c.l1.build(), c.l2.build()].map((g) => [
      c.i,
      c.j,
      c.o,
      c.lod0.length,
      g?.boundingSphere,
      g?.index?.array,
      ...Object.values(g?.attributes ?? {}).map((a) => a.array),
    ]),
  );

it('청크는 언제 만들어도 같다: 부팅 대기 중에 미리 만들고, 실패하면 init이 다시 만든다', () => {
  const first = build();
  const again = build();
  expect(again.length).toBe(first.length);
  again.forEach((v, i) => expect(v).toEqual(first[i]));
});
