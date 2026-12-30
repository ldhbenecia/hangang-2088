import type * as THREE from 'three';
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type GUI from 'lil-gui';
import type { CITY } from '../city/layout';
import type { BuildingFace, BuildingSpec, Layout, Vec2, Vec3 } from '../city/types';

export type * from '../city/types';

// high·medium·low: 사용자 단계(onQuality로 반영, 런타임에 프로그램 변형을 바꾸지 않음). ci: CI SwiftShader 전용 고정 단계(docs/PERF.md)
export type Quality = 'high' | 'medium' | 'low' | 'ci';
export type Weather = 'clear' | 'overcast' | 'rain';

// 필드마다 쓰는 소유자가 하나다. 소유자는 자기 update에서 쓰므로 뒤 순서 모듈은 같은 프레임 값을 본다
export interface Env {
  timeOfDay: number; // 0..1, 0.5 = 정오. lighting. timeLocked 동안만 ux가 쓴다
  timeLocked: boolean; // ux(부팅). true면 lighting이 timeOfDay를 진행하지 않는다
  quality: Quality; // ux. 모듈은 폴링하지 말고 ctx.onQuality로 반응한다
  sunDirection: THREE.Vector3; // lighting, 단위 벡터
  sunElevation: number; // lighting, sunDirection.y
  dayFactor: number; // lighting, dayFactor + nightFactor = 1
  nightFactor: number; // lighting
  lampsOn: number; // lighting, 투광 조명 0 낮..1 노을부터 밤. buildings(문화재 워시)가 읽는다
  horizonColor: THREE.Color; // lighting
  skyColor: THREE.Color; // lighting
  horizonAntiColor?: THREE.Color; // lighting(init), 해 반대쪽 지평선 색
  fillFactor?: number; // lighting(init), 그림자 채움 가중치. nightFactor 대신 이것을 읽는다
  fillColor?: THREE.Color; // lighting(init), 발광으로 더할 선형 HDR 채움(fillFactor 적용됨)
  skyFill?: THREE.Color; // lighting(init), 낮 하늘 채움. 알베도를 곱해 더한다
  surfaceFill?: THREE.Color; // lighting(init), skyFill에 노을 몫을 더한 것. 땅·길·건물이 읽는다(간판은 skyFill로 낮을 가려 노을 몫을 빼 둔다)
  neonGain: number; // lighting, 간판 발광 배율
  windowLitRatio: number; // lighting, 도시 전체 창 점등 비율. buildings가 구역별로 곱한다
  rain: number; // atmosphere, 0..1
  rainTarget: number; // ux, 사용자가 고른 비. atmosphere가 rain을 이쪽으로 옮긴다
  clear: number; // lighting, 0 흐림..1 맑음. clearTarget을 따라가며 lighting과 atmosphere가 팔레트를 섞는다
  clearTarget: number; // ux, 사용자가 고른 맑음(0 또는 1)
  wetness: number; // atmosphere, 0..1
  fogColor: THREE.Color; // atmosphere
  fogDensity: number; // atmosphere, 이번 프레임 FogExp2 밀도
  powerOn: number; // ux, 부팅 전원 램프 0..1
  selectedBuilding: number | null; // ux. neon이 강조를 그린다
}

// 신호등 자리(neon/trafficLights.ts). y는 등 가운데, (ox, oz)는 기둥이 서는 쪽
export interface SignalSpot {
  x: number;
  y: number;
  z: number;
  ox: number;
  oz: number;
}

export interface SignalDims {
  head: number; // m, 노면에서 등 가운데까지
  out: number; // m, 등에서 기둥까지
  arm: number; // m, 등에서 팔까지
}

// buildings가 init에서 내놓는다
export interface BuildingsApi {
  group: THREE.Group;
  specs: readonly BuildingSpec[]; // ctx.LAYOUT.buildings와 같은 객체, 인덱스 = id
  // buildingFaces(spec)와 같다. 간판은 면 안쪽 y0 + 2 ≤ y ≤ y1 - 2, 가장자리에서 1 m 안에 둔다.
  // blank: 창도 상점 앞도 없는 벽(파사드와 같은 규칙). usable: false면 그린 모양이 tier 상자와 달라 면 간판을 두지 않는다
  faces: readonly (readonly (BuildingFace & { blank: boolean; usable: boolean })[])[];
  roadY: number;
  sidewalkHeight: number;
  addSignals(heads: readonly SignalSpot[], dims: SignalDims): void; // 신호 계획이 끝난 뒤 neon이 한 번 부른다
  lod0Pending(): number; // LOD0 범위 청크가 아직 LOD1이면 1
}

// infra가 init에서 내놓는다
export interface InfraApi {
  group: THREE.Group;
  curves: ReadonlyMap<string, THREE.CatmullRomCurve3>; // 고가 id별 중심선, y = 상판 면, 그린 구간만
  railTracks?: ReadonlyMap<
    string,
    readonly { points: readonly Vec3[]; stops?: readonly number[] }[]
  >; // 철교 id별 선로(레일 윗면). stops는 선로를 따라 첫 점에서 역 가운데까지 m
  fountainNozzles?: ReadonlyMap<string, readonly { a: Vec3; b: Vec3; outward: Vec2 }[]>; // 분수교 상판 바깥 가장자리
}

// src/world가 init에서 내놓는다
export interface WorldApi {
  pending(): number; // 카메라 둘레에서 아직 만드는 타일 수
}

export interface Ctx {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  controls: OrbitControls;
  gui: GUI;
  CITY: typeof CITY;
  LAYOUT: Layout;
  env: Env;
  buildings?: BuildingsApi; // buildings init 전에는 undefined
  world?: WorldApi; // 새 세계(?world=real)에서만 있다
  infra?: InfraApi; // infra init 전에는 undefined
  render: () => void; // atmosphere가 컴포저 렌더로 바꿀 수 있다
  onResize: (fn: (w: number, h: number) => void) => void;
  onQuality: (fn: (q: Quality) => void) => () => void; // 런타임 변경만 알린다. 반환된 해제 함수를 dispose에서 부른다
  requestShadowUpdate: () => void; // shadowMap.needsUpdate를 직접 쓰지 않는다
  debug?: { readonly nan: boolean }; // ?debug 개발자 보기(src/ux/query.ts)
}

// scene.userData.compile: atmosphere가 후처리 프로그램 변형을 미리 컴파일하게 내놓고 main이 부팅 중 기다린다
export type CompileHook = () => void | Promise<void>;

export interface CityModuleInstance {
  ready?(progress: (text: string) => void): Promise<void>; // main이 다음 단계 전에 기다린다
  update?(dt: number, elapsed: number): void;
  dispose?(): void;
}

export interface CityModule {
  prepare?(layout: Layout, quality: Quality): void; // 부팅 대기 중에 미리 하는 계산. 장면과 ctx를 건드리지 않는다
  init(ctx: Ctx): CityModuleInstance;
}
