import { TABLES } from './tile';
import type { ColumnType, TableName, WorldTile } from './tile';

export type Row<T extends TableName> = Record<
  Exclude<keyof (typeof TABLES)[T], OffsetKey<T>>,
  number
>;
type OffsetKey<T extends TableName> = {
  [K in keyof (typeof TABLES)[T]]: (typeof TABLES)[T][K] extends 'offsets' ? K : never;
}[keyof (typeof TABLES)[T]];

const LIMITS: Record<ColumnType, [number, number]> = {
  u8: [0, 0xff],
  i8: [-0x80, 0x7f],
  u16: [0, 0xffff],
  i16: [-0x8000, 0x7fff],
  u32: [0, 0xffffffff],
  offsets: [0, 0xffffffff],
};
const CHILD: Partial<Record<TableName, TableName>> = {
  roads: 'roadVertices',
  buildings: 'buildingRings',
  buildingRings: 'buildingVertices',
  areas: 'areaRings',
  areaRings: 'areaVertices',
  lines: 'lineVertices',
};

// 부모 행을 먼저 넣고 그 자식을 이어서 넣는다. 'offsets' 열은 그 순서에서 저절로 나온다.
export class TileBuilder {
  private readonly columns = new Map<string, number[]>();
  private readonly counts = new Map<TableName, number>();
  private readonly strings = new Map<string, number>([['', 0]]);

  constructor(
    private readonly tx: number,
    private readonly tz: number,
    private readonly ground: Int16Array,
  ) {}

  count(table: TableName): number {
    return this.counts.get(table) ?? 0;
  }

  text(value: string | undefined): number {
    const clean = (value ?? '').replaceAll('\0', '');
    let index = this.strings.get(clean);
    if (index === undefined) {
      index = this.strings.size;
      this.strings.set(clean, index);
    }
    return index;
  }

  add<T extends TableName>(table: T, row: Row<T>): number {
    const index = this.count(table);
    const values = row as Record<string, number>;
    for (const [key, type] of Object.entries<ColumnType>(TABLES[table])) {
      const child = CHILD[table];
      const value = type === 'offsets' && child ? this.count(child) : values[key];
      const [min, max] = LIMITS[type];
      if (value === undefined || !Number.isInteger(value) || value < min || value > max) {
        throw new RangeError(`${table}.${key} = ${String(value)} does not fit ${type}`);
      }
      this.column(table, key).push(value);
    }
    this.counts.set(table, index + 1);
    return index;
  }

  build(): WorldTile {
    const tables: Record<string, Record<string, unknown>> = {};
    for (const table of Object.keys(TABLES) as TableName[]) {
      const out: Record<string, unknown> = { count: this.count(table) };
      for (const [key, type] of Object.entries<ColumnType>(TABLES[table])) {
        const values = this.column(table, key);
        const child = CHILD[table];
        out[key] = toArray(
          type,
          type === 'offsets' && child ? [...values, this.count(child)] : values,
        );
      }
      tables[table] = out;
    }
    const strings = [...this.strings.keys()];
    return {
      tx: this.tx,
      tz: this.tz,
      ground: this.ground,
      strings,
      ...tables,
    } as unknown as WorldTile;
  }

  private column(table: TableName, key: string): number[] {
    const id = `${table}.${key}`;
    let values = this.columns.get(id);
    if (!values) this.columns.set(id, (values = []));
    return values;
  }
}

function toArray(type: ColumnType, values: number[]) {
  switch (type) {
    case 'u8':
      return Uint8Array.from(values);
    case 'i8':
      return Int8Array.from(values);
    case 'u16':
      return Uint16Array.from(values);
    case 'i16':
      return Int16Array.from(values);
    case 'u32':
    case 'offsets':
      return Uint32Array.from(values);
  }
}
