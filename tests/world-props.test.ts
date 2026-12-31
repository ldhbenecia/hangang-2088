import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { PROPS, unpackProps } from '../src/materials/props';
import { createMaterialUniforms } from '../src/materials/uniforms';
import { buildTileBuildings, type BuildLevel } from '../src/world/buildings';
import { inputFromTile } from '../src/world/buildings/fromTile';
import { createPropLayer } from '../src/world/buildings/props';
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

  it('keeps the boxes when the file is unreadable', () => {
    const layer = createPropLayer(createMaterialUniforms());
    expect(layer.load(file.slice(0, 50))).toBe(false);
    expect(layer.group.children).toHaveLength(1);
    layer.dispose();
  });
});
