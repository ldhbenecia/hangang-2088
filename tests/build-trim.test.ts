import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseSync } from 'vite';
import { ShaderChunk } from 'three';
import { describe, expect, it } from 'vitest';
import { minifyGlsl, minifyGlslInJs } from '../scripts/glsl-minify';
import { trimCore, trimRenderer, usesTrimmed } from '../scripts/three-trim';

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
