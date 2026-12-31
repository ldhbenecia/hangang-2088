# 재질 라이브러리

사진 질감으로 바닥과 벽의 결을 준다. 코드는 `src/materials/`, 굽는 스크립트는 `scripts/assets/materials.ts`(`npm run assets`), 출처는 `public/assets/LICENSES.md`다.

## 약속

- 질감은 **바탕색에 곱하는 값**이다. 밝기와 색조의 평균이 1이라 멀리서나 질감이 없을 때(`low`, `ci`, 받기 전, 받기 실패)는 바탕색 그대로다. 사진의 실제 평균색이 필요하면 `FLOOR_BAKED`, `WALL_BAKED`의 `color`(선형, 셰이더에서는 `FLOOR_COLOR[]`, `WALL_COLOR[]`)를 바탕색으로 쓴다.
- 층 번호는 `src/materials/layers.ts`의 `FLOOR`, `WALL`이다. 자료에 저장되는 값이라 순서를 바꾸지 않고 끝에만 더한다.
- 좌표는 m 단위 `vec2`다. 바닥은 `xz`, 벽은 `(벽을 따라간 거리, -높이)`를 넘긴다.
- 반복 주기는 1, 2, 4 m이고 큰 얼룩은 64 m다. 모두 512의 약수라 512 m 타일 안의 좌표를 그대로 넘겨도 타일 사이에 이음매가 없다.
- `layers.ts`, `glsl.ts`는 three를 가져오지 않는다. 기본 화면의 첫 묶음에는 바닥 쪽(`floor.ts`, `floorGlsl.ts`)만 들어가므로, 거기서 벽 파일이나 `layers.ts`를 가져오지 않는다.

## 층 번호

자료에 저장되므로 바꾸지 않는다.

| 번호 | 바닥 `FLOOR`                 | 벽 `WALL`                                |
| ---- | ---------------------------- | ---------------------------------------- |
| 0    | `asphaltNew` 검은 아스팔트   | `oldBrick` 낡은 벽돌                     |
| 1    | `asphaltOld` 갈라진 아스팔트 | `brownBrick` 짙은 벽돌                   |
| 2    | `paverA` 작은 블록           | `plaster` 벗겨지고 덧칠한 미장           |
| 3    | `paverB` 헤링본 블록         | `tile` 세로 타일                         |
| 4    | `granite` 화강석 판석        | `concrete` 얼룩진 콘크리트               |
| 5    | `curb` 연석                  | `corrugated` 골진 강판                   |
| 6    | `concrete` 콘크리트          | `rust` 녹슨 철                           |
| 7    | `soil` 흙                    | `paintedRust` 녹이 번진 칠               |
| 8    | `grass` 잔디                 | `metalPanel` 금속 패널                   |
| 9    | `grating` 금속 격자          | `composite` 탄소·세라믹 구조재           |
| 10   | `deckPlate` 덱 철판          | `machinery` 설비 외피(판, 리벳, 환기 살) |
| 11   | `deckCeramic` 덱 세라믹      | `blackGlass` 검은 유리                   |

발광선은 질감에 없다. 멀리서 끊기지 않게 셰이더 선으로 그린다(`src/buildings/wetSurface.ts`의 유도선).

## 쓰는 법

```ts
const floor = createMaterialLibrary({
  renderer: ctx.renderer,
  set: 'floor',
  quality: ctx.env.quality,
  onQuality: ctx.onQuality,
  wanted: () => ctx.camera.position.y < 150, // 선택. 거짓인 동안은 받지 않는다
});
material.onBeforeCompile = (shader) => {
  bindMaterial('floor', floor.uniforms, shader.uniforms); // 여러 재질이 같은 유니폼을 나눠 쓴다
  // 조각 셰이더 전역에 materialGlsl('floor')를 넣는다
};
floor.update(dt); // 매 프레임
floor.progress(); // { loaded, total }: 진행 표시용
floor.dispose();
```

```glsl
vec2 dx = dFdx(p), dy = dFdy(p); // 분기 밖에서 구한다
FloorSurface s = floorSurface(layer, p, dx, dy);
diffuseColor.rgb *= s.tint;
roughnessFactor = clamp(roughnessFactor + s.rough, 0.04, 1.0);
// 바닥: 기울기를 월드 xz에 더한다. 벽: 벽 방향 T와 위쪽 U로 N + T * s.slope.x - U * s.slope.y
normal = normalize(normal + (viewMatrix * vec4(s.slope.x, 0.0, s.slope.y, 0.0)).xyz);
```

