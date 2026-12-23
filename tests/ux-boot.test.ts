import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { CAMERA_LIMITS } from '../src/core/query';
import { weatherStep } from '../src/ux/controls';
import {
  ARCHETYPE_FALLBACK,
  ARCHETYPE_KO,
  DISTRICT_FALLBACK,
  DISTRICT_KO,
  archetypeLabel,
  buildingCard,
  buildingKindLabel,
  LANDMARK_KO,
  zoneLabel,
} from '../src/ux/cardInfo';
import {
  activeSegment,
  createProgress,
  finish,
  formatPercent,
  progressFraction,
  startStage,
} from '../src/ux/progress';
import { parseUxQuery } from '../src/ux/query';

describe('boot progress (9.2)', () => {
  it('counts finished stages over the total weight', () => {
    let s = createProgress();
    expect(progressFraction(s, 100)).toBe(0);
    s = startStage(s, 'setup', 5);
    expect(progressFraction(s, 100)).toBe(0);
    s = startStage(s, 'lighting', 8);
    expect(progressFraction(s, 100)).toBeCloseTo(0.05);
    s = startStage(s, 'terrain', 8);
    expect(progressFraction(s, 100)).toBeCloseTo(0.13);
    s = finish(s);
    expect(progressFraction(s, 100)).toBe(1);
  });

  it('normalizes when the declared weights exceed the plan, ignores repeats', () => {
    let s = createProgress();
    s = startStage(s, 'a', 80);
    s = startStage(s, 'a', 80);
    s = startStage(s, 'b', 80);
    expect(s.stages).toHaveLength(2);
    expect(progressFraction(s, 100)).toBeCloseTo(0.5);
  });

  it('formats a fixed-width percent and the active segment', () => {
    expect(formatPercent(0.42)).toBe('042%');
    expect(formatPercent(1)).toBe('100%');
    expect(formatPercent(-1)).toBe('000%');
    expect(activeSegment(0, 20)).toBe(0);
    expect(activeSegment(0.42, 20)).toBe(8);
    expect(activeSegment(1, 20)).toBe(19);
  });
});

describe('parseUxQuery', () => {
  it('accepts a zone id for ?district= and ignores junk', () => {
    expect(parseUxQuery('?district=jongno').district).toBe('jongno');
    expect(parseUxQuery('?district=Apt-Ichon').district).toBe('apt-ichon');
    expect(parseUxQuery('?district=<x>').district).toBeUndefined();
    expect(parseUxQuery('?district=').district).toBeUndefined();
  });

  it('turns on the NaN view only together with ?debug', () => {
    expect(parseUxQuery('?debug&nan').nan).toBe(true);
    expect(parseUxQuery('?nan').nan).toBe(false);
    expect(parseUxQuery('?debug&nan=0').nan).toBe(false);
  });

  it('parses ?pose= only when it has 6 finite numbers', () => {
    expect(parseUxQuery('?pose=100,200,300,4,5,6').pose).toEqual({
      position: { x: 100, y: 200, z: 300 },
      target: { x: 4, y: 5, z: 6 },
    });
    expect(parseUxQuery('?pose=-10.5, 200 ,300,4,5,6').pose?.position.x).toBe(-10.5);
    expect(parseUxQuery('?pose=0,100,0,0,95,0').pose, 'closer than minDistance').toBeUndefined();
    const far = CAMERA_LIMITS.maxDistance + 100;
    expect(parseUxQuery(`?pose=0,${far},0,0,0,0`).pose, 'beyond maxDistance').toBeUndefined();
    expect(parseUxQuery(`?pose=0,${far - 200},0,0,0,0`).pose, 'inside maxDistance').toBeDefined();
    for (const bad of [
      '1,2,3,4,5',
      '1,2,3,4,5,6,7',
      '1,2,x,4,5,6',
      '1,,3,4,5,6',
      'Infinity,2,3,4,5,6',
    ]) {
      expect(parseUxQuery(`?pose=${bad}`).pose, bad).toBeUndefined();
    }
  });

  it('defaults', () => {
    expect(parseUxQuery('')).toEqual({ hud: true, stats: false, debug: false, nan: false });
  });
  it('parses preset, hud and stats', () => {
    expect(parseUxQuery('?preset=3&hud=0&stats=1&debug')).toEqual({
      preset: 3,
      hud: false,
      stats: true,
      debug: true,
      nan: false,
    });
    expect(parseUxQuery('?stats').stats).toBe(true);
    expect(parseUxQuery('?idlefps=30').idleFps).toBe(30);
    for (const bad of ['', '=', '=0', '=60', '=abc'])
      expect(parseUxQuery(`?idlefps${bad}`).idleFps, bad).toBeUndefined();
    expect(parseUxQuery('?stats=0').stats).toBe(false);
    expect(parseUxQuery('?preset=9').preset).toBeUndefined();
    expect(parseUxQuery('?preset=1.5').preset).toBeUndefined();
  });
});

