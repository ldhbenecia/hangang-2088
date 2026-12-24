import type { Plugin } from 'vite';

// three에서 트리 셰이킹이 남기지만 이 도시가 쓰지 않는 코드를 빌드 때 뺀다.
// 뺀 것을 쓰기 시작하면 빌드가 실패한다(USED_AGAIN). 그때는 여기서 그 항목을 지운다.

const XR_STUB = `class WebXRManager extends EventDispatcher {
	constructor() {
		super();
		this.enabled = false;
		this.isPresenting = false;
		this.cameraAutoUpdate = false;
	}
	getEnvironmentBlendMode() {}
	hasDepthSensing() { return false; }
	setAnimationLoop() {}
	dispose() {}
}`;

// 전부 #ifdef 안이라 MeshStandardMaterial과 MeshBasicMaterial 프로그램에서는 전처리 뒤에 아무것도 남지 않는다
const EMPTY_CHUNKS = [
  'transmission_pars_fragment',
  'transmission_fragment',
  'iridescence_fragment',
  'iridescence_pars_fragment',
  'lightprobes_pars_fragment',
  'alphahash_pars_fragment',
  'bumpmap_pars_fragment',
];
// 재질이 쓰지 않는 셰이더. ShaderLib에 이름만 남긴다
const UNUSED_SHADERS =
  /^(?:mesh(?:lambert|phong|toon|matcap|normal)|points|linedashed|sprite|shadow)_(?:vert|frag)$/;
const UNUSED_SHADER_COUNT = 18;

// 이 도시의 재질이 켜지 않아 렌더러가 #define하지 않는 매크로. 이 조건으로 갈리는 #if 블록을 미리 접는다
const NEVER_DEFINED = new RegExp(
  '^(?:' +
    [
      'USE_(?:\\w*MAP|NORMALMAP_\\w+)(?<!USE_ENVMAP|USE_SHADOWMAP)', // 텍스처 맵. 환경맵과 그림자맵은 쓴다
      'USE_(?:ALPHAHASH|ALPHATEST|CLEARCOAT|SHEEN|IRIDESCENCE|RETROREFLECTION|ANISOTROPY|DISPERSION)',
      'USE_(?:TRANSMISSION|SPECULAR|DIFFUSE_ROUGHNESS|TANGENT|SKINNING|LIGHT_PROBES|POINTS_UV)',
      'USE_(?:MORPH\\w+|INSTANCING_MORPH|SIZEATTENUATION|LOGARITHMIC_DEPTH_BUFFER|REVERSED_DEPTH_BUFFER)',
      'ALPHA_TO_COVERAGE|DECODE_VIDEO_TEXTURE\\w*|PHONG|LAMBERT|PHYSICAL|IOR|DITHERING',
      'SHADOWMAP_TYPE_(?:VSM|BASIC)',
    ].join('|') +
    ')$',
);
const ALWAYS_ZERO =
  /^NUM_(?:CLIPPING_PLANES|SUN_LIGHTS|SUN_LIGHT_SHADOWS|SPOT_LIGHT\w*|RECT_AREA_LIGHTS|LIGHT_PROBE_GRIDS)$/;
