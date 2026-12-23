import type { Plugin } from 'vite';

// 셰이더 문자열에서 주석, 들여쓰기, 빈 줄만 지운다. 줄 안의 공백은 그대로 둔다:
// 우리 코드가 three 셰이더를 '#include <…>'나 'void main() {' 같은 정확한 문자열로 찾아 바꾼다.
const GLSL =
  /\b(?:gl_[A-Z]\w+|vec[234]|mat[34]|sampler2D|texture2D|smoothstep)\b|#include <\w+>|#ifdef /;

const isGlsl = (s: string): boolean => s.includes('\n') && GLSL.test(s) && !s.includes('</');

// 앞뒤 줄바꿈은 하나로 남긴다: 이어 붙인 문자열에서 #지시문이 앞줄 끝에 달라붙지 않게
export function minifyGlsl(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (c) => (c.startsWith('/*') ? ' ' : ''))
    .replace(/[ \t\r]*\n\s*/g, '\n');
}

interface Node {
  type: string;
  start: number;
  end: number;
  value?: unknown;
  quasis?: { value: { cooked?: string | null } }[];
  expressions?: Node[];
}

const HOLE = '\u0001';
const escapeQuasi = (s: string): string => s.replace(/[\\`]|\$\{/g, '\\$&');

export function minifyGlslInJs(code: string, ast: unknown): string {
  const edits: { start: number; end: number; text: string }[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const v of value) visit(v);
      return;
    }
    if (!value || typeof value !== 'object' || !('type' in value)) return;
    const node = value as Node;
    if (node.type === 'TaggedTemplateExpression') return;
    if (node.type === 'Literal' && typeof node.value === 'string' && isGlsl(node.value)) {
      edits.push({
        start: node.start,
        end: node.end,
        text: JSON.stringify(minifyGlsl(node.value)),
      });
      return;
    }
    if (node.type === 'TemplateLiteral' && node.quasis && node.expressions) {
      const parts = node.quasis.map((q) => q.value.cooked ?? '');
      const joined = parts.join(HOLE);
      const out = isGlsl(joined) ? minifyGlsl(joined).split(HOLE) : [];
      // 주석 안에 ${}가 있으면 구멍 수가 달라진다. 그런 템플릿은 그대로 둔다
      if (out.length === parts.length) {
        let at = node.start;
        out.forEach((text, i) => {
          const next = node.expressions?.[i];
          edits.push({
            start: at,
            end: next ? next.start : node.end,
            text: `${i === 0 ? '`' : '}'}${escapeQuasi(text)}${next ? '${' : '`'}`,
          });
          if (next) at = next.end;
        });
      }
    }
    for (const v of Object.values(node)) visit(v);
  };
  visit(ast);
  let result = '';
  let at = 0;
  for (const e of edits.sort((a, b) => a.start - b.start)) {
    result += code.slice(at, e.start) + e.text;
    at = e.end;
  }
  return result + code.slice(at);
}

export function glslMinify(): Plugin {
  return {
    name: 'hangang-glsl-minify',
    apply: 'build',
    enforce: 'post',
    transform(code, id) {
      if (!/\.[jt]s$/.test(id.split('?')[0] ?? '') || !GLSL.test(code)) return null;
      const out = minifyGlslInJs(code, this.parse(code));
      return out === code ? null : { code: out, map: null };
    },
  };
}
