import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { BuildingSpec, Tier } from '../../city/types';
import { GeoBuilder } from '../../buildings/builder';
import { emitPalaceCustom, isCustomForm, palaceBody, palaceForm } from '../../buildings/gyeongbok';
import { emitLandmark } from '../../buildings/landmarks';
import { jongnoTower } from '../../buildings/landmarkForms/jongno-tower';
import { namsanMast } from '../../buildings/landmarkForms/namsan-mast';
import { stationHall } from '../../buildings/landmarkForms/seoul-station';
import { emitNewHall, emitOldHall, NEW_HALL, OLD_HALL } from '../../buildings/seoulCityHall';
import { FACADE } from '../../buildings/facadeTypes';
import { glow, plain, style } from '../../buildings/shapes';
import { SEOUL_COLORS } from '../../buildings/seoul';
import type { Seat } from './fit';
import { emitHeritage, LAYER_OF } from './heritage';
import type { LandmarkSeat } from './table';

const NO_LAYER = 255; // aWall.z. 벽 질감을 입히지 않는다
const HALL = 0x5a2a20;
const STONE = 0x7a766c;
const PORCH = 0xc9bfae;
const WINDOWS = 0xa39886; // 옛 청사 본체의 화강석
const GLASS = 0x3a4a52;
const DOOR = 0xffd6a0;

function specOf(seat: Seat, l: LandmarkSeat): BuildingSpec {
  const { w, d } = seat;
  const plinth = Math.min(2, l.h * 0.15);
  // palaceBody는 지붕을 몸체 위에 더 얹는다. 용마루가 l.h에 오도록 몸체 높이를 거꾸로 셈한다
  const form = l.form.kind === 'palace' ? palaceForm(l.form.id, l.form.part) : null;
  const rise = Math.min(w * 0.42, d * 0.39) * (form === 'main' ? 0.6 : 0.5);
  const storeys = form === 'main' ? 1.6 : form === 'gate' ? 1.4 : 1;
  const eave = plinth + Math.max(2.5, (l.h - plinth - rise) / storeys);
  const tier = (kw: number, kd: number, y0: number, y1: number): Tier => ({
    x: 0,
    z: 0,
    w: w * kw,
    d: d * kd,
    y0,
    y1,
    shape: 'box',
    chamfer: 0,
  });
  return {
    id: 0,
    x: 0,
    z: 0,
    w,
    d,
    h: l.h,
    rotY: 0,
    baseY: 0,
    district: 'palace',
    zoneId: '',
    blockId: 0,
    archetype: 'palaceHall',
    floorH: 4,
    groundFloorH: 4,
    floors: 1,
    tiers: [tier(1, 1, 0, plinth), tier(0.84, 0.78, plinth, eave)],
    spireH: 0,
    front: 'pz',
    seed: 1,
    tags: {
      storefront: false,
      name: l.name,
      ...(l.form.kind === 'palace' ? { palaceId: l.form.id, palacePart: l.form.part } : {}),
    },
  };
}

// 옛 청사의 현관은 실제 폭으로 늘리면 민벽이 되어 창과 기둥과 문을 덧댄다(옛 형태의 치수, m)
function entrance(g: GeoBuilder): void {
  const u = OLD_HALL.u;
  const front = OLD_HALL.v + OLD_HALL.d / 2 + 0.5; // 현관은 몸체보다 앞으로 나와 있다
  const windows = style(FACADE.punched, WINDOWS, {
    cellW: 1.5,
    cellH: 4,
    winW: 0.7,
    winH: 2.6,
    windowY: 0.7,
    seed: 0x5c18,
    lit: 0.7,
  });
  g.box(u, 4.8, front, 9, 8, 0.2, 0, windows);
  for (const k of [-1, 0, 1]) g.box(u + k * 2.4, 0.2, front, 1.2, 3.4, 0.2, 0, glow(DOOR, 0.35));
  for (const k of [-1.5, -0.5, 0.5, 1.5]) {
    g.box(u + k * 2.4, 0, front + 0.5, 0.35, 4.2, 0.7, 0, plain(PORCH, 0.8));
  }
  g.box(u, 4.2, front + 0.5, 8.6, 0.5, 1.4, 0, plain(PORCH, 0.8));
}

