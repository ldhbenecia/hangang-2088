import { Chain, type BodyKit } from './peopleFormat';
import {
  OUTFITS,
  type Outfit,
  scalp,
  hairdo,
  shoes,
  device,
  umbrella,
  isLeg,
  isArm,
} from './peopleOutfits';
import { Part, Sewing, TORSO, HEAD, smooth, type Spot, drape, plainKit } from './peopleSewing';

export const DOT_TRIS = 6; // 멀리 있는 한 사람
export const LODS = 3; // 0 다듬은 몸, 1 가까운 몸, 2 중간 몸

const FACE_PARTS: Readonly<Record<number, number>> = {
  [Chain.eye]: Part.eye,
  [Chain.lip]: Part.lip,
};

export function sewOutfit(o: Outfit, kit: BodyKit, lod: number): Sewing {
  const eyes = kit.head.chain.flatMap((c, i) =>
    c === Chain.eye && (kit.head.pos[i * 3] ?? 0) > 0 ? [i * 3] : [],
  );
  const mean = (k: number): number =>
    eyes.reduce((t, i) => t + (kit.head.pos[i + k] ?? 0), 0) / eyes.length;
  const front = Math.max(...eyes.map((i) => kit.head.pos[i + 2] ?? 0));
  const B = eyes.length > 0 ? new Sewing(lod, [mean(0), mean(1), front]) : new Sewing(lod);
  const { on, lift } = scalp(B.eye, o.hair);
  const covered = o.name === 'hoodie' || o.name === 'raincoat' || o.name === 'poncho';
  const slim = (s: Spot): number =>
    o.skirted && s.y < 1.0 && !isArm(s) ? -0.008 * smooth(0.6, 0.72, s.y) : o.puff(s);
  drape(B, kit.suit, (s) => (isLeg(s) && s.u > 2.3 ? -1 : o.suit(s)), slim);
  drape(
    B,
    kit.head,
    (s) => FACE_PARTS[s.chain] ?? (on(s) ? Part.hair : Part.skin),
    (s) => (s.chain === Chain.head ? lift(s) : 0),
  );
  if (o.over) drape(B, kit.suit, o.over, (s) => 0.032 + 0.014 * smooth(1.1, 0.9, s.y));
  const bare = (s: Spot): number =>
    o.name === 'cyborg' || (o.name === 'clubber' && s.x > 0) ? Part.metal : (o.hands ?? Part.skin);
  drape(B, kit.hands, bare, () => (o.hands === undefined ? 0 : 0.003));
  if (!covered) hairdo(B, o.hair);
  shoes(B, o.shoe);
  o.wear(B);
  if (lod < 2) {
    device(B);
    const [x, y, z] = B.eye;
    B.both((sx) =>
      B.quad(
        [sx * x - 0.015, y + 0.0165, z + 0.006],
        [sx * x + 0.015, y + 0.0165, z + 0.006],
        [sx * x + 0.014, y + 0.0215, z + 0.004],
        [sx * x - 0.014, y + 0.0215, z + 0.004],
        Part.brow,
        HEAD,
      ),
    );
  }
  umbrella(B);
  return B;
}

function dots(): Sewing {
  const B = new Sewing(2);
  const plate = (w: number, y0: number, y1: number, part: number): void =>
    B.quad([-w, y0, 0], [w, y0, 0], [w, y1, 0], [-w, y1, 0], part, TORSO);
  plate(0.13, 0, 0.86, Part.dotLegs);
  plate(0.24, 0.84, 1.46, Part.dotTop);
  plate(0.1, 1.46, 1.72, Part.dotHead);
  return B;
}

export const TPL_ROW = 512; // 몸 텍스처 한 줄의 정점 수(정점마다 텍셀 3개)
export interface PeopleTemplates {
  data: Float32Array; // [위치 xyz, 부위] [법선 xyz, 0] [뼈, u, 좌우, 0]
  rows: number;
  start: number[]; // 옷마다 첫 정점
  lods: (readonly [from: number, count: number])[][]; // [옷][단계], from은 그 옷의 첫 정점에서
  dot: number;
}

// kits는 [성별][단계]. 없으면 모든 단계를 코드로 만든 몸으로 그린다
export function buildPeople(kits: BodyKit[][] | null): PeopleTemplates {
  const plain = plainKit();
  const chunks: Sewing[] = [];
  const start: number[] = [];
  const lods: PeopleTemplates['lods'] = [];
  let at = 0;
  for (const o of OUTFITS) {
    start.push(at);
    let from = 0;
    lods.push(
      Array.from({ length: LODS }, (_, lod) => {
        const B = sewOutfit(o, kits?.[o.female ? 1 : 0]?.[lod] ?? plain, lod);
        chunks.push(B);
        const range = [from, B.part.length] as const;
        from += B.part.length;
        return range;
      }),
    );
    at += from;
  }
  chunks.push(dots());
  const dot = at;
  at += DOT_TRIS * 3;
  const rows = Math.ceil(at / TPL_ROW);
  const data = new Float32Array(rows * TPL_ROW * 12);
  let k = 0;
  for (const B of chunks)
    for (let i = 0; i < B.part.length; i++, k += 12) {
      const x = B.pos[i * 3] ?? 0;
      data.set([x, B.pos[i * 3 + 1] ?? 0, B.pos[i * 3 + 2] ?? 0, B.part[i] ?? 0], k);
      data.set([B.nrm[i * 3] ?? 0, B.nrm[i * 3 + 1] ?? 0, B.nrm[i * 3 + 2] ?? 0, 0], k + 4);
      data.set([B.bone[i] ?? 0, B.u[i] ?? 0, x < 0 ? -1 : 1, 0], k + 8);
    }
  return { data, rows, start, lods, dot };
}
