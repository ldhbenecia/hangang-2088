import * as THREE from 'three';
import { NEON } from '../core/palette';
import type { Catalog } from './catalog';
import { COMMON_PARS, EMISSIVE_TAIL, PANEL_ALBEDO, neonMaterial, type NeonUniforms } from './glsl';
import { setInstanceAttributes, toInstanced } from './geom';
import { GlowMode, glowMaterial } from './glow';
import type { Holo, Ring, Screen } from './signBase';

const lin = (hex: number): THREE.Color => new THREE.Color(hex);

// 화면 장면: 키네틱 타이포, 제품 실루엣, 추상 그래픽, 정보, 축제, 뉴스 띠. 사람 얼굴과 인체는 그리지 않는다
export function buildScreens(
  shared: NeonUniforms,
  atlas: THREE.Texture,
  cat: Catalog,
  list: readonly Screen[],
): THREE.Mesh {
  const n = list.length;
  const lines = cat.byKind.line;
  const infos = cat.byKind.info;
  const iPos = new Float32Array(n * 3);
  const iDir = new Float32Array(n * 4);
  const iRect = new Float32Array(n * 4);
  const iAlt = new Float32Array(n * 4);
  const iInfo = new Float32Array(n * 4);
  const iLogo = new Float32Array(n * 4);
  const iParam = new Float32Array(n * 4);
  const iAsp = new Float32Array(n * 2);
  list.forEach((s, i) => {
    iPos.set([s.x, s.y, s.z], i * 3);
    iDir.set([s.nx, s.nz, s.w, s.h], i * 4);
    const c = cat.cells[s.cell];
    const k = lines.indexOf(s.cell);
    const altIdx =
      lines.length > 1 ? lines[(k + 1 + (s.seed % (lines.length - 1))) % lines.length] : s.cell;
    const alt = cat.cells[altIdx ?? s.cell];
    const info = cat.cells[infos[s.seed % Math.max(1, infos.length)] ?? s.cell];
    iRect.set(c?.uv ?? [0, 0, 0, 0], i * 4);
    iAlt.set(alt?.uv ?? [0, 0, 0, 0], i * 4);
    iInfo.set(info?.uv ?? [0, 0, 0, 0], i * 4);
    iLogo.set(cat.cells[s.logo]?.uv ?? [0, 0, 0, 0], i * 4);
    iParam.set([s.hue, (s.seed % 9973) / 9973, s.zone, c?.aspect ?? 8], i * 4);
    iAsp.set([alt?.aspect ?? 8, info?.aspect ?? 8], i * 2);
  });
  const geo = setInstanceAttributes(toInstanced(new THREE.PlaneGeometry(1, 1)), n, {
    iPos: { size: 3, data: iPos },
    iDir: { size: 4, data: iDir },
    iRect: { size: 4, data: iRect },
    iAlt: { size: 4, data: iAlt },
    iInfo: { size: 4, data: iInfo },
    iLogo: { size: 4, data: iLogo },
    iParam: { size: 4, data: iParam },
    iAsp: { size: 2, data: iAsp },
  });
  const mat = neonMaterial(shared, {
    uniforms: {
      uAtlas: { value: atlas },
      uHueA: { value: lin(NEON.neonCyan.hex) },
      uHueB: { value: lin(NEON.neonOrange.hex) },
      uHueC: { value: lin(NEON.neonMagenta.hex) },
      uSkyFill: shared.uSkyFill,
    },
    vertexShader: /* glsl */ `
      ${COMMON_PARS}
      attribute vec3 iPos; attribute vec4 iDir; attribute vec4 iRect; attribute vec4 iAlt; attribute vec4 iInfo;
      attribute vec4 iLogo; attribute vec4 iParam; attribute vec2 iAsp;
      varying vec2 vUv; varying vec2 vSize; varying vec4 vRect; varying vec4 vAlt; varying vec4 vInfo;
      varying vec4 vLogo; varying vec4 vParam; varying vec2 vAsp; varying float vPower;
      #include <fog_pars_vertex>
      void main() {
        vec3 t = vec3(iDir.y, 0.0, -iDir.x);
        vec3 world = iPos + t * position.x * iDir.z + vec3(0.0, position.y * iDir.w, 0.0);
        vec4 mvPosition = viewMatrix * vec4(world, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        vUv = uv; vSize = iDir.zw; vRect = iRect; vAlt = iAlt; vInfo = iInfo; vLogo = iLogo;
        vParam = iParam; vAsp = iAsp;
        vPower = powerOn(iParam.z, iParam.y * 40.0);
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      ${COMMON_PARS}
      #define PANEL_ALBEDO ${PANEL_ALBEDO.toFixed(3)}
      uniform vec3 uSkyFill;
      uniform sampler2D uAtlas;
      uniform vec3 uHueA; uniform vec3 uHueB; uniform vec3 uHueC;
      varying vec2 vUv; varying vec2 vSize; varying vec4 vRect; varying vec4 vAlt; varying vec4 vInfo;
      varying vec4 vLogo; varying vec4 vParam; varying vec2 vAsp; varying float vPower;
      #include <fog_pars_fragment>
      float sdEllipse(vec2 p, vec2 r) { return (length(p / r) - 1.0) * min(r.x, r.y); }
      float sdRBox(vec2 p, vec2 b, float r) {
        vec2 q = abs(p) - b + r;
        return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
      }
      float fill(float d, float px) { return 1.0 - smoothstep(-px, px, d); }
      float ease(float x) { x = clamp(x, 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }

      // 셀 글자의 밝기. 셀 비율(ca) 그대로 중심 c, 폭 w에 놓는다(누르거나 늘리지 않음)
      float textAt(vec4 rect, float ca, vec2 p, vec2 c, float w) {
        vec2 q = (p - c) / vec2(w, w / ca) + 0.5;
        if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) return 0.0;
        vec3 g = texture2D(uAtlas, rect.xy + clamp(q, 0.002, 0.998) * rect.zw).rgb;
        return max(g.r, max(g.g, g.b));
      }
      vec3 logoAt(vec2 p, vec2 c, float w) {
        vec2 q = (p - c) / w + 0.5;
        if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) return vec3(0.0);
        return texture2D(uAtlas, vLogo.xy + clamp(q, 0.01, 0.99) * vLogo.zw).rgb;
      }
      // 폭 A, 높이 1 칸에 맞는 글자 폭: 가로 88%, 세로는 칸의 hMax까지
      float fitW(float A, float ca, float hMax) { return min(A * 0.88, hMax * ca); }

      // p: 칸 중심 기준, 높이 1(-0.5..0.5), 폭 A
      vec3 sceneKinetic(vec2 p, float A, vec3 hue, vec3 hue2, float lt, float per) {
        bool rot = A < 0.75; // 세로로 긴 칸은 아래에서 위로 읽는 세로 타이포
        if (rot) { p = vec2(p.y, -p.x) / A; A = 1.0 / A; }
        vec3 col = mix(hue * 0.04, hue2 * 0.16, smoothstep(-0.6, 0.6, p.y + 0.25 * sin(p.x * 1.7 + lt * 0.5)));
        float halfP = per * 0.5;
        bool second = lt >= halfP;
        float k = second ? lt - halfP : lt;
        float inT = ease(k / 0.8);
        float outT = ease((k - halfP + 0.7) / 0.7);
        float off = ((1.0 - inT) - outT) * (A + 0.5) * uMotion;
        vec4 rect = second ? vAlt : vRect;
        float ca = second ? vAsp.x : vParam.w;
        float w = fitW(A, ca, 0.34);
        float m = textAt(rect, ca, p, vec2(off, 0.03), w);
        float barY = -0.03 - w / ca * 0.62;
        float reach = -w * 0.5 + w * inT * (1.0 - outT);
        float bar = step(abs(p.y - barY), 0.018) * step(-w * 0.5, p.x) * step(p.x, reach);
        col += hue2 * 1.6 * bar;
        col = mix(col, mix(hue, vec3(1.0), 0.7) * 1.4, m);
        return col;
      }

      vec3 sceneTicker(vec2 p, float A, vec3 hue, vec3 hue2, float t) {
        vec3 col = hue * 0.05;
        float lab = 0.9; // 왼쪽 LIVE 블록 폭
        float x = p.x + A * 0.5;
        if (x < lab) {
          col = hue2 * 0.5;
          float lamp = fill(length(vec2(x - lab * 0.5, p.y)) - 0.16, 0.02);
          col = mix(col, vec3(1.2), lamp * step(0.5, fract(t * 0.8)));
          return col;
        }
        float h = 0.6;
        float wv = h * vParam.w;
        float gap = 0.8;
        float span = wv + gap + h * vAsp.x;
        float u = x - lab + t * 1.6 * uScroll;
        float rep = floor(u / (span + gap));
        float lu = u - rep * (span + gap);
        float m = lu < wv
          ? textAt(vRect, vParam.w, vec2(lu, p.y), vec2(wv * 0.5, 0.0), wv)
          : textAt(vAlt, vAsp.x, vec2(lu - wv - gap, p.y), vec2(h * vAsp.x * 0.5, 0.0), h * vAsp.x);
        col = mix(col, vec3(1.25), m);
        col += hue2 * step(0.44, abs(p.y)) * 0.8;
        return col;
      }

      float product(vec2 p, float kind) {
        if (kind < 0.5) { // 운동화 옆모습
          float sole = sdRBox(p - vec2(0.0, -0.16), vec2(0.36, 0.04), 0.035);
          float upper = sdEllipse(p - vec2(-0.04, -0.07), vec2(0.3, 0.13));
          upper = max(upper, -(p.y + 0.12));
          float collar = sdEllipse(p - vec2(-0.2, -0.0), vec2(0.1, 0.12));
          return min(sole, min(upper, collar));
        }
        if (kind < 1.5) { // 음료 캔
          return sdRBox(p, vec2(0.13, 0.27), 0.05);
        }
        if (kind < 2.5) { // 자동차 옆모습
          float body = sdRBox(p - vec2(0.0, -0.08), vec2(0.42, 0.06), 0.05);
          float cabin = max(sdEllipse(p - vec2(-0.03, -0.04), vec2(0.25, 0.14)), -(p.y + 0.04));
          float d = min(body, cabin);
          float wheel = min(length(p - vec2(-0.26, -0.15)), length(p - vec2(0.26, -0.15))) - 0.065;
          return max(d, -wheel + 0.015);
        }
        return sdRBox(p, vec2(0.12, 0.25), 0.035); // 기기(전화기)
      }

      vec3 sceneProduct(vec2 p, float A, vec3 hue, vec3 hue2, float seed, float lt, float idx) {
        vec3 col = mix(hue2 * 0.03, hue * 0.22, smoothstep(0.6, -0.4, length(p - vec2(0.0, 0.05))));
        float s = min(A, 1.0) * 1.2;
        float kind = mod(floor(seed * 4.0) + idx, 4.0);
        vec2 q = (p - vec2(0.0, 0.08 + 0.015 * sin(lt * 1.3) * uMotion)) / s;
        float d = product(q, kind);
        float body = fill(d, 0.006);
        float rim = 1.0 - smoothstep(0.0, 0.012, abs(d));
        float sweep = fract(lt * 0.18) * 1.6 - 0.8;
        float sheen = smoothstep(0.08, 0.0, abs(q.x + q.y * 0.4 - sweep)) * body;
        col = mix(col, hue * 0.06, body);
        if (kind > 0.5 && kind < 1.5) col += hue2 * 0.9 * body * step(abs(q.y - 0.02), 0.06); // 캔 띠
        if (kind > 2.5) col += hue * 0.5 * fill(sdRBox(q, vec2(0.1, 0.22), 0.02), 0.006); // 기기 화면
        col += mix(hue, vec3(1.0), 0.5) * (rim * 1.6 + sheen * 0.9);
        col += hue * 0.5 * smoothstep(0.02, 0.0, abs(p.y + 0.3)) * smoothstep(0.45 * s, 0.0, abs(p.x));
        float w = fitW(A, vParam.w, 0.11);
        col = mix(col, vec3(1.2), textAt(vRect, vParam.w, p, vec2(0.0, -0.4), w));
        return col;
      }

      vec3 sceneAbstract(vec2 p, float A, vec3 hue, vec3 hue2, float seed, float t) {
        float f = sin(p.x * 3.0 + t * 0.6 + sin(p.y * 4.0 - t * 0.4 + seed * 6.0) * 1.5)
          + sin(p.y * 5.0 + t * 0.35 + seed * 9.0);
        vec3 col = mix(hue, hue2, 0.5 + 0.5 * sin(f * 1.4)) * (0.12 + 0.12 * sin(f * 2.0 + t));
        float y = 0.12 * sin(p.x * 7.0 + t * 2.2) * sin(p.x * 1.3 - t * 0.7);
        col += mix(hue, vec3(1.0), 0.4) * exp(-abs(p.y - y) * 90.0) * 1.2;
        vec2 g = p * 18.0 + vec2(0.0, -t * 0.8 * uMotion);
        vec2 cell = floor(g);
        float r = nHash2(cell + floor(seed * 50.0));
        float dotM = fill(length(fract(g) - 0.5) - 0.08, 0.05) * step(0.88, r);
        col += hue2 * dotM * 1.5;
        return col;
      }

      vec3 sceneInfo(vec2 p, float A, vec3 hue, vec3 hue2, float seed, float t) {
        vec3 col = hue * 0.04 + hue * 0.06 * step(0.3, p.y);
        float w = fitW(A, vAsp.y, 0.16);
        col = mix(col, vec3(1.25), textAt(vInfo, vAsp.y, p, vec2(0.0, 0.37), w));
        col += hue * step(abs(p.y - 0.26), 0.006) * step(abs(p.x), A * 0.44);
        float n = 12.0;
        float x = (p.x / (A * 0.88) + 0.5) * n;
        float bi = floor(x);
        if (bi >= 0.0 && bi < n && p.y < 0.18 && p.y > -0.42) {
          float hgt = 0.12 + 0.45 * nHash(bi + floor(seed * 30.0)) + 0.08 * sin(t * 0.9 + bi) * uMotion;
          float on = step(p.y + 0.42, hgt) * step(0.18, fract(x)) * step(fract(x), 0.82);
          col = mix(col, mix(hue2, hue, bi / n) * 1.3, on);
        }
        return col;
      }

      vec3 sceneFestival(vec2 p, float A, vec3 hue, vec3 hue2, float seed, float t) {
        vec3 col = mix(vec3(0.0), hue * 0.08, smoothstep(0.5, -0.5, p.y));
        for (int i = 0; i < 3; i++) {
          float fi = float(i);
          float per = 2.6 + fi * 0.7;
          float ph = fract(t / per + nHash(fi + seed * 7.0));
          float k = floor(t / per + nHash(fi + seed * 7.0));
          vec2 c = vec2((nHash(k + fi * 13.0) - 0.5) * A * 0.7, 0.05 + 0.25 * nHash(k * 1.7 + fi));
          vec2 d = p - c;
          float r = length(d);
          float a = atan(d.y, d.x);
          float r0 = ease(ph * 1.4) * 0.28;
          float ring = exp(-abs(r - r0) * 60.0) * pow(abs(cos(a * 9.0 + fi)), 24.0);
          vec3 fc = fi < 0.5 ? hue : (fi < 1.5 ? hue2 : mix(hue, vec3(1.0), 0.6));
          col += fc * ring * (1.0 - ph) * 2.4 * step(r, r0 + 0.05);
        }
        if (p.y < -0.25) { // 응원봉 물결
          vec2 g = vec2(p.x * 26.0, (p.y + 0.25) * 26.0);
          vec2 cell = floor(g);
          float wave = 0.5 + 0.5 * sin(cell.x * 0.45 - t * 3.0 * uMotion + cell.y * 0.8);
          float dotM = fill(length(fract(g) - 0.5) - 0.18, 0.08);
          col += mix(hue2, hue, wave) * dotM * (0.3 + 1.1 * wave);
        }
        float w = fitW(A, vParam.w, 0.12);
        col = mix(col, vec3(1.2), textAt(vRect, vParam.w, p, vec2(0.0, -0.14), w));
        return col;
      }

      // 칸 하나의 장면. which: 0 키네틱, 1 제품, 2 추상, 3 정보, 4 축제, 5 뉴스 띠
      vec3 scene(float which, vec2 tuv, vec2 tSize, vec3 hue, vec3 hue2, float seed, float lt, float per, float idx, float t) {
        float A = tSize.x / tSize.y;
        vec2 p = vec2((tuv.x - 0.5) * A, tuv.y - 0.5);
        if (which < 0.5) return sceneKinetic(p, A, hue, hue2, lt, per);
        if (which < 1.5) return sceneProduct(p, A, hue, hue2, seed, lt, idx);
        if (which < 2.5) return sceneAbstract(p, A, hue, hue2, seed, t);
        if (which < 3.5) return sceneInfo(p, A, hue, hue2, seed, t);
        if (which < 4.5) return sceneFestival(p, A, hue, hue2, seed, t);
        return sceneTicker(p, A, hue, hue2, t);
      }

      void main() {
        float seed = vParam.y;
        float hk = vParam.x;
        vec3 hue = hk < 0.5 ? uHueA : (hk < 1.5 ? uHueB : uHueC);
        vec3 hue2 = hk < 0.5 ? uHueC : (hk < 1.5 ? uHueA : uHueB);
        float t = uTime;
        vec2 cells = vSize / 0.25;
        vec2 uv = vUv;
        float period = mix(12.0, 20.0, seed);
        float k = (t + seed * 50.0) / period;
        float idx = floor(k);
        float lt = fract(k) * period;
        float glitch = (lt < 0.4 && uMotion > 0.5) ? 1.0 : 0.0;
        if (glitch > 0.5) {
          float band = floor(uv.y * 24.0);
          uv.x = fract(uv.x + (nHash(band + floor(t * 30.0)) - 0.5) * 0.25);
        }
        vec2 cuv = (floor(uv * cells) + 0.5) / cells;
        float A = vSize.x / vSize.y;
        vec3 col;
        if (A < 0.62) {
          // 세로로 긴 벽면: 위 머리띠(브랜드), 가운데 장면 하나, 아래 칸은 늘 글자(거리에서는 아래만 보인다)
          float y = cuv.y * vSize.y;
          float footH = min(vSize.x * 0.9, vSize.y * 0.35);
          float headH = min(vSize.x * 0.45, vSize.y * 0.18);
          float bodyH = vSize.y - footH - headH;
          vec2 rp = vec2((cuv.x - 0.5) * vSize.x, 0.0);
          if (y < footH) {
            col = scene(0.0, vec2(cuv.x, y / footH), vec2(vSize.x, footH), hue, hue2, seed, lt, period, idx, t);
          } else if (y > vSize.y - headH) {
            float hy = (y - (vSize.y - headH)) / headH;
            vec2 p = vec2(rp.x / headH, hy - 0.5);
            float ha = vSize.x / headH;
            col = hue * 0.05 + hue2 * 0.25 * step(0.42, abs(p.y));
            col += logoAt(p, vec2(-ha * 0.5 + 0.55, 0.0), 0.9) * 1.2;
            float w = (ha - 1.2) * 0.9; // 로고 오른쪽 남은 폭
            if (w > 0.3) col = mix(col, vec3(1.2), textAt(vInfo, vAsp.y, p, vec2(0.5, 0.0), min(w, 0.5 * vAsp.y)));
          } else {
            float which = 1.0 + mod(idx + floor(seed * 4.0), 4.0);
            col = scene(which, vec2(cuv.x, (y - footH) / bodyH), vec2(vSize.x, bodyH), hue, hue2, seed, lt, period, idx, t);
          }
          float yb = min(abs(y - footH), abs(y - (vSize.y - headH)));
          col = mix(col, hue2 * 1.4, step(yb, 0.12));
        } else if (A > 2.6) {
          float which = mod(idx + floor(seed * 3.0), 3.0);
          which = which < 0.5 ? 5.0 : (which < 1.5 ? 0.0 : 2.0);
          col = scene(which, cuv, vSize, hue, hue2, seed, lt, period, idx, t);
          if (which > 1.5 && which < 2.5) {
            vec2 p = vec2((cuv.x - 0.5) * A, cuv.y - 0.5);
            col = mix(col, vec3(1.2), textAt(vRect, vParam.w, p, vec2(0.0, 0.0), fitW(A, vParam.w, 0.4)));
          }
        } else {
          float which = mod(idx + floor(seed * 5.0), 5.0);
          col = scene(which, cuv, vSize, hue, hue2, seed, lt, period, idx, t);
        }
        if (glitch > 0.5) col = vec3(col.r * 1.4, col.g * 0.7, col.b * 1.3) + hue * 0.2 * nHash(floor(cuv.y * 40.0) + t);
        vec2 ledUv = uv * cells;
        vec2 led = fract(ledUv);
        const float ramp = 0.18;
        float mask = smoothstep(0.0, ramp, led.x) * smoothstep(1.0, 1.0 - ramp, led.x) * smoothstep(0.0, ramp, led.y) * smoothstep(1.0, 1.0 - ramp, led.y);
        // LED 셀이 픽셀만큼 작아지면 격자를 평균으로 흐려 모아레 방지(글리치 전 uv 기준)
        vec2 fw = fwidth(vUv * cells);
        float aa = smoothstep(0.25, 0.7, max(fw.x, fw.y));
        mask = mix(mask, (1.0 - ramp) * (1.0 - ramp), aa);
        float scanW = fwidth(uv.y * vSize.y * 1.3);
        float scan = 0.85 + 0.15 * sin(uv.y * vSize.y * 1.3 - t * 2.0) * (1.0 - smoothstep(0.8, 2.5, scanW));
        float bright = mix(1.5, 2.2, fract(seed * 13.0));
        col *= mix(0.45, 1.0, mask) * scan * bright * uScreenGain * vPower;
        col += uSkyFill * PANEL_ALBEDO * mix(0.55, 1.0, mask);
        float edge = min(min(vUv.x, 1.0 - vUv.x) * vSize.x, min(vUv.y, 1.0 - vUv.y) * vSize.y);
        col *= smoothstep(0.2, 0.5, edge);
        gl_FragColor = vec4(col, 1.0);
        ${EMISSIVE_TAIL}
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'neon-screens';
  mesh.frustumCulled = false;
  return mesh;
}

export function buildRings(
  shared: NeonUniforms,
  atlas: THREE.Texture,
  cat: Catalog,
  list: readonly Ring[],
): THREE.Mesh {
  const n = list.length;
  const iPos = new Float32Array(n * 4);
  const iRect = new Float32Array(n * 4);
  const iParam = new Float32Array(n * 4);
  const iColor = new Float32Array(n * 3);
  const col = new THREE.Color();
  list.forEach((r, i) => {
    iPos.set([r.x, r.y, r.z, r.radius], i * 4);
    const c = cat.cells[r.cell];
    iRect.set(c?.uv ?? [0, 0, 0, 0], i * 4);
    iParam.set([r.h, r.rate, c?.aspect ?? 16, r.zone], i * 4);
    col.setHex(NEON[r.color].hex);
    iColor.set([col.r * 5, col.g * 5, col.b * 5], i * 3);
  });
  const geo = setInstanceAttributes(
    toInstanced(new THREE.CylinderGeometry(1, 1, 1, 64, 1, true)),
    n,
    {
      iPos: { size: 4, data: iPos },
      iRect: { size: 4, data: iRect },
      iParam: { size: 4, data: iParam },
      iColor: { size: 3, data: iColor },
    },
  );
  const mat = neonMaterial(shared, {
    uniforms: { uAtlas: { value: atlas } },
    vertexShader: /* glsl */ `
      ${COMMON_PARS}
      attribute vec4 iPos; attribute vec4 iRect; attribute vec4 iParam; attribute vec3 iColor;
      varying vec2 vUv; varying vec4 vRect; varying vec4 vParam; varying vec3 vColor; varying float vPower;
      #include <fog_pars_vertex>
      void main() {
        vec3 world = iPos.xyz + vec3(position.x * iPos.w, position.y * iParam.x, position.z * iPos.w);
        vec4 mvPosition = viewMatrix * vec4(world, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        vUv = uv; vRect = iRect; vColor = iColor;
        vParam = vec4(iParam.x, iParam.y, iParam.z, 6.2831853 * iPos.w);
        vPower = powerOn(iParam.w, iPos.w);
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      ${COMMON_PARS}
      uniform sampler2D uAtlas;
      varying vec2 vUv; varying vec4 vRect; varying vec4 vParam; varying vec3 vColor; varying float vPower;
      #include <fog_pars_fragment>
      void main() {
        float h = vParam.x;
        float border = 0.3 / h;
        vec3 col;
        if (vUv.y < border || vUv.y > 1.0 - border) {
          col = vColor;
        } else {
          float inner = (vUv.y - border) / (1.0 - 2.0 * border);
          float innerH = h * (1.0 - 2.0 * border);
          float reps = max(1.0, floor(vParam.w / (innerH * vParam.z) + 0.5));
          float u = fract(vUv.x * reps + uTime * vParam.y * reps * uScroll);
          col = texture2D(uAtlas, vRect.xy + clamp(vec2(u, inner), 0.005, 0.995) * vRect.zw).rgb;
          float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
          col *= mix(1.0, 3.5, smoothstep(0.1, 0.6, lum));
        }
        gl_FragColor = vec4(col * uScreenGain * vPower, 1.0);
        ${EMISSIVE_TAIL}
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'neon-rings';
  mesh.frustumCulled = false;
  return mesh;
}

export function buildHolograms(
  shared: NeonUniforms,
  atlas: THREE.Texture,
  cat: Catalog,
  list: readonly Holo[],
): THREE.Mesh {
  const n = list.length;
  const iPos = new Float32Array(n * 4);
  const iRect = new Float32Array(n * 4);
  const iParam = new Float32Array(n * 4);
  list.forEach((h, i) => {
    iPos.set([h.x, h.y, h.z, h.size], i * 4);
    iRect.set(cat.cells[h.cell]?.uv ?? [0, 0, 0, 0], i * 4);
    iParam.set([h.spin, h.alpha, (h.seed % 9973) / 9973, h.zone], i * 4);
  });
  const a = new THREE.PlaneGeometry(1, 1);
  const b = new THREE.PlaneGeometry(1, 1).rotateY(Math.PI / 2);
  const merged = new THREE.BufferGeometry();
  const pos = [...a.getAttribute('position').array, ...b.getAttribute('position').array];
  const uv = [...a.getAttribute('uv').array, ...b.getAttribute('uv').array];
  merged.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  merged.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  merged.setIndex([0, 2, 1, 2, 3, 1, 4, 6, 5, 6, 7, 5]);
  a.dispose();
  b.dispose();
  const geo = setInstanceAttributes(toInstanced(merged), n, {
    iPos: { size: 4, data: iPos },
    iRect: { size: 4, data: iRect },
    iParam: { size: 4, data: iParam },
  });
  const mat = glowMaterial(shared, GlowMode.holo, { atlas, tint: lin(NEON.neonCyan.hex) });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'neon-holograms';
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  return mesh;
}
