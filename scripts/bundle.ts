import { existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { walk } from './cli';
import { gzipSync } from 'node:zlib';

interface BundleFile {
  file: string;
  raw: number;
  gzip: number;
  initial: boolean; // index.html이 script 또는 modulepreload로 참조
}

export function bundleGzip(): BundleFile[] {
  const dist = resolve('dist');
  const indexHtml = join(dist, 'index.html');
  if (!existsSync(indexHtml)) throw new Error(`${indexHtml} missing: run npm run build first`);
  const html = readFileSync(indexHtml, 'utf8');
  const referenced = new Set(
    [...html.matchAll(/(?:src|href)="[^"]*?(assets\/[^"]+\.m?js)"/g)].map((m) => m[1] ?? ''),
  );
  return walk(dist)
    .filter((f) => /\.m?js$/.test(f))
    .map((f) => {
      const buf = readFileSync(f);
      const file = relative(dist, f);
      return {
        file,
        raw: buf.length,
        gzip: gzipSync(buf, { level: 9 }).length,
        initial: referenced.has(file),
      };
    });
}
