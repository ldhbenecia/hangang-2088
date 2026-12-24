import * as THREE from 'three';
import { Builder } from './robotBuilder';

export const PED_TRIS = 152; // 먼 몸 한 사람
export const DOT_TRIS = 6; // 멀리 있는 한 사람
export const NEAR_TRIS_MAX = 760; // 가까운 몸 한 사람

export const Part = {
  body: 0,
  head: 1,
  umbrella: 2,
  legs: 4,
  arms: 5,
  device: 6,
  top: 7, // 여기부터 가까운 몸
  skin: 8,
  hair: 9,
  pants: 10,
  shoe: 11,
  backpack: 12, // 12~15는 사람마다 있거나 없다
  longHair: 13,
  coat: 14,
  tote: 15,
  eye: 16,
  shaft: 17,
  dotLegs: 18, // 18~20은 멀리서 카메라를 보는 판
  dotTop: 19,
  dotHead: 20,
} as const;

// 가까운 몸의 aPivot.w. 소수부는 걸음 위상(0 또는 0.5)
export const Limb = { fixed: -2, thigh: 10, shin: 20, foot: 30, arm: 40, forearm: 50 } as const;
export const HIP = 0.87; // m
export const LEG = 0.4; // m, 허벅지와 정강이가 같다
export const ARM = 0.27; // m
export const SHOULDER = 1.4; // m
export const STRIDE = 5.2; // rad/m, 걸음 위상이 몸이 간 거리 1 m에 도는 각
const UMB_R = 0.5; // m, 펼친 장우산의 반지름
const UMB_RIM = 1.86; // m
const UMB_TOP = 2.08;
export const RUN_STRIDE = 0.58; // 달릴 때 STRIDE에 곱한다. 한 주기에 2.1 m
const RUN_STANCE = 0.35;
export const STANCE = 0.6; // 한 걸음 주기에서 발이 땅에 붙은 몫

// 엉덩이 높이 0.85 m. 다리와 팔은 aPivot에서 셰이더가 흔든다(w: 위상, 0과 1은 반대 박자)
export function pedestrianGeometry(): THREE.BufferGeometry {
  const B = new Builder();
  for (const [sx, ph] of [
    [-1, 0],
    [1, 1],
  ] as const) {
    B.piv = [sx * 0.08, 0.85, 0, ph];
    loft(
      B,
      4,
      Part.legs,
      [
        [0, 0.055, 0.075, 0.01],
        [0.45, 0.062, 0.07],
        [0.88, 0.085, 0.095],
      ],
      sx * 0.08,
    );
    B.piv = [sx * 0.235, 1.38, 0, 1 - ph];
    loft(
      B,
      4,
      Part.arms,
      [
        [0.82, 0.036, 0.042],
        [1.43, 0.058, 0.062],
      ],
      sx * 0.225,
    );
  }
  B.piv = [0, 0, 0, -1];
  loft(B, 6, Part.body, [
    [0.82, 0.17, 0.125],
    [1.08, 0.155, 0.11],
    [1.34, 0.2, 0.128],
    [1.5, 0.055, 0.055],
  ]);
  loft(B, 6, Part.head, [
    [1.47, 0.05, 0.055],
    [1.59, 0.08, 0.093, 0.004],
    [1.74, 0.07, 0.085],
  ]);
  loft(B, 6, Part.hair, [
    [1.67, 0.092, 0.108, -0.004],
    [1.74, 0.076, 0.092, -0.006],
    [1.79, 0, 0, -0.008],
  ]);
  loft(
    B,
    3,
    Part.hair,
    [
      [1.53, 0.076, 0.092, -0.014],
      [1.69, 0.092, 0.108, -0.004],
    ],
    0,
    Math.PI * 0.45,
    Math.PI * 1.55,
  );
  loft(B, 6, Part.umbrella, [
    [UMB_RIM, UMB_R, UMB_R],
    [2.0, 0.33, 0.33],
    [UMB_TOP, 0, 0],
  ]);
  B.box(0.1, 0.17, 1.12, 1.12, 0.12, 0.24, Part.device, ['py']);
  return toGeometry(B);
}

function toGeometry(B: Builder): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(B.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(B.nrm, 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(B.part, 1));
  g.setAttribute('aPivot', new THREE.Float32BufferAttribute(B.pivot, 4));
  return g;
}

type Ring = readonly [y: number, rx: number, rz: number, z?: number];

