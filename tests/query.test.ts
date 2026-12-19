import { describe, expect, it } from 'vitest';
import {
  CITY,
  LAYOUT,
  buildingContaining,
  riverCenterDistance,
  riverWidthAt,
  surfaceHeight,
  zoneAt,
} from '../src/city/layout';
import { pointSegmentDistance } from '../src/city/math';
import { PerspectiveCamera, Vector3 } from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  CAMERA_FOV,
  CAMERA_LIMITS,
  CAMERA_PRESETS,
  type CameraPreset,
  cameraPreset,
  parseQuery,
  streetAnchors,
  streetFallback,
  nearBlockers,
  PRESET_NEAR,
  VIEW_BLOCK_LIMIT,
  viewBlocked,
  onCarriageway,
  streetFrontage,
  streetPose,
  streetPreset,
  type StreetAnchor,
} from '../src/core/query';

function usedAnchor(): StreetAnchor {
  const anchor = streetPreset()?.anchor;
  if (!anchor) throw new Error('no street anchor produced a clear view');
  return anchor;
}

describe('parseQuery', () => {
  it('returns defaults for an empty query', () => {
    expect(parseQuery('')).toEqual({ nogui: false });
  });

  it('parses and clamps numeric params', () => {
    expect(parseQuery('?time=0.5&rain=2')).toEqual({ time: 0.5, rain: 1, nogui: false });
    expect(parseQuery('?time=-1').time).toBe(0);
  });

  it('ignores invalid values', () => {
    expect(parseQuery('?time=abc&rain=&cam=nope')).toEqual({ nogui: false });
    expect(parseQuery('?cam=toString').cam).toBeUndefined();
  });

  it('accepts camera presets and the nogui flag', () => {
    expect(parseQuery('?cam=street&nogui')).toEqual({ cam: 'street', nogui: true });
  });

  it('pins a screen scene only for 0..3', () => {
    expect(parseQuery('?screen=0').screen).toBe(0);
    expect(parseQuery('?screen=3').screen).toBe(3);
    expect(parseQuery('?screen=4').screen).toBeUndefined();
    expect(parseQuery('?screen=').screen).toBeUndefined();
    expect(parseQuery('?screen=1.5').screen).toBeUndefined();
    expect(parseQuery('').screen).toBeUndefined();
  });

  it('accepts the user tiers and the ci tier only', () => {
    expect(parseQuery('?quality=low').quality).toBe('low');
    expect(parseQuery('?quality=medium').quality).toBe('medium');
    expect(parseQuery('?quality=high').quality).toBe('high');
    expect(parseQuery('?quality=ci').quality).toBe('ci');
    expect(parseQuery('?quality=ultra').quality).toBeUndefined();
  });
});

