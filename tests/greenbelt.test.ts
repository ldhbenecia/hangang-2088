import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CITY, LAYOUT } from '../src/city/layout';
import {
  BELT,
  buildBeltField,
  buildGreenbeltData,
  buildTrees,
  forestShare,
  pylonLines,
  sampleBelt,
  slopeTreeSpots,
  treeSpots,
  clumpRadius,
} from '../src/terrain/greenbelt';
import { ATLAS_CELL, CLUMP, CLUMP_BOXES, TREE_STRIDE } from '../src/terrain/greenbeltFormat';
import { CLUMP_PARTS, FORM, bakeTreeAtlas, buildTreeForms } from '../src/terrain/treeForms';
import { isForest, terrainHeight } from '../src/city/mountains';
import { createGreenbeltMesh } from '../src/terrain/greenbeltMesh';
import { RIM_WORLD, createRim } from '../src/terrain/rim';
import { createTreeCards } from '../src/terrain/treeCards';
import { MAX_TREES, createNearTrees } from '../src/terrain/treesNear';
import {
  BELT_HILL,
  beltHill,
  groundRadius,
  groundWaterDistance,
  nearRidge,
  outsideMap,
} from '../src/terrain/shape';

const parks = LAYOUT.districts.filter((d) => d.kind === 'park').map((d) => d.polygon);
const field = buildBeltField(LAYOUT.buildings, parks, groundRadius(), 128);

describe('greenbelt field', () => {
  it('is city ground next to buildings and greenbelt far from them', () => {
    const b = LAYOUT.buildings[0];
    if (!b) throw new Error('no buildings');
    expect(sampleBelt(field, b.x, b.z, 0)).toBeLessThan(0.2);
    const far = { x: CITY.halfX + 600, z: 0 };
    if (groundWaterDistance(far.x, far.z) >= 60) {
      expect(sampleBelt(field, far.x, far.z, 0)).toBeGreaterThan(0.9);
    }
  });

  it('marks park districts and leaves them out of the farmland', () => {
    const park = LAYOUT.districts.find((d) => d.kind === 'park' && d.id === 'botanic');
    if (!park) return;
    const xs = park.polygon.map((p) => p.x);
    const zs = park.polygon.map((p) => p.z);
    const cx = Math.max(-CITY.halfX + 50, (Math.min(...xs) + Math.max(...xs)) / 2);
    const cz = (Math.min(...zs) + Math.max(...zs)) / 2;
    expect(sampleBelt(field, cx, cz, 1)).toBeGreaterThan(0.5);
    expect(sampleBelt(field, cx, cz, 0)).toBeLessThan(0.5);
  });

  it('keeps the river channel clear of fields', () => {
    for (const l of LAYOUT.bridges) {
      const x = (l.landA.x + l.landB.x) / 2;
      const z = (l.landA.z + l.landB.z) / 2;
      expect(sampleBelt(field, x, z, 0)).toBeLessThan(0.3);
    }
  });
});

describe('greenbelt hills', () => {
  it('stay flat inside the map and rise only outside', () => {
    expect(beltHill(0, 0)).toBe(0);
    expect(beltHill(CITY.halfX - 10, 0)).toBe(0);
    let max = 0;
    for (let a = 0; a < 64; a++) {
      const r = groundRadius() - 300;
      const x = Math.cos((a / 64) * Math.PI * 2) * r;
      const z = Math.sin((a / 64) * Math.PI * 2) * r;
      const h = beltHill(x, z);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThanOrEqual(BELT_HILL.height);
      max = Math.max(max, h);
    }
    expect(max).toBeGreaterThan(10);
  });

  it('forest share covers the hills', () => {
    expect(forestShare(5000, 5000, 30)).toBe(1);
  });
});

