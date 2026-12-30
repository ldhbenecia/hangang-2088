// public/world/v0/places.json: 이름표와 미니맵에 쓰는 구, 동, 한강. 좌표는 기준점에서 잰 m의 정수다.
export type FlatRing = number[]; // x0, z0, x1, z1, ... 끝점은 되풀이하지 않는다

export interface WorldPlace {
  name: string;
  nameEn: string;
  x: number;
  z: number;
  border: FlatRing[];
}

export interface WorldDong extends WorldPlace {
  district: string;
}

export interface WorldPlaces {
  districts: WorldPlace[];
  dongs: WorldDong[];
  river: FlatRing[][]; // 다각형마다 첫 고리가 바깥, 나머지는 섬
}
