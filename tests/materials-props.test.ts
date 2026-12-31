import { describe, expect, it } from 'vitest';
import { packProps, unpackProps, type PropMesh } from '../src/materials/props';

const triangle = (n: number): PropMesh => ({
  position: Int16Array.from({ length: n * 3 }, (_, k) => k * 37 - 500),
  uv: Int16Array.from({ length: n * 2 }, (_, k) => 900 - k * 51),
  normal: Int8Array.from({ length: n * 3 }, (_, k) => (k % 2 ? -127 : 127)),
  color: Uint8Array.from({ length: n * 3 }, (_, k) => 255 - k),
  layer: Uint8Array.from({ length: n }, () => 8),
  index: Uint16Array.from([0, 1, 2]),
});

describe('wall prop file', () => {
  it('reads back what it wrote, for odd and even vertex counts', () => {
    const meshes = [triangle(3), triangle(4), triangle(5)];
    expect(unpackProps(packProps(meshes))).toEqual(meshes);
  });

  it('reads from the middle of a larger buffer', () => {
    const file = packProps([triangle(3)]);
    const big = new Uint8Array(file.length + 7);
    big.set(file, 5);
    expect(unpackProps(big.subarray(5, 5 + file.length))).toEqual([triangle(3)]);
  });

  it('gives null for a wrong header, a cut file and an index out of range', () => {
    const file = packProps([triangle(3)]);
    expect(unpackProps(new Uint8Array(3))).toBeNull();
    expect(unpackProps(file.slice(0, -2))).toBeNull();
    const version = file.slice();
    version[4] = 9;
    expect(unpackProps(version)).toBeNull();
    const index = file.slice();
    index[index.length - 2] = 200;
    expect(unpackProps(index)).toBeNull();
  });
});
