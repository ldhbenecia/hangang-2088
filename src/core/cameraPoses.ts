import {
  CITY,
  LAYOUT,
  buildingContaining,
  buildingsAhead,
  raycastBuildings,
  riverWidthAt,
  surfaceHeight,
  type DistrictZone,
  type LandmarkId,
  type Layout,
  type Road,
  type Vec2,
} from '../city/layout';
import { DEG, closestSegmentT, pointSegmentDistance } from '../city/math';

type Tuple = readonly [number, number, number];

export interface CameraPose {
  readonly position: Tuple;
  readonly target: Tuple;
}
type Pose = CameraPose;

const TOPDOWN_Y = Math.max(CITY.extentX, CITY.extentZ) / 2 + 700;
const POLAR_MARGIN = 0.01; // rad, 모든 프리셋이 maxPolarAngle 아래로 두는 여유(ux fitPolar와 공유)

export const CAMERA_FOV = 55;
const FIT_DISTANCE = Math.ceil(
  (Math.hypot(CITY.extentX, CITY.extentZ) / 2 / Math.sin(((CAMERA_FOV / 2) * Math.PI) / 180)) * 1.1,
);
// main.ts가 OrbitControls에 거는 한계. 프리셋이 벗어나면 첫 프레임의 controls.update()가 카메라를 말없이 옮긴다
export const CAMERA_LIMITS = {
  minDistance: 20,
  maxDistance: Math.max(FIT_DISTANCE, TOPDOWN_Y + 700),
  maxPolarAngle: Math.PI * 0.495,
} as const;

// LAYOUT을 읽는 값은 처음 쓸 때 계산한다: 부팅 중 앱 모듈은 레이아웃이 워커에서 만들어지는 동안 평가된다
export function cameraRing(): number {
  return Math.min(...LAYOUT.ridges.map((r) => r.radius)) - 150;
}

export function cameraFar(): number {
  return CAMERA_LIMITS.maxDistance + Math.max(...LAYOUT.ridges.map((r) => r.radius)) + 500;
}

export interface StreetAnchor {
  kind: string;
  name: string;
  want: Vec2;
}

const HONGDAE_CROSSING: Vec2 = { x: -1203, z: -649 }; // 가게와 횡단보도가 한눈에 들어오는 네거리 모퉁이

export function streetAnchors(
  zones: readonly Pick<DistrictZone, 'kind' | 'name' | 'origin'>[],
): StreetAnchor[] {
  const out: StreetAnchor[] = [];
  const night = zones.find((z) => z.kind === 'nightlife');
  if (night) out.push({ kind: 'nightlife', name: night.name, want: HONGDAE_CROSSING });
  const sangga = zones.find((z) => z.kind === 'sangga');
  if (sangga) out.push({ kind: 'sangga', name: sangga.name, want: { x: -760, z: -360 } });
  return out;
}

function streetLook(road: Road, t: number, reverse: boolean, side: 1 | -1, shift = 0): Pose {
  const from = reverse ? road.b : road.a;
  const to = reverse ? road.a : road.b;
  const len = Math.hypot(to.x - from.x, to.z - from.z);
  const ux = (to.x - from.x) / len;
  const uz = (to.z - from.z) / len;
  const s = Math.max(20, Math.min((reverse ? 1 - t : t) * len + shift, len - 160));
  const off = (road.width / 2 + STREET_CURB) * side; // 차로 밖 인도 위: 차량이 카메라를 뚫고 지나가지 않게
  const px = from.x + ux * s - uz * off;
  const pz = from.z + uz * s + ux * off;
  const tx = px + ux * STREET_LOOK + uz * off * 2; // 건너편 연석 쪽을 본다: 나란히 보면 바로 옆 건물 벽이 화면 절반을 가린다
  const tz = pz + uz * STREET_LOOK - ux * off * 2;
  return {
    position: [px, surfaceHeight(px, pz) + STREET_EYE, pz],
    target: [tx, surfaceHeight(tx, tz) + STREET_TARGET_Y, tz],
  };
}

