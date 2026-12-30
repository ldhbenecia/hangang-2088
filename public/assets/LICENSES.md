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
| `fonts/tech.woff2`    | Chakra Petch Bold      | https://github.com/google/fonts/tree/main/ofl/chakrapetch  | The Chakra Petch Project Authors             | OFL 1.1  |

## 프로젝트 자체 렌더 (`public/` 루트)

`og-image.jpg`(공유 이미지, 반포 밤 화면 1200 × 630), `apple-touch-icon.png`, `icons/`(파비콘 SVG와 그 PNG 렌더)는 이 프로젝트가 직접 렌더한 화면과 그림이다. 외부 에셋이 아니며 저장소의 라이선스를 따른다.

## `life/` 사람의 몸

`life/people.bin`은 사람 몸의 메시(남녀, 두 단계)다. MakeHuman의 기본 몸 `base.obj`에 체형 자료 두 개를 더하고, 팔다리를 곧게 편 자세로 바꿔 삼각형을 줄였다(`scripts/life/people.ts`). 옷, 머리, 의수 같은 부품은 이 프로젝트가 코드로 만든다.

| 파일              | 원본                                                                                                                             | 출처                                                                                          | 저작자                                           | 라이선스 |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------ | -------- |
| `life/people.bin` | `makehuman/data/3dobjs/base.obj`, `makehuman/data/targets/macrodetails/asian-male-young.target`, `.../asian-female-young.target` | https://github.com/makehumancommunity/makehuman/tree/a8bc2d54ff0ac92e78ff71431b1023eda42bf482 | Data Collection AB, Joel Palmius, Jonas Hauquier | CC0 1.0  |

라이선스는 같은 커밋의 `LICENSE.md` C절("The base mesh and proxies", "Targets and modifiers")과 `LICENSE.ASSETS.md`, 그리고 각 파일의 머리말에서 확인했다(2026-12-31).
