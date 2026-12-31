import type { FlatRing } from '../../world/format/places';
import { mapTransform, watchMapSize } from '../minimap';
import {
  areaAt,
  inRect,
  labelSpot,
  mapWindow,
  type Area,
  type PlaceIndex,
  type Rect,
} from './places';

interface WorldMap {
  update(x: number, z: number, dirX: number, dirZ: number): void;
  dispose(): void;
}

const LABEL_PX = 10; // css px
const DONG_SPAN = 24000; // m, 지도 폭이 이보다 좁으면 동 경계를 그리고 동으로 간다

export function createWorldMap(
  canvas: HTMLCanvasElement,
  places: PlaceIndex,
  covered: Rect,
  onPick: (a: Area) => void,
): WorldMap {
  const rect = mapWindow(places, covered);
  const spanX = rect.maxX - rect.minX;
  const spanZ = rect.maxZ - rect.minZ;
  const small = spanX < DONG_SPAN;
  canvas.style.aspectRatio = `${spanX} / ${spanZ}`;
  const g = canvas.getContext('2d');
  const base = document.createElement('canvas');
  let t = mapTransform(rect, 1, 1);
  let dpr = 1;
  let cam = { x: NaN, z: NaN };
  let yaw: number | null = null;

  const trace = (c: CanvasRenderingContext2D, rings: readonly FlatRing[]): void => {
    c.beginPath();
    for (const r of rings) {
      for (let i = 0; i < r.length; i += 2) {
        const p = t.toMap(r[i] as number, r[i + 1] as number);
        if (i === 0) c.moveTo(p.px, p.py);
        else c.lineTo(p.px, p.py);
      }
      c.closePath();
    }
  };

  const drawBase = (width: number, ratio: number): void => {
    dpr = ratio;
    canvas.width = base.width = Math.round(width * dpr);
    canvas.height = base.height = Math.round((width * dpr * spanZ) / spanX);
    t = mapTransform(rect, canvas.width, canvas.height);
    const c = base.getContext('2d');
    if (!c) return;
    c.clearRect(0, 0, base.width, base.height);
    c.fillStyle = 'rgba(25, 242, 230, 0.05)';
    for (const d of places.districts) {
      trace(c, d.border);
      c.fill();
    }
    c.fillStyle = 'rgba(24, 66, 84, 0.95)';
    for (const poly of places.river) {
      trace(c, poly);
      c.fill('evenodd');
    }
    if (small) {
      c.strokeStyle = 'rgba(25, 242, 230, 0.16)';
      c.lineWidth = dpr * 0.75;
      for (const d of places.dongs) {
        trace(c, d.border);
        c.stroke();
      }
    }
    c.strokeStyle = 'rgba(25, 242, 230, 0.45)';
    c.lineWidth = dpr;
    for (const d of places.districts) {
      trace(c, d.border);
      c.stroke();
    }
    const a = t.toMap(covered.minX, covered.minZ);
    const b = t.toMap(covered.maxX, covered.maxZ);
    c.strokeStyle = 'rgba(255, 196, 92, 0.8)';
    c.setLineDash([4 * dpr, 3 * dpr]);
    c.strokeRect(a.px, a.py, b.px - a.px, b.py - a.py);
    c.setLineDash([]);
    c.font = `600 ${LABEL_PX * dpr}px ${getComputedStyle(canvas).fontFamily}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = 'rgba(220, 239, 237, 0.85)';
    for (const d of places.districts) {
      const at = labelSpot(d, rect);
      if (!at) continue;
      const p = t.toMap(at.x, at.z);
      c.fillText(d.name, p.px, p.py);
    }
  };

  const draw = (): void => {
    if (!g || base.width === 0) return;
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.drawImage(base, 0, 0);
    if (!Number.isFinite(cam.x)) return;
    const p = t.toMap(cam.x, cam.z);
    if (yaw !== null) {
      g.fillStyle = 'rgba(255, 42, 58, 0.35)';
      g.beginPath();
      g.moveTo(p.px, p.py);
      g.arc(p.px, p.py, 16 * dpr, yaw - 0.45, yaw + 0.45);
      g.closePath();
      g.fill();
    }
    g.fillStyle = '#ff2a3a';
    g.beginPath();
    g.arc(p.px, p.py, 3 * dpr, 0, Math.PI * 2);
    g.fill();
  };

  const under = (e: PointerEvent): Area | null => {
    const r = canvas.getBoundingClientRect();
    const w = t.toWorld(
      ((e.clientX - r.left) / r.width) * canvas.width,
      ((e.clientY - r.top) / r.height) * canvas.height,
    );
    if (!inRect(covered, w.x, w.z)) return null;
    const area = areaAt(small ? places.dongs : places.districts, w.x, w.z);
    return area && { ...area, x: w.x, z: w.z }; // 누른 자리로 간다
  };
  const onClick = (e: MouseEvent): void => {
    const a = under(e as PointerEvent);
    if (a) onPick(a);
  };
  const onMove = (e: PointerEvent): void => {
    const a = under(e);
    canvas.title = a?.name ?? '';
    canvas.style.cursor = a ? 'pointer' : 'default';
  };
  canvas.addEventListener('click', onClick);
  canvas.addEventListener('pointermove', onMove);
  const unwatch = watchMapSize(canvas, (width, ratio) => {
    drawBase(width, ratio);
    draw();
  });

  return {
    update(x, z, dirX, dirZ) {
      const next = Math.hypot(dirX, dirZ) < 0.05 ? null : Math.atan2(dirZ, dirX);
      const turned =
        (next === null) !== (yaw === null) ||
        (next !== null && yaw !== null && Math.abs(next - yaw) >= 0.05);
      if (Math.hypot(x - cam.x, z - cam.z) < spanX / 600 && !turned) return;
      cam = { x, z };
      yaw = next;
      draw();
    },
    dispose() {
      unwatch();
      base.width = base.height = 0;
      canvas.removeEventListener('click', onClick);
      canvas.removeEventListener('pointermove', onMove);
    },
  };
}
