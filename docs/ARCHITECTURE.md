# Architecture

## Module contract

Every feature lives in its own folder under `src/` and exposes from `index.ts` (types in `src/core/types.ts`):

```ts
import type { Ctx, CityModuleInstance } from '../core/types';

export function init(ctx: Ctx): CityModuleInstance {
  /* build objects, add to ctx.scene */ return { update(dt, elapsed) {}, dispose() {} };
}
```

A module may also export `prepare(layout, quality)`: pure work that main starts while boot waits for the city worker (infra uses it).

`src/main.ts` calls `init` in this order: **lighting → terrain → buildings → infra → neon → atmosphere**, and each frame runs
`ux.beforeUpdate` (camera rig) → every module's `update` in the same order → `ux.afterUpdate` (HUD) → `ctx.render()`.
`src/ux/` is not in the module list: main drives it directly (`createLoader()` for boot stages, `initUx(ctx)` for the
camera rig and HUD), so feature PRs never need to edit `src/main.ts`.

## Shared context (`ctx`)

| key                                      | meaning                                                                                                                           |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `scene, camera, renderer, controls, gui` | three.js objects; `gui` is lil-gui with `?debug`, otherwise a chainable no-op stand-in (add your folder, never read values back)  |
| `CITY, LAYOUT`                           | constants and the deterministic layout from `src/city/layout.ts` (read only)                                                      |
| `env`                                    | shared environment state, one owner per field (table below)                                                                       |
| `buildings`                              | `BuildingsApi` published by buildings during its init; undefined before that                                                      |
| `infra`                                  | `InfraApi` published by infra during its init (drawn highway curves, optional `railTracks` and `fountainNozzles`); else undefined |
| `render()`                               | default `renderer.render`; atmosphere replaces with the post-processing composer                                                  |
| `requestShadowUpdate()`                  | ask for a shadow map redraw; never set `shadowMap.needsUpdate` directly                                                           |
| `onResize(fn)`                           | register `(w, h) => {}`                                                                                                           |
| `onQuality(fn)`                          | register `(quality) => {}` for runtime `env.quality` changes; returns the unsubscribe function                                    |

### `ctx.env` fields and owners

Only the owner writes a field; everyone else reads it. Types and comments live in `src/core/types.ts`.

| field                          | owner      | meaning                                                                                                                                      |
| ------------------------------ | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `timeOfDay`                    | lighting\* | 0..1, 0 = midnight, 0.5 = noon. Initial value from `?time`                                                                                   |
| `timeLocked`                   | ux (main)  | true when `?time=` was given; lighting must not advance `timeOfDay`                                                                          |
| `quality`                      | ux (main)  | `'high' \| 'medium' \| 'low'` (user, may change) or `'ci'` (CI, fixed)                                                                       |
| `sunDirection`, `sunElevation` | lighting   | unit vector toward the sun, and its y                                                                                                        |
| `dayFactor`, `nightFactor`     | lighting   | 0..1 smooth blend, sum to 1                                                                                                                  |
| `lampsOn`                      | lighting   | 0 day .. 1 from sunset (sun below 0.4) through night; heritage washes in buildings read it                                                   |
| `horizonColor`, `skyColor`     | lighting   | sky colors (palette)                                                                                                                         |
| `horizonAntiColor`             | lighting   | horizon away from the sun (optional; set in lighting init)                                                                                   |
| `fillFactor`, `fillColor`      | lighting   | shadow fill: weight 0..1 (night and late sunset) and its linear color                                                                        |
| `skyFill`                      | lighting   | day sky fill for shade, linear; consumers multiply by albedo                                                                                 |
| `surfaceFill`                  | lighting   | `skyFill` plus the dusk sky light; ground, trees, roads and facades multiply it by albedo (signs read `skyFill`, which tells them it is day) |
| `neonGain`                     | lighting   | sign brightness multiplier: night 1.0, sunset 0.7, day 0.3                                                                                   |
| `windowLitRatio`               | lighting   | city-wide lit window ratio; buildings applies per-district factors                                                                           |
| `rain`                         | atmosphere | 0..1 rain intensity this frame, eased toward `rainTarget`                                                                                    |
| `rainTarget`                   | ux         | 0..1 rain the user picked (weather buttons). Initial value from `?rain`                                                                      |
| `clear`                        | lighting   | 0 overcast .. 1 clear, eased toward `clearTarget`; read by lighting and atmosphere (`paletteAt(t, clear)`), terrain (ridge fog, far haze)    |
| `clearTarget`                  | ux         | 0 or 1 from the weather buttons (맑음 / 흐림 / 비). Initial value from `?weather`                                                            |
| `wetness`                      | atmosphere | 0..1 surface wetness (road roughness, reflection decals)                                                                                     |
| `fogColor`, `fogDensity`       | atmosphere | final FogExp2 color / density this frame (palette base × rain)                                                                               |
| `powerOn`                      | ux         | 0..1 boot fade-in; lighting multiplies exposure, neon lights up by zone                                                                      |
| `selectedBuilding`             | ux         | picked building id or null; neon draws the highlight                                                                                         |

