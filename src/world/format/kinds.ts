// 번호는 타일 파일에 그대로 저장된다. 바꾸거나 다시 쓰지 말고 뒤에 더한다.
export const RoadKind = {
  motorway: 1,
  trunk: 2,
  primary: 3,
  secondary: 4,
  tertiary: 5,
  unclassified: 6,
  residential: 7,
  livingStreet: 8,
  service: 9,
  busway: 10,
  track: 11,
  pedestrian: 12,
  footway: 13,
  cycleway: 14,
  path: 15,
  steps: 16,
} as const;

export const RoadFlag = {
  oneway: 1, // 정점 순서가 진행 방향
  bridge: 2,
  tunnel: 4,
  link: 8, // 진출입 램프
  roundabout: 16,
  crossing: 32, // 보행로 가운데 횡단보도 구간
  widthTagged: 64, // 폭이 width 태그에서 왔다. 없으면 차로 수나 종류로 정한 값
  area: 128, // 보행 광장의 둘레선
} as const;

export const Sidewalk = { unknown: 0, none: 1, left: 2, right: 3, both: 4, separate: 5 } as const;

export const NodeFlag = {
  edge: 1, // 타일 경계에서 잘린 끝. 이웃 타일의 같은 자리 노드로 이어진다
  signal: 2,
  deadEnd: 4,
  raised: 8, // 다리나 터널 위의 노드. 땅에 닿지 않는다
} as const;

export const BuildingKind = {
  unknown: 0,
  house: 1,
  apartments: 2,
  office: 3,
  commercial: 4,
  retail: 5,
  hotel: 6,
  school: 7,
  hospital: 8,
  government: 9,
  religious: 10,
  traditional: 11, // 궁궐, 한옥, 성문
  culture: 12,
  station: 13,
  industrial: 14,
  parking: 15,
  sports: 16,
  shed: 17, // 초소, 창고, 매점
  canopy: 18, // 벽 없는 지붕
  mast: 19, // 통신탑, 송전탑. 층과 지붕이 없고 height가 전체 높이다
} as const;

export const BuildingFlag = {
  relation: 1, // id가 OSM way가 아니라 relation 번호다
  part: 2, // building:part
  hasParts: 4, // part가 이 윤곽을 채운다. 그리지 않고 카드와 충돌에만 쓴다
  heritage: 8, // 궁, 성문, 문화재. 2088년에도 그대로 남긴다
  synthetic: 16, // 지도에 집이 없는 골목을 채운 지어낸 건물. id는 OSM 번호가 아니다
} as const;

export const HeightSource = { estimated: 0, levels: 1, tagged: 2 } as const;

export const BuildingMaterial = {
  unknown: 0,
  brick: 1,
  concrete: 2,
  glass: 3,
  stone: 4,
  metal: 5,
  wood: 6,
  plaster: 7,
  tile: 8,
} as const;

export const RoofShape = {
  unknown: 0,
  flat: 1,
  gabled: 2,
  hipped: 3,
  pyramidal: 4,
  dome: 5,
  round: 6,
  skillion: 7,
} as const;

// 겹치면 번호가 큰 쪽을 위에 그린다.
export const AreaKind = {
  residential: 1,
  commercial: 2,
  industrial: 3,
  campus: 4, // 학교, 병원 터
  military: 5,
  railway: 6,
  construction: 7,
  farmland: 8,
  cemetery: 9,
  park: 10,
  heritage: 11, // 궁궐, 종묘 터
  forest: 12,
  scrub: 13,
  grass: 14,
  garden: 15,
  sand: 16,
  rock: 17,
  parking: 18,
  plaza: 19,
  pitch: 20,
  playground: 21,
  water: 22,
  river: 23,
  pool: 24,
} as const;

export const LineKind = {
  rail: 1,
  subway: 2,
  stream: 3,
  wall: 4,
  barrier: 5,
  cityWall: 6,
} as const;

export const PointKind = {
  tree: 1,
  signal: 2,
  crossing: 3,
  busStop: 4,
  subwayEntrance: 5, // ref가 출구 번호
  shop: 6,
  food: 7,
  cafe: 8,
  bar: 9,
  convenience: 10,
  bank: 11,
  pharmacy: 12,
  medical: 13,
  hotel: 14,
  office: 15,
  culture: 16,
  school: 17,
  government: 18,
  religious: 19,
  police: 20,
  fuel: 21,
  parking: 22,
  toilet: 23,
  bench: 24,
  lamp: 25,
  monument: 26,
  station: 27,
  place: 28, // 동네 이름
  peak: 29,
  service: 30, // 미용실, 세탁소처럼 간판이 있는 그 밖의 가게
} as const;
