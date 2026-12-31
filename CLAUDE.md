# 한강 (HANGANG)

브라우저에서 마우스로 돌아다니는 2088년 서울의 밤 도시. three.js (r0.187) + Vite + **TypeScript (strict)**.
실제 서울의 한강, 대교, 지역구, 산, 랜드마크를 본떠 만든다. 기준 문서는 `docs/SEOUL.md`(지리)와 `docs/ART_DIRECTION.md`(화면 목표)다.

도시는 둘이다. 기본 화면은 서울을 줄여 배치한 도시이고, `?world=real`로 여는 새 세계(시범)는 OpenStreetMap의 실제 길과 지형 위에 2088년의 서울을 다시 짓는다. 새 세계의 기준 문서는 `docs/WORLD.md`(런타임), `docs/WORLD_DATA.md`(지도 자료), `docs/WORLD_FUTURE.md`(2088년의 설계), `docs/MATERIALS.md`(재질)다.

## 명령

`package.json`의 스크립트 그대로다. 알아 둘 점만 적는다.

- `npm run build`는 typecheck를 포함한다. 커밋 전에 `format:check`, `lint`, `typecheck`, `test`, `build`가 모두 통과해야 한다.
- `npm run typecheck`는 `tsconfig.json`(src: DOM, Node 타입 없음)과 `tsconfig.node.json`(tests, scripts, 설정: Node 타입)을 둘 다 검사한다. 쓰지 않는 지역 변수와 인자도 오류다(`_`로 시작하는 인자는 예외).
- `npm run test:e2e`는 워크트리마다 다른 포트로 빌드를 띄운다(`E2E_PORT`로 지정 가능, `shots`와 `perf`는 `SHOTS_PORT`, `PERF_PORT`). 이미 떠 있는 서버는 재사용하지 않는다.
- `npm run shots -- [label] [--swiftshader|--gpu] [--no-build] [--only=<부분 문자열>] [--burst] [--black-limit=<퍼센트>]`는 정해진 화면을 `screenshots/<label>/`에 찍는다(macOS는 기본이 실제 GPU). 화면마다 평균 휘도와 검은 픽셀 비율을 출력하고 한도를 넘으면 실패한다. `--burst`는 줌, 비행, 궤도 이동 중 프레임도 찍는다.
- `npm run perf`는 실제 GPU에서 프레임 시간, 드로콜, 메모리, 부팅 시간을 잰다. 결과와 예산은 `docs/PERF.md`에 있다.
- `npm run world -- <단계>`는 지도 자료를 받아 `public/world/v0/`의 타일과 `plan.json`을 굽는다(`docs/WORLD_DATA.md`). `npm run assets`는 재질 질감을 받아 `public/assets/materials/`에 굽는다. 받은 원본은 `data-raw/`에 두고 커밋하지 않는다.
- `npm run size`는 `index.html`이 참조하는 JS(gzip)가 400 KB를 넘거나 레이아웃 워커가 96 KB를 넘으면 실패한다. 이 JS나 부팅 청크까지 더한 첫 로드가 350 KB를 넘으면 경고한다. `public/assets/` 에셋 예산도 검사한다(`docs/PERF.md`).

## 구조

고치기 전에 `docs/ARCHITECTURE.md`를 읽는다. 지켜야 할 약속만 적는다.

- 기능 폴더는 `index.ts`에서 `init(ctx) -> { update(dt, elapsed), dispose() }`를 내보낸다. 순서는 lighting → terrain → buildings → infra → neon → atmosphere다. `src/ux/`는 `src/main.ts`가 직접 구동한다.
- 기본 도시에서는 `src/city/layout.ts`가 구역, 강, 대교, 고가, 도로, 건물 스펙, 랜드마크의 유일한 출처다. 이를 거치지 않는 하드코딩 좌표로 물체를 놓지 않는다.
- 새 세계에서는 `public/world/v0/`의 타일과 `plan.json`이 유일한 출처다. 좌표는 기준점(서울시청)에서의 미터이고 타일마다 자기 원점을 쓴다. `lighting`, `atmosphere`, `ux`는 두 도시가 같이 쓰고, `terrain`/`buildings`/`infra`/`neon`은 새 세계에서 돌지 않는다. 새 세계의 코드는 lazy 청크에만 둔다(`?world=real`이 아니면 받지 않는다).
- `ctx.env`의 필드는 소유자가 하나다(`src/core/types.ts`). 소유자만 쓰고 나머지는 읽는다.
- `?time=`이 주어지면 `env.timeLocked`가 켜지고, lighting은 `env.timeOfDay`를 진행시키지 않는다.
- `window.__city`(`src/global.d.ts`)는 e2e와 스크린샷 스크립트가 기다리는 값이다. 없애거나 켜지는 시점을 바꾸지 않는다.
- URL 쿼리는 `src/core/query.ts`와 `src/ux/query.ts`에 모여 있다. 색과 노출 상수는 `src/core/palette.ts`에서 가져온다.

