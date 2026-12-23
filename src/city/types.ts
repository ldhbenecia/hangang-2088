// 1 = 1 m, Y 위, 북 = -Z, 동 = +X. rotY/gridAngle은 three.js rotation.y 규약(toWorld), w는 로컬 X, d는 로컬 Z 폭
export interface Vec2 {
  x: number;
  z: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type DistrictKind =
  | 'core'
  | 'midtown'
  | 'sangga'
  | 'hillside'
  | 'apartment'
  | 'industrial'
  | 'riverside'
  | 'megacore'
  | 'corridor'
  | 'oldtown'
  | 'palace'
  | 'brick'
  | 'nightlife'
  | 'showroom'
  | 'campus'
  | 'datacenter'
  | 'park';

export type RoadKind = 'arterial' | 'street' | 'alley' | 'stair';

export interface DistrictZone {
  id: string;
  kind: DistrictKind;
  name: string;
  polygon: Vec2[]; // 윤곽. 분류는 zoneAt(정의 순서, 강둑 띠는 거리)이 하고 다각형은 겹칠 수 있다
  gridBounds?: Vec2[]; // 격자 도로와 필지를 훑는 범위. 없으면 polygon
  gridAngle: number; // rad
  origin: Vec2; // 도로 교차점
  roadPitch: number; // m, 중심 간격(로컬 u, v)
  roadPitchV: number;
  roadWidth: number; // m
  roadKind: RoadKind;
  nameEn: string;
  heights: ZoneHeights; // m, 대부분 [min, max], tallShare 비율만 tallMax까지
  coverage: number;
  litScale: number; // env.windowLitRatio에 곱한다
}

export interface ZoneHeights {
  min: number;
  max: number;
  tallShare: number;
  tallMax: number;
}

export interface River {
  centerline: Vec2[]; // 제어점, x가 엄격히 증가
  waterY: number;
  bankY: number;
  parkY: number;
  bandWidth: number; // m, 제방 밖 강변 구역 띠
  widths: number[]; // 제어점마다 강폭, 사이는 x에 선형
  parkWidths: number[];
  samples: Vec2[]; // 약 10 m 간격 재표본, 거리 쿼리가 쓴다
  channels: SideChannel[];
}

export interface SideChannel {
  id: string;
  name: string;
  centerline: Vec2[];
  width: number; // m, 둔치 없음
}

export type IslandId = 'yeouido' | 'bamseom' | 'nodeul' | 'seorae' | 'seonyu';
export type IslandKind = 'land' | 'marsh' | 'culture' | 'park';

export interface Island {
  id: IslandId;
  name: string;
  kind: IslandKind;
  polygon: Vec2[];
  y: number;
}

export interface Mountain {
  id: string;
  name: string;
  peak: Vec2;
  height: number; // 실제 해발 × 0.375
  radius: number; // m, 산줄기에서 이 봉우리가 차지하는 범위
}

export interface NamedRoad {
  id: string;
  name: string;
  points: Vec2[];
  width: number;
}

export type PalaceId =
  | 'gwanghwamun'
  | 'heungnyemun'
  | 'geunjeongmun'
  | 'geunjeongjeon'
  | 'sajeongjeon'
  | 'gangnyeongjeon'
  | 'gyotaejeon'
  | 'cheonchujeon'
  | 'manchunjeon'
  | 'sujeongjeon'
  | 'jagyeongjeon'
  | 'gyeonghoeru'
  | 'hyangwonjeong'
  | 'geonchunmun'
  | 'yeongchumun'
  | 'sinmumun';

export interface PalaceWall {
  a: Vec2; // terrace는 a(남) → b(북)
  b: Vec2;
  kind: 'wall' | 'corridor' | 'terrace';
  height: number; // m, 궁궐 바닥 위
  width: number; // m
}

export interface SkyLane {
  id: string;
  points: Vec2[];
  samples?: Vec2[]; // 약 10 m 간격 비행 경로. 닫힌 길은 첫 점을 끝에 한 번 더 둔다
  closed: boolean;
  altitude: [number, number]; // 월드 y. 아래 끝이 SKY_LANE_CLEAR 안 건물보다 SKY_LANE_MARGIN 높다
}

export type LandmarkId =
  | 'namsan-mast'
  | 'jamsil-blade'
  | 'yongsan-apex'
  | 'yeouido-gold'
  | 'yeouido-parc1'
  | 'palace'
  | 'yeouido-assembly'
  | 'dongdaemun-plaza'
  | 'heunginjimun'
  | 'sungnyemun'
  | 'seoul-station'
  | 'jongno-tower'
  | 'yeongdong-hall'
  | 'sangam-stadium'
  | 'jamsil-stadium'
  | 'banpo-floating'
  | 'seokchon-lake'
  | 'gwanghwamun-plaza'
  | 'cheongwadae'
  | 'seoul-cityhall'
  | 'nodeul'
  | 'noryangjin-market';

export type LandmarkKind =
  | 'mast'
  | 'supertall'
  | 'apex'
  | 'steppedSlab'
  | 'palace'
  | 'domeHall'
  | 'curvedHall'
  | 'cityGate'
  | 'stationHall'
  | 'ringTower'
  | 'convention'
  | 'stadium'
  | 'floatingIslands'
  | 'lake'
  | 'plaza'
  | 'residence'
  | 'cityHall'
  | 'islandPark'
  | 'market';

export interface Landmark {
  id: LandmarkId;
  name: string;
  kind: LandmarkKind;
  buildingId: number | null; // 건물이 아닌 랜드마크(탑, 궁궐, 물)는 null
  x: number;
  z: number;
  w: number; // m, 점 랜드마크는 0
  d: number;
  rotY: number;
  h: number;
}

// 렌더러는 모르는 종류를 평범한 거더로 그린다
export type BridgeKind =
  'arch' | 'truss' | 'doubleDeck' | 'deckArch' | 'tiedArch' | 'girder' | 'cableStayed';

export type BridgeMotif =
  | 'cyanRib'
  | 'whiteArch'
  | 'redArch'
  | 'textRail'
  | 'railTruss'
  | 'fountain'
  | 'orangeChord'
  | 'subwayDeck'
  | 'redBand'
  | 'ringPylon';

export interface Bridge {
  id: string;
  name: string;
  kind: BridgeKind;
  a: Vec2; // 북쪽 교대
  b: Vec2; // 남쪽 교대
  landA: Vec2; // 진입로가 땅에 닿는 곳. 상판은 교대 deckY에서 여기 0까지 선형으로 내려온다(bridgeDeckY)
  landB: Vec2;
  deckY: number;
  lowerDeckY?: number; // doubleDeck만
  width: number;
  lanes: number;
  structureH: number; // m, 상판 위 아치 꼭대기 또는 트러스 높이
  spans: number; // 교각 = spans - 1
  rail: boolean;
  island?: IslandId;
  motif: BridgeMotif; // 정적인 부분은 infra, 움직이는 부분은 neon이 그린다
}

export type HighwayKind = 'elevated' | 'atGrade' | 'ramp';

export interface Highway {
  id: string;
  name: string;
  kind: HighwayKind;
  points: Vec3[]; // y = 상판 면. highwayCurve(hw)로 곡선을 만든다
  closed: boolean;
  width: number;
  lanes: number;
  pillarSpacing: number; // 0 = 교각 없음
  pillars: Vec3[]; // y = 교각 위 상판 높이
  corridorHalf: number; // 건축 금지 띠 반폭 = (width + 6) / 2
}

export type PeakForm = 'bukhan' | 'dobong' | 'surak';

export interface RidgePeak {
  /** Bearing from the map center, radians (rotY convention). */
  angle: number;
  height: number;
  /** Angular half width (radians). */
  width: number;
  form?: PeakForm; // terrain/peakForms.ts의 실루엣, 없으면 둥근 혹
}

export interface Ridge {
  id: 'ridge-near' | 'ridge-mid' | 'ridge-far';
  radius: number;
  peakNorth: number;
  peakSouth: number;
  segments: number;
  seed: number;
  /** Fixed fog mix toward env.horizonColor (0..1). */
  fog: number;
  /** Bottom of the vertical strip. */
  baseY: number;
  /** Named peaks stamped onto the profile (v3); empty in v2. */
  peaks: RidgePeak[];
}

export interface Road {
  id: number;
  kind: RoadKind;
  a: Vec2;
  b: Vec2;
  width: number;
  district: DistrictKind;
  zoneId: string;
}

export interface Block {
  id: number;
  zoneId: string;
  district: DistrictKind;
  x: number; // 필지를 덮는 사각형(인도·도로 제외). 강 수로와 고가 회랑에 겹치지 않는다
  z: number;
  w: number;
  d: number;
  rotY: number;
  buildingIds: number[];
  open?: true; // 필지는 있지만 건물이 없는 블록(빈터). 공원, 광장, 녹지 후보이고 id는 건물 있는 블록 뒤에 온다
}

export type Archetype =
  | 'setbackTower'
  | 'cylinderTower'
  | 'bracedTower'
  | 'cantileverTower'
  | 'twinTower'
  | 'officeSlab'
  | 'sangga'
  | 'apartmentSlab'
  | 'hillHouse'
  | 'warehouse'
  | 'pavilion'
  | 'taperTower'
  | 'mediaSlab'
  | 'lowOffice'
  | 'hanokRow'
  | 'palaceHall'
  | 'brickWarehouse'
  | 'showroomBox'
  | 'skeleton' // 짓다 만 골조
  | 'serverBlock' // 창 없는 데이터센터·변전 설비
  | 'marketHall' // 넓고 낮은 시장 지붕
  | 'gosiwon'; // 작은 창이 촘촘한 고시원 빌딩

export type TierShape = 'box' | 'cylinder' | 'chamfer';

export type Side = 'px' | 'nx' | 'pz' | 'nz';

export interface Tier {
  x: number;
  z: number;
  w: number;
  d: number;
  y0: number; // 월드 y(baseY 포함). tiers[i].y0 === tiers[i - 1].y1
  y1: number;
  shape: TierShape;
  chamfer: number; // m, chamfer가 아니면 0
}

export interface Cantilever {
  side: Side;
  out: number; // m, 몸체 면 밖으로. 포디움 발자국 안에 머문다
  width: number;
  y0: number;
  y1: number;
}

export interface Skybridge {
  y0: number;
  y1: number;
  width: number;
}

export interface BuildingSpec {
  id: number;
  x: number;
  z: number;
  w: number;
  d: number;
  h: number; // baseY 위 지붕 높이, 첨탑 제외
  rotY: number;
  baseY: number; // 발자국 아래 가장 낮은 지면(경사에서는 아래에 옹벽)
  district: DistrictKind;
  zoneId: string;
  blockId: number;
  archetype: Archetype;
  floorH: number; // m
  groundFloorH: number; // m
  floors: number;
  tiers: Tier[];
  twin?: Tier[];
  skybridge?: Skybridge;
  cantilever?: Cantilever;
  spireH: number; // m, 0 = 없음
  front: Side; // 가장 가까운 도로 쪽(상점 앞, 돌출 간판)
  seed: number;
  tags: {
    storefront: boolean;
    cross?: boolean;
    dong?: number;
    complex?: string;
    corp?: string; // 실제 주인이 맞는 건물만(63빌딩 한화, 롯데월드타워 롯데)
    mega?: boolean; // 메가타워(높이 규칙 예외)
    crown?: string; // 옥상 크라운 영어 표기(기업 크라운이 없는 메가타워)
    name: string;
    mediaFace?: Side;
    landmark?: LandmarkId;
    palacePart?: 'gate' | 'hall' | 'annex' | 'pavilion';
    palaceId?: PalaceId;
  };
}

export interface BuildingFace {
  building: number;
  tier: number; // stack 0이면 tiers, 1이면 twin의 인덱스
  stack: 0 | 1;
  side: Side;
  center: Vec3;
  normal: Vec2;
  tangent: Vec2;
  width: number; // m, 원통 면은 평평한 간판이 쓸 수 있는 현의 길이
  y0: number;
  y1: number;
  street: boolean;
  shape: TierShape;
}

export type SlotKind =
  'pojangmacha' | 'signPole' | 'tree' | 'streetLight' | 'busStop' | 'stairLamp';

export interface StreetSlot {
  kind: SlotKind;
  x: number;
  z: number;
  y: number;
  rotY: number;
  seed: number;
}

export interface TaxiStand {
  id: number;
  roadId: number;
  dir: 1 | -1; // 이 방향(1이면 a에서 b)으로 달리는 차의 오른쪽 가장자리
  s: number; // m, 줄 가운데까지 도로 a에서 잰 거리
  length: number; // m, bays × 칸 길이(테이퍼를 뺀 길이)
  taper: number; // m, 줄 앞뒤로 차도 가장자리까지 비스듬히 드나드는 길이(각각)
  depth: number; // m, 차도 가장자리에서 보도 쪽으로 파낸 깊이
  bays: number;
  x: number; // 줄 가운데
  y: number;
  z: number;
  rotY: number; // 도로 방향
  seed: number;
  reason: 'office' | 'station' | 'landmark';
  name: string; // 앞 건물이나 시설 이름
}

export interface VergeStrip {
  poly: Vec2[]; // 볼록 사각형, Infill.pieces와 같은 방향
  y: number; // m, 바닥 윗면
}

export type InfillKind = 'plaza' | 'green' | 'parking';

export interface Segment {
  a: Vec2;
  b: Vec2;
}

// 필지가 빠져 맨땅으로 남던 블록 조각의 바닥. 메시는 roadGeo.ts가 깔고 소품은 얹지 않는다
export interface Infill {
  id: number;
  zoneId: string;
  kind: InfillKind;
  stand: boolean; // 사람과 로봇이 서도 되는 바닥
  x: number; // 가장 큰 조각의 가운데(늘 바닥 안)
  z: number;
  y: number; // m, 바닥 윗면
  area: number; // ㎡
  pieces: Vec2[][]; // 겹치지 않는 볼록 다각형, 위에서 볼 때 시계 방향(x 동쪽, z 남쪽), 닫는 점 없음
  edges: Segment[]; // 25 ㎡ 미만의 작은 틈은 빈 배열. 바깥 변만(조각끼리 맞닿은 변 제외). 도는 방향은 조각과 같아 진행 방향 오른쪽이 안쪽
  fronts: Segment[]; // edges 가운데 보도나 차도에 닿는 변
  bays: { x: number; z: number; rotY: number }[]; // parking의 주차 칸 가운데. 로컬 x가 폭, z가 길이
  seed: number; // 0~1, 자리에서 만든 값
}

export interface Lake {
  id: 'seokchon-west' | 'seokchon-east';
  name: string;
  poly: Vec2[]; // 물가 윤곽, 위에서 볼 때 반시계, 닫는 점 없음
  waterY: number; // 수면 절대 높이(m)
  shoreW: number; // m, 다각형 바깥 산책로 띠. 도로, 건물, 슬롯이 없다
  island?: Vec2[]; // 서호의 매직아일랜드
}

export interface Place {
  id: string;
  name: string; // HUD와 카드에 구역명 대신 뜨는 표시 이름
  landmark: LandmarkId;
  poly: Vec2[];
}

export interface Bounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface Layout {
  seed: number;
  extentX: number; // 카메라, 안개, 구름, 네온 예산이 쓰는 지도 크기. 내용은 이보다 넓게 깔린다
  extentZ: number;
  bounds: Bounds; // 건물, 도로, 블록이 실제로 놓인 범위(m)
  districts: DistrictZone[];
  river: River;
  bridges: Bridge[];
  highways: Highway[];
  ridges: Ridge[];
  roads: Road[];
  blocks: Block[];
  buildings: BuildingSpec[]; // 인덱스 = id
  slots: StreetSlot[];
  taxiStands: TaxiStand[]; // 로보택시 승강장. 인덱스 = id
  infills: Infill[]; // 인덱스 = id
  verges: VergeStrip[]; // 필지가 빠진 길가의 보도 띠. slots의 가로등, 가로수, 정류장이 이 위에 선다
  islands: Island[];
  mountains: Mountain[];
  namedRoads: NamedRoad[];
  landmarks: Landmark[];
  skyLanes: SkyLane[];
  palaceWalls: PalaceWall[];
  palacePonds: Vec2[][]; // [0] 경회루 연못, [1] 향원정 연못
  lakes: Lake[];
  places: Place[]; // 표시 전용: 배치에 영향이 없다
}
