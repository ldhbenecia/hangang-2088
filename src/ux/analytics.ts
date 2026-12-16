// GA4 방문 통계. 배포 사이트에서만 켜지며 좌표, 사람 식별자, 자유 텍스트는 보내지 않는다.

export const ANALYTICS_STORAGE_KEY = 'hangang.analytics';

export const PAGES_HOST = 'ldhbenecia.github.io'; // 다른 호스트의 사본이 같은 ID로 보고하지 않게

export interface LoadContext {
  id: string | undefined;
  hostname: string;
  search: string;
  webdriver: boolean;
  doNotTrack: boolean; // DNT 또는 GPC
  optedOut: boolean;
}

export function shouldLoad(c: LoadContext): boolean {
  if (!c.id || !/^G-[A-Z0-9]{4,}$/.test(c.id)) return false;
  if (c.hostname !== PAGES_HOST) return false;
  const q = new URLSearchParams(c.search);
  if (q.has('debug') || q.has('notrack') || q.get('quality') === 'ci') return false;
  return !c.webdriver && !c.doNotTrack && !c.optedOut;
}

export function readOptOut(storage: Pick<Storage, 'getItem'> | null): boolean {
  try {
    return storage?.getItem(ANALYTICS_STORAGE_KEY) === 'off';
  } catch {
    return false;
  }
}

// 보내는 이벤트와 매개변수의 전부. 값은 앱 안의 이름과 거친 구간뿐이다.
const EVENTS = {
  boot_result: { result: ['ready', 'error'], ready_bucket: ['<2s', '2-5s', '5-10s', '>10s'] },
  quality_tier: { tier: ['high', 'medium', 'low'] },
  preset_used: { preset: null },
  district_used: { district: null },
  landmark_used: { landmark: null },
  mode_entered: { mode: ['fly', 'cinematic'] },
  weather_set: { weather: ['clear', 'overcast', 'rain'] },
  time_set: { period: ['night', 'dawn', 'day', 'dusk'], via: ['scrub', 'tick'] },
  time_flow: { state: ['play', 'pause'] },
  quality_set: { tier: ['auto', 'high', 'medium', 'low'] },
  session_length: { bucket: ['<30s', '30s-2m', '2-5m', '5-15m', '>15m'] },
} as const satisfies Record<string, Record<string, readonly string[] | null>>;

export type AnalyticsEvent = keyof typeof EVENTS;

export function cleanEvent(
  name: string,
  params: Record<string, string>,
): Record<string, string> | null {
  if (!Object.hasOwn(EVENTS, name)) return null;
  const spec = EVENTS[name as AnalyticsEvent] as Record<string, readonly string[] | null>;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(params)) {
    if (!Object.hasOwn(spec, key) || typeof value !== 'string') continue;
    const allowed = spec[key];
    // 열린 값은 앱 라벨(프리셋, 구역 이름)뿐: 짧고 제어 문자가 없어야 한다.
    if (allowed ? allowed.includes(value) : /^[^\p{C}]{1,40}$/u.test(value)) out[key] = value;
  }
  return out;
}

export function readyBucket(ms: number): string {
  return ms < 2000 ? '<2s' : ms < 5000 ? '2-5s' : ms < 10000 ? '5-10s' : '>10s';
}

export function sessionBucket(ms: number): string {
  const s = ms / 1000;
  return s < 30 ? '<30s' : s < 120 ? '30s-2m' : s < 300 ? '2-5m' : s < 900 ? '5-15m' : '>15m';
}

// timeOfDay(0 자정, 0.5 정오)를 정확한 시각 대신 네 구간으로만 보낸다.
export function timePeriod(t: number): string {
  const x = ((t % 1) + 1) % 1;
  return x < 0.23 || x >= 0.85 ? 'night' : x < 0.3 ? 'dawn' : x < 0.7 ? 'day' : 'dusk';
}

type Gtag = (...args: unknown[]) => void;
interface GaWindow {
  dataLayer?: unknown[];
  gtag?: Gtag;
  [disable: `ga-disable-${string}`]: boolean | undefined;
}

