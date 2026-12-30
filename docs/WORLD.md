# 새 세계 (`?world=real`)

실제 지도의 서울을 1:1 크기로 그리는 런타임이다. 코드는 `src/world/`에 있고 `?world=real`일 때만 받는다. 타일의 형식과 좌표식은 `src/world/format/`이 정한다.

## 부팅

1. `src/boot.ts`가 `isRealWorld()`를 보고 옛 도시 워커 대신 `world/prepare.ts`를 부른다. 색인(`world/v0/index.json`)을 받고, 빈 `Layout`을 싣고, `setSite()`로 `SITE`를 채운다. 색인이 없으면 콘솔에 경고를 남기고 예시 타일(`format/sample.ts`)로 뜬다.
2. `src/main.ts`는 lighting → world → atmosphere 순서로 올린다. 옛 `terrain`, `buildings`, `infra`, `neon`은 돌지 않는다.
3. world의 `ready()`가 카메라 둘레 900 m의 타일을 기다린다(길어도 20초). 진행은 로더 글과 `SITE.progress()`로 나온다.

`window.__city`의 `lod0Pending`은 고리 안에서 아직 오지 않은 타일 수다. 스크린샷 도구가 0을 기다린다.

## 좌표와 원점

- 기준점은 서울시청이고 x는 동쪽, z는 남쪽, y는 해발(m)이다. 카메라는 절대 좌표에 있다.
- 메시는 타일(512 m)마다 `position`이 타일 원점이고 정점은 타일 기준이다. three가 `modelViewMatrix`를 CPU에서 배정밀도로 곱하므로 원점에서 멀어도 떨리지 않는다.
- 그래서 셰이더에서 `modelMatrix * position`으로 만든 월드 좌표에 기대지 않는다. 위치와 거리는 `modelViewMatrix`와 `mvPosition`에서, 질감 좌표는 타일 기준 좌표에서 구한다. 질감의 반복 주기는 512 m의 약수여야 타일 사이에 이음매가 없다.
- `near`와 `far`는 world가 정한다. 눈높이 0.3 m, 지붕들보다 높이 뜨면 늘린다.

## 타일의 생애

`rings.ts`(고르기) → `pool.ts`(워커에 나눠 주기) → `tile.worker.ts`(받기, 풀기) → `work.ts`(지오메트리) → `tiles.ts`(장면에 올리고 내리기).

- 레벨은 `near`(카메라에서 타일 상자까지 250 m)와 `mid`(3 km)이고 `low`와 `ci`는 `mid`만 쓴다. 경계에서 오락가락하지 않게 `slack`을 둔다. 새 레벨이 올 때까지 옛 레벨을 그린다.
- 메인 스레드는 한 프레임에 타일 하나만 올린다. 땅과 타일 자료는 처음 한 번, 건물은 레벨마다 받는다.
- 고리 밖으로 나가면 `dispose()`한다. 지오메트리 합이 420 MB를 넘으면 먼 타일부터 내린다.
- 워커는 이웃 여덟 타일도 풀어 둔다. 땅의 가장자리 법선과 건물의 길 쪽 벽이 도착 순서와 상관없이 같아진다.

## 땅 (`ground/`)

지형, 면(물, 녹지, 광장), 보도, 길을 메시 하나로 만든다. 면과 길은 지형 삼각형의 경계에서 잘라 지형과 같은 평면에 놓고, 겹치는 순서는 정점의 층 번호로 정한다(셰이더에서 깊이를 조금 당긴다). `aRoad`는 길 위의 자리(중심선에서 옆으로, 양 끝 교차로에서)라 표시와 가로등 빛을 셰이더가 그린다.

## 다른 코드가 붙는 자리

- `SITE`(`src/core/site.ts`): 바닥 높이, 충돌, 고르기, 가까운 길, 건물 정보, 동네 이름, 프리셋. `null`이면 옛 도시다.
- `buildings/index.ts`의 `buildTileBuildings(input, level)`: 워커에서 부르는 순수 함수. 재질은 `buildings/material.ts`.
- `store.setSolids(list)`: 타일에 묶이지 않는 덩어리(타워, 아크)의 충돌과 이름.

## 실패와 복구

- 색인을 못 받으면(404 제외) 부팅 오류 화면이 뜬다.
- 타일 하나를 못 받으면 120프레임, 600프레임 뒤에 다시 부르고, 그래도 안 되면 그 자리를 비운다.
- 워커가 죽으면 두 번까지 다시 띄운다. 맡았던 타일은 실패로 세어 다시 부른다.
- WebGL 컨텍스트 복구: 지오메트리와 유니폼뿐이라 three가 다시 올린다. 한 번만 그려 두는 렌더 타깃이 없다.

## 카메라와 HUD

`src/ux/`가 `SITE`를 읽어 같은 카메라와 패널을 새 세계에 맞춘다. 새 세계에서만 쓰는 것은 `src/ux/world/`에 있고 UI 청크 뒤에 따로 받는다.

- 한계: 물러날 수 있는 거리는 `SITE.maxDistance`, 갈 수 있는 자리는 `SITE.bounds`에 그 거리의 0.6배를 더한 사각형이다. 바닥은 땅 위 1.5 m다. `?pose=`도 같은 거리까지 받는다. 타일이 시범 영역만 있을 때는 `src/ux/siteLimits.ts`가 끊긴 가장자리가 보이지 않게 더 좁게 묶고, 넓은 타일이 들어오면 저절로 풀린다.
- 비행: 5 km를 넘으면 `farFlight`가 더 높이 올라가고 더 오래 걸리게 한다. 짧은 비행도 지나는 길의 가장 높은 지붕을 넘는다.
- 이름: `v0/places.json`의 경계로 구와 동을 찾는다. 카메라 높이 약 2,500 m 위에서는 구, 아래에서는 동, 260 m 아래에서는 머리글에 길 이름까지 보인다.
- 프리셋: `src/world/views.ts`. 숫자 키 1~9다.
- 출처: `src/world/credit.ts`가 표기를 띄우고 `src/ux/world/credits.ts`가 누르면 열리는 목록을 붙인다. 에셋을 더하면 `CREDITS`에도 적는다(`tests/ux-world.test.ts`가 `LICENSES.md`와 맞춰 본다).
