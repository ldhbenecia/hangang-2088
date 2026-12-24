import * as THREE from 'three';
import type { Ctx, Quality } from '../core/types';
import type { FacadeUniforms } from './facadeMaterial';

export const DETAIL_URL = 'assets/facade/facade-detail.webp'; // 문서 기준 상대 경로라 BASE_PATH 배포에서도 맞다. 1024 × 2048, 위아래가 두 레이어
const DETAIL_LAYERS = 2;
export const DETAIL_FADE_S = 1.5;
const DETAIL_START_FRAME = 3; // 첫 프레임을 그린 뒤에 받는다

export const detailWanted = (q: Quality): boolean => q === 'high' || q === 'medium';

export function easeDetail(mix: number, target: number, dt: number): number {
  const step = Math.max(dt, 0) / DETAIL_FADE_S;
  return target > mix ? Math.min(target, mix + step) : Math.max(target, mix - step);
}

export function neutralDetail(): THREE.DataArrayTexture {
  const tex = new THREE.DataArrayTexture(
    new Uint8Array(4 * DETAIL_LAYERS).fill(128),
    1,
    1,
    DETAIL_LAYERS,
  );
  tex.needsUpdate = true;
  return tex;
}

async function decodeLayers(url: string): Promise<THREE.DataArrayTexture> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  // 색 관리와 premultiply를 끄지 않으면 데이터 채널 값이 바뀐다
  const bmp = await createImageBitmap(await res.blob(), {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  const w = bmp.width;
  const h = bmp.height;
  const canvas = new OffscreenCanvas(w, h);
  const g = canvas.getContext('2d', { willReadFrequently: true });
  if (!g) throw new Error('2d canvas unavailable');
  g.drawImage(bmp, 0, 0);
  bmp.close();
  const data = new Uint8Array(g.getImageData(0, 0, w, h).data.buffer);
  const tex = new THREE.DataArrayTexture(data, w, h / DETAIL_LAYERS, DETAIL_LAYERS);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

export function createFacadeDetail(ctx: Ctx, uniforms: FacadeUniforms) {
  const placeholder = uniforms.uDetail.value;
  let loaded: THREE.DataArrayTexture | null = null;
  let state: 'idle' | 'loading' | 'done' | 'failed' = 'idle';
  let target = detailWanted(ctx.env.quality) ? 1 : 0;
  let frames = 0;
  let disposed = false;
  const unsubscribe = ctx.onQuality((q) => {
    target = detailWanted(q) ? 1 : 0;
  });

  function load(): void {
    state = 'loading';
    decodeLayers(DETAIL_URL)
      .then((tex) => {
        if (disposed) return tex.dispose();
        loaded = tex;
        uniforms.uDetail.value = tex;
        placeholder.dispose();
        state = 'done';
      })
      .catch(() => {
        state = 'failed'; // 에셋 없이도 지금 외벽 그대로
      });
  }

  return {
    update(dt: number): void {
      frames++;
      if (state === 'idle' && target > 0 && frames >= DETAIL_START_FRAME) load();
      uniforms.uDetailMix.value = easeDetail(
        uniforms.uDetailMix.value,
        state === 'done' ? target : 0,
        dt,
      );
    },
    dispose(): void {
      disposed = true;
      unsubscribe();
      if (loaded) loaded.dispose();
      else placeholder.dispose();
    },
  };
}
