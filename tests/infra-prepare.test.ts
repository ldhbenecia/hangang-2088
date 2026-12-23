import * as THREE from 'three';
import { expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import type { Ctx, Quality } from '../src/core/types';
import { init, prepare } from '../src/infra/index';

function build(quality: Quality): unknown[] {
  const control = { name: () => control, onChange: () => control };
  const folder = { add: () => control, close: () => undefined, destroy: () => undefined };
  const scene = new THREE.Scene();
  const ctx = {
    LAYOUT,
    scene,
    camera: new THREE.PerspectiveCamera(),
    env: { quality },
    gui: { addFolder: () => folder },
    onQuality: () => () => undefined,
    requestShadowUpdate: () => undefined,
  } as unknown as Ctx; // init이 읽는 것만 채운다
  const city = init(ctx);
  const out: unknown[] = [];
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const g = o.geometry as THREE.BufferGeometry;
    out.push([o.name, g.drawRange, g.boundingSphere, g.index?.array]);
    for (const a of Object.values(g.attributes)) out.push(a.array);
  });
  city.dispose?.();
  return out;
}

it('미리 계산해 두어도 바로 만든 고가, 대교와 같다', () => {
  const plain = build('high');
  prepare(LAYOUT, 'high');
  const early = build('high');
  expect(early.length).toBe(plain.length);
  early.forEach((v, i) => expect(v).toEqual(plain[i]));
});

it('화질이 다르면 미리 계산한 것을 쓰지 않는다', () => {
  const plain = build('ci');
  prepare(LAYOUT, 'high');
  expect(build('ci').length).toBe(plain.length);
});