export function onCarriageway(x: number, z: number): boolean {
  return LAYOUT.roads.some(
    (r) =>
      (r.kind === 'street' || r.kind === 'arterial') &&
      pointSegmentDistance({ x, z }, r.a, r.b) < r.width / 2,
  );
}

// 홍대 배너(길 위 6~9 m)와 줄 전구(4.8~6.2 m, 처짐 포함) 아래에서 올려다보는 높이
const STREET_EYE = 3.5; // m
const HONGDAE_LIFT = 4.5; // m, 횡단 대기 군중과 노점 지붕 위로 올려 본다
const STREET_LOOK = 60; // m, 이 거리에서 maxPolarAngle 여유를 지키려면 타깃이 눈보다 1.6 m 넘게 낮아야 해 비탈길이 탈락하지 않게 짧게 둔다
const STREET_TARGET_Y = 0.5; // m
const STREET_CURB = 0.6; // m, 연석 바깥으로 비켜 선 거리

export function streetFrontage({ position: p, target: t }: Pose): number {
  const dx = t[0] - p[0];
  const dz = t[2] - p[2];
  const len = Math.hypot(dx, dz);
  if (len < 1) return 0;
  const ux = dx / len;
  const uz = dz / len;
  let left = 0;
  let right = 0;
  for (const b of LAYOUT.buildings) {
    const rx = b.x - p[0];
    const rz = b.z - p[2];
    const along = rx * ux + rz * uz;
    if (along < 10 || along > 140) continue;
    const across = rx * uz - rz * ux;
    if (Math.abs(across) > 30) continue;
    if (across > 0) right++;
    else left++;
  }
  return Math.min(left, right);
}

const MIN_DROP = Math.tan(Math.PI / 2 - CAMERA_LIMITS.maxPolarAngle + POLAR_MARGIN);

const STREET_CLEAR = 3; // m, 눈높이에서 건물 벽까지 띄울 거리(ux 충돌 여백과 같은 값)

function standClear(p: Tuple): boolean {
  if (onCarriageway(p[0], p[2])) return false;
  for (const dy of [-1, 0, 1]) {
    if (buildingContaining(LAYOUT, p[0], p[1] + dy, p[2]) !== null) return false;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      for (const r of [STREET_CLEAR / 2, STREET_CLEAR + 0.2]) {
        const x = p[0] + Math.cos(a) * r;
        const z = p[2] + Math.sin(a) * r;
        if (buildingContaining(LAYOUT, x, p[1] + dy, z) !== null) return false;
      }
    }
  }
  return true;
}

function streetViewClear({ position: p, target: t }: Pose, strict = true): boolean {
  if (!standClear(p)) return false;
  if (p[1] - t[1] < Math.hypot(t[0] - p[0], t[2] - p[2]) * MIN_DROP) return false;
  if (!strict) return terrainClear(p, t);
  if (Math.abs(p[1] - STREET_EYE - (t[1] - STREET_TARGET_Y)) > 4) return false;
  const dx = t[0] - p[0];
  const dz = t[2] - p[2];
  const len = Math.hypot(dx, dz);
  for (let d = 4; d <= 80; d += 4) {
    const x = p[0] + (dx / len) * d;
    const z = p[2] + (dz / len) * d;
    const ground = surfaceHeight(x, z);
    if (Math.abs(ground - (p[1] - STREET_EYE)) > 2 || ground > 0.3) return false;
    for (let y = ground + 1; y < p[1]; y += 2) {
      if (buildingContaining(LAYOUT, x, y, z) !== null) return false;
    }
  }
  return terrainClear(p, t);
}

