# 외부 에셋 출처

`public/assets/` 아래 파일마다 출처, 저작자, 라이선스를 적는다(`npm run size`가 검사한다).

## `facade/facade-detail.webp`

외벽 디테일 배열 텍스처(1024 × 2048, 위아래 두 레이어). 원본 Color 맵을 흑백으로 바꾸고 평균 0.5, 표준편차 0.16으로 맞춰 채널마다 하나씩 넣었다.

| 레이어.채널 | 원본                    | 출처                                                  | 저작자    | 라이선스 |
| ----------- | ----------------------- | ----------------------------------------------------- | --------- | -------- |
| 0.R         | Concrete046             | https://ambientcg.com/view?id=Concrete046             | ambientCG | CC0 1.0  |
| 0.G         | MetalPlates013          | https://ambientcg.com/view?id=MetalPlates013          | ambientCG | CC0 1.0  |
| 0.B         | SurfaceImperfections003 | https://ambientcg.com/view?id=SurfaceImperfections003 | ambientCG | CC0 1.0  |
| 1.R         | Tiles107                | https://ambientcg.com/view?id=Tiles107                | ambientCG | CC0 1.0  |
| 1.G         | Concrete034             | https://ambientcg.com/view?id=Concrete034             | ambientCG | CC0 1.0  |
| 1.B         | Plaster001              | https://ambientcg.com/view?id=Plaster001              | ambientCG | CC0 1.0  |

## `materials/` 바닥과 벽 질감

`npm run assets`(`scripts/assets/materials.ts`)가 1K 원본의 색, 노멀, 거칠기, AO에서 밝기, 노멀, 거칠기를 뽑아 층마다 한 장으로 굽는다. 색조는 묶음마다 `materials/floor-hue.webp`, `materials/wall-hue.webp`에 아래 표의 순서로 쌓는다.

