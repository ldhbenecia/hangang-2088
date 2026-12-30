// 기본 화면의 첫 묶음에 들어간다: 바닥에 필요한 것만 둔다(벽은 wall.ts)
export type MaterialSet = 'floor' | 'wall';

export interface MaterialLayer {
  file: string;
  period: number; // m, 질감이 되풀이되는 길이. 2의 거듭제곱만: 512 m 타일의 원점에서 이음매가 없다
  loose: boolean; // 줄눈이 없는 재질: 어긋나게 한 번 더 읽어 반복을 감춘다
}

export const MACRO_PERIOD = 64; // m, 큰 얼룩
export const LUMA_MAX = 3; // 밝기는 평균의 몇 배인지를 0..LUMA_MAX로 담는다
export const HUE_MAX = 2;
export const HUE_SIZE = 256;

export interface BakedLayer {
  color: readonly [number, number, number]; // 사진의 평균색, 선형
  rough: number;
}
