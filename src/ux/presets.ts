import {
  LAYOUT,
  buildingContaining,
  isNorthOfRiver,
  raycastBuildings,
  surfaceHeight,
  type BuildingSpec,
  type DistrictZone,
  type Landmark,
  type Layout,
  type Vec3,
} from '../city/layout';
import { VIEW_BLOCK_LIMIT, cameraRing, viewBlocked } from '../core/cameraPoses';
import { CAMERA_LIMITS, cameraPreset, type CameraPreset } from '../core/query';
import {
  BEARING_STEPS,
  cameraFloor,
  frameBuildingClear,
  resolveCollision,
  targetFloor,
} from './collision';
import { DEG, clamp } from '../city/math';
import { SITE } from '../core/site';
import { fitPolar, type Pose } from './motion';
import { poseInLimits, type UxQuery } from './query';

interface RigPreset extends Pose {
  key: number;
  name: string;
  cam: CameraPreset; // 통계 키: 프리셋 이름을 바꿔도 집계가 갈리지 않게
}

type Tuple = readonly [number, number, number];
const v = (a: Tuple): Vec3 => ({ x: a[0], y: a[1], z: a[2] });

export function camPose(name: CameraPreset): Pose {
  const p = cameraPreset(name);
  return { position: v(p.position), target: v(p.target) };
}

function safePose(L: Layout, pose: Pose): Pose {
  const p = { ...pose.position };
  p.y = Math.max(p.y, cameraFloor(p.x, p.z));
  const position = resolveCollision(L, p) ?? p;
  const fitted = fitPolar({ position, target: { ...pose.target } }, CAMERA_LIMITS.maxPolarAngle);
  const t = fitted.target;
  const floor = targetFloor(t.x, t.z);
  if (t.y >= floor) return fitted;
  // 내리면 땅속이라 같은 방향으로 타깃을 당겨 온다.
  const dx = t.x - position.x;
  const dz = t.z - position.z;
  const horiz = Math.hypot(dx, dz);
  const slope = (position.y - t.y) / horiz;
  const reach = Math.max(CAMERA_LIMITS.minDistance, (position.y - floor) / slope);
  const k = Math.min(1, reach / horiz);
  return { position, target: { x: position.x + dx * k, y: floor, z: position.z + dz * k } };
}

// SEOUL.md 6절의 숫자 키 1-8
const SEOUL_PRESETS: readonly [string, CameraPreset][] = [
  ['한강과 용산', 'skyline'],
  ['여의도 상공', 'yeouido'],
  ['남산에서', 'namsan'],
  ['테헤란로', 'teheran'],
  ['성수대교 위', 'seongsu'],
  ['잠실 스카이라인', 'jamsil'],
  ['홍대 골목', 'hongdae'],
  ['북악에서', 'bugak'],
];

// 구역과 랜드마크 시점은 레이캐스트가 많아 모두 구하면 부팅 중 90 ms쯤 걸린다. 버튼에는 이름만 필요하니 자세는 처음 읽을 때 구한다(하나에 12 ms 이하)
function lazyPose<T extends object>(info: T, make: () => Pose): T & Pose {
  let pose: Pose | undefined;
  const get = (): Pose => (pose ??= make());
  return {
    ...info,
    get position() {
      return get().position;
    },
    get target() {
      return get().target;
    },
  };
}

function build(L: Layout): RigPreset[] {
  if (SITE) {
    return SITE.views.map((s, i) => ({ ...s, key: i + 1, cam: 'overview' }));
  }
  return SEOUL_PRESETS.map(([name, cam], i) => ({
    key: i + 1,
    name,
    cam,
    ...safePose(L, camPose(cam)),
  }));
}

export interface DistrictView extends Pose {
  id: string;
  name: string;
  kind: string;
  north: boolean;
  at: { x: number; z: number }; // 구역 중심. 라벨 구역에서는 target과 같은 자리다
}

function districtCenter(L: Layout, zone: DistrictZone): { x: number; z: number } {
  // 다각형 중심은 고립 지역(종로 안 궁궐)에 떨어질 수 있어 구역 건물의 중심을 쓴다.
  const own = L.buildings.filter((b) => b.zoneId === zone.id);
  const pts = own.length >= 3 ? own : zone.polygon;
  let cx = 0;
  let cz = 0;
  for (const q of pts) {
    cx += q.x / pts.length;
    cz += q.z / pts.length;
  }
  if (own.length >= 3) {
    // 둘러싸는 모양의 채움 구역은 평균이 바깥에 떨어져 가장 가까운 건물로 붙인다.
    const mx = cx;
    const mz = cz;
    let bestD = Infinity;
    for (const b of own) {
      const d = Math.hypot(b.x - mx, b.z - mz);
      if (d < bestD) {
        bestD = d;
        cx = b.x;
        cz = b.z;
      }
    }
  }
  return { x: cx, z: cz };
}

