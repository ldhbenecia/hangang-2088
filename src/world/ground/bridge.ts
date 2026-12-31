export interface Lane {
  x: readonly number[];
  z: readonly number[];
  y: readonly number[];
  half: number; // m
}

export interface Pier {
  x: number;
  z: number;
  top: number; // m, 상판 윗면
  dx: number; // 다리의 방향
  dz: number;
}

const SPAN = 46; // m, 교각 사이
const MIN_RISE = 4; // m, 상판이 땅에서 이보다 낮으면 세우지 않는다
const MARGIN = 1.6; // m, 밑을 지나는 길의 가장자리에서
const SHIFTS = [0, 5, -5, 10, -10, 15, -15]; // m, 밑의 길을 피해 옮겨 보는 거리

// 밑을 지나는 길 가운데 (x, z)의 교각에 막히는 것이 있는가
function blocks(lanes: readonly Lane[], x: number, z: number, top: number, reach: number): boolean {
  return lanes.some((l) => {
    for (let k = 0; k + 1 < l.x.length; k++) {
      const [ax = 0, az = 0, ay = 0] = [l.x[k], l.z[k], l.y[k]];
      const [dx, dz] = [(l.x[k + 1] ?? 0) - ax, (l.z[k + 1] ?? 0) - az];
      const t = Math.max(
        0,
        Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)),
      );
      if (Math.hypot(x - ax - dx * t, z - az - dz * t) > l.half + reach + MARGIN) continue;
      if (ay + ((l.y[k + 1] ?? 0) - ay) * t < top - 3) return true;
    }
    return false;
  });
}

// 다리 한 도막에 세울 교각. feet는 기둥이 상판 중심에서 옆으로 벗어난 거리다
export function piersOf(
  deck: Lane,
  feet: readonly number[],
  lanes: readonly Lane[],
  groundY: (x: number, z: number) => number,
): Pier[] {
  const at = [0];
  for (let k = 1; k < deck.x.length; k++) {
    const step = Math.hypot(
      (deck.x[k] ?? 0) - (deck.x[k - 1] ?? 0),
      (deck.z[k] ?? 0) - (deck.z[k - 1] ?? 0),
    );
    at.push((at[k - 1] ?? 0) + step);
  }
  const length = at[at.length - 1] ?? 0;
  const place = (s: number): Pier => {
    let k = 0;
    while (k < at.length - 2 && (at[k + 1] ?? 0) < s) k++;
    const len = (at[k + 1] ?? 0) - (at[k] ?? 0) || 1;
    const t = (s - (at[k] ?? 0)) / len;
    const mix = (v: readonly number[]): number => (v[k] ?? 0) + ((v[k + 1] ?? 0) - (v[k] ?? 0)) * t;
    return {
      x: mix(deck.x),
      z: mix(deck.z),
      top: mix(deck.y),
      dx: ((deck.x[k + 1] ?? 0) - (deck.x[k] ?? 0)) / len,
      dz: ((deck.z[k + 1] ?? 0) - (deck.z[k] ?? 0)) / len,
    };
  };
  const out: Pier[] = [];
  const count = Math.round(length / SPAN);
  for (let i = 0; i < count; i++) {
    for (const shift of SHIFTS) {
      const s = ((i + 0.5) * length) / count + shift;
      if (s < 2 || s > length - 2) continue;
      const p = place(s);
      if (p.top - groundY(p.x, p.z) < MIN_RISE) break;
      if (feet.some((f) => blocks(lanes, p.x - p.dz * f, p.z + p.dx * f, p.top, 1))) continue;
      out.push(p);
      break;
    }
  }
  return out;
}