describe('building card (8.3)', () => {
  it('describes a building in Korean from the layout spec', () => {
    const b = LAYOUT.buildings.find((x) => x.tags.mega && !x.tags.landmark) ?? LAYOUT.buildings[0]!;
    const card = buildingCard(b);
    expect(card.name).toBe(b.tags.name);
    expect(card.height).toBe(`${Math.round(b.h + b.spireH)} m`);
    expect(card.floors).toBe(`${b.floors}층`);
    expect(card.archetype).toBe(ARCHETYPE_KO[b.archetype]);
    expect(card.zone.length).toBeGreaterThan(0);
  });

  it('has a specific label for every archetype and district kind the layout uses', () => {
    for (const a of new Set(LAYOUT.buildings.map((b) => b.archetype))) {
      expect(archetypeLabel(a), a).not.toBe(ARCHETYPE_FALLBACK);
    }
    for (const z of LAYOUT.districts) {
      expect(zoneLabel({ districts: [] }, z.id, z.kind), z.kind).not.toBe(DISTRICT_FALLBACK);
      expect(z.name, z.id).not.toBe('');
    }
  });

  it('labels layout v3 archetypes and falls back for unknown ones', () => {
    expect(archetypeLabel('setbackTower')).toBe('셋백 타워');
    expect(archetypeLabel('domeArena')).toBe(ARCHETYPE_FALLBACK);
    expect(archetypeLabel('toString')).toBe(ARCHETYPE_FALLBACK);
  });

  it('names palace gates and pavilions by their part', () => {
    const b = LAYOUT.buildings[0]!;
    const palace = (palacePart?: 'gate' | 'hall' | 'annex' | 'pavilion') =>
      buildingKindLabel({ archetype: 'palaceHall', tags: { ...b.tags, palacePart } });
    expect(palace('gate')).toBe('문');
    expect(palace('pavilion')).toBe('정자');
    expect(palace('hall')).toBe('전각');
    expect(palace('annex')).toBe('전각');
    expect(palace(undefined)).toBe('전각');
    // The real layout's palace, through the card itself.
    for (const [part, label] of [
      ['gate', '문'],
      ['pavilion', '정자'],
    ] as const) {
      const real = LAYOUT.buildings.find((x) => x.tags.palacePart === part);
      expect(real, `layout has no palace ${part}`).toBeDefined();
      expect(buildingCard(real!).archetype).toBe(label);
    }
  });

  it('labels landmarks by what they are, not by their tier archetype', () => {
    const want: Record<string, string> = {
      'dongdaemun-plaza': '전시·문화시설',
      heunginjimun: '성문',
      'sangam-stadium': '경기장',
      'jamsil-blade': '초고층 전망탑',
    };
    for (const [id, label] of Object.entries(want)) {
      const b = LAYOUT.buildings.find((x) => x.tags.landmark === id);
      expect(b, id).toBeDefined();
      expect(buildingCard(b!).archetype, id).toBe(label);
    }
    for (const b of LAYOUT.buildings.filter((x) => x.tags.landmark)) {
      expect(LANDMARK_KO[b.tags.landmark!], b.tags.landmark).toBeDefined();
    }
  });

  it('falls back from zone name to district kind to a generic label', () => {
    const L = { districts: [{ ...LAYOUT.districts[0]!, id: 'z1', name: '여의도' }], places: [] };
    expect(zoneLabel(L, 'z1', 'megacore')).toBe('여의도');
    expect(zoneLabel(L, 'unknown', 'nightlife')).toBe(DISTRICT_KO.nightlife);
    expect(zoneLabel(L, 'unknown', 'spaceport')).toBe(DISTRICT_FALLBACK);
    const b = { ...LAYOUT.buildings[0]!, zoneId: 'gone', district: 'spaceport', archetype: 'x' };
    // @ts-expect-error simulates a newer layout whose kinds ux does not know yet
    const card = buildingCard(b, L);
    expect(card.zone).toBe(DISTRICT_FALLBACK);
    expect(card.archetype).toBe(ARCHETYPE_FALLBACK);
  });
});

describe('weather steps', () => {
  it('maps the clear and rain targets to the clear / overcast / rain buttons', () => {
    expect(weatherStep({ clearTarget: 1, rainTarget: 0 })).toBe(0);
    expect(weatherStep({ clearTarget: 0, rainTarget: 0.35 })).toBe(1);
    expect(weatherStep({ clearTarget: 0, rainTarget: 0 })).toBe(1);
    expect(weatherStep({ clearTarget: 0, rainTarget: 0.8 })).toBe(2);
  });
});
