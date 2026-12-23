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
const UNUSED_FEATURES =
  /\b(?:MeshPhysicalMaterial|LightProbeGrid|alphaHash|bumpMap|\.xr\b|WebXR\w*|\w*KeyframeTrack|AnimationMixer|AnimationClip|PropertyBinding|[A-Z]\w*Loader)\b/;

const STATIC_OWNERS = /^(?:\w*KeyframeTrack|Loader|PropertyBinding)$/;
const USED_AGAIN = ['THREE.KeyframeTrack: ', 'THREE.PropertyBinding: '];
const HOW_TO_KEEP =
  'To keep it, delete it from UNUSED_FEATURES in scripts/three-trim.ts and from the list that removes it: ' +
  'EMPTY_CHUNKS (materials), STATIC_OWNERS and USED_AGAIN (loaders, animation) or XR_STUB (WebXR).';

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
  return splice(code, edits);
}

export function trimRenderer(code: string, body: readonly unknown[]): string {
  const edits: { start: number; end: number; text: string }[] = [];
  for (const n of body as Node[]) {
    if (n.type === 'ClassDeclaration' && n.id?.name === 'WebXRManager') {
      edits.push({ start: n.start, end: n.end, text: XR_STUB });
    }
    for (const d of n.type === 'VariableDeclaration' ? (n.declarations ?? []) : []) {
      if (d.init && EMPTY_CHUNKS.includes(d.id?.name ?? '')) {
        edits.push({ start: d.init.start, end: d.init.end, text: '""' });
      }
    }
  }
  if (edits.length !== EMPTY_CHUNKS.length + 1) {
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
