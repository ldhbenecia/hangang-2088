import { CITY, LAYOUT, riverWidthAt, zoneAt, type Bounds } from '../city/layout';
import { MAJOR_KINDS, landmarkViews, type LandmarkView } from './presets';

interface MapTransform {
  toMap(x: number, z: number): { px: number; py: number };
  toWorld(px: number, py: number): { x: number; z: number };
}

// 북쪽(-Z)이 위
export function mapTransform(r: Bounds, w: number, h: number): MapTransform {
  const sx = w / (r.maxX - r.minX);
  const sz = h / (r.maxZ - r.minZ);
  return {
    toMap: (x, z) => ({ px: (x - r.minX) * sx, py: (z - r.minZ) * sz }),
    toWorld: (px, py) => ({ x: px / sx + r.minX, z: py / sz + r.minZ }),
  };
}

// 지도 범위 바깥까지 놓인 건물과 도로(강서 끝 줄, 북쪽 산자락)도 그린다
export function mapRect(bounds: Bounds, halfX: number, halfZ: number): Bounds {
  return {
    minX: Math.min(bounds.minX, -halfX),
    maxX: Math.max(bounds.maxX, halfX),
    minZ: Math.min(bounds.minZ, -halfZ),
    maxZ: Math.max(bounds.maxZ, halfZ),
  };
}

const DOT_R = 2.5; // css px, 랜드마크 점 반지름
export const LANDMARK_PICK_R = DOT_R + 2; // css px. 넓히면 점이 몰린 여의도에서 구역을 누를 자리가 사라진다

// px, py는 캔버스 픽셀(css px × dpr)
export function landmarkAt(
  t: MapTransform,
  px: number,
  py: number,
  dpr: number,
): LandmarkView | null {
  let best: LandmarkView | null = null;
  let bestD = LANDMARK_PICK_R * dpr;
  for (const l of landmarkViews()) {
    const lm = LAYOUT.landmarks.find((q) => q.id === l.id);
    if (!lm) continue;
    const p = t.toMap(lm.x, lm.z);
    const d = Math.hypot(p.px - px, p.py - py);
    if (d < bestD) {
      bestD = d;
      best = l;
    }
  }
  return best;
}

// 패널이 숨은 채(폭 0 px) 시작하므로 크기가 생긴 뒤 그린다. 높이는 CSS aspect-ratio가 정한다.
// 콜백에서 CSS 크기를 바꾸면 ResizeObserver가 무한 반복한다.
export function watchMapSize(
  canvas: HTMLCanvasElement,
  redraw: (width: number, dpr: number) => void,
): () => void {
  let width = 0;
  let dpr = 0;
  const resize = (): void => {
    const w = canvas.clientWidth;
    const r = Math.min(window.devicePixelRatio || 1, 2);
    if (w === 0 || (w === width && r === dpr)) return;
    width = w;
    dpr = r;
    redraw(w, r);
  };
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  let dprQuery: MediaQueryList | null = null;
  const watchDpr = (): void => {
    dprQuery?.removeEventListener('change', onDpr);
    dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    dprQuery.addEventListener('change', onDpr);
  };
  function onDpr(): void {
    resize();
    watchDpr();
  }
  watchDpr();
  return () => {
    ro.disconnect();
    dprQuery?.removeEventListener('change', onDpr);
  };
}

interface Minimap {
  update(x: number, z: number, dirX: number, dirZ: number): void;
  dispose(): void;
}

