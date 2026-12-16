import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CAR_PAINT } from '../src/core/palette';
import { createRng } from '../src/core/random';
import { createNeonUniforms } from '../src/neon/glsl';
import { bodyMaterial, carPaint } from '../src/neon/traffic';

describe('ground car paint', () => {
  const rng = createRng(11);
  const seeds = Array.from({ length: 4000 }, () => rng.int(0, 1e6));
  const counts = new Map<number, number>();
  for (const s of seeds) counts.set(carPaint(s), (counts.get(carPaint(s)) ?? 0) + 1);
  const total = CAR_PAINT.reduce((a, [, w]) => a + w, 0);
  const colors = CAR_PAINT.map(([c]) => c);

  it('uses every paint, each near its weight', () => {
    for (const [color, w] of CAR_PAINT) {
      const share = (counts.get(color) ?? 0) / seeds.length;
      expect(Math.abs(share - w / total)).toBeLessThan(0.03);
    }
  });

  it('keeps the paint of known seeds', () => {
    expect([0, 1, 2, 3, 12345, 999999].map(carPaint)).toEqual([
      0xe6e7e4, 0x5b5f64, 0xe6e7e4, 0x24324a, 0x141618, 0xa7abb0,
    ]);
  });

  it('returns a listed paint for negative, fractional and NaN seeds', () => {
    for (const s of [-1, -987654, 0.5, 41.9, Number.NaN, Infinity]) {
      expect(colors).toContain(carPaint(s));
    }
  });
});

describe('vehicle body shader', () => {
  it('finds every chunk it replaces in the physical shader', () => {
    const tex = new THREE.DataTexture(new Float32Array(4), 1, 1, THREE.RGBAFormat, THREE.FloatType);
    const m = bodyMaterial(createNeonUniforms(), tex, tex);
    const shader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.physical.vertexShader,
      fragmentShader: THREE.ShaderLib.physical.fragmentShader,
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    m.onBeforeCompile(shader, undefined as unknown as THREE.WebGLRenderer);
    expect(shader.fragmentShader).toContain('diffuseColor.rgb = mix(vPaint, uGlass, vGlass);');
    expect(shader.fragmentShader).not.toContain('#include <color_fragment>');
    expect(shader.fragmentShader).toContain('metalnessFactor = mix(');
    expect(shader.fragmentShader).toContain('roughnessFactor = mix(');
    expect(shader.vertexShader).toContain('attribute vec3 iPaint;');
    expect(shader.vertexShader).toContain('vPaint = iPaint;');
    expect(shader.vertexShader).toContain('vec3 transformed = vP +');
    m.dispose();
    tex.dispose();
  });
});
