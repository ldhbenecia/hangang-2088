// draw call 12(예산 12): 병합 메시 6 + InstancedMesh 3 + 다리 세부 BatchedMesh 3('ci'는 없음). 실제 조명 없음.
import { tileIndex, tileMesh } from '../core/tileMesh';
import * as THREE from 'three';
import { type Layout, type Vec2, type Vec3 } from '../city/layout';
import { MATERIAL, NIGHT_FILL_AMBIENT } from '../core/palette';
import {
  EMISSIVE_FOG_DENSITY_SCALE,
  FAR_EMISSIVE_GLSL,
  applyEmissiveFog,
} from '../core/shaders/emissiveFog';
import type { CityModuleInstance, Ctx, InfraApi, Quality } from '../core/types';
import { fountainNozzles, railTracks, trackStops } from './bridges';
import { buildInfra } from './build';
import { infraColors } from './colors';
import { createParkLoader } from './parkLoader';
import { hwPath, visiblePoints } from './highways';
import { bridgeDetailOn, bridgeLodRange, segmentDist2, type BridgeLodRange } from './lod';
import type { MeshData, V3 } from './mesh';
import type { BridgeDetail, DetailParts } from './parts';

// terrain/riverMap과 neon/boats는 여기로만 가져간다. 파일을 따로 집으면 이 묶음이 여러 조각으로 갈라진다
export { bridgeFrame, pierStations } from './bridgeFrame';
export { riverSites } from './riverworks';

// 아래면, 교각, 고가 노면은 가로등과 창 빛을 못 받아 1배면 해질녘에 검게 떨어진다. 3배도 지상 도로보다 밝지 않다.
const INFRA_FILL = 3;
const UNDER_BOUNCE = 0.1; // 낮 땅 반사광, env.skyFill에 곱해 아래를 보는 면에 더한다(밤 몫은 아주 작다)
const BOUNCE_FRAGMENT = /* glsl */ `
#include <emissivemap_fragment>
totalEmissiveRadiance += uInfraBounce * max( 0.0, -dot( normal, normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz ) ) );`;

// 폭 0.15 m 점선은 멀리서 한 픽셀씩 찍혀 빽빽한 차처럼 보인다. 멀어지면 상판 색에 섞는다
const PAINT_FADE = [500, 1200] as const; // m
const PAINT_FRAGMENT = /* glsl */ `
#include <color_fragment>
diffuseColor.rgb = mix( diffuseColor.rgb, uInfraFar.rgb, uInfraFar.a * smoothstep( ${PAINT_FADE[0].toFixed(1)}, ${PAINT_FADE[1].toFixed(1)}, length( vViewPosition ) ) );`;

function toGeometry(m: MeshData, pulse = false): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  if (pulse) g.setAttribute('pulse', new THREE.Float32BufferAttribute(m.pulses, 1));
  g.setAttribute('position', new THREE.Float32BufferAttribute(m.positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(m.normals, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(m.colors, 3));
  // three의 arrayNeedsUint32와 같은 규칙: 65535는 Uint16 primitive restart 값이다.
  let maxIndex = 0;
  for (const i of m.indices) if (i > maxIndex) maxIndex = i;
  g.setIndex(
    maxIndex >= 65535
      ? new THREE.Uint32BufferAttribute(m.indices, 1)
      : new THREE.Uint16BufferAttribute(m.indices, 1),
  );
  g.computeBoundingSphere();
  return g;
}

// 1 × 1 바닥, y 0에서 1까지. 인스턴스 행렬로 늘린다.
function columnGeometry(): THREE.BufferGeometry {
  const c = 0.3;
  const pts: [number, number][] = [
    [-0.5, -c],
    [-c, -0.5],
    [c, -0.5],
    [0.5, -c],
    [0.5, c],
    [c, 0.5],
    [-c, 0.5],
    [-0.5, c],
  ];
  const shape = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false });
  g.rotateX(-Math.PI / 2); // 돌출 방향을 +Y로
  return g;
}