// 추녀를 들어 올린 지붕은 처마 전체가 벽보다 떠서, 그 틈을 막는다
function underEaves(g: GeoBuilder, spec: BuildingSpec, form: string): void {
  const [base, hall] = spec.tiers as [Tier, Tier];
  const lift = Math.min(1.3, Math.min(3.2, (base.w - hall.w) / 2 + 1.5) * 0.45);
  const wood = plain(SEOUL_COLORS.wood, 0.9);
  g.box(0, hall.y1, 0, hall.w, lift, hall.d, 0, wood);
  if (form !== 'main' && form !== 'gate') return;
  const k = form === 'main' ? 0.82 : 0.75;
  const y = hall.y1 + (hall.y1 - hall.y0) * (form === 'main' ? 0.6 : 0.4);
  g.box(0, y, 0, hall.w * k, lift, hall.d * k, 0, wood);
}

const oldGlass = (len: number) =>
  style(FACADE.curtain, GLASS, {
    cellW: len / Math.max(1, Math.round(len / 1.8)),
    cellH: 3.9,
    winW: 1.5,
    winH: 2.8,
    seed: 0.4,
    lit: 0.8,
  });

type Native = { u: number; v: number; w: number; d: number };

function shape(l: LandmarkSeat, spec: BuildingSpec): [THREE.BufferGeometry | null, Native | null] {
  const g = new GeoBuilder(0, 0);
  const at = { x: 0, z: 0, rotY: 0 };
  let native: Native | null = null;
  switch (l.form.kind) {
    case 'palace': {
      const form = palaceForm(l.form.id, l.form.part);
      if (isCustomForm(form)) emitPalaceCustom(g, spec, form, 0);
      else {
        const base = spec.tiers[0] as Tier;
        g.box(0, 0, 0, base.w, base.y1, base.d, 0, plain(STONE, 0.9));
        palaceBody(g, spec, form, 0);
        underEaves(g, spec, form);
      }
      break;
    }
    case 'cityGate':
      emitLandmark('sungnyemun', g, spec, () => plain(HALL), plain(SEOUL_COLORS.ridge), 0);
      break;
    case 'station':
      stationHall({ g, spec, wall: () => plain(HALL), roof: plain(HALL), lv: 0 });
      break;
    case 'ringTower': {
      const glass = style(FACADE.curtain, GLASS, {
        cellW: 1.5,
        cellH: 3.9,
        winW: 1.35,
        winH: 2.9,
        seed: 0x33,
        lit: 0.7,
      });
      jongnoTower(g, spec, () => glass, plain(STONE), 0);
      const side = Math.min(spec.w, spec.d) * 0.96;
      native = { u: 0, v: 0, w: side, d: side };
      break;
    }
    case 'mast':
      namsanMast(g, 0, 0, 0, l.h, 0);
      break;
    case 'newHall':
      emitNewHall(g, at);
      native = NEW_HALL;
      break;
    case 'oldHall':
      emitOldHall(g, at);
      entrance(g);
      native = OLD_HALL;
      break;
    case 'old': {
      const k = l.form.scale ?? 1;
      const small = { ...spec, w: spec.w / k, d: spec.d / k };
      emitLandmark(l.form.id, g, small, (len) => oldGlass(len), plain(STONE), 0);
      native = k === 1 ? null : { u: 0, v: 0, w: small.w, d: small.d };
      break;
    }
    default:
      emitHeritage(l.form.kind, g, spec.w, spec.d, spec.h);
  }
  const geo = g.build();
  geo?.computeBoundingBox();
  return [geo, native];
}

const BRIGHT = 0.4; // 선형 밝기. 옛 형태의 흰 돌은 새 세계의 묵은 벽 곁에서 낮에 하얗게 뜬다