let id: string | null = null;
let enabled = false;
let optedOut = false; // 이번 방문의 패널 선택. 저장소가 막힐 수 있어 다시 읽지 않는다
const pending: [AnalyticsEvent, Record<string, string>][] = [];

const win = (): GaWindow => window as unknown as GaWindow;

function send(name: AnalyticsEvent, params: Record<string, string>): void {
  const clean = cleanEvent(name, params);
  if (clean) win().gtag?.('event', name, clean);
}

export function track(name: AnalyticsEvent, params: Record<string, string>): void {
  if (!enabled) return;
  if (id === null) pending.push([name, params]);
  else send(name, params);
}

// 첫 프레임이 기다리지 않게 gtag.js는 유휴 시간에 불러온다.
export function startAnalytics(
  boot: { result: 'ready' | 'error'; readyMs: number },
  gaId = buildId(),
): void {
  const ctx: LoadContext = {
    id: gaId,
    hostname: location.hostname,
    search: location.search,
    webdriver: navigator.webdriver,
    doNotTrack: privacySignal(),
    optedOut: optedOut || readOptOut(storage()),
  };
  optedOut = ctx.optedOut;
  const on = Boolean(gaId) && shouldLoad(ctx);
  document.documentElement.dataset.analytics = on ? 'on' : 'off';
  if (!gaId || !on) return;
  enabled = true;
  track('boot_result', { result: boot.result, ready_bucket: readyBucket(boot.readyMs) });
  let lengthSent = false;
  const onHide = (): void => {
    if (lengthSent || document.visibilityState !== 'hidden') return;
    lengthSent = true; // 탭을 처음 가릴 때 한 번: 페이지를 닫을 때도 visibilitychange가 온다
    track('session_length', { bucket: sessionBucket(performance.now()) });
  };
  document.addEventListener('visibilitychange', onHide);
  const load = (): void => {
    if (!enabled || optedOut) return; // 유휴 콜백 전에 패널에서 껐으면 아무것도 불러오지 않는다
    const w = win();
    w[`ga-disable-${gaId}`] = false; // 첫 gtag() 호출보다 먼저 있어야 한다
    w.dataLayer = w.dataLayer ?? [];
    w.gtag = function gtag() {
      // eslint-disable-next-line prefer-rest-params
      w.dataLayer?.push(arguments); // gtag.js는 배열이 아니라 arguments 객체를 읽는다
    };
    w.gtag('js', new Date());
    w.gtag('config', gaId, configParams(location));
    const s = document.createElement('script');
    s.async = true;
    s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(gaId)}`;
    s.onerror = () => {
      enabled = false;
    };
    document.head.append(s);
    id = gaId;
    for (const [name, params] of pending.splice(0)) send(name, params);
  };
  if ('requestIdleCallback' in window) window.requestIdleCallback(load, { timeout: 5000 });
  else setTimeout(load, 2000);
}

// page_view에서 쿼리와 리퍼러를 뺀다: ?pose=, ?district= 등이 이벤트 허용 목록을 우회하지 않게.
export function configParams(loc: Pick<Location, 'origin' | 'pathname'>): Record<string, unknown> {
  return {
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    page_location: loc.origin + loc.pathname,
    page_referrer: '',
  };
}

export function setAnalyticsOptOut(off: boolean, gaId = buildId()): void {
  try {
    storage()?.setItem(ANALYTICS_STORAGE_KEY, off ? 'off' : 'on');
  } catch {
    // 저장소가 막혀도 이번 방문에는 적용된다.
  }
  optedOut = off;
  if (gaId) win()[`ga-disable-${gaId}`] = off;
  enabled = !off && id !== null; // 다시 켜면 태그가 이미 있을 때만 이벤트가 흐른다
}

export function privacySignal(): boolean {
  const n = navigator as Navigator & { globalPrivacyControl?: boolean };
  return n.doNotTrack === '1' || n.globalPrivacyControl === true;
}

export function analyticsConfigured(): boolean {
  return Boolean(buildId());
}

// Vite가 빌드 때 인라인한다. 테스트(vite/client 타입 없음)에서는 undefined.
function buildId(): string | undefined {
  return (import.meta as { env?: { VITE_GA_ID?: string } }).env?.VITE_GA_ID;
}

export function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
