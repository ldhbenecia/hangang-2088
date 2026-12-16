// Playwright 스펙(Node)과 따로 불러 쓰는 테스트용: 레이아웃을 직접 만든다. vitest를 import하면 Playwright의 expect와 부딪힌다
import { generateLayout } from '../src/city/generate';
import { CITY, setLayout } from '../src/city/layout';

setLayout(generateLayout(CITY.seed));
