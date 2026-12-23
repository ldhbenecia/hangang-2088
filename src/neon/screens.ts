import * as THREE from 'three';
import { NEON } from '../core/palette';
import { WORD_SLOT_H, WORD_SLOT_W, type Catalog } from './catalog';
import { SCREEN_ADS } from './content';
import { COMMON_PARS, EMISSIVE_TAIL, PANEL_ALBEDO, neonMaterial, type NeonUniforms } from './glsl';
import { setInstanceAttributes, toInstanced } from './geom';
import { GlowMode, glowMaterial } from './glow';
import type { Holo, Ring, Screen } from './signBase';

const lin = (hex: number): THREE.Color => new THREE.Color(hex);

// 화면 구성: 큰 낱말(광고 셋 중 하나씩) + 그래픽(제품, 추상, 축제, 정보) + 아래 흐르는 띠. 사람 얼굴과 인체는 그리지 않는다
export function buildScreens(
  shared: NeonUniforms,
  atlas: THREE.Texture,
  cat: Catalog,
  list: readonly Screen[],
  scene = -1,
): THREE.Mesh {
  const n = list.length;
  const lines = cat.byKind.line;
  const infos = cat.byKind.info;
  const words = cat.cells.filter((c) => c.kind === 'words');
  const iPos = new Float32Array(n * 3);
  const iDir = new Float32Array(n * 4);
  const iRect = new Float32Array(n * 4);
  const iAlt = new Float32Array(n * 4);
  const iInfo = new Float32Array(n * 4);
  const iLogo = new Float32Array(n * 4);
  const iWords = new Float32Array(n * 4);
  const iParam = new Float32Array(n * 4);
  const iMeta = new Float32Array(n * 4);
  list.forEach((s, i) => {
    iPos.set([s.x, s.y, s.z], i * 3);
    iDir.set([s.nx, s.nz, s.w, s.h], i * 4);
    const c = cat.cells[s.cell];
    const k = Math.max(0, lines.indexOf(s.cell));
    const altIdx =
      lines.length > 1 ? lines[(k + 1 + (s.seed % (lines.length - 1))) % lines.length] : s.cell;
    const alt = cat.cells[altIdx ?? s.cell];
    const info = cat.cells[infos[s.seed % Math.max(1, infos.length)] ?? s.cell];
    const w = words[k % Math.max(1, words.length)];
    iRect.set(c?.uv ?? [0, 0, 0, 0], i * 4);
    iAlt.set(alt?.uv ?? [0, 0, 0, 0], i * 4);
    iInfo.set(info?.uv ?? [0, 0, 0, 0], i * 4);
    iLogo.set(cat.cells[s.logo]?.uv ?? [0, 0, 0, 0], i * 4);
    iWords.set(w?.uv ?? [0, 0, 0, 0], i * 4);
    iParam.set([s.hue, (s.seed % 9973) / 9973, s.zone, c?.aspect ?? 8], i * 4);
    iMeta.set([alt?.aspect ?? 8, info?.aspect ?? 8, SCREEN_ADS[k]?.product ?? -1, 0], i * 4);
  });
  const geo = setInstanceAttributes(toInstanced(new THREE.PlaneGeometry(1, 1)), n, {
    iPos: { size: 3, data: iPos },
    iDir: { size: 4, data: iDir },
    iRect: { size: 4, data: iRect },
    iAlt: { size: 4, data: iAlt },
    iInfo: { size: 4, data: iInfo },
    iLogo: { size: 4, data: iLogo },
    iWords: { size: 4, data: iWords },
    iParam: { size: 4, data: iParam },
    iMeta: { size: 4, data: iMeta },
  });
  const mat = neonMaterial(shared, {
    uniforms: {
      uAtlas: { value: atlas },
      uHueA: { value: lin(NEON.neonCyan.hex) },
      uHueB: { value: lin(NEON.neonOrange.hex) },
      uHueC: { value: lin(NEON.neonMagenta.hex) },
      uScene: { value: scene },
      uSkyFill: shared.uSkyFill,
    },
    vertexShader: /* glsl */ `
      ${COMMON_PARS}
      attribute vec3 iPos; attribute vec4 iDir; attribute vec4 iRect; attribute vec4 iAlt; attribute vec4 iInfo;
      attribute vec4 iLogo; attribute vec4 iWords; attribute vec4 iParam; attribute vec4 iMeta;
      varying vec2 vUv; varying vec2 vSize; varying vec4 vRect; varying vec4 vAlt; varying vec4 vInfo;
      varying vec4 vLogo; varying vec4 vWords; varying vec4 vParam; varying vec4 vMeta; varying float vPower;
      #include <fog_pars_vertex>
      void main() {
        vec3 t = vec3(iDir.y, 0.0, -iDir.x);
        vec3 world = iPos + t * position.x * iDir.z + vec3(0.0, position.y * iDir.w, 0.0);
        vec4 mvPosition = viewMatrix * vec4(world, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        vUv = uv; vSize = iDir.zw; vRect = iRect; vAlt = iAlt; vInfo = iInfo; vLogo = iLogo;
        vWords = iWords; vParam = iParam; vMeta = iMeta;
        vPower = powerOn(iParam.z, iParam.y * 40.0);
        #include <fog_vertex>
      }
    `,
    // gFoot(m)는 픽셀과 LED 칸 중 큰 쪽, gUnit(m)은 지금 구역의 p 단위 길이. LED 칸으로 끊은 좌표의 미분은 칸 경계에서 튀어
    // 글자 둘레에 빗금을 내므로 밉은 이 둘로 직접 고른다. halo의 fade는 흐린 밉이 칸 끝에서 네모로 잘리지 않게 한다.
    // ledMask의 f는 픽셀이 덮는 칸 수: 칸이 픽셀만큼 작아지면 평균으로 흐려 모아레를 막고, 코앞에서는 네 배 촘촘한 칸으로 넘긴다
    fragmentShader: /* glsl */ `
      ${COMMON_PARS}
      #define PANEL_ALBEDO ${PANEL_ALBEDO.toFixed(3)}
      #define WORD_ASPECT ${(WORD_SLOT_W / WORD_SLOT_H).toFixed(4)}
      uniform vec3 uSkyFill;
      uniform sampler2D uAtlas;
      uniform vec3 uHueA; uniform vec3 uHueB; uniform vec3 uHueC;
      uniform float uScene;
      varying vec2 vUv; varying vec2 vSize; varying vec4 vRect; varying vec4 vAlt; varying vec4 vInfo;
      varying vec4 vLogo; varying vec4 vWords; varying vec4 vParam; varying vec4 vMeta; varying float vPower;
      #include <fog_pars_fragment>
      float sdEllipse(vec2 p, vec2 r) { return (length(p / r) - 1.0) * min(r.x, r.y); }
      float sdRBox(vec2 p, vec2 b, float r) {
        vec2 q = abs(p) - b + r;
        return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
      }
      float fill(float d, float px) { return 1.0 - smoothstep(-px, px, d); }
      float ease(float x) { x = clamp(x, 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }

      float ledMask(vec2 c, float f) {
        vec2 d = smoothstep(0.0, 0.18, fract(c)) * (1.0 - smoothstep(0.82, 1.0, fract(c)));
        return mix(d.x * d.y, 0.67, smoothstep(0.25, 0.7, f));
      }
      float gFoot;
      float gUnit;
      float cellLod(vec4 rect, float w) {
        return max(0.0, log2(gFoot / gUnit * rect.z * float(textureSize(uAtlas, 0).x) / w));
      }

      // 셀 글자의 밝기. 셀 비율(ca) 그대로 중심 c, 폭 w에 놓는다(누르거나 늘리지 않음). bias는 번짐용 mip
      float textAt(vec4 rect, float ca, vec2 p, vec2 c, float w, float bias) {
        vec2 q = (p - c) / vec2(w, w / ca) + 0.5;
        if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) return 0.0;
        vec3 g = textureLod(uAtlas, rect.xy + clamp(q, 0.004, 0.996) * rect.zw, cellLod(rect, w) + bias).rgb;
        return max(g.r, max(g.g, g.b));
      }
      vec3 logoAt(vec2 p, vec2 c, float w) {
        vec2 q = (p - c) / w + 0.5;
        if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) return vec3(0.0);
        return textureLod(uAtlas, vLogo.xy + clamp(q, 0.01, 0.99) * vLogo.zw, cellLod(vLogo, w)).rgb;
      }
      // 낱말 칸 셋 중 k번째
      vec4 wordRect(float k) { return vec4(vWords.x + vWords.z * k / 3.0, vWords.y, vWords.z / 3.0, vWords.w); }

      // 머리글 세 줄: 장면이 바뀔 때 낱말 셋이 차례로 밀려 들어와 장면 내내 남는다(지금 낱말이 가장 밝다)
      vec3 headline(vec3 col, vec2 p, vec2 c, float w, vec3 hue, float lt, float per) {
        float lh = w / WORD_ASPECT * 1.12;
        float now = min(floor(lt / (per / 3.0)), 2.0);
        for (int i = 0; i < 3; i++) {
          float k = float(i);
          float off = (1.0 - ease((lt - k * 0.3) / 0.5)) * (w + 1.0) * uMotion;
          vec4 r = wordRect(k);
          vec2 q = p - vec2(off, 0.0);
          vec2 lc = c + vec2(0.0, (1.0 - k) * lh);
          vec2 e = abs(q - lc) / vec2(w, w / WORD_ASPECT) * 2.0;
          vec2 fade = 1.0 - smoothstep(vec2(0.55, 0.4), vec2(1.0), e);
          float halo = textAt(r, WORD_ASPECT, q, lc, w, 3.5) * fade.x * fade.y;
          float m = textAt(r, WORD_ASPECT, q, lc, w, 0.0);
          float lead = k == now ? 1.0 : 0.62;
          col = col * (1.0 - 0.8 * halo) + hue * halo * 0.5 * lead;
          col = mix(col, mix(hue, vec3(1.0), 0.7) * 0.75 * lead, smoothstep(0.25, 0.6, m)); // 블룸에 번지지 않게 1 아래로
        }
        return col;
      }

      // 아래 흐르는 띠: 진한 색 바탕에 헤드라인과 둘째 문구가 번갈아 흐른다
      vec3 ticker(vec3 col, vec2 p, float A, float y0, float h, vec3 hue2, float t) {
        if (p.y > y0 + h || p.y < y0) return col;
        vec3 c = hue2 * 0.35;
        float y = p.y - (y0 + h * 0.5);
        float th = h * 0.7;
        float wv = th * vParam.w;
        float wa = th * vMeta.x;
        float gap = th * 2.0;
        float span = wv + wa + gap * 2.0;
        float u = p.x + A * 0.5 + t * 1.2 * uScroll;
        float lu = mod(u, span);
        float m = lu < wv
          ? textAt(vRect, vParam.w, vec2(lu, y), vec2(wv * 0.5, 0.0), wv, 0.0)
          : textAt(vAlt, vMeta.x, vec2(lu - wv - gap, y), vec2(wa * 0.5, 0.0), wa, 0.0);
        c = mix(c, vec3(0.8), smoothstep(0.3, 0.6, m));
        c += hue2 * step(abs(y), h * 0.5) * step(h * 0.44, abs(y)) * 1.5;
        return c;
      }

      float product(vec2 p, float kind) {
        if (kind < 0.5) { // 운동화 옆모습
          float sole = sdRBox(p - vec2(0.0, -0.16), vec2(0.36, 0.04), 0.035);
          float upper = sdEllipse(p - vec2(-0.04, -0.07), vec2(0.3, 0.13));
          upper = max(upper, -(p.y + 0.12));
          float collar = sdEllipse(p - vec2(-0.2, -0.0), vec2(0.1, 0.12));
          return min(sole, min(upper, collar));
        }
        if (kind < 1.5) return sdRBox(p, vec2(0.13, 0.27), 0.05); // 음료 캔
        if (kind < 2.5) { // 자동차 옆모습
          float body = sdRBox(p - vec2(0.0, -0.08), vec2(0.42, 0.06), 0.05);
          float cabin = max(sdEllipse(p - vec2(-0.03, -0.04), vec2(0.25, 0.14)), -(p.y + 0.04));
          float d = min(body, cabin);
          float wheel = min(length(p - vec2(-0.26, -0.15)), length(p - vec2(0.26, -0.15))) - 0.065;
          return max(d, -wheel + 0.015);
        }
        return sdRBox(p, vec2(0.12, 0.25), 0.035); // 기기
      }

      vec3 gProduct(vec3 col, vec2 p, float s, float kind, vec3 hue, vec3 hue2, float lt) {
        vec2 q = (p + vec2(0.0, 0.015 * sin(lt * 1.3) * uMotion)) / s;
        col += hue * 0.35 * smoothstep(0.5, 0.0, length(q)); // 뒤 광원
        float d = product(q, kind);
        float body = fill(d, 0.008);
        float rim = 1.0 - smoothstep(0.0, 0.015, abs(d));
        float sweep = fract(lt * 0.18) * 1.6 - 0.8;
        float sheen = smoothstep(0.08, 0.0, abs(q.x + q.y * 0.4 - sweep)) * body;
        vec3 paint = kind < 0.5 ? hue2 * 0.9 : (kind < 1.5 ? mix(hue2, vec3(1.0), 0.3) : vec3(0.12));
        col = mix(col, paint, body);
        if (kind > 0.5 && kind < 1.5) col += vec3(1.0) * body * step(abs(q.y - 0.02), 0.05); // 캔 띠
        if (kind > 2.5) {
          float scr = fill(sdRBox(q, vec2(0.1, 0.22), 0.02), 0.008) * smoothstep(0.0, 0.006, abs(q.y));
          col = mix(col, mix(hue2 * 0.5, hue * 1.2 + 0.15, 0.5 + 0.5 * sin(q.x * 30.0 + lt * 1.5)), scr);
        }
        col += mix(hue, vec3(1.0), 0.6) * (rim * 1.8 + sheen * 1.2);
        return col;
      }

      vec3 gAbstract(vec3 col, vec2 p, vec3 hue, vec3 hue2, float seed, float t) {
        float f = sin(p.x * 3.0 + t * 0.6 + sin(p.y * 4.0 - t * 0.4 + seed * 6.0) * 1.5)
          + sin(p.y * 5.0 + t * 0.35 + seed * 9.0);
        col += mix(hue, hue2, 0.5 + 0.5 * sin(f * 1.4)) * (0.15 + 0.15 * sin(f * 2.0 + t));
        float y = -0.1 + 0.1 * sin(p.x * 7.0 + t * 2.2) * sin(p.x * 1.3 - t * 0.7);
        col += mix(hue2, vec3(1.0), 0.5) * exp(-abs(p.y - y) * 70.0) * 1.6;
        vec2 g = p * 16.0 + vec2(0.0, -t * 0.8 * uMotion);
        float r = nHash2(floor(g) + floor(seed * 50.0));
        col += hue * fill(length(fract(g) - 0.5) - 0.1, 0.05) * step(0.86, r) * 1.8;
        return col;
      }

      vec3 gFestival(vec3 col, vec2 p, float A, vec3 hue, vec3 hue2, float seed, float t) {
        for (int i = 0; i < 3; i++) {
          float fi = float(i);
          float per = 2.6 + fi * 0.7;
          float h0 = nHash(fi + seed * 7.0);
          float ph = fract(t / per + h0);
          float k = floor(t / per + h0);
          vec2 c = vec2((nHash(k + fi * 13.0) - 0.5) * A * 0.7, -0.05 + 0.2 * nHash(k * 1.7 + fi));
          vec2 d = p - c;
          float r = length(d);
          float a = atan(d.y, d.x);
          float r0 = ease(ph * 1.4) * 0.26;
          float ring = exp(-abs(r - r0) * 50.0) * pow(abs(cos(a * 9.0 + fi)), 16.0);
          vec3 fc = fi < 0.5 ? hue : (fi < 1.5 ? hue2 : vec3(1.0, 0.85, 0.5));
          col += fc * ring * (1.0 - ph) * 3.0 * step(r, r0 + 0.05);
        }
        // 아래는 객석의 응원봉 물결: 사람 없이 흔들리는 빛 점만
        vec2 g = vec2(p.x * 26.0, (p.y + 0.3) * 26.0);
        vec2 gi = floor(g);
        if (gi.y >= 0.0 && gi.y < 3.0 && abs(p.x) < A * 0.5) {
          float h = nHash2(gi + floor(seed * 40.0));
          float sway = sin(t * 3.0 + gi.x * 0.45 + h * 2.0) * 0.25 * uMotion;
          vec2 d = fract(g) - vec2(0.5 + sway, 0.5);
          vec3 lc = h < 0.5 ? hue : (h < 0.85 ? hue2 : vec3(1.0));
          col += lc * fill(length(d) - 0.13, 0.06) * (0.9 + 0.6 * sin(t * 4.0 + gi.x * 0.8)) * step(0.15, h);
        }
        return col;
      }

      vec3 gInfo(vec3 col, vec2 p, float A, vec3 hue, vec3 hue2, float seed, float t) {
        float w = min(A * 0.8, 0.12 * vMeta.y);
        col = mix(col, vec3(0.8), smoothstep(0.3, 0.6, textAt(vInfo, vMeta.y, p, vec2(0.0, 0.0), w, 0.0)));
        float n = 10.0;
        float x = (p.x / (A * 0.8) + 0.5) * n;
        float bi = floor(x);
        if (bi >= 0.0 && bi < n && p.y < 0.0 && p.y > -0.3) {
          float hgt = 0.08 + 0.2 * nHash(bi + floor(seed * 30.0)) + 0.04 * sin(t * 0.9 + bi) * uMotion;
          float on = step(p.y + 0.3, hgt) * step(0.2, fract(x)) * step(fract(x), 0.8);
          col = mix(col, mix(hue2, hue, bi / n) * 1.5, on);
        }
        return col;
      }

      // 칸 하나: which 0 제품(없으면 추상), 1 추상, 2 축제와 응원봉, 3 정보. 넓은 칸은 낱말 왼쪽, 그래픽 오른쪽
      vec3 compose(float which, vec2 tuv, vec2 tSize, vec3 hue, vec3 hue2, float seed, float lt, float per, float t) {
        gUnit = tSize.y;
        float A = tSize.x / tSize.y;
        vec2 p = vec2((tuv.x - 0.5) * A, tuv.y - 0.5);
        vec3 col = mix(hue2 * 0.02, hue * 0.1, smoothstep(-0.5, 0.6, p.y));
        bool wide = A > 2.2;
        float band = A < 0.9 ? 0.1 : 0.16; // 아래 띠 높이
        float kind = vMeta.z;
        if (which < 0.5 && kind < -0.5) which = 1.0;
        vec2 gp = wide ? p - vec2(A * 0.27, 0.06) : p - vec2(0.0, -0.08);
        float s = wide ? 0.75 : min(A, 1.0) * 0.8;
        if (which < 0.5) col = gProduct(col, gp, s, kind, hue, hue2, lt);
        else if (which < 1.5) col = gAbstract(col, p, hue, hue2, seed, t);
        else if (which < 2.5) col = gFestival(col, wide ? gp : p, wide ? A * 0.4 : A, hue, hue2, seed, t);
        else col = gInfo(col, wide ? gp : p, wide ? A * 0.4 : A, hue, hue2, seed, t);
        vec2 wc = wide ? vec2(-A * 0.2, 0.08) : vec2(0.0, 0.21);
        float ww = wide ? min(A * 0.45, 0.24 * WORD_ASPECT) : min(A * 0.85, 0.1 * WORD_ASPECT);
        col = headline(col, p, wc, ww, hue, lt, per); // 어느 장면이든 머리글, 그래픽, 띠 셋이 늘 보인다
        return ticker(col, p, A, -0.5, band, hue2, t);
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
        float glitch = (lt < 0.3 && uMotion > 0.5) ? 1.0 : 0.0;
        if (glitch > 0.5) {
          float gb = floor(uv.y * 24.0);
          uv.x = fract(uv.x + (nHash(gb + floor(t * 30.0)) - 0.5) * 0.25);
        }
        vec2 mx = dFdx(vUv * vSize);
        vec2 my = dFdy(vUv * vSize);
        gFoot = max(sqrt(max(length(mx) * length(my), 1e-8)), 0.25);
        vec2 cuv = (floor(uv * cells) + 0.5) / cells;
        float A = vSize.x / vSize.y;
        float which = uScene >= 0.0 ? uScene : mod(idx + floor(seed * 4.0), 4.0);
        vec3 col;
        if (A < 0.62) {
          // 세로로 긴 벽면: 위 로고 띠, 가운데 그래픽 + 낱말 + 띠, 아래 칸은 가로로 큰 낱말과 띠(거리에서는 아래만 보인다)
          float y = cuv.y * vSize.y;
          float footH = min(vSize.x * 0.75, vSize.y * 0.35);
          float headH = min(vSize.x * 0.45, vSize.y * 0.15);
          float bodyH = vSize.y - footH - headH;
          if (y < footH) {
            gUnit = footH;
            vec2 fp = vec2((cuv.x - 0.5) * vSize.x, y - footH * 0.5) / footH; // 높이 1
            float fa = vSize.x / footH;
            col = mix(hue * 0.05, hue2 * 0.2, smoothstep(-0.5, 0.5, fp.y));
            col = headline(col, fp, vec2(0.0, 0.1), min(fa * 0.85, 0.17 * WORD_ASPECT), hue, lt, period);
            col = ticker(col, fp, fa, -0.5, 0.2, hue2, t);
          } else if (y > vSize.y - headH) {
            gUnit = headH;
            float hy = (y - (vSize.y - headH)) / headH;
            vec2 p = vec2((cuv.x - 0.5) * vSize.x / headH, hy - 0.5);
            float ha = vSize.x / headH;
            col = hue * 0.06 + hue2 * 0.4 * step(0.42, abs(p.y));
            col += logoAt(p, vec2(-ha * 0.5 + 0.55, 0.0), 0.9) * 1.3;
            float w = (ha - 1.2) * 0.9;
            if (w > 0.3) col = mix(col, vec3(0.8), smoothstep(0.3, 0.6, textAt(vInfo, vMeta.y, p, vec2(0.5, 0.0), min(w, 0.5 * vMeta.y), 0.0)));
          } else {
            // 몸통이 길면 폭의 두 배쯤 되는 칸으로 나눠 칸마다 다른 장면을 튼다
            float n = max(1.0, floor(bodyH / (vSize.x * 2.0) + 0.5));
            float by = (y - footH) / bodyH * n;
            float panel = min(floor(by), n - 1.0);
            col = compose(mod(which + panel, 4.0), vec2(cuv.x, by - panel), vec2(vSize.x, bodyH / n), hue, hue2, seed, lt, period, t);
            float cut = min(by - panel, panel + 1.0 - by) * bodyH / n;
            if (n > 1.5) col = mix(col, hue2 * 1.6, step(cut, 0.15));
          }
          float yb = min(abs(y - footH), abs(y - (vSize.y - headH)));
          col = mix(col, hue2 * 1.6, step(yb, 0.15));
        } else {
          col = compose(which, cuv, vSize, hue, hue2, seed, lt, period, t);
        }
        if (glitch > 0.5) col = vec3(col.r * 1.4, col.g * 0.7, col.b * 1.3) + hue * 0.2 * nHash(floor(cuv.y * 40.0) + t);
        vec2 fw = fwidth(vUv * cells);
        float fp = max(fw.x, fw.y);
        float mask = mix(ledMask(uv * cells * 4.0, fp * 4.0), ledMask(uv * cells, fp), smoothstep(0.07, 0.17, fp));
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
