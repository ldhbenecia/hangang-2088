import { LEG } from './peopleFormat';

export const STRIDE = 5.2; // rad/m, 걸음 위상이 몸이 간 거리 1 m에 도는 각
export const RUN_STRIDE = 0.58; // 달릴 때 STRIDE에 곱한다. 한 주기에 2.1 m
export const RUN_STANCE = 0.35;
export const STANCE = 0.6; // 한 걸음 주기에서 발이 땅에 붙은 몫
export { LEG };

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