// 타원 단면을 쌓아 법선을 부드럽게 이은 껍데기. 각도 0이 앞(+z)
function loft(
  B: Builder,
  n: number,
  part: number,
  rings: readonly Ring[],
  x = 0,
  a0 = 0,
  a1 = Math.PI * 2,
): void {
  const at = (i: number, k: number): { p: number[]; n: number[] } => {
    const [y, rx, rz, z = 0] = rings[k] as Ring;
    const a = a0 + ((a1 - a0) * i) / n;
    const lo = rings[Math.max(k - 1, 0)] as Ring;
    const hi = rings[Math.min(k + 1, rings.length - 1)] as Ring;
    const slope = (hi[1] + hi[2] - lo[1] - lo[2]) / 2 / (hi[0] - lo[0] || 1);
    const v = new THREE.Vector3(Math.sin(a) * rz, 0, Math.cos(a) * rx).normalize();
    v.y = -slope;
    v.normalize();
    return { p: [x + Math.sin(a) * rx, y, z + Math.cos(a) * rz], n: v.toArray() };
  };
  for (let k = 0; k + 1 < rings.length; k++)
    for (let i = 0; i < n; i++) {
      const [a, b, c, d] = [at(i, k), at(i + 1, k), at(i + 1, k + 1), at(i, k + 1)];
      const top = (rings[k + 1] as Ring)[1] === 0;
      const bottom = (rings[k] as Ring)[1] === 0;
      for (const q of top ? [a, b, c] : bottom ? [a, c, d] : [a, b, c, a, c, d]) {
        B.pos.push(...q.p);
        B.nrm.push(...q.n);
        B.part.push(part);
        B.pivot.push(...B.piv);
      }
    }
}

