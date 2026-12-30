// npm run assets가 쓴다. 손으로 고치지 않는다
import type { BakedLayer } from './shared';

export const WALL_BAKED: readonly BakedLayer[] = [
  { color: [0.253, 0.1677, 0.1048], rough: 0.599 }, // old-brick
  { color: [0.0678, 0.0411, 0.031], rough: 0.787 }, // brown-brick
  { color: [0.3011, 0.2316, 0.1763], rough: 0.906 }, // plaster
  { color: [0.6218, 0.5787, 0.4873], rough: 0.242 }, // tile
  { color: [0.2546, 0.2333, 0.1933], rough: 0.863 }, // concrete
  { color: [0.0996, 0.0976, 0.0829], rough: 0.521 }, // corrugated
  { color: [0.129, 0.0433, 0.0152], rough: 0.777 }, // rust
  { color: [0.4129, 0.2888, 0.1368], rough: 0.423 }, // painted-rust
  { color: [0.2585, 0.2717, 0.2874], rough: 0.28 }, // metal-panel
  { color: [0.0144, 0.0152, 0.0184], rough: 0.75 }, // composite
  { color: [0.105, 0.112, 0.12], rough: 0.562 }, // machinery
  { color: [0.012, 0.015, 0.018], rough: 0.098 }, // black-glass
];
