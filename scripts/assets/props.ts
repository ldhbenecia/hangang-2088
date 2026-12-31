// 벽 설비 모델을 굽는다: npm run assets:props. 원본(Poly Haven, CC0)은 data-raw/models에 받아 두고 커밋하지 않는다.
// 부품마다 삼각형을 줄이고 원본 색을 정점에 옮겨 public/assets/models/walls.bin에 쓴다.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { WALL } from '../../src/materials/layers';
import { PROPS, packProps, type PropMesh } from '../../src/materials/props';
import { decimate, type Soup } from '../life/decimate';

const RAW = join('data-raw', 'models');
const OUT = join('public', 'assets', 'models', 'walls.bin');
const AGENT = { 'User-Agent': 'tile-builder/0.1' };
const TEX = 1024;
const CREASE = Math.cos((38 * Math.PI) / 180);

type V3 = [number, number, number];

type Quad = { p: [V3, V3, V3, V3]; hex?: number }; // hex가 없으면 원본 표면의 색

interface Part {
  node: string;
  tris?: number; // 남길 삼각형 수
  pick?: (size: V3, center: V3) => boolean; // 떨어진 덩어리를 고른다. m, 원본 좌표
  cage?: Quad[]; // 얇은 판을 겹친 원본은 줄이면 무너져, 원본 치수의 틀에 색만 옮긴다
}
interface Spec {
  id: string;
  parts: Part[];
  layer: number;
  turn?: (p: V3) => V3; // 원본 좌표를 벽 좌표로 돌린다
}

// 뒤(-z)를 뺀 상자
function crate(lo: V3, hi: V3, hex?: number): Quad[] {
  const [x0, y0, z0] = lo;
  const [x1, y1, z1] = hi;
  const q = (...p: [V3, V3, V3, V3]): Quad => ({ p, ...(hex === undefined ? {} : { hex }) });
  return [
    q([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]),
    q([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]),
    q([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]),
    q([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]),
    q([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]),
  ];
}

const DARK = 0x121416;
const GRILLE = 0x74777a;

// 둥근 구멍이 난 앞판, 우묵한 날개 칸, 철망, 벽 받침
function aircon(): Quad[] {
  const [cx, cy, r, sides] = [-0.09, 0.36, 0.2, 12];
  const [x0, x1, y0, y1, z0, z1] = [-0.38, 0.38, 0.12, 0.6, -0.1, 0.1];
  const ring = (i: number, rad: number, z: number): V3 => {
    const a = ((i + 0.5) / sides) * Math.PI * 2;
    return [cx + Math.cos(a) * rad, cy + Math.sin(a) * rad, z];
  };
  // 구멍 가장자리에서 네모난 앞판의 테두리로 뻗은 점
  const rim = (i: number): V3 => {
    const [x, y] = ring(i, 1, 0);
    const [dx, dy] = [x - cx, y - cy];
    const [hx, hy] = [0.24, 0.24];
    const k = Math.min(hx / Math.abs(dx), hy / Math.abs(dy));
    return [cx + dx * k, cy + dy * k, z1];
  };
  const out = crate([x0, y0, z0], [x1, y1, z1]).slice(1);
  out.push(
    {
      p: [
        [x1, y0, z0],
        [x0, y0, z0],
        [x0, y1, z0],
        [x1, y1, z0],
      ],
    }, // 옥상에 서면 등이 보인다
    {
      p: [
        [x0, y0, z1],
        [cx - 0.24, y0, z1],
        [cx - 0.24, y1, z1],
        [x0, y1, z1],
      ],
    },
    {
      p: [
        [cx + 0.24, y0, z1],
        [x1, y0, z1],
        [x1, y1, z1],
        [cx + 0.24, y1, z1],
      ],
    },
  );
  for (let i = 0; i < sides; i++) {
    out.push({ p: [ring(i, r, z1), rim(i), rim(i + 1), ring(i + 1, r, z1)] });
    out.push({
      p: [ring(i, r, -0.03), ring(i, r, z1), ring(i + 1, r, z1), ring(i + 1, r, -0.03)],
      hex: 0x24272a,
    });
    if (i % 2 === 0)
      out.push({
        p: [[cx, cy, -0.03], ring(i, r, -0.03), ring(i + 1, r, -0.03), ring(i + 2, r, -0.03)],
        hex: DARK,
      });
    if (i % 3 === 0)
      out.push({
        p: [
          ring(i, 0.04, 0.05),
          ring(i + 0.2, 0.18, 0.06),
          ring(i + 1.9, 0.18, 0.01),
          ring(i + 1.2, 0.04, 0.01),
        ],
        hex: 0x3a3e42,
      });
  }
  for (const rad of [0.07, 0.125, 0.18])
    for (let i = 0; i < sides; i += 2)
      out.push({
        p: [
          ring(i, rad, 0.115),
          ring(i, rad + 0.009, 0.115),
          ring(i + 2, rad + 0.009, 0.115),
          ring(i + 2, rad, 0.115),
        ],
        hex: GRILLE,
      });
  for (const y of [cy - 0.006, cy + 0.1, cy - 0.11]) {
    const w = y === cy - 0.006 ? 0.2 : 0.17;
    out.push({
      p: [
        [cx - w, y, 0.117],
        [cx + w, y, 0.117],
        [cx + w, y + 0.01, 0.117],
        [cx - w, y + 0.01, 0.117],
      ],
      hex: GRILLE,
    });
  }
  for (const x of [-0.27, 0.27])
    out.push(
      ...crate([x - 0.02, 0.075, -0.22], [x + 0.02, 0.12, 0.12], 0x4a4c4c),
      ...crate([x - 0.02, -0.16, -0.22], [x + 0.02, 0.075, -0.19], 0x4a4c4c),
    );
  return out;
}