function districtView(L: Layout, zone: DistrictZone): DistrictView {
  const at = districtCenter(L, zone);
  const north = isNorthOfRiver(at.x, at.z);
  return lazyPose({ id: zone.id, name: zone.name, kind: zone.kind, north, at }, () =>
    districtPose(L, zone, at.x, at.z, north),
  );
}

function districtPose(L: Layout, zone: DistrictZone, cx: number, cz: number, north: boolean): Pose {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const q of zone.polygon) {
    minX = Math.min(minX, q.x);
    maxX = Math.max(maxX, q.x);
    minZ = Math.min(minZ, q.z);
    maxZ = Math.max(maxZ, q.z);
  }
  let tallest = 0;
  for (const b of L.buildings)
    if (b.zoneId === zone.id) tallest = Math.max(tallest, b.h + b.spireH);
  const size = Math.hypot(maxX - minX, maxZ - minZ);
  const back = clamp(size * 0.55, 260, 1100);
  const ty = surfaceHeight(cx, cz) + tallest / 3;
  const base = north ? 0 : Math.PI; // 강 쪽(남북)에서 구역을 본다
  // 가까운 건물이 화면을 가리면 방위를 돌리고 높이를 올려 본다. 다 막히면 가장 덜 가린 자세
  let best: { pose: Pose; blocked: number } | null = null;
  for (const lift of DISTRICT_LIFTS) {
    for (const step of BEARING_STEPS) {
      const a = base + step * DEG;
      const pose: Pose = {
        position: {
          x: cx + Math.sin(a) * back,
          y: ty + back * 0.55 * lift + tallest * 0.4,
          z: cz + Math.cos(a) * back,
        },
        target: { x: cx, y: ty, z: cz },
      };
      for (let i = 0; i < 20 && !terrainClear(pose); i++) pose.position.y += 40;
      const fitted = safePose(L, pose);
      if (Math.hypot(fitted.position.x, fitted.position.z) > cameraRing()) continue;
      const blocked = viewBlocked(L, fitted, { zoneId: zone.id });
      if (!best || blocked < best.blocked) best = { pose: fitted, blocked };
      if (blocked <= VIEW_BLOCK_LIMIT) break;
    }
    if (best && best.blocked <= VIEW_BLOCK_LIMIT) break;
  }
  return (
    best?.pose ??
    safePose(L, {
      position: { x: cx, y: ty + back, z: cz + back },
      target: { x: cx, y: ty, z: cz },
    })
  );
}

const DISTRICT_LIFTS = [1, 1.5, 2.2, 3] as const;

export function terrainClear({ position: p, target: t }: Pose): boolean {
  for (let i = 1; i < 32; i++) {
    const f = i / 32;
    const y = p.y + (t.y - p.y) * f;
    if (surfaceHeight(p.x + (t.x - p.x) * f, p.z + (t.z - p.z) * f) > y - 3) return false;
  }
  return true;
}

let districtCache: DistrictView[] | null = null;

export const MAJOR_KINDS: ReadonlySet<string> = new Set([
  'megacore',
  'corridor',
  'nightlife',
  'brick',
  'oldtown',
]);

export function districtViews(): readonly DistrictView[] {
  districtCache ??= LAYOUT.districts
    .filter((z) => z.kind !== 'riverside' && !z.id.startsWith('fill'))
    .map((z) => districtView(LAYOUT, z))
    .sort((a, b) => a.at.x - b.at.x);
  return districtCache;
}

export function districtViewById(id: string): DistrictView | undefined {
  return districtViews().find((d) => d.id === id);
}

export interface LandmarkView extends Pose {
  id: string;
  name: string;
  north: boolean;
  buildingId: number | null;
}

// 강 쪽에서 보면 옆면이나 뒷면이 보이는 랜드마크: rotY에 더할 각. 카메라는 방위 b의 (sin b, cos b) 쪽에 선다
const LANDMARK_FRONT: Readonly<Record<string, number>> = {
  'seoul-station': 0, // 역사 정면(+x, 동쪽)
  sungnyemun: Math.PI, // 홍예(문 통로)가 난 긴 면, 세종대로가 있는 북동쪽
};