| 폴더              | 소유                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------- |
| `src/lighting/`   | 시간대, 해와 달, 하늘, 그림자, 노출, `env.horizonColor/skyColor/neonGain/windowLitRatio/skyFill`  |
| `src/terrain/`    | 지면 높이, 한강 물과 둔치, 공원, 원경 능선                                                        |
| `src/buildings/`  | 도로, 인도, 건물 형태, 창, 옥상 소품, 가로수, 랜드마크 형태                                       |
| `src/infra/`      | 고가도로, 교각, 진입로, 대교, 자기부상 가이드웨이                                                 |
| `src/neon/`       | 간판, 홀로그램, 가로등, 지상·고가·공중 교통                                                       |
| `src/atmosphere/` | 안개, 비, 별, 구름, 서치라이트, 후처리(`ctx.render`), `env.rain/wetness/fogColor/fogDensity`      |
| `src/ux/`         | 로더, 카메라 리그, HUD, `env.powerOn/timeLocked/selectedBuilding/quality`, `src/main.ts`의 부팅   |
| `src/world/`      | 새 세계: 타일 형식과 관리, 땅, 옛 서울의 건물, 타워와 덱(`future`), 사람과 로봇(`life`), 랜드마크 |
| `src/materials/`  | 사진 질감 배열과 재질 셰이더 조각(두 도시가 같이 쓴다)                                            |

`env.quality`를 읽는 품질 분기 코드는 어느 폴더에 있든 성능 작업을 맡은 쪽이 소유한다.

## 규칙

- TypeScript만 쓴다. 이유를 적지 않은 `any`와 `@ts-ignore`는 금지다(`@ts-expect-error`에 이유를 적는다). 공용 타입은 `src/core/types.ts`에 둔다.
- 순수 로직(레이아웃, 시간대 계산, 배치)은 부작용 없는 함수로 만들고 `tests/`에 단위 테스트를 둔다.
- three r0.187의 현재 API만 쓴다. 폐기된 API는 쓰지 않는다(`Clock` → `Timer`, `outputEncoding` → `outputColorSpace`, `mergeBufferGeometries` → `mergeGeometries`, 색 텍스처에는 `colorSpace` 지정).
- 무작위는 `src/core/random.ts`의 `createRng`로만 만든다. 같은 시드는 같은 도시를 낸다.
- 만든 GPU 리소스는 `dispose()`에서 해제한다.
- 성능 예산은 노트북에서 60fps다. `InstancedMesh`, 병합 지오메트리, 텍스처 아틀라스, 셰이더 유니폼 애니메이션을 쓰고, 물체마다 CPU에서 갱신하지 않는다. 실제 PointLight는 모두 합쳐 8개 이하다.
- 배경은 2088년의 서울이다(`docs/ART_DIRECTION.md` 4.6). 기본 three.js 재질에 묶이지 않는다. 커스텀 GLSL과 추가 npm 라이브러리는 크기와 프레임 예산 안에서 쓰고, 첫 프레임에 필요 없는 것은 나중에 불러온다.
- 외부 에셋(모델, 텍스처, 폰트)은 재배포가 허용된 라이선스(CC0, CC BY, MIT, OFL 등)만 쓴다. `public/assets/`에 두고 `public/assets/LICENSES.md`에 출처, 저작자, 라이선스를 적는다. 압축하고(glTF + meshopt/Draco, KTX2/WebP) 전원이 켜진 뒤(`env.powerOn`이 1)에 받기 시작해 에셋 없이도 도시가 뜨게 한다. 전원이 켜지기 전에 받기 시작하면 UI 청크와 회선을 다퉈 진입이 늦어진다. 지도 자료는 OpenStreetMap(ODbL)이고 화면과 `public/world/LICENSE.md`에 출처를 적는다. CDN과 핫링크는 금지다. 예외는 방문 통계 태그 하나다(GA4, `src/ux/analytics.ts`: 배포 사이트에서만 부팅 뒤에 불러오고 방문자가 끌 수 있다).
- 실제 서울의 지명, 대교, 지역구, 산을 쓴다. 역사 유적(경복궁의 광화문, 근정전, 경회루 등)은 실제 이름과 배치를 따른다. 실존 건물과 상호도 실제 이름을 쓴다(롯데월드타워, 63빌딩, DDP, 코엑스 등). 현대 랜드마크는 알아볼 수 있는 실루엣으로 만든다. 기업 로고 그림은 베끼지 않고 글자와 기하 도형으로 표기한다.
- 새 세계는 실제 길, 강, 산, 지명, 이름난 건물의 자리와 이름을 뼈대로 쓰고, 그 위의 도시는 2088년으로 다시 짓는다(`docs/WORLD_FUTURE.md`). 지금의 서울을 그대로 옮기지 않는다. 지어낸 구조물에는 실존 기업 이름을 붙이지 않는다.
- 기존 게임과 애니메이션의 이름, 캐릭터, 장소는 쓰지 않는다. 한자는 쓰지 않는다.
- 고층 미디어(거대 스크린, 링 광고판, 옥상 크라운)는 영어, 저층 간판은 한글로 쓴다. 아파트 단지명은 고층이어도 한글이다.
- 주석은 기본적으로 달지 않는다. 코드만 읽어서는 알 수 없는 맥락(함정, 제약, 이유, 단위)이 있을 때만 한국어로 짧게 쓴다. 가능하면 같은 줄 끝에 단다(`const a = 1; // 내용`). 줄마다 위에 주석을 한 줄씩 얹는 형태는 피하고, enum과 상수 목록에서는 줄 끝 주석만 쓴다. JSDoc 블록과 구획 장식 주석은 쓰지 않는다.

