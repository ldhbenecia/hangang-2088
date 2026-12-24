import type { PeakForm } from '../city/types';

interface Rock {
  c: number; // 중심, 봉우리 반폭 단위의 방위 오프셋
  a: number; // 봉우리 높이에 대한 비율
  w: number; // 밑동 반폭, 봉우리 반폭 단위
  p: number; // 작을수록 옆면이 가파른 화강암 돔, 1에 가까우면 뾰족하다
}

interface Form {
  massif: number; // 바위가 올라앉은 숲 덩어리의 높이 비율
  spread: number; // 그 덩어리의 폭 배율
  rocks: readonly Rock[];
  outline?: readonly (readonly [t: number, share: number])[]; // 바위 대신 쓰는 실루엣 꺾은선, t 오름차순
}

// 도시에서 본 실루엣. 북한산은 만경대(왼쪽), 백운대(가운데, 가장 높음), 인수봉(오른쪽 둥근 바위) 셋, 도봉산은 자운봉을 얹은 암봉 줄, 수락산은 바위 등줄기를 가진 넓은 돔
const FORMS: Record<PeakForm, Form> = {
  bukhan: {
    massif: 0.78,
    spread: 1.15,
    rocks: [],
    // 반원 셋이면 달걀로 보인다: 만경대는 층진 바위, 백운대는 뾰족한 정상과 어깨, 인수봉은 오른쪽이 절벽인 돔
    outline: [
      [-0.54, 0.62],
      [-0.44, 0.75],
      [-0.39, 0.8],
      [-0.35, 0.82],
      [-0.32, 0.88],
      [-0.29, 0.9],
      [-0.25, 0.87],
      [-0.22, 0.875],
      [-0.17, 0.835],
      [-0.12, 0.885],
      [-0.08, 0.915],
      [-0.05, 0.97],
      [-0.01, 1],
      [0.025, 0.985],
      [0.06, 0.93],
      [0.11, 0.905],
      [0.15, 0.85],
      [0.18, 0.835],
      [0.205, 0.87],
      [0.23, 0.92],
      [0.255, 0.945],
      [0.285, 0.955],
      [0.315, 0.945],
      [0.34, 0.91],
      [0.36, 0.85],
      [0.375, 0.77],
      [0.44, 0.71],
      [0.52, 0.62],
    ],
  },
  dobong: {
    massif: 0.8,
    spread: 1.2,
    rocks: [
      { c: -0.66, a: 0.78, w: 0.07, p: 0.8 }, // 오봉: 작은 바위가 성기게
      { c: -0.55, a: 0.83, w: 0.09, p: 0.7 },
      { c: -0.43, a: 0.8, w: 0.06, p: 0.9 },
      { c: -0.35, a: 0.85, w: 0.1, p: 0.7 },
      { c: -0.18, a: 0.9, w: 0.15, p: 0.65 }, // 우이암 쪽 넓은 덩이
      { c: 0.02, a: 0.94, w: 0.08, p: 0.5 }, // 선인봉 절벽
      { c: 0.12, a: 1, w: 0.13, p: 0.6 }, // 자운봉
      { c: 0.24, a: 0.95, w: 0.08, p: 0.5 }, // 만장봉
      { c: 0.42, a: 0.87, w: 0.17, p: 0.75 }, // 신선대 쪽 완만한 덩이
      { c: 0.61, a: 0.79, w: 0.07, p: 0.8 },
    ],
  },
  surak: {
    massif: 0.9,
    spread: 0.95,
    rocks: [
      { c: -0.12, a: 1, w: 0.3, p: 0.8 },
      { c: 0.2, a: 0.97, w: 0.22, p: 0.9 },
    ],
  },
};

export const FORM_REACH = 2.4; // 반폭 단위, 이보다 멀면 형태가 없다

const ROCK_FOOT = 0.9; // 바위 밑동은 덩어리 높이의 이 비율이다. 1보다 작아야 밑동이 덩어리 안에 묻혀 옆이 끊기지 않는다

function outlineAt(line: readonly (readonly [number, number])[], t: number): number {
  for (let i = 1; i < line.length; i++) {
    const [t0, h0] = line[i - 1] as readonly [number, number];
    const [t1, h1] = line[i] as readonly [number, number];
    if (t >= t0 && t <= t1) return h0 + ((h1 - h0) * (t - t0)) / (t1 - t0);
  }
  return 0;
}

// t: 봉우리 방위에서 반폭 단위로 잰 거리. 덩어리(가우스)와 바위 중 높은 쪽
export function peakFormShare(form: PeakForm, t: number): number {
  const f = FORMS[form];
  const body = (u: number): number => f.massif * Math.exp(-((u / f.spread) ** 2));
  let h = body(t);
  if (f.outline) h = Math.max(h, outlineAt(f.outline, t));
  for (const r of f.rocks) {
    const x = Math.abs(t - r.c) / r.w;
    const rise = r.a - body(r.c) * ROCK_FOOT;
    if (x < 1) h = Math.max(h, body(t) * ROCK_FOOT + rise * (1 - Math.pow(x, Math.pow(r.p, -1.5))));
  }
  return h;
}
