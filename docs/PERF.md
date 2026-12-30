# Performance

Budgets, how to measure them, and the rules that keep the city inside them. The table of targets and
ceilings is `docs/ART_DIRECTION.md` 11. Numbers here come from the command named next to them; a PR that
changes performance reports before / after from the same machine in its body and updates this file.

## How to measure

```sh
npm run perf -- <label>                  # real GPU (Metal ANGLE), builds first
npm run perf -- <label> --no-build --only=topdown
npm run perf -- <label> --quality=low    # ci, low, medium or high
npm run perf -- <label> --frames=60 --no-screen
npm run perf -- <label> --swiftshader    # software GL, slow
```

`scripts/perf.ts` serves `dist/` on its per-worktree port (`localPort`, `PERF_PORT` overrides) and opens
headless Chromium at 1600×900, device scale 2 (the app caps DPR at 1.5, so 2400×1350 pixels). For presets
1, 2, 6, 7, `overview` and `topdown` × time 0.0, 0.78, 0.5 (18 scenarios) it boots a fresh page with
`?stats`, waits for `__city.powered` and 60 warm-up frames, then reads:

| column             | source                                                                                                          |
| ------------------ | --------------------------------------------------------------------------------------------------------------- |
| frame ms, fps      | `requestAnimationFrame` intervals over 240 frames, vsync off (`--disable-gpu-vsync --disable-frame-rate-limit`) |
| calls, tris        | `renderer.info.render` over one whole frame (post passes included, `autoReset = false`)                         |
| programs, textures | `renderer.info.programs.length`, `info.memory.textures`                                                         |
| geo MB, tex MB     | `__hangang.memory()`: buffers and textures reachable from the scene graph                                       |
| update ms          | `__city.cpu`: moving average of each module's `update()`, summed                                                |
| boot stages        | `performance.mark('boot:<stage>')` from the loader; a stage includes its `nextFrame()` (two rAF)                |

Not counted: post-processing render targets, and textures that only live in an `onBeforeCompile` closure.
Results also go to `perf-results/<label>.json` (gitignored). fps above 60 only says how much headroom is
left. Frame and boot times move with machine load: compare only runs made back to back with main.

What a visitor feels is measured with vsync on, while dragging the camera. With vsync off the p95 is the GPU
queue filling up, not a late frame: on main 4c0cbaf, dragging for 8 s at 1728×1117 (DPR 2, app cap 1.5), six
views (topdown, overview, 홍대, 반포, 테헤란로, 여의도) have a p95 of 16.7–16.8 ms. Wait 14 s after
`__city.powered` before comparing frame times: until then late chunks still link shaders and upload buffers, and
one frame can take 0.4 s.

## Screen check: full quality, several times of day, while moving

Counts, fps and SwiftShader do not catch GPU-specific NaN: a shader `pow()` of a slightly negative base
once put NaN into the HDR target and bloom spread it over the screen, only on a real GPU at full quality.
So every `npm run perf` scenario also runs `scripts/screen.ts`: it downsamples the canvas to 64×36 on
every frame, 1 s at rest, during a short zoom, a W / S flight and an orbit drag, then 1 s at rest. A pixel
is black when R + G + B < 6.

| light               | at rest | moving |
| ------------------- | ------- | ------ |
| day 07–17 h         | 30 %    | 50 %   |
| dusk 05–07, 17–20 h | 50 %    | 70 %   |
| night               | 90 %    | 90 %   |

A frame over its limit, or darker than mean 2, makes the run exit with code 1; `--no-screen` skips the
check. At night only whole black frames fail, so a partial black block can pass. **Any change to shaders,
post-processing, lighting or materials needs a full-quality run on a real GPU before merging.**

## Current counts

Main a4ad4d8, Apple M4 (Metal ANGLE), tier high, `rain=0.35`, `npm run perf -- <label> --no-build
--no-screen --frames=30 --only=night|noon`. Two runs shared the GPU, so frame and boot times are left out.
Lazy chunks keep arriving after the first frame: a view left open longer draws a little more.

