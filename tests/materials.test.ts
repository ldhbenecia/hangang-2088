import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FLOOR_BAKED } from '../src/materials/bakedFloor';
import { WALL_BAKED } from '../src/materials/bakedWall';
import { mergeQuadrants } from '../src/materials/decode';
import { materialGlsl } from '../src/materials/glsl';
import {
  FLOOR,
  LAYERS,
  MACRO_PERIOD,
  WALL,
  detailUrl,
  hueUrl,
  type MaterialSet,
} from '../src/materials/layers';
import { materialTier } from '../src/materials/library';

const BAKED = { floor: FLOOR_BAKED, wall: WALL_BAKED };
const SETS: MaterialSet[] = ['floor', 'wall'];

describe('materials', () => {
  it('층 번호가 목록 순서와 맞는다', () => {
    expect(Object.values(FLOOR)).toEqual(LAYERS.floor.map((_, i) => i));
    expect(Object.values(WALL)).toEqual(LAYERS.wall.map((_, i) => i));
  });

  it('반복 주기는 512 m 타일을 나누는 2의 거듭제곱이다', () => {
    for (const p of [...SETS.flatMap((s) => LAYERS[s].map((l) => l.period)), MACRO_PERIOD]) {
      expect(Number.isInteger(Math.log2(p))).toBe(true);
      expect(512 % p).toBe(0);
    }
  });

  it('층마다 구운 파일과 평균값이 있다', () => {
    for (const set of SETS) {
      expect(BAKED[set]).toHaveLength(LAYERS[set].length);
      expect(existsSync(join('public', hueUrl(set)))).toBe(true);
      for (const l of LAYERS[set])
        for (const tier of ['high', 'medium'] as const)
          expect(existsSync(join('public', detailUrl(set, tier, l)))).toBe(true);
    }
  });

  it('low와 ci는 질감을 받지 않는다', () => {
    expect(materialTier('low')).toBeNull();
    expect(materialTier('ci')).toBeNull();
    expect(materialTier('medium')).toBe('medium');
  });

  it('네 칸을 채널로 합친다', () => {
    const px = [1, 2, 3, 4].flatMap((v) => [v, v, v, 255]);
    expect([...mergeQuadrants(new Uint8Array(px), 2)]).toEqual([1, 2, 3, 4]);
  });

  it('두 묶음의 셰이더 이름이 겹치지 않는다', () => {
    const names = (s: MaterialSet): string[] =>
      [...materialGlsl(s).matchAll(/(?:uniform [\w ]+ |const \w+ |struct )(\w+)/g)].map(
        (m) => m[1] ?? '',
      );
    const floor = names('floor');
    expect(floor.length).toBeGreaterThan(5);
    expect(floor.filter((n) => names('wall').includes(n))).toEqual([]);
  });
});
