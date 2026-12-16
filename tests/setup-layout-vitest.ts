// Unit tests read LAYOUT directly; the app publishes it from src/boot.ts, vitest from here.
// tests/global-layout.ts가 한 번 만든 레이아웃을 구조적 복제로 읽는다(앱이 워커에서 받는 것과 같은 형태)
import { readFileSync } from 'node:fs';
import { deserialize } from 'node:v8';
import { inject } from 'vitest';
import type { Layout } from '../src/city/types';
import { setLayout } from '../src/city/layout';

setLayout(deserialize(readFileSync(inject('layoutFile'))) as Layout);
