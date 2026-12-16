import {
  BufferAttribute,
  BufferGeometry,
  InterleavedBuffer,
  InterleavedBufferAttribute,
} from 'three';
import { describe, expect, it } from 'vitest';
import { packGeometry, packedBuffers } from '../src/core/packedGeometry';

describe('packed geometry', () => {
  it('lists a buffer shared by two attributes once, so postMessage can transfer it', () => {
    const buf = new Float32Array(18);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(buf.subarray(0, 9), 3));
    g.setAttribute('normal', new BufferAttribute(buf.subarray(9, 18), 3));
    const packed = packGeometry(g);
    const list = packedBuffers(packed);
    expect(list).toHaveLength(1);
    expect(() => structuredClone(packed, { transfer: list })).not.toThrow();
  });

  it('refuses interleaved attributes instead of dropping their stride', () => {
    const g = new BufferGeometry();
    const ib = new InterleavedBuffer(new Float32Array(18), 6);
    g.setAttribute('position', new InterleavedBufferAttribute(ib, 3, 0));
    g.setAttribute('normal', new InterleavedBufferAttribute(ib, 3, 3));
    expect(() => packGeometry(g)).toThrow(/interleaved/);
  });
});