export function nearPedestrianGeometry(): THREE.BufferGeometry {
  const B = new Builder();
  const knee = HIP - LEG;
  const ankle = knee - LEG;
  for (const [sx, ph] of [
    [-1, 0],
    [1, 0.5],
  ] as const) {
    const x = sx * 0.085;
    B.piv = [x, HIP, 0, Limb.thigh + ph];
    loft(
      B,
      6,
      Part.pants,
      [
        [knee - 0.02, 0.055, 0.06],
        [HIP - 0.12, 0.08, 0.088],
        [HIP + 0.03, 0.082, 0.09],
      ],
      x,
    );
    B.piv = [x, HIP, 0, Limb.shin + ph];
    loft(
      B,
      6,
      Part.pants,
      [
        [ankle - 0.01, 0.045, 0.05],
        [knee - 0.13, 0.052, 0.062, -0.01],
        [knee + 0.03, 0.055, 0.06],
      ],
      x,
    );
    B.piv = [x, HIP, 0, Limb.foot + ph];
    loft(
      B,
      8,
      Part.shoe,
      [
        [0, 0.045, 0.13, 0.05],
        [0.045, 0.046, 0.125, 0.045],
        [0.1, 0.04, 0.055, 0],
        [0.1, 0, 0, 0],
      ],
      x,
    );
    const ax = sx * 0.215;
    const elbow = SHOULDER - ARM;
    const arm = (ph + 0.5) % 1; // 팔은 반대쪽 다리와 함께 나간다
    B.piv = [ax, SHOULDER, 0, Limb.arm + arm];
    loft(
      B,
      6,
      Part.top,
      [
        [elbow - 0.02, 0.042, 0.044],
        [SHOULDER - 0.06, 0.052, 0.058],
        [SHOULDER + 0.025, 0.036, 0.042],
        [SHOULDER + 0.04, 0, 0],
      ],
      ax,
    );
    B.piv = [ax, SHOULDER, 0, Limb.forearm + arm];
    loft(
      B,
      6,
      Part.top,
      [
        [elbow - 0.23, 0.032, 0.034],
        [elbow + 0.02, 0.042, 0.044],
      ],
      ax,
    );
    loft(
      B,
      6,
      Part.skin,
      [
        [elbow - 0.33, 0, 0, 0.01],
        [elbow - 0.29, 0.022, 0.038, 0.01],
        [elbow - 0.22, 0.026, 0.03],
      ],
      ax,
    );
  }
  B.piv = [0, 0, 0, Limb.fixed];
  loft(B, 10, Part.pants, [
    [0.8, 0.13, 0.1],
    [0.97, 0.152, 0.108],
  ]);
  loft(B, 10, Part.top, [
    [0.9, 0.165, 0.118],
    [1.08, 0.146, 0.102],
    [1.29, 0.186, 0.122],
    [1.41, 0.176, 0.098],
    [1.47, 0.075, 0.066],
    [1.48, 0, 0],
  ]);
  loft(B, 8, Part.coat, [
    [0.56, 0.215, 0.17],
    [0.95, 0.17, 0.124],
  ]);
  loft(B, 6, Part.skin, [
    [1.44, 0.05, 0.052],
    [1.55, 0.046, 0.05],
  ]);
  loft(B, 8, Part.skin, [
    [1.5, 0, 0, 0.02],
    [1.525, 0.045, 0.055, 0.018],
    [1.6, 0.073, 0.088, 0.004],
    [1.67, 0.076, 0.092],
    [1.72, 0.06, 0.075],
  ]);
  B.tri([-0.014, 1.595, 0.088], [0.014, 1.595, 0.088], [0, 1.6, 0.115], Part.skin);
  B.tri([0.014, 1.595, 0.088], [0, 1.64, 0.092], [0, 1.6, 0.115], Part.skin);
  B.tri([0, 1.64, 0.092], [-0.014, 1.595, 0.088], [0, 1.6, 0.115], Part.skin);
  for (const x of [-0.03, 0.03])
    B.box(x - 0.011, x + 0.011, 1.632, 1.645, 0.0905, 0.0905, Part.eye, ['pz']);
  loft(B, 8, Part.hair, [
    [1.675, 0.087, 0.103, -0.004],
    [1.73, 0.079, 0.093, -0.006],
    [1.768, 0.045, 0.055, -0.008],
    [1.778, 0, 0, -0.008],
  ]);
  loft(
    B,
    6,
    Part.hair,
    [
      [1.54, 0.066, 0.082, -0.012],
      [1.6, 0.084, 0.1, -0.006],
      [1.68, 0.087, 0.103, -0.004],
    ],
    0,
    Math.PI * 0.42,
    Math.PI * 1.58,
  );
  loft(
    B,
    5,
    Part.longHair,
    [
      [1.36, 0.08, 0.1, -0.035],
      [1.5, 0.092, 0.108, -0.02],
      [1.64, 0.09, 0.106, -0.004],
    ],
    0,
    Math.PI * 0.45,
    Math.PI * 1.55,
  );
  loft(B, 8, Part.backpack, [
    [0.98, 0.1, 0.05, -0.16],
    [1.03, 0.135, 0.075, -0.165],
    [1.3, 0.13, 0.07, -0.165],
    [1.4, 0.07, 0.04, -0.15],
    [1.4, 0, 0, -0.15],
  ]);
  for (const x of [-0.1, 0.1]) {
    const w = 0.018;
    const [low, mid, top] = [0.1, 0.125, 0.085]; // m, 몸통 앞면 바로 바깥
    B.quad(
      [x - w, 1.08, low],
      [x + w, 1.08, low],
      [x + w, 1.3, mid],
      [x - w, 1.3, mid],
      Part.backpack,
    );
    B.quad(
      [x - w, 1.3, mid],
      [x + w, 1.3, mid],
      [x + w, 1.45, top],
      [x - w, 1.45, top],
      Part.backpack,
    );
  }
  B.box(-0.3, -0.2, 0.74, 1.0, -0.15, 0.15, Part.tote);
  B.bar([-0.245, 1.0, 0.02], [-0.12, 1.45, 0.02], 0.025, Part.tote);
  loft(B, 8, Part.umbrella, [
    [UMB_RIM, UMB_R, UMB_R],
    [1.97, 0.41, 0.41],
    [2.05, 0.23, 0.23],
    [UMB_TOP, 0, 0],
  ]);
  for (let i = 0; i < 8; i++) {
    const [a, b] = [(i / 8) * Math.PI * 2, ((i + 1) / 8) * Math.PI * 2];
    B.tri(
      [Math.sin(b) * UMB_R, UMB_RIM, Math.cos(b) * UMB_R],
      [Math.sin(a) * UMB_R, UMB_RIM, Math.cos(a) * UMB_R],
      [0, UMB_TOP - 0.03, 0],
      Part.umbrella,
    ); // 아래에서 올려다보는 안쪽
  }
  B.bar([0.2, 1.22, 0.24], [0, 2.05, 0], 0.018, Part.shaft);
  B.box(0.18, 0.25, 1.235, 1.245, 0.24, 0.36, Part.device, ['py', 'nz', 'pz', 'px', 'nx']);
  return toGeometry(B);
}

// 발목이 갈 자리 (앞, 위), 엉덩이에서 잰 m. 디딘 발은 몸이 간 만큼 정확히 뒤로 간다. 셰이더 식과 같다
export function footAt(q: number): readonly [z: number, y: number] {
  const half = (STANCE * ((Math.PI * 2) / STRIDE)) / 2;
  const u = (q - STANCE) / (1 - STANCE);
  if (q < STANCE) return [half - (2 * half * q) / STANCE, 0];
  const s = u * u * (3 - 2 * u);
  return [-half + 2 * half * s, 0.11 * Math.sin(u * Math.PI)];
}

