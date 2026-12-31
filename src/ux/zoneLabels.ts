import type { PerspectiveCamera } from 'three';
import { Matrix4, Vector3 } from 'three';
import { surfaceHeight } from '../city/layout';
import { listen } from './dom';
import { MAJOR_KINDS, districtViews, type DistrictView } from './presets';

export const LABEL_FADE = [600, 900] as const; // 지면 위 높이(m): 나타나기 시작, 완전히 보임
const CLICK_ALPHA = 0.5; // 이보다 흐리면 클릭이 도시로 통과
const DRAG_PX = 5; // 이보다 움직이면 궤도 드래그로 캔버스에 넘긴다

const LABEL_KINDS = new Set([...MAJOR_KINDS, 'palace', 'showroom']);
// 종류로는 주요 구역이 아니지만 성격이 뚜렷한 한강 남서쪽 구역: 조감에서 강북·강남처럼 이름이 뜨게
const LABEL_IDS = new Set(['yeongdeungpo', 'guro', 'dongjak', 'gwanak']);

const BLOCKERS =
  '#panel, #hud-card, #timeline, #panel-toggle, .hud-brand, #hud-hint, #help, #hud-toast, .touch-pad';

export function labelAlpha(heightAboveGround: number): number {
  const [a, b] = LABEL_FADE;
  return Math.min(1, Math.max(0, (heightAboveGround - a) / (b - a)));
}

interface LabelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function placeLabels(
  boxes: readonly (LabelBox | null)[],
  blocked: readonly LabelBox[],
): boolean[] {
  const placed: LabelBox[] = [];
  const hit = (a: LabelBox, b: LabelBox): boolean =>
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  return boxes.map((box) => {
    if (!box || blocked.some((b) => hit(box, b)) || placed.some((p) => hit(box, p))) return false;
    placed.push(box);
    return true;
  });
}

export function labelZones(): DistrictView[] {
  return districtViews().filter((d) => LABEL_KINDS.has(d.kind) || LABEL_IDS.has(d.id));
}

export interface LabelSpot {
  id: string;
  name: string;
  x: number;
  z: number;
}

export interface LabelSource {
  spots: readonly LabelSpot[];
  alpha(height: number): number;
  ground(x: number, z: number): number;
}

const cityLabels = (): LabelSource => ({
  spots: labelZones().map((z) => ({ id: z.id, name: z.name, x: z.at.x, z: z.at.z })),
  alpha: labelAlpha,
  ground: surfaceHeight,
});

interface ZoneLabels {
  update(camera: PerspectiveCamera, shown: boolean): void; // shown: HUD가 보이고 비행/시네마틱이 아님
  dispose(): void;
}

