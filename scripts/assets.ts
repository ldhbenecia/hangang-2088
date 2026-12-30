// 외부 에셋 예산(docs/PERF.md). public/assets/ 아래만 센다: dist/assets/에서는 해시 청크와 섞인다.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { walk } from './cli';
import { extname, join, relative } from 'node:path';

export const ASSET_TARGET_MB = 48; // 경고
export const ASSET_LIMIT_MB = 64; // 실패
export const ASSET_FILE_TARGET_MB = 4; // 넘으면 LOD나 구역으로 나눌 만하다
const ASSET_FORMATS = ['.glb', '.ktx2', '.webp', '.avif', '.woff2', '.hdr', '.bin'];
const LICENSES_FILE = 'LICENSES.md';

interface AssetReport {
  files: { file: string; bytes: number }[];
  totalBytes: number;
  errors: string[]; // 빌드 실패
  warnings: string[]; // CI 경고
}

const MB = 1024 * 1024;

// firstLoad(index.html과 그 CSS)는 어떤 에셋도 참조하면 안 된다: 기본 화면은 첫 프레임 전에 아무것도 받지 않는다.
export function checkAssets(assetsDir: string, firstLoad: string): AssetReport {
  const report: AssetReport = { files: [], totalBytes: 0, errors: [], warnings: [] };
  if (!existsSync(assetsDir)) return report;
  const licensesPath = join(assetsDir, LICENSES_FILE);
  // 토큰 단위로 비교: "tree.glb"가 "palmtree.glb"에 걸리면 안 된다.
  const licenses = new Set(
    (existsSync(licensesPath) ? readFileSync(licensesPath, 'utf8') : '').split(/[\s|`()[\],]+/),
  );
  for (const path of walk(assetsDir)) {
    const file = relative(assetsDir, path).split('\\').join('/');
    if (file === LICENSES_FILE || file.split('/').some((p) => p.startsWith('.'))) continue;
    const bytes = statSync(path).size;
    report.files.push({ file, bytes });
    report.totalBytes += bytes;
    if (!licenses.has(file)) {
      report.errors.push(`${file}: not listed in public/assets/${LICENSES_FILE}`);
    }
    if (firstLoad.includes(`assets/${file}`)) {
      report.errors.push(
        `${file}: referenced by index.html or its CSS (loaded before the first frame)`,
      );
    }
    const ext = extname(file).toLowerCase() || '(no extension)';
    if (!ASSET_FORMATS.includes(ext)) {
      report.warnings.push(
        `${file}: ${ext} is not an accepted format (${ASSET_FORMATS.join(', ')})`,
      );
    }
    if (bytes > ASSET_FILE_TARGET_MB * MB) {
      report.warnings.push(
        `${file}: ${(bytes / MB).toFixed(2)} MB, over ${ASSET_FILE_TARGET_MB} MB for one file`,
      );
    }
  }
  const total = report.totalBytes / MB;
  if (total > ASSET_LIMIT_MB) {
    report.errors.push(`assets ${total.toFixed(2)} MB, over the ${ASSET_LIMIT_MB} MB ceiling`);
  } else if (total > ASSET_TARGET_MB) {
    report.warnings.push(`assets ${total.toFixed(2)} MB, over the ${ASSET_TARGET_MB} MB target`);
  }
  return report;
}

export function firstLoadText(distDir = 'dist'): string {
  const html = readFileSync(join(distDir, 'index.html'), 'utf8');
  // base 경로(BASE_PATH)는 버린다: CSS는 dist/assets/에 있다.
  const css = [...html.matchAll(/href="[^"]*?(assets\/[^"]+\.css)"/g)]
    .map((m) => join(distDir, m[1] ?? ''))
    .filter((p) => existsSync(p))
    .map((p) => readFileSync(p, 'utf8'));
  return [html, ...css].join('\n');
}
