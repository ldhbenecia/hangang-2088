import { clockMinutes, formatClock } from '../core/clock';
import type { CardInfo, CardSubject } from './cardInfo';

export type RigMode = 'orbit' | 'fly' | 'cinematic' | 'flight';

export interface Hud {
  setMode(mode: RigMode): void;
  setDistrict(name: string): void; // ''이면 숨김
  onCard(fn: (open: boolean) => void): () => void;
  onHelp(fn: (open: boolean) => void): () => void;
  showCard(b: CardSubject | null): void;
  toast(text: string): void;
  toggle(force?: boolean): boolean;
  toggleHelp(force?: boolean): boolean;
  readonly helpOpen: boolean;
  showHint(): void;
  readonly visible: boolean;
  update(timeOfDay: number): void;
  dispose(): void;
}

const HINT_MS = 7000;

export function createHud(opts: {
  visible: boolean;
  onDeselect?: () => void;
  onModeExit?: () => void; // 터치 화면에서 모드 라벨 옆 × 버튼
}): Hud {
  const root = document.getElementById('hud');
  const clockEl = document.getElementById('clock');
  const modeEl = document.getElementById('hud-mode');
  const modeExit = document.getElementById('hud-mode-exit');
  const coarse = window.matchMedia('(pointer: coarse)'); // 터치 화면에는 Esc가 없어 × 버튼을 쓴다
  const narrow = window.matchMedia('(max-width: 640px)'); // style.css 제목 줄 규칙과 같은 기준
  const onModeExit = (): void => opts.onModeExit?.();
  modeExit?.addEventListener('click', onModeExit);
  const renderMode = (): void => {
    if (!modeEl) return;
    const fly = coarse.matches
      ? '비행 모드'
      : narrow.matches
        ? '비행 · Esc'
        : '비행 모드 · Esc로 끄기';
    const label = mode === 'fly' ? fly : mode === 'cinematic' ? '시네마틱' : '';
    modeEl.textContent = label;
    modeEl.hidden = label === '';
    if (modeExit) modeExit.hidden = label === '' || !coarse.matches;
  };
  coarse.addEventListener('change', renderMode);
  narrow.addEventListener('change', renderMode);
  const card = document.getElementById('hud-card');
  const toastEl = document.getElementById('hud-toast');
  const hint = document.getElementById('hud-hint');
  const help = document.getElementById('help');
  const helpClose = document.getElementById('help-close');
  const cardClose = document.getElementById('card-close');
  let clockMins = -1;
  let mode: RigMode | null = null;
  let toastTimer = 0;
  let hintTimer = 0;
  let visible = true;
  let helpReturn: HTMLElement | null = null;
  const districtEl = document.getElementById('hud-district');
  let district = '';
  const cardListeners = new Set<(open: boolean) => void>();
  const helpListeners = new Set<(open: boolean) => void>();
  // 오버레이 배치 규칙은 style.css가 #hud의 이 속성으로 건다.
  const mark = (name: 'card' | 'help', open: boolean): void => {
    if (root) root.dataset[name] = open ? 'open' : 'closed';
  };

  let shown: CardSubject | null = null;
  let cardInfo: Promise<typeof import('./cardInfo')> | null = null;
  const loadCardInfo = (): Promise<typeof import('./cardInfo')> =>
    (cardInfo ??= import('./cardInfo')
      .catch(() => import('./cardInfo'))
      .catch((err: unknown) => {
        cardInfo = null; // 두 번 실패하면 다음 선택 때 다시 받는다
        throw err;
      }));
  const open = (b: CardSubject | null): void => {
    if (!card) return;
    card.hidden = !b;
    mark('card', !!b);
    for (const fn of cardListeners) fn(!!b);
  };
  const field = (name: string, text: string): void => {
    const el = card?.querySelector<HTMLElement>(`[data-field="${name}"]`);
    if (el) el.textContent = text;
  };
  const hideHint = (): void => {
    clearTimeout(hintTimer);
    if (hint) hint.hidden = true;
  };
  const onCardClose = (): void => opts.onDeselect?.();
  const onHelpClose = (): void => {
    hud.toggleHelp(false);
  };
  cardClose?.addEventListener('click', onCardClose);
  helpClose?.addEventListener('click', onHelpClose);

  const hud: Hud = {
    get visible() {
      return visible;
    },
    showHint() {
      if (!hint) return;
      hint.hidden = false;
      clearTimeout(hintTimer);
      hintTimer = window.setTimeout(hideHint, HINT_MS);
    },
    get helpOpen() {
      return help ? help.hidden === false : false;
    },
    setMode(m) {
      if (m === mode) return;
      mode = m;
      if (root) root.dataset.mode = m;
      renderMode();
      if (m !== 'orbit' && m !== 'flight') hideHint();
    },
    setDistrict(name) {
      if (name === district || !districtEl) return;
      district = name;
      districtEl.textContent = name;
    },
    onCard(fn) {
      cardListeners.add(fn);
      return () => cardListeners.delete(fn);
    },
    onHelp(fn) {
      helpListeners.add(fn);
      return () => helpListeners.delete(fn);
    },
    showCard(b) {
      if (!card) return;
      shown = b;
      if (!b) {
        open(null);
        return;
      }
      // 카드 문구는 첫 선택 때 받는 청크다. 기다리는 사이 다른 건물을 고르면 마지막 것만 연다
      void loadCardInfo().then(
        ({ cardOf }) => {
          if (shown !== b) return;
          const info = cardOf(b);
          for (const k of Object.keys(info) as (keyof CardInfo)[]) field(k, info[k]);
          open(b);
        },
        (err: unknown) => {
          console.error('card chunk failed to load', err);
        },
      );
    },
    toast(text) {
      if (!toastEl) return;
      toastEl.textContent = text;
      toastEl.classList.add('is-in');
      clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => toastEl.classList.remove('is-in'), 1600);
    },
    toggle(force) {
      visible = force ?? !visible;
      root?.classList.toggle('is-hidden', !visible);
      return visible;
    },
    toggleHelp(force) {
      if (!help) return false;
      const isOpen = help.hidden === false;
      const open = force ?? !isOpen;
      if (open === isOpen) return open;
      help.hidden = !open;
      mark('help', open);
      for (const fn of helpListeners) fn(open);
      if (open) {
        hideHint();
        helpReturn = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        helpClose?.focus({ preventScroll: true });
      } else {
        helpReturn?.focus({ preventScroll: true });
        helpReturn = null;
      }
      return open;
    },
    update(timeOfDay) {
      const mins = clockMinutes(timeOfDay);
      if (clockEl && mins !== clockMins) {
        clockMins = mins;
        clockEl.textContent = formatClock(mins);
      }
    },
    dispose() {
      clearTimeout(toastTimer);
      clearTimeout(hintTimer);
      cardClose?.removeEventListener('click', onCardClose);
      modeExit?.removeEventListener('click', onModeExit);
      coarse.removeEventListener('change', renderMode);
      narrow.removeEventListener('change', renderMode);
      helpClose?.removeEventListener('click', onHelpClose);
      cardListeners.clear();
      helpListeners.clear();
      if (root) {
        delete root.dataset.card;
        delete root.dataset.help;
      }
    },
  };
  hud.toggle(opts.visible);
  hud.setMode('orbit');
  return hud;
}