const LENS = 0x0a0c10;
const CAMERA: Quad[] = [
  ...crate([-0.055, 0.045, -0.09], [0.055, 0.1, 0.17], 0x9a9c98),
  {
    p: [
      [-0.045, 0.053, 0.172],
      [0.045, 0.053, 0.172],
      [0.045, 0.107, 0.172],
      [-0.045, 0.107, 0.172],
    ],
    hex: LENS,
  },
  {
    p: [
      [-0.008, 0.06, 0.174],
      [0.008, 0.06, 0.174],
      [0.008, 0.068, 0.174],
      [-0.008, 0.068, 0.174],
    ],
    hex: 0xc02418,
  }, // 켜져 있다는 붉은 점
];

const SPECS: Record<keyof typeof PROPS, Spec> = {
  aircon: {
    id: 'exterior_aircon_unit',
    parts: [{ node: 'exterior_aircon_unit', cage: aircon() }],
    layer: WALL.metalPanel,
  },
  airconRusted: {
    id: 'exterior_aircon_unit',
    parts: [{ node: 'exterior_aircon_unit_rusted', cage: aircon() }],
    layer: WALL.paintedRust,
  },
  meterBox: {
    id: 'utility_box_02',
    parts: [{ node: 'utility_box_02', tris: 150, pick: ([x]) => x > 0.8 }],
    layer: WALL.paintedRust,
  },
  ductBend: {
    id: 'modular_airduct_rectangular_01',
    parts: [
      {
        node: 'modular_airduct_rectangular_01_bend_01',
        tris: 170,
        pick: ([x, y, z]) => Math.max(x, y, z) > 0.3,
      },
    ],
    layer: WALL.metalPanel,
  },
  ductCap: {
    id: 'modular_airduct_rectangular_01',
    parts: [
      {
        node: 'modular_airduct_rectangular_01_vent_01',
        tris: 100,
        pick: ([x]) => x > 0.3,
      },
      {
        node: 'modular_airduct_rectangular_01_vent_01',
        cage: crate([-0.25, -0.18, -0.05], [0.25, 0.18, 0.045], DARK).slice(0, 1),
      },
    ],
    layer: WALL.metalPanel,
    turn: ([x, y, z]) => [x, z, -y],
  },
  camera: {
    id: 'security_camera_02',
    parts: [
      { node: 'security_camera_02', tris: 30, pick: ([, y, z]) => z > 0.3 && y < 0.085 },
      { node: 'security_camera_02', cage: CAMERA },
      {
        node: 'security_camera_02_mount',
        cage: [
          ...crate([-0.03, -0.04, 0], [0.03, 0.04, 0.015]),
          ...crate([-0.012, -0.01, 0.015], [0.012, 0.014, 0.17]),
          ...crate([-0.012, 0.014, 0.14], [0.012, 0.08, 0.17]),
        ],
      },
    ],
    layer: 255,
  },
};

