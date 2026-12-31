import type { Layout } from '../city/types';
import { CITY_SEED } from '../city/seed';
import { setSite } from '../core/site';
import { FORMAT_VERSION, TILE_SIZE, type WorldIndex } from './format';
import { PLAN_FILE, PLAN_URL, parsePlan, type Plan } from './future/plan';
import { sampleIndex } from './sampleIndex';
import { world } from './state';
import { tileKey } from './rings';
import { createStore } from './store';

const ATMOSPHERE_EXTENT = 6000; // m, 안개와 구름이 옅어지는 기준이 되는 지도 크기

// 정적 서버는 없는 파일에 index.html을 돌려주기도 한다
const missing = (res: Response): boolean =>
  res.status === 404 || (res.headers.get('content-type')?.includes('text/html') ?? false);

async function loadPlan(base: string): Promise<Plan | null> {
  const res = await fetch(`${base}${PLAN_URL}`);
  if (missing(res)) return null;
  if (!res.ok) throw new Error(`world: ${PLAN_FILE} answered ${res.status}`);
  return parsePlan(await res.json());
}

// 계획은 건물을 번호로 가리킨다. 다른 판의 타일에 쓰면 엉뚱한 건물이 헐린다
function dropStale(plan: Plan, index: WorldIndex): Plan {
  const hashes = new Map(index.tiles.map((t) => [tileKey(t.tx, t.tz), t.hash]));
  const all = Object.entries(plan.tiles);
  const fresh = all.filter(([key]) => plan.hashes[key] === hashes.get(key));
  const stale = all.length - fresh.length;
  if (stale > 0)
    console.warn(`world: the plan is older than ${stale} tiles, keeping their buildings`);
  return { ...plan, tiles: Object.fromEntries(fresh) };
}

async function loadIndex(base: string): Promise<{ index: WorldIndex; base: string | null }> {
  const res = await fetch(`${base}index.json`);
  if (missing(res)) {
    console.warn('world: no baked tiles, showing the sample tiles');
    return { index: sampleIndex(), base: null };
  }
  if (!res.ok) throw new Error(`world: index.json answered ${res.status}`);
  const index = (await res.json()) as WorldIndex;
  if (index.version !== FORMAT_VERSION || index.tileSize !== TILE_SIZE) {
    throw new Error(`world: unsupported tile format ${index.version}`);
  }
  return { index, base };
}

// 옛 도시의 배치를 읽는 공용 모듈이 빈 도시로 돌게 한다
function emptyLayout(index: WorldIndex): Layout {
  const xs = index.tiles.map((t) => t.tx * TILE_SIZE);
  const zs = index.tiles.map((t) => t.tz * TILE_SIZE);
  return {
    seed: CITY_SEED,
    extentX: ATMOSPHERE_EXTENT,
    extentZ: ATMOSPHERE_EXTENT,
    bounds: {
      minX: Math.min(...xs),
      maxX: Math.max(...xs) + TILE_SIZE,
      minZ: Math.min(...zs),
      maxZ: Math.max(...zs) + TILE_SIZE,
    },
    districts: [],
    river: { width: 0, waterY: 0, points: [], samples: [] } as unknown as Layout['river'],
    bridges: [],
    highways: [],
    ridges: [],
    roads: [],
    blocks: [],
    buildings: [],
    slots: [],
    taxiStands: [],
    infills: [],
    verges: [],
    islands: [],
    mountains: [],
    namedRoads: [],
    landmarks: [],
    skyLanes: [],
    palaceWalls: [],
    palacePonds: [],
    lakes: [],
    places: [],
  };
}

export async function prepareWorld(): Promise<Layout> {
  const home = new URL(`${import.meta.env.BASE_URL}world/v${FORMAT_VERSION}/`, document.baseURI)
    .href;
  const [{ index, base }, found] = await Promise.all([loadIndex(home), loadPlan(home)]);
  const plan = base && found ? dropStale(found, index) : null;
  if (index.tiles.length === 0) throw new Error('world: index.json lists no tiles');
  const store = createStore(index);
  world.state = { index, store, plan, base };
  setSite(store.site);
  return emptyLayout(index);
}
