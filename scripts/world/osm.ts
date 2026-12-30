import { readFileSync } from 'node:fs';

export type Tags = Record<string, string>;
export interface OsmNode {
  lat: number;
  lon: number;
  tags?: Tags;
}
export interface OsmWay {
  nodes: number[];
  tags: Tags;
}
export interface OsmMember {
  type: 'node' | 'way' | 'relation';
  ref: number;
  role: string;
}
export interface OsmRelation {
  members: OsmMember[];
  tags: Tags;
}
export interface OsmData {
  nodes: Map<number, OsmNode>;
  ways: Map<number, OsmWay>;
  relations: Map<number, OsmRelation>;
}

type OverpassElement =
  | ({ type: 'node'; id: number } & OsmNode)
  | { type: 'way'; id: number; nodes: number[]; tags?: Tags }
  | { type: 'relation'; id: number; members: OsmMember[]; tags?: Tags };

export function readOverpass(files: readonly string[]): OsmData {
  const data: OsmData = { nodes: new Map(), ways: new Map(), relations: new Map() };
  for (const file of files) {
    const { elements } = JSON.parse(readFileSync(file, 'utf8')) as { elements: OverpassElement[] };
    for (const e of elements) {
      if (e.type === 'node') {
        data.nodes.set(e.id, { lat: e.lat, lon: e.lon, ...(e.tags && { tags: e.tags }) });
      } else if (e.type === 'way') data.ways.set(e.id, { nodes: e.nodes, tags: e.tags ?? {} });
      else data.relations.set(e.id, { members: e.members, tags: e.tags ?? {} });
    }
  }
  return data;
}