const FAR = 1000; // m, 방위만 전하는 가상 카메라까지의 거리

function landmarkView(L: Layout, lm: Landmark): LandmarkView {
  const north = isNorthOfRiver(lm.x, lm.z);
  const front = LANDMARK_FRONT[lm.id];
  const bearing = front !== undefined ? lm.rotY + front : north ? 0 : Math.PI;
  const b = lm.buildingId !== null ? L.buildings[lm.buildingId] : undefined;
  return lazyPose({ id: lm.id, name: lm.name, north, buildingId: lm.buildingId }, () =>
    safePose(
      L,
      b
        ? buildingLandmarkPose(L, b, bearing)
        : lm.id === 'gwanghwamun-plaza'
          ? plazaPose(lm)
          : openLandmarkPose(L, lm, bearing),
    ),
  );
}

function buildingLandmarkPose(L: Layout, b: BuildingSpec, bearing: number): Pose {
  const from = {
    x: b.x + Math.sin(bearing) * FAR,
    y: b.baseY + b.h * 0.5 + FAR * Math.tan(30 * DEG),
    z: b.z + Math.cos(bearing) * FAR,
  };
  return frameBuildingClear(L, b, from, true);
}

const MAST_R = 30; // m, 건물 목록에 없는 탑(N서울타워)을 시선이 비껴가야 하는 반경

function mastBlocks(L: Layout, self: Landmark, p: Vec3, q: Vec3): boolean {
  for (const m of L.landmarks) {
    if (m === self || m.kind !== 'mast') continue;
    const dx = q.x - p.x;
    const dz = q.z - p.z;
    const f = clamp(
      ((m.x - p.x) * dx + (m.z - p.z) * dz) / Math.max(dx * dx + dz * dz, 1e-6),
      0,
      1,
    );
    if (Math.hypot(p.x + dx * f - m.x, p.z + dz * f - m.z) > MAST_R) continue;
    if (p.y + (q.y - p.y) * f < surfaceHeight(m.x, m.z) + m.h) return true;
  }
  return false;
}

// 크기가 없는 경복궁은 궁궐 건물들의 범위를 쓴다
function openExtent(L: Layout, lm: Landmark): { x: number; z: number; w: number; d: number } {
  if (lm.w > 0 || lm.d > 0 || lm.kind !== 'palace') return lm;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const b of L.buildings) {
    if (b.tags.palacePart === undefined) continue;
    minX = Math.min(minX, b.x);
    maxX = Math.max(maxX, b.x);
    minZ = Math.min(minZ, b.z);
    maxZ = Math.max(maxZ, b.z);
  }
  if (minX > maxX) return lm;
  return { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2, w: maxX - minX, d: maxZ - minZ };
}

// 광장 남쪽 끝 위에서 북쪽을 본다: 이순신, 세종대왕, 광화문, 북악산이 한 화면에 든다(서쪽에서 보면 남산 자락이 반을 가린다)
function plazaPose(lm: Landmark): Pose {
  const ground = surfaceHeight(lm.x, lm.z);
  return {
    position: { x: lm.x, y: ground + 45, z: lm.z + lm.d / 2 + 15 },
    target: { x: lm.x, y: ground + 5, z: lm.z - lm.d / 2 + 20 },
  };
}

