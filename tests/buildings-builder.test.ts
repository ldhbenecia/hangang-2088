import * as THREE from 'three';
import { expect, it } from 'vitest';
import { GeoBuilder, type Style } from '../src/buildings/builder';

const style = (): Style => ({
  type: 1,
  color: new THREE.Color(0.2, 0.4, 0.6),
  cellW: 3.3,
  cellH: 3.1,
  winW: 0.7,
  winH: 0.6,
  windowY: 1.5,
  seed: 0.123,
  lit: 0.4,
  param: 2,
  storefront: false,
});
const srgb = (v: number): number =>
  Math.round(new THREE.Color(v, v, v).getRGB(new THREE.Color(), THREE.SRGBColorSpace).r * 255);

it('같은 스타일 객체를 고쳐 써도 정점마다 그때의 값이 남는다', () => {
  const g = new GeoBuilder(10, 20);
  const s = style();
  const n = [0, -1, 0.5] as const;
  g.vertex([11, 2, 23], n, 4, s);
  s.color.setRGB(0.9, 0.01, 0);
  s.lit = 0.8;
  s.cellW = 5;
  g.vertex([12, 3, 24], n, 5, s);
  s.color.setRGB(0.2, 0.4, 0.6);
  g.vertex([13, 4, 25], n, 6, s);
  g.tri(0, 1, 2);
  const geo = g.build()!;
  const at = (name: string): number[] => {
    const a = geo.getAttribute(name);
    return Array.from({ length: a.count * a.itemSize }, (_, i) =>
      a.getComponent(Math.floor(i / a.itemSize), i % a.itemSize),
    );
  };
  expect(at('position')).toEqual([1, 2, 3, 2, 3, 4, 3, 4, 5]);
  expect(Array.from(geo.getAttribute('normal').array).slice(0, 3)).toEqual([0, -127, 64]);
  const color = Array.from(geo.getAttribute('color').array);
  expect(color).toEqual([0.2, 0.4, 0.6, 0.9, 0.01, 0, 0.2, 0.4, 0.6].map(srgb));
  expect(at('aFace')).toEqual([4, 0.5, 5, 1.5, 6, 2.5]);
  const half = (name: string): number[] => at(name).map((v) => THREE.DataUtils.fromHalfFloat(v));
  const win = half('aWin');
  expect([win[0], win[4], win[8]].map((v) => +v!.toFixed(2))).toEqual([3.3, 5, 5]);
  const info = half('aInfo');
  expect([info[2], info[6], info[10]].map((v) => +v!.toFixed(2))).toEqual([0.4, 0.8, 0.8]);
  expect(Array.from(geo.index!.array)).toEqual([0, 1, 2]);
});

it('버퍼가 커져도 앞의 정점이 남는다', () => {
  const g = new GeoBuilder(0, 0);
  const s = style();
  for (let i = 0; i < 5000; i++) g.vertex([i, 0, -i], [0, 1, 0], i, s);
  g.tri(0, 4998, 4999);
  const p = g.build()!.getAttribute('position');
  expect(p.count).toBe(5000);
  for (const i of [0, 1023, 1024, 2048, 4999]) expect(p.getX(i)).toBe(i);
});