| 파일                                                                              | 원본                    | 출처                                            | 저작자                                             | 라이선스      |
| --------------------------------------------------------------------------------- | ----------------------- | ----------------------------------------------- | -------------------------------------------------- | ------------- |
| `materials/floor-asphalt-new-1024.webp`, `materials/floor-asphalt-new-512.webp`   | asphalt_pit_lane        | https://polyhaven.com/a/asphalt_pit_lane        | Dimitrios Savva (Poly Haven)                       | CC0 1.0       |
| `materials/floor-asphalt-old-1024.webp`, `materials/floor-asphalt-old-512.webp`   | asphalt_02              | https://polyhaven.com/a/asphalt_02              | Rob Tuytel (Poly Haven)                            | CC0 1.0       |
| `materials/floor-paver-a-1024.webp`, `materials/floor-paver-a-512.webp`           | pavement_04             | https://polyhaven.com/a/pavement_04             | Jan Burghardt (Poly Haven)                         | CC0 1.0       |
| `materials/floor-paver-b-1024.webp`, `materials/floor-paver-b-512.webp`           | herringbone_pavement_03 | https://polyhaven.com/a/herringbone_pavement_03 | Rob Tuytel (Poly Haven)                            | CC0 1.0       |
| `materials/floor-granite-1024.webp`, `materials/floor-granite-512.webp`           | granite_tile_03         | https://polyhaven.com/a/granite_tile_03         | Charlotte Baglioni (Poly Haven)                    | CC0 1.0       |
| `materials/floor-curb-1024.webp`, `materials/floor-curb-512.webp`                 | Granite002A             | https://ambientcg.com/view?id=Granite002A       | ambientCG                                          | CC0 1.0       |
| `materials/floor-concrete-1024.webp`, `materials/floor-concrete-512.webp`         | Concrete042A            | https://ambientcg.com/view?id=Concrete042A      | ambientCG                                          | CC0 1.0       |
| `materials/floor-soil-1024.webp`, `materials/floor-soil-512.webp`                 | Ground103               | https://ambientcg.com/view?id=Ground103         | ambientCG                                          | CC0 1.0       |
| `materials/floor-grass-1024.webp`, `materials/floor-grass-512.webp`               | Grass004                | https://ambientcg.com/view?id=Grass004          | ambientCG                                          | CC0 1.0       |
| `materials/floor-grating-1024.webp`, `materials/floor-grating-512.webp`           | 직접 그림               | `scripts/assets/procedural.ts`                  | 이 프로젝트                                        | 저장소와 같음 |
| `materials/floor-deck-plate-1024.webp`, `materials/floor-deck-plate-512.webp`     | metal_plate             | https://polyhaven.com/a/metal_plate             | Rob Tuytel (Poly Haven)                            | CC0 1.0       |
| `materials/floor-deck-ceramic-1024.webp`, `materials/floor-deck-ceramic-512.webp` | 직접 그림               | `scripts/assets/procedural.ts`                  | 이 프로젝트                                        | 저장소와 같음 |
| `materials/wall-old-brick-512.webp`, `materials/wall-old-brick-256.webp`          | Bricks097               | https://ambientcg.com/view?id=Bricks097         | ambientCG                                          | CC0 1.0       |
| `materials/wall-brown-brick-512.webp`, `materials/wall-brown-brick-256.webp`      | brick_wall_10           | https://polyhaven.com/a/brick_wall_10           | Dimitrios Savva (Poly Haven)                       | CC0 1.0       |
| `materials/wall-plaster-512.webp`, `materials/wall-plaster-256.webp`              | damaged_plaster         | https://polyhaven.com/a/damaged_plaster         | Amal Kumar (Poly Haven)                            | CC0 1.0       |
| `materials/wall-tile-512.webp`, `materials/wall-tile-256.webp`                    | long_white_tiles        | https://polyhaven.com/a/long_white_tiles        | Jenelle van Heerden, Sergej Majboroda (Poly Haven) | CC0 1.0       |
| `materials/wall-concrete-512.webp`, `materials/wall-concrete-256.webp`            | dirty_concrete          | https://polyhaven.com/a/dirty_concrete          | Rob Tuytel (Poly Haven)                            | CC0 1.0       |
| `materials/wall-corrugated-512.webp`, `materials/wall-corrugated-256.webp`        | corrugated_iron_02      | https://polyhaven.com/a/corrugated_iron_02      | Jenelle van Heerden, Sergej Majboroda (Poly Haven) | CC0 1.0       |
| `materials/wall-rust-512.webp`, `materials/wall-rust-256.webp`                    | rust_coarse_01          | https://polyhaven.com/a/rust_coarse_01          | Dimitrios Savva, Rico Cilliers (Poly Haven)        | CC0 1.0       |
| `materials/wall-painted-rust-512.webp`, `materials/wall-painted-rust-256.webp`    | rusty_metal_02          | https://polyhaven.com/a/rusty_metal_02          | Rob Tuytel (Poly Haven)                            | CC0 1.0       |
| `materials/wall-metal-panel-512.webp`, `materials/wall-metal-panel-256.webp`      | MetalPlates008          | https://ambientcg.com/view?id=MetalPlates008    | ambientCG                                          | CC0 1.0       |
| `materials/wall-composite-512.webp`, `materials/wall-composite-256.webp`          | rubber_tiles            | https://polyhaven.com/a/rubber_tiles            | Amal Kumar (Poly Haven)                            | CC0 1.0       |
| `materials/wall-machinery-512.webp`, `materials/wall-machinery-256.webp`          | 직접 그림               | `scripts/assets/procedural.ts`                  | 이 프로젝트                                        | 저장소와 같음 |
| `materials/wall-black-glass-512.webp`, `materials/wall-black-glass-256.webp`      | 직접 그림               | `scripts/assets/procedural.ts`                  | 이 프로젝트                                        | 저장소와 같음 |

## `models/` 벽 설비

`models/walls.bin`은 실외기 둘, 분전함, 덕트 꺾임과 끝마개, 카메라의 메시다. `npm run assets:props`(`scripts/assets/props.ts`)가 원본의 삼각형을 줄이고 색을 정점에 옮긴다. 실외기와 카메라 몸통은 원본 치수에 맞춘 틀을 새로 만들어 색만 옮겼다.

| 파일               | 원본                           | 출처                                                   | 저작자                                    | 라이선스 |
| ------------------ | ------------------------------ | ------------------------------------------------------ | ----------------------------------------- | -------- |
| `models/walls.bin` | exterior_aircon_unit           | https://polyhaven.com/a/exterior_aircon_unit           | Monsta3D (Poly Haven)                     | CC0 1.0  |
| `models/walls.bin` | utility_box_02                 | https://polyhaven.com/a/utility_box_02                 | James Ray Cock (Poly Haven)               | CC0 1.0  |
| `models/walls.bin` | modular_airduct_rectangular_01 | https://polyhaven.com/a/modular_airduct_rectangular_01 | James Ray Cock (Poly Haven)               | CC0 1.0  |
| `models/walls.bin` | security_camera_02             | https://polyhaven.com/a/security_camera_02             | Garrison Gager, Yann Kervran (Poly Haven) | CC0 1.0  |

