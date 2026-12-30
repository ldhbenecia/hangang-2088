const OSM = 'https://www.openstreetmap.org/copyright';

// 지도 자료의 출처. ODbL이 화면에 보이는 표기를 요구하므로 HUD를 숨겨도 남긴다
export function showCredit(attribution: readonly string[]): () => void {
  const [first, ...rest] = attribution;
  if (!first) return () => {};
  const a = document.createElement('a');
  a.id = 'map-credit';
  a.href = OSM;
  a.target = '_blank';
  a.rel = 'noopener';
  a.textContent = first;
  a.title = rest.join('\n');
  a.style.cssText =
    'position:fixed;right:6px;bottom:1px;z-index:30;font:10px/14px sans-serif;color:#cfe6e4;opacity:.75;text-decoration:none;text-shadow:0 0 3px #000,0 0 2px #000';
  document.body.append(a);
  return () => a.remove();
}
