// 사용법: npm run build 뒤 npm run size. 초기 JS gzip 목표 350 KB(경고), 상한 400 KB(실패), 초기 + 부팅 병렬 목표 365 KB(경고).
// 지연 청크는 보고만 하고 세지 않는다. 외부 에셋 예산(scripts/assets.ts)도 검사한다.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ASSET_LIMIT_MB, ASSET_TARGET_MB, checkAssets, firstLoadText } from './assets';
import { bundleGzip } from './bundle';

const TARGET_KB = 350;
const LIMIT_KB = 400;
const FIRST_LOAD_TARGET_KB = 365; // 첫 화면 전에 받는 JS(초기 + 부팅 병렬). 넘으면 경고만
// 워커(약 54 KB)는 three-lite 별칭이 깨져도 약 8 KB만 커져 크기 상한으로는 못 가른다.
const WORKER_LIMIT_KB = 70; // 광화문광장 배치(#311)로 66에서 68로, 남서쪽 구역 성격(영등포·구로 drafter)으로 70으로 올림
// 정적 참조는 없지만 부팅 때 바로 받아 init 전에 기다리는 청크(src/core/prebuilt.ts provideBootChunk, main.ts의 infra)
const BOOT_CHUNKS = ['neonCore', 'infra'];
const THREE_CORE_MARKER = '__THREE__'; // three 진입 모듈(Three.Core.js)에만 있고 트리 셰이킹에도 남는 표식

let files;
try {
  files = bundleGzip();
} catch (err) {
  console.error(String(err));
  process.exit(1);
}
const kb = (b: number): string => (b / 1024).toFixed(1);
const boot = bootChunks(files);
const kind = (f: { file: string; initial: boolean }): string =>
  f.initial ? 'initial' : boot.has(f.file) ? 'boot   ' : 'lazy   ';
for (const f of files) console.log(`${kind(f)}  ${f.file}  ${kb(f.gzip)} KB gzip`);
const initial = files.filter((f) => f.initial).reduce((a, f) => a + f.gzip, 0) / 1024;
const bootKb = files.filter((f) => boot.has(f.file)).reduce((a, f) => a + f.gzip, 0) / 1024;
const all = files.reduce((a, f) => a + f.gzip, 0) / 1024;
console.log(
  `initial ${initial.toFixed(1)} KB gzip, all ${all.toFixed(1)} KB (target ${TARGET_KB}, ceiling ${LIMIT_KB})`,
);
console.log(
  `boot-parallel ${bootKb.toFixed(1)} KB gzip (fetched during boot, before power-on; initial + boot ${(initial + bootKb).toFixed(1)} KB)`,
);
console.log(
  `first load ${(initial + bootKb).toFixed(1)} KB gzip = initial ${initial.toFixed(1)} + boot ${bootKb.toFixed(1)} (target ${FIRST_LOAD_TARGET_KB})`,
);
if (BOOT_CHUNKS.some((name) => ![...boot].some((f) => f.includes(`/${name}-`)))) {
  console.error(`boot chunk missing: expected ${BOOT_CHUNKS.join(', ')} in dist/assets`);
  process.exit(1);
}
if (initial === 0) {
  console.error('no script referenced from dist/index.html');
  process.exit(1);
}
if (initial > LIMIT_KB) {
  console.error(`initial JS over the ${LIMIT_KB} KB gzip ceiling`);
  process.exit(1);
}
const worker = files.find((f) => f.file.includes('layout.worker'));
if (!worker) {
  console.error('no city worker chunk (layout.worker) in dist/assets');
  process.exit(1);
}
if (readFileSync(join('dist', worker.file), 'utf8').includes(THREE_CORE_MARKER)) {
  console.error(
    `city worker contains three's entry module (${THREE_CORE_MARKER}): the three-lite alias stopped working (vite.config.ts threeLite)`,
  );
  process.exit(1);
}
if (worker.gzip / 1024 > WORKER_LIMIT_KB) {
  console.error(`city worker ${kb(worker.gzip)} KB gzip is over ${WORKER_LIMIT_KB} KB`);
  process.exit(1);
}
if (initial + bootKb > FIRST_LOAD_TARGET_KB) {
  console.warn(
    `::warning::first-load JS ${(initial + bootKb).toFixed(1)} KB gzip is over the ${FIRST_LOAD_TARGET_KB} KB target`,
  );
}
if (initial > TARGET_KB) {
  console.warn(
    `::warning::initial JS ${initial.toFixed(1)} KB gzip is over the ${TARGET_KB} KB target`,
  );
}

const assets = checkAssets('public/assets', firstLoadText());
for (const a of assets.files) console.log(`asset    assets/${a.file}  ${kb(a.bytes)} KB`);
console.log(
  `assets ${(assets.totalBytes / 1024 / 1024).toFixed(2)} MB in ${assets.files.length} files, none before the first frame (target ${ASSET_TARGET_MB} MB, ceiling ${ASSET_LIMIT_MB} MB)`,
);
for (const w of assets.warnings) console.warn(`::warning::${w}`);
if (assets.errors.length) {
  for (const e of assets.errors) console.error(e);
  process.exit(1);
}

// BOOT_CHUNKS와 그 청크가 정적으로 가져오는, 초기에 없는 청크
function bootChunks(list: readonly { file: string; initial: boolean }[]): Set<string> {
  const byFile = new Map(list.map((f) => [f.file, f]));
  const out = new Set<string>();
  const queue = list
    .filter((f) => !f.initial && BOOT_CHUNKS.some((n) => f.file.includes(`/${n}-`)))
    .map((f) => f.file);
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (out.has(file)) continue;
    out.add(file);
    const code = readFileSync(join('dist', file), 'utf8');
    for (const m of code.matchAll(/(?:from|import)\s*["']\.\/([^"']+\.js)["']/g)) {
      const dep = `assets/${m[1] ?? ''}`;
      if (byFile.get(dep)?.initial === false) queue.push(dep);
    }
  }
  return out;
}
