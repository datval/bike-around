# Bike Around Tskaltubo — End-to-End Photorealism, Visual & Gameplay Validation Report (V3 Photorealism — FINAL VERIFIED)

**Validator:** `@realism-validator` (independent ruthless QA; zero source code edits)  
**Production Build Verified:** `npm run build` (`797ms`, `dist/assets/index-Ch0T1Qss.js`, served live at `http://localhost:5175/`)  
**Blueprint Audited Against:** [`docs/photorealism_plan.md`](photorealism_plan.md) (all 5 engineering packages + Section 6 Measurable Visual Acceptance Criteria)  
**Reference Inventory:** [`docs/streetview_inventory.json`](streetview_inventory.json) (`SV-01`..`SV-62`, 62 exact snapped June 2026 Google Street View + photosphere stations) **+** `SV-63` (Miner Junction SE looking back toward Terracotta-Fin Hall & Sanatorium Miner Gatehouse vs real June 2026 `final_step_20.png`)

### Verified V3 Photorealism Evidence Artifacts
All screenshots and JSON telemetry live under `/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/e046cd75-ed9c-4d8b-900f-9e76efc05a1e/scratch/validation/v3_realism/`:
- **Live Gameplay & Time-of-Day Showcase (Afternoon `15:30` / `930` min, Golden Hour `18:20` / `1100` min, Night `22:30` / `1350` min):** `gameplay_spawn_live.png`, `gameplay_golden.png`, `gameplay_night.png`, stitched in `tod_sheet.png`
- **Suite A — 24-Frame Sequential Rider-View Walkthrough (`960x540`, rider eye `1.75m`, `62°` vFOV):** `walkthrough_sheet_1.png` (Frames `01`–`12`), `walkthrough_sheet_2.png` (Frames `13`–`24`), raw frames in `walkthrough_raw/wt_01.png`..`wt_24.png`
- **Suite B — 6 High-Altitude 95m Overhead 3D Checks (`pitch -86°`, `fov 65°`, North-up):** `overhead_sheet.png`, raw frames in `overhead_raw/OH-01.png`..`OH-06.png`
- **Suite C — Full 62-Station Side-by-Side Street View vs 3D + `SV-63` Miner Junction SE:** `sheets/sheet_01.png`..`sheet_16.png`, `sv63_miner_se.png`, raw/pairs in `raw/` & `pairs/`
- **Suite D — V2 Rebuild Before vs V3 Photorealism After Showcase (6 Key Views):** `before_after_realism.png` (`gameplay_spawn_live`, `SV-01`, `sv63_miner_se`, `SV-25`, `SV-42`, `SV-50`)
- **Telemetry Logs:** `live_ab_summary.json`, `capture_summary.json`

---

## Executive Summary — Validation Progression (V2 → V3 Pass 1 → V3 Pass 2 Final)

| Metric | V2 Rebuild (Baseline) | V3 Pass 1 (Initial Photorealism Audit) | **V3 Pass 2 (Final Verified)** |
|---|---|---|---|
| Production Build (`npm run build`) | PASS (`749ms`, `index-CwW2LJ8b.js`) | PASS (`747ms`, `index-D1Kk0m6v.js`) | **PASS (`797ms`, `index-Ch0T1Qss.js`)** |
| Console Errors / Console Warnings | `0 / 2` (`THREE.Clock`) | `0 / 2` (`THREE.Clock`) | **`0 / 0`** (Zero `THREE.Clock`, zero `Sky: turbidity`) |
| Page Errors / WebGL `gl.getError()` / Shader Compile Errors | `0 / 0 / 0` | `0 / 0 / 0` | **`0 / 0 / 0`** (`100` compiled programs clean) |
| Failed HTTP Requests / Failed Textures | `0 / 0` (`88+` textures) | `0 / 0` (`242/242` HTTP 200) | **`0 / 0`** (**`242 / 242` textures HTTP 200**) |
| `public/textures/` Disk Budget (`<= 18 MB`) | `5.2 MB` | `14.57 MB` | **`14.64 MB`** (`243` files, `<= 18 MB` PASS) |
| Physical Sky + PMREM IBL (`scene.environment !== null`) | `false` (unlit flat skyDome) | `true` (grey W/N azimuth washout) | **`true`** (vivid cobalt-azure June sky + cumulus on ALL 8 azimuths) |
| Tone Mapping & Post-Processing | ACES, no AO/post | `AgXToneMapping` + `ContactAOPass` (`HalfFloatType`) | **`AgXToneMapping` (`0.90`) + `ContactAOPass` (`HalfFloatType`)** |
| Live Shadow Casting (Even on `isSoftwareGL`) | Disabled on `isSoftwareGL` | Buildings only (`36` calls, **`0` prop/tree casters**) | **FULL (`65` calls, `18` instanced calls, `153` casters incl. dappled trees/poles/cars)** |
| Live Draw Calls / Triangles (Riding Main Scene Pass) | ~`3,000+` unmerged / low-poly | `342` calls / `986,720` tris (`368` scene meshes) | **`270` calls** (`252` world + bike/sky; `740,440` tris; `280` scene meshes; `-72` calls & `-246k` tris vs Pass 1) |
| Live Gameplay Flow (Spawn → Ride → Pedal → ToD) | PASS (`0.128m` pedal) | PASS (`0.053m` pedal) | **PASS** (`(120.23, 203.72)` hdg `6.8°`, `0.853m` pedal via `THREE.Timer`, Afternoon / `18:20` Golden / `22:30` Night clean) |
| Suite A — 24-Frame Sequential Rider Walkthrough | `24 / 24` PASS | `17 / 24` (tar snakes, sticks, grey W sky, doorframe) | **`24 / 24` PASS (100%)** |
| Suite B — 6 High-Altitude 95m Overheads | `6 / 6` PASS | `5 / 6` (asphalt tar snakes on `OH-01`/`OH-02`) | **`6 / 6` PASS (100%)** |
| Suite C — Full 63-Station Street View vs 3D (`SV-01`..`SV-63`) | `63 / 63` PASS | `48 / 63` (15 views with Pass 1 polish defects) | **`63 / 63` PASS (100%)** |
| Suite D — V2 Before vs V3 After Showcase | Baseline | Captured (`before_after_realism.png`) | **`6 / 6` Showcase Pairs Verified Spotless** |
| Open P0 / P1 Defects | `0` (V2 baseline) | `5` tickets bounced (`#78`: `V3-1`..`V3-5`) | **`0` Open Defects** |

