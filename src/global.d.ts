// 앱(src/)과 Node 쪽 도구(tests/e2e, scripts/)가 함께 쓰는 전역
export {};

// ?stats의 프레임 값(ART_DIRECTION 11). 후처리까지 한 프레임 전체
interface HangangStats {
  calls: number;
  triangles: number;
  programs: number;
  textures: number;
  geometries: number;
  fps: number;
  dpr: number;
  tier: string;
}

// 장면이 참조하는 GPU 메모리 추정(바이트). npm run perf가 읽는다
interface HangangMemory {
  geometryBytes: number;
  textureBytes: number;
  canvasBytes: number; // 캔버스 버퍼만(색 + 깊이, × MSAA 샘플). 후처리 타깃은 빠진다
  samples: number;
}

interface HangangCamera {
  mode: 'orbit' | 'fly' | 'cinematic' | 'flight';
  position: { x: number; y: number; z: number };
  target: { x: number; y: number; z: number };
  fov: number;
  selected: number | null;
}

type HangangVec3 = { x: number; y: number; z: number };

declare global {
  interface Window {
    // 부팅이 끝나면 main.ts가 매 프레임 쓴다. e2e와 스크린샷 스크립트가 기다리는 값이다
    __city?: {
      ready: boolean;
      frames: number;
      powered: boolean; // 로더가 사라지고 전원 램프가 끝나면 true
      ui: 'loading' | 'ready' | 'failed'; // 늦게 불러오는 패널, 미니맵, 구역 이름(src/ux/ui.ts)
      cpu: Record<string, number>; // ms, 모듈별 update()의 이동 평균
      lod0Pending: number; // 카메라 근처에서 아직 만드는 건물 LOD0(스크린샷은 0을 기다린다)
    };
    // ?stats일 때만 있다(src/ux/statsHooks.ts)
    __hangang?: {
      stats(): HangangStats;
      camera(): HangangCamera;
      memory(): HangangMemory;
      preset(key: number): { position: HangangVec3; target: HangangVec3 }; // 1..8 밖이면 오류
      // 클릭하면 건물 id가 골라지는, 가려지지 않은 캔버스 점(client px). 가운데부터 찾는다
      buildingPoint(): { x: number; y: number; id: number } | null;
      // 로드나 resetInside() 뒤로 카메라가 건물 안에 있던 프레임
      inside(): { frames: number; last: number | null; at: number[] | null; mode: string | null };
      resetInside(): void;
    };
    // neon 개수와 그리기 호출(콘솔 확인용). neon이 품질 단계가 바뀔 때마다 갱신한다.
    __neon?: {
      quality: 'high' | 'medium' | 'low';
      signs: number;
      tubes: number;
      crosses: number;
      screens: number;
      rings: number;
      holograms: number;
      halos: number;
      decals: number;
      lamps: number;
      vehicles: number;
      flying: number;
      trains: number;
      fountainJets: number;
      pointLights: number;
      drawCalls: number;
    };
  }
}
