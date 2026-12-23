import { NEON } from '../core/palette';
import type { SignalDims, SignalSpot } from '../core/types';
import { Kit, METAL, glow, plain } from './streetKit';
import type { NearItem } from './streetNear';

const CASE = plain(0x15181a, 0.6);
const BASE = plain(0x4a4c4c, 0.9);
const STEEL = plain(0x565c60, 0.5);
const YELLOW = plain(0x9a7412, 0.7);

// 원점은 등 바로 아래 노면. 로컬 +x가 기둥 쪽, -z가 등 뒤. 기둥, 팔, 등은 neon/trafficLights.ts가 그린다
function mast(K: Kit, d: SignalDims, walk: boolean): void {
  const { head, out, arm } = d;
  K.box(0, head - 0.5, -0.26, 1, 1.05, 0.3, CASE); // 등 상자. 윗면이 팔에 닿는다
  K.box(0, head + 0.5, -0.02, 1.06, 0.05, 0.74, CASE); // 차양
  K.box(out, -0.2, 0, 0.5, 0.4, 0.5, BASE);
  K.post(out, 0.2, 0, 0.17, 0.12, 0.5, 6, METAL); // 받침
  K.post(out, head + arm - 0.2, 0, 0.14, 0.14, 0.4, 4, STEEL); // 팔 이음
  if (!walk) {
    K.box(out + 0.2, 1.3, 0, 0.22, 0.7, 0.36, STEEL); // 제어함
    return;
  }
  K.box(out, 1, 0.14, 0.14, 0.24, 0.1, YELLOW); // 보행자 단추
  K.quad(
    [out - 0.04, 1.08, 0.195],
    [out + 0.04, 1.08, 0.195],
    [out + 0.04, 1.16, 0.195],
    [out - 0.04, 1.16, 0.195],
    [0, 0, 1],
    glow(NEON.neonTeal.hex, 0.7),
  );
}

export function signalDetails(heads: readonly SignalSpot[], d: SignalDims): NearItem[] {
  return heads.map((h, i) => {
    const spot = { x: h.x, y: h.y - d.head, z: h.z, yaw: Math.atan2(-h.oz, h.ox) };
    return { ...spot, emit: (g) => mast(new Kit(g, spot), d, i % 2 === 0) };
  });
}
