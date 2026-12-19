import { readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { FONT_FILES, FONT_ROLES, cellFonts, shopFont } from '../src/neon/fonts';
import { fontText } from '../scripts/fontText';
import { woff2Chars } from './woff2Cmap';

const DIR = 'public/assets/fonts/';

describe('sign fonts', () => {
  const text = fontText(LAYOUT);

  it.each(FONT_ROLES)(
    '%s subset has every glyph its signs draw (else run npm run fonts)',
    (role) => {
      const have = woff2Chars(readFileSync(DIR + FONT_FILES[role].file));
      const missing = Array.from(text[role]).filter((ch) => !have.has(ch.codePointAt(0) ?? 0));
      expect(missing.join('')).toBe('');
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