export function createMinimap(
  canvas: HTMLCanvasElement,
  onPick: (zoneId: string) => void,
  canPick: (zoneId: string) => boolean,
  onLandmark: (id: string) => void,
): Minimap {
  const rect = mapRect(LAYOUT.bounds, CITY.halfX, CITY.halfZ);
  const spanX = rect.maxX - rect.minX;
  const spanZ = rect.maxZ - rect.minZ;
  canvas.style.aspectRatio = `${spanX} / ${spanZ}`;
  const ctx = canvas.getContext('2d');
  const base = document.createElement('canvas');
  let t = mapTransform(rect, 1, 1);
  let cam = { x: NaN, z: NaN };
  let yaw: number | null = null; // 거의 수직으로 내려다보면 null
  let width = 0;
  let dpr = 0;

  const drawBase = (): void => {
    const w = width;
    const h = w * (spanZ / spanX);
    canvas.width = base.width = Math.round(w * dpr);
    canvas.height = base.height = Math.round(h * dpr);
    t = mapTransform(rect, canvas.width, canvas.height);
    const g = base.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, base.width, base.height);
    for (const zone of LAYOUT.districts) {
      if (zone.kind === 'riverside') continue;
      g.beginPath();
      zone.polygon.forEach((q, i) => {
        const p = t.toMap(q.x, q.z);
        if (i === 0) g.moveTo(p.px, p.py);
        else g.lineTo(p.px, p.py);
      });
      g.closePath();
      const major = MAJOR_KINDS.has(zone.kind);
      g.fillStyle = major ? 'rgba(25, 242, 230, 0.12)' : 'rgba(25, 242, 230, 0.05)';
      g.fill();
      g.strokeStyle = 'rgba(25, 242, 230, 0.22)';
      g.lineWidth = dpr;
      g.stroke();
    }
    const scale = canvas.width / spanX;
    g.strokeStyle = 'rgba(24, 66, 84, 0.95)';
    g.lineCap = 'round';
    const pts = LAYOUT.river.samples;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      if (!a || !b) continue;
      g.lineWidth = Math.max(1, riverWidthAt((a.x + b.x) / 2) * scale);
      const pa = t.toMap(a.x, a.z);
      const pb = t.toMap(b.x, b.z);
      g.beginPath();
      g.moveTo(pa.px, pa.py);
      g.lineTo(pb.px, pb.py);
      g.stroke();
    }
    g.strokeStyle = 'rgba(220, 239, 237, 0.75)';
    g.lineWidth = 1.5 * dpr;
    for (const br of LAYOUT.bridges) {
      const pa = t.toMap(br.landA.x, br.landA.z);
      const pb = t.toMap(br.landB.x, br.landB.z);
      g.beginPath();
      g.moveTo(pa.px, pa.py);
      g.lineTo(pb.px, pb.py);
      g.stroke();
    }
    g.fillStyle = 'rgba(255, 196, 92, 0.95)';
    for (const l of LAYOUT.landmarks) {
      const p = t.toMap(l.x, l.z);
      g.beginPath();
      g.arc(p.px, p.py, DOT_R * dpr, 0, Math.PI * 2);
      g.fill();
    }
  };

  const draw = (): void => {
    if (!ctx || width === 0) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(base, 0, 0);
    if (!Number.isFinite(cam.x)) return;
    const p = t.toMap(cam.x, cam.z);
    if (yaw !== null) {
      ctx.fillStyle = 'rgba(255, 42, 58, 0.35)';
      ctx.beginPath();
      ctx.moveTo(p.px, p.py);
      ctx.arc(p.px, p.py, 16 * dpr, yaw - 0.45, yaw + 0.45);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = '#ff2a3a';
    ctx.beginPath();
    ctx.arc(p.px, p.py, 3 * dpr, 0, Math.PI * 2);
    ctx.fill();
  };

  const mapPoint = (e: PointerEvent): { px: number; py: number } => {
    const r = canvas.getBoundingClientRect();
    return {
      px: ((e.clientX - r.left) / r.width) * canvas.width,
      py: ((e.clientY - r.top) / r.height) * canvas.height,
    };
  };
  const landmarkUnder = (e: PointerEvent): LandmarkView | null => {
    const { px, py } = mapPoint(e);
    return landmarkAt(t, px, py, dpr);
  };
  const zoneUnder = (e: PointerEvent): string | null => {
    const { px, py } = mapPoint(e);
    const w = t.toWorld(px, py);
    const id = zoneAt(w.x, w.z).id;
    return canPick(id) ? id : null;
  };
  const onClick = (e: PointerEvent): void => {
    const l = landmarkUnder(e);
    if (l) {
      onLandmark(l.id);
      return;
    }
    const id = zoneUnder(e);
    if (id) onPick(id);
  };
  const onMove = (e: PointerEvent): void => {
    const l = landmarkUnder(e);
    canvas.title = l?.name ?? '';
    canvas.style.cursor = l || zoneUnder(e) ? 'pointer' : 'default';
  };
  canvas.addEventListener('click', onClick as EventListener);
  canvas.addEventListener('pointermove', onMove);

  const unwatch = watchMapSize(canvas, (w, r) => {
    width = w;
    dpr = r;
    drawBase();
    draw();
  });

  return {
    update(x, z, dirX, dirZ) {
      const nextYaw = Math.hypot(dirX, dirZ) < 0.05 ? null : Math.atan2(dirZ, dirX);
      const turned =
        (nextYaw === null) !== (yaw === null) ||
        (nextYaw !== null && yaw !== null && Math.abs(nextYaw - yaw) >= 0.05);
      if (Math.hypot(x - cam.x, z - cam.z) < 8 && !turned) return;
      cam = { x, z };
      yaw = nextYaw;
      draw();
    },
    dispose() {
      unwatch();
      base.width = base.height = 0;
      canvas.removeEventListener('click', onClick as EventListener);
      canvas.removeEventListener('pointermove', onMove);
    },
  };
}
