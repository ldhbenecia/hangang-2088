import type { Vec3 } from './types';

const ARC_STEPS = 200;

export interface Spline {
  length: number;
  spaced(n: number): Vec3[]; // 길이로 고르게 나눈 n + 1개. 닫힌 곡선이면 첫 점이 끝에 한 번 더 나온다
}

const dist2 = (a: Vec3, b: Vec3): number => {
  const [dx, dy, dz] = [a.x - b.x, a.y - b.y, a.z - b.z];
  return dx * dx + dy * dy + dz * dz;
};

const mirror = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.x - b.x + a.x,
  y: a.y - b.y + a.y,
  z: a.z - b.z + a.z,
});

// three의 CatmullRomCurve3('centripetal')과 비트까지 같은 값을 낸다. 워커 묶음에서 three의 곡선 클래스를 빼려고 따로 둔다
export function spline(points: readonly Vec3[], closed: boolean): Spline {
  const l = points.length;
  const P = (i: number): Vec3 => points[i % l] as Vec3;
  const at = (t: number): Vec3 => {
    const p = (l - (closed ? 0 : 1)) * t;
    let i = Math.floor(p);
    let w = p - i;
    if (closed) i += i > 0 ? 0 : l;
    else if (w === 0 && i === l - 1) {
      i = l - 2;
      w = 1;
    }
    const [p1, p2] = [P(i), P(i + 1)];
    const p0 = closed || i > 0 ? P(i - 1) : mirror(P(0), P(1));
    const p3 = closed || i + 2 < l ? P(i + 2) : mirror(P(l - 1), P(l - 2));
    let d0 = Math.pow(dist2(p0, p1), 0.25);
    let d1 = Math.pow(dist2(p1, p2), 0.25);
    let d2 = Math.pow(dist2(p2, p3), 0.25);
    if (d1 < 1e-4) d1 = 1;
    if (d0 < 1e-4) d0 = d1;
    if (d2 < 1e-4) d2 = d1;
    const f = (k: 'x' | 'y' | 'z'): number => {
      const [a, b, c, d] = [p0[k], p1[k], p2[k], p3[k]];
      const t0 = ((b - a) / d0 - (c - a) / (d0 + d1) + (c - b) / d1) * d1;
      const t1 = ((c - b) / d1 - (d - b) / (d1 + d2) + (d - c) / d2) * d1;
      const w2 = w * w;
      return (
        b + t0 * w + (-3 * b + 3 * c - 2 * t0 - t1) * w2 + (2 * b - 2 * c + t0 + t1) * (w2 * w)
      );
    };
    return { x: f('x'), y: f('y'), z: f('z') };
  };
  const arc = [0];
  let last = at(0);
  let length = 0;
  for (let k = 1; k <= ARC_STEPS; k++) {
    const q = at(k / ARC_STEPS);
    length += Math.sqrt(dist2(q, last));
    arc.push(length);
    last = q;
  }
  const spaced = (n: number): Vec3[] =>
    Array.from({ length: n + 1 }, (_, k) => {
      const want = (k / n) * length;
      let i = 0;
      while (i < ARC_STEPS && (arc[i + 1] as number) <= want) i++;
      const a = arc[i] as number;
      const t = a === want ? i : i + (want - a) / ((arc[i + 1] as number) - a);
      return at(t / ARC_STEPS);
    });
  return { length, spaced };
}
