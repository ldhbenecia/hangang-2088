import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { GROUND_GRAIN, createGroundDetail } from '../src/terrain/groundDetail';

describe('ground detail (day grain and sky fill)', () => {
  it('patches after the rim, with its own cache key and the sky fill uniform', () => {
    const mat = new THREE.MeshStandardMaterial();
    const calls: string[] = [];
    mat.onBeforeCompile = () => calls.push('rim');
    mat.customProgramCacheKey = () => 'rim';
    const detail = createGroundDetail();
    detail.patch(mat);
    const shader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    mat.onBeforeCompile(shader, null as unknown as THREE.WebGLRenderer);
    expect(calls).toEqual(['rim']);
    expect(mat.customProgramCacheKey()).toBe('rim:ground-detail');
    expect(shader.fragmentShader).toContain('groundNoise( vGroundXZ');
    expect(shader.fragmentShader).toContain('diffuseColor.rgb * uGroundSkyFill');
    expect(shader.vertexShader).toContain('vGroundXZ =');
    const noise = (shader.uniforms as Record<string, { value: THREE.DataTexture }>).uGroundNoise;
    const texels = noise?.value.image.data as Uint8Array;
    const mean = texels.reduce((sum, v) => sum + v, 0) / texels.length / 255;
    expect(mean).toBeGreaterThan(0.48);
    expect(mean).toBeLessThan(0.52);
    detail.update(new THREE.Color(0.1, 0.2, 0.3), 0);
    const u = (shader.uniforms as Record<string, { value: THREE.Color }>).uGroundSkyFill;
    expect(u?.value.g).toBeCloseTo(0.2, 6);
    detail.update(undefined, 1);
    expect(u?.value.g).toBe(0);
    expect(GROUND_GRAIN.min).toBeLessThan(1);
    expect(GROUND_GRAIN.max).toBeGreaterThan(1);
  });
});