const WASH_FOG_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
    float washFogD = fogDensity * ${EMISSIVE_FOG_DENSITY_SCALE.toFixed(4)} * vFogDepth;
    float washFog = 1.0 - exp( - washFogD * washFogD );
  gl_FragColor.rgb *= 1.0 - washFog;
#endif
`;

const FAR_EMISSIVE_CALL = /* glsl */ `
#ifdef USE_FOG
  gl_FragColor.rgb = farEmissive( gl_FragColor.rgb, vFogDepth );
#endif
#include <fog_fragment>`;

// 먼 조명이 bloom 덩어리 대신 가는 점과 선으로 남게 한다. post가 없는 ci에서는 조금 어두워질 뿐이다.
const PULSE_VERTEX = /* glsl */ `
attribute float pulse;
varying float vPulse;
void main() {
  vPulse = pulse;`;
const PULSE_FRAGMENT = /* glsl */ `
if ( vPulse > 0.0 ) gl_FragColor.rgb *= 0.35 + 0.65 * ( 0.5 + 0.5 * sin( uInfraTime * 1.7 - vPulse ) );
${FAR_EMISSIVE_CALL}`; // pulse 0은 고정 밝기

function farEmissiveBasic(
  params: THREE.MeshBasicMaterialParameters,
  time?: { value: number },
): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({ vertexColors: true, ...params });
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      'void main() {',
      `${FAR_EMISSIVE_GLSL}\nvoid main() {`,
    );
    if (time) {
      shader.uniforms.uInfraTime = time;
      shader.vertexShader = shader.vertexShader.replace('void main() {', PULSE_VERTEX);
      shader.fragmentShader = shader.fragmentShader
        .replace('void main() {', 'uniform float uInfraTime;\nvarying float vPulse;\nvoid main() {')
        .replace('#include <fog_fragment>', PULSE_FRAGMENT);
    } else {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <fog_fragment>',
        FAR_EMISSIVE_CALL,
      );
    }
    applyEmissiveFog(shader);
  };
  return m;
}

const TUBE_VERTEX = /* glsl */ `
#include <project_vertex>
vTubeN = normalMatrix * normal;
vTubeV = -mvPosition.xyz;`;
const TUBE_FRAGMENT = /* glsl */ `
float tubeRim = 1.0 - abs( dot( vTubeN / max( length( vTubeN ), 1e-4 ), vTubeV / max( length( vTubeV ), 1e-4 ) ) );
gl_FragColor.rgb *= 0.12 + 2.2 * tubeRim * tubeRim * tubeRim;
#ifdef USE_FOG
  gl_FragColor.rgb = farEmissive( gl_FragColor.rgb, vFogDepth );
#endif
${WASH_FOG_FRAGMENT}`;

function tubeMaterial(): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    // 가산 혼합은 순서와 무관하므로 뒷면·앞면 두 패스 대신 한 패스로 그린다.
    forceSinglePass: true,
  });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'varying vec3 vTubeN;\nvarying vec3 vTubeV;\nvoid main() {')
      .replace('#include <project_vertex>', TUBE_VERTEX);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        'void main() {',
        `varying vec3 vTubeN;\nvarying vec3 vTubeV;\n${FAR_EMISSIVE_GLSL}\nvoid main() {`,
      )
      .replace('#include <fog_fragment>', TUBE_FRAGMENT);
  };
  return m;
}

const DAY_LIGHTS = 0.35; // 밤 대비 낮의 고정 조명 밝기, env.neonGain 위에 곱한다

const DETAIL_KEYS = ['steel', 'glow', 'markings'] as const satisfies readonly (keyof DetailParts)[];

interface DetailLod {
  meshes: THREE.BatchedMesh[]; // 재질은 기본 메시와 공유
  bridges: { deck: readonly [V3, V3]; on: boolean; ids: number[] }[]; // ids의 -1은 기하 없음
}

