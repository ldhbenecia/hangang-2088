import type { Rng } from '../core/random';
import type { BuildingSpec } from '../city/layout';
import { coexMediaWrap } from '../buildings/landmarkForms/coexWrap';
import { TOWERS, signForm } from './districtRules';
import { pickCell, signSolid, usable, type Ctx } from './signBase';
import { placeMediaScreen } from './towerSigns';

export const TEHERAN_MEDIA = [0.16, 0.34, 0.6, 0.84]; // 테헤란로를 따라 고정 미디어 벽을 두는 자리(길 길이 비율)
const ANCHOR_REACH = 110; // m, 자리에서 건물 면 중심까지
const ROAD_REACH = 70; // m, 길 중심선에서 면 중심까지
const FACING = 0.8; // 면 법선과 길 쪽 방향의 내적 하한
const BIG_W = 26; // m, 이만큼 넓고 높은 면을 가까운 면보다 먼저 고른다
const BIG_H = 44;

// 시드나 필지 배치가 바뀌어도 테헤란로 자리마다 길을 보는 타워 면에 면 전체 화면을 둔다. 화면을 단 건물 id를 돌려준다
export function placeTeheranMedia(
  c: Ctx,
  lit: readonly BuildingSpec[],
  rng: Rng,
  zone: (b: BuildingSpec) => number,
  mainGap: (x: number, z: number) => number,
): Set<number> {
  const done = new Set<number>();
  const pts = c.L.namedRoads.find((r) => r.id === 'rd-teheran')?.points;
  const a = pts?.[0];
  const e = pts?.at(-1);
  if (!a || !e) return done;
  const dx = e.x - a.x;
  const dz = e.z - a.z;
  const len = Math.hypot(dx, dz) || 1;
  const towers = lit.filter(
    (b) =>
      b.h >= 50 && !b.tags.landmark && (TOWERS.has(signForm(b)) || signForm(b) === 'officeSlab'),
  );
  for (const t of TEHERAN_MEDIA) {
    const px = a.x + dx * t;
    const pz = a.z + dz * t;
    const cands: { b: BuildingSpec; fi: number; d: number; big: boolean }[] = [];
    let covered = false; // 면 전체 화면을 받는 미디어 슬래브가 이미 그 자리를 채운다
    for (const b of towers) {
      if (done.has(b.id)) continue;
      for (const [fi, f] of (c.faces[b.id] ?? []).entries()) {
        const across = ((f.center.x - px) * dz - (f.center.z - pz) * dx) / len; // 길 법선 방향 거리, 부호가 길의 쪽
        const d = Math.hypot(f.center.x - px, f.center.z - pz);
        const facing = (-(f.normal.x * dz - f.normal.z * dx) / len) * Math.sign(across);
        if (f.stack !== 0 || facing < FACING || Math.abs(across) > ROAD_REACH || d > ANCHOR_REACH)
          continue;
        if (b.tags.mediaFace) covered ||= b.tags.mediaFace === f.side && usable(f);
        else cands.push({ b, fi, d, big: f.width >= BIG_W && f.y1 - f.y0 >= BIG_H });
      }
    }
    if (covered) continue;
    cands.sort((p, q) => +q.big - +p.big || p.d - q.d);
    const k = cands.find((k) => placeMediaScreen(c, k.b, rng, zone(k.b), mainGap, k.fi));
    if (k) done.add(k.b.id);
  }
  return done;
}

// 코엑스 모서리 미디어 파사드(buildings가 꺼진 LED 판으로 그린 틀)의 곧은 두 구간에 화면을 켠다
export function placeCoexMedia(
  c: Ctx,
  lit: readonly BuildingSpec[],
  rng: Rng,
  zoneOf: (b: BuildingSpec) => number,
): void {
  const b = lit.find((s) => s.tags.landmark === 'yeongdong-hall'); // buildings가 그린 코엑스에만
  if (!b) return;
  const zone = zoneOf(b);
  const m = coexMediaWrap(b);
  const p = m.path;
  const n = p.length;
  for (const [s, q] of [
    [p[0], p[1]],
    [p[n - 2], p[n - 1]],
  ]) {
    if (!s || !q) continue;
    const dx = q.x - s.x;
    const dz = q.z - s.z;
    const w = Math.hypot(dx, dz) - 1;
    if (w < 8) continue;
    const nx = -dz / (w + 1); // 경로는 바깥을 보는 시계 방향: 진행 방향의 왼쪽이 바깥
    const nz = dx / (w + 1);
    const h = m.y1 - m.y0 - 1;
    const x = (s.x + q.x) / 2 + nx * 0.3;
    const z = (s.z + q.z) / 2 + nz * 0.3;
    const y0 = m.y0 + 0.5;
    const along = Math.abs(nx) > Math.abs(nz);
    c.out.screens.push({
      building: b.id,
      face: -1,
      x,
      y: y0 + h / 2,
      z,
      nx,
      nz,
      w,
      h,
      hue: rng.int(0, 2),
      seed: Math.abs(Math.round(x * 31 + z * 17)) % 1e6,
      cell: pickCell(c, 'line', rng),
      logo: pickCell(c, 'logo', rng),
      zone,
      u0: -w / 2,
      u1: w / 2,
      y0,
      y1: y0 + h,
      vol: signSolid('box', x, z, along ? 0.2 : w / 2, along ? w / 2 : 0.2, 0, y0, y0 + h, b.id),
    });
  }
}
