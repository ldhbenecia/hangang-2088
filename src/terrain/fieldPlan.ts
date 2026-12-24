import { clamp } from '../city/math';
import { terrainHeight } from '../city/mountains';
import { createRng } from '../core/random';
import { builtDistance } from './beltClear';
import { FIELD, FIELD_AXIS, FIELD_SIZE, FIELD_WARP as W, type FieldCells } from './greenbeltFormat';
import { beltHill, nearRidge, noise2, rimBand } from './shape';

const [CO, SI] = FIELD_AXIS;
const NORM = CO * CO + SI * SI;
const FLAT_POND = 1.5; // m, 필지 네 모서리의 높이 차
const FLAT_PADDY = 4;
const FOOT = 4; // m, 산자락이 이만큼 올라온 곳부터는 농지가 아니다

export function toField(x: number, z: number): [number, number] {
  const b = SI * x + CO * z;
  const u = CO * x - SI * z + W.u * Math.sin(b / W.uLen);
  return [u, b + W.v * Math.sin(u / W.vLen)];
}

export function fromField(u: number, v: number): [number, number] {
  const b = v - W.v * Math.sin(u / W.vLen);
  const a = u - W.u * Math.sin(b / W.uLen);
  return [(CO * a + SI * b) / NORM, (CO * b - SI * a) / NORM];
}

// 필지마다 쓰임을 정한다. land(x, z)는 농지로 쓸 수 있는 정도(0..1)
export function planFields(
  extent: number,
  land: (x: number, z: number) => number,
  seed = 8804,
): FieldCells {
  const halfW = Math.ceil(extent / FIELD_SIZE[0]) + 1;
  const halfH = Math.ceil(extent / FIELD_SIZE[1]) + 1;
  const w = halfW * 2;
  const h = halfH * 2;
  const data = new Uint8Array(w * h * 4);
  const rng = createRng(seed);
  const band = rimBand(nearRidge());
  const far = band.start + (band.end - band.start) * 0.35; // 이 밖은 땅이 안개색에 묻힌다
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const roll = rng.next();
      const k = (j * w + i) * 4;
      data[k + 1] = Math.floor(rng.next() * 256);
      data[k + 2] = Math.floor(rng.next() * 256);
      data[k + 3] = Math.floor(rng.next() * 256);
      const at = (a: number, b: number): [number, number] =>
        fromField((i - halfW + a) * FIELD_SIZE[0], (j - halfH + b) * FIELD_SIZE[1]);
      const [x, z] = at(0.5, 0.5);
      if (Math.hypot(x, z) > far || land(x, z) < 0.35 || builtDistance(x, z) < 70) continue;
      const corners = [at(0, 0), at(1, 0), at(0, 1), at(1, 1)];
      if (corners.some(([a, b]) => land(a, b) < 0.12 || terrainHeight(a, b) > FOOT)) continue;
      const ys = corners.map(([a, b]) => beltHill(a, b) + terrainHeight(a, b));
      const drop = Math.max(...ys) - Math.min(...ys);
      const zone = noise2(x / 420 + 11, z / 420 + 47);
      const farm = noise2(x / 260 + 83, z / 260 + 5);
      let kind: number = zone < 0.68 && drop < FLAT_PADDY ? FIELD.paddy : FIELD.dry;
      if (roll < 0.06 && drop < FLAT_POND) kind = FIELD.pond;
      else if (roll < (farm > 0.55 ? 0.32 : 0.1)) kind = FIELD.greenhouse;
      else if (roll > 0.92) kind = FIELD.meadow;
      data[k] = kind;
    }
  }
  return { w, h, data };
}

export interface FieldSpot {
  kind: number;
  u: number; // m, 필지 안 좌표
  v: number;
}

export function fieldAt(c: FieldCells, x: number, z: number): FieldSpot {
  const [u, v] = toField(x, z);
  const i = Math.floor(u / FIELD_SIZE[0]);
  const j = Math.floor(v / FIELD_SIZE[1]);
  const a = clamp(i + c.w / 2, 0, c.w - 1);
  const b = clamp(j + c.h / 2, 0, c.h - 1);
  return {
    kind: c.data[(b * c.w + a) * 4] ?? 0,
    u: u - i * FIELD_SIZE[0],
    v: v - j * FIELD_SIZE[1],
  };
}

export interface BankTree {
  x: number;
  z: number;
  roll: number;
  s: number;
  shade: number;
}

// 논둑과 밭둑의 나무 줄. 몇 필지에만 있고 군데군데 끊긴다
export function bankTrees(c: FieldCells, seed = 8805): BankTree[] {
  const rng = createRng(seed);
  const out: BankTree[] = [];
  for (let j = 0; j < c.h; j++) {
    for (let i = 0; i < c.w; i++) {
      const kind = c.data[(j * c.w + i) * 4] ?? 0;
      if (kind === FIELD.none || rng.next() > 0.3) continue;
      const along = rng.next() < 0.5;
      const len = FIELD_SIZE[along ? 0 : 1];
      for (let t = 6; t < len - 5; t += rng.range(8, 13)) {
        const roll = rng.next();
        const s = rng.range(0.55, 0.85);
        const shade = rng.next();
        if (rng.next() < 0.28) continue;
        const u = (i - c.w / 2) * FIELD_SIZE[0] + (along ? t : FIELD_SIZE[0] - 0.8);
        const v = (j - c.h / 2) * FIELD_SIZE[1] + (along ? FIELD_SIZE[1] - 0.8 : t);
        const [x, z] = fromField(u, v);
        out.push({ x, z, roll, s, shade });
      }
    }
  }
  return out;
}