function buildDetail(
  list: readonly BridgeDetail[],
  materials: Record<(typeof DETAIL_KEYS)[number], THREE.Material>,
): DetailLod | null {
  if (list.length === 0) return null;
  const bridges = list.map((d) => ({ deck: d.deck, on: true, ids: [] as number[] }));
  const meshes = DETAIL_KEYS.map((key, k) => {
    const datas = list.map((d) => d[key]);
    const vertices = datas.reduce((n, m) => n + m.vertexCount, 0);
    const indices = datas.reduce((n, m) => n + m.indices.length, 0);
    const batch = new THREE.BatchedMesh(
      list.length,
      Math.max(1, vertices),
      Math.max(1, indices),
      materials[key],
    );
    batch.name = `infra-detail-${key}`;
    datas.forEach((m, i) => {
      let id = -1;
      if (m.vertexCount > 0) {
        const g = toGeometry(m, key === 'glow');
        id = batch.addInstance(batch.addGeometry(g));
        g.dispose();
      }
      const entry = bridges[i];
      if (entry) entry.ids[k] = id;
    });
    batch.computeBoundingSphere();
    if (key === 'steel') {
      batch.castShadow = true;
      batch.receiveShadow = true;
    }
    if (key === 'markings') batch.receiveShadow = true;
    return batch;
  });
  return { meshes, bridges };
}

const TILES = 5;

// 배치와 화질만 읽는 계산. 재질과 메시는 그리는 순서가 만든 순서를 따르므로 init에서 만든다
function plan(L: Layout, full: boolean) {
  const parts = buildInfra(L, infraColors(), full);
  const split = (g: THREE.BufferGeometry): ReturnType<typeof tileIndex> =>
    tileIndex(g.getAttribute('position').array, g.getIndex()?.array ?? [], TILES);
  const concrete = toGeometry(parts.concrete);
  const steel = toGeometry(parts.steel);
  return { L, full, parts, concrete, steel, tiles: [split(concrete), split(steel)] };
}

let ready: ReturnType<typeof plan> | null = null;

export function prepare(L: Layout, quality: Quality): void {
  ready = plan(L, quality !== 'ci');
}

