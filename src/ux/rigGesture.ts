const CLICK_PX = 4;
const TAP_PX = 6;
const TAP_MS = 250;
const DOUBLE_TAP_MS = 320;
const DOUBLE_TAP_PX = 30;

export interface Press {
  x: number;
  y: number;
  at: number; // ms
  type: string; // PointerEvent.pointerType
  multi: boolean; // 두 손가락 이상이 닿은 제스처는 탭으로 보지 않는다
}

export interface TapMemory {
  at: number; // ms
  x: number;
  y: number;
}

export const NO_TAP: TapMemory = { at: -1e9, x: 0, y: 0 };

export type Release = 'none' | 'click' | 'tap' | 'doubleTap';

// 손을 뗀 포인터가 클릭(마우스), 탭, 두 번 탭 중 무엇인지. 드래그와 긴 누름은 none.
export function classifyRelease(
  p: Press,
  x: number,
  y: number,
  now: number,
  multi: boolean,
  last: TapMemory,
): { release: Release; last: TapMemory } {
  const moved = Math.hypot(x - p.x, y - p.y);
  if (p.type === 'touch' || p.type === 'pen') {
    if (multi || p.multi || moved >= TAP_PX || now - p.at >= TAP_MS)
      return { release: 'none', last };
    const double =
      now - last.at < DOUBLE_TAP_MS && Math.hypot(x - last.x, y - last.y) < DOUBLE_TAP_PX;
    return double
      ? { release: 'doubleTap', last: NO_TAP }
      : { release: 'tap', last: { at: now, x, y } };
  }
  return { release: moved >= CLICK_PX ? 'none' : 'click', last };
}

export interface TouchTracker {
  down(id: number, type: string): boolean; // 지금 제스처에 두 손가락 이상이 닿았는지
  release(id: number): boolean; // 떼기 직전 기준
}

export function createTouchTracker(): TouchTracker {
  const ids = new Set<number>();
  let multi = false;
  return {
    down(id, type) {
      if (type === 'touch') {
        ids.add(id);
        if (ids.size > 1) multi = true;
      }
      return multi;
    },
    release(id) {
      const was = multi;
      ids.delete(id);
      if (ids.size === 0) multi = false;
      return was;
    },
  };
}