interface Gltf {
  nodes: { name: string; mesh?: number; translation?: V3 }[];
  meshes: {
    primitives: { attributes: Record<string, number>; indices: number; material: number }[];
  }[];
  accessors: {
    bufferView: number;
    byteOffset?: number;
    componentType: number;
    count: number;
    type: string;
  }[];
  bufferViews: { byteOffset?: number; byteStride?: number; byteLength: number }[];
  materials: { pbrMetallicRoughness?: { baseColorTexture?: { index: number } } }[];
  textures: { source: number }[];
  images: { uri: string }[];
  buffers: { uri: string }[];
}

async function fetchTo(url: string, file: string): Promise<void> {
  if (existsSync(file)) return;
  const res = await fetch(url, { headers: AGENT });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}

const CDN = 'https://dl.polyhaven.org/file/ph-assets/Models';

async function source(id: string): Promise<{ gltf: Gltf; bin: Buffer; dir: string }> {
  const dir = join(RAW, id);
  await fetchTo(`${CDN}/gltf/1k/${id}/${id}_1k.gltf`, join(dir, `${id}_1k.gltf`));
  const gltf = JSON.parse(readFileSync(join(dir, `${id}_1k.gltf`), 'utf8')) as Gltf;
  const bin = join(dir, gltf.buffers[0]?.uri ?? '');
  await fetchTo(`${CDN}/gltf/8k/${id}/${id}.bin`, bin);
  for (const m of gltf.materials) {
    const uri = colorMap(gltf, m);
    if (uri) await fetchTo(`${CDN}/jpg/1k/${id}/${uri.split('/').pop() ?? ''}`, join(dir, uri));
  }
  return { gltf, bin: readFileSync(bin), dir };
}

function colorMap(g: Gltf, m: Gltf['materials'][number] | undefined): string | null {
  const t = m?.pbrMetallicRoughness?.baseColorTexture;
  return t ? (g.images[g.textures[t.index]?.source ?? -1]?.uri ?? null) : null;
}

function read(g: Gltf, bin: Buffer, i: number): number[] {
  const a = g.accessors[i];
  const v = a && g.bufferViews[a.bufferView];
  if (!a || !v) throw new Error(`accessor ${i}`);
  const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type] ?? 1;
  const bytes = { 5121: 1, 5123: 2, 5125: 4, 5126: 4 }[a.componentType] ?? 4;
  const stride = v.byteStride ?? n * bytes;
  const start = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
  return Array.from({ length: a.count * n }, (_, k) => {
    const at = start + Math.floor(k / n) * stride + (k % n) * bytes;
    if (a.componentType === 5126) return bin.readFloatLE(at);
    return bin.readUIntLE(at, bytes);
  });
}

const textures = new Map<string, Uint8Array>();
function texture(file: string): Uint8Array {
  let t = textures.get(file);
  if (!t) {
    t = execFileSync(
      'ffmpeg',
      // prettier-ignore
      ['-v', 'error', '-i', file, '-vf', `scale=${TEX}:${TEX}`, '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'],
      { maxBuffer: TEX * TEX * 4 },
    );
    textures.set(file, t);
  }
  return t;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: V3): V3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

interface Dot {
  p: V3;
  n: V3;
  c: V3; // 선형
}

interface Shell {
  soup: Soup;
  dots: Dot[]; // 원본 표면의 색
}

