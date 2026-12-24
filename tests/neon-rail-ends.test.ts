import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import {
  ABUT,
  LOW_PORTAL,
  bridgeFrame,
  bridgeS,
  deckYAt,
  lowerDeckY,
  railTracks,
} from '../src/infra/bridges';
import { hwPath, visiblePoints } from '../src/infra/highwayPath';
import { PORTAL_LEN, PORTAL_TOP } from '../src/infra/maglev';
import { CAR_PITCH, railLines } from '../src/neon/trains';

const v3 = (p: readonly [number, number, number]) => ({ x: p[0], y: p[1], z: p[2] });
const rails = LAYOUT.bridges.filter((b) => railTracks(b).length > 0);
const lines = (id: string) =>
  railLines(
    new Map([
      [
        id,
        railTracks(LAYOUT.bridges.find((b) => b.id === id)!).map((t) => ({ points: t.map(v3) })),
      ],
    ]),
  );

describe('선로 끝', () => {
  it('열차는 터널이나 교대 안에 다 들어간 뒤에만 옅어지고 뒷벽을 뚫지 않는다', () => {
    expect(rails.map((b) => b.id)).toEqual(['br-hangang-rail', 'br-dongho', 'br-cheongdam']);
    for (const b of rails) {
      const f = bridgeFrame(b);
      const low = lowerDeckY(b) !== undefined;
      for (const { path } of lines(b.id)) {
        for (const [end, land] of [
          [path.points[0]!, f.landA],
          [path.points.at(-1)!, f.landB],
        ] as const) {
          const s = Math.abs(bridgeS(f, end.x, end.z));
          const mouth = low ? f.spanHalf - LOW_PORTAL : Math.abs(land) - PORTAL_LEN;
          expect(s - path.fade - CAR_PITCH / 2, b.id).toBeGreaterThanOrEqual(mouth);
          const back = low ? f.spanHalf + ABUT + 1 : Math.abs(land); // 교대 뒤 1 m는 위층 진입로 밑이라 보이지 않는다
          expect(s + CAR_PITCH / 2, b.id).toBeLessThanOrEqual(back + 0.01);
        }
      }
    }
  });

  it('터널 지붕이 고가도로에 닿지 않는다', () => {
    const decks = LAYOUT.highways.flatMap((hw) =>
      visiblePoints(hwPath(hw)).map((p) => ({ p, half: hw.width / 2 })),
    );
    for (const b of rails) {
      if (lowerDeckY(b) !== undefined) continue;
      const f = bridgeFrame(b);
      for (const land of [f.landA, f.landB]) {
        const mouth = land - Math.sign(land) * PORTAL_LEN;
        const top = deckYAt(b, f, mouth) + PORTAL_TOP + 0.6;
        for (const { p, half } of decks) {
          const s = bridgeS(f, p[0], p[2]);
          const l = (p[0] - f.mid[0]) * f.v[0] + (p[2] - f.mid[2]) * f.v[2];
          if (Math.abs(l) > b.width / 2 + half) continue;
          if (s < Math.min(land, mouth) - half || s > Math.max(land, mouth) + half) continue;
          expect(p[1] - 2, `${b.id} ${s.toFixed()}`).toBeGreaterThan(top);
        }
      }
    }
  });
});
