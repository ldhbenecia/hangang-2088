import { readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { FONT_FILES, FONT_ROLES, cellFonts, shopFont } from '../src/neon/fonts';
import { fontText, layoutText } from '../scripts/fontText';
import { woff2Chars, woff2Names } from './woff2Cmap';

const DIR = 'public/assets/fonts/';

describe('sign fonts', () => {
  const text = fontText();

  it.each(FONT_ROLES)('%s subset has every glyph of its pool (else run npm run fonts)', (role) => {
    const have = woff2Chars(readFileSync(DIR + FONT_FILES[role].file));
    const missing = Array.from(text[role]).filter((ch) => !have.has(ch.codePointAt(0) ?? 0));
    expect(missing.join('')).toBe('');
  });

  it.each(FONT_ROLES)('%s: what the current layout draws comes from the name pools', (role) => {
    const pool = new Set(Array.from(text[role]));
    const outside = Array.from(layoutText(LAYOUT)[role]).filter((ch) => !pool.has(ch));
    expect(outside.join('')).toBe(''); // 새 이름 출처가 생겼으면 scripts/fontText.ts의 풀에 넣는다
  });

  it.each(FONT_ROLES)(
    '%s subset keeps its copyright and OFL notice (OFL 1.1 condition 2)',
    (role) => {
      const names = woff2Names(readFileSync(DIR + FONT_FILES[role].file));
      expect(names.get(0) ?? '').toMatch(/copyright/i);
      expect(names.get(13) ?? '').toMatch(/Open Font License/i);
      expect(names.get(14) ?? '').toMatch(/openfontlicense\.org|scripts\.sil\.org/i);
    },
  );

  it('stays within the font budget', () => {
    const total = FONT_ROLES.reduce((a, r) => a + statSync(DIR + FONT_FILES[r].file).size, 0);
    expect(total).toBeLessThan(300 * 1024);
  });

  it('matches shop character', () => {
    expect(shopFont('포장마차')).toBe('hand');
    expect(shopFont('온누리약국')).toBe('gothic');
    expect(shopFont('코인노래방')).toBe('title');
    expect(shopFont('이디야커피')).toBe('round');
    expect(cellFonts({ kind: 'crown', text: '래미안 3단지' }).text).toBe('gothic');
    expect(cellFonts({ kind: 'crown', text: 'SAMSUNG' }).text).toBe('display');
  });
});
