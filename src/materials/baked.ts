// npm run assets가 쓴다. 손으로 고치지 않는다
export const BAKED: Readonly<
  Record<'floor' | 'wall', readonly { color: readonly [number, number, number]; rough: number }[]>
> = {
  floor: [
    { color: [0.0574, 0.0463, 0.0376], rough: 0.832 }, // asphalt-new
    { color: [0.1119, 0.1104, 0.0982], rough: 0.77 }, // asphalt-old
    { color: [0.0688, 0.0566, 0.0416], rough: 0.834 }, // paver-a
    { color: [0.0571, 0.0444, 0.0319], rough: 0.867 }, // paver-b
    { color: [0.1317, 0.1065, 0.087], rough: 0.9 }, // granite
    { color: [0.4902, 0.4689, 0.4435], rough: 0.68 }, // curb
    { color: [0.12, 0.1099, 0.1007], rough: 0.699 }, // concrete
    { color: [0.2029, 0.1441, 0.0853], rough: 0.66 }, // soil
    { color: [0.1268, 0.1612, 0.0343], rough: 0.875 }, // grass
  ],
  wall: [
    { color: [0.2767, 0.1375, 0.0857], rough: 0.923 }, // red-brick
    { color: [0.0678, 0.0411, 0.031], rough: 0.787 }, // brown-brick
    { color: [0.6795, 0.6531, 0.6298], rough: 0.79 }, // plaster
    { color: [0.6218, 0.5787, 0.4873], rough: 0.242 }, // tile
    { color: [0.2663, 0.2357, 0.1617], rough: 0.737 }, // concrete
    { color: [0.2291, 0.2274, 0.2271], rough: 0.475 }, // metal
    { color: [0.0764, 0.0773, 0.0778], rough: 0.543 }, // stone
  ],
};
