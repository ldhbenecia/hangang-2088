import type { BuildingSpec, Side } from '../../city/types';
import { toWorldP, type P2 } from '../shapes';

const NORMAL: Record<Side, P2> = {
  px: { x: 1, z: 0 },
  nx: { x: -1, z: 0 },
  pz: { x: 0, z: 1 },
  nz: { x: 0, z: -1 },
};

interface Front {
  rot: number; // 가상 좌표의 -z가 정면(spec.front)을 향하는 회전
  W: number; // 정면 폭
  D: number; // 깊이
}

export function frontFrame(spec: BuildingSpec): Front {
  const n = NORMAL[spec.front];
  const across = n.x !== 0;
  return {
    rot: spec.rotY + Math.atan2(-n.x, -n.z),
    W: across ? spec.d : spec.w,
    D: across ? spec.w : spec.d,
  };
}

export interface MediaWrap {
  path: P2[]; // 바깥을 보는 순서(시계 방향), 월드 좌표
  y0: number;
  y1: number;
}

// 정면 왼쪽 모서리를 둥글게 감싸는 미디어 파사드. neon이 같은 경로에 화면을 그릴 수 있게 따로 내보낸다
export function coexMediaWrap(spec: BuildingSpec, arc = 6): MediaWrap {
  const { rot, W, D } = frontFrame(spec);
  const P = (x: number, z: number): P2 => toWorldP(spec.x, spec.z, rot, x, z);
  const o = 0.8;
  const r = 7;
  const sw = W * 0.3;
  const sd = D * 0.5;
  const cx = -W / 2 - o + r;
  const cz = -D / 2 - o + r;
  const local: [number, number][] = [[-W / 2 + sw, -D / 2 - o]];
  for (let i = 0; i <= arc; i++) {
    const t = -Math.PI / 2 - (Math.PI / 2) * (i / arc);
    local.push([cx + r * Math.cos(t), cz + r * Math.sin(t)]);
  }
  local.push([-W / 2 - o, -D / 2 + sd]);
  const path = local.map(([x, z]) => P(x, z));
  return { path, y0: spec.baseY + spec.h * 0.16, y1: spec.baseY + spec.h * 0.86 };
}
