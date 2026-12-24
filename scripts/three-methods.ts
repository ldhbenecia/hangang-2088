import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseSync, type Plugin } from 'vite';
import { trimCore, trimRenderer } from './three-trim';

// three 클래스에서 아무도 부르지 않는 메서드를 빌드 때 뺀다. 이름이 src, 쓰는 three 코드, 짧은 문자열 어디에도
// 나오지 않는 것만 빼고 빌드마다 다시 세므로, 쓰기 시작한 메서드는 저절로 남는다.

interface Node {
  type: string;
  start: number;
  end: number;
  name?: string;
  kind?: string;
  computed?: boolean;
  key?: Node;
  value?: unknown;
  callee?: Node;
  property?: Node;
  object?: Node;
}

const IMPLICIT = ['toString', 'valueOf', 'toJSON', 'then', 'handleEvent']; // 언어가 이름 없이 부른다
const MIN_METHODS = { page: 500, worker: 150 }; // 이보다 적게 찾으면 three의 구조가 바뀐 것이다
const WORD = /[A-Za-z_$][\w$]*/g;
const SHADER_LENGTH = 400; // 이보다 긴 문자열은 셰이더라 메서드 이름으로 보지 않는다

function visit(value: unknown, enter: (n: Node) => boolean): void {
  if (Array.isArray(value)) {
    for (const v of value) visit(v, enter);
  } else if (value && typeof value === 'object') {
    if ('type' in value && !enter(value as Node)) return;
    for (const v of Object.values(value)) visit(v, enter);
  }
}

const removable = (n: Node): boolean =>
  n.type === 'MethodDefinition' && !n.computed && n.kind !== 'constructor' && !!n.key?.name;

const AUDITED = /^0\.187\./; // 계산된 접근을 모두 읽어 본 three 버전
// 메서드 이름 배열이 바로 위에 문자열로 있어 이름을 셀 때 잡힌다(BufferGeometryUtils)
const AUDITED_CALLS = ['attribute[ getters[ k ] ]', 'iba[ setters[ k ] ]'];

export function assertAudited(version: string): void {
  if (AUDITED.test(version)) return;
  throw new Error(
    `three-methods: three ${version} is not the audited 0.187.x. 다시 감사하라: 계산된 이름(a[b])으로 ` +
      '클래스 메서드에 닿는 자리가 있는지 읽고 scripts/three-methods.ts의 AUDITED를 고친다',
  );
}

const isIndex = (n: Node | undefined): boolean =>
  n?.type === 'Literal' || (n?.type === 'Identifier' && /^[ijkln]$/.test(n.name ?? ''));
const isComputed = (n: Node | undefined): n is Node =>
  n?.type === 'MemberExpression' && !!n.computed && !isIndex(n.property);

// a[b]()와 a[b].call()처럼 이름을 계산해 부르는 호출이 있으면 이름만 세서는 안전하지 않다
function rejectComputedCall(n: Node, code: string): void {
  if (n.type !== 'CallExpression') return;
  const via = n.callee;
  const borrowed =
    via?.type === 'MemberExpression' && /^(?:call|apply|bind)$/.test(via.property?.name ?? '');
  const target = borrowed ? via.object : via;
  if (!isComputed(target)) return;
  const text = code.slice(target.start, target.end);
  if (AUDITED_CALLS.includes(text)) return;
  throw new Error(`three-methods: three calls ${text}(), a computed name. Names are not enough`);
}

