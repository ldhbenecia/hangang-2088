# 재질 라이브러리

사진 질감으로 바닥과 벽의 결을 준다. 코드는 `src/materials/`, 굽는 스크립트는 `scripts/assets/materials.ts`(`npm run assets`), 출처는 `public/assets/LICENSES.md`다.

## 약속

- 질감은 **바탕색에 곱하는 값**이다. 밝기와 색조의 평균이 1이라 멀리서나 질감이 없을 때(`low`, `ci`, 받기 전, 받기 실패)는 바탕색 그대로다. 사진의 실제 평균색이 필요하면 `BAKED[set][layer].color`(선형, 셰이더에서는 `FLOOR_COLOR[]`, `WALL_COLOR[]`)를 바탕색으로 쓴다.
- 층 번호는 `src/materials/layers.ts`의 `FLOOR`, `WALL`이다. 자료에 저장되는 값이라 순서를 바꾸지 않고 끝에만 더한다.
- 좌표는 m 단위 `vec2`다. 바닥은 `xz`, 벽은 `(벽을 따라간 거리, -높이)`를 넘긴다.
- 반복 주기는 1, 2, 4 m이고 큰 얼룩은 64 m다. 모두 512의 약수라 512 m 타일 안의 좌표를 그대로 넘겨도 타일 사이에 이음매가 없다.
- `layers.ts`, `glsl.ts`, `baked.ts`는 three를 가져오지 않는다.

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
  Object.assign(shader.uniforms, floor.uniforms); // 여러 재질이 같은 유니폼을 나눠 쓴다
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

묶음마다 라이브러리는 하나만 만들어 나눠 쓴다(만들 때마다 GPU 자리를 따로 잡는다). 벽은 `wallSurface`, `WallSurface`, `uWall…`이다.

## 자료 형식

- `<묶음>-<층>-1024.webp`(`high`), `-512.webp`(`medium`): 흑백 2×2칸. 밝기(평균의 0~3배), 노멀 x, 노멀 y, 거칠기. 워커에서 풀어 RGBA 한 층으로 합친다. 색 채널이 다른 값을 섞어 담으면 webp의 색 압축이 값을 번지게 해서 흑백으로 나눴다.
- `<묶음>-hue.webp`: 층마다 256², 평균색에 대한 색조(0~2배).
- GPU에서는 묶음마다 배열 텍스처 두 장이다. 계산한 크기는 층마다 `high` 5.3 MB, `medium` 1.3 MB에 색조 0.35 MB다(바닥 9층: 51 MB, 15 MB).

## 층을 더할 때

`layers.ts`의 목록 끝과 `scripts/assets/materials.ts`의 `SOURCES`에 넣고 `npm run assets`를 돌린 뒤 `LICENSES.md`에 적는다. CC0 원본만 쓴다.