function terrainClear(p: Tuple, t: Tuple): boolean {
  for (let i = 1; i < 20; i++) {
    const f = i / 20;
    const y = p[1] + (t[1] - p[1]) * f;
    if (surfaceHeight(p[0] + (t[0] - p[0]) * f, p[2] + (t[2] - p[2]) * f) > y - 0.5) return false;
  }
  return true;
}

export function streetPose(roads: readonly Road[], anchor: StreetAnchor): Pose | null {
  const { want } = anchor;
  const candidates: { road: Road; t: number; d: number }[] = [];
  for (const road of roads) {
    if (road.district !== anchor.kind || road.kind !== 'street') continue;
    if (Math.hypot(road.b.x - road.a.x, road.b.z - road.a.z) <= 200) continue; // 앞으로 160 m 이상 보이게
    const t = closestSegmentT(want, road.a, road.b);
    candidates.push({ road, t, d: pointSegmentDistance(want, road.a, road.b) });
  }
  candidates.sort((x, y) => x.d - y.d);
  const near = (q: Pose): boolean =>
    Math.hypot(q.position[0] - want.x, q.position[2] - want.z) < STREET_REACH;
  // 길을 따라 밀어 보며 연석 밖에 설 빈자리를 찾고, 양쪽 건물이 가장 많이 늘어선 곳을 고른다(같으면 앵커 쪽)
  let best: { pose: Pose; score: number } | null = null;
  for (const shift of STREET_SHIFTS) {
    for (const { road, t } of candidates.slice(0, 8)) {
      for (const reverse of [false, true]) {
        for (const side of [1, -1] as const) {
          const pose = streetLook(road, t, reverse, side, shift);
          if (!near(pose) || !streetViewClear(pose)) continue;
          const score = streetFrontage(pose);
          if (!best || score > best.score) best = { pose, score };
        }
      }
    }
  }
  if (best) return best.pose;
  for (const { road, t } of candidates) {
    for (const reverse of [false, true]) {
      for (const side of [1, -1] as const) {
        const pose = streetLook(road, t, reverse, side);
        if (streetViewClear(pose, false)) return pose;
      }
    }
  }
  return null;
}

const STREET_REACH = 60; // m, 도로 배치가 바뀌어도 다른 네거리로 옮겨 가지 않게
const STREET_SHIFTS = [0, ...[10, 20, 30, 40, 60, 80, 100, 120].flatMap((d) => [d, -d])]; // m

function findStreet(): { pose: Pose; anchor: StreetAnchor } | null {
  for (const anchor of streetAnchors(LAYOUT.districts)) {
    const pose = streetPose(LAYOUT.roads, anchor);
    if (pose) return { pose, anchor };
  }
  return null;
}

let streetCache: { pose: Pose; anchor: StreetAnchor } | null | undefined;

export function streetPreset(): { pose: Pose; anchor: StreetAnchor } | null {
  if (streetCache === undefined) streetCache = findStreet();
  return streetCache;
}

const lifted = (x: number, y: number, z: number, clear: number): [number, number, number] => [
  x,
  Math.max(y, surfaceHeight(x, z) + clear),
  z,
];

function levelFit(pose: Pose): Pose {
  const [px, py, pz] = pose.position;
  const [tx, ty, tz] = pose.target;
  const horiz = Math.hypot(tx - px, tz - pz);
  const maxY = py - horiz * MIN_DROP;
  return ty <= maxY ? pose : { position: pose.position, target: [tx, maxY, tz] };
}

const pose = (p: Tuple, t: Tuple): Pose =>
  levelFit({
    position: lifted(p[0], p[1], p[2], 5),
    target: lifted(t[0], t[1], t[2], 1),
  });

const landmark = (id: LandmarkId): Vec2 => {
  const l = LAYOUT.landmarks.find((m) => m.id === id);
  if (!l) throw new Error(`layout has no landmark ${id}`);
  return { x: l.x, z: l.z };
};

const mountain = (id: string): Vec2 => {
  const m = LAYOUT.mountains.find((q) => q.id === id);
  if (!m) throw new Error(`layout has no mountain ${id}`);
  return m.peak;
};