| scenario                  | calls | tris   | programs | textures | geo MB | tex MB |
| ------------------------- | ----- | ------ | -------- | -------- | ------ | ------ |
| 1 한강과 용산 · night     | 166   | 0.96 M | 44       | 42       | 100.5  | 128.3  |
| 1 한강과 용산 · noon      | 151   | 0.87 M | 42       | 40       | 98.7   | 122.3  |
| 2 여의도 상공 · night     | 111   | 0.73 M | 42       | 40       | 97.1   | 122.3  |
| 2 여의도 상공 · noon      | 107   | 0.72 M | 42       | 40       | 97.1   | 122.3  |
| 6 잠실 스카이라인 · night | 96    | 0.61 M | 42       | 38       | 102.1  | 122.3  |
| 6 잠실 스카이라인 · noon  | 101   | 0.68 M | 43       | 40       | 103.2  | 128.3  |
| 7 홍대 골목 · night       | 86    | 0.61 M | 42       | 38       | 104.1  | 122.3  |
| 7 홍대 골목 · noon        | 82    | 0.60 M | 42       | 38       | 103.8  | 122.3  |
| overview · night          | 182   | 0.86 M | 42       | 39       | 94.2   | 122.3  |
| overview · noon           | 174   | 0.80 M | 42       | 39       | 88.3   | 122.3  |
| topdown · night           | 184   | 0.81 M | 42       | 39       | 88.3   | 122.3  |
| topdown · noon            | 188   | 0.90 M | 42       | 39       | 96.8   | 122.3  |

Draw calls and triangles are inside their targets (220, 1.2 M). Programs sit at or just over the target of
42 (ceiling 50). Textures sit at the ceiling of 40, and preset 1 at night is over it.

The table is older than the trains, boats, fields, river park and extra robots. Main 4c0cbaf with `?stats` at
1600×900 (DPR 1), same machine:

| view                                         | calls | tris   | programs | textures |
| -------------------------------------------- | ----- | ------ | -------- | -------- |
| `?time=0.02&cam=overview` (night)            | 204   | 1.06 M | 44       | 44       |
| `?time=0.5&weather=clear&cam=hongdae` (noon) | 110   | 0.95 M | 45       | 43       |
| 한강공원 at dusk                             | 117   | 0.92 M | 45       | 45       |

Textures are over the budget of 40 in every view measured (42–45). A spot that is not a preset, the west tunnel
portal, draws 184 calls and 1.23 M triangles. `tests/` caps the infra triangles at 300,000; they are at
299,096.

The canvas buffer is 24.7 MB (no canvas MSAA). The e2e budget check (`tests/e2e/perf.spec.ts`) uses the same
views at the `ci` tier and one full-quality boot at topdown noon (snapshot c546911: topdown was the heaviest view,
and night had 2 more calls than noon but no shadow pass), with ceilings of 300 calls, 2 M triangles
and 50 programs.

## Shader programs

`renderer.info.programs` counts compiled programs. three makes a new one for every distinct combination of:

- shader source: every `ShaderMaterial` with its own GLSL string. Branch by attribute or uniform (type id,
  colour, blink phase) inside one shader instead of near-copies.
- `defines`: a define on some materials only doubles the program.
- `onBeforeCompile` patches: shared only with the same `customProgramCacheKey`.
- mesh kind: the same material on `InstancedMesh`, `Mesh` and `BatchedMesh` is a program each.
- geometry attributes: one material on a geometry with `normal` and on one without it is two programs. Geometries
  that share a material carry the same attributes.
- built-in material flags: vertexColors, map, alphaTest, side, transparent, fog, receiveShadow; castShadow
  adds a depth variant.
- render target: one material drawn to both the canvas and the HDR target compiles both variants.
- helpers that stay alive: a `PMREMGenerator` keeps its programs until disposed.

For a new look, in this order: reuse an existing material; add a uniform or a vertex attribute to an existing
shader; only then a new program, and the PR says why the first two do not work and reports the count.

**No knob may change a material's program variant at runtime.** Use intensity, visibility, instance counts,
distances or render-target sizes. Light counts stay fixed (lights fade to 0), `castShadow` stays fixed (the
sun shadow goes to `shadow.intensity = 0`), and hidden detail is compiled at boot. Toggling `castShadow`
stalls a frame for 0.6–1.3 s.

DOM that follows the camera (zone labels) has no `backdrop-filter`: the browser blurs the canvas behind every
label again on each move, and 5–42 % of frames came late while dragging at topdown. Fixed panels keep theirs.

Main turns `renderer.debug.checkShaderErrors` off for visitors, because reading the program log blocks the
driver for about 500 ms on first use. It stays on in dev, under automation and with `?debug`, so perf and e2e
runs include that cost.

## Textures

The count mixes two kinds. Module textures (sign atlas, vehicle paths, cloud noise, puddles, …) are reviewed by
count. Render targets and environment maps (bloom mips, HDR scene target, shadow map, five PMREM maps) are
reviewed by memory: at 2400×1350 the HDR target alone is about 37 MB. Bloom keeps 5 mips at high because fewer
would remove the wide glow around neon in fog.

