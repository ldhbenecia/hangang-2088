import type { FutureModel } from './build';
import type { Shape } from './shape';
import { hueHex } from './skin';

// 물에 비칠 타워의 불빛. 좌표는 세계 기준점에서 잰 m, 높이는 해발이다
export interface FutureBeacon {
  x: number;
  z: number;
  half: number; // 폭의 절반
  base: number;
  top: number;
  color: number; // sRGB hex
}

const WINDOWS = 0xf2a35e; // 발광선이 없는 타워는 창빛으로 비친다

const colorOf = ({ volumes }: Shape): number => {
  const v = volumes.find((q) => q.seams) ?? volumes.find((q) => q.belts);
  const hue = v?.seams?.hue ?? v?.belts?.hue;
  return hue === undefined ? WINDOWS : hueHex(hue);
};
const topOf = ({ volumes }: Shape): number =>
  Math.max(...volumes.flatMap((v) => v.secs.map((s) => s.y)));

export function beaconsOf({ plan, towers, arcs }: FutureModel): FutureBeacon[] {
  const out = plan.towers.map((t, i): FutureBeacon => {
    const shape = towers[i] as Shape;
    const half = Math.min(t.w, t.d) / 2;
    const top = t.ground + topOf(shape);
    return { x: t.x, z: t.z, half, base: t.ground, top, color: colorOf(shape) };
  });
  plan.arcs.forEach((a, i) => {
    const shape = arcs[i] as Shape;
    const color = colorOf(shape);
    const top = a.ground + topOf(shape);
    // 고리, 문, 척추는 속이 비거나 길어서 다리마다 하나씩 낸다
    const solid = a.form === 'terrace' || a.form === 'spire';
    for (const r of solid ? [a] : a.feet)
      out.push({ x: r.x, z: r.z, half: Math.min(r.w, r.d) / 2, base: r.ground, top, color });
  });
  return out;
}
