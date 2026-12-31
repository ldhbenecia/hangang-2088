import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { glslMinify } from './scripts/glsl-minify';
import { seoHead } from './scripts/seo-head';
import { threeMethods } from './scripts/three-methods';
import { threeTrim } from './scripts/three-trim';

/**
 * src/boot.ts imports the app (src/main.ts) only after the city worker returned the layout. These
 * modulepreload links let the browser download the app chunks in parallel with that work.
 */
function preloadApp(): Plugin {
  let base = './';
  return {
    name: 'hangang-preload-app',
    apply: 'build',
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const bundle = ctx.bundle;
        if (!bundle) return [];
        const chunks = Object.values(bundle).filter((c) => c.type === 'chunk');
        const app = chunks.find((c) => c.facadeModuleId?.endsWith('/src/main.ts'));
        if (!app) throw new Error('hangang-preload-app: no chunk for src/main.ts');
        const files = new Set<string>();
        const visit = (file: string): void => {
          if (files.has(file)) return;
          files.add(file);
          const chunk = chunks.find((c) => c.fileName === file);
          for (const dep of chunk?.imports ?? []) visit(dep);
        };
        visit(app.fileName);
        return [...files].map((file) => ({
          tag: 'link',
          attrs: { rel: 'modulepreload', crossorigin: true, href: base + file },
          injectTo: 'head' as const,
        }));
      },
    },
  };
}

/**
 * Worker bundles only (build; dev serves workers with the full three): 'three' imported from
 * src/city, src/terrain, src/buildings and src/core resolves to src/city/three-lite.ts (a few classes, not
 * three.core).
 */
function threeLite(): Plugin {
  const lite = fileURLToPath(new URL('./src/city/three-lite.ts', import.meta.url));
  const noObject3D = fileURLToPath(new URL('./src/city/noObject3D.ts', import.meta.url));
  return {
    name: 'hangang-worker-three-lite',
    enforce: 'pre',
    resolveId(id, importer) {
      if (id === './Object3D.js' && importer?.endsWith('/three/src/core/BufferGeometry.js')) {
        return noObject3D;
      }
      return id === 'three' && importer && /\/src\/(city|terrain|buildings|core)\//.test(importer)
        ? lite
        : null;
    },
  };
}

export default defineConfig({
  // Relative by default so dev, preview and e2e work from any path.
  // The Pages workflow sets BASE_PATH=/<repository name>/ for the project site.
  base: process.env.BASE_PATH ?? './',
  plugins: [preloadApp(), seoHead(), threeTrim(), threeMethods('page'), glslMinify()],
  build: {
    target: 'es2022',
    modulePreload: { polyfill: false }, // es2022 브라우저는 modulepreload를 지원하고, 없는 브라우저도 링크만 무시한다
    chunkSizeWarningLimit: 1500,
    rolldownOptions: {
      output: {
        // 기능 폴더의 index.ts 청크(부팅 병렬 infra)는 폴더 이름을 단다: scripts/bundle-size.ts가 이름으로 찾는다
        chunkFileNames: (c) => {
          const dir = /\/src\/(\w+)\/index\.ts$/.exec(c.facadeModuleId ?? '')?.[1];
          const three = c.moduleIds.some((id) => id.endsWith('/three/build/three.core.js')); // 공유 청크는 안에 든 아무 모듈 이름을 받는다
          return `assets/${dir ?? (three ? 'three' : '[name]')}-[hash].js`;
        },
      },
    },
  },
  // The city worker is an ES module worker, bundled on its own (it carries its own generator copy).
  worker: {
    format: 'es',
    plugins: () => [threeLite(), threeMethods('worker')],
  },
});
