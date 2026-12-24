// env.rainTarget은 ux 소유. main이 ?rain으로 둘 다 채워서 사용자가 바꿀 때까지 그 값을 유지한다
import { Color, type Object3D } from 'three';
import { NIGHT, paletteAt, type PaletteSample } from '../core/palette';
import type { CityModuleInstance, CompileHook, Ctx } from '../core/types';
import { compileShown, createClouds, idleSpots } from './clouds';
import { mapFogScale } from './fog';
import { createFogDriver, setSrgb } from './fogDriver';
import { rainAltitudeFade, lensDropsFor, stepRain, stepWetness, wetnessTarget } from './weather';
import { SEARCHLIGHT_BEAMS, searchlightLevelAt } from './searchlightLevel';
import { rainPoolFor, skyExtrasFor, userTier } from './tiers';
import { createPost } from './post';
import { createRain } from './rain';
import type { Searchlights } from './searchlights';
import type { Stars } from './stars';

const PALETTE_EPSILON = 1e-4;

export function init(ctx: Ctx): CityModuleInstance {
  const { scene, camera, gui, env } = ctx;
  const mapFog = mapFogScale(Math.max(ctx.LAYOUT.extentX, ctx.LAYOUT.extentZ));
  const low = env.quality === 'ci'; // post, 비, 구름, 서치라이트 없음

  const settings = {
    fogScale: 1,
    heightFog: true,
    bloomScale: 1,
    lens: true,
    lensDrops: true,
    clouds: !low,
    searchlights: !low,
    stars: true,
  };

  const fog = createFogDriver(scene, env, mapFog);

  env.wetness = Math.max(env.wetness, wetnessTarget(env.rain));

  // 별과 서치라이트는 첫 프레임에 없어도 되어 lazy 청크로 받는다
  let disposed = false;
  const spots = idleSpots(SEARCHLIGHT_BEAMS);
  const spotColors = Array.from({ length: SEARCHLIGHT_BEAMS }, () => new Color());
  let searchlights: Searchlights | null = null;
  let stars: Stars | null = null;
  // 부팅 중에 도착한다. 워밍업이 기다려 프로그램이 첫 프레임 전에 만들어진다
  const extras = Promise.all([
    import('./searchlights')
      .then((m) => {
        if (!disposed) searchlights = m.createSearchlights(ctx, spots, spotColors);
      })
      .catch(() => undefined),
    import('./stars')
      .then((m) => {
        if (!disposed) stars = m.createStars(ctx);
      })
      .catch(() => undefined),
  ]);
  const clouds = createClouds(ctx, spots, spotColors);
  const rain = low ? null : createRain(ctx);
  const post = createPost(ctx);
  let tier = low ? 0 : userTier(env.quality);
  const applyClouds = (): void => clouds.setVisible(settings.clouds && skyExtrasFor(tier));
  const applyTier = (): void => {
    applyClouds();
    post?.setTier(tier);
    rain?.setTier(tier);
  };
  const offQuality = ctx.onQuality((q) => {
    if (low) return;
    tier = userTier(q);
    applyTier();
  });
  const previousRender = ctx.render;
  if (post) ctx.render = () => post.render();
  // main이 renderer.compile 대신 부르고 Promise를 기다린다: HDR 타깃은 캔버스와 프로그램 변형이 다르다
  const userData = scene.userData as { compile?: CompileHook };
  const warmup = async (late?: Object3D): Promise<void> => {
    if (late) {
      await (post ? post.warmupLate(late) : ctx.renderer.compileAsync(late, camera, scene));
      return;
    }
    await extras;
    // 프로그램은 호출 안에서 동기로 만들어지고 링크만 기다린다
    await compileShown(
      clouds,
      () => (post ? post.warmup() : ctx.renderer.compileAsync(scene, camera)),
      applyClouds,
    );
  };
  userData.compile = warmup;

  applyTier();

  const folder = gui.addFolder('Atmosphere');
  folder.add(env, 'rain', 0, 1, 0.01).name('Rain').listen().disable();
  folder.add(settings, 'fogScale', 0, 3, 0.01).name('Fog density ×');
  folder.add(settings, 'heightFog').name('Height fog');
  folder.add(settings, 'bloomScale', 0, 3, 0.01).name('Bloom ×');
  folder.add(settings, 'lens').name('Lens FX');
  folder.add(settings, 'lensDrops').name('Lens drops');
  folder.add(settings, 'clouds').name('Clouds').onChange(applyClouds);
  folder.add(settings, 'searchlights').name('Searchlights');
  folder.add(settings, 'stars').name('Stars');
  folder.close();

  let palette: PaletteSample = paletteAt(env.timeOfDay, env.clear);
  let paletteTime = env.timeOfDay;
  let paletteClear = env.clear;
  const dayLow = new Color();
  const dayHigh = new Color();
  const tmp = new Color();
  const sunColor = new Color();
  const postSettings = { strength: 0, radius: 0, threshold: 0, lens: true, drops: 0 };
  const applyPalette = (): void => {
    setSrgb(dayLow, palette.hemiSky).lerp(setSrgb(tmp, palette.horizonColor), 0.5);
    setSrgb(dayHigh, palette.horizonColor, 1.08);
    setSrgb(sunColor, palette.fogSunColor);
  };
  applyPalette();
  const cloudInputs = {
    rain: 0,
    clear: 0,
    night: 1,
    horizon: env.horizonColor,
    sunDir: fog.sunDir,
    sunColor,
    sunset: 0,
    dayLow,
    dayHigh,
    fogK: 0,
  };

  return {
    update(dt, elapsed) {
      if (
        Math.abs(env.timeOfDay - paletteTime) > PALETTE_EPSILON ||
        Math.abs(env.clear - paletteClear) > PALETTE_EPSILON
      ) {
        palette = paletteAt(env.timeOfDay, env.clear);
        paletteTime = env.timeOfDay;
        paletteClear = env.clear;
        applyPalette();
      }
      env.rain = stepRain(env.rain, env.rainTarget, dt);
      const r = env.rain;

      const f = fog.update(palette, r, settings.fogScale * mapFog, settings.heightFog);

      env.wetness = stepWetness(env.wetness, r, dt);

      const below = rainAltitudeFade(camera.position.y);
      rain?.update(elapsed, r, env.fogColor, below);

      const starVis = palette.stars * (1 - 0.6 * Math.min(1, r)) * (1 + 0.8 * env.clear); // 맑은 밤은 별이 또렷하다
      stars?.update(elapsed, settings.stars ? starVis : 0);

      // 맵 배율을 곱한 밤 안개 기준이라 맵이 넓어도 빔 헤일로가 같다
      const fogK = Math.min(2, Math.max(0.5, f.density / (NIGHT.fogDensity * mapFog)));
      searchlights?.update(
        elapsed,
        settings.searchlights && skyExtrasFor(tier) ? searchlightLevelAt(env.timeOfDay) : 0,
        fogK,
      );

      cloudInputs.rain = r;
      cloudInputs.clear = env.clear;
      cloudInputs.night = env.nightFactor;
      cloudInputs.sunset = fog.scatter * 0.8;
      cloudInputs.fogK = f.density * 0.35;
      clouds.update(elapsed, cloudInputs);

      postSettings.strength = palette.bloomStrength * settings.bloomScale;
      postSettings.radius = palette.bloomRadius;
      postSettings.threshold = palette.bloomThreshold;
      postSettings.lens = settings.lens;
      postSettings.drops =
        settings.lensDrops && rainPoolFor(tier) > 0 ? lensDropsFor(r) * below : 0;
      post?.update(elapsed, postSettings);
    },
    dispose() {
      offQuality();
      if (userData.compile === warmup) delete userData.compile;
      ctx.render = previousRender;
      post?.dispose();
      rain?.dispose();
      disposed = true;
      clouds.dispose();
      stars?.dispose();
      searchlights?.dispose();
      fog.dispose();
      folder.destroy();
    },
  };
}
