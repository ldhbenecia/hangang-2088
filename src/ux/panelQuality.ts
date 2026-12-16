import { parseQuery } from '../core/query';
import { segmentedArrows, type On } from './dom';
import type { Perf } from './perf';
import { QUALITY_STORAGE_KEY, type UserTier } from './quality';
import { track } from './track';

const TIER_KO: Readonly<Record<UserTier, string>> = { high: '상', medium: '중', low: '하' };

// 자동, 또는 프레임 시간 조절을 끄는 고정 단계(저장됨).
export function wireQuality(perf: Perf, on: On): { render(): void } {
  const group = document.getElementById('quality-group');
  const now = document.getElementById('quality-now');
  const urlQuality = parseQuery(location.search).quality !== undefined;
  const buttons = [...(group?.querySelectorAll<HTMLButtonElement>('button[data-quality]') ?? [])];
  let last = '';
  const render = (): void => {
    const q = perf.quality();
    const key = `${q.tier}/${q.auto}`;
    if (key === last) return;
    last = key;
    if (group) group.hidden = q.tier === 'ci';
    const picked = q.auto ? 'auto' : q.tier;
    for (const b of buttons) b.setAttribute('aria-checked', String(b.dataset.quality === picked));
    if (now)
      now.textContent = q.tier === 'ci' ? '' : `· ${q.auto ? '자동 · ' : ''}${TIER_KO[q.tier]}`;
  };
  for (const b of buttons) {
    on(b, 'click', () => {
      const choice = b.dataset.quality as 'auto' | UserTier;
      // ?quality=가 부팅 때 저장값보다 우선하므로, 그 아래서 고른 값은 이번 방문에만 적용한다.
      if (!urlQuality) {
        try {
          localStorage.setItem(QUALITY_STORAGE_KEY, choice);
        } catch {
          // 저장소가 막혀도 이번 방문에는 적용된다.
        }
      }
      perf.choose(choice);
      render();
      track('quality_set', { tier: choice });
    });
  }
  segmentedArrows(on, group?.querySelector('.segmented') ?? null, buttons, () =>
    buttons.findIndex((b) => b.getAttribute('aria-checked') === 'true'),
  );
  render();
  return { render };
}