> **Draw-Call Budget Note:** After Pass 2 merging (`roadsAndWater.js` `77 → 23`, `propsAndLife.js` `127 → 91`, `landmarks.js` `2,845 → 161`), the entire city world renders in **`252` world draw calls** (`270` total in live riding including the 16-mesh first-person bike handlebar, sky dome, and starfield; `288` in wide `85°` `SV-01` panorama; `+1` `ContactAOPass` + `+1` AgX output blit). The remaining ~161 landmark calls reflect the 60 distinct photographic hero building facades + PBR glass/roof/stucco buckets, staying lean and responsive across GPU and SwiftShader.

---

## Section 6 Measurable Visual Acceptance Criteria — Verified Results

| # | Criterion (`docs/photorealism_plan.md` Section 6) | Result | Verified Evidence |
|---|---|---|---|
| **1** | **Sky & IBL Reflections (`SV-01`, `gameplay_spawn_live`, `sv63_miner_se`)**: Volumetric cumulus clouds with sunlit tops & shaded undersides; `scene.environment !== null`; Magnolia windows, Terracotta-Fin glass wall, Market Hall barrel vault, car paint/windshields, and fountain/river water reflect blue sky & clouds. | **PASS** | `hasEnvironment: true`, `skyCloudDetected: true`; vivid June cobalt-azure sky + sculptural white cumulus visible across ALL 8 azimuths (`SV-01`..`SV-63`, `walkthrough_sheet_1/2`, `tod_sheet`); crisp sky reflections confirmed on `SV-01` Magnolia arched glass & copper domes, `SV-15`/`SV-19` Terracotta glass, `SV-18` Miner basalt fountain, `SV-48` Nikala tower, `SV-50` Market barrel vault, and clearcoat vehicles. |
| **2** | **Shadows & Grounding (`SV-01`, `sv63_miner_se`, `SV-25`, `SV-42`, `tod_sheet`)**: Crisp directional shadows cast by buildings, trees (dappled leafy silhouettes), utility poles, and streetlamps visible even in SwiftShader captures; zero floating cars/curbs/buildings; contact shadows & `ContactAOPass`. | **PASS** | `153` shadow-casting meshes (`106` landmarks + `45` props incl. all primary instanced canopies/trunks/poles/walls/vehicles + `2` roads), `65` shadow calls (`18` instanced) active even on `isSoftwareGL`; dappled leafy tree shadows clearly visible in `gameplay_spawn_live`, `gameplay_golden`, `SV-03`, `SV-04`, `SV-16`, `SV-17`, `SV-21`, `SV-25`, `sv63_miner_se`, `OH-01`..`OH-06`; snug vehicle contact shadows (`SV-01`, `SV-29`, `SV-37`, `SV-38`, `SV-43`, `SV-58`), curb-asphalt darkening, and `ContactAOPass` grounded corners/overhangs (`SV-42`). |
| **3** | **Botanical Foliage (`gameplay_spawn_live`, `sv63_miner_se`, `SV-25`, `SV-02`, `SV-04`, `SV-06`, `SV-61`)**: ZERO faceted `IcosahedronGeometry` / `DodecahedronGeometry` / `ConeGeometry` Play-Doh flora; textured bark + tucked limbs, lacy halo-free alpha-cutout leaves, soft spherical crown shading, backlit translucency, serrated arched palm fronds, lush privet/ivy/wisteria. | **PASS** | `0` `IcosahedronGeometry` or `DodecahedronGeometry` flora anywhere in codebase; feathered Himalayan deodar cedars (`SV-16`, `SV-17`, `sv63_miner_se`), lacy broadleaf & whitewashed pines (`gameplay_spawn_live`, `SV-03`), serrated 28-frond Canary palm (`SV-04`) & Chinese windmill fan palms (`SV-25`, `SV-27`, `SV-30`), lacy Park Hotel arborvitae (`SV-02`), trailing Post Office ivy (`SV-06`), blooming lavender wisteria (`SV-32`), and lush sunlit West Avaliani privet hedge (`SV-61`, `SV-62`), zero mipmap halos, zero protruding brown branch sticks. |
| **4** | **Surface & Horizon Realism (`gameplay_spawn_live`, `SV-25`, `SV-49`, `SV-53`, `SV-55`, `SV-62`, `walkthrough_sheet_1`)**: Zero asphalt tiling or swirling cracks; weathered concrete sidewalks (`#cbc6bc` range, not glowing white) with slab joints; cast-iron manholes & storm-drain grates; dense Colchis forested hills & ridge groves (zero bald smooth green mounds). | **PASS** | Seamless matte weathered Georgian asphalt with fine aggregate grain & localized hairline wear across all plazas (`OH-01`..`OH-06`, `sv63_miner_se`), non-glowing weathered concrete sidewalks with antialiased slab joints, cast-iron manholes (`wt_12`, `wt_24`, `SV-53`) and curb storm-drain grates (`SV-49`, `wt_14`, `wt_15`), plus deep Colchis woodland splatting + `1,017` billowing ridge forest groves crowning distant hills (`SV-03`, `SV-07`, `SV-55`, `SV-59`, `SV-61`, `SV-62`, `wt_20`–`wt_24`). |
| **5** | **Architectural Materiality & Vehicle Craft (`SV-01`, `SV-21`, `SV-37`, `SV-42`, `SV-50`, `wt_22`–`23`)**: PBR normal relief & sky-reflecting ORM glass on all 60 photographic facades; clean weathered plaster/stucco; multi-part AC units, gutters, chimneys, rooftop HVAC; sculpted beveled clearcoat sedans/hatchbacks/SUVs/marshrutkas with alloy wheels & Georgian plates. | **PASS** | Crisp stone/brick/plaster normal relief & glass sky reflections across all 60 facades (`SV-08`, `SV-14`, `SV-29`, `SV-33`, `SV-38`, `SV-42`, `SV-44`, `SV-48`, `SV-50`, `SV-60`); clean wire-free plaster on Miner fluted piers (`SV-21`, `sv63_miner_se`); detailed fan-grille AC condensers (`SV-26`, `SV-33`, `SV-37`, `SV-42`, `SV-44`, `SV-46`), rooftop chimneys/HVAC (`OH-01`..`OH-06`), flush beveled clearcoat cars/vans/marshrutkas with 5-spoke alloys & `GE` plates (`SV-01`, `SV-29`, `SV-37`, `SV-38`, `SV-43`, `SV-50`, `SV-58`). |
| **6** | **Zero Regression Guardrails**: All `window.__*` hooks intact; `npm run build` clean; zero console errors, zero deprecation warnings (`THREE.Clock` / `Sky.turbidity`), zero Georgian sign legibility regressions, zero road/sidewalk/intersection/T-junction regressions. | **PASS** | All `window.__setSVCamera`, `__worldToLatLon`, `__setSVTime`, `__waitSVReady`, `__exitSVCamera`, `__svInfo`, `__worldReady`, `__texturesLoaded` hooks verified; `0` console errors, `0` console warnings, `0` WebGL errors; all Georgian signs (`SV-01`, `SV-29`, `SV-37`, `SV-38`, `SV-42`, `SV-43`, `SV-46`, `SV-47`, `SV-48`, `SV-58`) sharp & legible; `SV-03`/`SV-20`/`SV-55` 100% preserved. |

