import { describe, expect, it, vi } from 'vitest';
import {
  ANALYTICS_STORAGE_KEY,
  PAGES_HOST,
  cleanEvent,
  configParams,
  readOptOut,
  readyBucket,
  sessionBucket,
  shouldLoad,
  type LoadContext,
} from '../src/ux/analytics';
import { timePeriod } from '../src/ux/panelTimeline';

const base: LoadContext = {
  id: 'G-B6LC4ZYSC6',
  hostname: PAGES_HOST,
  search: '',
  webdriver: false,
  doNotTrack: false,
  optedOut: false,
};

describe('analytics load conditions', () => {
  it('loads only on the deployed site for a real visitor', () => {
    expect(shouldLoad(base)).toBe(true);
  });

  it.each([
    ['no measurement id', { id: undefined }],
    ['a malformed id', { id: 'UA-123' }],
    ['localhost', { hostname: 'localhost' }],
    ['a preview host', { hostname: '127.0.0.1' }],
    ['a copy on another github.io account', { hostname: 'someone.github.io' }],
    ['automation (e2e, shots, perf)', { webdriver: true }],
    ['Do Not Track', { doNotTrack: true }],
    ['the panel opt-out', { optedOut: true }],
    ['?debug', { search: '?debug' }],
    ['?notrack', { search: '?cam=banpo&notrack' }],
    ['?quality=ci', { search: '?quality=ci' }],
  ] as const)('stays off with %s', (_label, patch) => {
    expect(shouldLoad({ ...base, ...patch })).toBe(false);
  });

  it('reads the stored opt-out and survives blocked storage', () => {
    const store = (v: string | null) => ({
      getItem: (k: string) => (k === ANALYTICS_STORAGE_KEY ? v : null),
    });
    expect(readOptOut(store('off'))).toBe(true);
    expect(readOptOut(store('on'))).toBe(false);
    expect(readOptOut(store(null))).toBe(false);
    expect(readOptOut(null)).toBe(false);
    const broken = {
      getItem: (): string | null => {
        throw new Error('SecurityError');
      },
    };
    expect(readOptOut(broken)).toBe(false);
  });
});

describe('analytics config', () => {
  it('turns ad features off and sends the page without its query or referrer', () => {
    const c = configParams({ origin: 'https://ldhbenecia.github.io', pathname: '/hangang-2088/' });
    expect(c).toEqual({
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      page_location: 'https://ldhbenecia.github.io/hangang-2088/',
      page_referrer: '',
    });
    expect(JSON.stringify(c)).not.toContain('?');
  });
});

describe('analytics events', () => {
  it('drops events that are not on the allow-list', () => {
    expect(cleanEvent('click_position', { x: '12' })).toBeNull();
    expect(cleanEvent('toString', {})).toBeNull();
  });

  it('keeps only listed parameters with listed or label-like values', () => {
    expect(cleanEvent('mode_entered', { mode: 'fly', x: '1' })).toEqual({ mode: 'fly' });
    expect(cleanEvent('mode_entered', { mode: 'walk' })).toEqual({});
    expect(cleanEvent('boot_result', { result: 'ready', ready_bucket: '2-5s' })).toEqual({
      result: 'ready',
      ready_bucket: '2-5s',
    });
    expect(cleanEvent('preset_used', { preset: 'banpo' })).toEqual({
      preset: 'banpo',
    });
    expect(cleanEvent('district_used', { district: 'x'.repeat(41) })).toEqual({});
    expect(cleanEvent('district_used', { district: 'a\nb' })).toEqual({});
  });

  it('reports the ready time only as a coarse bucket', () => {
    expect(readyBucket(1500)).toBe('<2s');
    expect(readyBucket(2000)).toBe('2-5s');
    expect(readyBucket(7000)).toBe('5-10s');
    expect(readyBucket(30000)).toBe('>10s');
  });

  it('reports session length and time of day only as coarse buckets', () => {
    expect(sessionBucket(10_000)).toBe('<30s');
    expect(sessionBucket(60_000)).toBe('30s-2m');
    expect(sessionBucket(200_000)).toBe('2-5m');
    expect(sessionBucket(600_000)).toBe('5-15m');
    expect(sessionBucket(3_600_000)).toBe('>15m');
    expect(timePeriod(0.02)).toBe('night');
    expect(timePeriod(0.25)).toBe('dawn');
    expect(timePeriod(0.5)).toBe('day');
    expect(timePeriod(0.76)).toBe('dusk');
    expect(timePeriod(0.9)).toBe('night');
    expect(timePeriod(-0.5)).toBe('day');
  });

  it('allows only listed values for the panel events', () => {
    expect(cleanEvent('weather_set', { weather: 'rain' })).toEqual({ weather: 'rain' });
    expect(cleanEvent('weather_set', { weather: 'snow' })).toEqual({});
    expect(cleanEvent('time_set', { period: 'dusk', via: 'tick' })).toEqual({
      period: 'dusk',
      via: 'tick',
    });
    expect(cleanEvent('time_set', { period: '18:30' })).toEqual({});
    expect(cleanEvent('time_flow', { state: 'play' })).toEqual({ state: 'play' });
    expect(cleanEvent('quality_set', { tier: 'auto' })).toEqual({ tier: 'auto' });
    expect(cleanEvent('quality_set', { tier: 'ci' })).toEqual({});
    expect(cleanEvent('session_length', { bucket: '2-5m' })).toEqual({ bucket: '2-5m' });
    expect(cleanEvent('session_length', { bucket: '183s' })).toEqual({});
  });
});

