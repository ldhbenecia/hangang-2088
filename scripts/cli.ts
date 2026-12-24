// shots와 perf가 함께 쓰는 인자 파싱, 빌드, 미리보기 서버.
import { execSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { preview, type PreviewServer } from 'vite';

interface Cli {
  flags: Set<string>;
  positional: string[];
  opt: (name: string) => string | undefined;
}

export function parseCli(script: string, known: readonly string[]): Cli {
  const args = process.argv.slice(2);
  const flags = new Set(args.filter((a) => a.startsWith('--')));
  const unknown = [...flags].filter(
    (f) => !known.some((k) => (k.endsWith('=') ? f.startsWith(k) : f === k)),
  );
  const positional = args.filter((a) => !a.startsWith('--'));
  // `--only topdown`(= 대신 공백)이면 값이 라벨이 되어 버린다.
  if (unknown.length || positional.length > 1) {
    console.error(
      `usage: npm run ${script} -- [label] ${known.map((k) => (k.endsWith('=') ? `[${k}…]` : `[${k}]`)).join(' ')}`,
    );
    process.exit(2);
  }
  return {
    flags,
    positional,
    opt: (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3),
  };
}

export function safeLabel(raw: string): string {
  const label = raw.replace(/[^\p{L}\p{N}_.-]+/gu, '-');
  if (/^\.*$/.test(label)) throw new Error(`invalid label: ${label}`);
  return label;
}

// BASE_PATH 없이 빌드한다: 미리보기 서버는 dev, e2e와 같은 상대 base('./')로 서빙한다.
export function buildDist(): void {
  const { BASE_PATH: _unused, ...env } = process.env;
  execSync('npx vite build', { stdio: 'inherit', env });
}

export function startPreview(port: number): Promise<PreviewServer> {
  return preview({ base: './', preview: { port, strictPort: true }, logLevel: 'warn' });
}

export function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  );
}