function openLandmarkPose(L: Layout, lm: Landmark, bearing: number): Pose {
  const ext = openExtent(L, lm);
  const span = Math.hypot(ext.w, ext.d);
  const size = Math.max(lm.h, span, 60);
  const back = lm.kind === 'floatingIslands' ? 150 : clamp(size * 1.4 + 120, 220, 900); // 강 위라 가릴 것이 없어 낮은 섬이 작게 보이지 않게 당김
  const ground = surfaceHeight(ext.x, ext.z);
  const ty = ground + lm.h * 0.4;
  const target = { x: ext.x, y: ty, z: ext.z };
  const poses: Pose[] = [];
  for (const lift of [0.5, 1, 1.6]) {
    // 낮은 호수와 궁궐은 둘레 빌딩을 넘겨 내려다본다
    for (const step of BEARING_STEPS) {
      const a = bearing + step * DEG;
      const pose: Pose = {
        position: {
          x: ext.x + Math.sin(a) * back,
          y: ty + back * lift,
          z: ext.z + Math.cos(a) * back,
        },
        target,
      };
      for (let i = 0; i < 20 && !terrainClear(pose); i++) pose.position.y += 40;
      poses.push(pose);
    }
  }
  const own = (id: number): boolean =>
    lm.kind === 'palace' && L.buildings[id]?.tags.palacePart !== undefined;
  const seen = (pose: Pose, sides: boolean): boolean => {
    const p = pose.position;
    if (buildingContaining(L, p.x, p.y, p.z) !== null) return false;
    const pts = [0.15, 0.5, 0.9].map((f) => ({ x: ext.x, y: ground + lm.h * f, z: ext.z }));
    if (sides) {
      const dx = ext.x - p.x;
      const dz = ext.z - p.z;
      const k = (span * 0.35) / Math.max(Math.hypot(dx, dz), 1e-6); // 넓은 곳은 시선과 수직인 양 끝도
      pts.push({ x: ext.x - dz * k, y: ground + lm.h * 0.5, z: ext.z + dx * k });
      pts.push({ x: ext.x + dz * k, y: ground + lm.h * 0.5, z: ext.z - dx * k });
    }
    return pts.every((q) => {
      if (mastBlocks(L, lm, p, q)) return false;
      const hit = raycastBuildings(L, p, { x: q.x - p.x, y: q.y - p.y, z: q.z - p.z });
      return !hit || hit.t >= 1 || hit.id === lm.buildingId || own(hit.id);
    });
  };
  const near = poses.slice(0, BEARING_STEPS.length);
  return (
    near.find((q) => seen(q, true)) ??
    poses.find((q) => seen(q, true)) ??
    near.find((q) => seen(q, false)) ??
    (poses[0] as Pose)
  );
}

let landmarkCache: LandmarkView[] | null = null;

export function landmarkViews(): readonly LandmarkView[] {
  landmarkCache ??= LAYOUT.landmarks
    .map((l) => {
      const b = l.buildingId !== null ? LAYOUT.buildings[l.buildingId] : undefined;
      return { x: (b ?? openExtent(LAYOUT, l)).x, view: landmarkView(LAYOUT, l) };
    })
    .sort((a, b) => a.x - b.x)
    .map((l) => l.view);
  return landmarkCache;
}

export function landmarkViewById(id: string): LandmarkView | undefined {
  return landmarkViews().find((l) => l.id === id);
}

let cache: RigPreset[] | null = null;
export function rigPresets(): readonly RigPreset[] {
  cache ??= build(LAYOUT);
  return cache;
}

export function rigPreset(key: number): RigPreset {
  const list = rigPresets();
  return list[clamp(Math.round(key), 1, list.length) - 1] as RigPreset;
}

export const CINEMATIC_ORDER = [1, 3, 2, 7, 8, 4, 5, 6] as const;

export const DEFAULT_PRESET = 1;

// 이웃 프리셋 사이에 들어 올린 중간점을 넣어 블록을 뚫지 않고 지붕 위로 지나간다.
export function cinematicKeys(presets: readonly Pose[]): { positions: Vec3[]; targets: Vec3[] } {
  const positions: Vec3[] = [];
  const targets: Vec3[] = [];
  presets.forEach((a, i) => {
    const b = presets[(i + 1) % presets.length] as Pose;
    positions.push(a.position);
    targets.push(a.target);
    positions.push({
      x: (a.position.x + b.position.x) / 2,
      y: Math.max(160, Math.max(a.position.y, b.position.y) + 80),
      z: (a.position.z + b.position.z) / 2,
    });
    targets.push({
      x: (a.target.x + b.target.x) / 2,
      y: (a.target.y + b.target.y) / 2,
      z: (a.target.z + b.target.z) / 2,
    });
  });
  return { positions, targets };
}

// 시작 자세: ?pose > ?district > ?cam > ?preset > 기본 프리셋. 하나라도 주어지면 결정적(인트로 돌리 없음).
export function startPose(
  q: Pick<UxQuery, 'pose' | 'district' | 'preset'>,
  cam: CameraPreset | undefined,
): { initial: Pose; deterministic: boolean } {
  // safePose는 타깃을 카메라 쪽으로 내릴 수 있다(예: 바로 위 타깃).
  const pose = q.pose ? safePose(LAYOUT, q.pose) : undefined;
  const custom = pose && poseInLimits(pose) ? pose : undefined;
  const district = q.district ? districtViewById(q.district) : undefined;
  const deterministic =
    custom !== undefined || district !== undefined || cam !== undefined || q.preset !== undefined;
  const initial =
    custom ?? district ?? (cam && !SITE ? camPose(cam) : rigPreset(q.preset ?? DEFAULT_PRESET));
  return { initial, deterministic };
}