describe('greenbelt objects', () => {
  it('trees stand only in wooded greenbelt inside the ground', () => {
    const trees = treeSpots(field, groundRadius());
    expect(trees.length).toBeGreaterThan(500);
    expect(trees.length).toBeLessThan(18000); // 2삼각형씩. 산까지 합쳐 예전 원뿔 숲(46k)보다 적게
    for (const t of trees.slice(0, 400)) {
      expect(Math.hypot(t.x, t.z)).toBeLessThan(groundRadius());
      expect(sampleBelt(field, t.x, t.z, 0)).toBeGreaterThanOrEqual(0.35);
    }
  });

  it('mixes conifers, broadleaf masses and shrubs, with more shrubs at the forest edge', () => {
    const trees = treeSpots(field, groundRadius());
    const share = (kind: number): number =>
      trees.filter((t) => t.kind === kind).length / trees.length;
    for (const k of Object.values(CLUMP)) expect(share(k), `kind ${k}`).toBeGreaterThan(0.03);
    const shrubs = (a: typeof trees): number =>
      a.filter((t) => t.kind === CLUMP.shrub).length / Math.max(1, a.length);
    const edge = trees.filter((t) => sampleBelt(field, t.x, t.z, 2) < 0.66);
    const inner = trees.filter((t) => sampleBelt(field, t.x, t.z, 2) > 0.9);
    expect(shrubs(edge)).toBeGreaterThan(shrubs(inner) + 0.15);
  });

  it('covers every mountain with slope trees and keeps all crowns off roads and buildings', () => {
    const slope = slopeTreeSpots();
    for (const m of LAYOUT.mountains) {
      const near = slope.filter((t) => Math.hypot(t.x - m.peak.x, t.z - m.peak.z) < 250);
      expect(near.length, m.id).toBeGreaterThan(20);
    }
    expect(slope.length).toBeLessThan(9000);
    for (const t of slope) expect(isForest(t.x, t.z)).toBe(true);
    const belt = treeSpots(field, groundRadius());
    for (const t of belt) expect(terrainHeight(t.x, t.z)).toBeLessThan(6); // 산자락 밭둑까지, 그 위는 slopeTreeSpots
    for (const t of [...slope, ...belt]) {
      for (const r of LAYOUT.roads) {
        const dx = r.b.x - r.a.x;
        const dz = r.b.z - r.a.z;
        const u = ((t.x - r.a.x) * dx + (t.z - r.a.z) * dz) / Math.max(1, dx * dx + dz * dz);
        const k = Math.min(1, Math.max(0, u));
        const d = Math.hypot(t.x - r.a.x - dx * k, t.z - r.a.z - dz * k);
        if (d < r.width / 2 + clumpRadius(t.kind, t.s))
          expect.fail(`crown over road ${r.id} at ${t.x},${t.z}`);
      }
    }
  });

  it('pylon lines run outside the map and are deterministic', () => {
    const lines = pylonLines(groundRadius());
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.length).toBeLessThanOrEqual(BELT.pylonLines);
    for (const line of lines) {
      for (const p of line) expect(outsideMap(p.x, p.z)).toBeGreaterThan(0);
    }
    expect(pylonLines(groundRadius())).toEqual(lines);
  });
});

