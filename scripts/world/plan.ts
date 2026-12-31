import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LANDMARK_IDS } from '../../src/world/buildings/landmarks';
import { decodeTile, tilePath, type WorldIndex } from '../../src/world/format';
import type { WorldSubway } from '../../src/world/format/subway';
import { packPlan, PLAN_FILE } from '../../src/world/future/plan';
import { makePlan } from '../../src/world/future/zoning';

// 구운 타일을 모두 읽어 블록 계획을 같은 폴더에 쓴다. 타일을 다시 구우면 이것도 다시 굽는다
export async function bakePlan(dir: string, out = dir): Promise<void> {
  const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')) as WorldIndex;
  const tiles = await Promise.all(
    index.tiles.map((t) => decodeTile(new Uint8Array(readFileSync(join(dir, tilePath(t)))))),
  );
  const subway = JSON.parse(readFileSync(join(dir, 'subway.json'), 'utf8')) as WorldSubway;
  const plan = makePlan(tiles, new Set(LANDMARK_IDS.keys()), subway);
  plan.hashes = Object.fromEntries(index.tiles.map((t) => [`${t.tx}_${t.tz}`, t.hash]));
  const json = packPlan(plan);
  writeFileSync(join(out, PLAN_FILE), json);
  const count = new Map<string, number>();
  const roles = [0, 0, 0, 0];
  for (const b of plan.blocks) count.set(b.kind, (count.get(b.kind) ?? 0) + 1);
  for (const t of Object.values(plan.tiles))
    for (const r of t.roles) roles[Number(r)] = (roles[Number(r)] ?? 0) + 1;
  console.log(
    `plan: ${plan.blocks.length} blocks (${[...count].map(([k, n]) => `${k} ${n}`).join(', ')}), ` +
      `buildings old ${roles[0]}, gone ${roles[1]}, deck ${roles[2]}, keep ${roles[3]}, ` +
      `${(json.length / 1024).toFixed(0)} KB\n` +
      `tubes ${plan.tubes.map((t) => `${t.name} ${t.pts.length / 3}/${t.posts.length / 3}+${t.lift}`).join(', ')}\n` +
      `stations ${plan.stations.map((s) => `${s.name}(${s.lifts.length})`).join(' ')}`,
  );
}