const bridge = (id: string): (typeof LAYOUT.bridges)[number] => {
  const br = LAYOUT.bridges.find((q) => q.id === id);
  if (!br) throw new Error(`layout has no bridge ${id}`);
  return br;
};

const VIEW_ROWS = [-0.9, -0.6, -0.3, 0, 0.3, 0.6, 0.9] as const; // NDC y
const VIEW_COLS = [-0.9, -0.6, -0.3, 0, 0.3, 0.6, 0.9] as const;
const VIEW_NEAR = 0.45; // 대상까지 거리 중 이만큼 안쪽에서 막히면 가림으로 센다
const VIEW_FOREIGN = 0.9; // 다른 구역 건물은 이만큼 안쪽까지 가림으로 센다(이웃 구역 탑이 화면 한쪽을 덮는 것)

type Xyz = { readonly x: number; readonly y: number; readonly z: number };

// 화면 전체 격자로 쏜 시선 중, 대상까지 거리의 VIEW_NEAR 안에서 건물에 먼저 닿는 비율

export function viewBlocked(
  L: Layout,
  pose: { readonly position: Xyz; readonly target: Xyz },
  opts: { zoneId?: string; near?: number } = {}, // near: 이 거리(m) 안의 건물만 센다(대상까지 거리 비율 대신)
): number {
  const { zoneId, near } = opts;
  const p = pose.position;
  const t = pose.target;
  const fx = t.x - p.x;
  const fy = t.y - p.y;
  const fz = t.z - p.z;
  const fl = Math.hypot(fx, fy, fz);
  const horiz = Math.hypot(fx, fz);
  if (fl < 1e-6 || horiz < 1e-6) return 0;
  const f = { x: fx / fl, y: fy / fl, z: fz / fl };
  const r = { x: -fz / horiz, y: 0, z: fx / horiz };
  const u = { x: r.y * f.z - r.z * f.y, y: r.z * f.x - r.x * f.z, z: r.x * f.y - r.y * f.x };
  const ty = Math.tan((CAMERA_FOV / 2) * DEG);
  const tx = ty * (16 / 9);
  let blocked = 0;
  const ahead = buildingsAhead(L, p, f, near ?? fl * Math.max(VIEW_FOREIGN, VIEW_NEAR));
  for (const ny of VIEW_ROWS) {
    for (const nx of VIEW_COLS) {
      const d = {
        x: f.x + r.x * nx * tx + u.x * ny * ty,
        y: f.y + r.y * nx * tx + u.y * ny * ty,
        z: f.z + r.z * nx * tx + u.z * ny * ty,
      };
      const hit = raycastBuildings(L, p, d, ahead);
      if (!hit) continue;
      const at = hit.t * Math.hypot(d.x, d.y, d.z);
      const foreign = zoneId !== undefined && L.buildings[hit.id]?.zoneId !== zoneId;
      const reach = near ?? fl * (foreign ? VIEW_FOREIGN : VIEW_NEAR);
      if (at < reach) blocked++;
    }
  }
  return blocked / (VIEW_ROWS.length * VIEW_COLS.length);
}

export const VIEW_BLOCK_LIMIT = 0.04; // 화면 격자 중 가까운 건물에 막혀도 되는 비율
export const PRESET_NEAR = 250; // m, 높은 프리셋에서 이보다 가까운 건물이 화면을 덮으면 가림이다(멀리 선 타워 숲은 피사체)

