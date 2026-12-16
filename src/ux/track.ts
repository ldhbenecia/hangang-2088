import type { AnalyticsEvent } from './analytics';

type Send = (name: AnalyticsEvent, params: Record<string, string>) => void;

// analytics.ts는 부팅 뒤 lazy로 온다. 그 전 이벤트는 모아 두었다가 넘긴다
const EARLY_MAX = 32;
const early: [AnalyticsEvent, Record<string, string>][] = [];
let send: Send | null = null;

export function track(name: AnalyticsEvent, params: Record<string, string>): void {
  if (send) send(name, params);
  else if (early.length < EARLY_MAX) early.push([name, params]);
}

export function bindTrack(s: Send): void {
  send = s;
  for (const [name, params] of early.splice(0)) s(name, params);
}
