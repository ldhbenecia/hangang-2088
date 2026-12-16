import { DAWN, DAY, NIGHT, SUNSET, paletteSegment, type PaletteKey } from '../core/palette';
import { smoothstep } from '../city/math';

export const SEARCHLIGHT_BEAMS = 3; // 구름 셰이더의 uSpot[3]과 같아야 한다

const SEARCHLIGHT_LEVEL = new Map<PaletteKey, number>([
  [NIGHT, 1],
  [SUNSET, 0.3],
  [DAWN, 0.3],
  [DAY, 0],
]);

export function searchlightLevelAt(timeOfDay: number): number {
  const seg = paletteSegment(timeOfDay);
  const w = smoothstep(0, 1, seg.w);
  const la = SEARCHLIGHT_LEVEL.get(seg.a) ?? 0;
  const lb = SEARCHLIGHT_LEVEL.get(seg.b) ?? 0;
  return la + (lb - la) * w;
}
