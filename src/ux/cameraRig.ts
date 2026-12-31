import * as THREE from 'three';
import { LAYOUT, type Vec3 } from '../city/layout';
import type { Ctx } from '../core/types';
import { track } from './track';
import {
  WALL_MARGIN,
  cameraFloor,
  frameBuildingClear,
  groundAt,
  pick,
  targetFloor,
} from './collision';
import type { Hud, RigMode } from './hud';
import { reducedMotion } from '../core/reducedMotion';
import { clamp } from '../city/math';
import {
  dampFactor,
  farFlight,
  fitPolar,
  flightPose,
  panSpeedFor,
  planFlight,
  streetPolar,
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
import { SITE, type Site } from '../core/site';
import { maxDistance } from './query';
import type { RigCinematic } from './rigCinematic';
import { createCameraClamp } from './rigClamp';
import {
  classifyRelease,
  createTouchTracker,
  NO_TAP,
  type Press,
  type TapMemory,
} from './rigGesture';
import { createRigGui } from './rigGui';
import { frameSiteBuilding, roofUnder } from './siteView';
import { MOVE_KEYS, isHudButton, isTyping, keyboardStep, keyCommand } from './rigKeys';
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
  goPlace(name: string, pose: Pose): void;
  readonly preset: number | null;
  setCinematic(on: boolean): void;
  setFly(on: boolean): void;
  select(id: number | null, fly?: boolean): void;
  debug(): RigDebug;
  buildingPoint(): { x: number; y: number; id: number } | null;
  dispose(): void;
}

interface RigOptions {
  initial: Pose;
  dollyIn: boolean;
  idleCinematic: boolean;
  hud: Hud;
}

const BASE_FOV = CAMERA_FOV;
const IDLE_CINEMATIC_S = 90;
const LOOK_SENSITIVITY = 0.0022; // 마우스 1 px당 rad
const MIN_DISTANCE = CAMERA_LIMITS.minDistance;
const _v = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const UP = new THREE.Vector3(0, 1, 0);

