// 도시 워커가 돌린다(three는 three-lite 별칭)
import { BufferAttribute, type BufferGeometry } from 'three';
import { EDGE_UNIT, QUIET } from './edgeSpan';

const WRAP = 24; // m, 판석(0.6 × 0.3)과 짙은 줄(3)의 공배수

// 변 거리가 없는 보도 조각은 첫 변을 판석 방향으로 삼고, 세계 좌표에서 이어지는 무늬만 준다
function walkSpan(
  at: (i: number) => number,
  edge: ArrayLike<number>,
  lane: Int16Array,
  v: number,
  top: boolean,
): void {
  const o = v * 3;
  const unit = (m: number): number => Math.min(32767, Math.round(m / EDGE_UNIT));
  if (!top || (edge[v * 4] as number) >= 0) {
    for (let k = 0; k < 16; k++) lane[v * 4 + k] = unit(edge[v * 4 + k] as number);
    return;
  }
  const len = Math.hypot(at(o + 3) - at(o), at(o + 5) - at(o + 2)) || 1;
  const ux = (at(o + 3) - at(o)) / len;
  const uz = (at(o + 5) - at(o + 2)) / len;
  const s = [0, 3, 6, 9].map((k) => at(o + k) * ux + at(o + k + 2) * uz);
  const l = [0, 3, 6, 9].map((k) => at(o + k + 2) * ux - at(o + k) * uz);
  const s0 = Math.floor(Math.min(...s) / WRAP) * WRAP;
  const l0 = Math.floor(Math.min(...l) / WRAP) * WRAP;
  for (let k = 0; k < 4; k++) {
    const q = (v + k) * 4;
    lane[q] = unit(QUIET + 10 + (s[k] as number) - s0);
    lane[q + 1] = unit(QUIET + 100);
    lane[q + 2] = unit(QUIET + 10 + (l[k] as number) - l0);
    lane[q + 3] = unit(QUIET + 100);
  }
}

// 바닥 무늬용 정점 속성. 도로와 보도는 네 점짜리 사각형(첫 변이 진행 방향)만 쌓은 메시라 사각형에서 방향과 폭을 되찾는다.
// 도로의 aLane = 방향 x, z(×32767), 가운데에서 옆으로 cm, 반폭 cm. 보도의 aLane = 판의 네 변까지 거리(edgeSpan.ts). 법선을 Int8로 줄여 정점 크기는 그대로다
export function addLanes(geo: BufferGeometry, road: boolean): void {
  const p = geo.getAttribute('position').array;
  const n = geo.getAttribute('normal').array;
  const count = p.length / 3;
  const lane = new Int16Array(count * 4);
  const nrm = new Int8Array(count * 4);
  const at = (i: number): number => p[i] as number;
  const edge = road ? null : geo.getAttribute('edge').array;
  for (let v = 0; v < count; v++)
    for (let k = 0; k < 3; k++) nrm[v * 4 + k] = Math.round((n[v * 3 + k] as number) * 127);
  for (let v = 0; v + 3 < count; v += 4) {
    if (edge) {
      walkSpan(at, edge, lane, v, (n[v * 3 + 1] as number) > 0.5);
      continue;
    }
    const o = v * 3;
    const dx = at(o + 3) - at(o);
    const dz = at(o + 5) - at(o + 2);
    const len = Math.hypot(dx, dz);
    if (len < 1e-3) continue; // 접힌 삼각형은 무늬 없이 둔다
    const ux = dx / len;
    const uz = dz / len;
    const half = ((at(o + 9) - at(o)) * -uz + (at(o + 11) - at(o + 2)) * ux) / 2;
    for (let k = 0; k < 4; k++) {
      const q = (v + k) * 4;
      lane[q] = Math.round(ux * 32767);
      lane[q + 1] = Math.round(uz * 32767);
      lane[q + 2] = Math.round((k < 2 ? -half : half) * 100);
      lane[q + 3] = Math.min(32767, Math.round(Math.abs(half) * 100));
    }
  }
  geo.deleteAttribute('edge');
  geo.setAttribute('normal', new BufferAttribute(nrm, 4, true));
  geo.setAttribute('aLane', new BufferAttribute(lane, 4));
}