const linear = (v: number): number => (v / 255) ** 2.2;
const srgb = (v: number): number => Math.round(255 * Math.min(1, v) ** (1 / 2.2));

// 위치가 같은 정점을 합쳐 이어진 덩어리로 나눈다
function shells(g: Gltf, bin: Buffer, dir: string, node: string): Shell[] {
  const nd = g.nodes.find((n) => n.name === node);
  const mesh = nd?.mesh === undefined ? undefined : g.meshes[nd.mesh];
  if (!nd || !mesh) throw new Error(`node ${node}`);
  const out: Shell[] = [];
  for (const prim of mesh.primitives) {
    const uri = colorMap(g, g.materials[prim.material]);
    if (!uri) continue;
    const tex = texture(join(dir, uri));
    const pos = read(g, bin, prim.attributes.POSITION ?? -1);
    const uv = read(g, bin, prim.attributes.TEXCOORD_0 ?? -1);
    const index = read(g, bin, prim.indices);
    const ids = new Map<string, number>();
    const points: V3[] = [];
    const weld = Array.from({ length: pos.length / 3 }, (_, i) => {
      const p = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]] as V3;
      const key = p.map((v) => Math.round(v * 1e4)).join();
      let id = ids.get(key);
      if (id === undefined) {
        id = points.push(p) - 1;
        ids.set(key, id);
      }
      return id;
    });
    const parent = points.map((_, i) => i);
    const root = (i: number): number => {
      while (parent[i] !== i) i = parent[i] = parent[parent[i] as number] as number;
      return i;
    };
    const tris: [number, number, number][] = [];
    for (let i = 0; i < index.length; i += 3)
      tris.push([index[i], index[i + 1], index[i + 2]] as [number, number, number]);
    for (const [a, b, c] of tris) {
      parent[root(weld[a] as number)] = root(weld[b] as number);
      parent[root(weld[b] as number)] = root(weld[c] as number);
    }
    const groups = new Map<number, { shell: Shell; map: Map<number, number> }>();
    for (const t of tris) {
      const k = root(weld[t[0]] as number);
      let e = groups.get(k);
      if (!e) {
        e = { shell: { soup: { pos: [], tris: [], attr: [] }, dots: [] }, map: new Map() };
        groups.set(k, e);
      }
      const { shell, map } = e;
      const w = t.map((v) => weld[v] as number);
      const p = w.map((v) => points[v] as V3) as [V3, V3, V3];
      const cr = cross(sub(p[1], p[0]), sub(p[2], p[0]));
      const area = Math.hypot(...cr) / 2;
      const steps = Math.min(40, Math.max(1, Math.ceil(Math.sqrt(area) / 0.008)));
      for (let a = 0; a < steps; a++)
        for (let b = 0; a + b < steps; b++) {
          const [f, h] = [(a + 1 / 3) / steps, (b + 1 / 3) / steps];
          const m = [1 - f - h, f, h];
          const mix = (get: (k: number) => number): number =>
            m.reduce((s, x, k) => s + x * get(k), 0);
          const u = mix((k) => uv[(t[k] as number) * 2] ?? 0);
          const v = mix((k) => uv[(t[k] as number) * 2 + 1] ?? 0);
          const px = Math.min(TEX - 1, Math.floor((u - Math.floor(u)) * TEX));
          const py = Math.min(TEX - 1, Math.floor((v - Math.floor(v)) * TEX));
          const at = (py * TEX + px) * 3;
          shell.dots.push({
            p: [0, 1, 2].map((k) => mix((i) => p[i as 0 | 1 | 2][k as 0 | 1 | 2])) as V3,
            n: unit(cr),
            c: [0, 1, 2].map((k) => linear(tex[at + k] ?? 0)) as V3,
          });
        }
      if (new Set(w).size < 3) continue;
      shell.soup.tris.push(
        w.map((v) => {
          let i = map.get(v);
          if (i === undefined) {
            i = shell.soup.pos.push([...(points[v] as V3)]) - 1;
            shell.soup.attr.push([]);
            map.set(v, i);
          }
          return i;
        }) as [number, number, number],
      );
    }
    out.push(...[...groups.values()].map((e) => e.shell));
  }
  return out;
}