export function createCameraRig(ctx: Ctx, opts: RigOptions): CameraRig {
  // 모듈 평가 시점엔 레이아웃이 없을 수 있어 리그 생성 때 읽는다.
  const ring = cameraRing();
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
  controls.maxDistance = maxDistance();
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

  interface FlightRun {
    plan: Flight;
    time: number; // s
    landed: (() => void) | null;
    building: number | null; // 고른 건물로 가는 비행이면 그 id
    dolly: boolean; // 부팅 돌리인인지
  }
  let run: FlightRun | null = null;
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
    run = {
      plan: planFlight(start, opts.initial, 0, 2.5),
      time: 0,
      landed: null,
      building: null,
      dolly: true,
    };
    setMode('flight');
  }

  const flyTo = (to: Pose, landed: (() => void) | null = null, lift = 60): void => {
    exitCinematic();
    if (mode === 'fly') exitFly();
    const from = currentPose();
    const [a, b] = [from.position, to.position];
    const far = farFlight(
      Math.hypot(b.x - a.x, b.z - a.z),
      Math.max(a.y, b.y),
      SITE?.maxHeight ?? -Infinity,
    );
    run = {
      plan: planFlight(from, to, Math.max(lift, far.lift), far.minDuration),
      time: 0,
      landed,
      building: null,
      dolly: false,
    };
    vel.set(0, 0, 0);
    zoom.reset();
    setMode('flight');
  };
  const cancelFlight = (): void => {
    if (mode !== 'flight') return;
    run = null;
    setMode('orbit');
    controls.update();
  };

  // framing: 랜드마크 칩처럼 정해 둔 시점. 없으면 지금 카메라 방위에서 가리지 않는 시점을 찾는다
  const select = (id: number | null, fly = true, framing?: Pose): void => {
    if (SITE && id !== null) {
      selectSite(SITE, id, fly);
      return;
    }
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
    if (run) run.building = b.id;
  };

  const selectSite = (site: Site, id: number, fly: boolean): void => {
    const b = site.building(id);
    env.selectedBuilding = b ? b.id : null;
    const card = b && { site: b, zone: site.placeName(b.x, b.z) };
    hud.showCard(fly ? null : card);
    if (!b || !fly) return;
    flyTo(frameSiteBuilding(site, b, toV3(camera.position)), () => {
      if (env.selectedBuilding === b.id) hud.showCard(card);
    });
    if (run) run.building = b.id;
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

  const goPlace = (name: string, pose: Pose): void => {
    presetKey = null;
    hud.toast(name);
    track('district_used', { district: name });
    select(null);
    flyTo(pose);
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
    if (window.matchMedia('(pointer: coarse)').matches) return; // 잠그면 마우스 입력이 모두 캔버스로 가 × 버튼이 눌리지 않는다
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

  interface Down extends Press {
    id: number;
    button: number;
    mode: RigMode; // 시네마틱/돌리인을 멈춘 누름은 피킹까지 하지 않도록 누른 시점 모드를 기억
    dolly: boolean;
    flyingTo: number | null;
    resume: FlightRun | null;
  }
  let down: Down | null = null;
  const touches = createTouchTracker();
  let lastTap: TapMemory = NO_TAP;

  const onPointerDown = (e: PointerEvent): void => {
    const startMode = mode;
    const startDolly = run?.dolly ?? false;
    const flyingTo = mode === 'flight' ? (run?.building ?? null) : null;
    const multi = touches.down(e.pointerId, e.pointerType);
    const resume = mode === 'flight' && run ? { ...run } : null;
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
      multi,
    };
    canvas.focus({ preventScroll: true });
  };
  const onPointerMove = (e: PointerEvent): void => {
    if (mode === 'fly' && document.pointerLockElement !== canvas && e.buttons !== 0) {
      look(e.movementX, e.movementY);
    }
  };
  const onPointerCancel = (e: PointerEvent): void => {
    touches.release(e.pointerId);
    if (down?.id === e.pointerId) down = null;
  };
  const onPointerUp = (e: PointerEvent): void => {
    const multi = touches.release(e.pointerId);
    const d = down;
    down = null;
    if (!d || d.id !== e.pointerId || d.button !== 0 || mode === 'fly') return;
    if (d.mode === 'cinematic' || d.dolly) return;
    const r = classifyRelease(d, e.clientX, e.clientY, performance.now(), multi, lastTap);
    lastTap = r.last;
    if (r.release === 'none') return;
    if (r.release !== 'click') {
      const hit = picker.pickAt(e.clientX, e.clientY);
      if (hit?.kind === 'building') select(hit.id, r.release === 'doubleTap');
      else select(null);
      return;
    }
    const hit = picker.pickAt(e.clientX, e.clientY);
    if (hit?.kind === 'building') {
      if (d.flyingTo === hit.id && d.resume) {
        run = d.resume;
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
    if (run) run.plan.duration = 0.8;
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
    const cmd = keyCommand(code, e.key, e.shiftKey);
    if (typeof cmd === 'number') {
      if (cmd > rigPresets().length) return;
      goPreset(cmd);
      return;
    }
    switch (cmd) {
      case 'help':
        hud.toggleHelp();
        break;
      case 'fly':
        if (mode === 'fly') exitFly();
        else enterFly();
        break;
      case 'cinematic':
        if (!wasCinematic) enterCinematic();
        break;
      case 'home':
        goPreset(DEFAULT_PRESET);
        break;
      case 'hud':
        hud.toggle();
        break;
      case 'escape':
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
  // [대상, 이벤트, 처리기, 캡처]: 붙인 순서 그대로 dispose에서 뗀다
  const listeners: [EventTarget | null, string, EventListener, boolean][] = [
    [window, 'keydown', onKeyDownCapture, true],
    [window, 'keydown', onKeyDown as EventListener, false],
    [window, 'keyup', onKeyUp as EventListener, false],
    [window, 'blur', onBlur, false],
    [canvas, 'pointerdown', onPointerDown as EventListener, true],
    [document.getElementById('hud'), 'pointerdown', touchIdle, false],
    [canvas, 'pointermove', onPointerMove as EventListener, false],
    [canvas, 'pointerup', onPointerUp as EventListener, false],
    [canvas, 'pointercancel', onPointerCancel as EventListener, false],
    [canvas, 'dblclick', onDblClick as EventListener, false],
    [document, 'mousemove', onMouseMove as EventListener, false],
    [document, 'pointerlockchange', onPointerLockChange, false],
    [touchRoot, 'pointerdown', onTouchButton as EventListener, false],
    [touchRoot, 'pointerup', onTouchButton as EventListener, false],
    [touchRoot, 'pointercancel', onTouchButton as EventListener, false],
  ];
  for (const [t, type, fn, capture] of listeners) t?.addEventListener(type, fn, { capture });
  canvas.tabIndex = 0;

  const rigGui = createRigGui(gui, {
    cinematic: (on) => (on ? enterCinematic() : exitCinematic()),
    fly: (on) => (on ? enterFly() : exitFly()),
    preset: goPreset,
  });

  const clampCamera = createCameraClamp(camera, controls.target, ring);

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
    const height = camera.position.y - groundAt(camera.position.x, camera.position.z);
    controls.panSpeed = panSpeedFor(height);
    const reach = camera.position.distanceTo(controls.target);
    // 골목으로 내려가다 옥상에 앉으면 그 지붕을 바닥으로 친다
    const roof = SITE && reach < 40 ? roofUnder(SITE, camera.position) : -Infinity;
    const tf = targetFloor(controls.target.x, controls.target.z);
    if (controls.target.y < tf) controls.target.y = tf;
    controls.maxDistance = maxDistance(); // 먼 땅이 올라오면 늘어난다
    controls.maxPolarAngle = streetPolar(
      CAMERA_LIMITS.maxPolarAngle,
      Math.min(height, camera.position.y - roof),
      reach,
    );
    controls.update();
    // 바닥에 닿은 카메라만 올리면 시선이 아래로 꺾인다. 타깃도 같이 올려 끄는 만큼 올려다보게 한다
    const floor = Math.max(cameraFloor(camera.position.x, camera.position.z), roof + WALL_MARGIN);
    const sunk = floor - camera.position.y;
    if (sunk > 0 && controls.maxPolarAngle > CAMERA_LIMITS.maxPolarAngle) {
      camera.position.y += sunk;
      controls.target.y += sunk;
    }
  };

  const updateFly = (dt: number): void => {
    _euler.set(pitch, yaw, 0);
    camera.quaternion.setFromEuler(_euler);
    camera.getWorldDirection(_fwd);
    _right.crossVectors(_fwd, UP).normalize();
    camera.position.add(keyboardStep(pressed, vel, dt, camera.position, _fwd, _right));
  };

  const updateFlight = (dt: number): void => {
    const r = run;
    if (!r) {
      setMode('orbit');
      return;
    }
    r.time += dt;
    flightPose(r.plan, Math.min(r.time, r.plan.duration), flightOut);
    setPose(flightOut);
    if (r.time >= r.plan.duration) {
      run = null;
      setMode('orbit');
      controls.update();
      r.landed?.();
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
      clampCamera(mode !== 'cinematic' && mode !== 'flight');
      if (mode === 'cinematic' && cinematic) camera.lookAt(cinematic.target);
      else if (mode === 'flight') camera.lookAt(controls.target);
      const df = fovTarget - camera.fov;
      if (Math.abs(df) > 1e-3) {
        camera.fov += df * dampFactor(dt, 0.4);
        camera.updateProjectionMatrix();
      }
      rigGui.sync(mode);
    },
    goPreset,
    goDistrict,
    goLandmark,
    goPlace,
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
      for (const [t, type, fn, capture] of listeners) t?.removeEventListener(type, fn, { capture });
      if (document.pointerLockElement === canvas) document.exitPointerLock();
      rigGui.dispose();
    },
  };
  return rig;
}
