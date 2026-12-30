import {
  HUE_MAX,
  LUMA_MAX,
  MACRO_PERIOD,
  type BakedLayer,
  type MaterialLayer,
  type MaterialSet,
} from './shared';

const list = (type: string, v: readonly string[]): string =>
  `${type}[${v.length}](${v.join(', ')})`;

// 조각 셰이더의 전역에 넣는다. 함수는 floorSurface / wallSurface, 유니폼은 uFloor… / uWall…
// p는 m 단위 평면 좌표(바닥은 xz, 벽은 (벽을 따라간 거리, -높이)). dx, dy는 분기 밖에서 구한 dFdx(p), dFdy(p)
export function surfaceGlsl(
  set: MaterialSet,
  layers: readonly MaterialLayer[],
  baked: readonly BakedLayer[],
  macro: number, // 큰 얼룩으로 쓸 층
): string {
  const U = set === 'floor' ? 'uFloor' : 'uWall';
  const S = set === 'floor' ? 'FloorSurface' : 'WallSurface';
  const C = set.toUpperCase();
  const n = layers.length;
  return /* glsl */ `
uniform highp sampler2DArray ${U}Detail;
uniform highp sampler2DArray ${U}Hue;
uniform float ${U}Mix;
const float ${C}_PERIOD[${n}] = ${list(
    'float',
    layers.map((l) => l.period.toFixed(1)),
  )};
const float ${C}_LOOSE[${n}] = ${list(
    'float',
    layers.map((l) => (l.loose ? '1.0' : '0.0')),
  )};
const float ${C}_ROUGH[${n}] = ${list(
    'float',
    baked.map((b) => b.rough.toFixed(3)),
  )};
const vec3 ${C}_COLOR[${n}] = ${list(
    'vec3',
    baked.map((b) => `vec3(${b.color.map((v) => v.toFixed(4)).join(', ')})`),
  )};
struct ${S} {
  vec3 tint; // 바탕색에 곱한다. 평균 1
  vec2 slope; // p 축을 따라 기운 정도
  float rough; // 거칠기에 더한다. 평균 0
};
${S} ${set}Surface(int layer, vec2 p, vec2 dx, vec2 dy) {
  ${S} s = ${S}(vec3(1.0), vec2(0.0), 0.0);
  float px = max(length(dx), length(dy)); // 한 픽셀이 덮는 m
  float period = ${C}_PERIOD[layer];
  float seen = ${U}Mix * (1.0 - smoothstep(0.12, 0.4, px / period));
  float wide = ${U}Mix * (1.0 - smoothstep(1.0, 6.0, px));
  if (wide <= 0.0) return s;
  float k = 1.0 / ${MACRO_PERIOD.toFixed(1)};
  float macro = textureGrad(${U}Detail, vec3(p * k, ${macro.toFixed(1)}), dx * k, dy * k).r * ${LUMA_MAX.toFixed(1)} - 1.0;
  s.tint *= 1.0 + 0.5 * wide * clamp(macro, -0.6, 0.6);
  if (seen <= 0.0) return s;
  k = 1.0 / period;
  float l = float(layer);
  float w = ${C}_LOOSE[layer] * smoothstep(-0.12, 0.12, macro);
  vec4 d = vec4(0.0);
  vec3 hue = vec3(0.0);
  if (w < 1.0) { // 쓰이지 않는 쪽은 읽지 않는다
    d = textureGrad(${U}Detail, vec3(p * k, l), dx * k, dy * k) * (1.0 - w);
    hue = textureGrad(${U}Hue, vec3(p * k, l), dx * k, dy * k).rgb * (1.0 - w);
  }
  if (w > 0.0) {
    vec2 q = p.yx * k + vec2(0.37, 0.61); // 축을 바꿔 읽어도 주기는 그대로다
    vec4 e = textureGrad(${U}Detail, vec3(q, l), dx.yx * k, dy.yx * k);
    e.yz = 1.0 - e.zy; // 이미지 위쪽이 -p.y라 축을 바꾸면 두 기울기의 부호도 바뀐다
    d += e * w;
    hue += textureGrad(${U}Hue, vec3(q, l), dx.yx * k, dy.yx * k).rgb * w;
  }
  s.tint *= mix(vec3(1.0), d.r * ${LUMA_MAX.toFixed(1)} * hue * ${HUE_MAX.toFixed(1)}, seen);
  s.slope = vec2(d.g * 2.0 - 1.0, 1.0 - d.b * 2.0) * seen;
  s.rough = (d.a - ${C}_ROUGH[layer]) * seen;
  return s;
}
`;
}
