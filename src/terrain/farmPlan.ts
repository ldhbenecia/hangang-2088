import { createRng } from '../core/random';
import { fromField } from './fieldPlan';
import {
  FARM,
  FARM_STRIDE,
  FIELD,
  FIELD_LAMP,
  FIELD_SIZE,
  hasFieldLamp,
  type FieldCells,
} from './greenbeltFormat';

const LANE = 4.4; // m, 필지 낮은 v 쪽 농로와 둑의 폭

// 비닐하우스와 온실은 하우스 필지에, 높은 태양광은 밭에, 농가와 낮은 태양광, 수직 농장은 풀밭 필지에 선다
export function planFarm(
  c: FieldCells,
  height: (x: number, z: number) => number,
  seed = 8806,
): Float32Array {
  const rng = createRng(seed);
  const out: number[] = [];
  let towers = 0;
  for (let j = 0; j < c.h; j++) {
    for (let i = 0; i < c.w; i++) {
      const k = (j * c.w + i) * 4;
      const kind = c.data[k] ?? 0;
      if (kind === FIELD.none || kind === FIELD.pond) continue;
      const u0 = (i - c.w / 2) * FIELD_SIZE[0];
      const v0 = (j - c.h / 2) * FIELD_SIZE[1];
      // half는 물체가 닿는 길이의 절반(m). 양 끝 높이로 기울기를 잰다. 0이면 똑바로 선다
      const put = (id: number, u: number, v: number, turn = 0, halfU = 0, halfV = 0): void => {
        const [x, z] = fromField(u0 + u, v0 + v);
        const [ax, az] = fromField(u0 + u - 5, v0 + v);
        const [bx, bz] = fromField(u0 + u + 5, v0 + v);
        const yaw = Math.atan2(az - bz, bx - ax);
        const [co, si] = [Math.cos(yaw), Math.sin(yaw)];
        const y = (a: number, b: number): number =>
          height(x + co * a + si * b, z + co * b - si * a);
        let at = y(0, 0);
        const slope = (a: number, b: number, half: number): number => {
          if (half === 0) return 0;
          const [lo, hi] = [y(-a, -b), y(a, b)];
          at = Math.min(at, (lo + hi) / 2); // 가운데가 솟은 땅에서 양 끝이 뜨지 않게
          return (hi - lo) / (2 * half);
        };
        const gu = slope(halfU, 0, halfU);
        const gv = slope(0, halfV, halfV);
        out.push(id, x, at, z, yaw + turn, rng.next(), gu, gv);
      };
      const use = (c.data[k + 1] ?? 0) / 256;
      if (kind !== FIELD.meadow && hasFieldLamp(c.data[k + 1] ?? 0))
        put(FARM.post, FIELD_LAMP.u, FIELD_LAMP.v);
      if (kind === FIELD.paddy) continue;
      if (kind === FIELD.dry) {
        if (use < 0.16)
          for (let v = LANE + 9; v < FIELD_SIZE[1] - 5; v += 11) {
            put(FARM.agri, FIELD_SIZE[0] / 2 + 1, v, 0, 46, 0);
          }
        continue;
      }
      if (kind === FIELD.greenhouse && use < 0.42) {
        put(FARM.glass, 56.7, 42, 0, 46, 32);
        continue;
      }
      if (kind === FIELD.greenhouse) {
        const lit = (c.data[k + 2] ?? 0) / 255 >= 0.55;
        for (let n = 0; n < 11; n++) {
          put(lit ? FARM.vaultLit : FARM.vault, 6.18 + n * 9, 41.7, 0, 0, 34);
        }
        continue;
      }
      if (use < 0.42) {
        const flip = rng.next() < 0.5 ? 0 : Math.PI;
        const u = rng.range(18, 34);
        put(rng.next() < 0.5 ? FARM.gable : FARM.flat, u, LANE + 13, flip);
        put(FARM.shed, u + rng.range(20, 26), LANE + 12, flip);
        put(FARM.silo, u + rng.range(35, 39), LANE + 10);
        if (rng.next() < 0.6) put(FARM.gable, u + rng.range(48, 54), LANE + 14, flip);
      } else if (use < 0.84 || towers >= 6) {
        for (let v = LANE + 8; v < FIELD_SIZE[1] - 5; v += 7.5) {
          put(FARM.solar, FIELD_SIZE[0] / 2 + 1, v, 0, 46, 0);
        }
      } else {
        towers++;
        put(FARM.tower, 38, 40);
        put(FARM.tower, 66, 44, Math.PI / 2);
        put(FARM.shed, 90, LANE + 14);
      }
    }
  }
  return new Float32Array(out);
}

export const farmCount = (farm: Float32Array): number => farm.length / FARM_STRIDE;