export function unusedMethods(
  sources: readonly string[],
  text: string,
  atLeast: number,
): Set<string> {
  const names = new Set<string>();
  const outside = new Set([...IMPLICIT, ...(text.match(WORD) ?? [])]);
  const programs = sources.map((s) => {
    const { program, errors } = parseSync('three.js', s);
    if (errors.length > 0)
      throw new Error(`three-methods: cannot parse three: ${errors[0]?.message}`);
    return program;
  });
  for (const [i, p] of programs.entries()) {
    visit(p, (n) => {
      rejectComputedCall(n, sources[i] ?? '');
      if (removable(n)) names.add(n.key?.name ?? '');
      return true;
    });
  }
  if (names.size < atLeast) {
    throw new Error(`three-methods: only ${names.size} methods found, three changed`);
  }
  let dead = new Set<string>();
  // 뺀 메서드의 본문만 부르던 메서드도 빠지므로 줄지 않을 때까지 되풀이한다
  for (;;) {
    const used = new Set(outside);
    const enter = (n: Node): boolean => {
      if (removable(n)) {
        if (!dead.has(n.key?.name ?? '')) visit(n.value, enter);
        return false;
      }
      if (n.name) used.add(n.name);
      if (typeof n.value === 'string' && n.value.length < SHADER_LENGTH) {
        for (const w of n.value.match(WORD) ?? []) used.add(w);
      }
      return true;
    };
    for (const p of programs) visit(p, enter);
    const next = new Set([...names].filter((n) => !used.has(n)));
    if (next.size === dead.size) return dead;
    dead = next;
  }
}

export function dropMethods(code: string, program: unknown, dead: ReadonlySet<string>): string {
  const cuts: Node[] = [];
  visit(program, (n) => {
    if (!removable(n) || !dead.has(n.key?.name ?? '')) return true;
    cuts.push(n);
    return false;
  });
  let out = '';
  let at = 0;
  for (const c of cuts.sort((a, b) => a.start - b.start)) {
    out += code.slice(at, c.start);
    at = c.end;
  }
  return out + code.slice(at);
}

const read = (file: string): string => readFileSync(file, 'utf8');
const srcText = (): string =>
  readdirSync('src', { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.ts'))
    .map((f) => read(join('src', f)))
    .join('\n');

// entry가 상대 경로로 가져오는 파일 전부
function reachable(entries: readonly string[], skip: RegExp = /^$/): string[] {
  const seen = new Set<string>();
  const queue = entries.map((e) => resolve(e));
  for (let file = queue.pop(); file; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    for (const m of read(file).matchAll(/from\s*['"](\.[^'"]+)['"]/g)) {
      const next = resolve(dirname(file), m[1] ?? '');
      if (!skip.test(next)) queue.push(next);
    }
  }
  return [...seen];
}

const imported = (text: string, path: RegExp): string[] => [
  ...new Set([...text.matchAll(path)].map((m) => `node_modules/${m[1] ?? ''}`)),
];

export function threeMethods(target: 'page' | 'worker'): Plugin {
  let dead: ReadonlySet<string> = new Set();
  let dropped = 0;
  return {
    name: `hangang-three-methods-${target}`,
    apply: 'build',
    buildStart() {
      assertAudited(
        (JSON.parse(read('node_modules/three/package.json')) as { version: string }).version,
      );
      const src = srcText();
      const jsm = reachable(imported(src, /from '(three\/examples\/jsm\/[^']+)'/g)).map(read);
      if (target === 'worker') {
        // vite.config.ts threeLite가 Object3D를 빈 클래스로 바꾼다
        const files = reachable(imported(src, /from '(three\/src\/[^']+)'/g), /\/Object3D\.js$/);
        dead = unusedMethods([...files.map(read), ...jsm], src, MIN_METHODS.worker);
        return;
      }
      const trimmed = (file: string, trim: typeof trimCore): string => {
        const code = read(`node_modules/three/build/${file}`);
        return trim(code, parseSync(file, code).program.body);
      };
      const three = [trimmed('three.core.js', trimCore), trimmed('three.module.js', trimRenderer)];
      dead = unusedMethods([...three, ...jsm], src, MIN_METHODS.page);
    },
    transform(code, id) {
      const path =
        target === 'worker' ? /\/three\/src\/.+\.js$/ : /\/three\/build\/three\.\w+\.js$/;
      if (!path.test(id)) return null;
      const out = dropMethods(code, this.parse(code), dead);
      if (out !== code) dropped++;
      return { code: out, map: null };
    },
    generateBundle(_options, bundle) {
      // 나무 아틀라스 워커처럼 three를 쓰지 않는 묶음은 뺄 것이 없는 게 맞다
      const usesThree = Object.values(bundle).some(
        (c) => c.type === 'chunk' && c.moduleIds.some((id) => id.includes('/node_modules/three/')),
      );
      if (usesThree && dropped === 0) {
        this.error('three-methods: no three module was trimmed, paths changed');
      }
    },
  };
}
