export const RIBBON_WIDTH = 5; // m

interface RibbonData {
  position: Float32Array;
  uv: Float32Array; // x: 가로 -1..1, y: 길이 방향 누적 거리(m)
  index: Uint32Array;
}

// 비행 항로 중심선(y 무시)을 높이 y의 수평 띠로. 닫힌 길은 끝을 첫 점에 잇는다(이미 이어져 있으면 그대로)
export function ribbonData(
  points: readonly { x: number; z: number }[],
  closed: boolean,
  y: number,
  width = RIBBON_WIDTH,
): RibbonData {
  const first = points[0];
  const last = points[points.length - 1];
  const open = !!first && !!last && Math.hypot(first.x - last.x, first.z - last.z) > 1e-3;
  const pts = closed && open && points.length > 2 ? [...points, first] : [...points];
  const n = pts.length;
  const position = new Float32Array(n * 2 * 3);
  const uv = new Float32Array(n * 2 * 2);
  const index = new Uint32Array(Math.max(0, n - 1) * 6);
  let dist = 0;
  for (let i = 0; i < n; i++) {
    const p = pts[i] as { x: number; z: number };
    const prev = pts[Math.max(0, i - 1)] ?? p;
    const next = pts[Math.min(n - 1, i + 1)] ?? p;
    let dx = next.x - prev.x;
    let dz = next.z - prev.z;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;
    if (i > 0) dist += Math.hypot(p.x - prev.x, p.z - prev.z);
    for (let s = 0; s < 2; s++) {
      const side = s === 0 ? -1 : 1;
      const k = i * 2 + s;
      position[k * 3] = p.x - dz * side * (width / 2);
      position[k * 3 + 1] = y;
      position[k * 3 + 2] = p.z + dx * side * (width / 2);
      uv[k * 2] = side;
      uv[k * 2 + 1] = dist;
    }
  }
  for (let i = 0; i < n - 1; i++) {
    const a = i * 2;
    index.set([a, a + 2, a + 1, a + 1, a + 2, a + 3], i * 6);
  }
  return { position, uv, index };
}
