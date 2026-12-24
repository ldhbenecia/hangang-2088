// bloom 자체 가산 블렌드는 일부러 건너뛴다: 최종 패스가 tBloom을 더한다
// renderer.info를 리셋하지 말 것: ux가 autoReset = false로 집계한다
import {
  ColorManagement,
  Group,
  HalfFloatType,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  RawShaderMaterial,
  SRGBTransfer,
  Vector2,
  WebGLRenderTarget,
  type Object3D,
  type ToneMapping,
} from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { Ctx } from '../core/types';
import { postEnabled } from '../core/gl';
import { LENS, bloomMipsFor, bloomScaleFor, msaaSamplesFor } from './tiers';
import { TIME_WRAP, wrapTime } from './time';
import { createBloom } from './bloom';
import { FINAL_FRAGMENT, FINAL_VERTEX, toneMappingDefine } from './finalPass';

interface PostSettings {
  strength: number;
  radius: number;
  threshold: number;
  lens: boolean;
  drops: number;
}

interface Post {
  render(): void;
  warmup(): Promise<void>;
  warmupLate(late: Object3D): Promise<void>;
  update(elapsed: number, s: PostSettings): void;
  setTier(tier: number): void;
  dispose(): void;
}

export function createPost(ctx: Ctx): Post | null {
  if (!postEnabled(ctx.env.quality, ctx.renderer)) return null;
  const { renderer, scene, camera } = ctx;
  const cssSize = renderer.getSize(new Vector2());
  let pixelRatio = renderer.getPixelRatio();
  let tier = 0;
  let bloomOn = true;

  const sceneTarget = new WebGLRenderTarget(1, 1, {
    type: HalfFloatType,
    samples: msaaSamplesFor(pixelRatio, window.devicePixelRatio),
  });
  sceneTarget.texture.name = 'atmosphere.sceneHDR';

  const bloom = createBloom();

  const finalUniforms = {
    tScene: { value: sceneTarget.texture },
    tBloom: { value: bloom.texture },
    uBloomOn: { value: 1 },
    toneMappingExposure: { value: 1 },
    uTime: { value: 0 },
    uAberration: { value: LENS.aberration as number },
    uVignette: { value: LENS.vignette as number },
    uGrain: { value: LENS.grain as number },
    uAspect: { value: 1 },
    uDrops: { value: 0 },
    uNanView: { value: ctx.debug?.nan ? 1 : 0 }, // ?debug&nan: 장면 NaN 마젠타, bloom만 시안
  };
  const finalMaterial = new RawShaderMaterial({
    name: 'atmosphere.final',
    uniforms: finalUniforms,
    vertexShader: FINAL_VERTEX,
    fragmentShader: FINAL_FRAGMENT,
    depthTest: false,
    depthWrite: false,
  });
  const finalQuad = new FullScreenQuad(finalMaterial);
  const warmCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  let outColorSpace: string | null = null;
  let outToneMapping: ToneMapping | null = null;

  function resize(): void {
    const w = cssSize.x;
    const h = cssSize.y;
    sceneTarget.setSize(
      Math.max(1, Math.round(w * pixelRatio)),
      Math.max(1, Math.round(h * pixelRatio)),
    );
    const s = bloomScaleFor(pixelRatio, tier);
    bloom.setSize(Math.max(2, Math.round(w * s)), Math.max(2, Math.round(h * s)));
    finalUniforms.uAspect.value = w / Math.max(1, h);
  }

  function syncPixelRatio(): void {
    const pr = renderer.getPixelRatio();
    if (pr === pixelRatio) return;
    pixelRatio = pr;
    const samples = msaaSamplesFor(pr, window.devicePixelRatio);
    if (samples !== sceneTarget.samples) {
      sceneTarget.samples = samples;
      sceneTarget.dispose(); // three는 dispose() 뒤에야 새 샘플 수를 적용한다
    }
    resize();
  }

  resize();
  // ctx.onResize는 구독 해제가 없다
  let disposed = false;
  ctx.onResize((w, h) => {
    if (disposed) return;
    cssSize.set(w, h);
    pixelRatio = -1;
    syncPixelRatio();
  });

  function syncOutputDefines(): void {
    if (outColorSpace === renderer.outputColorSpace && outToneMapping === renderer.toneMapping)
      return;
    outColorSpace = renderer.outputColorSpace;
    outToneMapping = renderer.toneMapping;
    const defines: Record<string, string> = {};
    if (ColorManagement.getTransfer(outColorSpace) === SRGBTransfer) defines.SRGB_TRANSFER = '';
    const tm = toneMappingDefine(outToneMapping);
    if (tm) defines[tm] = '';
    finalMaterial.defines = defines;
    finalMaterial.needsUpdate = true;
  }

  return {
    // compileAsync는 바인딩된 타깃 기준으로 프로그램을 바로 만들고 링크만 비동기로 기다린다
    async warmup() {
      syncOutputDefines();
      renderer.setRenderTarget(sceneTarget);
      const sceneReady = renderer.compileAsync(scene, camera);
      const quadGeo = new PlaneGeometry(2, 2);
      const holder = new Group();
      for (const m of bloom.materials) holder.add(new Mesh(quadGeo, m));
      renderer.setRenderTarget(bloom.warmTarget);
      const bloomReady = renderer.compileAsync(holder, warmCamera);
      const finalHolder = new Group();
      finalHolder.add(new Mesh(quadGeo, finalMaterial));
      renderer.setRenderTarget(null);
      const finalReady = renderer.compileAsync(finalHolder, warmCamera);
      // 프로그램은 이미 만들어졌다: 대기 중 dispose()가 임시 쿼드를 만나지 않게 바로 정리
      holder.clear();
      finalHolder.clear();
      quadGeo.dispose();
      await Promise.all([sceneReady, bloomReady, finalReady]);
    },
    async warmupLate(late) {
      const bound = renderer.getRenderTarget();
      renderer.setRenderTarget(sceneTarget);
      const ready = renderer.compileAsync(late, camera, scene);
      renderer.setRenderTarget(bound);
      await ready;
    },
    render() {
      syncPixelRatio();
      syncOutputDefines();
      renderer.setRenderTarget(sceneTarget);
      renderer.render(scene, camera);
      if (bloomOn) bloom.render(renderer, sceneTarget.texture);
      finalUniforms.toneMappingExposure.value = renderer.toneMappingExposure;
      renderer.setRenderTarget(null);
      finalQuad.render(renderer);
    },
    update(elapsed, s) {
      bloom.pass.strength = s.strength;
      bloom.pass.radius = s.radius;
      bloom.pass.threshold = s.threshold;
      bloomOn = s.strength > 0.005;
      const u = finalUniforms;
      u.uBloomOn.value = bloomOn ? 1 : 0;
      u.uTime.value = wrapTime(elapsed, TIME_WRAP.lens);
      u.uAberration.value = s.lens ? LENS.aberration : 0;
      u.uVignette.value = s.lens ? LENS.vignette : 0;
      u.uGrain.value = s.lens ? LENS.grain : 0;
      u.uDrops.value = s.drops;
    },
    setTier(t) {
      if (t === tier) return;
      tier = t;
      bloom.setMips(bloomMipsFor(tier));
      resize();
    },
    dispose() {
      disposed = true;
      sceneTarget.dispose();
      bloom.dispose();
      finalMaterial.dispose();
      finalQuad.dispose();
    },
  };
}
