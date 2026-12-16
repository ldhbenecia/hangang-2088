// 레이아웃을 한 번만 만들어 파일로 넘긴다. 테스트 파일마다 다시 만들면 단위 테스트 시간의 절반이 생성에 든다
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serialize } from 'node:v8';
import type { TestProject } from 'vitest/node';
import { generateLayout } from '../src/city/generate';
import { CITY } from '../src/city/layout';

declare module 'vitest' {
  export interface ProvidedContext {
    layoutFile: string;
  }
}

export default function setup(project: TestProject): () => void {
  const dir = mkdtempSync(join(tmpdir(), 'hangang-layout-'));
  const file = join(dir, 'layout.bin');
  writeFileSync(file, serialize(generateLayout(CITY.seed)));
  project.provide('layoutFile', file);
  return () => {
    rmSync(dir, { recursive: true, force: true });
  };
}
