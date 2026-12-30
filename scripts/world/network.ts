// 길의 높이: 땅 위의 길은 지형을 따르고, 다리와 터널은 이어진 구간마다 양 끝 땅 사이를 잇는다.
export interface NetworkWay {
  nodes: readonly number[];
  layer: number;
  raised: boolean; // 다리나 터널
}
export interface Place {
  x: number;
  z: number;
  ground: number;
}

const CLEARANCE = 6; // m, layer 하나의 높이
const MAX_GRADE = 0.07;
const SWEEPS = 400;

export function solveHeights(
  ways: readonly NetworkWay[],
  places: ReadonlyMap<number, Place>,
): { y: Map<number, number>; raised: Set<number> } {
  const y = new Map<number, number>();
  for (const [id, place] of places) y.set(id, place.ground);
  const grounded = new Set<number>();
  for (const way of ways) if (!way.raised) for (const id of way.nodes) grounded.add(id);

  interface Link {
    to: number;
    length: number;
  }
  const links = new Map<number, Link[]>();
  const lift = new Map<number, number>();
  const connect = (a: number, b: number, length: number) => {
    const list = links.get(a);
    if (list) list.push({ to: b, length });
    else links.set(a, [{ to: b, length }]);
  };
  for (const way of ways) {
    if (!way.raised) continue;
    way.nodes.forEach((b, i) => {
      const height = way.layer * CLEARANCE;
      const known = lift.get(b);
      if (known === undefined || Math.abs(height) > Math.abs(known)) lift.set(b, height);
      const a = way.nodes[i - 1];
      const [pa, pb] = [a === undefined ? undefined : places.get(a), places.get(b)];
      if (a === undefined || !pa || !pb) return;
      const length = Math.max(Math.hypot(pb.x - pa.x, pb.z - pa.z), 0.1);
      connect(a, b, length);
      connect(b, a, length);
    });
  }
  const raised = new Set<number>();
  const seen = new Set<number>();
  for (const start of links.keys()) {
    if (seen.has(start)) continue;
    const members = [start];
    seen.add(start);
    for (const id of members) {
      for (const { to } of links.get(id) ?? []) {
        if (!seen.has(to)) {
          seen.add(to);
          members.push(to);
        }
      }
    }
    const isEnd = (id: number) => grounded.has(id) || links.get(id)?.length === 1;
    const reach = new Map<number, number>();
    const queue = members.filter(isEnd);
    for (const id of queue) reach.set(id, 0);
    for (const id of queue) {
      for (const { to, length } of links.get(id) ?? []) {
        const distance = (reach.get(id) ?? 0) + length;
        if (distance < (reach.get(to) ?? Infinity) - 1e-6) {
          reach.set(to, distance);
          queue.push(to);
        }
      }
    }
    const free = members.filter((id) => !isEnd(id));
    for (let sweep = 0; sweep < SWEEPS; sweep++) {
      let change = 0;
      for (const id of free) {
        let sum = 0;
        let weight = 0;
        for (const { to, length } of links.get(id) ?? []) {
          sum += (y.get(to) ?? 0) / length;
          weight += 1 / length;
        }
        const next = sum / weight;
        change = Math.max(change, Math.abs(next - (y.get(id) ?? 0)));
        y.set(id, next);
      }
      if (change < 0.005) break;
    }
    for (const id of free) {
      raised.add(id);
      const target = lift.get(id) ?? 0;
      const base = y.get(id) ?? 0;
      const ground = places.get(id)?.ground ?? base;
      const offset = Math.min(Math.abs(target), (reach.get(id) ?? Infinity) * MAX_GRADE);
      y.set(id, target < 0 ? Math.min(base, ground) - offset : Math.max(base, ground) + offset);
    }
  }
  return { y, raised };
}