function box(s: Shell): { size: V3; center: V3 } {
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const p of s.soup.pos)
    for (const k of [0, 1, 2] as const) {
      lo[k] = Math.min(lo[k], p[k] ?? 0);
      hi[k] = Math.max(hi[k], p[k] ?? 0);
    }
  return {
    size: sub(hi, lo),
    center: [0, 1, 2].map((k) => ((lo[k] ?? 0) + (hi[k] ?? 0)) / 2) as V3,
  };
}

interface Corner {
  p: V3;
  n: V3;
  c: V3;
}

// 가장 가까운 같은 방향의 원본 표면 색 여럿의 평균. 삼각형 안쪽으로 조금 당겨 이웃 면의 색이 섞이지 않게 한다
function tint(dots: readonly Dot[], p: V3, n: V3, reach: number): V3 {
  let sum: V3 = [0, 0, 0];
  let total = 0;
  for (const d of dots) {
    const facing = dot(d.n, n);
    if (facing < 0.5) continue;
    const r = Math.hypot(...sub(d.p, p)) / reach;
    const w = facing * Math.exp(-r * r * 3) + 1e-9;
    total += w;
    sum = [sum[0] + d.c[0] * w, sum[1] + d.c[1] * w, sum[2] + d.c[2] * w];
  }
  return total > 0 ? [sum[0] / total, sum[1] / total, sum[2] / total] : [0.2, 0.2, 0.2];
}

type Face = [Corner, Corner, Corner];

function simplify(list: Shell[], target: number): Face[] {
  const soup: Soup = { pos: [], tris: [], attr: [] };
  for (const s of list) {
    const from = soup.pos.length;
    soup.pos.push(...s.soup.pos);
    soup.attr.push(...s.soup.attr);
    for (const t of s.soup.tris) soup.tris.push(t.map((i) => i + from) as [number, number, number]);
  }
  const small = soup.tris.length > target ? decimate(soup, target) : soup;
  return paint(
    small,
    list.flatMap((l) => l.dots),
  );
}

function paint(
  mesh: Soup,
  dots: readonly Dot[],
  hexes: readonly (number | undefined)[] = [],
): Face[] {
  const faces = mesh.tris.map((t) => {
    const p = t.map((i) => mesh.pos[i] as V3) as [V3, V3, V3];
    return { t, p, n: unit(cross(sub(p[1], p[0]), sub(p[2], p[0]))) };
  });
  const at = new Map<number, V3[]>();
  for (const f of faces) for (const i of f.t) at.set(i, [...(at.get(i) ?? []), f.n]);
  return faces.map(({ t, p, n }, f) => {
    const mid = [0, 1, 2].map((k) => p.reduce((s, q) => s + (q[k] ?? 0), 0) / 3) as V3;
    const hex = hexes[f];
    return p.map((q, i) => {
      const near = (at.get(t[i] as number) ?? []).filter((m) => dot(m, n) > CREASE);
      const sum = near.reduce<V3>((s, m) => [s[0] + m[0], s[1] + m[1], s[2] + m[2]], [0, 0, 0]);
      const inside = q.map((v, k) => v + ((mid[k] ?? 0) - v) * 0.3) as V3;
      const reach = Math.max(0.02, Math.hypot(...sub(mid, q)) * 0.5);
      const c =
        hex === undefined
          ? tint(dots, inside, n, reach)
          : ([hex >> 16, (hex >> 8) & 255, hex & 255].map(linear) as V3);
      return { p: q, n: unit(sum), c };
    }) as Face;
  });
}

function dress(cage: readonly Quad[], dots: readonly Dot[]): Face[] {
  const mesh: Soup = { pos: [], tris: [], attr: [] };
  const ids = new Map<string, number>();
  const hexes: (number | undefined)[] = [];
  for (const { p, hex } of cage) {
    const [a, b, c, d] = p.map((q) => {
      const key = q.map((v) => Math.round(v * 1e4)).join();
      const i = ids.get(key) ?? mesh.pos.push(q) - 1;
      ids.set(key, i);
      return i;
    }) as [number, number, number, number];
    mesh.tris.push([a, b, c], [a, c, d]);
    hexes.push(hex, hex);
  }
  return paint(mesh, dots, hexes);
}