describe('CAMERA_PRESETS', () => {
  it('places the street camera just past the curb of an anchor-kind street, looking along it toward the far curb', () => {
    const anchor = usedAnchor();
    const { position, target } = CAMERA_PRESETS.street;
    const p = { x: position[0], z: position[2] };
    const tx = target[0] - position[0];
    const tz = target[2] - position[2];
    const along = LAYOUT.roads.some((r) => {
      if (r.kind !== 'street' || r.district !== anchor.kind) return false;
      if (Math.abs(pointSegmentDistance(p, r.a, r.b) - (r.width / 2 + 0.6)) > 1e-6) return false;
      const dx = r.b.x - r.a.x;
      const dz = r.b.z - r.a.z;
      const sin = Math.abs(dx * tz - dz * tx) / Math.hypot(dx, dz) / Math.hypot(tx, tz);
      const far = pointSegmentDistance({ x: target[0], z: target[2] }, r.a, r.b);
      return sin > 0.02 && sin < 0.35 && Math.abs(far - (r.width / 2 + 0.6)) < 1e-6; // 건너편 연석 위를 본다
    });
    expect(along).toBe(true);
  });

  it('keeps the street camera off every carriageway, so traffic never drives through it', () => {
    const [x, , z] = CAMERA_PRESETS.street.position;
    expect(onCarriageway(x, z)).toBe(false);
    for (const r of LAYOUT.roads) {
      if (r.kind !== 'street' && r.kind !== 'arterial') continue;
      expect(pointSegmentDistance({ x, z }, r.a, r.b), `road ${r.id}`).toBeGreaterThanOrEqual(
        r.width / 2,
      );
    }
  });

  it('keeps every preset camera outside buildings and above the ground', () => {
    for (const name of Object.keys(CAMERA_PRESETS) as CameraPreset[]) {
      const [x, y, z] = CAMERA_PRESETS[name].position;
      expect(buildingContaining(LAYOUT, x, y, z), name).toBeNull();
      expect(y, name).toBeGreaterThan(surfaceHeight(x, z) + 2);
    }
  });

  it('aims the Seoul presets at their landmarks, road and bridge (SEOUL.md 6)', () => {
    const lm = (id: string) => LAYOUT.landmarks.find((l) => l.id === id)!;
    for (const [name, id] of [
      ['yeouido', 'yeouido-gold'],
      ['jamsil', 'jamsil-blade'],
    ] as const) {
      const [tx, , tz] = CAMERA_PRESETS[name].target;
      expect(Math.hypot(tx - lm(id).x, tz - lm(id).z), name).toBeLessThan(1);
    }
    const road = LAYOUT.namedRoads.find((r) => r.id === 'rd-teheran')!;
    const [px, , pz] = CAMERA_PRESETS.teheran.position;
    expect(pointSegmentDistance({ x: px, z: pz }, road.points[0]!, road.points[1]!)).toBeLessThan(
      1,
    );
    const br = LAYOUT.bridges.find((b) => b.id === 'br-seongsu')!;
    const sp = CAMERA_PRESETS.seongsu.position;
    expect(sp[1]).toBeGreaterThan(br.deckY + br.structureH + 10); // 트러스 꼭대기 위
    const mid = { x: (br.a.x + br.b.x) / 2, z: (br.a.z + br.b.z) / 2 };
    expect(Math.hypot(sp[0] - mid.x, sp[2] - mid.z)).toBeLessThan(br.width / 2 + 80); // 다리 바로 옆
    // Old names stay as aliases.
    expect(CAMERA_PRESETS.skyline).toEqual(CAMERA_PRESETS.banpo);
    expect(CAMERA_PRESETS.core).toEqual(CAMERA_PRESETS.yeouido);
    expect(CAMERA_PRESETS.street).toEqual(CAMERA_PRESETS.hongdae);
  });

  it('exposes every preset through cameraPreset() and falls back without a street', () => {
    for (const name of Object.keys(CAMERA_PRESETS) as CameraPreset[]) {
      expect(cameraPreset(name)).toEqual(CAMERA_PRESETS[name]);
    }
    expect(streetPose([], usedAnchor())).toBeNull();
    expect(streetAnchors([])).toEqual([]);
    expect(cameraPreset('street')).not.toEqual(streetFallback());
  });

  it('sees the street target over the terrain', () => {
    const { position: p, target: t } = CAMERA_PRESETS.street;
    for (let i = 1; i < 20; i++) {
      const f = i / 20;
      const y = p[1] + (t[1] - p[1]) * f;
      expect(surfaceHeight(p[0] + (t[0] - p[0]) * f, p[2] + (t[2] - p[2]) * f)).toBeLessThan(y);
    }
  });

  it('snaps the street preset near its anchor point', () => {
    const anchor = usedAnchor();
    const [x, , z] = cameraPreset('street').position;
    // 160 m of road ahead and a clear view can both pull it off the anchor.
    expect(Math.hypot(x - anchor.want.x, z - anchor.want.z)).toBeLessThan(400);
  });

  it('tries a nightlife zone origin before the sangga fallback point', () => {
    const origin = { x: 1, z: 2 };
    expect(
      streetAnchors([
        { kind: 'sangga', name: 's', origin: { x: 0, z: 0 } },
        { kind: 'nightlife', name: 'n', origin },
      ]),
    ).toEqual([
      { kind: 'nightlife', name: 'n', want: origin },
      { kind: 'sangga', name: 's', want: { x: -760, z: -360 } },
    ]);
  });

  it('keeps the street view inside maxPolarAngle with margin', () => {
    const { position: p, target: t } = CAMERA_PRESETS.street;
    const polar = Math.atan2(Math.hypot(t[0] - p[0], t[2] - p[2]), p[1] - t[1]);
    expect(polar).toBeLessThan(CAMERA_LIMITS.maxPolarAngle);
  });

  it('keeps trees and buildings out of the near view of the framed presets', () => {
    for (const name of ['banpo', 'jamsil', 'teheran', 'hongdae'] as const) {
      expect(nearBlockers(CAMERA_PRESETS[name]), name).toBe(0);
    }
  });

  it('keeps near tower walls off the screen of the high presets', () => {
    for (const name of ['namsan', 'yeouido', 'jamsil', 'banpo', 'bugak', 'overview'] as const) {
      const { position: p, target: t } = CAMERA_PRESETS[name];
      const pose = {
        position: { x: p[0], y: p[1], z: p[2] },
        target: { x: t[0], y: t[1], z: t[2] },
      };
      expect(viewBlocked(LAYOUT, pose, { near: PRESET_NEAR }), name).toBeLessThanOrEqual(
        VIEW_BLOCK_LIMIT,
      );
    }
  });

  it('fits the whole landmark tower in the frame of the river presets', () => {
    const half = (CAMERA_FOV / 2) * (Math.PI / 180);
    for (const [name, id] of [
      ['banpo', 'yongsan-apex'],
      ['jamsil', 'jamsil-blade'],
    ] as const) {
      const { position: p, target: t } = CAMERA_PRESETS[name];
      const l = LAYOUT.landmarks.find((m) => m.id === id)!;
      const pitch = Math.atan2(t[1] - p[1], Math.hypot(t[0] - p[0], t[2] - p[2]));
      const top = Math.atan2(l.h - p[1], Math.hypot(l.x - p[0], l.z - p[2]));
      expect(top - pitch, name).toBeLessThan(half);
      // Over open water, not behind the bank's buildings.
      const [x, , z] = p;
      expect(riverCenterDistance(x, z), name).toBeLessThan(riverWidthAt(x) / 2);
    }
  });

  it('frames the street preset between buildings on both sides', () => {
    expect(streetFrontage(CAMERA_PRESETS.hongdae)).toBeGreaterThan(0);
  });

  it('orbits the Bugak view around the palace while still looking toward the Namsan mast', () => {
    const { position: p, target: t } = CAMERA_PRESETS.bugak;
    expect(zoneAt(t[0], t[2]).id).toBe('palace');
    const mast = LAYOUT.landmarks.find((l) => l.id === 'namsan-mast')!;
    const look = Math.atan2(t[0] - p[0], t[2] - p[2]);
    expect(Math.abs(look - Math.atan2(mast.x - p[0], mast.z - p[2]))).toBeLessThan(1e-6);
    expect(t[1]).toBeGreaterThan(surfaceHeight(t[0], t[2]));
  });

  it('keeps the topdown preset inside maxDistance', () => {
    const [, y] = CAMERA_PRESETS.topdown.position;
    expect(y).toBeGreaterThan(Math.max(CITY.extentX, CITY.extentZ) / 2);
    expect(CAMERA_LIMITS.maxDistance).toBeGreaterThan(y);
  });

  const names = Object.keys(CAMERA_PRESETS) as CameraPreset[];

  it.each(names)('%s stays within the orbit limits', (name) => {
    const { position, target } = CAMERA_PRESETS[name];
    const offset = new Vector3(...position).sub(new Vector3(...target));
    const polar = Math.acos(offset.y / offset.length());
    expect(polar).toBeLessThanOrEqual(CAMERA_LIMITS.maxPolarAngle);
    expect(offset.length()).toBeGreaterThanOrEqual(CAMERA_LIMITS.minDistance);
    expect(offset.length()).toBeLessThanOrEqual(CAMERA_LIMITS.maxDistance);
  });

  it.each(names)('%s is not moved by OrbitControls.update()', (name) => {
    const { position, target } = CAMERA_PRESETS[name];
    const camera = new PerspectiveCamera();
    const controls = new OrbitControls(camera);
    Object.assign(controls, CAMERA_LIMITS);
    camera.position.fromArray(position);
    controls.target.fromArray(target);
    controls.update();
    expect(camera.position.distanceTo(new Vector3(...position))).toBeLessThan(1e-6);
  });
});