function soften(g: THREE.BufferGeometry, tone: number): void {
  const [color, info] = [g.getAttribute('color'), g.getAttribute('aInfo')];
  for (let i = 0; i < color.count; i++) {
    if (Math.floor(info.getX(i) / 2) === FACADE.emissive && info.getW(i) >= 0) continue; // 음수는 조명을 받는 벽
    const [r, gr, b] = [color.getX(i), color.getY(i), color.getZ(i)];
    const k = tone * (BRIGHT / Math.max(r, gr, b, BRIGHT));
    if (k < 1) color.setXYZ(i, r * k, gr * k, b * k);
  }
}

// 색으로 벽 질감을 고른다. 옛 형태의 색은 표에 없어 질감 없이 남는다
function layersOf(g: THREE.BufferGeometry): Uint8Array {
  const [color, info] = [g.getAttribute('color'), g.getAttribute('aInfo')];
  const byte = (v: number): number => Math.round(v * 255);
  const out = new Uint8Array(color.count).fill(NO_LAYER);
  for (let i = 0; i < out.length; i++) {
    // 조명을 받는 면은 면 좌표가 높이라 질감이 가로로 늘어진다
    if (Math.floor(info.getX(i) / 2) === FACADE.emissive) continue;
    const hex = (byte(color.getX(i)) << 16) | (byte(color.getY(i)) << 8) | byte(color.getZ(i));
    out[i] = LAYER_OF.get(hex) ?? NO_LAYER;
  }
  return out;
}

const topOf = (g: THREE.BufferGeometry): number => g.boundingBox?.max.y ?? 1;

// 옛 형태를 원점에 만든다. 치수를 받는 형태는 실제 폭과 깊이로 짓고, 치수가 고정된 시청만 배율로 맞춘다
export function landmarkMesh(
  l: LandmarkSeat,
  seat: Seat,
  y: number,
  material: THREE.Material,
): THREE.Mesh | null {
  const spec = specOf(seat, l);
  let [geo, native] = shape(l, spec);
  if (!geo) return null;
  // spec.h가 용마루 높이가 아닌 형태(경회루)는 눌리지 않게 높이를 고쳐 다시 짓는다
  let h = l.h;
  for (let k = 0; k < 5 && !native && Math.abs(topOf(geo) / l.h - 1) > 0.03; k++) {
    h = Math.max(l.h * 0.3, h + l.h - topOf(geo));
    geo.dispose();
    [geo, native] = shape(l, { ...spec, h });
    if (!geo) return null;
  }
  const layers = layersOf(geo);
  soften(geo, l.tone ?? 1);
  const position = geo.getAttribute('position');
  const wall = new Uint8Array(position.count * 4);
  for (let i = 0; i < position.count; i++) {
    wall[i * 4] = Math.min(255, Math.max(0, Math.round(position.getY(i) * 4))); // 땅에서 잰 높이, 0.25 m 단위
    wall[i * 4 + 2] = layers[i] as number;
  }
  geo.setAttribute('aWall', new THREE.BufferAttribute(wall, 4));
  const mesh = new THREE.Mesh(geo, material);
  mesh.scale.y = l.h / topOf(geo);
  if (native) {
    geo.translate(-native.u, 0, -native.v);
    mesh.scale.x = seat.w / native.w;
    mesh.scale.z = seat.d / native.d;
  }
  geo.computeBoundingSphere();
  mesh.name = l.name;
  mesh.position.set(seat.x, y, seat.z);
  mesh.rotation.y = seat.rotY;
  return mesh;
}

// 타일의 랜드마크를 드로콜 하나로 묶는다. 원래 지오메트리는 해제한다
export function mergeLandmarks(
  meshes: readonly THREE.Mesh[],
  material: THREE.Material,
): THREE.Mesh {
  const parts = meshes.map((m) => {
    m.updateMatrix();
    return m.geometry.applyMatrix4(m.matrix);
  });
  const geo = mergeGeometries(parts);
  // mergeGeometries는 반정밀도 속성을 정수 속성으로 바꿔 창과 조명 값이 깨진다
  for (const name of ['aWin', 'aInfo']) {
    const { array, itemSize } = geo.getAttribute(name);
    geo.setAttribute(name, new THREE.Float16BufferAttribute(array as Uint16Array, itemSize));
  }
  for (const g of parts) g.dispose();
  geo.computeBoundingSphere();
  return new THREE.Mesh(geo, material);
}