describe('tree forms', () => {
  const forms = buildTreeForms();

  it('are tree sized: shrubs 1-2 m, trees 6-15 m at every scale used', () => {
    const top = (i: number): number =>
      Math.max(...(forms[i]?.pos.filter((_, k) => k % 3 === 1) ?? []));
    CLUMP_PARTS.forEach((parts) => {
      for (const p of parts) {
        const [lo, hi] = p.form === 3 ? [0.8, 2.6] : [5.5, 18];
        expect(top(p.form) * p.s * 0.78).toBeGreaterThan(lo);
        expect(top(p.form) * p.s * 1.2).toBeLessThan(hi);
      }
    });
    for (const f of forms) expect(f.shade.length / 3).toBeLessThan(100);
  });

  it('stay inside the clearance radius kept from roads and buildings', () => {
    CLUMP_PARTS.forEach((parts, kind) => {
      for (const p of parts) {
        const f = forms[p.form]!;
        for (let i = 0; i < f.pos.length; i += 3) {
          const flat = Math.hypot(p.x, p.z) + Math.hypot(f.pos[i]!, f.pos[i + 2]!) * p.s;
          expect(flat, `kind ${kind}`).toBeLessThan(CLUMP_BOXES[kind]!.r + 1.5); // TREE_GAP 6 m 안
        }
      }
    });
  });

  it('bake into opaque pictures with an empty border', () => {
    const { data, width, height } = bakeTreeAtlas();
    expect(bakeTreeAtlas().data).toEqual(data);
    for (let row = 0; row < height / ATLAS_CELL; row++)
      for (let col = 0; col < width / ATLAS_CELL; col++) {
        let hit = 0;
        let edge = 0;
        for (let v = 0; v < ATLAS_CELL; v++)
          for (let u = 0; u < ATLAS_CELL; u++) {
            const a = data[((row * ATLAS_CELL + v) * width + col * ATLAS_CELL + u) * 4 + 3]!;
            if (a === 0) continue;
            hit++;
            if (u === 0 || v === ATLAS_CELL - 1 || u === ATLAS_CELL - 1) edge++;
          }
        expect(hit / ATLAS_CELL ** 2, `${row},${col}`).toBeGreaterThan(0.1);
        expect(edge, `${row},${col}`).toBe(0);
      }
  });
});

describe('greenbelt data', () => {
  it('packs trees and pylons with ground heights for the worker', () => {
    const d = buildGreenbeltData(LAYOUT);
    const trees = buildTrees(LAYOUT, d.field);
    expect(trees.length % TREE_STRIDE).toBe(0);
    expect(trees.length / TREE_STRIDE).toBeGreaterThan(500);
    for (let k = 0; k < Math.min(trees.length, 600); k += TREE_STRIDE) {
      expect(Number.isFinite(trees[k + 1])).toBe(true);
    }
    expect(d.field.data.length).toBe(d.field.size * d.field.size * 4);
    expect(d.pylons.length).toBeGreaterThan(0);
  });
});

