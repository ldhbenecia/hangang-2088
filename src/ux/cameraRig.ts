import * as THREE from 'three';
import { LAYOUT, buildingTop, surfaceHeight, type Vec3 } from '../city/layout';
import type { Ctx } from '../core/types';
import { track } from './track';
import {
  WALL_MARGIN,
  cameraFloor,
  frameBuildingClear,
  pick,
  resolveCollision,
  targetFloor,
} from './collision';
import type { Hud, RigMode } from './hud';
import { reducedMotion } from '../core/reducedMotion';
import { clamp } from '../city/math';
import {
  dampFactor,
  fitPolar,
  flightPose,
  panSpeedFor,
  planFlight,
  type Flight,
  type Pose,
} from './motion';
import {
  DEFAULT_PRESET,
  districtViewById,
  landmarkViewById,
  rigPreset,
  rigPresets,
} from './presets';
import { CAMERA_FOV, CAMERA_LIMITS, cameraRing } from '../core/query';
import type { RigCinematic } from './rigCinematic';
import { MOVE_KEYS, isHudButton, isTyping, keyboardStep } from './rigKeys';
import { createRigPicker, toV3 } from './rigPicker';
import { createRigZoom } from './rigZoom';
import { attachWheelZoom } from './rigWheel';

export interface RigDebug {
  mode: RigMode;
  position: Vec3;
  target: Vec3;
  fov: number;
  selected: number | null;
}

export interface CameraRig {
  update(dt: number, elapsed: number): void;
  readonly mode: RigMode;
  goPreset(key: number): void;
  goDistrict(id: string): boolean;
  goLandmark(id: string): boolean;
  readonly preset: number | null;
  setCinematic(on: boolean): void;
  setFly(on: boolean): void;
  select(id: number | null, fly?: boolean): void;
  debug(): RigDebug;
  buildingPoint(): { x: number; y: number; id: number } | null;
  dispose(): void;
}

export interface RigOptions {
  initial: Pose;
  dollyIn: boolean;
  idleCinematic: boolean;
  hud: Hud;
}

const BASE_FOV = CAMERA_FOV;
const IDLE_CINEMATIC_S = 90;
const LOOK_SENSITIVITY = 0.0022; // 마우스 1 px당 rad
const CLICK_PX = 4;
const TAP_PX = 6;
const TAP_MS = 250;
const DOUBLE_TAP_MS = 320;
const MIN_DISTANCE = CAMERA_LIMITS.minDistance;
const _v = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const UP = new THREE.Vector3(0, 1, 0);

