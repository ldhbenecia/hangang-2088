import { toWorld } from '../math';
import type { Landmark, LandmarkId, Place, Vec2 } from '../types';

// 구역보다 좁은 이름난 자리. 랜드마크 바닥에 앞마당 여유(m)를 더한 사각형이고, 앞선 항목이 겹친 자리를 먼저 가진다
const PLACE_RULES: readonly { landmark: LandmarkId; name: string; padW: number; padD: number }[] = [
  { landmark: 'sungnyemun', name: '숭례문', padW: 30, padD: 30 },
  { landmark: 'seoul-station', name: '서울역', padW: 45, padD: 40 },
  { landmark: 'cheongwadae', name: '청와대', padW: 15, padD: 15 },
  { landmark: 'seoul-cityhall', name: '서울시청', padW: 10, padD: 10 },
  { landmark: 'noryangjin-market', name: '노량진수산시장', padW: 20, padD: 20 }, // 하역장
];

export function makePlaces(landmarks: readonly Landmark[]): Place[] {
  const out: Place[] = [];
  for (const rule of PLACE_RULES) {
    const lm = landmarks.find((l) => l.id === rule.landmark);
    if (!lm) continue;
    const hw = lm.w / 2 + rule.padW;
    const hd = lm.d / 2 + rule.padD;
    const poly: Vec2[] = [
      [-hw, -hd],
      [hw, -hd],
      [hw, hd],
      [-hw, hd],
    ].map(([lx = 0, lz = 0]) => {
      const o = toWorld(lx, lz, lm.rotY);
      return { x: lm.x + o.x, z: lm.z + o.z };
    });
    out.push({ id: rule.landmark, name: rule.name, landmark: rule.landmark, poly });
  }
  return out;
}
