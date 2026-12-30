import * as THREE from 'three';
import { ADDITIVE_TAIL, COMMON_PARS, neonMaterial, type NeonUniforms } from '../../neon/glsl';

const MIN_PX = 1.7; // 이보다 작아지면 크기 대신 밝기를 줄인다. 멀어도 떨리지 않고 덩어리로 타지 않는다

export function holoMaterial(shared: NeonUniforms, point: number): THREE.ShaderMaterial {
  return neonMaterial(shared, {
    additive: true,
    uniforms: {
      uViewH: shared.uViewH,
      uPoint: { value: point },
      uFade: { value: 1 },
    },
    vertexShader: /* glsl */ `
      ${COMMON_PARS}
      uniform float uViewH; uniform float uPoint; uniform float uFade;
      attribute vec3 aColor; attribute vec4 aMove;
      varying vec3 vCol;
      #include <fog_pars_vertex>
      void main() {
        vec3 p = position;
        float t = uTime * mix(0.25, 1.0, uMotion);
        float kind = aMove.x;
        if (kind > 0.5 && kind < 1.5) {
          p.y += sin(t * 1.1 - aMove.y * 4.2) * (0.6 + 7.0 * aMove.y * aMove.y);
        } else if (kind > 1.5 && kind < 2.5) {
          float beat = sin(t * 2.4 + aMove.z);
          p.y += aMove.y * (0.18 + 0.42 * beat) - aMove.y * aMove.y * 0.008 * (1.0 + beat);
        } else if (kind > 2.5 && kind < 3.5) {
          float open = 0.5 + 0.5 * sin(t * 0.35);
          float lean = aMove.y * mix(0.15, 1.0, open);
          p.xz += vec2(cos(aMove.z), sin(aMove.z)) * lean * 9.0;
          p.y -= lean * lean * 7.0;
        } else if (kind > 3.5 && kind < 4.5) {
          p.y += aMove.y * abs(sin(t * 1.7 + aMove.z * 0.5));
        } else if (kind > 4.5) {
          p.x += sin(t * 0.8 + aMove.z) * aMove.y;
        }
        float row = floor(p.y / 1.6);
        float tear = step(0.992, nHash(row + floor(uTime * 7.0) * 3.1)) * uMotion;
        p.x += tear * 2.5;
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        float scale = length(modelMatrix[0].xyz);
        float px = uPoint * scale * projectionMatrix[1][1] * uViewH * 0.5 / max(-mvPosition.z, 1.0);
        gl_PointSize = clamp(px, ${MIN_PX.toFixed(1)}, 9.0);
        float thin = min(1.0, px / ${MIN_PX.toFixed(1)});
        // 옆으로 선 면의 가장자리가 밝고 뒤쪽 면은 옅다
        float shade = 1.0;
        if (dot(normal, normal) > 0.1) {
          float f = dot(safeNormalize(normalMatrix * normal, vec3(0.0, 0.0, 1.0)), safeNormalize(-mvPosition.xyz, vec3(0.0, 0.0, 1.0)));
          float rim = 1.0 - abs(f);
          shade = (0.28 + 1.1 * rim * rim) * (f < 0.0 ? 0.3 : 1.0);
        }
        float scan = 0.62 + 0.38 * smoothstep(0.35, 0.5, abs(fract(p.y / 5.0 - t * 0.25) - 0.5));
        float day = mix(0.3, 1.0, smoothstep(0.2, 0.8, uNight));
        vCol = aColor * aMove.w * shade * scan * thin * thin * day * uFade * powerOn(0.5, position.x) * 1.5;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      ${COMMON_PARS}
      varying vec3 vCol;
      #include <fog_pars_fragment>
      void main() {
        vec2 q = gl_PointCoord * 2.0 - 1.0;
        float a = max(1.0 - dot(q, q), 0.0);
        gl_FragColor = vec4(vCol * a * uGain, 1.0);
        ${ADDITIVE_TAIL}
      }
    `,
  });
}
