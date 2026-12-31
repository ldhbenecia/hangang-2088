interface Credit {
  part: string;
  text: string;
  license: string;
  url: string;
}

// public/world/LICENSE.md와 public/assets/LICENSES.md의 요약. 테스트가 빠진 이름을 잡는다
export const CREDITS: readonly Credit[] = [
  {
    part: '지도',
    text: '© OpenStreetMap contributors',
    license: 'ODbL 1.0',
    url: 'https://www.openstreetmap.org/copyright',
  },
  {
    part: '지형',
    text: 'Terrain Tiles: Mapzen; SRTM and GMTED2010 courtesy of the U.S. Geological Survey; ETOPO1 U.S. National Oceanic and Atmospheric Administration',
    license: '',
    url: 'https://registry.opendata.aws/terrain-tiles/',
  },
  { part: '질감', text: 'ambientCG', license: 'CC0 1.0', url: 'https://ambientcg.com/' },
  {
    part: '질감',
    text: 'Poly Haven: Dimitrios Savva, Rob Tuytel, Jan Burghardt, Charlotte Baglioni, Jenelle van Heerden, Sergej Majboroda, Dario Barresi, Amal Kumar, Rico Cilliers',
    license: 'CC0 1.0',
    url: 'https://polyhaven.com/',
  },
  {
    part: '모델',
    text: 'Poly Haven: Monsta3D, James Ray Cock, Garrison Gager, Yann Kervran',
    license: 'CC0 1.0',
    url: 'https://polyhaven.com/models',
  },
  {
    part: '사람',
    text: 'MakeHuman: Data Collection AB, Joel Palmius, Jonas Hauquier',
    license: 'CC0 1.0',
    url: 'https://github.com/makehumancommunity/makehuman',
  },
  {
    part: '글꼴',
    text: 'Google Fonts: The Black Han Sans Project Authors, The Do Hyeon Project Authors, The BM JUA Project Authors, The Gaegu Project Authors, HanYang I&C Co., Ltd., The Bebas Neue Project Authors (Dharma Type), The Chakra Petch Project Authors',
    license: 'OFL 1.1',
    url: 'https://github.com/google/fonts',
  },
];

function build(): HTMLDialogElement {
  const dialog = document.createElement('dialog');
  dialog.id = 'credits';
  dialog.className = 'credits';
  const title = document.createElement('h2');
  title.id = 'credits-title';
  title.textContent = '출처';
  dialog.setAttribute('aria-labelledby', title.id);
  dialog.append(title);
  let part = '';
  for (const c of CREDITS) {
    if (c.part !== part) {
      const h = document.createElement('h3');
      h.textContent = part = c.part;
      dialog.append(h);
    }
    const p = document.createElement('p');
    const a = document.createElement('a');
    a.href = c.url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = c.text;
    p.append(a, c.license && ` · ${c.license}`);
    dialog.append(p);
  }
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = '닫기';
  close.addEventListener('click', () => dialog.close());
  dialog.append(close);
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close(); // 바깥(backdrop)을 누름
  });
  dialog.addEventListener('keydown', (e) => e.stopPropagation()); // 카메라 단축키로 새지 않게
  return dialog;
}

// 화면 구석의 출처 표기(world/credit.ts)를 누르면 목록을 연다. 이 청크가 없으면 표기는 링크로 남는다
export function attachCredits(): () => void {
  let dialog: HTMLDialogElement | null = null;
  const open = (e: MouseEvent): void => {
    if (!(e.target instanceof Element) || !e.target.closest('#map-credit')) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    if (!dialog) {
      dialog = build();
      document.body.append(dialog);
    }
    dialog.showModal();
  };
  document.addEventListener('click', open); // 표기는 세계가 늦게 띄울 수 있어 문서에서 받는다
  return () => {
    document.removeEventListener('click', open);
    dialog?.remove();
  };
}
