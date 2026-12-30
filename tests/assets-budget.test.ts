import { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ASSET_FILE_TARGET_MB,
  ASSET_LIMIT_MB,
  ASSET_TARGET_MB,
  checkAssets,
  firstLoadText,
} from '../scripts/assets';

const MB = 1024 * 1024;
let dir = '';

function assetsDir(files: Record<string, number>, licenses?: string): string {
  dir = mkdtempSync(join(tmpdir(), 'hangang-assets-'));
  for (const [file, bytes] of Object.entries(files)) {
    const path = join(dir, file);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, '');
    truncateSync(path, bytes);
  }
  if (licenses !== undefined) writeFileSync(join(dir, 'LICENSES.md'), licenses);
  return dir;
}

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = '';
});

describe('checkAssets', () => {
  it('no public/assets: nothing to check', () => {
    expect(checkAssets(join(tmpdir(), 'hangang-no-such-dir'), '')).toEqual({
      files: [],
      totalBytes: 0,
      errors: [],
      warnings: [],
    });
  });

  it('passes listed, compressed files loaded after the first frame', () => {
    const r = checkAssets(
      assetsDir(
        { 'models/tower.glb': 1000, 'fonts/sign.woff2': 500 },
        'models/tower.glb CC0\nfonts/sign.woff2 OFL',
      ),
      '<script src="./assets/main-abc.js"></script>',
    );
    expect(r.totalBytes).toBe(1500);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it('matches LICENSES.md entries whole, not as part of a longer name', () => {
    const r = checkAssets(assetsDir({ 'tree.glb': 10 }, '| palmtree.glb | CC0 |'), '');
    expect(r.errors).toEqual(['tree.glb: not listed in public/assets/LICENSES.md']);
    rmSync(dir, { recursive: true, force: true });
    expect(checkAssets(assetsDir({ 'tree.glb': 10 }, '| `tree.glb` | CC0 |'), '').errors).toEqual(
      [],
    );
  });

  it('reads stylesheets linked under a base path', () => {
    const d = mkdtempSync(join(tmpdir(), 'hangang-dist-'));
    mkdirSync(join(d, 'assets'));
    writeFileSync(
      join(d, 'index.html'),
      '<link rel="stylesheet" href="/hangang-2088/assets/i.css">',
    );
    writeFileSync(join(d, 'assets', 'i.css'), '@font-face{src:url(./sign.woff2)}');
    expect(firstLoadText(d)).toContain('sign.woff2');
    rmSync(d, { recursive: true, force: true });
  });

  it('fails on a file missing from LICENSES.md or referenced before the first frame', () => {
    const r = checkAssets(
      assetsDir({ 'a.glb': 10, 'b.ktx2': 10 }, 'a.glb CC0'),
      '<link rel="preload" href="./assets/a.glb">',
    );
    expect(r.errors).toEqual([
      'a.glb: referenced by index.html or its CSS (loaded before the first frame)',
      'b.ktx2: not listed in public/assets/LICENSES.md',
    ]);
  });

  it('warns on other formats, large files and the total target; fails over the ceiling', () => {
    const warn = checkAssets(
      assetsDir(
        { 'big.png': (ASSET_FILE_TARGET_MB + 0.5) * MB, 'c.glb': (ASSET_TARGET_MB - 1) * MB },
        'big.png c.glb',
      ),
      '',
    );
    expect(warn.errors).toEqual([]);
    expect(warn.warnings).toEqual([
      'big.png: .png is not an accepted format (.glb, .ktx2, .webp, .avif, .woff2, .hdr, .bin)',
      `big.png: ${(ASSET_FILE_TARGET_MB + 0.5).toFixed(2)} MB, over ${ASSET_FILE_TARGET_MB} MB for one file`,
      `c.glb: ${(ASSET_TARGET_MB - 1).toFixed(2)} MB, over ${ASSET_FILE_TARGET_MB} MB for one file`,
      `assets ${(ASSET_TARGET_MB + ASSET_FILE_TARGET_MB - 0.5).toFixed(2)} MB, over the ${ASSET_TARGET_MB} MB target`,
    ]);
    rmSync(dir, { recursive: true, force: true });
    const fail = checkAssets(assetsDir({ 'd.glb': (ASSET_LIMIT_MB + 0.5) * MB }, 'd.glb'), '');
    expect(fail.errors).toEqual([
      `assets ${(ASSET_LIMIT_MB + 0.5).toFixed(2)} MB, over the ${ASSET_LIMIT_MB} MB ceiling`,
    ]);
  });
});
