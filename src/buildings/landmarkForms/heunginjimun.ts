// 흥인지문 옹성: 문루 앞을 감싸는 반원형 석벽. 숭례문에는 없는 실루엣이고 입구는 한쪽 끝에 뚫림
import type { BuildingSpec } from '../../city/types';
import type { GeoBuilder, V3 } from '../builder';
import { wash } from '../shapes';
import { plain } from '../shapes';
import { face, frame } from '../seoul';

export function ongseong(
  g: GeoBuilder,
  spec: BuildingSpec,
  z0: number, // 문루 앞면의 로컬 z
  r: number,
  depth: number, // 반원을 z 방향으로 누른 비율
  lv: 0 | 1 | 2,
): void {
  const P = frame(spec.x, spec.z, spec.rotY);
  const y0 = spec.baseY;
  const h = spec.h * 0.34;
  const t = 2.4;
  const n = lv === 0 ? 20 : lv === 1 ? 14 : 8;
  const a0 = Math.PI * 0.2; // 로컬 +x 끝(북쪽)을 비워 입구로 씀
  const stone = wash(0x7a766c, y0, 2.6, h * 0.3);
  const cap = plain(0x5e5a52, 0.9);
  const at = (a: number, rr: number, y: number): V3 =>
    P(Math.cos(a) * rr, y, z0 + Math.sin(a) * rr * depth);
  const mid = (a: number, y: number): V3 => at(a, r - t / 2, y);
  for (let i = 0; i < n; i++) {
    const a = a0 + ((Math.PI - a0) * i) / n;
    const b = a0 + ((Math.PI - a0) * (i + 1)) / n;
    const c = (a + b) / 2;
    const inside = mid(c, y0 + h / 2);
    face(g, [at(a, r, y0), at(b, r, y0), at(b, r, y0 + h), at(a, r, y0 + h)], stone, inside);
    face(
      g,
      [at(a, r - t, y0), at(b, r - t, y0), at(b, r - t, y0 + h), at(a, r - t, y0 + h)],
      stone,
      inside,
    );
    face(
      g,
      [at(a, r - t, y0 + h), at(b, r - t, y0 + h), at(b, r, y0 + h), at(a, r, y0 + h)],
      cap,
      mid(c, y0),
    );
  }
  const end = (a: number, sgn: number): void =>
    face(
      g,
      [at(a, r - t, y0), at(a, r, y0), at(a, r, y0 + h), at(a, r - t, y0 + h)],
      stone,
      mid(a + sgn * 0.05, y0 + h / 2),
    );
  end(a0, 1);
  if (lv === 2) return;
  const m = lv === 0 ? 26 : 13; // 여장(성가퀴): 바깥 가장자리에 낮은 담을 띄엄띄엄
  const ph = lv === 0 ? 1.1 : 0.8;
  for (let i = 0; i < m; i++) {
    const a = a0 + ((Math.PI - a0) * (i + 0.15)) / m;
    const b = a0 + ((Math.PI - a0) * (i + 0.85)) / m;
    const y1 = y0 + h + ph;
    const c = (a + b) / 2;
    const ins = at(c, r - 0.45, y0 + h + ph / 2);
    face(g, [at(a, r, y0 + h), at(b, r, y0 + h), at(b, r, y1), at(a, r, y1)], stone, ins);
    face(
      g,
      [at(a, r - 0.9, y0 + h), at(b, r - 0.9, y0 + h), at(b, r - 0.9, y1), at(a, r - 0.9, y1)],
      stone,
      ins,
    );
    face(
      g,
      [at(a, r - 0.9, y1), at(b, r - 0.9, y1), at(b, r, y1), at(a, r, y1)],
      cap,
      at(c, r - 0.45, y0 + h),
    );
    face(
      g,
      [at(a, r - 0.9, y0 + h), at(a, r, y0 + h), at(a, r, y1), at(a, r - 0.9, y1)],
      stone,
      ins,
    );
    face(
      g,
      [at(b, r - 0.9, y0 + h), at(b, r, y0 + h), at(b, r, y1), at(b, r - 0.9, y1)],
      stone,
      ins,
    );
  }
}
