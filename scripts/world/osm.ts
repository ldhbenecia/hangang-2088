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
