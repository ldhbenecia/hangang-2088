import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { planStreetProps } from '../src/buildings/streetProps';
import { lineColor, stationFaces } from '../src/neon/stationSigns';

describe('지하철 역 이름판 글자', () => {
  const props = planStreetProps(LAYOUT);
  const subways = props.filter((p) => p.kind === 'subway');
  const faces = stationFaces(props);

  it('입구마다 이름판 앞뒤 두 면에 그 입구의 실제 역 이름을 붙인다', () => {
    expect(subways.length).toBeGreaterThan(20);
    expect(faces.length).toBe(subways.length * 2);
    subways.forEach((p, i) => {
      const [a, b] = [faces[i * 2], faces[i * 2 + 1]];
      if (!a || !b || !p.sign) throw new Error('면 없음');
      expect(a.name).toBe(p.station);
      expect(b.name).toBe(p.station);
      expect(a.name.endsWith('역')).toBe(true);
      expect(a.nx).toBeCloseTo(-b.nx);
      expect(a.nz).toBeCloseTo(-b.nz);
      const gap = Math.hypot(a.x - b.x, a.z - b.z);
      expect(gap).toBeGreaterThan(p.sign.t);
      expect(gap).toBeLessThan(p.sign.t + 0.02);
      expect(a.y).toBe(p.sign.y);
      expect(a.w).toBeLessThan(p.sign.w);
      expect(a.h).toBeLessThan(p.sign.h);
    });
  });

  it('노선 색은 역 이름으로 정해진다', () => {
    expect(lineColor('홍대입구역')).toBe(lineColor('홍대입구역'));
    expect(new Set(faces.map((f) => lineColor(f.name))).size).toBeGreaterThan(2);
  });
});
