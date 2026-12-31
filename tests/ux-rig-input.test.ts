import { describe, expect, it } from 'vitest';
import './setup-layout';
import { NO_TAP, classifyRelease, createTouchTracker, type Press } from '../src/ux/rigGesture';
import { keyCommand } from '../src/ux/rigKeys';

const press = (type: string, over: Partial<Press> = {}): Press => ({
  x: 100,
  y: 100,
  at: 1000,
  type,
  multi: false,
  ...over,
});

describe('rig gestures', () => {
  it('a still mouse release is a click, a drag is not', () => {
    expect(classifyRelease(press('mouse'), 102, 101, 5000, false, NO_TAP).release).toBe('click');
    expect(classifyRelease(press('mouse'), 104, 100, 1100, false, NO_TAP).release).toBe('none');
  });

  it('a short still touch is a tap; slow, moved or two-finger touches are not', () => {
    expect(classifyRelease(press('touch'), 103, 100, 1200, false, NO_TAP).release).toBe('tap');
    expect(classifyRelease(press('touch'), 100, 100, 1250, false, NO_TAP).release).toBe('none');
    expect(classifyRelease(press('touch'), 106, 100, 1100, false, NO_TAP).release).toBe('none');
    expect(classifyRelease(press('touch'), 100, 100, 1100, true, NO_TAP).release).toBe('none');
    expect(
      classifyRelease(press('touch', { multi: true }), 100, 100, 1100, false, NO_TAP).release,
    ).toBe('none');
  });

  it('a second tap nearby and soon is a double tap and resets the memory', () => {
    const first = classifyRelease(press('pen'), 100, 100, 1100, false, NO_TAP);
    expect(first.release).toBe('tap');
    const second = classifyRelease(
      press('pen', { at: 1300, x: 110, y: 110 }),
      110,
      110,
      1350,
      false,
      first.last,
    );
    expect(second.release).toBe('doubleTap');
    expect(second.last).toBe(NO_TAP);
    const far = classifyRelease(
      press('pen', { at: 1300, x: 140 }),
      140,
      100,
      1350,
      false,
      first.last,
    );
    expect(far.release).toBe('tap');
    const late = classifyRelease(press('pen', { at: 1400 }), 100, 100, 1450, false, first.last);
    expect(late.release).toBe('tap');
  });

  it('a gesture stays multi-touch until every finger is up', () => {
    const t = createTouchTracker();
    expect(t.down(1, 'touch')).toBe(false);
    expect(t.down(2, 'touch')).toBe(true);
    expect(t.release(2)).toBe(true);
    expect(t.release(1)).toBe(true);
    expect(t.down(3, 'touch')).toBe(false);
    expect(t.down(4, 'mouse')).toBe(false);
    expect(t.release(3)).toBe(false);
  });
});

describe('rig key commands', () => {
  it('maps the help, preset and mode keys', () => {
    expect(keyCommand('Slash', '?', true)).toBe('help');
    expect(keyCommand('Minus', '?', false)).toBe('help');
    expect(keyCommand('Digit3', '3', false)).toBe(3);
    expect(keyCommand('Numpad8', '8', false)).toBe(8);
    expect(keyCommand('Digit9', '9', false)).toBe(9);
    expect(keyCommand('Digit0', '0', false)).toBeNull();
    expect(keyCommand('KeyF', 'ㄹ', false)).toBe('fly'); // 한글 자판에서도 code로 판정
    expect(keyCommand('KeyC', 'c', false)).toBe('cinematic');
    expect(keyCommand('KeyR', 'r', false)).toBe('home');
    expect(keyCommand('KeyH', 'h', false)).toBe('hud');
    expect(keyCommand('Escape', 'Escape', false)).toBe('escape');
    expect(keyCommand('KeyW', 'w', false)).toBeNull();
  });
});