## `fonts/` 간판 글꼴

간판, 전광판, 역명판, 하늘 홀로그램에 그리는 글자만 남긴 서브셋 woff2(`npm run fonts`, `scripts/fonts.ts`). 원본은 google/fonts 저장소의 `ofl/` 폴더이고, 모두 SIL Open Font License 1.1이며 Reserved Font Name이 없다. 서브셋마다 name 표에 저작권(ID 0), 라이선스 설명(ID 13), 라이선스 URL(ID 14)을 남긴다(`tests/neon-fonts.test.ts`가 확인). 라이선스 전문은 각 원본 폴더의 `OFL.txt`와 https://openfontlicense.org 에 있다.

| 파일                  | 원본                   | 출처                                                       | 저작자                                       | 라이선스 |
| --------------------- | ---------------------- | ---------------------------------------------------------- | -------------------------------------------- | -------- |
| `fonts/title.woff2`   | Black Han Sans Regular | https://github.com/google/fonts/tree/main/ofl/blackhansans | The Black Han Sans Project Authors           | OFL 1.1  |
| `fonts/sign.woff2`    | Do Hyeon Regular       | https://github.com/google/fonts/tree/main/ofl/dohyeon      | The Do Hyeon Project Authors                 | OFL 1.1  |
| `fonts/round.woff2`   | Jua Regular            | https://github.com/google/fonts/tree/main/ofl/jua          | The BM JUA Project Authors                   | OFL 1.1  |
| `fonts/hand.woff2`    | Gaegu Bold             | https://github.com/google/fonts/tree/main/ofl/gaegu        | The Gaegu Project Authors                    | OFL 1.1  |
| `fonts/gothic.woff2`  | Gothic A1 Bold         | https://github.com/google/fonts/tree/main/ofl/gothica1     | HanYang I&C Co., Ltd.                        | OFL 1.1  |
| `fonts/display.woff2` | Bebas Neue Regular     | https://github.com/google/fonts/tree/main/ofl/bebasneue    | The Bebas Neue Project Authors (Dharma Type) | OFL 1.1  |
| `fonts/place.woff2`   | Do Hyeon Regular       | https://github.com/google/fonts/tree/main/ofl/dohyeon      | The Do Hyeon Project Authors                 | OFL 1.1  |
| `fonts/tech.woff2`    | Chakra Petch Bold      | https://github.com/google/fonts/tree/main/ofl/chakrapetch  | The Chakra Petch Project Authors             | OFL 1.1  |

## 프로젝트 자체 렌더 (`public/` 루트)

`og-image.jpg`(공유 이미지, 반포 밤 화면 1200 × 630), `apple-touch-icon.png`, `icons/`(파비콘 SVG와 그 PNG 렌더)는 이 프로젝트가 직접 렌더한 화면과 그림이다. 외부 에셋이 아니며 저장소의 라이선스를 따른다.

## `life/` 사람의 몸

`life/people.bin`은 사람 몸의 메시(남녀, 두 단계)다. MakeHuman의 기본 몸 `base.obj`에 체형 자료 두 개를 더하고, 팔다리를 곧게 편 자세로 바꿔 삼각형을 줄였다(`scripts/life/people.ts`). 옷, 머리, 의수 같은 부품은 이 프로젝트가 코드로 만든다.

| 파일              | 원본                                                                                                                             | 출처                                                                                          | 저작자                                           | 라이선스 |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------ | -------- |
| `life/people.bin` | `makehuman/data/3dobjs/base.obj`, `makehuman/data/targets/macrodetails/asian-male-young.target`, `.../asian-female-young.target` | https://github.com/makehumancommunity/makehuman/tree/a8bc2d54ff0ac92e78ff71431b1023eda42bf482 | Data Collection AB, Joel Palmius, Jonas Hauquier | CC0 1.0  |

라이선스는 같은 커밋의 `LICENSE.md` C절("The base mesh and proxies", "Targets and modifiers")과 `LICENSE.ASSETS.md`, 그리고 각 파일의 머리말에서 확인했다(2026-12-31).
