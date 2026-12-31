import * as THREE from 'three';
import { MATERIAL, NEON, NIGHT_FILL_AMBIENT } from '../core/palette';
import { VERT_PARS, FRAG_PARS, FRAG_MAIN, ROOF_GLSL } from './facadeGlsl';
import { neutralDetail } from './facadeDetail';

export interface FacadeUniforms {
  uLitRatio: { value: number };
  uNight: { value: number };
  uLamps: { value: number }; // env.lampsOn
  uFillColor: { value: THREE.Color }; // 선형 HDR, env.fillFactor 적용 후
  uSkyFill: { value: THREE.Color }; // 선형, 알베도에 곱함
  uPower: { value: number };
  uTime: { value: number };
  uCycle: { value: number }; // s, 움직임 줄이기면 0에 멈춤
  uDigits: { value: THREE.Texture };
  uWinColors: { value: THREE.Color[] };
  uWhite: { value: THREE.Color };
  uDong: { value: THREE.Color };
  uShop: { value: THREE.Color };
  uDetail: { value: THREE.DataArrayTexture }; // 가까운 LOD(INTERIOR)만 읽음
  uDetailMix: { value: number };
}

const lin = (hex: number): THREE.Color => new THREE.Color().setHex(hex);

function digitAtlas(): THREE.CanvasTexture {
  const cw = 64;
  const ch = 96;
  const canvas = document.createElement('canvas');
  canvas.width = cw * 10;
  canvas.height = ch;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('2d canvas unavailable');
  g.fillStyle = '#000';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = 'bold 84px "Helvetica Neue", Arial, sans-serif';
  for (let i = 0; i < 10; i++) g.fillText(String(i), cw * (i + 0.5), ch * 0.54);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = 4;
  return tex;
}

export function createFacadeUniforms(): FacadeUniforms {
  return {
    uLitRatio: { value: 0.32 },
    uNight: { value: 1 },
    uLamps: { value: 1 },
    uFillColor: { value: new THREE.Color().fromArray(NIGHT_FILL_AMBIENT) },
    uSkyFill: { value: new THREE.Color(0, 0, 0) },
    uPower: { value: 1 },
    uTime: { value: 0 },
    uCycle: { value: 0 },
    uDigits: { value: digitAtlas() },
    uWinColors: {
      value: [
        lin(NEON.windowWarm.hex),
        lin(NEON.windowAmber.hex),
        lin(NEON.windowCool.hex),
        lin(NEON.windowTV.hex),
      ],
    },
    uWhite: { value: lin(NEON.neonWhite.hex) },
    uDong: { value: lin(MATERIAL.dongNumber) },
    uShop: { value: lin(NEON.windowAmber.hex) },
    uDetail: { value: neutralDetail() },
    uDetailMix: { value: 0 },
  };
}

export function createFacadeMaterial(
  uniforms: FacadeUniforms,
  interior: boolean,
): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.8,
    metalness: 0.05,
  });
  material.name = interior ? 'facadeNear' : 'facade';
  if (interior) material.defines = { INTERIOR: '' };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvFace = aFace;\nvDet = abs(normal.y) > 0.7 ? position.xz : aFace;\nvWin = aWin;\nvInfo = aInfo;',
      )
      .replace(
        '#include <color_vertex>',
        '#include <color_vertex>\nvColor.rgb = srgbToLinear(vColor.rgb);',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_PARS}${ROOF_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${FRAG_MAIN}`)
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = fRough;',
      )
      .replace(
        '#include <metalnessmap_fragment>',
        '#include <metalnessmap_fragment>\nmetalnessFactor = fMetal;',
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += fEmit * uPower;',
      )
      .replace(
        '#include <lights_fragment_end>',
        // 가까운 가로등이 매끈한 유리에 맺힌 점은 수십 배로 밝아 블룸이 창보다 큰 흰 덩어리로 번진다
        '#include <lights_fragment_end>\nreflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(mix(50.0, 0.6, uNight)));',
      );
  };
  material.customProgramCacheKey = () =>
    interior ? 'hangang-facade-near-v15' : 'hangang-facade-v14';
  return material;
}
