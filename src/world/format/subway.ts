// 지하철과 전철의 노선(subway.json). 좌표는 기준점에서 잰 m의 정수다.
export interface WorldSubway {
  stations: SubwayStation[];
  lines: SubwayLine[];
}

export interface SubwayStation {
  name: string; // '역'을 뗀 이름. 서울역만 그대로 둔다
  x: number; // 환승역은 노선마다의 자리를 평균한다
  z: number;
}

export interface SubwayLine {
  name: string; // '2호선', '경의·중앙선'
  colour: string; // 노선도의 색, '#RRGGBB'
  routes: SubwayRoute[]; // 본선과 지선. 두 역 사이의 구간은 한 번만 나온다
}

export interface SubwayRoute {
  loop: boolean; // 마지막 역에서 첫 역으로 이어진다
  stops: [station: number, vertex: number][]; // 달리는 순서. vertex는 path에서 역이 있는 정점의 번호
  path: number[]; // 선로의 x, z가 번갈아 온다. 끊긴 자료는 역 사이를 곧게 잇는다
}