// 카메라에 닿을 듯한 몸을 점묘로 지운다. 반투명이 아니라 그리는 순서와 드로콜이 그대로다
export const NEAR_FADE_GLSL =
  'if (vFade < 1.0 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) >= vFade) discard;';

export const NEAR_GLSL = /* glsl */ `
vec2 pedTurn(vec2 zy, float a) { // 앞으로 a만큼 돌린다. zy = (앞, 위)
  float c = cos(a);
  float s = sin(a);
  return vec2(zy.x * c - zy.y * s, zy.y * c + zy.x * s);
}
void pedLimb(inout vec3 v, inout vec3 n, vec4 pv, float cycle, float moving, float sit, float held, float tall, float run) {
  float q = fract(cycle + fract(pv.w));
  vec2 p = vec2(v.z, v.y - pv.y);
  vec2 m = vec2(n.z, n.y);
  if (pv.w < 39.5) {
    float st = mix(${STANCE.toFixed(2)}, ${RUN_STANCE.toFixed(2)}, run);
    float half_ = st * ${(Math.PI / STRIDE).toFixed(5)} / mix(1.0, ${RUN_STRIDE.toFixed(2)}, run) / tall;
    float u = clamp((q - st) / (1.0 - st), 0.0, 1.0);
    float z = q < st ? mix(half_, -half_, q / st) : mix(-half_, half_, smoothstep(0.0, 1.0, u));
    float reach = ${(LEG * 2 - 0.002).toFixed(4)};
    z *= moving;
    float y = -${(LEG * 2).toFixed(2)} + 0.035 * moving + mix(0.11, 0.3, run) * sin(u * 3.14159) * moving;
    y = max(y, -sqrt(max(reach * reach - z * z, 0.01))); // 다리가 닿지 않으면 뒤꿈치가 들린다
    float bend = acos(clamp(length(vec2(z, y)) / ${(LEG * 2).toFixed(2)}, 0.0, 1.0));
    float base = atan(z, -y);
    bool ground = sit > 0.6; // 돗자리에 무릎을 세우고 앉는다
    float thigh = ground ? 1.95 : sit > 0.0 ? 1.45 : base + bend;
    float shin = ground ? 1.19 : sit > 0.0 ? 0.05 : base - bend;
    float foot = sit > 0.0 ? 0.0 : (u > 0.0 ? shin * 0.6 : min(shin + 0.2, 0.0) * 0.5) * moving;
    if (pv.w < 19.5) {
      p = pedTurn(p, thigh);
      m = pedTurn(m, thigh);
    } else {
      vec2 knee = pedTurn(vec2(0.0, -${LEG.toFixed(2)}), thigh);
      vec2 ankle = knee + pedTurn(vec2(0.0, -${LEG.toFixed(2)}), shin);
      bool sole = pv.w > 29.5;
      float a = sole ? foot : shin;
      p = (sole ? ankle : knee) + pedTurn(p + vec2(0.0, sole ? ${(LEG * 2).toFixed(2)} : ${LEG.toFixed(2)}), a);
      m = pedTurn(m, a);
    }
  } else {
    float arm = mix(0.42, 0.75, run) * cos(q * 6.28318) * moving;
    float elbow = 0.12 + mix(0.3, 1.25, run) * moving + 0.25 * max(arm, 0.0);
    if (sit > 0.0) { arm = 0.45; elbow = 0.75; }
    if (held > 0.0 && pv.x > 0.0) { arm = 0.25; elbow = 1.35; } // 우산이나 단말을 든 오른팔
    if (pv.w > 49.5) {
      vec2 e = vec2(0.0, -${ARM.toFixed(2)});
      p = e + pedTurn(p - e, elbow);
      m = pedTurn(m, elbow);
    }
    p = pedTurn(p, arm);
    m = pedTurn(m, arm);
  }
  v.z = p.x;
  v.y = pv.y + p.y;
  n.z = m.x;
  n.y = m.y;
}
`;

export function dotPedestrianGeometry(): THREE.BufferGeometry {
  const B = new Builder();
  B.piv = [0, 0, 0, -1];
  B.box(-0.13, 0.13, 0, 0.86, 0, 0, Part.dotLegs, ['pz']);
  B.box(-0.24, 0.24, 0.84, 1.46, 0, 0, Part.dotTop, ['pz']);
  B.box(-0.1, 0.1, 1.46, 1.72, 0, 0, Part.dotHead, ['pz']);
  return toGeometry(B);
}
