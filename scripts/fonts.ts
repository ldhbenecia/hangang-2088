// 간판 글꼴 서브셋을 만든다: npm run fonts. 원본(SIL OFL, google/fonts)은 임시 폴더에 받고 커밋하지 않는다.
// 간판 문구나 레이아웃이 바뀌어 tests/neon-fonts.test.ts가 실패하면 다시 돌린다.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import subsetFont from 'subset-font';
import { generateLayout } from '../src/city/generate';
import { CITY } from '../src/city/layout';
import { FONT_FILES, FONT_ROLES, type FontRole } from '../src/neon/fonts';
import { fontText } from './fontText';

const SOURCE = 'https://raw.githubusercontent.com/google/fonts/main/ofl/';
export const FONT_SOURCES: Readonly<Record<FontRole, string>> = {
  title: 'blackhansans/BlackHanSans-Regular.ttf',
  sign: 'dohyeon/DoHyeon-Regular.ttf',
  round: 'jua/Jua-Regular.ttf',
  hand: 'gaegu/Gaegu-Bold.ttf',
  gothic: 'gothica1/GothicA1-Bold.ttf',
  display: 'bebasneue/BebasNeue-Regular.ttf',
  tech: 'chakrapetch/ChakraPetch-Bold.ttf',
};
const OUT = 'public/assets/fonts';

async function source(path: string): Promise<Buffer> {
  const dir = join(tmpdir(), 'hangang-font-src');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, path.replace('/', '-'));
  if (!existsSync(file)) {
    const res = await fetch(SOURCE + path);
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  return readFileSync(file);
}

async function main(): Promise<void> {
  const text = fontText(generateLayout(CITY.seed));
  mkdirSync(OUT, { recursive: true });
  let total = 0;
  for (const role of FONT_ROLES) {
    const out = join(OUT, FONT_FILES[role].file);
    const buf = await subsetFont(await source(FONT_SOURCES[role]), text[role], {
      targetFormat: 'woff2',
      preserveNameIds: [13, 14], // OFL 1.1 조건 2: 수정본도 라이선스 설명과 URL을 지닌다(저작권 0번은 기본으로 남는다)
    });
    writeFileSync(out, buf);
    const bytes = statSync(out).size;
    total += bytes;
    console.log(`${out}  ${Array.from(text[role]).length} chars  ${(bytes / 1024).toFixed(1)} KB`);
  }
  console.log(`total ${(total / 1024).toFixed(1)} KB`);
}

await main();