// 남산 송신탑 곁에서 용산 국제업무지구, 한강 굽이, 여의도를 내려다본다. 용산 타워(최고 600 m)가 200 m 앞이라
// 그보다 낮으면 벽만 보여, 가까운 타워 꼭대기보다 높이 떠서 내려다본다
function namsanPose(mast: Vec2, look: Tuple): Pose {
  let top = 0;
  for (const b of LAYOUT.buildings) {
    if (Math.hypot(b.x - mast.x, b.z - mast.z) < NAMSAN_NEAR)
      top = Math.max(top, b.baseY + b.h + b.spireH);
  }
  const x = mast.x + 26;
  const z = mast.z + 29;
  return pose([x, Math.max(surfaceHeight(x, z) + 80, top + NAMSAN_ABOVE), z], look);
}
const NAMSAN_NEAR = 450; // m, 송신탑에서 이 안의 건물 꼭대기를 넘는다
const NAMSAN_ABOVE = 70; // m

export function nearBlockers({ position: p, target: t }: Pose): number {
  const dx = t[0] - p[0];
  const dz = t[2] - p[2];
  const len = Math.hypot(dx, dz);
  if (len < 1) return Infinity;
  const ux = dx / len;
  const uz = dz / len;
  const cos = Math.cos((40 * Math.PI) / 180);
  let n = 0;
  for (const s of LAYOUT.slots) {
    if (s.kind !== 'tree') continue;
    const rx = s.x - p[0];
    const rz = s.z - p[2];
    const d = Math.hypot(rx, rz);
    if (d < 60 && d > 0 && (rx * ux + rz * uz) / d > cos) n++;
  }
  for (let i = 1; i <= 12; i++) {
    const f = Math.min(1, (i * 5) / len);
    const y = p[1] + (t[1] - p[1]) * f;
    if (buildingContaining(LAYOUT, p[0] + dx * f, y, p[2] + dz * f) !== null) n++;
  }
  return n;
}

function roadPose(id: string): Pose {
  const r = LAYOUT.namedRoads.find((n) => n.id === id);
  const a = r?.points[0];
  const b = r?.points[1];
  const len = a && b ? Math.hypot(b.x - a.x, b.z - a.z) : 0;
  if (!a || !b || len < 1) throw new Error(`layout has no usable road ${id}`);
  const ux = (b.x - a.x) / len;
  const uz = (b.z - a.z) / len;
  const at = (f: number): Pose => {
    const px = a.x + ux * len * f;
    const pz = a.z + uz * len * f;
    const tx = px + ux * 250;
    const tz = pz + uz * 250;
    return levelFit({
      position: [px, surfaceHeight(px, pz) + 9, pz],
      target: [tx, surfaceHeight(tx, tz) + 3, tz],
    });
  };
  for (let f = 0.08; f < 0.4; f += 0.01) {
    const p = at(f);
    if (nearBlockers(p) === 0) return p;
  }
  return at(0.08);
}

function pivotNear(view: Pose, near: Vec2): Pose {
  const [px, py, pz] = view.position;
  const [tx, ty, tz] = view.target;
  const dx = tx - px;
  const dz = tz - pz;
  const h2 = Math.max(dx * dx + dz * dz, 1e-6);
  const f = Math.min(1, Math.max(0.05, ((near.x - px) * dx + (near.z - pz) * dz) / h2));
  return { position: view.position, target: [px + dx * f, py + (ty - py) * f, pz + dz * f] };
}

const TOP_SLOPE = Math.tan(((CAMERA_FOV / 2 - 3) * Math.PI) / 180 - Math.atan(MIN_DROP));

function heroInSight(
  e: Tuple,
  hero: { x: number; z: number; h: number; id: number | null },
): boolean {
  for (let i = 1; i < 40; i++) {
    const f = i / 40;
    const x = e[0] + (hero.x - e[0]) * f;
    const z = e[2] + (hero.z - e[2]) * f;
    const y = e[1] + (hero.h * 0.5 - e[1]) * f;
    const id = buildingContaining(LAYOUT, x, y, z);
    if (id !== null && id !== hero.id) return false;
  }
  return true;
}

