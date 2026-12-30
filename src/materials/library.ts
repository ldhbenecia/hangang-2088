import * as THREE from 'three';
import type { Quality } from '../core/types';
import { decodeDetail, decodeHue } from './decode';
import {
  DETAIL_SIZE,
  HUE_SIZE,
  LAYERS,
  detailUrl,
  hueUrl,
  type MaterialSet,
  type MaterialTier,
} from './layers';

const FADE_S = 1.5;
const START_FRAME = 3; // 첫 프레임을 그린 뒤에 받는다
const RETRY_FRAMES = 600;
const MAX_TRIES = 3;

export const materialTier = (q: Quality): MaterialTier | null =>
  q === 'high' || q === 'medium' ? q : null;

interface Job {
  url: string;
  hue: boolean;
}
type Bytes = Uint8Array<ArrayBuffer>;
type Decode = (job: Job) => Promise<Bytes>;

export interface MaterialLibrary {
  uniforms: Record<string, { value: unknown }>; // onBeforeCompile에서 shader.uniforms에 Object.assign
  progress(): { loaded: number; total: number }; // 받을 것이 없으면 total 0
  update(dt: number): void;
  dispose(): void;
}

interface Options {
  renderer: THREE.WebGLRenderer;
  set: MaterialSet;
  quality: Quality;
  onQuality: (fn: (q: Quality) => void) => () => void;
  wanted?: () => boolean; // 거짓인 동안은 받기를 미룬다
}

const resolve = (url: string): string => new URL(url, document.baseURI).href; // 워커 안에서는 상대 경로의 기준이 다르다

function createDecoder(): { decode: Decode; dispose(): void } {
  const waiting = new Map<number, { job: Job; ok: (d: Bytes) => void; no: (e: Error) => void }>();
  let next = 0;
  let worker: Worker | null = null;
  const direct: Decode = (job) => (job.hue ? decodeHue : decodeDetail)(job.url);
  const fallback = (): void => {
    worker?.terminate();
    worker = null;
    for (const w of waiting.values()) direct(w.job).then(w.ok, w.no);
    waiting.clear();
  };
  try {
    worker = new Worker(new URL('./decode.worker.ts', import.meta.url), { type: 'module' });
    worker.onerror = fallback;
    worker.onmessage = (e: MessageEvent<{ id: number; data?: Bytes; error?: string }>) => {
      const w = waiting.get(e.data.id);
      waiting.delete(e.data.id);
      if (e.data.data) w?.ok(e.data.data);
      else w?.no(new Error(e.data.error));
    };
  } catch {
    worker = null;
  }
  return {
    decode: (job) =>
      worker
        ? new Promise((ok, no) => {
            const id = next++;
            waiting.set(id, { job, ok, no });
            worker?.postMessage({ id, ...job });
          })
        : direct(job),
    dispose() {
      worker?.terminate();
      worker = null;
      waiting.clear();
    },
  };
}