export function createCameraRig(ctx: Ctx, opts: RigOptions): CameraRig {
  // 모듈 평가 시점엔 레이아웃이 없을 수 있어 리그 생성 때 읽는다.
  const ring = cameraRing();
  const skyClear = LAYOUT.buildings.reduce((m, b) => Math.max(m, buildingTop(b)), 0) + WALL_MARGIN;
  const { camera, controls, gui, renderer, env } = ctx;
  const { hud } = opts;
  const canvas = renderer.domElement;
  const app = canvas.parentElement;
  const reduceMotion = reducedMotion();

  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.rotateSpeed = 0.6;
  controls.zoomSpeed = 1.1;
  controls.zoomToCursor = true;
  controls.minDistance = MIN_DISTANCE;
  controls.maxDistance = CAMERA_LIMITS.maxDistance;
  controls.maxPolarAngle = CAMERA_LIMITS.maxPolarAngle;
  controls.screenSpacePanning = false;
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
  camera.fov = BASE_FOV;
  camera.updateProjectionMatrix();

  let mode: RigMode = 'orbit';
  let elapsed = 0;
  let idleFor = 0;
  const pressed = new Set<string>();
  const vel = new THREE.Vector3();
  let fovTarget = BASE_FOV;
  const picker = createRigPicker(canvas, camera);
  const zoom = createRigZoom(camera, controls, picker, ring);
  let cinematic: RigCinematic | null = null; // 첫 프레임에 필요 없어 lazy 청크로 받는다
  let wantCinematic = false;
  let rigDisposed = false;
  import('./rigCinematic')
    .then((m) => {
      if (rigDisposed) return;
      cinematic = m.createRigCinematic(camera);
      if (wantCinematic) enterCinematic();
    })
    .catch(() => undefined);

  let flight: Flight | null = null;
  let flightTime = 0;
  let onLanded: (() => void) | null = null;
  let flightBuilding: number | null = null; // 지금 비행이 고른 건물로 가는 것이면 그 id
  let dolly = false; // 지금 비행이 부팅 돌리인인지
  const flightOut: Pose = { position: { x: 0, y: 0, z: 0 }, target: { x: 0, y: 0, z: 0 } };

  let yaw = 0;
  let pitch = 0;

  const setPose = (p: Pose): void => {
    camera.position.set(p.position.x, p.position.y, p.position.z);
    controls.target.set(p.target.x, p.target.y, p.target.z);
  };
  const currentPose = (): Pose => ({
    position: toV3(camera.position),
    target: toV3(controls.target),
  });

  const setMode = (m: RigMode): void => {
    if ((m === 'fly' || m === 'cinematic') && m !== mode) track('mode_entered', { mode: m });
    mode = m;
    if (m !== 'orbit') zoom.reset(); // 남은 휠 줌이 다른 모드를 지나 옛 앵커로 적용되지 않게
    hud.setMode(m);
    app?.classList.toggle('is-fly', m === 'fly');
    controls.enabled = m === 'orbit' || m === 'flight';
  };

  setPose(opts.initial);
  controls.update();
  if (opts.dollyIn && !reduceMotion) {
    const p = opts.initial.position;
    const t = opts.initial.target;
    const start: Pose = {
      target: { ...t },
      position: {
        x: t.x + (p.x - t.x) * 1.15,
        y: t.y + (p.y - t.y) * 1.15,
        z: t.z + (p.z - t.z) * 1.15,
      },
    };
    setPose(start);
    controls.update();
    flight = planFlight(start, opts.initial, 0, 2.5);
    flightTime = 0;
    dolly = true;
    setMode('flight');
  }

  const flyTo = (to: Pose, landed: (() => void) | null = null, lift = 60): void => {
    exitCinematic();
    if (mode === 'fly') exitFly();
    flight = planFlight(currentPose(), to, lift);
    flightTime = 0;
    dolly = false;
    onLanded = landed;
    flightBuilding = null;
    vel.set(0, 0, 0);
    zoom.reset();
    setMode('flight');
  };
  const cancelFlight = (): void => {
    if (mode !== 'flight') return;
    flight = null;
    dolly = false;
    onLanded = null;
    flightBuilding = null;
    setMode('orbit');
    controls.update();
  };

  // framing: 랜드마크 칩처럼 정해 둔 시점. 없으면 지금 카메라 방위에서 가리지 않는 시점을 찾는다
  const select = (id: number | null, fly = true, framing?: Pose): void => {
    const b = id === null ? undefined : LAYOUT.buildings[id];
    if (!b) {
      env.selectedBuilding = null;
      hud.showCard(null);
      return;
    }
    env.selectedBuilding = b.id;
    if (!fly) {
      hud.showCard(b);
      return;
    }
    hud.showCard(null);
    const whole = b.tags.landmark !== undefined; // 랜드마크는 전체 실루엣이 들어오게 물러선다
    flyTo(framing ?? frameBuildingClear(LAYOUT, b, toV3(camera.position), whole), () => {
      if (env.selectedBuilding === b.id) hud.showCard(b); // 비행 중 Esc로 선택을 풀었으면 열지 않는다
    });
    flightBuilding = b.id;
  };

  let presetKey: number | null = null;
  const goPreset = (key: number): void => {
    const p = rigPreset(key);
    presetKey = p.key;
    hud.toast(`프리셋 ${p.key} · ${p.name}`);
    track('preset_used', { preset: p.cam });
    flyTo(p);
  };

  const goDistrict = (id: string): boolean => {
    const d = districtViewById(id);
    if (!d) return false;
    presetKey = null;
    hud.toast(d.name);
    track('district_used', { district: d.name });
    flyTo(d);
    return true;
  };

  const goLandmark = (id: string): boolean => {
    const l = landmarkViewById(id);
    if (!l) return false;
    presetKey = null;
    hud.toast(l.name);
    track('landmark_used', { landmark: l.name });
    if (l.buildingId !== null) select(l.buildingId, true, l);
    else {
      select(null); // 앞서 고른 건물의 카드가 남지 않게
      flyTo(l);
    }
    return true;
  };

  const orbitAround = (raw: Pose): void => {
    const { target } = fitPolar(raw, CAMERA_LIMITS.maxPolarAngle);
    controls.target.set(target.x, Math.max(target.y, targetFloor(target.x, target.z)), target.z);
  };

  const enterFly = (): void => {
    exitCinematic();
    cancelFlight();
    camera.getWorldDirection(_v);
    yaw = Math.atan2(-_v.x, -_v.z);
    pitch = Math.asin(clamp(_v.y, -1, 1));
    vel.set(0, 0, 0);
    setMode('fly');
    hud.toast('비행 모드 · 마우스로 시선, W 전진, Esc 해제');
    try {
      const req = canvas.requestPointerLock() as Promise<void> | undefined;
      req?.catch(() => undefined); // 잠금 거부(제스처 없음, iframe, headless)여도 드래그 시선은 동작
    } catch {
      // 구형 브라우저는 reject 대신 throw
    }
  };
  function exitFly(): void {
    if (mode !== 'fly') return;
    camera.getWorldDirection(_v);
    const hit = pick(LAYOUT, toV3(camera.position), toV3(_v));
    const dist = clamp(hit?.t ?? 120, 40, 400);
    const raw: Pose = {
      position: toV3(camera.position),
      target: {
        x: camera.position.x + _v.x * dist,
        y: camera.position.y + _v.y * dist,
        z: camera.position.z + _v.z * dist,
      },
    };
    orbitAround(raw);
    setMode('orbit');
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    controls.update();
  }

  const enterCinematic = (): void => {
    if (mode === 'cinematic') return;
    wantCinematic = cinematic === null;
    if (!cinematic) return;
    if (mode === 'fly') exitFly();
    cancelFlight();
    cinematic.start(currentPose());
    setMode('cinematic');
    hud.toast('시네마틱 카메라 · 아무 입력으로 중단');
  };
  function exitCinematic(): void {
    wantCinematic = false;
    if (mode !== 'cinematic' || !cinematic) return;
    const raw: Pose = { position: toV3(camera.position), target: toV3(cinematic.target) };
    orbitAround(raw);
    fovTarget = BASE_FOV;
    setMode('orbit');
    controls.update();
  }

  const markInput = (): void => {
    idleFor = 0;
    exitCinematic();
  };
  const touchIdle = (): void => {
    idleFor = 0;
  };
  const steered = (): void => {
    presetKey = null;
  };

  interface Down {
    id: number;
    x: number;
    y: number;
    at: number;
    button: number;
    type: string;
    mode: RigMode; // 시네마틱/돌리인을 멈춘 누름은 피킹까지 하지 않도록 누른 시점 모드를 기억
    dolly: boolean;
    flyingTo: number | null;
    resume: { flight: Flight; time: number; landed: (() => void) | null } | null;
    multi: boolean; // 두 손가락 이상이 닿은 제스처는 탭으로 보지 않는다
  }
  let down: Down | null = null;
  const touchIds = new Set<number>();
  let multiTouch = false;
  let lastTap = { at: -1e9, x: 0, y: 0 };

  const onPointerDown = (e: PointerEvent): void => {
    const startMode = mode;
    const startDolly = dolly;
    const flyingTo = mode === 'flight' ? flightBuilding : null;
    if (e.pointerType === 'touch') {
      touchIds.add(e.pointerId);
      if (touchIds.size > 1) multiTouch = true;
    }
    const resume =
      mode === 'flight' && flight ? { flight, time: flightTime, landed: onLanded } : null;
    // capture 단계라 OrbitControls보다 먼저 돈다: 시네마틱을 끄고 컨트롤을 켜야 이번 드래그가 먹힌다.
    markInput();
    cancelFlight();
    steered();
    down = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      at: performance.now(),
      button: e.button,
      type: e.pointerType,
      mode: startMode,
      dolly: startDolly,
      flyingTo,
      resume,
      multi: multiTouch,
    };
    canvas.focus({ preventScroll: true });
  };
  const onPointerMove = (e: PointerEvent): void => {
    if (mode === 'fly' && document.pointerLockElement !== canvas && e.buttons !== 0) {
      look(e.movementX, e.movementY);
    }
  };
  const releaseTouch = (id: number): boolean => {
    const multi = multiTouch;
    touchIds.delete(id);
    if (touchIds.size === 0) multiTouch = false;
    return multi;
  };
  const onPointerCancel = (e: PointerEvent): void => {
    releaseTouch(e.pointerId);
    if (down?.id === e.pointerId) down = null;
  };
  const onPointerUp = (e: PointerEvent): void => {
    const multi = releaseTouch(e.pointerId);
    const d = down;
    down = null;
    if (!d || d.id !== e.pointerId || d.button !== 0 || mode === 'fly') return;
    if (d.mode === 'cinematic' || d.dolly) return;
    const moved = Math.hypot(e.clientX - d.x, e.clientY - d.y);
    const now = performance.now();
    if (d.type === 'touch' || d.type === 'pen') {
      if (multi || d.multi) return;
      if (moved >= TAP_PX || now - d.at >= TAP_MS) return;
      const isDouble =
        now - lastTap.at < DOUBLE_TAP_MS &&
        Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30;
      lastTap = isDouble ? { at: -1e9, x: 0, y: 0 } : { at: now, x: e.clientX, y: e.clientY };
      const hit = picker.pickAt(e.clientX, e.clientY);
      if (hit?.kind === 'building') select(hit.id, isDouble);
      else select(null);
      return;
    }
    if (moved >= CLICK_PX) return;
    const hit = picker.pickAt(e.clientX, e.clientY);
    if (hit?.kind === 'building') {
      if (d.flyingTo === hit.id && d.resume) {
        flight = d.resume.flight;
        flightTime = d.resume.time;
        onLanded = d.resume.landed;
        flightBuilding = hit.id;
        setMode('flight');
        return;
      }
      select(hit.id, true);
    } else {
      select(null);
    }
  };
  const onDblClick = (e: MouseEvent): void => {
    if (mode === 'fly') return;
    const hit = picker.pickAt(e.clientX, e.clientY);
    if (hit?.kind !== 'ground') return;
    const off = _v.copy(camera.position).sub(controls.target);
    const target = {
      x: hit.point.x,
      y: Math.max(hit.point.y, targetFloor(hit.point.x, hit.point.z)),
      z: hit.point.z,
    };
    flyTo(
      { target, position: { x: target.x + off.x, y: target.y + off.y, z: target.z + off.z } },
      null,
      0,
    );
    if (flight) flight.duration = 0.8;
  };

  const zoomBy = (amount: number, clientX: number, clientY: number): void => {
    if (mode === 'fly') {
      camera.getWorldDirection(_v);
      vel.addScaledVector(_v, amount * 60);
      return;
    }
    zoom.request(amount, clientX, clientY, elapsed);
  };
  const look = (dx: number, dy: number): void => {
    yaw -= dx * LOOK_SENSITIVITY;
    pitch = clamp(pitch - dy * LOOK_SENSITIVITY, -1.45, 1.45);
  };
  const onMouseMove = (e: MouseEvent): void => {
    if (mode === 'fly' && document.pointerLockElement === canvas) look(e.movementX, e.movementY);
  };
  const onPointerLockChange = (): void => {
    // 잠금 중 Esc는 브라우저가 가로채므로 잠금 해제를 비행 모드 종료로 본다.
    const locked = document.pointerLockElement === canvas;
    // 잠금 요청이 비행 모드를 끈 뒤에 승인되면 orbit 드래그가 잠긴 채 남는다.
    if (locked && mode !== 'fly') document.exitPointerLock();
    else if (mode === 'fly' && !locked && lockedOnce) exitFly();
    lockedOnce = locked;
  };
  let lockedOnce = false;

  const onKeyDown = (e: KeyboardEvent): void => {
    if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) {
      touchIdle();
      return;
    }
    if (isHudButton(e.target) && (e.code === 'Space' || e.code === 'Enter')) {
      touchIdle();
      return;
    }
    markInput();
    const code = e.code;
    if (MOVE_KEYS.has(code) || code === 'ShiftLeft' || code === 'ShiftRight') {
      pressed.add(code);
      if (MOVE_KEYS.has(code)) {
        cancelFlight();
        steered();
        e.preventDefault();
      }
      return;
    }
    if (e.repeat) return;
    if (e.key === '?' || (code === 'Slash' && e.shiftKey)) {
      hud.toggleHelp();
      return;
    }
    const digit = /^(?:Digit|Numpad)([1-8])$/.exec(code);
    if (digit) {
      goPreset(Number(digit[1]));
      return;
    }
    switch (code) {
      case 'KeyF':
        if (mode === 'fly') exitFly();
        else enterFly();
        break;
      case 'KeyC':
        if (!wasCinematic) enterCinematic();
        break;
      case 'KeyR':
        goPreset(DEFAULT_PRESET);
        break;
      case 'KeyH':
        hud.toggle();
        break;
      case 'Escape':
        if (hud.helpOpen) hud.toggleHelp(false);
        else if (mode === 'fly') exitFly();
        else select(null);
        break;
    }
  };
  let wasCinematic = false; // markInput()이 C 처리 전에 시네마틱을 끄므로 미리 기억
  const onKeyDownCapture = (): void => {
    wasCinematic = mode === 'cinematic';
  };
  const onKeyUp = (e: KeyboardEvent): void => {
    pressed.delete(e.code);
  };
  const onBlur = (): void => pressed.clear();

  const touchRoot = document.querySelector('.touch-pad');
  const onTouchButton = (e: PointerEvent): void => {
    const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('button');
    if (!el) return;
    e.preventDefault();
    const hold = el.dataset.hold;
    const code = hold === 'up' ? 'KeyE' : hold === 'down' ? 'KeyQ' : null;
    if (e.type === 'pointerdown') {
      markInput();
      cancelFlight();
      if (code) {
        pressed.add(code);
        steered();
        el.setPointerCapture(e.pointerId);
      }
    } else if (code) {
      pressed.delete(code);
    }
  };

  const detachWheel = attachWheelZoom(
    canvas,
    () => controls.zoomSpeed,
    () => {
      markInput();
      cancelFlight();
      steered();
    },
    zoomBy,
  );
  window.addEventListener('keydown', onKeyDownCapture, { capture: true });
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  canvas.addEventListener('pointerdown', onPointerDown, { capture: true });
  const hudRoot = document.getElementById('hud');
  hudRoot?.addEventListener('pointerdown', touchIdle);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);
  canvas.addEventListener('dblclick', onDblClick);
  document.addEventListener('mousemove', onMouseMove);
  document.addEventListener('pointerlockchange', onPointerLockChange);
  const touchEvents = ['pointerdown', 'pointerup', 'pointercancel'] as const;
  for (const t of touchEvents) touchRoot?.addEventListener(t, onTouchButton as EventListener);
  canvas.tabIndex = 0;

  const camState = { cinematic: false, fly: false, preset: DEFAULT_PRESET };
  const folder = gui.addFolder('Camera');
  const cineCtrl = folder
    .add(camState, 'cinematic')
    .name('Cinematic [C]')
    .onChange((v: boolean) => (v ? enterCinematic() : exitCinematic()));
  const flyCtrl = folder
    .add(camState, 'fly')
    .name('Fly mode [F]')
    .onChange((v: boolean) => (v ? enterFly() : exitFly()));
  folder
    .add(
      camState,
      'preset',
      Object.fromEntries(rigPresets().map((p) => [`${p.key} ${p.name}`, p.key])),
    )
    .name('Preset [1-8]')
    .onChange((k: number) => goPreset(k));
  folder.close();

  // 충돌 해석은 멱등이라 카메라가 그대로면 건너뛴다.
  const resolvedAt = new THREE.Vector3(Infinity, Infinity, Infinity);
  const clampCamera = (): void => {
    const p = camera.position;
    if (p.equals(resolvedAt)) return;
    const r = Math.hypot(p.x, p.z);
    if (r > ring) {
      const k = (r - ring) / r;
      const dx = p.x * k;
      const dz = p.z * k;
      p.x -= dx;
      p.z -= dz;
      if (mode !== 'cinematic' && mode !== 'flight') {
        controls.target.x -= dx;
        controls.target.z -= dz;
      }
    }
    if (p.y <= skyClear) {
      const fixed = resolveCollision(LAYOUT, p);
      if (fixed) p.set(fixed.x, fixed.y, fixed.z);
    }
    const floor = cameraFloor(p.x, p.z);
    if (p.y < floor) p.y = floor;
    resolvedAt.copy(p);
  };

  const updateOrbit = (dt: number): void => {
    _fwd.copy(controls.target).sub(camera.position).setY(0);
    if (_fwd.lengthSq() < 1e-6) camera.getWorldDirection(_fwd).setY(0);
    if (_fwd.lengthSq() < 1e-6) _fwd.set(0, 0, -1);
    _fwd.normalize();
    _right.crossVectors(_fwd, UP).normalize();
    const delta = keyboardStep(pressed, vel, dt, camera.position, _fwd, _right);
    camera.position.add(delta);
    controls.target.add(delta);
    zoom.step(dt);
    const height = camera.position.y - surfaceHeight(camera.position.x, camera.position.z);
    controls.panSpeed = panSpeedFor(height);
    const tf = targetFloor(controls.target.x, controls.target.z);
    if (controls.target.y < tf) controls.target.y = tf;
    controls.update();
  };

  const updateFly = (dt: number): void => {
    _euler.set(pitch, yaw, 0);
    camera.quaternion.setFromEuler(_euler);
    camera.getWorldDirection(_fwd);
    _right.crossVectors(_fwd, UP).normalize();
    camera.position.add(keyboardStep(pressed, vel, dt, camera.position, _fwd, _right));
  };

  const updateFlight = (dt: number): void => {
    if (!flight) {
      setMode('orbit');
      return;
    }
    flightTime += dt;
    flightPose(flight, Math.min(flightTime, flight.duration), flightOut);
    setPose(flightOut);
    if (flightTime >= flight.duration) {
      flight = null;
      dolly = false;
      flightBuilding = null;
      setMode('orbit');
      controls.update();
      const cb = onLanded;
      onLanded = null;
      cb?.();
    }
  };

  const rig: CameraRig = {
    get mode() {
      return mode;
    },
    update(dt, t) {
      elapsed = t;
      idleFor += dt; // 벽시계가 아닌 클램프된 dt: 느린 첫 로딩을 대기로 세지 않는다
      if (
        opts.idleCinematic &&
        mode === 'orbit' &&
        !reduceMotion &&
        idleFor > IDLE_CINEMATIC_S &&
        !document.hidden
      ) {
        enterCinematic();
      }
      switch (mode) {
        case 'orbit':
          updateOrbit(dt);
          break;
        case 'fly':
          updateFly(dt);
          break;
        case 'flight':
          updateFlight(dt);
          break;
        case 'cinematic':
          if (cinematic) fovTarget = cinematic.step(dt, elapsed);
          break;
      }
      clampCamera();
      if (mode === 'cinematic' && cinematic) camera.lookAt(cinematic.target);
      else if (mode === 'flight') camera.lookAt(controls.target);
      const df = fovTarget - camera.fov;
      if (Math.abs(df) > 1e-3) {
        camera.fov += df * dampFactor(dt, 0.4);
        camera.updateProjectionMatrix();
      }
      camState.cinematic = mode === 'cinematic';
      camState.fly = mode === 'fly';
    },
    goPreset,
    goDistrict,
    goLandmark,
    get preset() {
      return presetKey;
    },
    setCinematic(on) {
      idleFor = 0;
      if (on) enterCinematic();
      else exitCinematic();
    },
    setFly(on) {
      idleFor = 0;
      if (on && mode !== 'fly') enterFly();
      else if (!on) exitFly();
    },
    select,
    debug() {
      return {
        mode,
        position: toV3(camera.position),
        target: toV3(mode === 'cinematic' && cinematic ? cinematic.target : controls.target),
        fov: camera.fov,
        selected: env.selectedBuilding,
      };
    },
    buildingPoint: () => picker.buildingPoint(),
    dispose() {
      rigDisposed = true;
      detachWheel();
      window.removeEventListener('keydown', onKeyDownCapture, { capture: true });
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      canvas.removeEventListener('pointerdown', onPointerDown, { capture: true });
      hudRoot?.removeEventListener('pointerdown', touchIdle);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
      canvas.removeEventListener('dblclick', onDblClick);
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      for (const t of touchEvents)
        touchRoot?.removeEventListener(t, onTouchButton as EventListener);
      if (document.pointerLockElement === canvas) document.exitPointerLock();
      cineCtrl.destroy();
      flyCtrl.destroy();
      folder.destroy();
    },
  };
  return rig;
}
