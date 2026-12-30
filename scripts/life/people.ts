// 사람 몸 굽기: npx tsx scripts/life/people.ts
// MakeHuman 기본 몸(CC0)을 받아 팔다리를 곧게 편 자세로 바꾸고 줄여 public/assets/life/people.bin에 쓴다.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ANKLE,
  ARM,
  Chain,
  HAND,
  HIP,
  HIP_X,
  LEG,
  SHOULDER,
  SHOULDER_X,
  encodePeople,
} from '../../src/neon/peopleFormat';
import type { BodyMesh } from '../../src/neon/peopleFormat';
import { decimate, type Soup } from './decimate';

const COMMIT = 'a8bc2d54ff0ac92e78ff71431b1023eda42bf482';
const ROOT = `https://raw.githubusercontent.com/makehumancommunity/makehuman/${COMMIT}/makehuman/data`;
const RAW = join('data-raw', 'makehuman', COMMIT.slice(0, 7));
const OUT = join('public', 'assets', 'life');
const HEIGHT = 1.7; // m
const SEXES = ['asian-male-young', 'asian-female-young'];
// 부위마다 가까운 몸, 중간 몸의 삼각형 수
const LEVELS = { suit: [1100, 360], head: [560, 150], hands: [300, 56] } as const;

type V3 = [number, number, number];