function arrayTexture(
  data: Bytes | null,
  size: number,
  h: number,
  depth: number,
): THREE.DataArrayTexture {
  const tex = new THREE.DataArrayTexture(data, size, h, depth);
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

const neutral = (): THREE.DataArrayTexture =>
  arrayTexture(new Uint8Array([85, 128, 128, 128]), 1, 1, 1);

export function createMaterialLibrary(opt: Options): MaterialLibrary {
  const { renderer, set } = opt;
  const layers = LAYERS[set];
  const U = set === 'floor' ? 'uFloor' : 'uWall';
  const placeholder = neutral();
  const uDetail = { value: placeholder };
  const uHue = { value: placeholder };
  const uMix = { value: 0 };
  const canvas = renderer.domElement;

  let want = materialTier(opt.quality);
  let shown: MaterialTier | null = null;
  let load: Load | null = null;
  let frames = 0;
  let retryAt = START_FRAME;
  let tries = 0;

  interface Load {
    tier: MaterialTier;
    detail: THREE.DataArrayTexture;
    hue: THREE.DataArrayTexture | null;
    ready: { data: Bytes; layer: number }[]; // 프레임마다 한 층씩 올린다
    uploaded: number;
    failed: boolean;
    stop(): void;
  }

  function start(tier: MaterialTier): Load {
    const size = DETAIL_SIZE[tier];
    const detail = arrayTexture(null, size, size, layers.length);
    detail.source.dataReady = false; // GPU 자리만 잡는다: 층마다 copyTextureToTexture로 채운다
    const decoder = createDecoder();
    const job: Load = {
      tier,
      detail,
      hue: null,
      ready: [],
      uploaded: 0,
      failed: false,
      stop() {
        decoder.dispose();
        detail.dispose();
        job.hue?.dispose();
      },
    };
    const fail = (): void => {
      job.failed = true;
    };
    layers.forEach((l, layer) => {
      decoder
        .decode({ url: resolve(detailUrl(set, tier, l)), hue: false })
        .then((data) => job.ready.push({ data, layer }), fail);
    });
    decoder.decode({ url: resolve(hueUrl(set)), hue: true }).then((data) => {
      job.hue = arrayTexture(data, HUE_SIZE, HUE_SIZE, layers.length);
    }, fail);
    return job;
  }

  function upload(job: Load): void {
    const next = job.ready.shift();
    if (!next) return;
    const size = DETAIL_SIZE[job.tier];
    const src = new THREE.DataTexture(next.data, size, size);
    job.uploaded++;
    job.detail.mipmapsAutoUpdate = job.uploaded === layers.length; // 밉맵은 마지막 층에서 한 번
    renderer.copyTextureToTexture(src, job.detail, null, new THREE.Vector3(0, 0, next.layer));
  }

  function release(): void {
    if (uDetail.value !== placeholder) uDetail.value.dispose();
    if (uHue.value !== placeholder) uHue.value.dispose();
    uDetail.value = placeholder;
    uHue.value = placeholder;
    shown = null;
  }

  const onRestored = (): void => {
    load?.stop();
    load = null;
    release(); // GPU에만 있던 층은 돌아오지 않는다. 브라우저 캐시에서 다시 받는다
    uMix.value = 0;
    tries = 0;
    retryAt = frames;
  };
  canvas.addEventListener('webglcontextrestored', onRestored);
  const unsubscribe = opt.onQuality((q) => {
    want = materialTier(q);
    tries = 0;
    retryAt = Math.max(START_FRAME, frames);
  });

  return {
    uniforms: { [`${U}Detail`]: uDetail, [`${U}Hue`]: uHue, [`${U}Mix`]: uMix },
    progress() {
      if (!want) return { loaded: 0, total: 0 };
      const total = layers.length;
      return { loaded: shown === want ? total : (load?.uploaded ?? 0), total };
    },
    update(dt) {
      frames++;
      if (load && (load.failed || load.tier !== want)) {
        if (load.failed) {
          tries++;
          retryAt = frames + RETRY_FRAMES;
        }
        load.stop();
        load = null;
      }
      if (!load && want && shown !== want && tries < MAX_TRIES && frames >= retryAt)
        if (opt.wanted?.() ?? true) load = start(want);
      if (load) {
        upload(load);
        const hue = load.hue;
        if (load.uploaded === layers.length && hue) {
          const done = load;
          load = null;
          release();
          uDetail.value = done.detail;
          uHue.value = hue;
          shown = done.tier;
          tries = 0;
        }
      }
      const target = shown && want ? 1 : 0;
      const step = Math.max(dt, 0) / FADE_S;
      uMix.value =
        target > uMix.value ? Math.min(1, uMix.value + step) : Math.max(target, uMix.value - step);
    },
    dispose() {
      canvas.removeEventListener('webglcontextrestored', onRestored);
      unsubscribe();
      load?.stop();
      load = null;
      release();
      placeholder.dispose();
    },
  };
}