---

## Defects Caught in V3 Pass 1 (`#78`) & Independently Re-Verified Fixed in Pass 2

During Pass 1 visual & telemetry validation, 5 multi-part tickets covering 12 concrete defects were bounced directly to exact package owners and independently re-verified **100% RESOLVED** in Pass 2:

| Ticket | Severity | Owner | Defects Caught in V3 Pass 1 | Pass 2 Visual & Telemetry Verification |
|---|---|---|---|---|
| **V3-1** | P1 | `@lighting-post-eng` (`#81`) | (a) Deprecated `new THREE.Clock()` (`src/main.js:996`) emitted console warnings; (b) per-channel shoulder compression + low cloud scale washed West/North/NW skies (`SV-12`, `SV-13`, `SV-14`, `SV-48`, `SV-50`) into dull overcast grey. | **RESOLVED & VERIFIED**: Replaced with r188 `THREE.Timer` (`0` console warnings, live pedaling `0.853m` verified); luminance-preserving sky calibration + `cloudScale: 0.00042` delivers vivid cobalt-azure June sky + crisp white cumulus clouds on ALL compass headings (`SV-01`..`SV-63`, `walkthrough_sheet_1/2`, `tod_sheet`). |
| **V3-2** | P1 | `@pbr-materials-eng` (`#79`) | `public/textures/materials/stucco_real.jpg` contained two crossing black overhead power lines & a vertical seam, printing dark diagonal X-scratches across every Sanatorium Miner fluted pier (`SV-21`, `sv63_miner_se`). | **RESOLVED & VERIFIED**: Replaced with mathematically seamless `generate_clean_stucco_tile(512)` + regenerated `stucco_normal.jpg`, `stucco_orm.jpg` (`subsampling=0`), `stucco_bump.jpg`; `SV-21` & `sv63_miner_se` Miner piers are 100% clean, `242/242` HTTP 200, `14.64 MB`. |
| **V3-3** | P1 | `@road-terrain-shader-eng` (`#82`) | (a) Low-frequency `rwTarCrack` drew giant dark swirling contour snakes across Rustaveli/Miner/Tsereteli plazas (`SV-12`–`SV-16`, `sv63`, `OH-01`/`OH-02`); (b) `ROADS` emitted `77` draw calls; (c) distant hills (`SV-07`, `SV-55`, `SV-61`, `SV-62`) looked bare with tiny lollipop ridge trees. | **RESOLVED & VERIFIED**: High-frequency localized hairline asphalt wear + fine grit (`OH-01`/`OH-02`, `sv63`, `wt_05`–`wt_06` spotless); `ROADS` merged **`77 → 23` draw calls** with `0` T-junction cracks; deep Colchis woodland terrain shader + `1,017` billowing ridge groves richly forest `SV-07`, `SV-55`, `SV-59`, `SV-61`, `SV-62`. |
| **V3-4** | **P0** / P1 | `@foliage-vehicle-eng` (`#83`) | (a) **P0**: `52` `quality !== 'low'` checks disabled `castShadow` on ALL trees/poles/walls/cars in `isSoftwareGL` (`PROPS (low): castCalls: 0`); (b) stiff brown branch sticks poked outside cedar/pine/broadleaf crowns (`SV-03`, `SV-16`, `SV-17`, `sv63`, `gameplay_spawn_live`); (c) dark boxy privet hedge (`SV-61`/`SV-62`); (d) `SV-37` Silknet teal van rear wheel sunk into slope; (e) `PROPS` emitted `127` calls / `666k` tris. | **RESOLVED & VERIFIED**: Unconditional `castShadow = true` (`45` prop casters, `18` instanced shadow calls live in SwiftShader — crisp dappled tree shadows in `tod_sheet`, `SV-03`, `SV-16`, `SV-17`, `sv63`, `OH-01`..`06`); all branches nested strictly inside foliage lobes; lush sunlit leafy privet hedge (`SV-61`/`SV-62`); 4-wheel terrain-aligned Silknet teal van sits flush (`SV-37`); `PROPS` trimmed **`127 → 91` calls** & **`666k → 415k` tris**. |
| **V3-5** | P1 | `@arch-realism-eng` (`#80`) | (a) Misaligned floating black rectangular doorframes stuck out on Red-Brick Row Center (`SV-09`, `gameplay_spawn_live`); (b) leftover low-poly geometric flora remained in `landmarks.js` (`SV-02` Park Hotel `ConeGeometry` trees, `SV-04` spiky 4-sided pyramid roundabout palm, `SV-06` Post Office `DodecahedronGeometry` vine balls). | **RESOLVED & VERIFIED**: Floating `SV-09` doorframes removed (`SV-09`, `gameplay_spawn_live` clean); replaced with alpha-cutout arborvitae shrubs (`SV-02`), 28-frond serrated Canary Island Date Palm + leafy boxwood ring (`SV-04`), and cascading Colchis ivy clusters (`SV-06`) with synced `customDepthMaterial` dappled shadows. |