async function raw(path: string): Promise<string> {
  const file = join(RAW, path.split('/').pop() ?? path);
  if (!existsSync(file)) {
    const res = await fetch(`${ROOT}/${path}`, { headers: { 'User-Agent': 'tile-builder/0.1' } });
    if (!res.ok) throw new Error(`${path}: ${res.status}`);
    mkdirSync(RAW, { recursive: true });
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  return readFileSync(file, 'utf8');
}

function parseObj(text: string): { v: V3[]; groups: Map<string, number[][]> } {
  const v: V3[] = [];
  const groups = new Map<string, number[][]>();
  let faces: number[][] = [];
  for (const line of text.split('\n')) {
    const p = line.trim().split(/\s+/);
    if (p[0] === 'v') v.push([Number(p[1]), Number(p[2]), Number(p[3])]);
    else if (p[0] === 'g') {
      const name = p[1] ?? '';
      faces = groups.get(name) ?? [];
      groups.set(name, faces);
    } else if (p[0] === 'f') faces.push(p.slice(1).map((q) => parseInt(q, 10) - 1));
  }
  return { v, groups };
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
const mix = (a: V3, b: V3, t: number): V3 =>
  [0, 1, 2].map((k) => (a[k] ?? 0) + ((b[k] ?? 0) - (a[k] ?? 0)) * t) as V3;
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3): number => Math.hypot(...a);
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

interface Bone {
  from: V3;
  dir: V3;
  length: number;
  to: V3;
  want: number; // 편 자세에서의 길이
}
const bone = (from: V3, end: V3, to: V3, want: number): Bone => {
  const d = sub(end, from);
  const l = len(d);
  return { from, dir: d.map((x) => x / l) as V3, length: l, to, want };
};
const DOWN: V3 = [0, -1, 0];
// dir을 아래로 돌리는 가장 짧은 회전, 길이 방향으로만 늘인다
function unbend(b: Bone, p: V3): V3 {
  const r = sub(p, b.from);
  const c = dot(b.dir, DOWN);
  const ax = cross(b.dir, DOWN);
  const k = 1 / (1 + c);
  const xr = cross(ax, r);
  const turned = add(add(r.map((x) => x * c) as V3, xr), ax.map((x) => x * dot(ax, r) * k) as V3);
  turned[1] *= b.want / b.length;
  return add(b.to, turned);
}
const along = (b: Bone, p: V3): number => dot(sub(p, b.from), b.dir) / b.length;

async function body(target: string): Promise<BodyMesh[]> {
  const { v, groups } = parseObj(await raw('3dobjs/base.obj'));
  for (const line of (await raw(`targets/macrodetails/${target}.target`)).split('\n')) {
    const [i, x, y, z] = line.trim().split(/\s+/).map(Number);
    const p = v[i ?? -1];
    if (!line.startsWith('#') && p && z !== undefined) v[i as number] = add(p, [x ?? 0, y ?? 0, z]);
  }
  const used = new Set((groups.get('body') ?? []).flat());
  const ys = [...used].map((i) => (v[i] as V3)[1]);
  const [lo, hi] = [Math.min(...ys), Math.max(...ys)];
  const k = HEIGHT / (hi - lo);
  const joint = (name: string): V3 => {
    const ids = [...new Set((groups.get(`joint-${name}`) ?? []).flat())];
    if (ids.length === 0) throw new Error(`joint ${name}`);
    const s = ids.reduce<V3>((m, i) => add(m, v[i] as V3), [0, 0, 0]);
    return at(s.map((x) => x / ids.length) as V3);
  };
  const zOff = 0.02;
  const at = (p: V3): V3 => [p[0] * k, (p[1] - lo) * k, p[2] * k - zOff];

  // u: 0 몸통, 1 윗마디, 2 아랫마디, 3 발. chain 1 다리, 2 팔, 3 머리
  const pose = (q: V3): { p: V3; chain: number; u: number } => {
    const s = q[0] < 0 ? 'r' : 'l';
    const sx = q[0] < 0 ? -1 : 1;
    const [sh, el, wr] = [joints[s].shoulder, joints[s].elbow, joints[s].hand];
    const upper = bone(sh, el, [sx * SHOULDER_X, SHOULDER, 0], ARM);
    const fore = bone(el, wr, [sx * SHOULDER_X, SHOULDER - ARM, 0], HAND);
    const out: V3 = [sx * Math.abs(upper.dir[1]), Math.abs(upper.dir[0]), 0];
    const side = dot(sub(q, sh), out) / k;
    const t = along(upper, q);
    const inArm = q[1] > 0.6 ? smooth(-1.0, -0.66, side) * smooth(-0.12, 0.3, t) : 0;
    const drop = SHOULDER - sh[1];
    const lift = q[1] > 1 ? smooth(HIP, sh[1], q[1]) * drop : 0;
    const base: V3 = [q[0], q[1] + lift, q[2]];
    if (inArm > 0) {
      const f = smooth(-0.14, 0.14, along(fore, q));
      const arm = mix(unbend(upper, q), unbend(fore, q), f);
      return { p: mix(base, arm, inArm), chain: inArm > 0.02 ? 2 : 0, u: inArm + f };
    }
    if (q[1] > joints.neck[1] - 0.01) {
      return { p: base, chain: 3, u: smooth(joints.neck[1], joints.head[1], q[1]) };
    }
    const [hip, knee, ankle] = [joints[s].hip, joints[s].knee, joints[s].ankle];
    const th = bone(hip, knee, [sx * HIP_X, HIP, 0], LEG);
    const sn = bone(knee, ankle, [sx * HIP_X, HIP - LEG, 0], LEG);
    const w =
      smooth(-0.22, 0.2, along(th, q)) *
      smooth(0, 0.035, Math.abs(q[0]) + 0.02 * smooth(hip[1] - 0.05, hip[1] - 0.12, q[1]));
    if (w <= 0 || q[1] > hip[1] + 0.1) {
      const fit = HIP - hip[1];
      return {
        p: [q[0], q[1] + fit * (1 - smooth(hip[1], sh[1], q[1])) + lift, q[2]],
        chain: 0,
        u: 0,
      };
    }
    const f = smooth(-0.13, 0.13, along(sn, q));
    const g = smooth(0.92, 1.04, along(sn, q));
    const leg = mix(unbend(th, q), unbend(sn, q), f);
    const foot = add([sx * HIP_X, ANKLE, 0], sub(q, ankle));
    foot[1] = Math.max(foot[1], 0);
    const rest: V3 = [q[0], q[1] + HIP - hip[1], q[2]];
    return { p: mix(rest, mix(leg, foot, g), w), chain: 1, u: w + f + g };
  };
  const limb = (s: string) => ({
    shoulder: joint(`${s}-shoulder`),
    elbow: joint(`${s}-elbow`),
    hand: joint(`${s}-hand`),
    hip: joint(`${s}-upper-leg`),
    knee: joint(`${s}-knee`),
    ankle: joint(`${s}-ankle`),
  });
  const joints = { l: limb('l'), r: limb('r'), neck: joint('neck'), head: joint('head') };

  const teeth = [
    ...new Set(
      (groups.get('helper-lower-teeth') ?? [])
        .concat(groups.get('helper-upper-teeth') ?? [])
        .flat(),
    ),
  ].map((i) => at(v[i] as V3));
  const mouth = {
    y0: Math.min(...teeth.map((q) => q[1])),
    y1: Math.max(...teeth.map((q) => q[1])),
    z: Math.max(...teeth.map((q) => q[2])),
  };
  const inMouth = (q: V3): boolean =>
    Math.abs(q[0]) < 0.036 &&
    q[1] > mouth.y0 - 0.012 &&
    q[1] < mouth.y1 + 0.012 &&
    q[2] < mouth.z - 0.004 - 0.045 * (q[0] / 0.036) ** 2 &&
    q[2] > 0.01;
  const midY = (mouth.y0 + mouth.y1) / 2;
  const onLip = (q: V3): number =>
    q[2] > mouth.z - 0.004 && (q[0] / 0.024) ** 2 + ((q[1] - midY + 0.001) / 0.0095) ** 2 < 1
      ? 1
      : 0;

  const take = (
    faces: readonly number[][],
    keep: (q: V3) => boolean,
    tag: (q: V3) => number = () => 0,
  ): Soup => {
    const map = new Map<number, number>();
    const out: Soup = { pos: [], tris: [], attr: [] };
    for (const f of faces) {
      const qs = f.map((i) => at(v[i] as V3));
      if (!qs.every(keep) || qs.every(inMouth)) continue;
      const ids = f.map((i, n) => {
        let id = map.get(i);
        if (id === undefined) {
          const { p, chain, u } = pose(qs[n] as V3);
          id = out.pos.push(p) - 1;
          out.attr.push([chain, u, tag(qs[n] as V3)]);
          map.set(i, id);
        }
        return id;
      });
      for (let i = 2; i < ids.length; i++) out.tris.push([ids[0], ids[i - 1], ids[i]] as V3);
    }
    return out;
  };
  const all = groups.get('body') ?? [];
  const wrist = (q: V3): number => {
    const j = joints[q[0] < 0 ? 'r' : 'l'];
    return along(bone(j.elbow, j.hand, [0, 0, 0], 1), q);
  };
  const reach = Math.abs(joints.l.elbow[0]);
  const parts = {
    suit: take(groups.get('helper-tights') ?? [], () => true),
    head: take(all, (q) => q[1] > joints.neck[1] - 0.03 && Math.abs(q[0]) < 0.12, onLip),
    hands: take(all, (q) => Math.abs(q[0]) > reach && wrist(q) > 0.86),
  };
  const eyes = take(
    [...(groups.get('helper-l-eye') ?? []), ...(groups.get('helper-r-eye') ?? [])],
    () => true,
    () => 2,
  );
  const out: BodyMesh[] = [];
  for (const level of [0, 1])
    for (const name of ['suit', 'head', 'hands'] as const) {
      const src = parts[name];
      const face = (p: readonly number[]): number =>
        name === 'head' ? ((p[2] ?? 0) > 0.03 && (p[1] ?? 0) > 1.46 ? 5 : 1) : 1;
      const m = decimate(src, LEVELS[name][level] ?? 0, face);
      console.log(target, name, level, src.tris.length, '->', m.tris.length, 'verts', m.pos.length);
      if (name === 'head') {
        const e = decimate(eyes, level === 0 ? 40 : 16);
        const n = m.pos.length;
        m.pos.push(...e.pos);
        m.attr.push(...e.attr);
        m.tris.push(...e.tris.map((t) => t.map((i) => i + n) as V3));
      }
      out.push({
        pos: m.pos.flat(),
        chain: m.attr.map((a) =>
          (a[2] ?? 0) > 1.5 ? Chain.eye : (a[2] ?? 0) > 0.5 ? Chain.lip : Math.round(a[0] ?? 0),
        ),
        u: m.attr.map((a) => a[1] ?? 0),
        index: m.tris.flat(),
      });
    }
  return out;
}

const meshes = [];
for (const s of SEXES) meshes.push(...(await body(s)));
mkdirSync(OUT, { recursive: true });
const bytes = encodePeople(meshes);
writeFileSync(join(OUT, 'people.bin'), bytes);
console.log(join(OUT, 'people.bin'), bytes.length, 'bytes');
