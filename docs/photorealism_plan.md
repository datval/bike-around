# Tskaltubo 3D City Photorealism Engineering Blueprint (Three.js `0.188.0`)

This blueprint translates state-of-the-art real-time WebGL2 / Three.js `0.188.0` outdoor architectural rendering techniques and a direct audit of our codebase and live June-2026 Street View validation captures (`gameplay_spawn_live.png`, `walkthrough_sheet_1.png`, `walkthrough_sheet_2.png`, `sv63_miner_se.png`, `SV-01_compare.png`, `SV-25_compare.png`, `SV-42_compare.png`) into **5 strictly disjoint, parallel-executable engineering work packages**.

---

## 1. Visual Audit & Root-Cause Diagnosis

Inspecting the live renders side-by-side against real June 2026 Tskaltubo Street View exposes five specific root causes making the scene read as "low-poly 3D game" rather than photorealistic:

| Priority | Visual Defect (Observed in Captures) | Exact Codebase Cause | High-Impact Fix |
|---|---|---|---|
| **P0** | **Play-Doh faceted green trees, paper-plane palms & meatball ivy** (`gameplay_spawn_live.png`, `sv63_miner_se.png`, `SV-25_compare.png`) | `src/world/propsAndLife.js` uses untextured `IcosahedronGeometry(r, 1)` blobs (80 flat-looking tris) with uniform green `MeshStandardMaterial`, 14 flat triangles for palm fronds, and zero leaf cutouts/translucency/branches. | Instanced alpha-cutout (`alphaTest: 0.45`) arched botanical leaf-card canopies baked into 1 `BufferGeometry` per species with **spherical/radial blended normals**, interior canopy AO vertex colors, backlit warm leaf translucency, bark-textured branching limbs, serrated palm fronds, draped ivy/wisteria cards, GPU wind sway + synced `customDepthMaterial`. |
| **P0** | **Dead flat lighting, zero IBL reflections, zero shadows on validation captures, floating objects** (`SV-01_compare.png`, `sv63_miner_se.png`, `walkthrough_sheet_1.png`) | `src/game/skyAndLighting.js` never sets `scene.environment` (`null`), floods scene with unshadowed fill (`hemi 1.52 + ambient 0.42 + fill 0.74 = 2.68 > sun 2.48`), uses a `280m × 280m` blurry shadow frustum without texel snapping; `src/main.js` disables `shadowMap` entirely on `isSoftwareGL` and runs zero post-processing/AO. | Upgrade to Three.js `0.188` physical Rayleigh/Mie + 4-step volumetric-cloud `Sky` baked via `PMREMGenerator` (with ground-bounce lower hemisphere & `showSunDisc = 0`) into `scene.environment`; rebalance sun-to-fill ratio; texel-snapped high-res `PCFSoftShadowMap` (plus on-demand `1024` shadows in `isSoftwareGL`); native r188 `outputBufferType: HalfFloatType` + `renderer.setEffects([ContactAOPass, UnrealBloomPass])` + `AgXToneMapping`. |
| **P1** | **Sterile tiled asphalt, glowing white sidewalks, bald smooth plastic hills, flat water** (`SV-01_compare.png`, `SV-25_compare.png`, `gameplay_spawn_live.png`) | `src/world/roadsAndWater.js` applies a single-scale asphalt tile and glowing `#f4f2ec` sidewalk concrete with no macro breakup, gutter grime, slab joints, or micro props; `src/main.js` drops `grassBump` when calling `terrain.buildMesh(textures.grass)`; `src/world/terrain.js` has smooth untextured distant hills. | Inject world-space `onBeforeCompile` macro-tonal variation, dual-scale stochastic breakup, tire-wear roughness modulation, curb-gutter AO grime, anti-aliased sidewalk expansion joints, instanced cast-iron manholes/drain grates, animated normal-mapped Fresnel water; terrain multi-scale grass/soil/forest-canopy shader + instanced foothill ridge tree silhouettes. |
| **P1** | **Flat sticker-like photo facades & untextured plastic architectural trim** (`SV-01_compare.png`, `SV-42_compare.png`, `sv63_miner_se.png`) | All 60 photo facades in `src/world/landmarks.js` have ONLY diffuse `map` (no normal map, no roughness map, no window glass specularity); stucco walls, balustrades, concrete overhangs, and AC units use flat untextured colors with no ground-base AO or eave shading. | Derive tangent-space Sobel/Scharr `normalMap` (`*_n.jpg`) + packed **ORM** (`*_orm.jpg`: R=AO+ground gradient, G=Roughness with low `0.10–0.18` on detected glass windows, B=Glazing reflectivity) in pure Pillow (`subsampling=0`); upgrade hero glass to `MeshPhysicalMaterial` with `clearcoat: 1.0`; apply stucco normal/albedo + `onBeforeCompile` splash-zone & eave AO to all architectural trim; add 3D architectural micro-details (louvered AC units, recessed sills, gutters/downspouts, rooftop chimneys/antennas). |
| **P1** | **Blocky Minecraft-box parked cars hovering without ground shadows** (`SV-01_compare.png`, `walkthrough_sheet_2.png` #22–23) | `src/world/propsAndLife.js` stacks sharp `BoxGeometry` primitives with matte `MeshStandardMaterial({ roughness: 0.36 })` and zero ground contact shadows. | Sculpt beveled multi-section `ExtrudeGeometry` side profiles (`bevelEnabled: true`) for sedans, hatchbacks, SUVs, and marshrutkas with `MeshPhysicalMaterial` automotive clearcoat (`clearcoat: 1.0, clearcoatRoughness: 0.08`), glossy reflective windshields, 5-spoke alloy wheels, Georgian license plate canvas textures, and a soft radial dark **contact-shadow decal** under every vehicle. |

---

## 2. Verified Three.js `0.188.0` Capabilities & Critical Gotchas

All modules, constants, and shader internals below were directly verified against `/home/antigravity/datval/bike-around/node_modules/three` (`THREE.REVISION === '188'`).

### 2.1 Verified Imports (`three/addons/*` maps to `node_modules/three/examples/jsm/*`)
- **Physical Sky with Built-in 4-Step Volumetric Clouds**: `import { Sky } from 'three/addons/objects/Sky.js';`
  - **r188 Deprecation Warning**: `uniforms.turbidity` is **deprecated in r188** (`Multiply mieCoefficient by turbidity / 2 instead`). Leave `turbidity` at default `2` and control haze via `mieCoefficient`, `mieDirectionalG`, `rayleigh`, `absorptionScale`.
  - **Built-in Volumetric Clouds**: `Sky` in r188 natively renders 4-step slab-integrated cumulus clouds with turret/belly sun self-shadowing, Henyey-Greenstein phase scattering, and mipmapped GPU noise via uniforms: `cloudScale` (`0.0002`), `cloudSpeed` (`0.00002`), `cloudCoverage` (`0.42`), `cloudDensity` (`0.45`), `cloudElevation` (`0.52`), `time`.
  - **Built-in PMREM Sun-Disc Toggle**: Set `sky.material.uniforms.showSunDisc.value = 0` before baking `PMREMGenerator.fromScene(...)`, then restore `1` for scene rendering to avoid specular firefly pixels on glass/cars!
  - **PMREM `far` Plane & Frustum Trap**: `PMREMGenerator.prototype.fromScene(scene, sigma = 0, near = 0.1, far = 100, options = {})` defaults `far = 100`! Always set `bakeSky.frustumCulled = false`, `bakeSky.scale.setScalar(1000)`, and pass `pmremGenerator.fromScene(skyScene, 0.04, 0.1, 10000, { size: 128 })`.
  - **Lower Hemisphere Ground Bounce**: `Sky` renders near-black for `direction.y < 0`. Add a matte ground-hemisphere mesh (`SphereGeometry(500, 16, 12, 0, Math.PI*2, Math.PI*0.48, Math.PI*0.52)`, `MeshBasicMaterial({ color: '#6b7064', side: THREE.BackSide })`) inside the offscreen `skyScene` so lower-hemisphere IBL reflects warm Georgian stone/asphalt/grass bounce instead of black!
- **Post-Processing — `GTAOPass` & `SSAOPass` Were REMOVED in r188! Use Native `renderer.setEffects()`**:
  - Verified: `examples/jsm/postprocessing/` in `0.188.0` contains `EffectComposer.js`, `RenderPass.js`, `UnrealBloomPass.js`, `SMAAPass.js`, `FXAAPass.js`, `OutputPass.js`, `ShaderPass.js`, `Pass.js` — **NO `GTAOPass.js` and NO `SSAOPass.js`**.
  - **Native r188 `WebGLOutput` Pipeline** (verified in `build/three.module.js` L4880–L5170):
    - Initializing `new THREE.WebGLRenderer({ ..., antialias: true, outputBufferType: THREE.HalfFloatType })` enables automatic **4× MSAA `HalfFloatType` HDR scene rendering** + automatic `renderer.setEffects([...])` ping-pong post-processing + automatic `AgXToneMapping` + `toneMappingExposure` + `SRGB_TRANSFER` output!
    - Any `Pass` subclass with `this.needsDepthTexture = true` and `setDepthTexture(depthTexture)` triggers automatic WebGL2 MSAA depth resolve (`resolveDepthBuffer: true`, `storeMultisampledDepthBuffer: true`)!
    - **Pass Ordering Rule (Verified in `UnrealBloomPass.js` L360)**: `UnrealBloomPass` sets `needsSwap = false` and blends additively back into `readBuffer`. Therefore our custom `ContactAOPass` (`needsSwap = true`, `needsDepthTexture = true`) **MUST be first** in `renderer.setEffects([contactAOPass, bloomPass])`, resolving multisampled `targetScene` into single-sampled `targetA` before `UnrealBloomPass` runs on `targetA`!
    - Because `renderer.setEffects(...)` integrates directly inside `renderer.render(scene, camera)`, **all existing `main.js` render sites** (`animate()`, `renderSVNow()`, `takePhoto()`) automatically inherit HDR MSAA + AO + bloom + AgX tone mapping and resize automatically with `renderer.setSize()`.
    - Do **NOT** pass `OutputPass` into `renderer.setEffects()` (r188 applies tone mapping & sRGB automatically after the chain and logs a warning if `OutputPass` is present).
- **Shadows — Why Tight Texel-Snapped `PCFSoftShadowMap` Beats `CSM.js` Here**:
  - Audited `examples/jsm/csm/CSM.js` L436–L460: `csm.setupMaterial(mat)` **overwrites** `mat.onBeforeCompile` (clobbering our road, terrain, foliage, and architecture `onBeforeCompile` shaders!), mutates global `ShaderChunk.lights_fragment_begin`, requires manual traversal of every material, and requires `updateFrustums()` on every FOV change in `SV` mode.
  - Instead, use a **tightly focused, texel-snapped `DirectionalLight` shadow camera** (`d = 78m` in riding/SV mode vs old `140m` → **3.2× denser shadow texels**, `near: 12, far: 260`, `2048×2048` standard / `4096×4096` high / `1024×1024` low, `PCFSoftShadowMap` on GPU, `PCFShadowMap` on `isSoftwareGL`) paired with our screen-space `ContactAOPass` + ground contact-shadow decals. Snap the shadow target center in light-space to exact shadow texel increments (`texelSize = (2 * d) / shadowRes`) to eliminate shadow-edge shimmer during biking!
- **ORM Single-Texture Packing & `aoMap` UV Channel**:
  - Verified in `three@0.188.0`: `Texture.channel` defaults to `0`, and `aoMap` reads `material.aoMap.channel` (`vAoMapUv` = primary `uv`!).
  - Channel mapping verified from `ShaderChunk`: **`R` = `aoMap`**, **`G` = `roughnessMap`** (`roughnessFactor *= tex.g`), **`B` = `metalnessMap`** (`metalnessFactor *= tex.b`).
  - **Critical JPEG Rule**: Always save normal maps (`*_n.jpg`) and ORM maps (`*_orm.jpg`) with Pillow **`subsampling=0`** (4:4:4 RGB) so YCbCr 4:2:0 chroma subsampling never bleeds R/G/B channels together!
- **Python Environment Verified**: `PIL` (Pillow) is installed; `numpy`, `scipy`, `cv2`, `skimage` are **NOT** installed. All PBR derivation in `scripts/extract_photo_textures.py` must be **100% pure Python + Pillow** (using C-accelerated `ImageFilter.Kernel` for Sobel/Scharr gradients, `ImageFilter.GaussianBlur`, `ImageChops`, `ImageMath`, and byte-buffer operations — fast and zero external deps!).

---

## 3. Cross-Worker Interface Contracts (Zero-Breakage Parallel Execution)

All 5 workers run in parallel with **strictly disjoint file ownership**. Every new field is additive and safely guarded (`?.` / `|| null`) so `npm run build` succeeds at every intermediate merge state.

### 3.1 `createTskaltuboTextures()` Return Contract (`src/world/textures.js`)
Preserves 100% of existing properties (`grass`, `asphaltPlain`, ..., `materials`, `bump`, `facades`, `hero`, `mosaic`, `makeCustomSignTexture`) and adds:

```js
return {
  // ...all existing properties unchanged...

  // 1. Tangent-space RGB Normal Maps (512x512, NoColorSpace, RepeatWrapping, subsampling=0)
  normals: {
    asphalt, sidewalk, curb, paver, stone, limestone, cinder, roof, stucco, grass,
    water, // seamless tileable multi-octave wave normal map for river/lake/basins
  },

  // 2. Linear Packed ORM Maps for Surface Materials (R=AO, G=Roughness, B=Metalness=0, NoColorSpace)
  orm: {
    asphalt, sidewalk, curb, paver, stone, limestone, cinder, roof, stucco, grass,
  },

  // 3. Per-Facade Tangent-Space Normal Maps (keyed identically to `facades` AND `hero`!)
  //    Disk path: /textures/facades_pbr/<file>_n.jpg (NoColorSpace, matching clampEdges/repeat)
  facadeNormals: {
    // context keys: stalinistGrand, sanatoriumRuinedOchre, sanatoriumRuinedBlue,
    //   sovietModernist, hotelModern, georgianHouse, georgianStone
    // hero keys: magnolia, parkHotel, brutalistBreeze, ..., houseRedTerracotta (all 52 keys!)
  },

  // 4. Per-Facade Packed ORM Maps (keyed identically to `facades` AND `hero`!)
  //    Disk path: /textures/facades_pbr/<file>_orm.jpg (NoColorSpace, channel=0)
  //    R = Crevice + Ground-Base Contact AO (0.55..1.0)
  //    G = Roughness (0.10..0.18 on detected dark glass windows, 0.80..0.94 on plaster/stone/brick)
  //    B = Glass Reflectivity / Subtle Specular Metalness (0.34 on glass, 0.02 on masonry)
  facadeOrm: {
    // identical key set to facadeNormals
  },

  // 5. Botanical Cutout RGBA Atlases, Tileable Bark & Contact Shadow (/textures/foliage/*)
  foliage: {
    broadleaf,           // 512x512 RGBA PNG (SRGBColorSpace, clampEdges: true)
    cedar,               // 512x512 RGBA PNG (feathery drooping deodar needle spray)
    pine,                // 512x512 RGBA PNG (clustered pine needle tufts)
    cypress,             // 512x512 RGBA PNG (dense scale-leaf cypress sprig)
    palm,                // 512x512 RGBA PNG (serrated Chinese windmill fan palm frond)
    ivy,                 // 512x512 RGBA PNG (trailing Colchis ivy leaf cluster)
    wisteria,            // 512x512 RGBA PNG (drooping lavender wisteria racemes)
    grassTuft,           // 256x256 RGBA PNG (curb-edge grass/weed blades)
    barkDeciduous,       // 512x512 RGB JPG (SRGBColorSpace, RepeatWrapping)
    barkDeciduousNormal, // 512x512 RGB JPG (NoColorSpace, RepeatWrapping)
    barkPine,            // 512x512 RGB JPG
    barkPineNormal,      // 512x512 RGB JPG
    barkPalm,            // 512x512 RGB JPG
    barkPalmNormal,      // 512x512 RGB JPG
    contactShadow,       // 256x256 RGBA PNG (soft elliptical radial dark shadow decal)
  },
};
```

> **Backward-compatibility rule**: `pbr-materials-eng` keeps `textures.bump` populated AND sets `tex.channel = 0` on every `orm` and `facadeOrm` texture. Consumers (`roadsAndWater.js`, `terrain.js`, `landmarks.js`, `propsAndLife.js`) always guard `textures.normals?.asphalt || null` and `textures.foliage?.broadleaf || fallbackCanvasTex`.

### 3.2 Module Call & Animation Contracts (`src/main.js`)
- `terrain.buildMesh(textures.grass, textures.normals?.grass || textures.bump?.grass, textures)`
  - `TskaltuboTerrain.buildMesh(grassTexture, grassDetailMap = null, textures = null)` accepts optional 2nd & 3rd params safely.
- `createSkyAndLighting(scene, currentQuality, renderer)`
  - `skyApi` returns: `{ sunLight, hemiLight, ambientLight, fillLight, fog, sky, sunDir, setTimeOfDay, updateAnchor, update, setQuality, getNightFactor, getCurrentMinutes, initialInfo, createPostEffects }`.
  - `setTimeOfDay(mins)` returns `{ minutes, nightFactor, clock, label, sunDir, sunColor }`.
  - `skyApi.update?.(dt, elapsed)` drifts clouds slowly (`sky.material.uniforms.time.value = elapsed`).
  - `skyApi.setQuality?.(q)` adjusts shadow map resolution (`1024`/`2048`/`4096`) and frustum tightness.
  - `scene.userData.realism` is kept updated by `skyApi`: `{ sunDir: THREE.Vector3, sunColor: THREE.Color, nightFactor: number }`.
- `roadsApi.update?.(dt, elapsed)` — animates normal-mapped water ripples (optional call in `main.js` `animate()`).
- `propsApi.setSunDirection?.(info.sunDir)` — optional call in `main.js` `applyTimeOfDay()` to sync backlit foliage translucency sun vector (defaults to June afternoon `(0.32, 0.78, 0.54)` if never called).
- `propsApi.update(dt, elapsed, bikePos, onChatter)` — already called every frame; now also updates foliage GPU wind `uTime` uniform.

---

## 4. Disjoint Engineering Work Packages

### Package 1: `lighting-post-eng`
**Owns ONLY**: `src/game/skyAndLighting.js`, `src/main.js`

#### Engineering Tasks
1. **Physical Rayleigh/Mie Sky + Volumetric Clouds (`src/game/skyAndLighting.js`)**:
   - Replace the procedural `skyDome` shader with `Sky` (`import { Sky } from 'three/addons/objects/Sky.js'`), scaled `sky.scale.setScalar(8000)`, `sky.frustumCulled = false`.
   - Do **NOT** touch deprecated `uniforms.turbidity`. Tune June Imereti daylight uniforms:
     - `rayleigh`: `1.35` (day) → `2.6` (golden hour) → `0.5` (night)
     - `mieCoefficient`: `0.0042` (day) → `0.011` (golden hour)
     - `mieDirectionalG`: `0.82`
     - `cloudScale`: `0.00022`, `cloudSpeed`: `0.000018`, `cloudCoverage`: `0.42` (matches June 2026 Tskaltubo cumulus sky in `SV-01`!), `cloudDensity`: `0.46`, `cloudElevation`: `0.52`, `sunSize`: `1.15`, `showSunDisc`: `1`.
   - Add a lightweight night starfield `THREE.Points` shell (~420 stars on sphere radius 3400, `opacity` driven by `smoothstep(nightFactor, 0.55, 0.98)`) so night skies remain crisp.
   - Anchor `sky.position.set(x, y, z)` in `updateAnchor(x, y, z)` (since `Sky` computes `normalize(vWorldPosition - cameraPosition)`, keeping it centered around anchor guarantees zero precision drift).
2. **Dynamic PMREM Sky IBL (`scene.environment`)**:
   - When `renderer` is provided, instantiate `new THREE.PMREMGenerator(renderer)` and an offscreen `skyScene` containing a dedicated clone `bakeSky = new Sky()` (`scale(1000)`, `frustumCulled = false`, `showSunDisc = 0`) **PLUS** a lower-hemisphere ground-bounce bowl (`SphereGeometry(500, 16, 10, 0, Math.PI*2, Math.PI*0.48, Math.PI*0.52)`, `MeshBasicMaterial({ color: '#6e7366', side: THREE.BackSide })`, tinted darker at night).
   - Bake `envRT = pmremGenerator.fromScene(skyScene, 0.04, 0.1, 10000, { size: 128 })` and assign `scene.environment = envRT.texture; scene.environmentIntensity = THREE.MathUtils.lerp(0.22, 0.72, daylight);`!
   - Quantize rebaking to `15-minute` time-of-day steps (`Math.abs(minutes - lastBakedMins) >= 15`) and always `prevEnvRT.dispose()` to prevent VRAM leaks.
   - Guard with try/catch + fallback to `RoomEnvironment` if float render targets fail.
3. **Photographic Outdoor Light Ratios & Texel-Snapped Shadows**:
   - Eliminate flat over-ambient washout! Calibrate for `AgXToneMapping` at `exposure = 0.86`:
     - `sunLight`: intensity **`3.65`** (day) / `0.55` (night moonlight), color `#fff6e6` → golden `#ff9c4a`.
     - `hemiLight`: sky `#a8d2ff`, ground `#6c6d62`, intensity **`0.62`** (day) / `0.24` (night) — down from `1.52` because `scene.environment` now supplies physical directional sky diffuse + specular IBL!
     - `ambientLight`: intensity **`0.08`** (day) / `0.06` (night) — down from `0.42` so crevices and recessed doorways have real contrast!
     - `fillLight` (opposing sky-bounce): intensity **`0.36`** (day) / `0.08` (night), cool `#c8e0ff` — preserves signage legibility on north-facing walls without killing shadow modeling.
   - Tighten sun shadow camera: `d = 78` (in riding/SV; `150` in aerial), `near = 12`, `far = 260`, `shadow.bias = -0.00035`, `shadow.normalBias = 0.025`, `shadow.radius = 2.4`.
   - Resolution: `low = 1024`, `standard = 2048`, `high = 4096`.
   - **Texel Snapping in `updateAnchor(x, y, z)`**: Project anchor `(x, y, z)` into `sunLight`'s light-view basis, snap `lx, ly` to `Math.floor(coord / texelSize) * texelSize` where `texelSize = (2 * d) / shadowRes`, and set `sunLight.target.position` and `sunLight.position` from the snapped world point → zero swimming shadow edges!
   - Calibrate atmospheric fog (`THREE.FogExp2`) to match `Sky`'s horizon color dynamically (`#bfd6eb` day, density `0.00034` day / `0.00085` night).
4. **Native r188 HDR Post-Processing Stack (`src/game/skyAndLighting.js` + `src/main.js`)**:
   - Export `createPostEffects(camera, quality, isSoftwareGL)` from `skyAndLighting.js`:
     - **`ContactAOPass extends Pass`** (`import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js'`):
       - Sets `this.needsDepthTexture = true; this.needsSwap = true;`.
       - Reconstructs view-space position from `tDepth` via `uInvProj`, skips sky (`rawDepth >= 0.9999`), derives view normal via `normalize(cross(dFdx(viewPos), dFdy(viewPos)))`.
       - 12-tap (standard) / 16-tap (high) / 6-tap (low/softwareGL) interleaved-gradient-noise-rotated screen-space horizon/contact AO (`radius = 0.95m`, smooth range falloff `1.35m`, distance fade `smoothstep(130.0, 22.0, -viewPos.z)`).
       - Applies luminance-aware cool-tinted multi-bounce AO so curbs, building foundations, balconies, wheels, and stone walls sit heavily grounded without dirtying bright sunlit signs!
     - **`UnrealBloomPass`** (`import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'`):
       - Subtle HDR-only sunlit sky/chrome/lamp glow: `strength = 0.16`, `radius = 0.42`, `threshold = 1.12` (triggers ONLY on HDR emissives/lamps/sun specular glints > 1.12, never making daytime buildings foggy or milky!).
       - Enabled on `standard` & `high` (disabled on `low` / `isSoftwareGL`).
   - In `src/main.js`:
     - Detect `isSoftwareGL` **before** or right after creating `WebGLRenderer`; use `outputBufferType: THREE.HalfFloatType` (when `EXT_color_buffer_half_float` or WebGL2 half-float renderable is available, else fallback `UnsignedByteType`).
     - Set `renderer.toneMapping = THREE.AgXToneMapping; renderer.toneMappingExposure = 0.86;`.
     - **Smart `isSoftwareGL` Shadow & Effect Fast-Path**:
       - Keep `renderer.shadowMap.enabled = true` EVEN on `isSoftwareGL` (`THREE.PCFShadowMap` on `isSoftwareGL`, `THREE.PCFSoftShadowMap` on real GPU)!
       - Set `renderer.shadowMap.autoUpdate = !isSoftwareGL;` and set `renderer.shadowMap.needsUpdate = true` inside `renderSVNow()`, `applyTimeOfDay()`, and every 4th riding frame on `isSoftwareGL`. Every validation screenshot now displays crisp directional shadows + IBL + Contact AO with minimal SwiftShader time!
     - Call `renderer.setEffects(effects)` (wrapped in safe guard; updates `contactAOPass.setCamera(camera)` whenever `camera.fov` changes in `applySVFov` / `resize` / `exitSVCamera`!).
     - Pass `(textures.grass, textures.normals?.grass || textures.bump?.grass, textures)` to `terrain.buildMesh(...)`.
     - Pass `renderer` to `createSkyAndLighting(scene, currentQuality, renderer)`.
     - Call `skyApi.update?.(dt, elapsed)` and `roadsApi.update?.(dt, elapsed)` in `animate()`, and `propsApi.setSunDirection?.(info.sunDir)` in `applyTimeOfDay()`.
     - Update `setQuality(q)` to toggle `bloomPass.enabled`, update `contactAOPass` quality, and call `skyApi.setQuality(q)`.

---

### Package 2: `pbr-materials-eng`
**Owns ONLY**: `scripts/extract_photo_textures.py`, `public/textures/**`, `src/world/textures.js`

#### Engineering Tasks (100% Pure Python + Pillow — NO `numpy`/`cv2`)
1. **Fast Pure-Pillow Tangent-Space Normal Map Generator (`derive_normal_map`)**:
   - Compute height field from photo luminance + subtle high-pass detail (optional gentle Gaussian pre-smooth `radius = 0.6` to suppress JPEG block noise).
   - Use C-accelerated `PIL.ImageFilter.Kernel((3, 3), ...)` Scharr `Gx` (`[-3,0,3,-10,0,10,-3,0,3]`) and `Gy` (`[-3,-10,-3,0,0,0,3,10,3]`) on wrapped/reflected padded `F` (float32) images!
   - Convert `(dx, dy)` to OpenGL tangent-space RGB normal `(nx, ny, nz) = normalize(-dx * strength, +dy * strength, 1.0)` (note Y+ up in Three.js tangent space!) encoded to `[0..255]`, and save with **`subsampling=0`, `quality=84`**.
   - Generate `public/textures/materials/*_normal.jpg` for all 10 surface materials (`asphalt`, `sidewalk`, `curb`, `paver`, `stone`, `limestone`, `cinder`, `roof`, `stucco`, `grass`) + a seamless tileable **`water_normal.jpg`** (512×512 procedural multi-octave wave heightfield → Scharr normal map for river/lake/fountain ripples!).
2. **Surface Material Packed ORM Maps (`public/textures/materials/*_orm.jpg`)**:
   - Derive 512×512 RGB ORM maps (`subsampling=0`, `quality=80`):
     - **R (AO)**: cavity darkening from local high-pass luminance valleys (`0.68..1.0`, deeper in stone/paver mortar joints and roof corrugation troughs).
     - **G (Roughness)**: physically calibrated ranges per material:
       - `asphalt_orm.jpg`: `0.72..0.94` (slightly glossier smooth aggregate crests, rougher dark pores)
       - `sidewalk_orm.jpg` / `curb_orm.jpg`: `0.80..0.96`
       - `stone_orm.jpg` / `limestone_orm.jpg` / `cinder_orm.jpg`: `0.78..0.96`
       - `roof_orm.jpg`: `0.42..0.82` (sheen on corrugated metal / tile ridges)
       - `stucco_orm.jpg` / `grass_orm.jpg`: `0.84..0.96`
     - **B (Metalness)**: `0` (`0..6`) for stone/concrete/stucco/asphalt, `45..90` on metal roof ribs.
3. **Photographic Facade PBR Derivation (`public/textures/facades_pbr/<name>_n.jpg` & `<name>_orm.jpg`)**:
   - Add a `--pbr-only` CLI flag (in addition to full run) to `scripts/extract_photo_textures.py` that scans all 60 rectified facade JPEGs in `public/textures/facades/*.jpg` (preserving existing diffuse JPEGs!) and generates:
     - **`<name>_n.jpg`** (capped at max width `512px` preserving aspect ratio, `subsampling=0, quality=82`): multi-scale Scharr normal map (combines `radius=0.8` fine brick/stucco grain + `radius=2.6` window-recess/cornice bevels!) with **window glass regions flattened** to neutral `(128, 128, 255)` so flat glass panes reflect the sky cleanly instead of wobbling like crumpled foil!
     - **`<name>_orm.jpg`** (capped at max width `512px`, `subsampling=0, quality=80`):
       - **Smart Window Glass Detection (pure Pillow)**: Detect window glazing pixels where luminance is dark-to-mid-low (`luma < 92`) AND local color saturation is low-to-cool (`max(r,g,b) - min(r,g,b) < 48` OR blue-tinted sky reflection `b > r + 8`), refined via morphological smoothing (box blur `radius=2` + smooth threshold) so rectangular dark window panes cleanly isolate from plaster/stone walls!
       - **R (AO)**: local crevice darkening (`0.72..1.0`) multiplied by a **vertical ground-base contact AO gradient** (bottom 10% of image smoothly darkens from `0.64` at ground edge `y=h` to `1.0` at `y=0.90*h`) + subtle top eave overhang shadow (`0.84` at `y=0` → `1.0` at `y=0.06*h`)!
       - **G (Roughness)**: `28..48` (`0.11..0.19`) on detected glass panes → crisp sky/cloud IBL reflections!; `210..242` (`0.82..0.95`) on stucco/brick/stone masonry!
       - **B (Glass Specular / Subtle Metalness)**: `85..105` (`0.33..0.41`) on glass panes (gives `MeshStandardMaterial` vivid sky reflection in daylight!), `5` (`0.02`) on masonry.
4. **High-Craft Botanical Foliage RGBA Atlases, Bark & Contact Shadow (`public/textures/foliage/*`)**:
   - Generate crisp, multi-toned botanical PNG/JPG assets in `scripts/extract_photo_textures.py` (with `--foliage-only` flag too!):
     - `broadleaf_cluster.png` (512×512 RGBA): 28–36 overlapping organic serrated plane/oak leaves radiating from woody dark twigs with midribs, lateral veins, sunlit yellow-green tips (`#629a41`), deep emerald shadows (`#2b5522`), natural translucency/blemishes, and **pre-multiplied-color dilated RGB border** (so mipmaps NEVER show dark/white halos at `alphaTest: 0.45`!).
     - `cedar_bough.png` (512×512 RGBA): feathery drooping Himalayan deodar cedar needle-fan sprays in blue-green/forest-emerald (`#2d5c33`–`#4d8247`).
     - `pine_needle.png` (512×512 RGBA): radiating Scots/Colchis pine needle bursts with visible reddish-brown branchlet stems.
     - `cypress_frond.png` (512×512 RGBA): dense upward-tufted Italian cypress scale-leaf sprays.
     - `palm_frond.png` (512×512 RGBA): fan-shaped deeply split radiating serrated palm leaflets (`Trachycarpus fortunei`, Chinese windmill palm) with fibrous central petiole.
     - `ivy_cluster.png` (512×512 RGBA): trailing 3-lobed glossy Colchis ivy leaves on woody tendrils.
     - `wisteria_cluster.png` (512×512 RGBA): cascading drooping clusters of layered lavender-violet blossoms (`#8f72db`–`#bfa8f5`) with tiny green stem leaflets.
     - `grass_tuft.png` (256×256 RGBA): organic cluster of tapered green/dry-ochre curb-edge grass & weed blades.
     - `bark_deciduous.jpg` + `_n.jpg`, `bark_pine.jpg` + `_n.jpg`, `bark_palm.jpg` + `_n.jpg` (512×512 seamless vertical-fissured photographic-grade bark + Scharr normal maps!).
     - `contact_shadow.png` (256×256 RGBA): ultra-smooth radial elliptical dark shadow (`rgba(10, 14, 18, 0.72)` core tapering via smooth quartic falloff to `0.0` at edge, zero hard box cutoff!).
5. **Wire Into `src/world/textures.js`**:
   - Export `normals`, `orm`, `facadeNormals`, `facadeOrm`, and `foliage` matching Section 3.1 exact keys.
   - Set `tex.channel = 0` on all `orm` / `facadeOrm` textures and `isColor: false` (`THREE.NoColorSpace`) on all normals and ORM maps.
   - Keep `anisotropy = 8` on diffuse/normal maps; keep total `public/textures/` under **18 MB**!

---

### Package 3: `road-terrain-shader-eng`
**Owns ONLY**: `src/world/roadsAndWater.js`, `src/world/terrain.js`

#### Engineering Tasks
1. **Photorealistic World-Space Asphalt, Sidewalk & Curb Shaders (`src/world/roadsAndWater.js`)**:
   - Upgrade all asphalt (`primaryMat`, `asphaltPlainMat`, `junctionPlazaMat`, `minerDrivewayMat`, `localMat`, `forecourtAsphaltMat`), concrete (`sidewalkMat`, `curbMat`, `forecourtConcreteMat`), paver (`parkPathMat`, `forecourtPaverMat`), and stone (`embankmentMat`, `basinStoneMat`) materials to consume `textures.normals.*` (`normalMap`, `normalScale: new THREE.Vector2(0.85, 0.85)`) + `textures.orm.*` (`aoMap`, `roughnessMap` with `roughness: 1.0`, fallback to `bumpMap` + scalar roughness when `orm` absent).
   - **Tonal Calibration**: Lower overly bright glowing sidewalk/curb tint from `#f4f2ec`/`#f0ede6` to authentic weathered Georgian concrete **`#cbc6bc`** / **`#c4bfb4`** (matching `SV-25_compare.png` and `SV-42_compare.png`!) and give `plazaPaintMat` subtle asphalt-wear fade (`#d8d5cc`, slight noise break-up in shader so markings look sun-baked rather than glowing neon chalk!).
   - **Inject `patchRoadAsphaltShader(material, opts)` via `onBeforeCompile`** (always set unique `material.customProgramCacheKey = () => key`!):
     - Pass `vWorldPos` from `#include <worldpos_vertex>` (guard carefully: compute `vec4 wp = modelMatrix * vec4(transformed, 1.0); vWorldPos = wp.xyz;` directly so it works regardless of `USE_ENVMAP` defines!).
     - **3-Scale World-Space Macro Tonal Variation**: Sum 3 rotated value-noise octaves at `0.045/m`, `0.14/m`, and `0.42/m` to modulate diffuse albedo by `±11%` (completely eliminating 512px tile repetition across wide Miner & Market plazas!).
     - **Tire-Track & Shoulder Weathering**: For road ribbons (`useRibbonUV: true`, where `vMapUv.x` spans `0..1` across road width), darken/polish two realistic wheel tracks around `abs(u - 0.5) ≈ 0.20` (roughness drops `-0.14` to catch subtle grazing sky sheen!) while dusting the outer curb gutter (`abs(u - 0.5) > 0.42`) slightly warmer/grittier + **darkening the immediate curb-asphalt contact seam (`abs(u - 0.5) > 0.46`) by `0.78×`** (instant photographic curb grounding!).
     - **Subtle Tar Crack Veins**: Ridge-noise (`1.0 - abs(noise * 2.0 - 1.0)`) thresholded tightly (`smoothstep(0.965, 0.992, ridge)`) darkens thin weathered asphalt repair seams & slightly lowers roughness on tar fill.
   - **Inject `patchSidewalkConcreteShader(material)` via `onBeforeCompile`**:
     - World-space concrete blotch/moss weathering (`±9%` luminance + warm-olive dust bias near edges).
     - Subtle `fwidth`-antialiased concrete slab expansion joints (`every 2.2m` along sidewalk UV) + darkened curb-base splash strip!
2. **Micro Street-Surface Realism Props (`src/world/roadsAndWater.js`)**:
   - Add **2 ultra-cheap `InstancedMesh` layers** placed cleanly along road segments & curb gutters:
     - **Cast-iron circular manhole covers** (~45 instances spaced ~32–48m down Rustaveli & Avaliani lanes, `CylinderGeometry(0.36, 0.38, 0.025, 12)`, dark weathered iron `#2e3236`, `roughness: 0.55, metalness: 0.65`, elevated `+0.012m` over asphalt).
     - **Roadside storm-drain cast-iron grates** (~55 instances tucked flush against the asphalt curb gutter edge `halfW - 0.32m`, `BoxGeometry(0.45, 0.02, 0.72)` with crisp slotted dark-grate canvas texture!).
3. **Animated Normal-Mapped Fresnel Water (`src/world/roadsAndWater.js`)**:
   - Upgrade `waterMat` and `poolWaterMat` to **`MeshPhysicalMaterial`** (`color: '#1b4b52'`, `roughness: 0.08`, `metalness: 0.05`, `clearcoat: 1.0`, `clearcoatRoughness: 0.06`, `ior: 1.333`, `reflectivity: 0.95`, `envMapIntensity: 1.65`, `normalMap: textures.normals?.water || null`, `normalScale: new THREE.Vector2(0.38, 0.38)`, `transparent: true, opacity: 0.90`).
   - Scroll dual-layer wave UVs in `onBeforeCompile` (or offset `normalMap` + custom second-layer wave normal blend driven by `uWaterTime` uniform) and expose `update(dt, elapsed)` on `roadsApi` so Tskaltubostskali river, Cold Lake, and pools shimmer with live sky reflections!
4. **Multi-Scale Terrain Shader & Distant Forested Hills (`src/world/terrain.js`)**:
   - Update `buildMesh(grassTexture, grassDetailMap = null, textures = null)` to attach `normalMap: textures?.normals?.grass || null` (fallback `bumpMap: grassDetailMap`), `roughness: 0.94`.
   - Inject **`onBeforeCompile` multi-biome Colchis terrain splatting shader** onto `mat`:
     - Sample `grassTexture` at primary UV + rotated `0.21×` macro scale (`mix` by low-frequency noise) → zero visible grass grid tiling from aerial or street views!
     - Compute `slope = 1.0 - clamp(vWorldNormal.y, 0.0, 1.0)` and `elevM = uBaseElev + vWorldPos.y` and `distOut` (distance outside core town box).
     - **Slope exposure**: Blend warm Colchis earth & limestone scree (`#8b8472`, roughness `0.95`) where `slope > 0.16`.
     - **Forested Hillside Canopy Shader (Kills Bald Green Hills!)**: On elevated surrounding hillsides (`elevM > 116.0` or `distOut > 10.0`), blend into high-frequency mottled Colchis woodland canopy colors (deep forest `#294c24`, sunlit oak `#497334`, cypress teal `#24482a` modulated by `0.11/m` crown-sized cellular/FBM noise + canopy self-shadow valleys + perturbed macro normals!) so hills read as lush forested ridges!
     - **Subtle Aerial Depth Scattering**: Gently shift distant ridges (`dist > 350m`) toward cool Imeretian blue-green atmospheric scatter before fog takes over.
   - **Instanced Foothill Horizon Ridge Trees (`terrain.js`)**:
     - Scatter `~380` lightweight crossed-card tree-cluster instances (`1` `InstancedMesh`, using `textures?.foliage?.broadleaf` or a compact self-contained procedural leafy canvas fallback, `alphaTest: 0.45`, `DoubleSide`, `castShadow: false` since they are 300–900m away!) along visible outer ridge crests surrounding the town (`dist 15m..260m` outside core DEM bounds where `y > 12m`), breaking up the smooth geometric hill silhouettes with real feathery forested skylines!
   - **Upgraded Greater Caucasus Horizon**: Increase `segments` from `96` to `240`, add multi-octave jagged alpine peak ridges, snow-line elevation shading in vertex colors/shader, and soft atmospheric haze blend into sky horizon.

---

### Package 4: `foliage-vehicle-eng`
**Owns ONLY**: `src/world/propsAndLife.js`

#### Engineering Tasks
1. **Photorealistic Instanced Botanical Trees (Zero Faceted `IcosahedronGeometry` Blobs!)**:
   - Build a reusable helper **`buildLeafCardCanopyGeo(lobeSpecs, cardsPerLobe, cardW, cardH, seed)`**:
     - For each canopy lobe `(ox, oy, oz, rx, ry, rz, aoBase)`: generate `N` slightly **arched/cupped `2×2` quad cards** (curved 12° so cards never vanish edge-on!) oriented at randomized pitch/yaw/roll distributed on & inside the ellipsoid surface.
     - **Spherical/Radial Blended Normals (Key to AAA Fluffy Foliage!)**: For every vertex `p` on a card, compute `radialN = normalize((p - lobeCenter) / vec3(rx, ry, rz) + vec3(0, 0.25, 0))`, blend `78% radialN + 22% cardNormal`, store in `normal` AND store `radialN` in a custom `aSphereNormal` vec3 attribute!
     - **Baked Interior Canopy AO Vertex Colors**: Assign per-vertex `color` from `0.50` (deep inner/bottom crown) to `1.08` (outer upper sunlit crown) × subtle per-card natural leaf hue variation (`±8%` warm-gold / olive-green shift).
     - Merge all cards of a tree species into **ONE single `BufferGeometry`** → ALL trees of a species render in **1 instanced leaf draw call + 1 instanced bark/branch draw call**!
   - Build a reusable helper **`buildBranchingTrunkGeo(trunkH, rBot, rTop, branches, radialSegs = 8)`**:
     - Tapered slightly flared trunk (`CylinderGeometry` with flared root base) + 3–5 angled forked primary limbs extending into the canopy lobes, merged into ONE `BufferGeometry` with clean cylindrical UVs mapped to `textures.foliage.barkDeciduous` / `barkPine` / `barkPalm` + normal maps!
   - **Shared `patchFoliageShader(material, windUniforms, opts)` (`onBeforeCompile` + Synced `customDepthMaterial`)**:
     - `alphaTest: 0.45`, `side: THREE.DoubleSide`, `vertexColors: true`, `roughness: 0.72` (real waxy June leaves catch subtle sunlit sky sheen!), `metalness: 0.0`.
     - **Vertex shader**: 2-frequency world-space wind sway (gentle trunk/bough bend `sin(uTime * 1.1 + worldPos.x * 0.15)` + fine leaf flutter `sin(uTime * 3.8 + worldPos.x * 1.4 + worldPos.z * 1.1)`) weighted by `smoothstep(1.5, 6.0, position.y)`.
     - **Synced `MeshDepthMaterial`**: Attach `mesh.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: leafTex, alphaTest: 0.45, side: THREE.DoubleSide })` patched with identical vertex wind displacement so trees cast **dappled moving leafy shadows**!
     - **Fragment shader**: Override `normal` after `#include <normal_fragment_maps>` using `normalize(mix(normal, normalize(vSphereNormalView), 0.72))` (keeps soft fluffy crown shading on BOTH sides of `DoubleSide` cards without black backfaces!) AND inject **backlit subsurface scattering translucency** (`float back = pow(clamp(dot(-geometryViewDir, uSunDirView), 0.0, 1.0), 3.0); reflectedLight.directDiffuse += diffuseColor.rgb * vec3(0.72, 0.90, 0.26) * back * 0.34;`)!
   - **Species-Specific Upgrades** (preserving 100% of existing exact tree positions & road clearances!):
     - **Broadleaf / Plane & Fig (`safeBroadleaf`)**: 4-branch forked trunk (`barkDeciduous`) + whitewashed lower collar where `isWhitewashed` + ~42 arched `foliage.broadleaf` leaf cards across 6 overlapping crown lobes.
     - **Himalayan Deodar Cedars (`safeCedar`)**: Tall tapering trunk + 5 drooping branch tiers (`barkPine`) + ~46 layered wide drooping `foliage.cedar` needle-bough cards with feathery horizontal tiered silhouettes (compare `sv63_miner_se.png` left!).
     - **Rustaveli Whitewashed Pines (`safePine`) & Silknet High-Canopy Pine**: Flared whitewashed lower trunk + reddish-brown `barkPine` upper trunk + forked high limbs + ~32 `foliage.pine` needle-tuft cards.
     - **Columnar Italian Cypresses & Arborvitae (`safeCypress`)**: Slender dark bark stem + ~26 vertically-stacked overlapping `foliage.cypress` feathered sprig cards.
     - **Chinese Windmill Fan Palms (`safePalm`)**: Tapered fibrous ringed trunk (`barkPalm` + normal map) + shaggy crown collar + **18 curved 4-segment arched fronds** mapped with serrated `foliage.palm` RGBA cutouts (`alphaTest: 0.42`, `DoubleSide`) + gentle frond sway!
     - **Shrubs, Privet Hedges, Wall Ivy & Wisteria**: Replace every remaining `makeOrganicLeafGeo` icosahedron on East Avaliani retaining walls, Central Hotel ivy lamp, West Avaliani grapevine pergola/hedge, and backyard bushes with compact multi-card alpha-cutout `foliage.ivy`, `foliage.wisteria`, and `foliage.broadleaf` clusters!
   - **Self-Contained Fallback**: If `roadsApi.textures?.foliage` is missing any key (e.g., before `pbr-materials-eng` merges), generate a clean procedural RGBA `CanvasTexture` fallback inside `propsAndLife.js` so builds never break!
   - **Curb-Edge Weed/Grass Tufts & Tree-Base Contact Shadows**:
     - Add 1 `InstancedMesh` of soft elliptical `foliage.contactShadow` ground decals under every street/park tree (`y = terrain + 0.04`, `depthWrite: false, polygonOffset: true`).
     - Add 1 `InstancedMesh` of ~180 subtle crossed `foliage.grassTuft` alpha-cutout weed/grass tufts tucked along East & West Avaliani retaining wall bases & unpaved verges (matching real `SV-25_compare.png` left!).
2. **Sculpted Clearcoat Parked Vehicles with Ground Contact Shadows (`src/world/propsAndLife.js`)**:
   - Replace stacked `BoxGeometry` bricks in `makeVehicle()` with **curved, beveled `THREE.ExtrudeGeometry` side-profile hulls** (`bevelEnabled: true, bevelThickness: 0.09, bevelSize: 0.07, bevelSegments: 3`, centered on X):
     - Distinct authentic side-profile `THREE.Shape` contours for: **European Sedan** (sloped hood, raked windshield, curved roofline, rear trunk deck), **Compact Hatchback** (rounded rear hatch), **Crossover SUV** (higher beltline, boxy rear + roof rails), and **Mercedes Sprinter / Ford Transit Marshrutka Van** (aerodynamic sloped nose, tall curved roof, recessed side glass band).
   - **Automotive PBR Materials**:
     - Car body paint: `THREE.MeshPhysicalMaterial({ color, roughness: 0.24, metalness: 0.48, clearcoat: 1.0, clearcoatRoughness: 0.07, envMapIntensity: 1.55 })`!
     - Car windows: `THREE.MeshPhysicalMaterial({ color: '#0d1720', roughness: 0.06, metalness: 0.08, clearcoat: 1.0, clearcoatRoughness: 0.04, reflectivity: 0.96, envMapIntensity: 1.85 })`!
     - Sculpted wheels: rounded rubber tire (`CylinderGeometry` 16 segs, `#1b1d20`, `roughness: 0.88`), recessed metallic rim barrel + 5-spoke silver alloy hub (`metalness: 0.85, roughness: 0.25`), dark wheel-well inner backing.
     - Crisp details: recessed front grille with chrome bar, multi-part glass headlight housings + amber turn-signal corners, red+amber wrap taillights, sculpted wing mirrors, windshield wipers, and a procedural **Georgian license plate `CanvasTexture`** (`GE` blue EU-style left bar + crisp `XX-000-XX` characters)!
   - **Vehicle Ground Contact-Shadow Decals**:
     - Inside `makeVehicle()`, add a ground-hugging shadow quad (`PlaneGeometry(W * 1.18, L * 1.08)`, rotated `-PI/2`, positioned at `y = 0.035`) with `MeshBasicMaterial({ map: contactShadowTex, transparent: true, opacity: 0.78, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 })`!
     - **Important**: Keep the contact-shadow material separate from `mergeStaticGroupByMaterial` OR allow `mergeStaticGroupByMaterial` to merge all vehicle contact shadows into ONE transparent shadow mesh (`renderOrder = 8`) so draw calls stay ultra-low!
3. **Articulated Pedestrians & Street Furniture Polish**:
   - Upgrade pedestrians slightly (head with dark hair cap, tapered jacket/shirt torso, arms, pants, dark shoes, plus small circular ground contact-shadow disc beneath each walker!) and give wood/concrete/iron furniture materials subtle normal maps from `roadsApi.textures.normals`.

---

### Package 5: `arch-realism-eng`
**Owns ONLY**: `src/world/landmarks.js`

#### Engineering Tasks
1. **Full PBR Facade Pipeline (Normal + Packed ORM with Sky-Reflecting Glass!)**:
   - Extract `const normTex = textures.normals || {}; const ormTex = textures.orm || {}; const fNorm = textures.facadeNormals || {}; const fOrm = textures.facadeOrm || {};`.
   - Write a clean helper **`makeFacadeMat(key, mapTex, opts)`** used across ALL 7 context facade materials AND ALL 52 hero facade materials:
     - Attaches `normalMap: fNorm[key] || null`, `normalScale: new THREE.Vector2(opts.nScale ?? 0.85, opts.nScale ?? 0.85)`.
     - Attaches packed ORM (`const orm = fOrm[key] || null`):
       - When `orm` is present: `aoMap: orm, aoMapIntensity: opts.aoIntensity ?? 0.78, roughnessMap: orm, roughness: 1.0, metalnessMap: orm, metalness: 1.0, envMapIntensity: opts.envIntensity ?? 1.25`!
       - When `orm` is absent: graceful fallback to `bumpMap: opts.fallbackBump || null, roughness: opts.roughness ?? 0.82, metalness: opts.metalness ?? 0.04`.
     - Result: **Every single dark window pane across all 60 photographic facades reflects the live physical PMREM sky & clouds**, while brick/stucco/stone stays tactile and matte, and the lowest 10% of every wall naturally darkens into the sidewalk!
2. **Physical Reflective Architectural Glass & Water Basins**:
   - Upgrade `mats.darkGlass`, `mats.frostedGlass`, `mats.translucentGlass`, `mats.greenPolycarb`, `mats.heroTerracottaGlass`, `mats.heroMarketGlass`, and `mats.waterBasin` to **`THREE.MeshPhysicalMaterial`**:
     - `darkGlass`: `color: '#112029', roughness: 0.07, metalness: 0.12, clearcoat: 1.0, clearcoatRoughness: 0.04, reflectivity: 0.95, envMapIntensity: 1.85`!
     - `heroTerracottaGlass` & `heroMarketGlass`: `clearcoat: 1.0, clearcoatRoughness: 0.06, roughness: 0.16, metalness: 0.25, envMapIntensity: 1.75` (with `fNorm`/`fOrm` so structural mullions stay matte while glass panels mirror the sky!).
     - `waterBasin` (Sanatorium Miner basalt fountain & park fountains): `color: '#1e4e4a', roughness: 0.06, clearcoat: 1.0, ior: 1.333, normalMap: normTex.water || null, normalScale: new THREE.Vector2(0.22, 0.22), envMapIntensity: 1.8, transparent: true, opacity: 0.90`.
   - Upgrade metallic & roof materials (`roofCopperScallop`, `roofMinerRust`, `roofCharcoalSeam`, `roofTerracotta`, `goldLetter`, `bronze`, `darkIron`, `galvanizedSteel`) with `normTex.roof` / `ormTex.roof` and `envMapIntensity: 1.2–1.5` so Magnolia's scalloped turquoise domes and rusted Stalinist roofs glint realistically in June sun!
3. **Eliminate Sterile Flat Plastic Stucco / Concrete / Trim Materials (`onBeforeCompile` Architectural Weathering + Ground-Base AO)**:
   - Give EVERY flat untextured architectural material (`crispWhite`, `warmCream`, `magnoliaStucco`, `parkHotelStucco`, `prometheusWhite`, `concreteGrey`, `weatheredConcrete`, `terracottaFin`, `mintStucco`, `peachStucco`, `terracottaStucco`, `ochreStucco`, `paleYellowStucco`, `sandstoneStucco`, `butanoMint`, `eaveTrimLight`, `eaveTrimDark`) a real tileable texture (`textures.stucco` or `textures.sidewalkConcrete`, `normalMap: normTex.stucco || normTex.sidewalk`, `normalScale: (0.45, 0.45)`)!
   - Write a shared **`applyArchitecturalWeathering(material, opts)`** `onBeforeCompile` patch (with `customProgramCacheKey`) applied to stucco, concrete, plinth, and context wall materials:
     - **World-Space Stucco Micro-Variation**: Subtle low-frequency world-space 3D noise (`±6%` tonal/warmth shift) so large flat side walls (like Terracotta-Fin's grey flank in `sv63_miner_se.png` and Magnolia's plaster piers in `SV-01_compare.png`) never look like uniform CGI color fills!
     - **Underside / Soffit & Roof-Eave Crevice Darkening**: Darken downward-facing normals (`smoothstep(-0.1, -0.85, vWorldNormal.y)`) by `0.76×` so balcony soffits (like Magniti's overhang in `SV-42_compare.png`!) and roof eaves sit in believable indirect shade!
     - **Subtle Vertical Water-Streak / Drip-Edge Weathering**: Faint vertical streaks modulated by world X/Z noise on weathered Soviet concrete (`weatheredConcrete`, `concreteGrey`, `terracottaSide`, `oldUnivermag`).
4. **3D Architectural Depth & Micro-Detail Upgrades (Preserving Exact Footprints & Hero Silhouettes!)**:
   - **Detailed Wall-Mounted AC Compressor Units**: Upgrade every blocky white AC box (e.g., on Magniti in `SV-42_compare.png`, Central Hotel, Park Hotel, residential balconies) to a clean multi-part mini-unit: beveled beige-grey metal casing (`weatheredConcrete`), recessed circular fan grille + fan blades + horizontal intake louver bars + thin insulated copper refrigerant pipe + steel L-brackets mounted to the wall!
   - **Balcony Depth, Drip Lips & Recessed Window Sills**: Add dark underside shadow/drip-edge trim beams along balcony overhangs (Magniti, Magnolia, Park Hotel, Nikala, Brick Neoclassical), subtle 3D projecting concrete cornices/stringcourses on multi-story context & hero buildings, and recessed dark jamb frames behind prominent 3D storefront glazing.
   - **Rooftop Realism (Zero Flat Empty Toy Roofs!)**:
     - Add instanced / bucketed **chimney stacks** (brick/stucco flues with metal rain caps) on hipped/gabled Georgian houses (`avaliani_house_*` + residential context buildings).
     - Add subtle **Galvanized Roof Rain Gutters & Vertical Corner Downspouts** on prominent hero eaves (`magnolia`, `brick_neoclassical`, `magniti_hotel`, `central_hotel_migel`, `sanatorium_miner`).
     - Add subtle **rooftop details** (elevator penthouses, dark roof vents, TV/satellite dishes, parapet flashing caps) on flat-roofed Soviet modernist & commercial blocks (`hotel_prometheus`, `old_univermag`, `brutalist_breeze`, `clean_house`, `nikora`, `silknet_white`) so aerial/overhead views and street silhouettes look authentically lived-in!
   - **Grounded Foundation Contact Trim**: Slightly darken `mats.stonePlinth` bottom foundation band (`aoMap` / weathered dark plinth `#8b867b` instead of pale `#b4aea2`) so every single one of the 168 OSM buildings sits heavily anchored into Tskaltubo's sidewalks and terrain!

---

## 5. Performance, Memory & `isSoftwareGL` Safety Budget

| Metric | Target Budget (Real GPU `standard`/`high`) | Target Budget (`isSoftwareGL` / SwiftShader Validation) |
|---|---|---|
| **Frame Rate** | `60 FPS` steady at `dpr <= 1.5` (`standard`) / `<= 2.0` (`high`) | Single-shot SV capture `< 1.2s` / frame; live gameplay responsive |
| **Draw Calls** | `< 260` total (all foliage merged to ~10 instanced meshes; vehicles/walls/furniture merged by material; manholes/drains/shadows instanced!) | `< 260` total |
| **Texture Disk Size** | `public/textures/` total `<= 18 MB` (existing 5.2 MB + ~6 MB facade PBR `_n`/`_orm` + ~4 MB surface PBR + ~2.5 MB foliage RGBA atlases) | Same assets, loaded via `THREE.DefaultLoadingManager` (`__texturesLoaded` gate preserved!) |
| **Shadow Map** | `2048×2048` (`standard`) / `4096×4096` (`high`) `PCFSoftShadowMap`, `autoUpdate: true`, texel-snapped `d = 78m` | `1024×1024` `PCFShadowMap`, **`autoUpdate: false`** (manual `needsUpdate = true` on SV render / time change / every 4th frame) |
| **Post-Processing** | Native r188 `HalfFloatType` 4× MSAA + `ContactAOPass` (12/16 taps) + `UnrealBloomPass` (`threshold: 1.12`) + `AgXToneMapping` | Native r188 `HalfFloatType` (capability-checked) + lightweight `ContactAOPass` (6 taps), **no Bloom**, automatic try/catch fallback to direct render |
| **Shader Compilation** | Every `onBeforeCompile` material **MUST** define a deterministic `customProgramCacheKey` to prevent program recompilation stalls | Same — zero runtime recompiles |

---

## 6. Measurable Visual Acceptance Criteria

Before declaring photorealism complete, verify via `npm run build` + headless Playwright validation captures (zero console errors, zero WebGL warnings, `failedTextures.length === 0`) against our before/after baseline (`v2_rebuild/`):

1. **Sky & IBL Reflection Check (`SV-01`, `gameplay_spawn_live`, `sv63_miner_se`)**:
   - Volumetric cumulus clouds with sunlit tops and shaded undersides visibly match real June 2026 Tskaltubo sky.
   - `scene.environment !== null`; Magnolia's dark arched windows, Terracotta-Fin's glass wall, Market Hall's glass barrel vault, car windshields/hoods, and river/fountain water visibly reflect the blue sky and white clouds!
2. **Shadows & Grounding Check (`SV-01`, `sv63_miner_se`, `SV-25`, `SV-42`)**:
   - Crisp directional shadows cast by buildings, trees (dappled leafy silhouettes!), utility poles, and streetlamps are clearly visible even in SwiftShader validation captures.
   - Zero "floating" parked cars, curbs, walls, or buildings: dark contact-shadow decals sit snugly beneath every car, curb-asphalt gutters show realistic crevice darkening, and `ContactAOPass` darkens architectural corners and overhangs.
3. **Botanical Foliage Check (`gameplay_spawn_live`, `sv63_miner_se`, `SV-25`)**:
   - ZERO faceted green `IcosahedronGeometry` Play-Doh blobs or flat triangular paper-plane palm fronds remain anywhere in the city.
   - Trees show textured bark trunks + limbs, lacy alpha-cutout leaf silhouettes letting sky peek through, soft spherical crown shading (no harsh X-card dark creases), warm backlit leaf glow, and serrated arched palm fronds.
4. **Surface & Horizon Realism Check (`gameplay_spawn_live`, `SV-25`, `walkthrough_sheet_1`)**:
   - Zero obvious asphalt tile repetition across Miner Junction Plaza, Rustaveli Roundabout, or Market Plaza; subtle wheel-track sheen, tar seams, weathered concrete sidewalks (`#cbc6bc` range, not glowing white), and cast-iron manhole/drain details are visible.
   - Background hills read as dense textured Colchis forested ridges with feathery ridge tree silhouettes breaking the horizon — ZERO bald smooth plastic green mounds!
5. **Architectural Materiality & Vehicle Craft Check (`SV-01`, `SV-42`, `walkthrough_sheet_2` #22–23)**:
   - Photographic building facades exhibit distinct normal relief on brickwork/cornices and glossy sky reflections on glass windows while plaster/stone remains matte.
   - Parked sedans, hatchbacks, SUVs, and marshrutkas show curved beveled automotive silhouettes, glossy clearcoat paint reflections, reflective windshields, detailed wheels/lights, and Georgian license plates.
6. **Zero Regression Guardrails**:
   - All `window.__setSVCamera`, `window.__waitSVReady`, `window.__svInfo`, `window.__worldReady`, `window.__texturesLoaded` hooks remain 100% intact.
   - `npm run build` succeeds cleanly with zero unresolved imports or Three.js deprecation warnings (specifically ZERO `Sky: "turbidity" has been deprecated` warnings!).