// 가림 검사 없음: LABEL_FADE[0] 위로는 언덕과 타워가 구역 중심을 가리지 않는다.
export function createZoneLabels(
  root: HTMLElement,
  canvas: HTMLElement,
  onPick: (zoneId: string) => void,
  source: LabelSource = cityLabels(),
): ZoneLabels {
  const hud = root.closest<HTMLElement>('#hud') ?? root;
  const zones = source.spots;
  const off: (() => void)[] = [];
  const on = listen(off);

  let press: { x: number; y: number; id: number; handed: boolean } | null = null;
  const buttons = zones.map((z) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'zone-label';
    b.textContent = z.name;
    b.dataset.zone = z.id;
    b.setAttribute('aria-label', `${z.name}(으)로 이동`);
    on(b, 'click', () => onPick(z.id));
    // 리그는 캔버스로 향한 휠만 받으므로 캔버스로 다시 보낸다.
    on(
      b,
      'wheel',
      (e) => {
        e.preventDefault();
        canvas.dispatchEvent(new WheelEvent('wheel', e));
      },
      { passive: false },
    );
    on(b, 'pointerdown', (e) => {
      press = { x: e.clientX, y: e.clientY, id: e.pointerId, handed: false };
    });
    on(b, 'pointermove', (e) => {
      if (!press || press.handed || e.pointerId !== press.id) return;
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < DRAG_PX) return;
      // 이제부터 OrbitControls가 캔버스에서 포인터를 잡으므로 놓아도 라벨 클릭이 되지 않는다.
      press.handed = true;
      root.classList.add('is-passing');
      canvas.dispatchEvent(
        new PointerEvent('pointerdown', {
          pointerId: e.pointerId,
          pointerType: e.pointerType,
          isPrimary: e.isPrimary,
          button: 0,
          buttons: e.buttons,
          clientX: press.x,
          clientY: press.y,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    root.append(b);
    return b;
  });
  const release = (): void => {
    press = null;
    root.classList.remove('is-passing');
  };
  on(window, 'pointerup', release);
  on(window, 'pointercancel', release);

  const anchors = zones.map((z) => {
    return new Vector3(z.x, source.ground(z.x, z.z) + 20, z.z);
  });
  let sizes: { w: number; h: number }[] | null = null;
  let blocked: LabelBox[] | null = null;
  const blockerEls = [...document.querySelectorAll<HTMLElement>(BLOCKERS)];
  const markLayout = (): void => {
    blocked = null;
  };
  on(window, 'resize', () => {
    sizes = null;
    markLayout();
  });
  // 패널, 카드, 힌트는 자신이나 #hud의 속성으로 열리고 닫힌다.
  const mo = new MutationObserver(markLayout);
  for (const el of [hud, ...blockerEls]) {
    mo.observe(el, {
      attributes: true,
      attributeFilter: ['hidden', 'class', 'data-panel', 'data-card', 'data-help'],
    });
  }
  const ro = new ResizeObserver(markLayout);
  for (const el of blockerEls) ro.observe(el);

  const lastView = new Matrix4();
  const view = new Matrix4();
  let lastAlpha = -1;
  let showing = false;
  const p = new Vector3();

  return {
    update(camera, shown) {
      const alpha = shown
        ? source.alpha(camera.position.y - source.ground(camera.position.x, camera.position.z))
        : 0;
      if (alpha === 0) {
        if (showing) root.hidden = true;
        showing = false;
        return;
      }
      if (!showing) {
        root.hidden = false;
        showing = true;
        lastAlpha = -1;
      }
      view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      if (alpha === lastAlpha && blocked && sizes && view.equals(lastView)) return;
      lastView.copy(view);
      if (alpha !== lastAlpha) {
        root.style.opacity = String(alpha);
        root.classList.toggle('is-faint', alpha < CLICK_ALPHA);
        lastAlpha = alpha;
      }
      if (!sizes) {
        for (const b of buttons) b.hidden = false; // 숨긴 라벨은 0 x 0으로 재져 겹침 검사를 빠져나간다
        const measured = buttons.map((b) => ({ w: b.offsetWidth, h: b.offsetHeight }));
        if (measured.some((m) => m.w === 0)) return;
        sizes = measured;
      }
      blocked ??= blockerEls
        .filter(
          // 닫힌 패널도 퇴장 애니메이션 동안 상자가 남는다.
          (el) =>
            !el.closest('[hidden]') &&
            !(el.classList.contains('toast') && !el.classList.contains('is-in')) && // 사라진 토스트는 opacity 0으로 자리만 남는다
            el.getClientRects().length > 0 &&
            getComputedStyle(el).visibility !== 'hidden',
        )
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { x: r.left, y: r.top, w: r.width, h: r.height };
        });
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const s = sizes;
      const boxes = anchors.map((a, i) => {
        p.copy(a).project(camera);
        if (p.z > 1 || p.z < -1) return null;
        const { w, h } = s[i] ?? { w: 0, h: 0 };
        const x = ((p.x + 1) / 2) * vw - w / 2;
        const y = ((1 - p.y) / 2) * vh - h / 2;
        if (x < 0 || y < 0 || x + w > vw || y + h > vh) return null;
        return { x, y, w, h };
      });
      const visible = placeLabels(boxes, blocked);
      const focused = document.activeElement;
      buttons.forEach((b, i) => {
        const box = boxes[i];
        // 포커스된 라벨은 유지해 키보드 포커스가 페이지로 떨어지지 않게 한다.
        const keep = visible[i] === true || (b === focused && box != null);
        b.hidden = !keep;
        if (keep && box) b.style.transform = `translate(${box.x}px, ${box.y}px)`;
      });
    },
    dispose() {
      mo.disconnect();
      ro.disconnect();
      for (const f of off) f();
      for (const b of buttons) b.remove();
      root.hidden = true;
      root.style.opacity = '';
      root.classList.remove('is-faint', 'is-passing');
    },
  };
}