라이브러리를 늦게 불러오면 `createMaterialUniforms()`(`uniforms.ts`)로 유니폼을 먼저 만들어 재질에 잇고, 나중에 `uniforms` 옵션으로 넘긴다(`src/buildings/index.ts`).

묶음마다 라이브러리는 하나만 만들어 나눠 쓴다(만들 때마다 GPU 자리를 따로 잡는다). 벽은 `wallSurface`, `WallSurface`, `uWall…`이다.

## 자료 형식

- `<묶음>-<층>-<px>.webp`(바닥은 `high` 1024, `medium` 512, 벽은 512, 256): 흑백 2×2칸. 밝기(평균의 0~3배), 노멀 x, 노멀 y, 거칠기. 워커에서 풀어 RGBA 한 층으로 합친다. 색 채널이 다른 값을 섞어 담으면 webp의 색 압축이 값을 번지게 해서 흑백으로 나눴다.
- `<묶음>-hue.webp`: 층마다 256², 평균색에 대한 색조(0~2배).
- GPU에서는 묶음마다 배열 텍스처 두 장이다. 바닥 12층은 `high` 68.0 MB, `medium` 20.0 MB다(`__hangang.memory()`로 잰 증가분). 벽 12층은 계산으로 20 MB, 8 MB다. 두 묶음을 합쳐 `high` 100 MB, `medium` 30 MB가 상한이다.

## 층을 더할 때

`layers.ts`의 목록 끝과 `scripts/assets/materials.ts`의 `SOURCES`에 넣고 `npm run assets`를 돌린 뒤 `LICENSES.md`에 적는다. CC0 원본만 쓰고, 원본에 없는 표면은 `scripts/assets/procedural.ts`에서 높이맵으로 그린다.

## 벽 설비 모델

실외기, 분전함, 덕트 부속, 카메라는 `public/assets/models/walls.bin` 한 파일이고 형식은 `src/materials/props.ts`다. `npm run assets:props`로 굽는다. 새 세계의 `near` 조각에만 쓴다.

- 전원이 켜진 뒤 `high`와 `medium`에서만 받는다. 타일 워커는 자리만 `TileBuildingsMesh.props`에 적고, `src/world/buildings/props.ts`가 인스턴스로 그린다. 45 m(`medium`은 28 m) 안은 모델, 그 밖과 받기 전은 상자다. 벽 메시에 합치면 삼각형과 메모리가 다섯 배가 된다.
- 벽에 거는 함수는 `src/world/buildings/edge.ts`의 `hang()`이다.
- 모델을 더할 때는 `PROPS`의 끝에 넣고 `scripts/assets/props.ts`의 `SPECS`에, 먼 상자는 `props.ts`의 `PROXIES`에 적는다.

## 가까운 발광면의 빛 받기

새 세계의 간판, 가게, 화면은 실제 광원이 아니다. `src/lighting/spill.ts`가 이들이 둘레에 뿌리는 빛을 카메라 둘레 512 m의 격자(2 m 칸)에 모으고, 벽과 땅 재질이 읽는다. `src/world/index.ts`가 하나를 만들어 나눠 쓴다.

- 빛을 내는 쪽: `spill.set(이름, SpillSource[])`로 묶음을 통째로 넣고 `spill.remove(이름)`으로 뺀다. 좌표는 세계 m, 색은 선형이고 세기를 곱해 둔다. 폭 10 m쯤의 가게가 0.7이다. 움직이거나 깜박이는 것은 넣지 않는다(넣을 때마다 격자를 다시 만든다).
- 받는 쪽: 첫 컴파일 전에 `spill.light(재질, 'wall' | 'ground')`를 한 번 부른다. three의 표준 재질이면 된다. `'ground'`는 젖은 정도(`env.wetness`)와 거칠기에 따라 색이 보는 사람 쪽으로 길게 번진다.
- 세기는 `lampsOn × powerOn × neonGain`을 안에서 곱한다. 낮에는 0이라 읽지 않는다.
- 덱 밑면처럼 넓은 빛은 `src/world/future/`의 빛 지도가 맡는다. 두 곳에 같은 빛을 넣지 않는다.