---

## Suite A (24-Frame Walkthrough), Suite B (6 Overheads) & Suite D (Before/After) Summary

- **Live Gameplay & Time-of-Day (`tod_sheet.png`, `gameplay_spawn_live.png`, `gameplay_golden.png`, `gameplay_night.png`) — PASS:**
  - Afternoon (`15:30`): Crisp cobalt-azure sky + cumulus, dappled tree shadows across Central Park lawn & sidewalk, clean Red-Brick Row limestone bays, weathered asphalt with manhole cover, HUD + minimap + handlebar bell crisp, live `ArrowUp` pedaling verified (`0.853m`).
  - Golden Hour (`18:20` / `1100` min): Warm amber low-angle sun + PMREM sky rebake + elongated building & dappled tree shadows stretching halfway across Shota Rustaveli St.
  - Night (`22:30` / `1350` min): Crisp 420-star night shell, deep moonlit IBL, warm glowing streetlamps and illuminated shop windows.
- **Suite A (`walkthrough_sheet_1.png`, `walkthrough_sheet_2.png`) — 24 / 24 PASS:**
  - `01`–`12` (Rustaveli Spawn, Magnolia East `8.2m`, Roundabout NE, Brick Row, Prometheus, Miner Junction all turns, East Avaliani entry): Seamless weathered asphalt (zero tar snakes, zero T-junction slivers), crisp June 2026 Miner markings, clean plaster Miner piers, lush tucked-branch canopies casting dappled shadows, reflective Terracotta glass, continuous weathered concrete sidewalks.
  - `13`–`24` (East Avaliani → Tsereteli Junction → Clean House/Magniti → Public School/Sesili → Imereti Sq → Central Bazaar → Market Hall SW Flank → West Avaliani Maroon Fence & Butano): Rich cobalt-blue sky & cumulus on every W/NW heading, cast-iron manholes & curb storm drains, wide-open clear intersections, flush Silknet teal van, clearcoat cars/marshrutkas, and lush forested background hills.
- **Suite B (`overhead_sheet.png` — `OH-01`..`OH-06`) — 6 / 6 PASS:**
  - Zero road/sidewalk/T-junction regressions, zero cars inside intersections or sidewalks, detailed rooftop HVAC/chimneys/parapets on every block, dappled canopy shadows across all parks and corridors, and dense forested Colchis hills framing West Avaliani (`OH-06`).
- **Suite D (`before_after_realism.png`) — 6 / 6 Showcase Pairs Verified:**
  - Side-by-side V2 Rebuild vs V3 Photorealism comparisons confirm dramatic visual leaps across `gameplay_spawn_live`, `SV-01` (Magnolia + clearcoat cars + sky reflections), `sv63_miner_se` (Miner cedars + clouds + clean piers + dappled shadows), `SV-25` (East Avaliani leafy trees/palms + weathered concrete sidewalks), `SV-42` (Magniti PBR stucco + detailed AC + balcony overhang AO), and `SV-50` (Market Hall glass barrel-vault reflections + beveled marshrutkas + forested ridge backdrop).

---

## Suite C — Full 63-Station Street View vs 3D Validation Matrix (`SV-01` .. `SV-63`)

