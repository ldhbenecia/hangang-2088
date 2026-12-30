// npm run assets가 쓴다. 손으로 고치지 않는다
import type { BakedLayer } from './shared';

export const FLOOR_BAKED: readonly BakedLayer[] = [
  { color: [0.0574, 0.0463, 0.0376], rough: 0.832 }, // asphalt-new
  { color: [0.1119, 0.1104, 0.0982], rough: 0.77 }, // asphalt-old
  { color: [0.0688, 0.0566, 0.0416], rough: 0.834 }, // paver-a
  { color: [0.0571, 0.0444, 0.0319], rough: 0.867 }, // paver-b
  { color: [0.1317, 0.1065, 0.087], rough: 0.9 }, // granite
  { color: [0.4902, 0.4689, 0.4435], rough: 0.68 }, // curb
  { color: [0.12, 0.1099, 0.1007], rough: 0.699 }, // concrete
  { color: [0.2029, 0.1441, 0.0853], rough: 0.66 }, // soil
  { color: [0.1268, 0.1612, 0.0343], rough: 0.875 }, // grass
  { color: [0.05, 0.053, 0.056], rough: 0.681 }, // grating
  { color: [0.0494, 0.0338, 0.0125], rough: 0.589 }, // deck-plate
  { color: [0.085, 0.09, 0.095], rough: 0.561 }, // deck-ceramic
];