\* Exception: while `timeLocked` is true, ux writes `timeOfDay` from the timeline scrubber. Lighting does not
advance `timeOfDay` while locked, so the two never write it in the same frame.

Colors and tuning numbers come from `src/core/palette.ts` (`paletteAt(t)`, `NEON`, `WINDOW_LIT`, `MATERIAL`, …);
do not hard-code hex values in modules. Emissive materials use `applyEmissiveFog` from `src/core/shaders/emissiveFog.ts`.

### Renderer and scene state owned by lighting

Besides its `env` fields, lighting owns a few pieces of shared renderer / scene state. Others read them, never write them.

| state                                                      | meaning                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scene.environment`                                        | PMREM environment map (teal dome + neon panel band), baked once per palette key at init (5 bakes: night, dawn, day, sunset, clear day). `MeshStandardMaterial`s get it free                                                                                                 |
| `scene.environmentIntensity`                               | palette `envMapIntensity` (night 0.6, day 1.0, clear day 1.2)                                                                                                                                                                                                               |
| `renderer.toneMappingExposure`                             | palette `toneMappingExposure × env.powerOn`                                                                                                                                                                                                                                 |
| `renderer.shadowMap` (`type`, `autoUpdate`, `needsUpdate`) | `autoUpdate = false`; lighting sets `needsUpdate` when the shadow frustum moves or the sun moves ≥ 0.5° (≤ 1 Hz). Others set `castShadow` / `receiveShadow` on meshes and ask for a redraw only through `ctx.requestShadowUpdate()` (lighting skips it without sun shadows) |

The only moon disc is drawn by lighting's sky dome; atmosphere draws stars (and clouds) over it.

## URL query hooks

Parsed by `parseQuery` in `src/core/query.ts` (pure, unit tested) and applied by `src/main.ts`. Camera presets and limits live in `src/core/cameraPoses.ts` (re-exported by `query.ts`).
They exist for deterministic screenshots, e2e tests and debugging.

| param          | effect                                                                                                                                                                       |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `?time=0..1`   | initial `env.timeOfDay` and sets `env.timeLocked = true` (cycle paused)                                                                                                      |
| `?cam=name`    | camera preset from `CAMERA_PRESETS`: skyline (start view), banpo, street, yeouido, namsan, teheran, seongsu, jamsil, hongdae, bugak, overview, topdown; alias core = yeouido |
| `?rain=0..1`   | initial `env.rain` and `env.rainTarget`                                                                                                                                      |
| `?weather=`    | `clear`, `overcast` (default) or `rain`: initial `clear` and rain; `?rain` overrides the rain amount                                                                         |
| `?nogui`       | keeps lil-gui off even with `?debug` (the HUD stays; use `?hud=0` for that)                                                                                                  |
| `?screen=0..3` | pins the media screens to one scene (0 product, 1 abstract, 2 festival, 3 information)                                                                                       |
| `?quality=ci`  | software-GL test tier for CI e2e: see below; `high\|medium\|low` pick a user tier                                                                                            |

Numbers are clamped to 0..1; invalid values are ignored.

`src/ux/query.ts` (`parseUxQuery`, applied by `src/ux/index.ts`) adds ux-only hooks:

| param                        | effect                                                                         |
| ---------------------------- | ------------------------------------------------------------------------------ |
| `?pose=px,py,pz,tx,ty,tz`    | initial camera position and target; wins over `?cam` and `?preset` (see below) |
| `?preset=1..8`               | rig preset (number keys)                                                       |
| `?district=id`               | starts at that district's view (`LAYOUT.districts` ids)                        |
| `?hud=0`, `?stats`, `?debug` | hide the HUD, show the perf overlay and `window.__hangang`, show lil-gui       |
| `?debug&nan`                 | marks NaN / Inf pixels of the HDR target                                       |

`?pose=` is used only with 6 finite numbers whose distance is within `CAMERA_LIMITS`
(20..maxDistance m). It then goes through `safePose` (outside buildings, above ground, within
`maxPolarAngle`, so keep the target below the camera for an exact pose) and is dropped if that
pulls it out of the distance limits. Like `?cam`, it disables the intro dolly and idle cinematic.

`env.quality === 'ci'` is the CI tier (SwiftShader renders the full city at a few fps). Quality
branches are owned by perf and stay minimal: DPR 0.5 and no MSAA (ux/main), no shadow map and one
lazy 64 px PMREM bake (lighting), no post chain, rain, clouds or searchlights (atmosphere; fog and
stars stay), flat river water without noise normals and no greenbelt (terrain), no LOD0 (buildings), no
bridge detail (infra), no pedestrians or site robots (neon). All e2e specs use it through
`app()` in `tests/e2e/helpers.ts`, except one full-quality budget check in `perf.spec.ts`
(overview at noon, shadow pass included).

## Test hook: `window.__city`

`src/main.ts` sets `window.__city` (`ready`, `frames`, `powered`, `ui`, `cpu`, `lod0Pending`) at the end of every frame (the type lives in `src/global.d.ts`, which both tsconfigs include).
The Playwright e2e tests (`tests/e2e/`) and the screenshot script (`scripts/screenshot.ts`, `npm run shots`)
wait on it before asserting or capturing. Keep it in place.

## Coordinates and layout

Y up, ground at `y = 0`, 1 unit = 1 m, north = -Z, east = +X. The map spans `[-2200, 2200]` on X and `[-1300, 1300]` on Z (`CITY.extentX = 4400`, `extentZ = 2600`). That extent sizes the camera, fog, clouds and the neon budget. The content reaches past it (north of the river to about z -1760), so code that must cover every building, road or block (chunk grids, culling) reads `LAYOUT.bounds` (`minX/maxX/minZ/maxZ`, footprints included) instead. The pre-extension edge `CORE_HALF_X = 2000` still anchors the old zones: `zoneAt` clamps points past it to it (lots already reached x -2087 and 2268), and seeded river sweeps (`riverSweep`) visit the old range first, so widening the map does not reshuffle the old city. Only the edge zones south of the river use the new strips: `botanic`, `magok`, `gangseo` (x < -2120), and `gangdong` takes the east strip (x > 2000). Their blocks and roads stop at the map edge and their heights fade toward it (`edgeFactor`). `LAYOUT.blocks` lists the built blocks first, then blocks that have lots but no buildings with `open: true` (open ground: parks, plazas, green); code that needs buildings skips those. The band between the old map edge and the edge strips is also left as `open` blocks (`generator/seam.ts`, 50 m rows, at most 120 m wide) with trees, a linear park for terrain and buildings to paint.
`rotY` / `gridAngle` follow three.js `rotation.y`; `w` is the local X extent and `d` the local Z extent.

`LAYOUT` is published once at boot: `src/boot.ts` (the entry in `index.html`) generates it in the city worker (`src/city/loadLayout.ts`, main-thread fallback), while the app chunks (`src/main.ts` and its imports) are evaluated in parallel, then calls `setLayout` and `start()`. It is `undefined` until then, so no module may read it while it is evaluated (`tests/layout-import.test.ts`); derive layout constants on first use. Unit tests publish it in `tests/setup-layout-vitest.ts` (generated once by `tests/global-layout.ts`), Playwright specs in `tests/setup-layout.ts` (no vitest imports). The layout must stay plain data (no class instances or functions) so the worker's structured clone keeps it intact (`tests/load-layout.test.ts`).

`src/city/` is the single source of truth (data types in `src/city/types.ts`, all re-exported by `src/city/layout.ts`):

| data                | what                                                                                                                                    |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `LAYOUT.districts`  | zone outlines; `zoneAt` / `districtAt` classify (riverside band first, then definition order), each zone with its own rotated road grid |
| `LAYOUT.river`      | 한강 control points (x increasing), width and park width per point, 샛강, water y -4                                                    |
| `LAYOUT.bridges`    | the real 한강 bridges: abutments `a/b`, approach landings `landA/landB`, deck heights                                                   |
| `LAYOUT.highways`   | Catmull-Rom control points (`highwayCurve`), pillars, no-build corridor                                                                 |
| `LAYOUT.ridges`     | 3 far ridge rings (`ridgeHeight`, `ridgePoint`)                                                                                         |
| `LAYOUT.roads`      | straight segments in any direction (`a`, `b`, `width`, `kind`)                                                                          |
| `LAYOUT.buildings`  | `BuildingSpec`: footprint, `rotY`, `baseY`, archetype, `tiers` (setbacks), tags                                                         |
| `LAYOUT.landmarks`  | named places with a position and height; `src/buildings/landmarks.ts` and `landmarkForms/` draw most of them                            |
| `LAYOUT.namedRoads` | 세종대로, 종로, 테헤란로 and the other named arterials                                                                                  |
| `LAYOUT.skyLanes`   | flying traffic loops and the river lane                                                                                                 |
| `LAYOUT.slots`      | street prop slots (street lights, trees, sign poles, 포장마차, bus stops, stair lamps)                                                  |

Pure queries: `terrainHeight`, `surfaceHeight`, `riverSignedDistance`, `buildingsInAabb`, `buildingContaining`,
`raycastBuildings`, `buildingFaces`, `deckHeightAt`. Never place objects with hard-coded coordinates that bypass them.

Files: `generate.ts` wires the generator steps (`generateLayout`, `makeRidges`), and `src/city/generator/` holds one step per file
(`roads`, `lots` with `lotBook` / `lotGrid` / `singleLots`, `drafts`, `heightRules`, `specs`, `slots`, `skyLanes`, `landmarks`; shared
ground rules in `ground.ts`, tower clusters in `megaPlan.ts`). Only `generate.ts` imports `generator/`; tests import its re-exports, and
neither may enter the first-load graph (`tests/first-load-graph.test.ts`). `river.ts` is the 한강 and 샛강, `mountains.ts` the ranges and
`terrainHeight` (re-exported by `river.ts`). Generator output is pinned by the snapshot in `tests/layout.test.ts`: a refactor keeps it, and
a layout change updates it on purpose. Comments are short Korean notes on units, constraints and traps only.

## Ownership

| folder            | owner                                                                                                                      |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `src/city/`       | the layout: zones, river, bridges, highways, roads, buildings, slots, pure queries (2 reviewers)                           |
| `src/lighting/`   | sky, sun/moon, hemisphere, shadows, exposure, environment map; also `src/core/palette.ts`                                  |
| `src/terrain/`    | ground heightfield, river water, embankments and parks, the greenbelt past the map edge, far ridges and their beacons      |
| `src/buildings/`  | roads, sidewalks, stairs, building geometry, window shader, rooftop/facade props, trees, LOD                               |
| `src/infra/`      | elevated highway decks, pillars, ramps, sound walls, the Han bridges, maglev stations                                      |
| `src/neon/`       | signs, screens, holograms, halos, street lights, reflections, traffic, pedestrians, robots, drones, PointLights, selection |
| `src/atmosphere/` | fog chunks, rain, clouds, stars, searchlights, post-processing; `src/core/shaders/emissiveFog.ts`                          |
| `src/ux/`         | loader, camera rig, HUD, favicon, `?stats`; boot/loop in `src/main.ts`, `scripts/`, `tests/e2e/`                           |

### Environment folders (lighting, terrain, atmosphere)

- `index.ts` only wires `init/update/dispose`; stateful pieces are `createX(ctx, …)` factories returning `{ update, dispose }` (`lighting/sunShadow.ts`, `atmosphere/fogDriver.ts`, `atmosphere/bloom.ts`, `atmosphere/post.ts`).
- Pure math lives in side-effect-free files tested in `tests/`: `lighting/sun.ts` (sun, moon, fill), `lighting/shadowPolicy.ts`; `atmosphere/fog.ts`, `weather.ts`, `searchlightPath.ts`, `tiers.ts` (quality knobs), `time.ts` (shader time wraps); `terrain/shape.ts`, `groundColor.ts`, `forest.ts`.
- Geometry builders are separate from materials: `terrain/ground.ts` and `channel.ts` (built in the city worker), `waterGeometry.ts` next to `water.ts` (material and GLSL). Shader strings sit with their material or in their own file (`atmosphere/finalPass.ts`, `fogChunks.ts`, `lighting/horizonGlsl.ts`).
- Scalar helpers come from `src/city/math.ts` (`clamp`, `smoothstep`); do not redefine them. The two `setSrgb` helpers differ on purpose: lighting scales after the sRGB decode, atmosphere (`fogDriver.ts`) before it.

### `src/neon/` files

- `index.ts` is a shell in the app chunk: it starts the download of `neonCore.ts` (the boot chunk that wires `init/update/dispose`). `instances.ts` turns the placement into halo, reflection, light and cable lists.
- Placement is pure and seeded: `placement.ts` (`placeSigns`) assembles `wallSigns.ts`, `towerSigns.ts`, `banners.ts` and `budget.ts` on top of `signBase.ts` (types, face fit, collision volumes, reservation), `districtRules.ts` and `roadIndex.ts`. `placement.ts` re-exports the names tests use. Street props come from `streetPlan.ts`, bulb strings from `strings.ts`, lanes and vehicles from `lanes.ts`.
- Sign walls are a lazy chunk (`signWalls.ts`, skipped at `ci`) that fills what `placeSigns` left bare. `signWallPlan.ts` covers one `SignWall` (origin, normal, size, floor height, seed) and knows nothing of the layout, so other worlds can reuse it; `signWallCity.ts` turns layout faces into walls in time slices and groups the result into 400 m chunks with bounding spheres, drawn within 700 m (casings and wall glow within 260 m). It has its own 2048 px atlas (`signWallCatalog.ts`, `signWallArt.ts`) and reuses the flat sign and glow programs.
- Ground traffic obeys junction signals: `signals.ts` (lazy, time-sliced after the first frame) groups crossings into junctions with phases, spreads the offsets on long avenues so cars keep moving somewhere, plans one leader trajectory per lane (at most one short platoon per 80 s cycle, followers shifted in time and distance; the kerb lane from `serviceLane` stays empty for robots), and packs them into the texture `schedU` in `glsl.ts` reads (CPU mirror in `vehicleLod.ts`). Turning cars (`turns.ts`) get their own prebuilt path (lane, arc, lane) appended to `plan.paths` and only fill gaps the straight cars leave; `leader.ts` holds the trajectory maths. Pedestrian windows come from the same plan (`crossingWindows`).
- Pedestrians and robots: `walkers.ts` plans both (`streetLife.worker.ts` runs it off the main thread, `streetLifeData.ts` hands the result over), `pedestrians.ts` picks and draws them, and `robotsBig.ts`, `robotsDistrict.ts` and `robotsSite.ts` add the large, district and work-site robots. Traffic signals, pedestrians, drones, sky holograms and station signs are lazy chunks. The street-life worker starts at the first frame: earlier delays that frame, later leaves the street empty after power-on.
- People share one draw call for bodies and one for far plates. `peopleSewing.ts` cuts cloth around a body mesh, `peopleOutfits.ts` lists the outfits (order = `OUTFIT_NAMES` in `peopleLook.ts`, which picks one per district), `peopleBodies.ts` packs every outfit and LOD into a vertex texture, and `peopleMaterial.ts` poses it. The body mesh (`public/assets/life/people.bin`, baked by `scripts/life/people.ts`) loads after the first frame; `low` and failed downloads use the plain body from code.
- Robot bodies come from `robotBodies.ts`, with human-size figures in `robotFigures.ts` and wall/air ones in `robotAirBodies.ts` (placed by `robotsAir.ts`). `Builder.soften()` joins the normals of gentle folds; the robot shader reads those normals through a varying because the mesh has no `normal` attribute.
- GPU builders (`signs.ts`, `screens.ts`, `street.ts`, `traffic.ts`, `fountain.ts`, `paint.ts`, `selection.ts`) share uniforms and GLSL chunks from `glsl.ts`. Halos, holograms, reflections, vehicle lights, fountains and wall paint share one program in `glow.ts`, and only their uniforms may differ.
- Refactors must keep placement output identical: same seeds, rng calls in the same order, same float expressions.

### File layout: buildings and infra

- `index.ts` only wires `init/update/dispose`. buildings: `chunks.ts` collects specs per chunk, `chunkLod.ts` owns the LOD1/2 meshes and time-sliced LOD0 jobs; infra: `build.ts` runs the pure builders, `index.ts` turns `InfraParts` into meshes.
- Geometry emitters are pure (write into `GeoBuilder` / `MeshData`, no THREE objects) and grouped by what they draw: buildings `archetypes.ts` (assembly, face API), `facade.ts` (walls), `towerProps.ts`, `roofs.ts`, `lowRise.ts`, `industrial.ts`, `landmarks.ts`, `gyeongbok.ts`; infra `highwayPath.ts` (path math) apart from `highways.ts` (meshes), and one `bridge*.ts` per structure kind.
- Materials and GLSL live apart from geometry: `facadeMaterial.ts` + `facadeGlsl.ts`, `wetSurface.ts`. Colors come from `colors.ts`, tuning numbers from `params.ts` / `profile.ts`.
- Types shared inside a folder go in a small file (`bld.ts`, `parts.ts`); a moved export stays importable from its old path when another folder or an open branch uses it.

## CI and deployment

| workflow                         | trigger                                                   | what it does                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.github/workflows/ci.yml`       | pull_request, push to main, dispatch                      | `static` (format, typecheck, build, size, lint) and `unit` (vitest, 3 shards) run side by side; `check` passes only if all of them did. A PR that only touches `docs/` or root `*.md` runs the format check alone. `smoke` (`tests/e2e/smoke.spec.ts` and `world-boot.spec.ts`, 4 shards) runs on main, or on a branch dispatched with `smoke=true`. A newer commit on the same PR or on main cancels the run in progress; Pages deploys a green main head |
| `.github/workflows/e2e-full.yml` | dispatch (manual only)                                    | the full Playwright suite (ux, overlays, perf budget, smoke), 2 shards                                                                                                                                                                                                                                                                                                                                                                                     |
| `.github/workflows/autofix.yml`  | pull_request (same-repo only)                             | `eslint --fix` and `prettier --write` on the files that differ from the base branch (on everything if the lint, format or package setup changed); if anything changed, commits `style: 린트 및 포맷 자동 수정` as github-actions[bot], pushes to the PR branch and dispatches `ci.yml` for it (GITHUB_TOKEN pushes do not trigger CI)                                                                                                                      |
| `.github/workflows/pages.yml`    | CI succeeded on a push to main (`workflow_run`), dispatch | deploys only if the tested commit is still main's head (a failing newest commit pauses deploys), builds it with `BASE_PATH=/<repository name>/` and deploys `dist/`; dispatch only from main                                                                                                                                                                                                                                                               |