async function bake(spec: Spec): Promise<PropMesh> {
  const { gltf, bin, dir } = await source(spec.id);
  const turn = spec.turn ?? ((p: V3): V3 => p);
  const faces: Face[] = [];
  for (const part of spec.parts) {
    const nd = gltf.nodes.find((n) => n.name === part.node);
    const { pick, cage } = part;
    const every = shells(gltf, bin, dir, part.node);
    const picked = every.filter((l) => {
      const b = box(l);
      return pick?.(b.size, b.center) ?? true;
    });
    if (picked.length === 0) throw new Error(`${part.node}: nothing picked`);
    // 노드 둘을 합치는 카메라만 노드의 자리가 뜻이 있다. 나머지는 진열하느라 벌려 놓은 것이다
    const joined = spec.parts.some((p) => p.node !== part.node);
    const off = joined ? (nd?.translation ?? [0, 0, 0]) : [0, 0, 0];
    const made = cage
      ? dress(
          cage,
          every.flatMap((l) => l.dots),
        )
      : simplify(picked, part.tris ?? Infinity);
    for (const f of made)
      faces.push(
        f.map((c) => ({
          ...c,
          n: turn(c.n),
          p: turn([c.p[0] + (off[0] ?? 0), c.p[1] + (off[1] ?? 0), c.p[2] + (off[2] ?? 0)]),
        })) as Face,
      );
  }
  const all = faces.flat();
  const span = (k: 0 | 1 | 2): [number, number] => [
    Math.min(...all.map((c) => c.p[k])),
    Math.max(...all.map((c) => c.p[k])),
  ];
  const [x, y, z] = [span(0), span(1), span(2)];
  const origin: V3 = [(x[0] + x[1]) / 2, (y[0] + y[1]) / 2, z[0]];
  const verts = new Map<string, number>();
  const out = { position: [], uv: [], normal: [], color: [], index: [] } as Record<
    string,
    number[]
  >;
  for (const f of faces) {
    const n = unit(cross(sub(f[1].p, f[0].p), sub(f[2].p, f[0].p)));
    const axis = n.map(Math.abs).indexOf(Math.max(...n.map(Math.abs)));
    for (const c of f) {
      const p = sub(c.p, origin).map((v) => Math.round(v * 1000)) as V3;
      const nn = c.n.map((v) => Math.round(v * 127));
      const uv = axis === 0 ? [p[2], p[1]] : axis === 1 ? [p[0], p[2]] : [p[0], p[1]];
      const col = c.c.map(srgb);
      const key = [...p, ...nn, axis, ...col.map((v) => v >> 3)].join();
      let i = verts.get(key);
      if (i === undefined) {
        i = verts.size;
        verts.set(key, i);
        out.position?.push(...p);
        out.uv?.push(...uv);
        out.normal?.push(...nn);
        out.color?.push(...col);
      }
      out.index?.push(i);
    }
  }
  return {
    position: Int16Array.from(out.position ?? []),
    uv: Int16Array.from(out.uv ?? []),
    normal: Int8Array.from(out.normal ?? []),
    color: Uint8Array.from(out.color ?? []),
    layer: new Uint8Array(verts.size).fill(spec.layer),
    index: Uint16Array.from(out.index ?? []),
  };
}

const meshes: PropMesh[] = [];
for (const [name, i] of Object.entries(PROPS).sort((a, b) => a[1] - b[1])) {
  const m = await bake(SPECS[name as keyof typeof PROPS]);
  meshes[i] = m;
  console.log(`${name}: ${m.index.length / 3} triangles, ${m.position.length / 3} vertices`);
}
const file = packProps(meshes);
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, file);
console.log(`${OUT}: ${(file.length / 1024).toFixed(1)} KB`);
