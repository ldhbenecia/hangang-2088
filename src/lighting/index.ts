import * as THREE from 'three';
import {
  CLEAR_SKY_FILL_GAIN,
  CLEAR_SKY_FILL_TINT,
  DAY_SKY_FILL,
  DUSK_FILL,
  DUSK_FILL_TINT,
  NIGHT_FILL_AMBIENT,
  NIGHT_SKY_FILL,
  paletteAt,
  type PaletteSample,
  type RGB,
} from '../core/palette';
import type { Ctx, CityModuleInstance } from '../core/types';
import { stepClear } from '../core/weather';
import { createEnvMaps } from './envMap';
import { createSky } from './sky';
import {
  advanceTime,
  blendFillTint,
  dayFactorAt,
  duskFillAt,
  lampsOnAt,
  fillColorAt,
  fillFactorAt,
  envKeyAt,
  keyLightAt,
  moonDirectionAt,
  lookDownGain,
  skyFillAt,
  sunDirectionAt,
  type EnvKey,
} from './sun';
import { LIGHT_DISTANCE, createSunShadow } from './sunShadow';

const TIME_PRESETS: readonly (readonly [label: string, timeOfDay: number])[] = [
  ['Midnight 00:00', 0],
  ['Dawn 06:00', 0.25],
  ['Noon 12:00', 0.5],
  ['Sunset 18:43', 0.78],
];

function setSrgb(color: THREE.Color, rgb: RGB, scale = 1): THREE.Color {
  return color.setRGB(rgb[0], rgb[1], rgb[2], THREE.SRGBColorSpace).multiplyScalar(scale);
}