describe('analytics loading', () => {
  it('loads nothing when the visitor opts out before the idle callback runs', async () => {
    vi.resetModules();
    let idle: (() => void) | undefined;
    const created: string[] = [];
    const win: Record<string, unknown> = {
      requestIdleCallback: (fn: () => void) => {
        idle = fn;
      },
    };
    vi.stubGlobal('window', win);
    vi.stubGlobal('location', {
      hostname: 'ldhbenecia.github.io',
      search: '',
      origin: 'https://ldhbenecia.github.io',
      pathname: '/hangang-2088/',
    });
    vi.stubGlobal('navigator', { webdriver: false, doNotTrack: '0' });
    vi.stubGlobal('document', {
      documentElement: { dataset: {} },
      createElement: (tag: string) => {
        created.push(tag);
        return {};
      },
      head: { append: () => undefined },
      addEventListener: () => undefined,
    });
    try {
      const a = await import('../src/ux/analytics');
      a.startAnalytics({ result: 'ready', readyMs: 1000 }, 'G-B6LC4ZYSC6');
      expect(idle).toBeDefined();
      a.setAnalyticsOptOut(true, 'G-B6LC4ZYSC6');
      idle?.();
      expect(created).toEqual([]);
      expect(win['ga-disable-G-B6LC4ZYSC6']).toBe(true);
      expect(win.gtag).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('sends the session length bucket once, the first time the tab is hidden', async () => {
    vi.resetModules();
    let idle: (() => void) | undefined;
    const listeners: (() => void)[] = [];
    const win: Record<string, unknown> = {
      requestIdleCallback: (fn: () => void) => {
        idle = fn;
      },
    };
    const doc = {
      visibilityState: 'visible',
      documentElement: { dataset: {} },
      createElement: () => ({}),
      head: { append: () => undefined },
      addEventListener: (type: string, fn: () => void) => {
        if (type === 'visibilitychange') listeners.push(fn);
      },
    };
    vi.stubGlobal('window', win);
    vi.stubGlobal('location', {
      hostname: 'ldhbenecia.github.io',
      search: '',
      origin: 'https://ldhbenecia.github.io',
      pathname: '/hangang-2088/',
    });
    vi.stubGlobal('navigator', { webdriver: false, doNotTrack: '0' });
    vi.stubGlobal('document', doc);
    vi.stubGlobal('performance', { now: () => 200_000 });
    try {
      const a = await import('../src/ux/analytics');
      a.startAnalytics({ result: 'ready', readyMs: 1000 }, 'G-B6LC4ZYSC6');
      idle?.();
      const events = (): unknown[][] =>
        ((win.dataLayer ?? []) as ArrayLike<unknown>[])
          .map((e) => Array.from(e))
          .filter((e) => e[0] === 'event' && e[1] === 'session_length');
      for (const fn of listeners) fn();
      expect(events()).toEqual([]);
      doc.visibilityState = 'hidden';
      for (const fn of listeners) fn();
      for (const fn of listeners) fn();
      expect(events()).toEqual([['event', 'session_length', { bucket: '2-5m' }]]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps an opt-out made before boot finished when storage is blocked', async () => {
    vi.resetModules();
    let idle: (() => void) | undefined;
    const win: Record<string, unknown> = {
      requestIdleCallback: (fn: () => void) => {
        idle = fn;
      },
    };
    Object.defineProperty(win, 'localStorage', {
      get() {
        throw new Error('blocked');
      },
    });
    const dataset: Record<string, string> = {};
    vi.stubGlobal('window', win);
    vi.stubGlobal('location', {
      hostname: 'ldhbenecia.github.io',
      search: '',
      origin: 'https://ldhbenecia.github.io',
      pathname: '/hangang-2088/',
    });
    vi.stubGlobal('navigator', { webdriver: false, doNotTrack: '0' });
    vi.stubGlobal('document', { documentElement: { dataset } });
    try {
      const a = await import('../src/ux/analytics');
      a.setAnalyticsOptOut(true, 'G-B6LC4ZYSC6');
      a.startAnalytics({ result: 'ready', readyMs: 1000 }, 'G-B6LC4ZYSC6');
      expect(dataset.analytics).toBe('off');
      expect(idle).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
