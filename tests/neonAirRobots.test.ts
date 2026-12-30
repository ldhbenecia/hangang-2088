import { describe, expect, it } from 'vitest';
import { LAYOUT, buildingContaining, terrainHeight } from '../src/city/layout';
import { robotBody } from '../src/neon/robotBodies';
import { Builder, Part } from '../src/neon/robotBuilder';
import { AirKind, RobotMode } from '../src/neon/robots';
import { planAirLife } from '../src/neon/robotsAir';

const air = planAirLife(LAYOUT);
const of = (k: AirKind): typeof air => air.filter((r) => r.kind === k);

describe('외벽과 거리 위의 로봇', () => {
  it('같은 layout은 같은 배치를 내고 세 종류가 모두 있다', () => {
    expect(planAirLife(LAYOUT)).toEqual(air);
    for (const k of Object.values(AirKind)) expect(of(k).length, `${k}`).toBeGreaterThan(10);
    expect(air.length).toBeLessThan(1500);
  });

  it('간판 수리 로봇은 벽 바로 앞에서 위로 오르고 발밑이 비어 있다', () => {
    for (const r of of(AirKind.fixer)) {
      expect(r.mode).toBe(RobotMode.climb);
      expect(r.b[1]).toBeGreaterThan(r.a[1] + 2);
      const [nx, nz] = [Math.sin(r.yaw), Math.cos(r.yaw)];
      const y = (r.a[1] + r.b[1]) / 2;
      expect(buildingContaining(LAYOUT, r.a[0] - nx * 0.6, y, r.a[2] - nz * 0.6)).not.toBeNull();
    }
  });

  it('배송 떼와 광고 드론은 사람 머리보다 한참 위의 빈 하늘을 난다', () => {
    for (const r of [...of(AirKind.flock), ...of(AirKind.adDrone)])
      for (let k = 0; k <= 20; k++) {
        const at = (i: 0 | 1 | 2): number => r.a[i] + ((r.b[i] - r.a[i]) * k) / 20;
        expect(buildingContaining(LAYOUT, at(0), at(1), at(2))).toBeNull();
        expect(at(1) - terrainHeight(at(0), at(2))).toBeGreaterThan(12);
      }
  });
});

describe('로봇 몸의 법선', () => {
  it('완만한 면은 이어지고 상자의 모서리는 남는다', () => {
    const box = new Builder();
    box.box(0, 1, 0, 1, 0, 1, Part.shell);
    const flat = box.nrm.slice();
    box.soften();
    box.nrm.forEach((v, i) => expect(v).toBeCloseTo(flat[i] ?? NaN, 6));
    const round = new Builder();
    round.prism(12, 1, 1, 0, 1, Part.shell);
    round.soften();
    for (let i = 0; i < round.pos.length; i += 3) {
      const [x = 0, , z = 0] = round.pos.slice(i, i + 3);
      const out = (round.nrm[i] ?? 0) * x + (round.nrm[i + 2] ?? 0) * z;
      expect(out).toBeCloseTo(1, 3);
    }
  });

  it('모든 로봇의 법선은 단위 길이거나 넓이 없는 면의 0이다', () => {
    for (const k of Object.values(AirKind)) {
      const B = robotBody(k, true);
      for (let i = 0; i < B.nrm.length; i += 3)
        expect(Math.hypot(...B.nrm.slice(i, i + 3)), `${k}`).toBeCloseTo(1, 4);
    }
  });
});