Local e2e, `npm run shots` and `npm run perf` each serve `dist/` on a per-worktree port
(`localPort` in `tests/e2e/helpers.ts`, 4200–4979, never reusing a running server). If two worktrees
hash to the same port the server fails to start: set `E2E_PORT`, `SHOTS_PORT` or `PERF_PORT`.

`vite.config.ts` uses `base: process.env.BASE_PATH ?? './'`, so dev, preview, e2e and screenshots run with a relative base.

## Failure and recovery

- Entry script not loaded: an inline script in `index.html` shows the boot error and a reload hint.
- Analytics chunk blocked: `controls.ts` loads it with its own `import()`, so the panel and timeline still appear; only the analytics switch stays hidden.
- Lazy neon chunk not loaded: the city runs without that part.
- River park chunk (`infra/riverPark.ts`) not loaded: the bank stays plain grass, without paths, kiosks and lamps. Lazy chunks that import its plan (street furniture detail and skyworks, station signs, the main-thread fallback for street life) are skipped too. `infra/parkLoader.ts` builds it after the first frame and raises it from the ground if it arrives late.
- WebGL context restored: lighting bakes the environment maps again and redraws the shadow map. three does not bring back render targets that are drawn only once, so a new one needs the same handling.

## ux folder layout

- `src/ux/index.ts` wires the rig, HUD, perf and the lazy UI chunk (`ui.ts`); pure decisions sit in tested functions (`startPose` in `presets.ts`, `QualityController` in `quality.ts`, `cardInfo.ts`), `?stats` hooks in `statsHooks.ts`.
- The camera rig keeps modes and input events in `cameraRig.ts`; self-contained parts are factories next to it: `rigPicker.ts` (pointer rays, picking), `rigZoom.ts` (cursor-anchored log zoom), `rigWheel.ts` (wheel and Safari pinch), `rigCinematic.ts`, `rigKeys.ts` (move keys).
- The control panel (`controls.ts`) wires sections from `panelWeather.ts`, `panelTimeline.ts`, `panelChips.ts`, `panelQuality.ts`; listeners go through `listen()` in `dom.ts`, which collects their removal for `dispose()`.
- `src/main.ts` keeps `boot()` as the stage sequence; renderer, view, initial env, warm-up and the frame loop are named functions beside it. `scripts/cli.ts` holds what `shots` and `perf` share (argument parsing, label, build, preview server).
