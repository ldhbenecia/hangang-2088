import { zoneAt } from '../districts';
import type { LandmarkDef } from '../landmarks';
import { RIVER_CLEARANCE } from '../constants';
import { obbBounds, obbCorners, obbOverlap, toWorld, type Obb } from '../math';
import { waterClear } from '../river';
import { GridHash } from '../spatial';
import type { PalaceBuilding } from '../palace';
import type { Block, DistrictZone, Vec2 } from '../types';
import { Obstacles, buildableGround, sidesFlat, PALACE_FRONT } from './ground';
import type { LocalRect } from './lotGrid';

export interface Lot {
  obb: Obb;
  zone: DistrictZone;
  blockId: number;
  tower?: { h: number; tier: number }; // 메가코어 타워: 고정 높이와 단(0 = 랜드마크)
  media?: boolean;
  rowGap?: number; // m, 땅 쪽 다음 줄까지 빈 간격
  aptRun?: number; // 끊기지 않은 슬래브 묶음. 단지가 줄 바뀜이나 틈을 넘지 않게 한다
  aptSeq?: number; // 묶음 안 순서. 빠진 번호는 틈
  palace?: PalaceBuilding;
  landmark?: LandmarkDef;
  plazaWall?: string; // 광화문광장 양옆 가로벽의 실제 건물 이름
}

export class LotBook {
  readonly lots: Lot[] = [];
  readonly blocks: Block[] = [];
  readonly alleys: { a: Vec2; b: Vec2; zone: DistrictZone }[] = [];
  private readonly hash = new GridHash();

  constructor(
    private readonly obstacles: Obstacles,
    private readonly keepout: readonly Obb[],
    private readonly open: readonly Obb[] = [], // 랜드마크 둘레 빈터: 랜드마크 필지 자신은 들어간다
  ) {}

  accept(o: Obb, zone: DistrictZone, own?: Obb): boolean {
    const corners = obbCorners(o);
    for (const p of [...corners, { x: o.x, z: o.z }]) {
      if (zoneAt(p.x, p.z).id !== zone.id) return false;
      if (!waterClear(p.x, p.z, RIVER_CLEARANCE)) return false;
      if (!buildableGround(zone, p.x, p.z)) return false;
    }
    if (!sidesFlat(corners, zone)) return false;
    if (obbOverlap(o, PALACE_FRONT, -1e-6)) return false;
    if (this.keepout.some((k) => k !== own && obbOverlap(o, k, 4))) return false;
    if (!own && this.open.some((k) => obbOverlap(o, k, 0))) return false;
    if (this.obstacles.blocked(o)) return false;
    for (const id of this.hash.query(obbBounds(o))) {
      if (obbOverlap((this.lots[id] as Lot).obb, o, -1e-6)) return false; // 맞닿는 것은 허용
    }
    return true;
  }

  clear(c: Vec2, r: LocalRect, rotY: number): boolean {
    const mid = toWorld((r.u0 + r.u1) / 2, (r.v0 + r.v1) / 2, rotY);
    const o: Obb = {
      x: c.x + mid.x,
      z: c.z + mid.z,
      hw: (r.u1 - r.u0) / 2,
      hd: (r.v1 - r.v0) / 2,
      rotY,
    };
    return !this.obstacles.blocked(o) && !this.keepout.some((k) => obbOverlap(o, k, 0));
  }

  addLot(lot: Lot): void {
    this.hash.insert(this.lots.length, obbBounds(lot.obb));
    this.lots.push(lot);
  }

  addSingle(
    zone: DistrictZone,
    obb: Obb,
    extra: Partial<Lot>,
    dims: { w: number; d: number; rotY: number } = { w: obb.hw * 2, d: obb.hd * 2, rotY: obb.rotY },
  ): void {
    const blockId = this.blocks.length;
    this.blocks.push({
      id: blockId,
      zoneId: zone.id,
      district: zone.kind,
      x: obb.x,
      z: obb.z,
      ...dims,
      buildingIds: [],
    });
    this.addLot({ obb, zone, blockId, ...extra });
  }
}
