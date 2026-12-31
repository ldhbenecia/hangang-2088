import type { Site } from '../../core/site';
import type { WorldSearch } from '../../world/format/search';
import type { CameraRig } from '../cameraRig';
import { listen } from '../dom';
import { isTyping } from '../rigKeys';
import { inRect, type PlaceIndex, areaAt } from './places';
import { createSearch, isTall, kindText, normalize, placePose, type Place } from './search';

const SKY = 3000; // m, 이 높이에서 내려다보며 지붕을 찾는다

async function loadSearch(): Promise<WorldSearch> {
  const url = new URL(`${import.meta.env.BASE_URL}world/v0/search.json`, document.baseURI);
  const res = await fetch(url);
  // 정적 서버는 없는 파일에 index.html을 돌려주기도 한다
  if (!res.ok || res.headers.get('content-type')?.includes('text/html')) {
    throw new Error(`search.json answered ${res.status}`);
  }
  return (await res.json()) as WorldSearch;
}

// 타일이 와 있고 이름이 같으면 건물을 누른 것과 같이 카드까지 연다
function buildingAt(site: Site, p: Place): number | null {
  if (!isTall(p.kind) || !site.loaded(p.x, p.z)) return null;
  const hit = site.raycast({ x: p.x, y: SKY, z: p.z }, { x: 0, y: -1, z: 0 }, SKY);
  if (hit?.kind !== 'building') return null;
  const b = site.building(hit.id);
  return b && normalize(b.name) === normalize(p.name) ? hit.id : null;
}

// 자료가 커서(gzip 약 280 KB) 상자를 처음 열 때 받는다
export function createSearchBox(
  site: Site,
  places: PlaceIndex,
  rig: CameraRig,
): { dispose(): void } {
  let search: ReturnType<typeof createSearch> | null = null;
  let disposed = false;
  let state: 'idle' | 'loading' | 'failed' = 'idle';
  const cleanup: (() => void)[] = [];
  const on = listen(cleanup);

  const root = document.createElement('div');
  root.id = 'place-search';
  root.className = 'place-search';
  root.setAttribute('role', 'search');
  const input = document.createElement('input');
  input.type = 'text';
  input.placeholder = '역, 동네, 건물 찾기';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.enterKeyHint = 'go';
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-label', '이름으로 찾아가기');
  input.setAttribute('aria-controls', 'place-results');
  input.setAttribute('aria-autocomplete', 'list');
  const list = document.createElement('ul');
  list.id = 'place-results';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', '찾은 곳');
  root.append(input, list);
  document.getElementById('hud')?.append(root);

  let found: Place[] = [];
  let active = 0;
  const mark = (): void => {
    [...list.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === active)));
    if (found.length > 0) input.setAttribute('aria-activedescendant', `place-${active}`);
    else input.removeAttribute('aria-activedescendant');
  };
  const show = (open: boolean): void => {
    found = open && search ? search(input.value) : [];
    active = 0;
    list.replaceChildren(
      ...found.map((p, i) => {
        const li = document.createElement('li');
        li.id = `place-${i}`;
        li.dataset.index = String(i);
        li.setAttribute('role', 'option');
        const where = document.createElement('span');
        const area = areaAt(places.dongs, p.x, p.z) ?? areaAt(places.districts, p.x, p.z);
        where.textContent = [area?.name === p.name ? '' : area?.name, kindText(p.kind)]
          .filter(Boolean)
          .join(' · ');
        li.append(p.name, where);
        return li;
      }),
    );
    const empty = open && found.length === 0 && normalize(input.value) !== '';
    if (empty) {
      const li = document.createElement('li');
      li.className = 'place-none';
      li.textContent = search
        ? '이 지도에 없는 이름입니다'
        : state === 'failed'
          ? '이름을 받지 못했습니다. 다시 눌러 주세요'
          : '이름을 받는 중입니다';
      list.append(li);
    }
    list.hidden = list.children.length === 0;
    input.setAttribute('aria-expanded', String(found.length > 0));
    mark();
  };
  const go = (p: Place | undefined): void => {
    if (!p) return;
    input.value = p.name;
    show(false);
    input.blur(); // 이동 키가 다시 카메라로 가게
    const id = buildingAt(site, p);
    if (id !== null) rig.select(id);
    else {
      const { position, target } = rig.debug();
      rig.goPlace(p.name, placePose(p, { position, target }));
    }
  };

  const load = (): void => {
    if (search || state === 'loading') return;
    state = 'loading';
    loadSearch()
      .then((data) => {
        search = createSearch(data, (x, z) => inRect(site.bounds, x, z));
        state = 'idle';
      })
      .catch((err: unknown) => {
        state = 'failed'; // 다음에 열 때 다시 받는다
        console.warn('ux: place names for search failed to load', err);
      })
      .finally(() => {
        if (!disposed) show(document.activeElement === input);
      });
  };

  show(false);
  on(input, 'input', () => show(true));
  on(input, 'focus', () => {
    load();
    input.select();
    show(true);
  });
  on(input, 'blur', () => show(false));
  on(input, 'keydown', (e) => {
    e.stopPropagation(); // 카메라 단축키로 새지 않게
    if (e.isComposing) return; // 한글을 짓는 중의 Enter는 글자를 끝내는 키다
    if (e.key === 'Enter') go(found[active]);
    else if (e.key === 'Escape') {
      input.value = '';
      input.blur();
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && found.length > 0) {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length;
      mark();
    }
  });
  on(list, 'pointerdown', (e) => {
    e.preventDefault(); // 누르는 순간 입력이 풀려 목록이 닫히지 않게
  });
  on(list, 'click', (e) => {
    const li = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-index]') : null;
    if (li) go(found[Number(li.dataset.index)]);
  });
  const onSlash = (e: KeyboardEvent): void => {
    if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
    e.preventDefault();
    input.focus();
  };
  document.addEventListener('keydown', onSlash);
  cleanup.push(() => document.removeEventListener('keydown', onSlash));

  return {
    dispose() {
      disposed = true;
      for (const fn of cleanup) fn();
      root.remove();
    },
  };
}