describe('greenbelt mesh', () => {
  it('frees every instance buffer on dispose', () => {
    const gm = createGreenbeltMesh(buildGreenbeltData(LAYOUT), () => Promise.resolve(null));
    const meshes = gm.group.children.filter((o) => o instanceof THREE.InstancedMesh);
    expect(meshes.length).toBeGreaterThan(0);
    let freed = 0;
    for (const m of meshes) m.addEventListener('dispose', () => freed++);
    gm.dispose();
    expect(freed).toBe(meshes.length);
  });

  it('fades trees and pylons into the far haze with the ground', () => {
    const rim = createRim(nearRidge());
    const gm = createGreenbeltMesh(buildGreenbeltData(LAYOUT), () => Promise.resolve(null), rim);
    const cards = createTreeCards(
      new Float32Array(TREE_STRIDE),
      { data: new Uint8Array(4), width: 1, height: 1 },
      { sky: new THREE.Color(), night: new THREE.Color() },
      rim,
    );
    for (const [group, set, before] of [
      [gm.group, 'vRimWorld = vLeafAt;', 'vLeafAt = ( instanceMatrix'],
      [cards.group, RIM_WORLD, 'transformed = world;'],
    ] as const) {
      const shader = {
        uniforms: {},
        vertexShader: THREE.ShaderLib.standard.vertexShader,
        fragmentShader: THREE.ShaderLib.standard.fragmentShader,
      } as unknown as THREE.WebGLProgramParametersWithUniforms;
      const m = (group.children[0] as THREE.Mesh).material as THREE.Material;
      m.onBeforeCompile(shader, null as unknown as THREE.WebGLRenderer);
      expect(shader.vertexShader).toContain(before);
      expect(shader.vertexShader.indexOf(set)).toBeGreaterThan(shader.vertexShader.indexOf(before));
      expect(shader.fragmentShader).toContain('cityFogFarColor()');
    }
    cards.dispose();
    gm.dispose();
  });

  it('swaps cards for whole trees only around the camera', () => {
    const d = buildGreenbeltData(LAYOUT);
    const trees = buildTrees(LAYOUT, d.field);
    const blobs = { data: new Float32Array(MAX_TREES * 4 * TREE_STRIDE), n: 0 };
    const near = createNearTrees(trees, new THREE.MeshBasicMaterial(), {
      setNear: () => {},
      addBlobs: () => ({ data: blobs.data, commit: (n) => (blobs.n = n) }),
    });
    const k = 200 * TREE_STRIDE;
    near.update(new THREE.Vector3(trees[k], trees[k + 1]! + 5, trees[k + 2]));
    const tris = (): number =>
      near.group.children.reduce((n, o) => {
        if (!(o instanceof THREE.InstancedMesh) || !o.visible) return n;
        return (
          n + ((o.geometry as THREE.BufferGeometry).getAttribute('position').count / 3) * o.count
        );
      }, 0);
    expect(blobs.n).toBeGreaterThan(5);
    expect(tris()).toBeGreaterThan(500);
    expect(tris()).toBeLessThan(45000);
    near.update(new THREE.Vector3(0, 900, 0));
    expect(tris()).toBe(0);
    near.dispose();
  });

  it('leaves no gap between whole trees and cards in the densest stands', () => {
    const trees = buildTrees(LAYOUT, buildGreenbeltData(LAYOUT).field);
    let radius = 0;
    let planted = 0;
    const near = createNearTrees(trees, new THREE.MeshBasicMaterial(), {
      setNear: (_c, r) => (radius = r),
      addBlobs: () => ({
        data: new Float32Array(MAX_TREES * 4 * TREE_STRIDE),
        commit: (n) => (planted = n),
      }),
    });
    const cells = new Map<string, number>();
    const cellOf = (k: number): string =>
      `${Math.floor(trees[k]! / 90)},${Math.floor(trees[k + 2]! / 90)}`;
    for (let k = 0; k < trees.length; k += TREE_STRIDE) {
      const pines = CLUMP_PARTS[trees[k + 3]!]!.filter((p) => p.form === FORM.conifer).length;
      cells.set(cellOf(k), (cells.get(cellOf(k)) ?? 0) + pines);
    }
    const dense = [...cells].sort((a, b) => b[1] - a[1]).slice(0, 12);
    const spots = [[-996.7, 26.5, -702.3]];
    for (let k = 0; k < trees.length; k += TREE_STRIDE * 5) {
      if (dense.some(([key]) => key === cellOf(k)))
        spots.push([trees[k]!, trees[k + 1]! + 2, trees[k + 2]!]);
    }
    let capped = 0;
    let most = 0;
    for (const [x, y, z] of spots as [number, number, number][]) {
      near.update(new THREE.Vector3(0, 5000, 0));
      near.update(new THREE.Vector3(x, y, z));
      let hidden = 0;
      for (let k = 0; k < trees.length; k += TREE_STRIDE) {
        const d = Math.hypot(trees[k]! - x, trees[k + 1]! - y, trees[k + 2]! - z);
        if (d < radius) hidden += CLUMP_PARTS[trees[k + 3]!]!.length;
      }
      expect(planted).toBeGreaterThanOrEqual(hidden); // 카드를 숨긴 나무는 모두 입체로 서 있다
      expect(planted - hidden).toBeLessThan(12);
      expect(radius).toBeGreaterThan(60);
      if (radius < 89) capped++;
      let tris = 0;
      for (const o of near.group.children)
        if (o instanceof THREE.InstancedMesh && o.visible)
          tris +=
            ((o.geometry as THREE.BufferGeometry).getAttribute('position').count / 3) * o.count;
      most = Math.max(most, tris);
    }
    expect(capped).toBeGreaterThan(0);
    expect(most).toBeLessThan(60000);
    near.dispose();
  });
});
