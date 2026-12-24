import { MeshData, type RGB, type V3 } from './mesh';

// 로컬 X는 도로 가로 방향, 로컬 Z는 진행 방향.
export interface ColumnInstance {
  x: number;
  z: number;
  y0: number; // 바닥 월드 y
  y1: number; // 꼭대기 월드 y
  w: number;
  d: number;
  rotY: number;
  owner: string; // 고속도로 또는 다리 id(테스트·디버그용)
}

// 단위 상자를 size로 늘리고 rotY로 돌린 뒤 로컬 Z축으로 roll.
export interface BeamInstance {
  center: V3;
  size: V3;
  rotY: number;
  roll: number;
}

interface PointInstance {
  p: V3;
  size: V3;
  rotY: number;
  color: RGB;
}

export interface DetailParts {
  steel: MeshData;
  glow: MeshData;
  markings: MeshData;
}

export interface BridgeDetail extends DetailParts {
  id: string;
  deck: readonly [V3, V3]; // deckY 높이의 landA–landB 중심선(월드), LOD 거리 기준
}

// 재질마다 draw call 하나.
export interface InfraParts {
  concrete: MeshData;
  steel: MeshData;
  markings: MeshData; // 데크 위에 polygon offset으로 그린다
  glow: MeshData; // HDR 정점 색
  tube: MeshData;
  wash: MeshData; // 가산 혼합, HDR 정점 색이 검정으로 페이드
  points: PointInstance[];
  columns: ColumnInstance[];
  beams: BeamInstance[];
  bridgeDetail: BridgeDetail[];
}

export function createParts(): InfraParts {
  return {
    concrete: new MeshData(),
    steel: new MeshData(),
    markings: new MeshData(),
    glow: new MeshData(),
    wash: new MeshData(),
    tube: new MeshData(),
    points: [],
    columns: [],
    beams: [],
    bridgeDetail: [],
  };
}

export function rotYForLateral(lat: V3): number {
  return Math.atan2(-lat[2], lat[0]);
}