function overWaterView(id: LandmarkId, near: Vec2, eye: number, fallback: Pose): Pose {
  const l = LAYOUT.landmarks.find((m) => m.id === id);
  if (!l) throw new Error(`layout has no landmark ${id}`);
  const need = (l.h - eye) / TOP_SLOPE;
  const pts = LAYOUT.river.samples;
  let best: { e: Tuple; d: number } | null = null;
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1] as Vec2;
    const c = pts[i] as Vec2;
    const b = pts[i + 1] as Vec2;
    const tl = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const nx = -(b.z - a.z) / tl;
    const nz = (b.x - a.x) / tl;
    const w = riverWidthAt(c.x);
    for (const k of [-0.3, -0.15, 0, 0.15, 0.3]) {
      const x = c.x + nx * w * k;
      const z = c.z + nz * w * k;
      const d = Math.hypot(x - l.x, z - l.z);
      if (d < need || d > need + 700) continue;
      const e: Tuple = [x, Math.max(eye, surfaceHeight(x, z) + 5), z];
      const score = Math.hypot(x - near.x, z - near.z);
      if (best && score >= best.d) continue;
      // ?cam= 포즈는 리그의 safePose를 거치지 않으므로 자리 자체가 합법이어야 한다
      if (Math.hypot(x, z) > cameraRing() || buildingContaining(LAYOUT, x, e[1], z) !== null)
        continue;
      if (!heroInSight(e, { x: l.x, z: l.z, h: l.h, id: l.buildingId })) continue;
      best = { e, d: score };
    }
  }
  if (!best) return fallback;
  return pose(best.e, [l.x, best.e[1], l.z]);
}

const SEOUL_KEYS = [
  'skyline',
  'banpo',
  'street',
  'yeouido',
  'namsan',
  'teheran',
  'seongsu',
  'jamsil',
  'bugak',
  'overview',
  'topdown',
] as const;
type SeoulKey = (typeof SEOUL_KEYS)[number];

function seoulPoses(): Record<SeoulKey, Pose> {
  const banpo = bridge('br-banpo');
  const bu = Math.hypot(banpo.b.x - banpo.a.x, banpo.b.z - banpo.a.z);
  const bx = banpo.b.x + ((banpo.b.x - banpo.a.x) / bu) * 20;
  const bz = banpo.b.z + ((banpo.b.z - banpo.a.z) / bu) * 20;
  const mast = landmark('namsan-mast');
  const apex = landmark('yongsan-apex');
  const floating = landmark('banpo-floating');
  const gold = landmark('yeouido-gold');
  const blade = landmark('jamsil-blade');
  const bugak = mountain('bugak');
  const seongsu = bridge('br-seongsu');
  const sx = (seongsu.a.x + seongsu.b.x) / 2;
  const sz = (seongsu.a.z + seongsu.b.z) / 2;
  return {
    skyline: overWaterView(
      'yongsan-apex',
      { x: bx, z: bz },
      70,
      pose([bx, banpo.deckY + 22, bz], [banpo.landA.x, 10, banpo.landA.z]),
    ),
    banpo: pose(
      [floating.x + 15, 26, floating.z + 120],
      [
        banpo.a.x + (banpo.b.x - banpo.a.x) * BANPO_AIM,
        12,
        banpo.a.z + (banpo.b.z - banpo.a.z) * BANPO_AIM,
      ],
    ),
    street: jongnoPose(),
    yeouido: pose([gold.x + 510, 260, gold.z - 120], [gold.x, 140, gold.z]),
    namsan: namsanPose(mast, [(apex.x + gold.x) / 2, 60, (apex.z + gold.z) / 2]),
    teheran: roadPose('rd-teheran'),
    seongsu: seongsuPose(seongsu, sx, sz, blade),
    jamsil: overWaterView(
      'jamsil-blade',
      { x: blade.x - 450, z: blade.z - 720 },
      70,
      pose([blade.x - 450, 70, blade.z - 720], [blade.x, 50, blade.z]),
    ),
    bugak: pivotNear(
      pose(
        [bugak.x, surfaceHeight(bugak.x, bugak.z + 10) + 40, bugak.z + 10],
        [mast.x, 60, mast.z],
      ),
      landmark('palace'),
    ),
    overview: pose([CITY.halfX * 0.9, 900, CITY.halfZ * 1.15], [0, 80, -CITY.halfZ * 0.08]),
    topdown: { position: [0, TOPDOWN_Y, 1], target: [0, 0, 0] },
  };
}