export function init(ctx: Ctx): CityModuleInstance {
  const L = ctx.LAYOUT;
  const full = ctx.env.quality !== 'ci';
  const planned = ready?.L === L && ready.full === full ? ready : plan(L, full);
  ready = null;
  const { parts } = planned;

  const group = new THREE.Group();
  const infraTime = { value: 0 };
  group.name = 'infra';
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const mesh = (
    data: MeshData | THREE.BufferGeometry,
    material: THREE.Material,
    name: string,
    pulse = false,
  ): THREE.Mesh => {
    const g = data instanceof THREE.BufferGeometry ? data : toGeometry(data, pulse);
    geometries.push(g);
    materials.push(material);
    const m = new THREE.Mesh(g, material);
    m.name = name;
    return m;
  };

  const concrete = mesh(
    planned.concrete,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 }),
    'infra-concrete',
  );
  concrete.castShadow = true;
  concrete.receiveShadow = true;

  const steel = mesh(
    planned.steel,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.35 }),
    'infra-steel',
  );
  steel.castShadow = true;
  steel.receiveShadow = true;

  const paintMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.7,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
  });
  const paint = mesh(parts.markings, paintMat, 'infra-paint');
  paint.receiveShadow = true;

  const glowMat = farEmissiveBasic({}, infraTime);
  const glow = mesh(parts.glow, glowMat, 'infra-glow', true);

  // 가산 재질은 fogColor로 섞으면 회색 판이 더해지므로 검정으로 페이드한다.
  const washMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  washMat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <fog_fragment>',
      WASH_FOG_FRAGMENT,
    );
  };
  const wash = mesh(parts.wash, washMat, 'infra-wash');
  wash.renderOrder = 2;
  const tubeMat = tubeMaterial();
  const tube = mesh(parts.tube, tubeMat, 'infra-tube');
  tube.renderOrder = 2;

  const pillarMat = new THREE.MeshStandardMaterial({
    color: MATERIAL.concrete,
    roughness: 0.9,
  });
  materials.push(pillarMat);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();

  const colGeo = columnGeometry();
  geometries.push(colGeo);
  const columns = new THREE.InstancedMesh(colGeo, pillarMat, parts.columns.length);
  parts.columns.forEach((c, i) => {
    q.setFromEuler(e.set(0, c.rotY, 0));
    m4.compose(pos.set(c.x, c.y0, c.z), q, scl.set(c.w, c.y1 - c.y0, c.d));
    columns.setMatrixAt(i, m4);
  });
  columns.name = 'infra-columns';

  const beamGeo = new THREE.BoxGeometry(1, 1, 1);
  geometries.push(beamGeo);
  const beams = new THREE.InstancedMesh(beamGeo, pillarMat, parts.beams.length);
  parts.beams.forEach((b, i) => {
    q.setFromEuler(e.set(0, b.rotY, b.roll));
    m4.compose(pos.set(...b.center), q, scl.set(...b.size));
    beams.setMatrixAt(i, m4);
  });
  beams.name = 'infra-beams';

  const pointGeo = new THREE.OctahedronGeometry(1, 0);
  geometries.push(pointGeo);
  const pointMat = farEmissiveBasic({ vertexColors: false });
  materials.push(pointMat);
  const points = new THREE.InstancedMesh(pointGeo, pointMat, parts.points.length);
  const col = new THREE.Color();
  parts.points.forEach((p, i) => {
    q.setFromEuler(e.set(0, p.rotY, 0));
    m4.compose(pos.set(...p.p), q, scl.set(...p.size));
    points.setMatrixAt(i, m4);
    points.setColorAt(i, col.setRGB(p.color[0], p.color[1], p.color[2]));
  });
  points.name = 'infra-points';

  for (const im of [columns, beams, points]) {
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
  }
  for (const im of [columns, beams]) {
    im.castShadow = true;
    im.receiveShadow = true;
  }

  const detail = buildDetail(parts.bridgeDetail, {
    steel: steel.material as THREE.Material,
    glow: glowMat,
    markings: paintMat,
  });

  const tiled = [concrete, steel].map((m, i) => tileMesh(m, TILES, planned.tiles[i]));
  group.add(...tiled.map((t) => t.group), paint, columns, beams, glow, wash, tube, points);
  if (detail) group.add(...detail.meshes);

  // 'low'도 세부를 만들고 숨기기만 하므로 품질을 올릴 때 다시 만들 필요가 없다.
  let lod: BridgeLodRange | null = null;
  // lighting은 요청이 있을 때만 그림자를 그리고 세부도 그림자를 드리우므로, 보임이 바뀌면 요청한다.
  const refreshDetail = (fresh: boolean): void => {
    if (!detail) return;
    const cam = ctx.camera.position;
    let changed = false;
    for (const b of detail.bridges) {
      const d2 = segmentDist2(cam.x, cam.y, cam.z, b.deck[0], b.deck[1]);
      const on = lod !== null && bridgeDetailOn(fresh ? false : b.on, d2, lod);
      if (on === b.on) continue;
      b.on = on;
      changed = true;
      detail.meshes.forEach((m, k) => {
        const id = b.ids[k] ?? -1;
        if (id >= 0) m.setVisibleAt(id, on);
      });
    }
    if (changed) ctx.requestShadowUpdate();
  };
  // 'low'는 인스턴스만 숨기고 메시는 보이게 둔다. 부팅 워밍업은 보이는 객체만 컴파일한다.
  const applyQuality = (q: Quality): void => {
    lod = bridgeLodRange(q);
    // 숨긴 동안 멈춘 상태는 낡았으므로 지금 카메라로 새로 정한다.
    refreshDetail(true);
  };
  applyQuality(ctx.env.quality);
  const offQuality = ctx.onQuality(applyQuality);
  ctx.scene.add(group);

  const curves = new Map<string, THREE.CatmullRomCurve3>();
  for (const hw of L.highways) {
    const pts = visiblePoints(hwPath(hw));
    // 레이아웃 highwayCurve와 같은 곡선. visiblePoints는 열린 도로만 자르므로 고리는 닫힌 채 남는다.
    if (pts.length >= 2) {
      const v = pts.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
      curves.set(hw.id, new THREE.CatmullRomCurve3(v, hw.closed, 'centripetal'));
    }
  }
  const v3 = (p: V3): Vec3 => ({ x: p[0], y: p[1], z: p[2] });
  const tracks = new Map<string, { points: Vec3[]; stops: number[] }[]>();
  const nozzles = new Map<string, { a: Vec3; b: Vec3; outward: Vec2 }[]>();
  for (const b of L.bridges) {
    const t = railTracks(b);
    if (t.length > 0)
      tracks.set(
        b.id,
        t.map((pts) => ({ points: pts.map(v3), stops: trackStops(b, pts) })),
      );
    const n = fountainNozzles(b);
    if (n.length > 0) {
      nozzles.set(
        b.id,
        n.map((q) => ({ a: v3(q.a), b: v3(q.b), outward: { x: q.outward[0], z: q.outward[2] } })),
      );
    }
  }
  const api: InfraApi = {
    group,
    curves,
    railTracks: tracks,
    fountainNozzles: nozzles,
  };
  ctx.infra = api;

  const park = createParkLoader(
    ctx,
    group,
    { paint: paintMat, solid: concrete.material as THREE.Material, glow: glowMat },
    toGeometry,
  );

  const settings = { gain: 1, visible: true };
  const folder = ctx.gui.addFolder('Infra');
  folder.add(settings, 'gain', 0, 2, 0.01).name('light gain');
  folder.add(settings, 'visible').onChange((v: boolean) => (group.visible = v));
  folder.close();

  const emissive = [glowMat, washMat, tubeMat, pointMat];
  const filled = [
    concrete.material,
    steel.material,
    pillarMat,
    paintMat,
  ] as THREE.MeshStandardMaterial[];
  const bounce = { value: new THREE.Color(0, 0, 0) };
  for (const m of filled) {
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uInfraBounce = bounce;
      shader.uniforms.uInfraFar = {
        value: new THREE.Vector4(...infraColors().asphalt, m === paintMat ? 1 : 0),
      };
      shader.fragmentShader = shader.fragmentShader
        .replace(
          'void main() {',
          'uniform vec3 uInfraBounce;\nuniform vec4 uInfraFar;\nvoid main() {',
        )
        .replace('#include <color_fragment>', PAINT_FRAGMENT)
        .replace('#include <emissivemap_fragment>', BOUNCE_FRAGMENT);
    };
    m.customProgramCacheKey = () => 'infra-bounce';
  }
  return {
    update(dt, elapsed) {
      infraTime.value = elapsed;
      park.update(dt);
      if (lod) refreshDetail(false);
      const day = DAY_LIGHTS + (1 - DAY_LIGHTS) * ctx.env.nightFactor;
      const gain = ctx.env.neonGain * ctx.env.powerOn * settings.gain * day;
      for (const m of emissive) m.color.setScalar(gain);
      // lighting이 fillColor를 쓰기 전에는 밤 바닥값을 쓴다.
      if (ctx.env.skyFill) bounce.value.copy(ctx.env.skyFill).multiplyScalar(UNDER_BOUNCE);
      else bounce.value.setRGB(0, 0, 0);
      const fill = ctx.env.fillColor;
      if (fill) {
        for (const m of filled) m.emissive.copy(fill).multiplyScalar(INFRA_FILL);
      } else {
        const [r, g, b] = NIGHT_FILL_AMBIENT;
        const k = ctx.env.nightFactor * INFRA_FILL;
        for (const m of filled) m.emissive.setRGB(r * k, g * k, b * k);
      }
    },
    dispose() {
      ctx.scene.remove(group);
      park.dispose();
      for (const t of tiled) t.dispose();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const im of [columns, beams, points]) im.dispose();
      detail?.meshes.forEach((m) => m.dispose());
      folder.destroy();
      offQuality();
      if (ctx.infra === api) delete ctx.infra;
    },
  };
}