const UNUSED_FEATURES =
  /\b(?:MeshPhysicalMaterial|LightProbeGrid|alphaHash|bumpMap|\.xr\b|WebXR\w*|\w*KeyframeTrack|AnimationMixer|AnimationClip|PropertyBinding|[A-Z]\w*Loader|Mesh(?:Lambert|Phong|Toon|Matcap|Normal)Material|(?:Points|LineDashed|Sprite|Shadow)Material|(?:Sun|Spot|RectArea)Light|LightProbe|SkinnedMesh|VSMShadowMap|BasicShadowMap|(?:alpha|emissive|roughness|metalness|normal|light|ao|displacement)Map|alphaTest|alphaToCoverage|dithering|clippingPlanes|logarithmicDepthBuffer|reversedDepthBuffer|morphTargets\w*|toJSON|fromJSON)\b|Material\(\{[^}]*\bmap\b/;

const STATIC_OWNERS = /^(?:\w*KeyframeTrack|Loader|PropertyBinding)$/;
const USED_AGAIN = ['THREE.KeyframeTrack: ', 'THREE.PropertyBinding: '];
const HOW_TO_KEEP =
  'To keep it, delete it from UNUSED_FEATURES in scripts/three-trim.ts and from the list that removes it: ' +
  'EMPTY_CHUNKS, UNUSED_SHADERS, NEVER_DEFINED, ALWAYS_ZERO (materials, lights), SERIAL (toJSON), STATIC_OWNERS and USED_AGAIN (loaders, animation) or XR_STUB (WebXR).';

const SERIAL = /^(?:toJSON|fromJSON)$/;

type Known = boolean | null; // null이면 빌드 때 알 수 없다

// #if 식을 접는다. 모르는 항은 null이고 &&와 ||는 아는 쪽만으로 정해지면 정한다
export function foldCondition(expr: string): Known {
  const tokens = expr.replace(/\/\/.*$/, '').match(/defined|\w+|&&|\|\||[<>=!]=|\S/g) ?? [];
  let at = 0;
  const atom = (): Known => {
    const t = tokens[at++] ?? '';
    if (t === '!') {
      const v = atom();
      return v === null ? null : !v;
    }
    if (t === '(') {
      const v = or();
      if (tokens[at++] !== ')') throw new Error(`three-trim: cannot read #if ${expr}`);
      return v;
    }
    if (t === 'defined') {
      const paren = tokens[at] === '(';
      if (paren) at++;
      const name = tokens[at++] ?? '';
      if (paren) at++;
      return NEVER_DEFINED.test(name) ? false : null;
    }
    if (/^(?:[<>]|[<>=!]=)$/.test(tokens[at] ?? '')) {
      const op = tokens[at++];
      const right = tokens[at++];
      return ALWAYS_ZERO.test(t) && op === '>' && right === '0' ? false : null;
    }
    return null;
  };
  const and = (): Known => {
    let v = atom();
    while (tokens[at] === '&&') {
      at++;
      const r = atom();
      v = v === false || r === false ? false : v === null || r === null ? null : true;
    }
    return v;
  };
  const or = (): Known => {
    let v = and();
    while (tokens[at] === '||') {
      at++;
      const r = and();
      v = v === true || r === true ? true : v === null || r === null ? null : false;
    }
    return v;
  };
  const v = or();
  if (at !== tokens.length) throw new Error(`three-trim: cannot read #if ${expr}`);
  return v;
}

interface Branch {
  outer: boolean; // 바깥 블록이 남는지
  live: boolean; // 지금 갈래가 남는지
  open: boolean; // 앞에 남긴 #if가 있는지
  done: boolean; // 항상 참인 갈래를 지났는지
}

export function foldShader(source: string): string {
  const out: string[] = [];
  const stack: Branch[] = [];
  const live = (): boolean => stack.every((b) => b.live);
  for (const line of source.split('\n')) {
    const m = /^\s*#\s*(ifdef|ifndef|if|elif|else|endif)\b(.*)$/.exec(line);
    if (!m) {
      if (live()) out.push(line);
      continue;
    }
    const [, word = '', rest = ''] = m;
    if (word.startsWith('if')) {
      const text =
        word === 'if'
          ? rest
          : `${word === 'ifndef' ? '!' : ''}defined(${rest.trim().split(/\s/)[0]})`;
      const outer = live();
      const v = foldCondition(text);
      stack.push({ outer, live: v !== false, open: v === null, done: v === true });
      if (outer && v === null) out.push(line);
      continue;
    }
    const b = stack.at(-1);
    if (!b) throw new Error('three-trim: unbalanced #if');
    if (word === 'endif') {
      stack.pop();
      if (b.outer && b.open) out.push(line);
      continue;
    }
    const v = b.done ? false : word === 'else' ? true : foldCondition(rest);
    b.live = v !== false;
    if (v === null) {
      if (b.outer) out.push(b.open ? line : line.replace('elif', 'if'));
      b.open = true;
    } else if (v) {
      if (b.outer && b.open) out.push('#else');
      b.done = true;
    }
  }
  if (stack.length > 0) throw new Error('three-trim: unbalanced #if');
  return out.join('\n');
}

interface Node {
  type: string;
  start: number;
  end: number;
  name?: string;
  id?: Node | null;
  object?: Node;
  left?: Node;
  expression?: Node;
  declarations?: Node[];
  init?: Node | null;
  body?: Node | Node[];
  key?: Node;
  properties?: Node[];
  value?: unknown;
}

const rootName = (n: Node | undefined): string | undefined =>
  n?.type === 'MemberExpression' ? rootName(n.object) : n?.name;

function splice(code: string, edits: { start: number; end: number; text: string }[]): string {
  let out = '';
  let at = 0;
  for (const e of edits) {
    out += code.slice(at, e.start) + e.text;
    at = e.end;
  }
  return out + code.slice(at);
}

// 클래스 밖의 정적 대입(Loader.X = …)은 부작용이라 쓰지 않는 클래스를 묶음에 붙잡는다
export function trimCore(code: string, body: readonly unknown[]): string {
  const edits = (body as Node[])
    .filter(
      (n) =>
        n.type === 'ExpressionStatement' &&
        n.expression?.type === 'AssignmentExpression' &&
        STATIC_OWNERS.test(rootName(n.expression.left) ?? ''),
    )
    .map((n) => ({ start: n.start, end: n.end, text: '' }));
  if (edits.length === 0) throw new Error('three-trim: three.core.js changed');
  const serial = (body as Node[])
    .filter((n) => n.type === 'ClassDeclaration')
    .flatMap((n) => (n.body as Node).body as Node[])
    .filter((m) => m.type === 'MethodDefinition' && SERIAL.test(m.key?.name ?? ''))
    .map((m) => ({ start: m.start, end: m.end, text: '' }));
  if (serial.length === 0) throw new Error('three-trim: no toJSON in three.core.js');
  return splice(
    code,
    [...edits, ...serial].sort((a, b) => a.start - b.start),
  );
}

export function trimRenderer(code: string, body: readonly unknown[]): string {
  const edits: { start: number; end: number; text: string }[] = [];
  // 재질 셰이더의 변수 이름은 vertex$b 꼴이라 ShaderChunk의 속성 이름으로 찾는다
  const chunks = (body as Node[])
    .flatMap((n) => (n.type === 'VariableDeclaration' ? (n.declarations ?? []) : []))
    .find((d) => d.id?.name === 'ShaderChunk')?.init?.properties;
  const unusedVars = new Set(
    (chunks ?? [])
      .filter((p) => UNUSED_SHADERS.test(p.key?.name ?? ''))
      .map((p) => (p.value as Node).name),
  );
  let emptied = 0;
  let unused = 0;
  for (const n of body as Node[]) {
    if (n.type === 'ClassDeclaration' && n.id?.name === 'WebXRManager') {
      edits.push({ start: n.start, end: n.end, text: XR_STUB });
    }
    for (const d of n.type === 'VariableDeclaration' ? (n.declarations ?? []) : []) {
      if (!d.init) continue;
      const name = d.id?.name ?? '';
      const empty = EMPTY_CHUNKS.includes(name);
      const shader = typeof d.init.value === 'string' ? d.init.value : '';
      if (empty) emptied++;
      if (unusedVars.has(name)) unused++;
      if (empty || unusedVars.has(name)) {
        edits.push({ start: d.init.start, end: d.init.end, text: '""' });
      } else if (/^\s*#\s*if/m.test(shader)) {
        edits.push({
          start: d.init.start,
          end: d.init.end,
          text: JSON.stringify(foldShader(shader)),
        });
      }
    }
  }
  if (
    emptied !== EMPTY_CHUNKS.length ||
    unused !== UNUSED_SHADER_COUNT ||
    !edits.some((e) => e.text === XR_STUB)
  ) {
    throw new Error('three-trim: three.module.js changed');
  }
  return splice(code, edits);
}

export const usesTrimmed = (code: string): string | undefined => UNUSED_FEATURES.exec(code)?.[0];

export function threeTrim(): Plugin {
  return {
    name: 'hangang-three-trim',
    apply: 'build',
    enforce: 'pre',
    transform(code, id) {
      if (id.endsWith('/three/build/three.core.js')) {
        return { code: trimCore(code, this.parse(code).body), map: null };
      }
      if (id.endsWith('/three/build/three.module.js')) {
        return { code: trimRenderer(code, this.parse(code).body), map: null };
      }
      if (/\/src\/.+\.ts$/.test(id)) {
        const used = usesTrimmed(code.replace(/\/\/.*$/gm, ''));
        if (used)
          this.error(`three-trim: ${id} uses ${used}, which the build removes. ${HOW_TO_KEEP}`);
      }
      return null;
    },
    generateBundle(_options, bundle) {
      for (const c of Object.values(bundle)) {
        const back = c.type === 'chunk' && USED_AGAIN.find((s) => c.code.includes(s));
        if (back) this.error(`three-trim: ${c.fileName} contains '${back}' again. ${HOW_TO_KEEP}`);
      }
    },
  };
}
