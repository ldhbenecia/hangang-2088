import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { PROPS, unpackProps } from '../src/materials/props';
import { createMaterialUniforms } from '../src/materials/uniforms';
import { buildTileBuildings, type BuildLevel } from '../src/world/buildings';
import { inputFromTile } from '../src/world/buildings/fromTile';
import { createPropLayer, propSeat } from '../src/world/buildings/props';
import { PROP_STRIDE } from '../src/world/buildings/types';
import type { Env } from '../src/core/types';
import { sampleTile } from '../src/world/format/sample';

const file = new Uint8Array(readFileSync('public/assets/models/walls.bin'));

describe('committed wall props', () => {
  it('hold every model, sitting on the wall, within the budget', () => {
    const props = unpackProps(file) ?? [];
    expect(file.length).toBeLessThan(100 * 1024);
    expect(props).toHaveLength(Object.keys(PROPS).length);
    for (const m of props) {
      expect(m.index.length / 3).toBeLessThanOrEqual(200);
      const z = m.position.filter((_, i) => i % 3 === 2);
      expect(Math.min(...z)).toBe(0);
      expect(Math.max(...z)).toBeGreaterThan(50);
    }
  });
});

describe('wall prop seats', () => {
  const build = (level: BuildLevel): Float32Array =>
    buildTileBuildings(inputFromTile(sampleTile(0, 0)), level)?.props ?? new Float32Array();

  it('are written for near only, facing out of a wall', () => {
    expect(build('mid')).toHaveLength(0);
    const p = build('near');
    expect(p.length).toBeGreaterThan(PROP_STRIDE * 20);
    expect(p.length % PROP_STRIDE).toBe(0);
    for (let i = 0; i < p.length; i += PROP_STRIDE) {
      expect(p[i]).toBeLessThan(Object.keys(PROPS).length);
      expect(Math.hypot(p[i + 4] ?? 0, p[i + 5] ?? 0)).toBeCloseTo(1, 3);
    }
  });
});

describe('wall prop layer', () => {
  const env = { nightFactor: 1, powerOn: 1 } as Env;
  const seat = (x: number): number[] => [PROPS.camera, x, 5, 0, 0, 1, 1, 1];
  const counts = (g: THREE.Group): number[] =>
    g.children.map((m) =>
      m instanceof THREE.Mesh && m.geometry instanceof THREE.InstancedBufferGeometry
        ? m.geometry.instanceCount
        : -1,
    );

  it('draws boxes at once and models only around the camera', () => {
    const layer = createPropLayer(createMaterialUniforms());
    layer.setReach(45);
    layer.set('a', 1000, 0, Float32Array.from([...seat(0), ...seat(30), ...seat(400)]));
    const eye = new THREE.Vector3(1000, 5, 0);
    layer.update(eye, env);
    expect(counts(layer.group)).toEqual([3]);
    expect(layer.load(file)).toBe(true);
    layer.update(eye, env);
    expect(counts(layer.group)).toEqual([3, 0, 0, 0, 0, 0, 2]);
    layer.update(eye.set(1400, 5, 0), env);
    expect(counts(layer.group)[6]).toBe(1);
    layer.set('a', 0, 0, null);
    layer.update(eye, env);
    expect(counts(layer.group).every((n) => n === 0)).toBe(true);
    layer.dispose();
  });

  it('keeps the pattern and the place of a prop while the camera moves', () => {
    const layer = createPropLayer(createMaterialUniforms());
    layer.load(file);
    layer.set('a', 512, -1024, Float32Array.from(seat(7.3)));
    const eye = new THREE.Vector3(515, 5, -1020);
    const read = (): { at: number[]; pattern: number }[] =>
      layer.group.children.flatMap((m) => {
        if (!(m instanceof THREE.Mesh) || !(m.geometry instanceof THREE.InstancedBufferGeometry))
          return [];
        if (m.geometry.instanceCount === 0) return [];
        const p = new THREE.Vector3().fromBufferAttribute(m.geometry.getAttribute('iAt'), 0);
        const tint = m.geometry.getAttribute('iTint');
        return [{ at: p.applyMatrix4(m.matrixWorld).toArray(), pattern: tint.getW(0) }];
      });
    const origins = new Set<number>();
    for (let i = 0; i < 6; i++) {
      layer.update(eye, env);
      const seen = read();
      expect(seen).toHaveLength(2);
      for (const s of seen) {
        expect(s.pattern).toBeCloseTo(propSeat(519.3, -1024), 3);
        expect(s.at[0]).toBeCloseTo(519.3, 3);
        expect(s.at[2]).toBeCloseTo(-1024, 3);
      }
      origins.add(layer.group.children[6]?.position.x ?? NaN);
      eye.x += 7.7;
    }
    expect(origins.size).toBeGreaterThan(3);
    layer.dispose();
  });

  it('keeps the boxes when the file is unreadable', () => {
    const layer = createPropLayer(createMaterialUniforms());
    expect(layer.load(file.slice(0, 50))).toBe(false);
    expect(layer.group.children).toHaveLength(1);
    layer.dispose();
  });
});
