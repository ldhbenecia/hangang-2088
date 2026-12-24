import { Color, FogExp2, SRGBColorSpace, Vector3, type Scene } from 'three';
import type { PaletteSample, RGB } from '../core/palette';
import { FOG_UNIFORMS } from '../core/shaders/emissiveFog';
import type { Env } from '../core/types';
import { computeFog, fogBrightness, sunScatterStrength, type FogState } from './fog';
import { installFogChunks } from './fogChunks';

// lighting의 setSrgb와 다르다: 배율을 sRGB 값에 곱한 뒤 변환한다.
export const setSrgb = (c: Color, rgb: RGB, k = 1): Color =>
  c.setRGB(rgb[0] * k, rgb[1] * k, rgb[2] * k, SRGBColorSpace);

interface FogDriver {
  readonly sunDir: Vector3; // clouds가 읽는다
  readonly scatter: number;
  update(palette: PaletteSample, rain: number, scale: number, heightFog: boolean): FogState;
  dispose(): void;
}

export function createFogDriver(scene: Scene, env: Env, mapFog: number): FogDriver {
  const uninstallFog = installFogChunks();
  env.fogDensity *= mapFog;
  const fog = new FogExp2(env.fogColor.getHex(), env.fogDensity);
  const previousFog = scene.fog;
  scene.fog = fog;

  const sunDir = new Vector3(0, 1, 0);
  const sunFogColor = new Color();
  const height = FOG_UNIFORMS.cityFogHeight.value;
  const sun = FOG_UNIFORMS.cityFogSun.value;
  const sunCol = FOG_UNIFORMS.cityFogSunColor.value;
  let scatter = 0;

  return {
    sunDir,
    get scatter() {
      return scatter;
    },
    update(palette, rain, scale, heightFog) {
      const f = computeFog(palette, rain, scale);
      env.fogDensity = f.density;
      setSrgb(env.fogColor, f.color);
      fog.color.copy(env.fogColor);
      fog.density = f.density;

      height[3] = heightFog ? 1 : 0; // CPU 쪽은 heightFogEnabled()로 읽는다
      const ds = env.sunDirection.lengthSq();
      if (ds > 1e-6) sunDir.copy(env.sunDirection).multiplyScalar(1 / Math.sqrt(ds));
      scatter = sunScatterStrength(env.sunElevation);
      sun[0] = sunDir.x;
      sun[1] = sunDir.y;
      sun[2] = sunDir.z;
      sun[3] = scatter;
      setSrgb(sunFogColor, palette.fogSunColor, fogBrightness(rain));
      sunCol[0] = sunFogColor.r;
      sunCol[1] = sunFogColor.g;
      sunCol[2] = sunFogColor.b;
      return f;
    },
    dispose() {
      // 공유 유니폼은 컴파일된 머티리얼에 남으므로 기본값으로 되돌린다
      height[3] = 1;
      sun.set([0, 1, 0, 0]);
      sunCol.fill(0);
      if (scene.fog === fog) scene.fog = previousFog;
      uninstallFog();
    },
  };
}