## User quality tiers

`env.quality` is `'high' | 'medium' | 'low'` for visitors (owner ux, may change at runtime) plus `'ci'`
(SwiftShader tests, fixed; `docs/ARCHITECTURE.md`). Modules apply their knobs in `ctx.onQuality`, never by
polling.

**Selection** (`tierFromRenderer`, `src/ux/quality.ts`). Apple M* / NVIDIA / GeForce / RTX / Radeon RX / Radeon
Pro → high; Intel / Iris / UHD / other Radeon → medium; SwiftShader, llvmpipe, Mali, Adreno, PowerVR → low;
Safari's masked "Apple GPU" → high on a Mac, low on touch devices; unreadable → medium. A pick in the panel
(자동 / 상 / 중 / 하) or `?quality=` overrides it; the panel's pick is stored under `hangang.quality`.

**Controller** (`QualityController`, automatic mode only). Median frame time over 2 s; the first 60 frames are
skipped; a 2 s boot probe steps down at once above 25 ms. Down: DPR first in 0.25 steps, then the next tier,
after 2 s above 20 ms. Up: after 8 s below 18.2 ms (55 fps; a 60 Hz display never reports less than 16.7 ms).
A step up that turns slow within 6 s is undone and the next try waits 30 s, doubling after every failure. At
most one step per 3 s. Frames over 0.25 s are ignored.

**DPR caps** (`tierDprCap`). High 1.5, medium 1, low 0.75 on a 1440×900 CSS-px screen and anything larger. A
smaller screen gets the DPR that gives the same pixel count, rounded to 0.25, at most 2 and never above the
device ratio: a 390×844 phone gets low 1.5, medium 2, high 2.

When the device ratio changes (another monitor, browser zoom), the cap and the render size are worked out again
before the next frame; the tier stays.

**MSAA** (`msaaSamplesFor`). Only when drawing at the screen's own ratio: 4 samples at DPR ≤ 1, 2 below 1.5, 0
above. Drawing below the screen's ratio uses none, because MSAA there cost more than the lower DPR saved. The
canvas itself has no MSAA unless the GPU cannot run the post chain.

**Idle frame rate** (`src/ux/idlePace.ts`, opt-in with `?idlefps=30`). After 20 s without input the
loop draws at that rate; any input brings the full rate back on the next frame, and the moving
cinematic camera always keeps it. Whole-laptop power on the M4, night preset 1, 60 → 30 fps: about
6.5 → 3.4 W (three alternating runs, one 60 fps reading of 19.2 W left out).

**Draw order** (`src/core/drawOrder.ts`). Roads, water and ground draw last (`DRAW_LAST`), so they do not shade
pixels that buildings cover.

| knob (module)                                                   | high        | medium      | low                     |
| --------------------------------------------------------------- | ----------- | ----------- | ----------------------- |
| DPR cap on 1440×900 and larger (ux)                             | 1.5         | 1           | 0.75                    |
| sun shadow map (lighting)                                       | 2048²       | 1024²       | 1024² kept, intensity 0 |
| shadow refresh, minimum gap                                     | 1 s         | 2 s         | none                    |
| bloom blur mips (atmosphere)                                    | 5           | 4           | 3                       |
| bloom resolution ratio                                          | 1           | 0.5         | 0.5                     |
| rain instances                                                  | 100 %       | 50 %        | 0 %                     |
| clouds, searchlights                                            | on          | on          | hidden                  |
| buildings LOD0 radius                                           | 380 m       | 250 m       | no LOD0                 |
| bridge detail on / off distance                                 | 600 / 660 m | 400 / 440 m | hidden                  |
| point lights in use (neon)                                      | 6           | 4           | 0 (all stay, faded)     |
| ground / highway / flying traffic                               | 100 %       | 70 %        | 40 %                    |
| halos, ground reflections, bulbs, fountains, site robots (neon) | on          | on          | hidden                  |
| signs, fog, window lights                                       | on          | on          | on (never dropped)      |

## Boot

`src/boot.ts` (the entry in `index.html`) starts the city worker and imports the app chunk at the same time;
modulepreload links fetch the app chunks with the HTML. No module reads `LAYOUT` while it is evaluated
(`tests/layout-import.test.ts`). The worker posts four messages:

1. the layout (`generateLayout`); main publishes it (`setLayout`) and calls `start()`;
2. terrain: ground and channel geometry, the greenbelt field;
3. buildings: road and sidewalk geometry and the puddle mask;
4. trees past the map edge. Boot does not wait for these.

