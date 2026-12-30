import * as THREE from 'three';
import { SITE } from '../core/site';
import { groundAt } from './collision';
import { dampFactor, moveSpeed } from './motion';

const MOVE_TAU = 0.25; // s

// KeyboardEvent.code라 자판 배치와 한글 IME에 무관하다.
export const MOVE_KEYS = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'KeyQ',
  'KeyE',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

const _move = new THREE.Vector3();
const _step = new THREE.Vector3();

export function isHudButton(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest('#hud button') !== null;
}

export function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    target.closest('input, textarea, select, [contenteditable="true"], .lil-gui') !== null
  );
}

const keyAxis = (
  pressed: ReadonlySet<string>,
  pos: string,
  alt: string,
  neg: string,
  alt2: string,
): number =>
  (pressed.has(pos) || pressed.has(alt) ? 1 : 0) - (pressed.has(neg) || pressed.has(alt2) ? 1 : 0);

// 돌려준 이동량 벡터는 다음 호출 때 재사용된다.
export function keyboardStep(
  pressed: ReadonlySet<string>,
  vel: THREE.Vector3,
  dt: number,
  position: THREE.Vector3,
  forward: THREE.Vector3,
  right: THREE.Vector3,
): THREE.Vector3 {
  const f = keyAxis(pressed, 'KeyW', 'ArrowUp', 'KeyS', 'ArrowDown');
  const s = keyAxis(pressed, 'KeyD', 'ArrowRight', 'KeyA', 'ArrowLeft');
  const u = keyAxis(pressed, 'KeyE', 'KeyE', 'KeyQ', 'KeyQ');
  const height = position.y - groundAt(position.x, position.z);
  const boost = pressed.has('ShiftLeft') || pressed.has('ShiftRight');
  const speed = moveSpeed(height, boost, SITE ? 2400 : undefined);
  _move.set(0, 0, 0).addScaledVector(forward, f).addScaledVector(right, s);
  if (_move.lengthSq() > 1) _move.normalize();
  _move.multiplyScalar(speed);
  _move.y += u * speed * 0.6;
  vel.lerp(_move, dampFactor(dt, MOVE_TAU));
  if (vel.lengthSq() < 1e-4) vel.set(0, 0, 0);
  return _step.copy(vel).multiplyScalar(dt);
}

// 숫자는 프리셋 키(1-9)
type KeyCommand = 'help' | 'fly' | 'cinematic' | 'home' | 'hud' | 'escape' | number;

const COMMANDS: Readonly<Record<string, KeyCommand>> = {
  KeyF: 'fly',
  KeyC: 'cinematic',
  KeyR: 'home',
  KeyH: 'hud',
  Escape: 'escape',
};

// 이동 키 말고 한 번 누르면 실행되는 키. 반복 입력은 부르는 쪽이 거른다.
export function keyCommand(code: string, key: string, shift: boolean): KeyCommand | null {
  if (key === '?' || (code === 'Slash' && shift)) return 'help';
  const digit = /^(?:Digit|Numpad)([1-9])$/.exec(code);
  if (digit) return Number(digit[1]);
  return Object.hasOwn(COMMANDS, code) ? (COMMANDS[code] ?? null) : null;
}
