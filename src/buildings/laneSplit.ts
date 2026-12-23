export interface LaneSplit {
  cars: number[]; // m, 가운데선에서 차 차로 가운데(진행 방향 오른쪽 +)
  band?: readonly [l0: number, l1: number]; // 차가 다니지 않는 띠의 두 가장자리
  service?: number; // 맨 바깥 차로 가운데: 버스 정류장, 로봇, 로보택시
}

// lanes는 roadLanes(width, arterial). 넓은 간선은 안쪽 두세 차로에만 차를 모은다
export function laneSplit(lanes: readonly number[], arterial: boolean): LaneSplit {
  if (!arterial || lanes.length < 3) return { cars: [...lanes] };
  const n = lanes.length >= 6 ? 3 : 2;
  const half = ((lanes[1] as number) - (lanes[0] as number)) / 2;
  const service = lanes[lanes.length - 1] as number;
  const cars = lanes.slice(0, n);
  if (lanes.length === n + 1) return { cars, service };
  return { cars, service, band: [(cars[n - 1] as number) + half, service - half] };
}
