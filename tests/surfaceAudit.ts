import * as THREE from 'three';
import { buildRoads, buildSidewalks } from '../src/buildings/roadGeo';
import { GeoBuilder } from '../src/buildings/builder';
import { emitPlazaNear, planPlazas } from '../src/buildings/plazas';
import { createGwanghwamunPlaza } from '../src/buildings/gwanghwamun';
import { createBlueHouse } from '../src/buildings/cheongwadae';
import { createCityHall } from '../src/buildings/seoulCityHall';
import { createNodeul } from '../src/buildings/nodeul';
import { createLakeside } from '../src/buildings/lakeside';
import { buildInfra } from '../src/infra/build';
import { infraColors } from '../src/infra/colors';
import type { MeshData } from '../src/infra/mesh';
import { buildRiverPark } from '../src/infra/riverPark';
import { buildChannel, buildGround } from '../src/terrain/ground';
import type { Layout } from '../src/city/types';

// 위를 보는 삼각형(그 위에 무엇이 설 수 있는 면)만 모아 (x, z)에서 높이를 묻는다. 보행자·로봇 검사도 쓴다
export type SurfaceKind = 'road' | 'sidewalk' | 'ground' | 'infra' | 'site';

const CELL = 4; // m
const UP = 0.3; // 법선 y 하한: 가파른 진입로도 들어오고 벽은 빠진다

export class SurfaceGrid {
  private tris: number[] = []; // 삼각형마다 x0 y0 z0 x1 y1 z1 x2 y2 z2
  private kinds: SurfaceKind[] = [];
  private cells = new Map<number, number[]>();

  get size(): number {
    return this.kinds.length;
  }

  private key(ix: number, iz: number): number {
    return (ix + 2048) * 4096 + (iz + 2048);
  }

  addTriangles(
    pos: ArrayLike<number>,
    index: ArrayLike<number> | null,
    kind: SurfaceKind,
    m?: THREE.Matrix4,
  ): void {
    const n = index ? index.length : pos.length / 3;
    const v = new THREE.Vector3();
    const p = new Array<number>(9).fill(0);
    for (let t = 0; t + 2 < n; t += 3) {
      for (let k = 0; k < 3; k++) {
        const i = index ? index[t + k]! : t + k;
        v.set(pos[i * 3] as number, pos[i * 3 + 1] as number, pos[i * 3 + 2]);
        if (m) v.applyMatrix4(m);
        p[k * 3] = v.x;
        p[k * 3 + 1] = v.y;
        p[k * 3 + 2] = v.z;
      }
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = p as [
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
      ];
      const ux = bx - ax;
      const uy = by - ay;
      const uz = bz - az;
      const wx = cx - ax;
      const wy = cy - ay;
      const wz = cz - az;
      const nx = uy * wz - uz * wy;
      const ny = uz * wx - ux * wz;
      const nz = ux * wy - uy * wx;
      const len = Math.hypot(nx, ny, nz);
      if (len < 1e-9 || Math.abs(ny) / len < UP) continue; // 감김이 뒤집힌 면도 위를 보면 넣는다
      const id = this.kinds.length;
      this.tris.push(...p);
      this.kinds.push(kind);
      const x0 = Math.floor(Math.min(ax, bx, cx) / CELL);
      const x1 = Math.floor(Math.max(ax, bx, cx) / CELL);
      const z0 = Math.floor(Math.min(az, bz, cz) / CELL);
      const z1 = Math.floor(Math.max(az, bz, cz) / CELL);
      for (let ix = x0; ix <= x1; ix++) {
        for (let iz = z0; iz <= z1; iz++) {
          const k = this.key(ix, iz);
          const list = this.cells.get(k);
          if (list) list.push(id);
          else this.cells.set(k, [id]);
        }
      }
    }
  }

  addGeometry(g: THREE.BufferGeometry, kind: SurfaceKind, m?: THREE.Matrix4): void {
    const idx = g.getIndex();
    this.addTriangles(g.getAttribute('position').array, idx ? idx.array : null, kind, m);
  }

  addMesh(d: MeshData, kind: SurfaceKind): void {
    this.addTriangles(d.positions, d.indices, kind);
  }

  addObject(o: THREE.Object3D, kind: SurfaceKind): void {
    o.updateMatrixWorld(true);
    o.traverse((c) => {
      if (c instanceof THREE.Mesh) {
        const g = (c as THREE.Mesh).geometry;
        this.addGeometry(g, kind, c.matrixWorld);
      }
    });
  }

  // (x, z) 바로 위아래의 면 높이 전부(정렬 안 함)
  heightsAt(x: number, z: number): { y: number; kind: SurfaceKind }[] {
    const list = this.cells.get(this.key(Math.floor(x / CELL), Math.floor(z / CELL)));
    const out: { y: number; kind: SurfaceKind }[] = [];
    if (!list) return out;
    const T = this.tris;
    for (const id of list) {
      const o = id * 9;
      const ax = T[o] as number;
      const az = T[o + 2] as number;
      const bx = T[o + 3] as number;
      const bz = T[o + 5] as number;
      const cx = T[o + 6] as number;
      const cz = T[o + 8] as number;
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(d) < 1e-12) continue;
      const l0 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d;
      const l1 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
      const l2 = 1 - l0 - l1;
      const e = -1e-6;
      if (l0 < e || l1 < e || l2 < e) continue;
      out.push({
        y: l0 * (T[o + 1] as number) + l1 * (T[o + 4] as number) + l2 * (T[o + 7] as number),
        kind: this.kinds[id] as SurfaceKind,
      });
    }
    return out;
  }
}

export function drivingSurfaces(L: Layout): SurfaceGrid {
  const s = new SurfaceGrid();
  const roads = buildRoads(L);
  s.addGeometry(roads, 'road');
  roads.dispose();
  const walks = buildSidewalks(L);
  s.addGeometry(walks, 'sidewalk');
  walks.dispose();
  for (const g of [buildGround(), buildChannel()]) {
    s.addGeometry(g, 'ground');
    g.dispose();
  }
  const parts = buildInfra(L, infraColors(), true);
  buildRiverPark(L, parts, infraColors()); // 화면에서는 첫 프레임 뒤에 따로 붙는다
  s.addMesh(parts.concrete, 'infra');
  s.addMesh(parts.steel, 'infra');
  for (const d of parts.bridgeDetail) s.addMesh(d.steel, 'infra');
  const mat = new THREE.MeshBasicMaterial();
  for (const p of planPlazas(L)) {
    const b = L.blocks[p.block];
    if (!b) continue;
    const g = new GeoBuilder(b.x, b.z);
    emitPlazaNear(g, b, p);
    const geo = g.build();
    if (geo) s.addGeometry(geo, 'site', new THREE.Matrix4().makeTranslation(b.x, 0, b.z));
  }
  const group = new THREE.Group();
  const sites = [
    createGwanghwamunPlaza(L, group, mat),
    createBlueHouse(L, group, mat),
    createCityHall(L, group, mat),
    createNodeul(L, group, mat),
    L.lakes.length ? createLakeside(L, group, mat) : null,
  ];
  s.addObject(group, 'site');
  for (const site of sites) site?.dispose();
  return s;
}