| ID | Zone | Label | V3 Status | Photorealism & Zero-Regression Notes |
|---|---|---|---|---|
| `SV-01` | Zone 1 | Restaurant Magnolia — South Frontal | **PASS** | Cobalt sky + cumulus, sky-reflecting arched windows, copper domes, sculpted clearcoat cars + contact shadows, legible `მაგნოლია ★ MAGNOLIA`. |
| `SV-02` | Zone 1 | Park Hotel Tskaltubo — South Frontal | **PASS** | Low-poly cones replaced by lacy alpha-cutout arborvitae; textured stucco, wing ACs, dappled shadows & vivid sky. |
| `SV-03` | Zone 1 | Rustaveli St Looking East Past Park Hotel | **PASS** | Tucked whitewashed pine limbs, crisp dappled shadows on grass & concrete sidewalk, lush distant woodland hills, `8.2m` plain asphalt. |
| `SV-04` | Zone 1 | Rustaveli Roundabout Looking ENE | **PASS** | 28-frond serrated Canary Island Date Palm + ringed palm bark + leafy boxwood hedge ring + dappled lawn shadow. |
| `SV-05` | Zone 1 | Central Park Monumental Gates | **PASS** | 6 Soviet pylons, weathered stone relief, lacy deodar cedars & broadleaf canopies casting dappled shadows. |
| `SV-06` | Zone 2 | Abandoned Soviet Post Office — South | **PASS** | Reflective glazed stairwell draped in lacy alpha-cutout Colchis ivy (dodecahedron balls gone!), breeze-block PBR relief, curved ramp. |
| `SV-07` | Zone 2 | Post Office — SE Corner & Junction | **PASS** | Clean seamless Rustaveli asphalt, vivid blue sky, forested background hills west of Post Office. |
| `SV-08` | Zone 2 | Red-Brick Row — South Brick Wing | **PASS** | Brick & limestone PBR normal relief, glossy sky-reflecting windows, terracotta tile roof, crisp balustrade. |
| `SV-09` | Zone 2 | Red-Brick Row — Center Limestone | **PASS** | Floating black doorframes removed; clean limestone ashlar relief, recessed reflective windows & stone steps. |
| `SV-10` | Zone 2 | Red-Brick Row North Wing & Nektari | **PASS** | Textured brick/plaster wings, Nektari/Magti backdrop, vivid cumulus sky & weathered curb. |
| `SV-11` | Zone 2 | Rustaveli St Corridor Looking South | **PASS** | Lush feathery Central Park canopies + dappled shadows, weathered plain asphalt & concrete sidewalks. |
| `SV-12` | Zone 2 | Rustaveli Sq — Orion & Prometheus | **PASS** | Vivid cobalt sky + cumulus clouds matching June photo, subtle weathered asphalt (no tar snakes), Hotel Prometheus reflections. |
| `SV-13` | Zone 2 | Rustaveli Sq NW — Prometheus & Terracotta | **PASS** | Crisp NW blue sky & clouds, clean asphalt forecourt, Terracotta-Fin light-grey granite plinth & wedge silhouette. |
| `SV-14` | Zone 2 | Old Univermag (Argonauts Bas-Relief) | **PASS** | Rich weathered stone/concrete PBR normal relief + vertical drip streaks, Argonauts relief, crisp blue sky. |
| `SV-15` | Zone 2 | Terracotta-Fin HOTEL Hall — East Frontal | **PASS** | Crisp sky & cloud reflections across `MeshPhysicalMaterial` curtain glass, weathered concrete fins & light-grey granite steps. |
| `SV-16` | Zone 3 | Sanatorium Miner — Arched Gatehouse | **PASS** | Feathery deodar cedars & broadleaf canopies (zero protruding sticks!), dappled tree shadows, clean asphalt & flush twin Gatehouse. |
| `SV-17` | Zone 3 | Miner Gatehouse Close-Up | **PASS** | Protruding cedar branch stick gone; rich dappled leafy shadows carpeting lawn & paved driveway. |
| `SV-18` | Zone 3 | Sanatorium Miner — Courtyard & Fountain | **PASS** | Animated Fresnel sky-reflecting basalt fountain water, curved colonnade palace & crisp blue June sky. |
| `SV-19` | Zone 4A | Avaliani Entry (0m) — Looking NW | **PASS** | Sky-reflecting Terracotta curtain glass left, clean Miner fluted piers + lacy trees right, crisp acute V-gore. |
| `SV-20` | Zone 4A | East Avaliani (+25m) — Terracotta North | **PASS** | Weathered concrete panels + vertical water streaks, Midea billboard, detailed ACs, beveled clearcoat vans, 100% V2 fidelity preserved. |
| `SV-21` | Zone 4A | East Avaliani (+25m) — Miner Fence | **PASS** | Clean wire-free lime plaster on fluted urn piers (X-scratches gone!), teal iron spears & dappled park canopy shadows. |
| `SV-22` | Zone 4A | East Avaliani (+45m) — Looking NW | **PASS** | Feathery Italian cypress & broadleaf crowns, weathered concrete sidewalks with slab joints, poles & overhead cables. |
| `SV-23` | Zone 4A | East Avaliani (+65m) — Miner Stone Wall | **PASS** | Tactile stone-block normal relief, lacy canopy & dappled shadows, rusted arched gate & ochre house behind. |
| `SV-24` | Zone 4A | East Avaliani (+65m) — House #3 & Cypress | **PASS** | Feathery columnar cypress, terracotta tile roof, stepped limestone wall & weathered SW sidewalk. |
| `SV-25` | Zone 4A | East Avaliani (+65m) — NW Corridor | **PASS** | Serrated fan palms, lacy trees, dappled shadows, non-glowing weathered concrete sidewalks & matte Georgian asphalt. |
| `SV-26` | Zone 4A | East Avaliani (+95m) — Cream & Ochre | **PASS** | Detailed multi-part wall AC units, rooftop chimneys, textured plaster & crisp balcony railings behind NE sidewalk. |
| `SV-27` | Zone 4A | East Avaliani (+95m) — Mint Bay House | **PASS** | Serrated Chinese windmill fan palm + ringed bark, chimneyed Georgian house & weathered limestone wall. |
| `SV-28` | Zone 4A | East Avaliani (+115m) — Dark-Gable & Beige | **PASS** | Tucked broadleaf branches, textured bark trunks, limestone wall & crisp sky. |
| `SV-29` | Zone 4A | East Avaliani (+135m) — Khinkali House+ | **PASS** | Deep cobblestone PBR relief, glossy arched glass, clearcoat van/sedan, legible `ხინკლის სახლი +` & unobstructed doorway. |
| `SV-30` | Zone 4A | East Avaliani (+135m) — Long Beige House | **PASS** | Feathery windmill fan palms, chimneyed houses, weathered bench & clean SW sidewalk. |
| `SV-31` | Zone 4A | East Avaliani (+135m) — Corridor WNW | **PASS** | Crisp climbing plain asphalt, curb storm drain, dappled pole/tree shadows & lavender wisteria ahead right. |
| `SV-32` | Zone 4A | East Avaliani (+170m) — Wisteria & Central | **PASS** | Dense alpha-cutout clinging ivy + lavender blooms on lamp, cascading wisteria wall & Central Hotel East. |
| `SV-33` | Zone 4A | Central Hotel & Cafe Migel — Straight-On | **PASS** | Sky-reflecting dark glass storefront & stairwell, detailed multi-part ACs, weathered plaster & stone plinth. |
| `SV-34` | Zone 4A | East Avaliani (+170m) — Red-Orange Gate | **PASS** | Alpha-cutout vine-draped red gate arch, lacy broadleaf tree & weathered retaining wall. |
| `SV-35` | Zone 4A | East Avaliani (+175m) — WNW to Nikora | **PASS** | Seamless corridor, weathered sidewalks, Nikora maroon storefront, clearcoat forecourt cars & vivid sky. |
| `SV-36` | Zone 4B | Mid Avaliani (+205m) — Nikora & Pavilion | **PASS** | Feathery cypress, crisp `ნიკორა` signage, sculpted clearcoat cars with contact shadows & Georgian plates. |
| `SV-37` | Zone 4B | Mid Avaliani (+225m) — Silknet South End | **PASS** | Flush-seated teal Vito van on flat apron, unobstructed `SILKNET | GEOCELL` sky-reflecting storefront, detailed AC, crisp pine trunk. |
| `SV-38` | Zone 4B | Tsereteli St — Silknet 38.4m West Front | **PASS** | Legible `HOTEL IMERETI`, `IMPEX`, `ინტელექსპრესი`, `სილქნეტი`; clearcoat cars with `GE` plates & contact shadows; crisp clouds. |
| `SV-39` | Zone 4B | Tsereteli St — Magniti East Elevation | **PASS** | Textured sandstone & cream stucco, `CRYSTAL` sign, galvanized rain gutter & downspout, crisp blue sky. |
| `SV-40` | Zone 4B | Mid Avaliani (+225m) — Junction WNW | **PASS** | Wide-open Tsereteli intersection, crisp WNW blue sky & cumulus clouds, weathered red-white crosswalks. |
| `SV-41` | Zone 4B | Clean House East Walkway & Umbrella | **PASS** | Sculpted clearcoat SUVs & sedans with alloy wheels + contact shadows, lacy corner tree & readable `სუფთა სახლი`. |
| `SV-42` | Zone 4B | Magniti SW Frontal — Straight-On | **PASS** | Tactile stucco weathering, balcony overhang soffit AO, detailed fan-grille AC unit, crisp red `მაგნიტი` & sky-reflecting glass. |
| `SV-43` | Zone 4B | Clean House & Barbershop — North Frontal | **PASS** | Crisp yellow `სუფთა სახლი` fascia, clearcoat forecourt cars with Georgian plates & vivid sky. |
| `SV-44` | Zone 4B | Tskaltubo Public & Art School | **PASS** | Deep cut-limestone ashlar normal relief, detailed AC condensers, flush curb clearcoat sedans & clean sidewalk. |
| `SV-45` | Zone 4B | Bank of Georgia & Market "Sesili" | **PASS** | Sky-reflecting central glass bay, rooftop chimneys, `მარკეტი სესილი` & clearcoat parked cars. |
| `SV-46` | Zone 5 | Imereti Sq — Pastry House "Aphrodite" | **PASS** | Legible `ნამცხვრის სახლი აფროდიტე` & `ლუდის გალერეა BEER GALLERY`, detailed AC, terracotta tile roof & blue sky. |
| `SV-47` | Zone 5 | Imereti Sq — South Bazaar Row | **PASS** | Crisp `BEER GALLERY` & `სილამაზის სალონი მერლინი`, vibrant signage under AgX, cumulus clouds. |
| `SV-48` | Zone 5 | Imereti Sq — Nikala Hotel & Pharmadepot | **PASS** | Glossy sky reflections on sage glass tower, legible `ფარმადეპო + PHARMADEPOT` & rooftop `HOTEL NIKALA`, cobalt sky. |
| `SV-49` | Zone 5 | Imereti Sq East — Credo Bank Frontal | **PASS** | Sky-reflecting curtain glazing, cast-iron curb storm-drain grate in foreground gutter, clean weathered sidewalk. |
| `SV-50` | Zone 5 | Central Bazaar — Market Hall SE Gable | **PASS** | Vivid sky & cloud reflections across `MeshPhysicalMaterial` barrel vault, forested hills behind, sculpted clearcoat marshrutkas. |
| `SV-51` | Zone 5 | Central Bazaar — Market Plaza Strip | **PASS** | Clean plaza weathering, Ori Nabiji/PSP/Aversi storefronts, grounded produce umbrellas & blue sky. |
| `SV-52` | Zone 5 | West Bazaar — 2-Story Bazaar Gallery West | **PASS** | Crisp gallery arches, terracotta tile roof, weathered plaster & shadowed courtyard concrete. |
| `SV-53` | Zone 5 | West Bazaar — Market Hall SW Flank | **PASS** | Cast-iron circular manhole cover in lane, continuous concrete sidewalk, sculpted marshrutka & forested distant ridge. |
| `SV-54` | Zone 5 | West Bazaar — Market Annex Bakery Passage | **PASS** | Open Market L-notch passage preserved, reflective ribbed glazing & weathered masonry relief. |
| `SV-55` | Zone 5 | West Avaliani (+465m) — Annex & Chimney | **PASS** | Pebbledash wall, wavy asbestos roof, rusty chimney & 2F annex 100% preserved, backed by lush billowing Colchis woodland ridge. |
| `SV-56` | Zone 5 | West Avaliani (+465m) — Maroon Fence | **PASS** | Weathered corrugated metal fence relief, lacy broadleaf & cypress crowns, clean SW concrete sidewalk. |
| `SV-57` | Zone 5 | West Avaliani (+495m) — Bus Wall & Fig | **PASS** | Deep weathered concrete & hollow-core slab relief backed by dense forested skyline. |
| `SV-58` | Zone 5 | Bus Station LLC "BUTANO" — WNW Frontal | **PASS** | Crisp red `ავტოსადგური` on cantilevered white canopy, weathered mint terminal, clearcoat marshrutkas w/ `GE` plates & blue sky. |
| `SV-59` | Zone 5 | Bus Station — Avaliani Corner & Yard | **PASS** | Clean canopy end, marshrutka yard, lush forested hillside horizon & cumulus sky. |
| `SV-60` | Zone 5 | West Avaliani — Cinder-Block Hall | **PASS** | Tactile cinder-block mortar normal relief, rusted galvanized cladding & weathered base. |
| `SV-61` | Zone 5 | West Avaliani — Turquoise Fence & Hedge | **PASS** | Lush sunlit billowing Colchis privet hedge (dark box artifact gone!), weathered turquoise concrete fence, lacy trees & woodland hill. |
| `SV-62` | Zone 5 | West End Corridor Looking WNW | **PASS** | Narrow plain-asphalt corridor, lush sunlit privet hedge left, weathered masonry right, dense forested Colchis hills crowning horizon. |
| `SV-63` | Zone 3 | **Miner Junction SE (`final_step_20.png`)** | **PASS** | **Photorealistic June 2026 showcase match:** vivid cobalt-azure sky + sculptural cumulus, feathery deodar cedars (zero protruding sticks) casting dappled shadows, spotless plaster Miner piers, clean weathered asphalt with exact June 2026 V-gore & D-wedge, sky-reflecting Terracotta glass, forested horizon. |

