const CELL = 4; // m
export const RIVER_MAP = { x0: -2160, z0: -1160, w: 1080, h: 450, cell: CELL } as const;
export const SHORE_REACH = 3 * CELL; // m, 물가에서 이만큼 떨어지면 거리 값이 1이 된다(상자 흐림 3칸을 두 번)
export const BANK_COLS = 512;
export const BANK_UNIT = 2; // m, 강변 높이와 물러난 거리의 한 단계
export const WAVE_RANGE = 3.5; // 8비트에 담는 기울기 한계(제곱평균의 배수)
export const DROPS = 32; // 텍셀, 빗방울 자리와 때를 정하는 난수 무늬. 해시 함수로 계산하면 강 전체가 몇 배 느려진다
