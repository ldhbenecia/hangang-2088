import { readFileSync } from 'node:fs';
import { parseSync } from 'vite';
import { describe, expect, it } from 'vitest';
import { assertAudited, dropMethods, unusedMethods } from '../scripts/three-methods';

const drop = (code: string, dead: ReadonlySet<string>): string =>
  dropMethods(code, parseSync('x.js', code).program, dead);

describe('three-methods', () => {
  const code = `class A {
  constructor() { this.used(); }
  used() { return 'viaString'; }
  viaString() {}
  chain() { this.link(); }
  link() {}
  fromSrc() {}
  toString() { return ''; }
  get size() { return 1; }
  [Symbol.iterator]() {}
}`;

  it('src와 three 어디에도 이름이 없는 메서드와 그것만 부르던 메서드를 찾는다', () => {
    expect([...unusedMethods([code], 'a.fromSrc()', 1)].sort()).toEqual(['chain', 'link', 'size']);
    expect(unusedMethods([code], 'a.fromSrc(a.size, a.link)', 1)).toEqual(new Set(['chain']));
  });

  it('다른 클래스가 같은 이름을 쓰면 남긴다', () => {
    expect(unusedMethods([code, 'class B { constructor(a) { a.chain(); } }'], '', 1)).toEqual(
      new Set(['fromSrc', 'size']),
    );
  });

  it('찾은 메서드만 지우고 나머지는 그대로 둔다', () => {
    const out = drop(code, new Set(['chain', 'link', 'size']));
    expect(out).not.toMatch(/chain|link|size/);
    for (const kept of ['constructor', 'used()', 'viaString()', 'toString()', '[Symbol.iterator]'])
      expect(out).toContain(kept);
    expect(parseSync('x.js', out).errors).toEqual([]);
  });

  it('three가 바뀌어 이름만으로 셀 수 없으면 실패한다', () => {
    for (const bad of ['a[ name ]()', 'a[ m ].call( b )', 'a[ m ].apply( b )', 'a[ m ].bind( b )'])
      expect(() => unusedMethods([bad], '', 0), bad).toThrow(/computed name/);
    for (const ok of [
      'list[ i ].call( b )',
      'list[ 0 ]()',
      'iba[ setters[ k ] ]( c )',
      'a.b.call( c )',
    ])
      expect(() => unusedMethods([ok], '', 0), ok).not.toThrow();
    expect(() => unusedMethods([code], '', 100)).toThrow(/three changed/);
  });

  it('감사하지 않은 three 버전이면 실패한다', () => {
    expect(() => assertAudited('0.187.3')).not.toThrow();
    expect(() => assertAudited('0.188.0')).toThrow(/다시 감사하라/);
  });

  it('설치된 three에서 렌더러가 부르는 메서드는 남는다', () => {
    const three = ['three.core.js', 'three.module.js'].map((f) =>
      readFileSync(`node_modules/three/build/${f}`, 'utf8'),
    );
    const dead = unusedMethods(three, '', 500);
    expect(dead.size).toBeGreaterThan(50);
    for (const name of [
      'dispose',
      'copy',
      'clone',
      'updateMatrixWorld',
      'setSize',
      'addEventListener',
    ])
      expect(dead.has(name), name).toBe(false);
  });
});
