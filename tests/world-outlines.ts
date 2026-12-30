import type { BuildingUse } from '../src/world/buildings';

export interface Outline {
  name: string;
  rings: number[][];
  height: number;
  use: BuildingUse;
}

// prettier-ignore
export const OUTLINES: Outline[] = [
  { name: '상가', rings: [[0, 0, 16, 0, 16, 14, 0, 14]], height: 15, use: 'shop' },
  { name: '좁은 상가', rings: [[30, 0, 34.5, 0, 34.5, 18, 30, 18]], height: 12, use: 'shop' },
  { name: '주택', rings: [[60, 0, 70, 0, 70, 9, 60, 9]], height: 7, use: 'house' },
  { name: 'ㄱ자 주택', rings: [[90, 0, 102, 0, 102, 6, 97, 6, 97, 12, 90, 12]], height: 9, use: 'house' },
  { name: 'ㄷ자 한옥', rings: [[120, 0, 134, 0, 134, 12, 130, 12, 130, 4, 124, 4, 124, 12, 120, 12]], height: 4.5, use: 'heritage' },
  { name: '네모 한옥', rings: [[150, 0, 162, 0, 162, 6, 150, 6]], height: 5, use: 'heritage' },
  { name: 'ㅁ자 학교', rings: [[180, 0, 230, 0, 230, 40, 180, 40], [192, 10, 218, 10, 218, 30, 192, 30]], height: 15, use: 'civic' },
  { name: '사무 타워', rings: [[210, 0, 250, 0, 250, 34, 210, 34]], height: 120, use: 'office' },
  { name: '원형 타워', rings: [[276.0, 18.0, 275.39, 22.66, 273.59, 27.0, 270.73, 30.73, 267.0, 33.59, 262.66, 35.39, 258.0, 36.0, 253.34, 35.39, 249.0, 33.59, 245.27, 30.73, 242.41, 27.0, 240.61, 22.66, 240.0, 18.0, 240.61, 13.34, 242.41, 9.0, 245.27, 5.27, 249.0, 2.41, 253.34, 0.61, 258.0, 0.0, 262.66, 0.61, 267.0, 2.41, 270.73, 5.27, 273.59, 9.0, 275.39, 13.34]], height: 90, use: 'office' },
  { name: '판상형 아파트', rings: [[270, 0, 330, 0, 330, 12, 270, 12]], height: 55, use: 'apartment' },
  { name: 'Y자 아파트', rings: [[300, 0, 310, 8, 320, 0, 326, 8, 316, 17, 316, 30, 308, 30, 308, 17, 296, 8]], height: 60, use: 'apartment' },
  { name: '예각 삼각형', rings: [[330, 0, 354, 0, 333, 9]], height: 14, use: 'shop' },
  { name: '초소', rings: [[360, 0, 362, 0, 362, 2, 360, 2]], height: 2.6, use: 'unknown' },
  { name: '창고', rings: [[390, 0, 420, 0, 420, 18, 390, 18]], height: 8, use: 'warehouse' },
  { name: '교회', rings: [[420, 0, 434, 0, 434, 20, 430, 20, 430, 24, 424, 24, 424, 20, 420, 20]], height: 14, use: 'religious' },
  { name: '별 모양', rings: [[460, 0, 463, 7, 470, 10, 463, 13, 460, 20, 457, 13, 450, 10, 457, 7]], height: 10, use: 'unknown' },
  { name: '모서리 깎인 상가', rings: [[483, 0, 498, 0, 498, 14, 480, 14, 480, 3]], height: 18, use: 'shop' },
  { name: '캐노피', rings: [[510, 0, 522, 0, 522, 6, 510, 6]], height: 5, use: 'canopy' },
  { name: '주차장', rings: [[540, 0, 565, 0, 565, 20, 540, 20]], height: 12, use: 'parking' },
  { name: '톱니 벽', rings: [[570, 0, 574, 0, 574, 1, 578, 1, 578, 0, 582, 0, 582, 1, 586, 1, 586, 0, 590, 0, 590, 12, 570, 12]], height: 24, use: 'hotel' },
];
