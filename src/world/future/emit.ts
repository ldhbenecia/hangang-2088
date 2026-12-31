import type { FutureWriter, V3 } from './mesh';
import type { Section, Shape, Volume } from './shape';
import { growSection, riseOf, sectionRing } from './shape';
import { toWorld, type Rect } from './siting';
import { glow, SKIN, type Skin } from './skin';

export type Detail = 'near' | 'far' | 'dist';

const FAR_SEAM = 1.5; // m, 멀리서도 한 픽셀은 남는 발광선 폭
const DIST_SEAM = 2.6;
const NEAR_SEAM = 0.5;
const LEGS = 40; // m, 타워를 받치는 기운 다리가 닿는 높이

// 자료로 된 형태를 삼각형으로 바꾼다. 가까운 것과 먼 것은 같은 윤곽을 쓰므로 바뀔 때 실루엣이 움직이지 않는다
export function emitShape(
  m: FutureWriter,
  shape: Shape,
  frame: Rect & { ground: number },
  detail: Detail,
  above = false, // 멀거나 높은 곳에서 볼 때. 밑면과 땅에 닿는 다리를 빼고 부재를 가늘게 그린다
): void {
  const at = (u: number, y: number, v: number): V3 => {
    const p = toWorld(frame, u, v);
    return [p.x, frame.ground + y, p.z];
  };
  for (const v of shape.volumes) emitVolume(m, v, at, detail, above);
  for (const b of shape.beams) {
    if (b.near && detail !== 'near') continue;
    if (detail === 'dist' || above) {
      if (above && b.a[1] < 0 && b.b[1] < LEGS) continue;
      const lit = b.skin.type === SKIN.glow;
      const long = Math.hypot(b.b[0] - b.a[0], b.b[1] - b.a[1], b.b[2] - b.a[2]) > 9; // 안테나를 빼면 경고등만 떠 보인다
      if (lit || long) m.wire(at(...b.a), at(...b.b), Math.max(lit ? 1.6 : 1.2, b.size), b.skin);
      continue;
    }
    m.beam(at(...b.a), at(...b.b), b.size, b.skin, b.depth ?? b.size);
  }
}

type At = (u: number, y: number, v: number) => V3;

function emitVolume(m: FutureWriter, v: Volume, at: At, detail: Detail, above: boolean): void {
  const round = detail === 'near' ? v.round : Math.min(detail === 'far' ? 2 : 1, v.round);
  const rings = v.secs.map((s) =>
    sectionRing(s, round).map(([u, w]) => at(u, s.y + riseOf(s, u, w), w)),
  );
  const n = rings[0]?.length ?? 0;
  for (let i = 1; i < rings.length; i++) {
    const lo = rings[i - 1] as V3[];
    const hi = rings[i] as V3[];
    let u = v.from ?? 0;
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n;
      const [a, b, c, d] = [lo[k] as V3, lo[j] as V3, hi[j] as V3, hi[k] as V3];
      const len = Math.max(
        Math.hypot(b[0] - a[0], b[2] - a[2]),
        Math.hypot(c[0] - d[0], c[2] - d[2]),
      );
      if (len > 0.02) m.quad(a, b, c, d, v.skin, u, u + len);
      u += len;
    }
  }
  const first = rings[0];
  const last = rings[rings.length - 1];
  if (last) m.cap(last, v.top ?? { ...v.skin, type: 0 });
  if (first && v.under && !above) m.cap(first, v.under, true);
  const width = { near: NEAR_SEAM, far: FAR_SEAM, dist: DIST_SEAM }[detail];
  if (v.seams) {
    const total = (v.round + 1) * 4;
    const line = glow(v.seams.hue, v.seams.power, v.skin.seed);
    for (let k = 0; k < total; k += v.seams.every) {
      for (let i = 1; i < v.secs.length; i++) {
        const a = v.secs[i - 1] as Section;
        const b = v.secs[i] as Section;
        const [p, q] = [edgeAt(a, v.round, k, at, 0.2), edgeAt(b, v.round, k, at, 0.2)];
        if (detail === 'near') m.beam(p, q, width, line);
        else m.wire(p, q, width, line);
      }
    }
  }
  for (const i of v.belts?.at ?? []) {
    const s = v.secs[i];
    if (!s || !v.belts) continue;
    belt(
      m,
      s,
      round,
      at,
      glow(v.belts.hue, v.belts.power, v.skin.seed),
      width,
      i === 0 ? 0.4 : -0.6,
    );
  }
  if (v.ribs && detail !== 'dist') {
    const total = (v.round + 1) * 4;
    for (let k = 0; k < total; k += v.ribs.step) {
      for (let i = 1; i < v.secs.length; i++) {
        const a = v.secs[i - 1] as Section;
        const b = v.secs[i] as Section;
        const turn = i % 2 === 0 ? v.ribs.step : 0;
        const from = edgeAt(a, v.round, k + turn, at, v.ribs.out);
        const to = edgeAt(b, v.round, k + v.ribs.step - turn, at, v.ribs.out);
        if (detail === 'near') m.beam(from, to, v.ribs.size, v.ribs.skin);
        else m.wire(from, to, v.ribs.size, v.ribs.skin);
      }
    }
  }
}

function edgeAt(s: Section, round: number, k: number, at: At, out: number): V3 {
  const ring = sectionRing(growSection(s, out), round);
  const [u, v] = ring[k % ring.length] as [number, number];
  return at(u, s.y + riseOf(s, u, v), v);
}

function belt(
  m: FutureWriter,
  s: Section,
  round: number,
  at: At,
  skin: Skin,
  height: number,
  dy: number,
): void {
  const ring = sectionRing(growSection(s, 0.2), round);
  const base = s.y + dy - height / 2;
  ring.forEach(([u, v], k) => {
    const [u1, v1] = ring[(k + 1) % ring.length] as [number, number];
    if (Math.hypot(u1 - u, v1 - v) < 0.02) return;
    const [y, y1] = [base + riseOf(s, u, v), base + riseOf(s, u1, v1)];
    m.quad(at(u, y, v), at(u1, y1, v1), at(u1, y1 + height, v1), at(u, y + height, v), skin);
  });
}