## 작업 방식

- 커밋은 Conventional Commits를 따르고 논리적 변경 하나에 커밋 하나다. 타입과 스코프는 영어, 제목과 본문은 한국어로 쓴다(예: `ci: CI 워크플로 추가`). PR 제목도 같다.
- PR은 머지 커밋으로만 합친다. 스쿼시와 리베이스 머지는 하지 않는다.
- 강제 푸시와 히스토리 재작성은 하지 않는다. `.env`와 자격 증명 파일은 읽지 않는다.
- 셰이더나 그리는 양을 바꾸는 변경은 올리기 전에 같은 자리에서 `main`과 번갈아 프레임 시간을 잰다(vsync를 끄고). 화면이 맞아도 열 배 느려질 수 있다.
- 화면이 바뀌는 변경은 코드만 읽지 말고 스크린샷으로 확인한다. 셰이더, 후처리, 조명, 재질 변경은 실제 GPU의 최고 품질에서 정오, 노을, 밤을 멈춘 화면과 움직이는 화면으로 본다. CI는 SwiftShader의 `ci` 단계라 NaN 같은 결함이 재현되지 않는다.
- 확인이 끝난 스크린샷과 머지된 워크트리는 바로 지운다.
- CI(`.github/workflows/ci.yml`): PR은 `static`(format:check, typecheck, build, size, lint)과 `unit` 3조각(단위 테스트)이 나란히 돌고, `check`가 둘의 결과를 모은다. `docs/`와 루트 `*.md`만 바꾼 PR은 포맷 검사만 한다. `main` 푸시는 여기에 `smoke` 4조각(`tests/e2e/smoke.spec.ts`, `?quality=ci`)이 더 돌고(브랜치에서는 수동 실행의 `smoke` 입력으로 켠다), 새 푸시가 오면 진행 중인 실행을 취소한다. 전체 Playwright(`ux`, `overlays`, `perf`, `zoom`, `close-view`, `world-*`)는 손으로만 돌린다(`e2e-full.yml` 또는 로컬 `npm run test:e2e`). 카메라, HUD, 예산을 건드리면 돌린다.
- e2e에서는 프레임이나 조건을 기다린다(`waitFrames`, `holdUntil`, `waitMode`). 시계 시간으로 기다리지 않는다.
- 코드 PR은 묶음으로 머지한다. 리뷰와 `check`를 통과한 PR들을 `main` 위 임시 브랜치에 합쳐 빠른 검사와 smoke를 돌린 뒤 차례로 머지한다. 각자 통과한 PR 둘이 합쳐지면 `main`이 깨질 수 있어서다. 새 DOM이나 캔버스를 넣는 PR은 `smoke.spec.ts`의 선택자와 부딪히지 않는지 본다. 문서만 바꾸는 PR은 따로 머지한다.
- Autofix(`autofix.yml`)는 같은 저장소의 PR에서 바뀐 파일을 고쳐 그 브랜치에 `style: 린트 및 포맷 자동 수정` 커밋을 봇 이름으로 올리고 CI를 다시 돌린다. 다시 푸시하기 전에 pull한다.
- Pages(`pages.yml`)는 `main`의 CI가 통과하면 https://ldhbenecia.github.io/hangang-2088/ 에 배포한다. 배포 빌드만 `BASE_PATH=/<저장소 이름>/`을 쓰고 로컬은 `./`다.