const BANPO_AIM = 0.78; // 다리 북쪽 끝에서 잰 비율. 분수와 한강공원이 함께 들어온다

// 종로 큰길 남쪽 인도에서 건너편 노점 줄과 골목을 본다
function jongnoPose(): Pose {
  const { eye, look } = JONGNO;
  return levelFit({
    position: [eye.x, surfaceHeight(eye.x, eye.z) + 7, eye.z],
    target: [look.x, surfaceHeight(look.x, look.z) + 0.5, look.z],
  });
}
const JONGNO = { eye: { x: 5.6, z: -656 }, look: { x: -8, z: -714 } } as const;

// 트러스 다리 위 한가운데에 서면 트러스가 화면 아래를 가린다. 잠실 쪽 난간 밖 상공으로 비켜 선다
function seongsuPose(
  br: (typeof LAYOUT.bridges)[number],
  sx: number,
  sz: number,
  blade: Vec2,
): Pose {
  const len = Math.hypot(br.b.x - br.a.x, br.b.z - br.a.z) || 1;
  let nx = -(br.b.z - br.a.z) / len;
  let nz = (br.b.x - br.a.x) / len;
  if (nx * (blade.x - sx) + nz * (blade.z - sz) < 0) {
    nx = -nx;
    nz = -nz;
  }
  const off = br.width / 2 + SEONGSU_SIDE;
  return levelFit({
    position: [sx + nx * off, br.deckY + br.structureH + SEONGSU_ABOVE, sz + nz * off],
    target: [blade.x, 10, blade.z],
  });
}
const SEONGSU_SIDE = 45; // m, 상판 가장자리 밖
const SEONGSU_ABOVE = 18; // m, 트러스 꼭대기 위

let seoulCache: ReturnType<typeof seoulPoses> | undefined;
const seoul = (): ReturnType<typeof seoulPoses> => (seoulCache ??= seoulPoses());

let fallbackCache: CameraPose | undefined;
export function streetFallback(): CameraPose {
  if (!fallbackCache) {
    const w = streetAnchors(LAYOUT.districts)[0]?.want ?? { x: 0, z: 0 };
    fallbackCache = pose([w.x, surfaceHeight(w.x, w.z) + 4, w.z], [w.x + 45, 0, w.z - 50]);
  }
  return fallbackCache;
}

const seoulGetters = Object.defineProperties(
  {},
  Object.fromEntries(SEOUL_KEYS.map((k) => [k, { enumerable: true, get: (): Pose => seoul()[k] }])),
) as Readonly<Record<SeoulKey, Pose>>;

export const CAMERA_PRESETS = Object.defineProperties(
  {},
  {
    ...Object.getOwnPropertyDescriptors(seoulGetters),
    ...Object.getOwnPropertyDescriptors({
      get hongdae(): Pose {
        const found = streetPreset()?.pose;
        if (!found) return streetFallback();
        const [x, y, z] = found.position;
        return { position: [x, y + HONGDAE_LIFT, z], target: found.target };
      },
      // e2e, 스크린샷, 옛 링크가 쓰는 별칭
      get core(): Pose {
        return seoul().yeouido;
      },
    }),
  },
) as Readonly<Record<SeoulKey | 'hongdae' | 'core', Pose>>;

export type CameraPreset = keyof typeof CAMERA_PRESETS;

export function cameraPreset(name: CameraPreset): CameraPose {
  return CAMERA_PRESETS[name];
}
