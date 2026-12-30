// boot.ts도 읽으므로 다른 모듈을 import하지 않는다
export const isRealWorld = (search: string): boolean =>
  new URLSearchParams(search).get('world') === 'real';