export function init(ctx: Ctx): CityModuleInstance {
  const { scene, renderer, camera, gui, env } = ctx;
  const ci = env.quality === 'ci';

  const settings = {
    dayMinutes: 8,
    paused: false,
    shadows: !ci,
    exposureTrim: 1,
  };

  const key = new THREE.DirectionalLight(0xffffff, 0);
  key.name = 'keyLight';
  const sunShadow = createSunShadow(ctx, key, ci);
  scene.add(key, key.target);

  const hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 0);
  hemi.name = 'hemiLight';
  scene.add(hemi);

  const sky = createSky();
  scene.add(sky.mesh);
  const envMaps = createEnvMaps(renderer, ci ? 64 : 256);
  let envKey: EnvKey | null = null;

  const moonDir = new THREE.Vector3();
  const horizonAnti = new THREE.Color();
  env.horizonAntiColor = horizonAnti;
  const fillColor = new THREE.Color(0, 0, 0);
  const fillRgb: [number, number, number] = [0, 0, 0];
  env.fillColor = fillColor;
  env.fillFactor = 0;
  const skyFill = new THREE.Color(0, 0, 0);
  const skyFillRgb: [number, number, number] = [0, 0, 0];
  const zenithRgb: [number, number, number] = [0, 0, 0];
  const fillTint: [number, number, number] = [0, 0, 0];
  const clearTint = new THREE.Color().setHex(CLEAR_SKY_FILL_TINT).toArray() as [
    number,
    number,
    number,
  ];
  env.skyFill = skyFill;
  const surfaceFill = new THREE.Color(0, 0, 0);
  env.surfaceFill = surfaceFill;
  const duskTint = new THREE.Color().setHex(DUSK_FILL_TINT);
  duskTint.multiplyScalar(DUSK_FILL / Math.max(duskTint.r, duskTint.g, duskTint.b));
  const duskFill = new THREE.Color();
  const nightFill = new THREE.Color();
  const look = new THREE.Vector3();
  let frame = 0;
  let pal: PaletteSample = paletteAt(env.timeOfDay, env.clear);
  let palTime = env.timeOfDay;
  let palClear = env.clear;

  function apply(dt: number, warmup: boolean): void {
    const t = env.timeOfDay;
    if (t !== palTime || env.clear !== palClear) {
      pal = paletteAt(t, env.clear); // 할당하므로 시간이나 날씨가 바뀔 때만 다시 샘플
      palTime = t;
      palClear = env.clear;
    }

    sunDirectionAt(t, env.sunDirection);
    env.sunElevation = env.sunDirection.y;
    moonDirectionAt(t, moonDir);
    env.dayFactor = dayFactorAt(env.sunElevation);
    env.nightFactor = 1 - env.dayFactor;
    env.lampsOn = lampsOnAt(env.sunElevation);
    env.fillFactor = fillFactorAt(env.sunElevation);

    setSrgb(env.horizonColor, pal.horizonColor);
    setSrgb(env.skyColor, pal.skyColor);
    setSrgb(horizonAnti, pal.horizonAntiSun);
    env.skyColor.toArray(zenithRgb);
    fillColor.fromArray(fillColorAt(env.sunElevation, zenithRgb, NIGHT_FILL_AMBIENT, fillRgb));
    const skyFillMax = DAY_SKY_FILL * (1 + (CLEAR_SKY_FILL_GAIN - 1) * env.clear);
    blendFillTint(zenithRgb, clearTint, env.clear, fillTint);
    skyFill.fromArray(skyFillAt(env.sunElevation, fillTint, skyFillMax, skyFillRgb));
    const adapt = lookDownGain(camera.getWorldDirection(look).y, env.dayFactor);
    fillColor.multiplyScalar(adapt);
    nightFill.copy(fillColor).multiplyScalar(NIGHT_SKY_FILL / Math.max(...NIGHT_FILL_AMBIENT));
    skyFill.add(nightFill);
    duskFill.copy(duskTint).multiplyScalar(duskFillAt(env.sunElevation));
    surfaceFill.copy(skyFill).add(duskFill);
    env.neonGain = pal.neonGain;
    env.windowLitRatio = pal.windowLitRatio;

    const kl = keyLightAt(env.sunElevation, moonDir.y);
    const showShadow =
      settings.shadows &&
      sunShadow.allowed &&
      kl.body === 'sun' &&
      pal.shadows > 0.5 &&
      env.sunElevation > 0.02;
    const center = sunShadow.update(dt, showShadow, warmup); // 광원 타깃보다 먼저 절두체를 맞춘다
    const dir = kl.body === 'sun' ? env.sunDirection : moonDir;
    key.target.position.set(center.cx, 0, center.cz);
    key.position.copy(dir).multiplyScalar(LIGHT_DISTANCE).add(key.target.position);
    key.target.updateMatrixWorld();
    setSrgb(key.color, pal.sunColor);
    key.intensity = pal.sunIntensity * kl.weight;

    setSrgb(hemi.color, pal.hemiSky);
    setSrgb(hemi.groundColor, pal.hemiGround);
    hemi.intensity = pal.hemiIntensity;

    renderer.toneMappingExposure = pal.toneMappingExposure * settings.exposureTrim * env.powerOn;

    const u = sky.uniforms;
    u.uZenith.value.copy(env.skyColor);
    u.uHorizon.value.copy(env.horizonColor);
    u.uHorizonAnti.value.copy(horizonAnti);
    setSrgb(u.uGlow.value, pal.cityGlow, pal.cityGlowIntensity);
    setSrgb(u.uGround.value, pal.fogColor);
    u.uSunDir.value.copy(env.sunDirection);
    u.uSunColor.value.copy(key.color);
    u.uSunVis.value = THREE.MathUtils.clamp((env.sunElevation + 0.03) / 0.06, 0, 1);
    u.uGlare.value = env.clear * env.dayFactor;
    u.uMoonDir.value.copy(moonDir);
    u.uMoonColor.value.copy(key.color);
    u.uMoonVis.value = env.nightFactor * THREE.MathUtils.clamp(moonDir.y / 0.05, 0, 1);

    const k = envKeyAt(t, env.clear);
    if (k !== envKey) {
      envKey = k;
      scene.environment = envMaps.get(k);
    }
    scene.environmentIntensity = pal.envMapIntensity;
  }

  const folder = gui.addFolder('Time & Sun');
  folder.add(env, 'timeOfDay', 0, 1, 0.001).name('time of day').listen();
  folder.add(settings, 'dayMinutes', 1, 30, 0.5).name('day length (min)');
  folder.add(settings, 'paused').name('pause cycle');
  const shadowToggle = folder.add(settings, 'shadows').name('sun shadows');
  if (ci) shadowToggle.disable();
  folder.add(settings, 'exposureTrim', 0.5, 1.5, 0.01).name('exposure trim');
  for (const [label, time] of TIME_PRESETS) {
    folder.add({ go: () => (env.timeOfDay = time) }, 'go').name(label);
  }
  folder.close();

  if (!ci) envMaps.bakeAll(); // 세션 중 굽기는 프레임을 멈추므로 부팅 때 모두 굽는다(ci는 지연)
  // three는 텍스처와 버퍼만 다시 올린다. 한 번만 그려 두는 환경맵과 그림자 맵은 여기서 다시 그린다
  const onRestored = (): void => {
    envMaps.forget();
    if (!ci) envMaps.bakeAll();
    envKey = null;
    renderer.shadowMap.needsUpdate = true;
  };
  renderer.domElement.addEventListener('webglcontextrestored', onRestored);
  apply(0, true); // 다른 모듈이 자기 init에서 env를 읽는다

  return {
    update(dt) {
      env.timeOfDay = advanceTime(
        env.timeOfDay,
        dt,
        settings.dayMinutes * 60,
        env.timeLocked || settings.paused,
      );
      env.clear = stepClear(env.clear, env.clearTarget, dt);
      apply(dt, frame < 3);
      frame++;
    },
    dispose() {
      renderer.domElement.removeEventListener('webglcontextrestored', onRestored);
      sunShadow.dispose();
      folder.destroy();
      scene.remove(key, key.target, hemi, sky.mesh);
      key.dispose();
      hemi.dispose();
      sky.dispose();
      scene.environment = null;
      envMaps.dispose();
    },
  };
}