`main.ts` awaits a module's prebuilt entry (`src/core/prebuilt.ts`) just before its init. While it waits for the
terrain data, infra computes its geometry (`prepare`). The neon and infra implementations are boot chunks: their
`import()` starts when the app chunk is evaluated and is registered with `provideBootChunk`. A failed download is
retried once; after a second failure the city boots without that module.

Heavy workers that the first frame does not need (street life placement, about 1 s) start right after the first
frame, next to the car planning, not after it. Starting them during boot delays power-on by about 0.2 s. On main
4c0cbaf, 홍대 at night on a quiet machine, people appear 0.28 s and robots 0.30 s after `__city.powered`. Car
planning still runs on the main thread in 6 ms slices and people wait for its signal timetable, so on a busy
machine the street stays empty for 1.5–2 s.

**Timeouts** (`src/city/loadLayout.ts`). `WORKER_TIMEOUT_MS` = 10 s between messages. A worker that errors or
stays silent is terminated and the main thread builds what is missing (`src/city/prebuild.ts`, a lazy chunk).

**Identity.** `tests/worker-prebuilt.test.ts` compares the worker's geometry with the main-thread build byte for
byte. The worker bundles `src/city/three-lite.ts` instead of three.core; `npm run size` fails if three's entry
module ends up in it.

**Init-time gate.** A PR may not make a module's boot `init` or the layout generation more than 1.3× main,
measured back to back on the same machine (`npm run perf -- <label> --no-build --no-screen --frames=30
--only="여의도 상공"`, three boots). `tests/layout-calls.test.ts` bounds the expensive layout queries per
generation.

## JS bundle

`npm run size` (`scripts/bundle-size.ts`) reads `dist/`:

| part                                            | now (main 4c0cbaf) | warns above | fails above |
| ----------------------------------------------- | ------------------ | ----------- | ----------- |
| initial: scripts referenced by index.html       | 269.5 KB           | 350 KB      | 400 KB      |
| first load: initial + boot chunks (neon, infra) | 354.2 KB           | 350 KB      | -           |
| city worker                                     | 86.8 KB            | -           | 96 KB       |

Sizes are gzip. All chunks together, workers included, are 713.5 KB. The first load is over its warning line. Two
builds of the same commit in different worktrees differed by 2.1 KB (352.1 and 354.2 KB). Moving code into a boot
chunk only shifts bytes, so the number that matters is the first load. What the first frame does not need
(pedestrians, robots, traffic signals, sky holograms, far detail, the control panel) goes into lazy chunks.

The build strips comments and indentation from GLSL strings (`scripts/glsl-minify.ts`) and removes three code the
city does not use (`scripts/three-trim.ts`): WebXR, animation tracks, `Loader` statics (so every `*Loader`), and the
shader chunks behind `bumpMap`, `alphaHash`, `MeshPhysicalMaterial` transmission / iridescence and
`LightProbeGrid`. Using one of these in `src/` stops the build with an error that names the lists to edit.
`npm run dev` does not trim, so such code fails only in `npm run build`.

## Asset budget (external files)

Files under `public/assets/` are listed in `public/assets/LICENSES.md`, compressed, and not needed for the first
frame. `npm run size` (`scripts/assets.ts`) checks them; now 11.5 MB in 42 files.

| rule                                                                 | on breach |
| -------------------------------------------------------------------- | --------- |
| nothing before the first frame: index.html and its CSS name no asset | fails     |
| every file is listed in `LICENSES.md`                                | fails     |
| total ≤ 48 MB                                                        | warns     |
| total ≤ 64 MB                                                        | fails     |
| one file ≤ 4 MB (split by LOD or area so a view loads what it shows) | warns     |
| format `.glb`, `.ktx2`, `.webp` / `.avif`, `.woff2`, `.hdr`, `.bin`  | warns     |

Sizes are raw bytes. KTX2 would stay compressed in GPU memory, but no encoder is
installed; surface textures are WebP packed into array textures instead (`docs/MATERIALS.md`). The default view must
boot and look complete without any asset. The first rule only sees index.html and its CSS: an asset fetched
by app JS before the first frame is caught in review, not by the script.

## Tried and dropped

Do not retry without new numbers:

- a second worker for the buildings data: saves less than 100 ms;
- buildings chunk geometry (LOD1 / LOD2) in the worker: the second transfer format costs more than it saves;
- an FXAA-style blend instead of MSAA below the screen's ratio: it smears small sign text at DPR 1;
- compiling day and night shadow variants at boot: too many live programs for the same frame time.
