import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseSync } from 'vite';
import { ShaderChunk } from 'three';
import { describe, expect, it } from 'vitest';
import { minifyGlsl, minifyGlslInJs } from '../scripts/glsl-minify';
import {
  foldCondition,
  foldShader,
  trimCore,
  trimRenderer,
  usesTrimmed,
} from '../scripts/three-trim';

const three = (file: string): string => readFileSync(`node_modules/three/build/${file}`, 'utf8');
const parse = (code: string) => {
  const { program, errors } = parseSync('x.js', code);
  expect(errors).toEqual([]);
  return program;
};
const minify = (code: string): string => minifyGlslInJs(code, parse(code));
const run = (code: string): unknown => runInNewContext(code) as unknown;

describe('minifyGlsl', () => {
  it('주석과 들여쓰기만 지우고 지시문은 제 줄에 둔다', () => {
    const src = '\n  #ifdef A // 주석\n    vec3 a = b; /* x\n y */ c();\n\n  #endif\n';
    expect(minifyGlsl(src)).toBe('\n#ifdef A\nvec3 a = b;   c();\n#endif\n');
  });

  it('three의 셰이더 조각에서 토큰을 바꾸지 않는다', () => {
    const tokens = (s: string): string =>
      s
        .replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    for (const [name, chunk] of Object.entries(ShaderChunk)) {
      expect(tokens(minifyGlsl(chunk)), name).toBe(tokens(chunk));
      expect(minifyGlsl(chunk).match(/^#include <\w+>/gm), name).toEqual(
        chunk.match(/^[ \t]*#include +<\w+>/gm)?.map((l) => l.trim()) ?? null,
      );
    }
  });
});

describe('minifyGlslInJs', () => {
  it('템플릿의 ${}와 이스케이프를 지킨다', () => {
    const code =
      '((n) => `\n  uniform vec3 a; // 색\n  float b = ${n};\n  \\`\\${}\n`)(`${1 + 1}.0`)';
    expect(run(minify(code))).toBe('\nuniform vec3 a;\nfloat b = 2.0;\n`${}\n');
  });

  it('주석 안에 ${}가 있는 템플릿과 GLSL이 아닌 문자열은 그대로 둔다', () => {
    const comment = '`\n  vec3 a; // ${1}\n`';
    const html = '`\n  <a href="https://x">gl_Position</a>\n`';
    const text = '"a\\n   // b"';
    for (const code of [comment, html, text]) expect(minify(code)).toBe(code);
  });
});

describe('three-trim', () => {
  it('설치된 three에서 뺄 것을 모두 찾고 결과가 구문 오류 없이 남는다', () => {
    const core = three('three.core.js');
    const renderer = three('three.module.js');
    const trimmedCore = trimCore(core, parse(core).body);
    const trimmed = trimRenderer(renderer, parse(renderer).body);
    expect(trimmedCore).not.toMatch(/^(?:Loader|PropertyBinding|KeyframeTrack)\.\w/m);
    expect(trimmedCore).toMatch(/^Object3D\.DEFAULT_UP = /m);
    expect(trimmed).not.toContain('new WebXRDepthSensing');
    parse(trimmedCore);
    parse(trimmed);
  });

  it('대신 넣은 XR 관리자에 렌더러가 부르는 이름이 모두 있다', () => {
    const renderer = three('three.module.js');
    const trimmed = trimRenderer(renderer, parse(renderer).body);
    const stub = /class WebXRManager[\s\S]*?\n\}/.exec(trimmed)?.[0] ?? '';
    // XR 화면을 그리는 중(isPresenting)에만 불린다
    const presentingOnly = ['updateCamera', 'getCamera', 'getDepthSensingMesh'];
    const inherited = ['addEventListener', 'removeEventListener'];
    const used = new Set([...trimmed.matchAll(/\bxr\.(\w+)/g)].map((m) => m[1] ?? ''));
    expect(used.size).toBeGreaterThan(5);
    for (const name of used) {
      if (presentingOnly.includes(name) || inherited.includes(name)) continue;
      expect(stub, name).toMatch(new RegExp(`\\b${name}\\b`));
    }
  });

  it('뺀 기능을 쓰는 코드를 알아본다', () => {
    expect(usesTrimmed('new GLTFLoader()')).toBe('GLTFLoader');
    expect(usesTrimmed('createLoader(); new THREE.MeshStandardMaterial()')).toBeUndefined();
  });
});

// foldShader와 따로 짠 전처리기: 주어진 매크로로 #if를 실제로 풀고 남은 줄만 낸다
function preprocess(source: string, defines: Record<string, number>): string {
  const macros = new Map(Object.entries(defines));
  const evaluate = (expr: string): boolean => {
    const js = expr
      .replace(/defined\s*\(?\s*(\w+)\s*\)?/g, (_, n: string) => (macros.has(n) ? '1' : '0'))
      .replace(/\b[A-Za-z_]\w*\b/g, (n) => String(macros.get(n) ?? 0));
    return Boolean(runInNewContext(js));
  };
  const out: string[] = [];
  const stack: { on: boolean; taken: boolean }[] = [];
  for (const raw of source.split('\n')) {
    const line = raw.trim();
    const m = /^#\s*(\w+)\s*(.*)$/.exec(line);
    const word = m?.[1] ?? '';
    const rest = m?.[2] ?? '';
    const top = stack.at(-1);
    if (word === 'if' || word === 'ifdef' || word === 'ifndef') {
      const on = word === 'if' ? evaluate(rest) : macros.has(rest.trim()) === (word === 'ifdef');
      stack.push({ on, taken: on });
    } else if ((word === 'elif' || word === 'else') && top) {
      top.on = !top.taken && (word === 'else' || evaluate(rest));
      top.taken ||= top.on;
    } else if (word === 'endif') stack.pop();
    else if (stack.every((b) => b.on)) {
      if (word === 'define') macros.set(rest.split(/[\s(]/)[0] ?? '', 1);
      if (line) out.push(line);
    }
  }
  expect(stack).toEqual([]);
  return out.join('\n');
}

describe('foldShader', () => {
  const off = { NUM_SPOT_LIGHTS: 0, NUM_RECT_AREA_LIGHTS: 0, NUM_CLIPPING_PLANES: 0 };
  const lights = { NUM_DIR_LIGHTS: 1, NUM_HEMI_LIGHTS: 1, NUM_POINT_LIGHTS: 6 };
  const shadows = { USE_SHADOWMAP: 1, SHADOWMAP_TYPE_PCF: 1, NUM_DIR_LIGHT_SHADOWS: 1 };
  const env = { USE_ENVMAP: 1, ENVMAP_TYPE_PMREM: 1, ENVMAP_MODE_REFLECTION: 1 };
  const SETS: Record<string, number>[] = [
    {},
    { USE_FOG: 1, FOG_EXP2: 1, OPAQUE: 1 },
    { ...off, ...lights, STANDARD: 1, FLAT_SHADED: 1, TONE_MAPPING: 1 }, // 법선 없는 지오메트리에는 three가 스스로 켠다
    { ...off, ...lights, ...shadows, ...env, STANDARD: 1, USE_COLOR: 1, OPAQUE: 1 },
    { ...off, ...lights, ...shadows, ...env, STANDARD: 1, USE_INSTANCING: 1, DOUBLE_SIDED: 1 },
    { ...off, ...shadows, USE_INSTANCING: 1, USE_INSTANCING_COLOR: 1, FLIP_SIDED: 1 },
    { ...off, USE_BATCHING: 1, USE_BATCHING_COLOR: 1, USE_COLOR_ALPHA: 1, USE_UV: 1 },
    { ...off, ...shadows, DISTANCE: 1, NUM_POINT_LIGHT_SHADOWS: 1, PREMULTIPLIED_ALPHA: 1 },
    { DEPTH_PACKING: 3200, HAS_NORMAL: 1, GL_ANGLE_multi_draw: 1 },
  ];

  it('three의 모든 셰이더 조각이 이 도시가 켜는 매크로에서 전처리 뒤 같다', () => {
    let folded = 0;
    for (const [name, chunk] of Object.entries(ShaderChunk)) {
      if (
        /^(?:mesh(?!basic|physical)\w+|points|linedashed|sprite|shadow)_(?:vert|frag)$/.test(name)
      )
        continue; // 통째로 빼는 재질
      const out = foldShader(chunk);
      if (out !== chunk) folded++;
      SETS.forEach((set, i) => {
        expect(preprocess(out, set), `${name} #${i}`).toBe(preprocess(chunk, set));
      });
    }
    expect(folded).toBeGreaterThan(40);
  });

  it('접은 뒤 남은 조각이 뺀 매크로를 정의하지 않는다', () => {
    for (const [name, chunk] of Object.entries(ShaderChunk)) {
      if (/^mesh(?!basic|physical)/.test(name)) continue;
      for (const m of foldShader(chunk).matchAll(/^\s*#define (\w+)/gm)) {
        expect(foldCondition(`defined( ${m[1] ?? ''} )`), `${name} ${m[1] ?? ''}`).toBeNull();
      }
    }
  });

  it('아는 항만으로 정해지는 식만 접는다', () => {
    expect(foldCondition(' defined( USE_MAP ) || defined( USE_FOG )')).toBeNull();
    expect(foldCondition(' defined( USE_MAP ) && defined( USE_FOG )')).toBe(false);
    expect(foldCondition(' ! defined( USE_SKINNING )')).toBe(true);
    expect(foldCondition(' NUM_SPOT_LIGHTS > 0')).toBe(false);
    expect(foldCondition(' NUM_DIR_LIGHTS > 0')).toBeNull();
    const src = '#if NUM_SPOT_LIGHTS > 0\na\n#elif defined( USE_FOG )\nb\n#else\nc\n#endif';
    expect(foldShader(src)).toBe('#if defined( USE_FOG )\nb\n#else\nc\n#endif');
  });

  it('렌더러에서 쓰지 않는 재질 셰이더만 비운다', () => {
    const renderer = three('three.module.js');
    const trimmed = trimRenderer(renderer, parse(renderer).body);
    expect(trimmed).not.toContain('#define PHONG');
    for (const kept of ['#define STANDARD', '#define DISTANCE', 'tEquirect', 'batchingMatrix'])
      expect(trimmed, kept).toContain(kept);
  });
});