---

## Per-Building Verification Checklist (All 45 Entries Verified in V3 Photorealism)

- [x] **1.1 Restaurant Magnolia (`way/1446739343`)** — Verified (`SV-01`, `SV-04`, `SV-11`, `OH-01`, `before_after_realism.png`)
- [x] **1.2 Park Hotel Tskaltubo (`way/501233632`)** — Verified (`SV-02`, `SV-03`, `wt_02`, `OH-01`)
- [x] **1.3 Shota Rustaveli Roundabout** — Verified (`SV-04`, `wt_03`, `OH-01`)
- [x] **1.4 Central Park Monumental Gates** — Verified (`SV-05`, `OH-01`)
- [x] **2.1 Abandoned Soviet Post Office (`way/652976815`)** — Verified (`SV-06`, `SV-07`, `wt_03`, `OH-01`)
- [x] **2.2 Red-Brick & Limestone Neoclassical Row (`way/652976819`)** — Verified (`SV-08`, `SV-09`, `SV-10`, `gameplay_spawn_live.png`, `tod_sheet.png`)
- [x] **2.3 Cafe Nektari (`1474267983`) & Magti Corner (`798872242`)** — Verified (`SV-10`)
- [x] **2.4 Orion Bas-Relief Hall (`way/652976826`)** — Verified (`SV-12`)
- [x] **2.5 Hotel Prometheus (`way/1474267989`)** — Verified (`SV-12`, `SV-13`, `OH-02`)
- [x] **2.6 Terracotta-Fin `HOTEL` Hall (`way/652976823`)** — Verified (`SV-13`, `SV-15`, `SV-19`, `SV-20`, `SV-63`, `wt_05`–`wt_11`, `OH-02`)
- [x] **2.7 Old Univermag (`relation/3999286`)** — Verified (`SV-14`)
- [x] **3.1 Sanatorium Miner Outer Fence & Twin-Arched Gatehouse** — Verified (`SV-16`, `SV-17`, `SV-19`, `SV-21`, `SV-63`, `wt_06`–`wt_11`, `OH-02`)
- [x] **3.2–3.3 Sanatorium Miner Palace & Basalt Fountain (`300801351`, `960644338`)** — Verified (`SV-18`)
- [x] **4.1–4.6 East Avaliani Residential Strip (`798924157`, `798924154`, `798924158`, `798924159`, `798924155`, `1474672716`)** — Verified (`SV-23`–`SV-28`, `wt_13`–`wt_14`, `OH-03`)
- [x] **4.7 Khinkali House+ & Dental Clinic (`way/801354946`)** — Verified (`SV-29`, `SV-31`, `wt_15`, `OH-03`)
- [x] **4.8–4.9 Long Sand-Beige & Terracotta-Orange Houses (`798924156`, `798924162`)** — Verified (`SV-30`, `SV-32`, `SV-34`)
- [x] **4.10 Central Hotel & Cafe Migel (`way/1474672716`)** — Verified (`SV-32`, `SV-33`, `SV-35`, `wt_16`)
- [x] **4.11 Avaliani South Concrete Block (`way/798924163`)** — Verified (`SV-35`)
- [x] **4.12 Nikora Supermarket & Clothing Pavilion (`way/1474672717`)** — Verified (`SV-35`, `SV-36`, `wt_16`)
- [x] **4.13 Silknet / Impex / Kido-Kido / Hotel Imereti (`way/801354940`)** — Verified (`SV-36`, `SV-37`, `SV-38`, `wt_17`–`wt_18`, `OH-04`)
- [x] **4.14 Magniti & Hotel Terrace (`way/1474672742`, `1474672741`)** — Verified (`SV-39`, `SV-40`, `SV-42`, `wt_18`–`wt_19`, `OH-04`, `before_after_realism.png`)
- [x] **4.15 Clean House & Barbershop (`way/1299964566`)** — Verified (`SV-41`, `SV-43`, `wt_19`, `OH-04`)
- [x] **4.16 Tskaltubo Public & Art School (`way/652975478`)** — Verified (`SV-44`, `wt_20`, `OH-04`)
- [x] **4.17 Bank of Georgia & Market "Sesili" (`way/652975673`, `1474672715`)** — Verified (`SV-45`, `wt_20`, `OH-04`)
- [x] **5.1 Credo Bank (`way/810171161`)** — Verified (`SV-49`, `OH-05`)
- [x] **5.2 Nikala Hotel & Pharmadepot (`way/938206078`)** — Verified (`SV-48`, `OH-05`)
- [x] **5.3–5.4 Aphrodite / Beer Gallery (`1202845128`), Merlin (`1474672713`), Bazaar Gifts (`1474672712`)** — Verified (`SV-46`, `SV-47`, `wt_21`, `OH-05`)
- [x] **5.5 Tskaltubo Market Arched Hall (`way/798924292`)** — Verified (`SV-50`, `SV-53`, `SV-54`, `wt_22`–`wt_23`, `OH-05`–`OH-06`, `before_after_realism.png`)
- [x] **5.6 Market Plaza Strip (`way/798924293`)** — Verified (`SV-50`, `SV-51`, `wt_22`, `OH-05`)
- [x] **5.7–5.8 Bazaar Dental/Pepsi (`1474672711`) & 2-Story Bazaar Gallery West (`801354934`)** — Verified (`SV-52`, `OH-05`)
- [x] **5.9 Market West Industrial Annex & Chimney (`way/1474672737`)** — Verified (`SV-54`, `SV-55`, `OH-06`)
- [x] **5.10 Maroon Corrugated Fence Residence (`way/801354923`)** — Verified (`SV-56`, `wt_24`, `OH-06`)
- [x] **5.11 Bus Station LLC "BUTANO" (`way/1474672731`) & Precast Street Wall (`1474672736`)** — Verified (`SV-57`, `SV-58`, `SV-59`, `wt_24`, `OH-06`)
- [x] **5.12–5.13 West Cinder Hall (`1474672723`) & West End Row (`801354917`, `801354916`, `801354907`)** — Verified (`SV-60`, `SV-61`, `SV-62`, `OH-06`)

---

## Explicit Notes & Real-Time WebGL Scope

1. **Photosphere-Only Off-Road Areas (`SV-17`, `SV-18`):** Sanatorium Miner's interior courtyard has no Google Street View car coverage; validation used curated photospheres (`SV-17`, `SV-18`), now upgraded with animated Fresnel sky-reflecting fountain water and dappled canopy shadows.
2. **Real-Time Instanced Flora & Sculpted Vehicles:** Trees, palms, hedges, ivy, wisteria, and vehicles use batched instanced botanical leaf cards with spherical normals + GPU wind sway and beveled multi-part automotive `ExtrudeGeometry` with clearcoat PBR rather than multi-million-triangle photogrammetry scans, preserving smooth 60 FPS GPU and SwiftShader WebGL2 compatibility.
3. **Peripheral Off-Corridor Context:** Secondary rear alleys and distant hillside OSM buildings outside the 5 priority zones use photographic PBR tileable Georgian facade materials (`gen_*` + `_n`/`_orm` maps).
4. **SW Roundabout Splitter Islands (`OH-01` bottom-left):** The two small geometric grass triangles west of Shota Rustaveli Roundabout reflect the real OSM divided splitter legs leading off-corridor toward Kutaisi/Khoni.
