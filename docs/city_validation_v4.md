# Bike Around Tskaltubo — Phase 3 Visual & Runtime QA Validation Report (v4)

- **Validator**: `city-drive-validator` (Independent Phase 3 & Phase 4 QA)
- **Date**: 2026-12-29 (UTC)
- **Round 1 Bundle**: `http://127.0.0.1:5175/` (`dist/assets/index-fSP_ykjG.js` + `index-DAZviBSf.css`) — **Verdict: `NEEDS_FIXES`**
- **Round 2 Bundle**: `http://127.0.0.1:5175/` (`dist/assets/index-0EJ55L6O.js` + `index-DAZviBSf.css`, hash verified) — **Final Verdict: `PASS`**
- **Round 1 Contact Sheets (`56` frames, 7 sheets)**: `/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/e046cd75-ed9c-4d8b-900f-9e76efc05a1e/scratch/city_val_v4/`
- **Round 2 Contact Sheets (`24` frames, 3 sheets)**: `/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/e046cd75-ed9c-4d8b-900f-9e76efc05a1e/scratch/city_val_v4_r2/`

## Overall Final Verdict: **PASS** (Round 2 Re-Verification Closed 17/17 Defects, 0 Regressions)

> **Audit History**: Round 1 (`index-fSP_ykjG.js`, §§1–5 below) returned `NEEDS_FIXES` after catching **2 P0 Critical**, **5 P1 High**, **7 P2 Medium**, and **3 P3 Minor** defects. After Phase 3.5 surgical fixes (`#107`, `#109`, `#110`, `#111`), **Round 2 Re-Verification (§6 below, `index-0EJ55L6O.js`) visually and programmatically verified 17/17 fixes closed** with `0` console errors, `0` warnings, `0` page errors, `0` WebGL errors, `365/365` HTTP 200 textures, downtown main-pass draw calls slashed from `390 -> 302` (`max 308 <= 350` across all 24 frames), and `0` regressions.

---

## Round 1 Baseline Audit (Archived — `index-fSP_ykjG.js`)

---

## 1. Gate 1 — Runtime, Network, Texture, Performance & Map Integrity

| Gate Check | Result | Measured Value / Evidence |
| :--- | :--- | :--- |
| Fresh `dist/` Bundle Hash Match | **PASS** | `http://127.0.0.1:5175/` serves `/assets/index-fSP_ykjG.js` & `/assets/index-DAZviBSf.css` matching `dist/assets/` |
| Console Errors | **PASS** | **`0`** |
| Console Warnings | **PASS** | **`0`** (zero `THREE.Clock`, zero shader/WebGL warnings) |
| Page Errors (Uncaught Exceptions) | **PASS** | **`0`** |
| WebGL Errors (`gl.getError()`) | **PASS** | **`0`** across all 55 3D rendered frames |
| Network Texture Responses | **PASS** | **`365 / 365` HTTP 200**, `0` non-200, `0` request failures |
| `window.__svInfo().failedTextures` | **PASS** | **`[]`** (`pendingTextures: 0`, `texturesLoaded: true`, `hasEnvironment: true`, `hasPostEffects: true`) |
| Foliage Visibility (Not Bare Trunks) | **PASS** | Visually confirmed lush, full crowns across all 7 sheets (`greenPct` up to `62.2%`, weeping willows, cypresses, cedars, planes, palms) |
| Interactive Top-Down Map (`M` Key) | **PASS** | Opens cleanly (`.tdm-fullscreen`, `656×402` canvas, `44` curated landmarks); renders turquoise Cold Lake, NE pools, 26 May Stadium track/pitches, and all new teleport pins |
| Map Fast-Travel Teleport Safety (3/3) | **PASS** | All 3 clicked pins move rider safely onto dry road/promenade (`inWater: false`, `inBuilding: null`) and trigger new Finds (`3 / 33`) |
| GPU Draw Calls (Main Pass vs Shadow) | **NEEDS_FIX** | Main scene pass: **`118–390`** (`ColdLake: 118`, `Stadium: 156`, `Mertskhali: 266`, **`Magnolia: 390 > 350 budget`**). Total incl. shadow pass (`82–94` calls) + post-FX (`2` calls): **`min 141 / avg 313.1 / max 517`**. |
| GPU Triangles & GL Objects | **INFO** | Main pass: **`1.38M–1.56M`** tris; Shadow pass: **`1.01M`** tris; Total/frame: `2.13M–4.05M` tris. GL objects created: `682` textures, `1,520` buffers, `192` programs. |

### Fast-Travel Teleport Verification Log (Programmatic `M` Key + Click)

| Pin Clicked | Arrived GPS (HUD) | World `(x, z)` | Elevation | Road / Promenade | `inWater` | `inBuilding` | Finds |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Mertskhali Mall (4 Tsereteli St)** | `42.32810°N, 42.59917°E` | `(-35.39, 44.53)` | `112.9 m ASL` | `Akaki Tsereteli Street` (`0.57m`) | `false` | `null` | `1 / 33` |
| **26 May Stadium** | `42.32971°N, 42.60535°E` | `(473.22, -134.70)` | `105.7 m ASL` | `Otia Ioseliani Street` (`3.04m`) | `false` | `null` | `2 / 33` |
| **Cold Lake (Tsivi Tba)** | `42.32966°N, 42.60717°E` | `(623.00, -129.13)` | `100.1 m ASL` (`> 99.64m` water) | SW Promenade `way/964526329` (`2.17m`) | `false` | `null` | `3 / 33` |

---

## 2. All 7 Labeled High-Resolution Contact Sheets (56 Frames Inspected)

All 7 sheets (`1728 × 2204` PNG, 2 cols × 4 rows, 8 frames/sheet) were generated and inspected personally via `view_file` (plus raw `960×540` zooms on `2B.png`, `2H.png`, `4E.png`, `4G.png`, and `7H_topdown_map.png`):

1. **`val_01_mertskhali_4_and_tsereteli_south.png`** — Mertskhali #1 (`relation/3999286` front, courtyard, south corner), `1 Tsereteli`, `ჩვენი ქალაქი`, `შპს როკო 2`, `Cream Shopping Gallery`, `Apart Hotel` & `Magti` W/S wall.
2. **`val_02_mertskhali_tower_nikala_tsereteli_north.png`** — Mertskhali Tower / `DAILY` / `ხვამლი` / Hotel Nikala #13 (`way/938206078`), `Credo Bank` (`801354941`), `Luka/MAGIGUGA` (`810171161`), `თონე` (`810171162`), `Silknet` N + `G&T`, `Public School` E.
3. **`val_03_stadium_26_may_full.png`** — SW Curved Pavilion & plaza, Otia Ioseliani scalloped wall & cypresses, twin NW grandstands + seats + 3 flagpoles, FIFA pitch + goals + dugouts + red track + sky-blue apron, NE terrace & LED scoreboard, SE bleachers + 2 blue commentary booths + floodlights, East hexagonal clubhouse & SE training pitch, and full aerial overview.
4. **`val_04_cold_lake_tsivi_tba_full.png`** — Chef Cafe kiosk, SW stone promenade + bollards + viewing platform, NW wooden pier w/ teal railings, Restaurant Lakeside M-roof & emerald glass, glass-balustrade pier & triangular over-water dining pavilion, arched silver-rail Eastern Channel Footbridge, NE bamboo-fenced turquoise pools, weeping willows, and full aerial overview.
5. **`val_05_named_p0_landmarks.png`** — Transfiguration Church, Tskaltubo Sports Centre, Culture & Community Centre, Hotel Argo, Tskaltubo Plaza Hotel, Sanatorium Iveria, Sanatorium Geolog, Sanatorium Gelati.
6. **`val_06_residential_no_clones.png`** — Vakhtang Gorgasali St, 26 Maisi St, Egnate Ninoshvili St, Ninoshvili 2nd Lane, Nikoloz Baratashvili St West & South (`798872225`), Bazaar/Butano Rear Alley, South-to-Mid Akaki Tsereteli St corridor.
7. **`val_07_core_regression_and_map.png`** — Core regression checks (Magnolia front & W wall, Park Hotel `SV-02`, Roundabout `SV-04`, Post Office `SV-06`, Miner Gatehouse `SV-16`, Mid Avaliani `SV-22`, Central Bazaar `SV-52`) + Open Interactive Top-Down Map (`M`).

---

## 3. Prioritized Defect List (Ruthless Visual & Code-Verified Root Causes)

### P0 — CRITICAL (Must Fix Immediately)

#### Defect P0-1: Cold Lake NE Swimming Pool (`way/1172522389`) Extruded ~5.5m Above Hillside Like a Giant Stone Fortress Silo + Bamboo Fence Clips Onto Footpath
- **Frames**: `4G` (`val_04_cold_lake_tsivi_tba_full.png`, raw `frames/4G.png`)
- **Coordinates**: `xz = (850.85, -264.24)` (`way/1172522389`, and adjacent `way/1172522388` at `(871.23, -274.14)`)
- **Owners**: **`water-roads-eng`** (`src/world/roadsAndWater.js:4476-4531`) + **`landmark-arch-eng`** (`src/world/landmarks.js:8280-8310`)
- **Visual Symptom**: Instead of a recessed ground-level poolside terrace screened by a bamboo privacy fence (cf. `scout2_stadium_lake/step_97_shot_2_lake_east_bridge.png`), the main NE swimming pool rises **~5.5m above the sloped path like a medieval stone turret/silo**. Meanwhile, the 2.1m bamboo privacy fence drops ~4m below the pool rim on the downhill side and cuts directly across the paved grey footpath (`way/1172522387`) right beside the bridge abutment.
- **Verified Root Cause**:
  1. `roadsAndWater.js:4488` sets `const deckY = maxH + 0.24;`. Because the pool sits on a steep 6m hillside (`~102m` south path edge to `~108m` north slope), taking `maxH` pushes the entire south face ~5.5m above ground.
  2. `landmarks.js:8286-8306` offsets `pl.pts` outward by `+3.2m` at raw `terrain.getHeight(mx, mz)`, ignoring both the pool deck elevation and clearance to footpath `way/1172522387`.
- **Required Fix**:
  - `water-roads-eng`: Seat `deckY` near the downhill/lower-mid terrace elevation (e.g. `minH + 0.85` or `avgH - 0.8`, clamping downhill retaining skirt height to `<= 1.6m`) with an unobtrusive retaining edge on the uphill back side instead of a 5.5m front cliff.
  - `landmark-arch-eng`: Align the bamboo privacy fence cleanly around the pool terrace perimeter (`deckY` or gently stepped, offset `<= 2.6m` and clipped strictly outside `way/1172522387` footpath clearance) so it actually screens the pool at eye level without encroaching on the path.

#### Defect P0-2: Shopping Mall Mertskhali #1 (`relation/3999286`) Inner Courtyard Completely Flooded by Bare Green DEM Grass Terrain
- **Frames**: `1B` (`val_01_mertskhali_4_and_tsereteli_south.png`)
- **Coordinates**: Courtyard `holes[0]` (`way/300801353`), center `xz = (6.45, 40.51)`, DEM `elev = 114.6–115.8 m ASL`
- **Owner**: **`landmark-arch-eng`** (`src/world/landmarks.js:4210-4259`)
- **Visual Symptom**: The entire inner courtyard floor is **raw bare green DEM grass** sloping diagonally into the right gallery masonry, and the iconic circular Soviet modernist stone fountain sits sunken in the middle of green turf with zero visible stone courtyard pavement!
- **Verified Root Cause**: `landmarks.js:4210` hardcodes `const courtFloorLocalY = -0.35;` relative to `heights.plinthTopY` (`~112.4m` at building centroid/front). Because Tskaltubo's real hillside rises eastward to `115.4–115.8m` inside `holes[0]`, the paved `courtPlaza` slab sits **~3.3m underground** beneath the terrain mesh!
- **Required Fix**: Sample the true maximum DEM height across `holes[0]` vertices + center (`courtMaxY`), set `courtFloorLocalY = Math.max(-0.35, courtMaxY + 0.18 - heights.plinthTopY)`, and anchor the paved `courtPlaza`, circular stone fountain (`ftnGrp`), dual central staircases' upper landing, and gallery base columns cleanly at `courtFloorLocalY`. Also fix the stretched underside texture on the courtyard gallery soffit (`1B` top-left).

---

### P1 — HIGH (Must Fix Before Sign-Off)

#### Defect P1-1: Mertskhali #1 South Open Piloti Colonnade Has Green Terrain Poking Up Diagonally Through Floor & Lower Wall
- **Frames**: `1C` (`val_01_mertskhali_4_and_tsereteli_south.png`) and `6H` (`val_06_residential_no_clones.png`)
- **Coordinates**: `xz = (-24..-10, 50..82)` (south half of `relation/3999286` front arcade)
- **Owners**: **`water-roads-eng`** (`src/world/roadsAndWater.js` Mertskhali under-piloti arcade floor) + **`landmark-arch-eng`** (`src/world/landmarks.js` `old_univermag` recessed base)
- **Visual Symptom**: Under the front-south piloti piers (visible from both the south corner `1C` and driving north on Tsereteli St `6H`), a diagonal wedge of bare green DEM grass pokes right through the concrete arcade floor and cuts across the recessed dark commercial wall.
- **Required Fix**: Ensure the paved under-piloti concrete arcade slab conforms to the local terrain slope (`terrain.getHeight(x, z) + 0.08`) or steps cleanly in paved terraces along the full 86.6m frontage from `z = -8` to `z = 83` so zero green grass ever penetrates the colonnade floor.

#### Defect P1-2: Mertskhali Tower / `DAILY` (`way/938206078`) Colonnade Piers Slice `დეილი • DAILY` Sign in Half + Sloped Road Buries `ხვამლი` Wing + Parked Car Sunk in Plaza
- **Frames**: `2A`, `2B` (`val_02_mertskhali_tower_nikala_tsereteli_north.png`, raw `frames/2B.png`)
- **Coordinates**: `xz = (-62, -238)` (East/SE facade of `way/938206078`)
- **Owners**: **`landmark-arch-eng`** (`src/world/landmarks.js:5489-5550`) + **`district-props-eng`** (`src/world/propsAndLife.js` Nikala plaza parked cars)
- **Visual Symptom**:
  1. Comparing directly to June 2026 SV (`scout1_upper/step_180_shot_1_recap_03_mertskhali_daily_signage.png`), the cream-stone colonnade piers at `u = 20.6, v = -16.4 / -20.4` sit directly **in front of** the `დეილი • DAILY` green sign (`u = 20.15, v = -18.5, len = 7.2`), literally slicing the text into `"ილი | DA | Y | DAIL"`.
  2. Along the northern 26 Maisi St slope (`2B` right, `z ~ -245..-265`), the rising sidewalk embankment (`elev ~ 118m`) cuts diagonally across the lower half of the `DAILY` / `ხვამლი` ground floor.
  3. On the left of `2B.png`, the parked white sedan's front bumper sinks straight into the sloping flagstone plaza.
- **Required Fix**:
  - `landmark-arch-eng`: Mount the `დეილი • DAILY` sign flush/proud of the pier line (`u = 20.96`) OR span it cleanly inside a single unobstructed bay framed by piers (as in June 2026 SV), and raise/step the north `ხვამლი` wing base plinth so the storefront clears the uphill sidewalk grade.
  - `district-props-eng`: Orient and ground-clamp all parked cars on the Nikala/Mertskhali flagstone plaza (and Mertskhali #1 forecourt, see P2-3) using front/rear wheel terrain sampling (`pitch` & `roll` tilt matching local slope) so zero bumpers or wheels clip the ground.

#### Defect P1-3: `თონე` Bakery (`way/810171162`) Renders as a Blank Plain House on 26 Maisi St (Sign, Canopy & Steps on Wrong/Hidden Face!)
- **Frames**: `2F` (`val_02_mertskhali_tower_nikala_tsereteli_north.png`)
- **Coordinates**: `xz = (-2.0, -226.8)` (`way/810171162`, south side of 26 Maisi St)
- **Owner**: **`landmark-arch-eng`** (`src/world/landmarks.js:1895, 6395-6415`)
- **Visual Symptom**: Seen from 26 Maisi St (`2F`), `way/810171162` appears as a generic blank white/grey box with 3 dark windows and a terracotta roof — NO red `თონე • TONE` sign, NO burgundy canopy, NO raised bakery steps!
- **Verified Root Cause**: `way/810171162`'s OSM `frontEdge` normal points ENE `(nx = 0.9303, nz = -0.3668)` into the side alley, whereas 26 Maisi St runs along its NNW face (`nz < -0.7`). `makeLocalRoot(b, ...)` therefore built the sign, canopy, and steps on the hidden side wall!
- **Required Fix**: Place the `თონე • TONE` red sign, burgundy awning, bakery shopfront (`bazaarShopStall`), and raised granite steps on the **NNW edge facing 26 Maisi St** (or wrap both NNW and ENE street-visible faces).

#### Defect P1-4: Residual Blue Address Plaques on `magniti_rear_wing` (`2H`), Squashed/Sunken Annex (`1474672740`, `2H`), and Stretched Blurry Rear Wall on `tskaltubo_market_hall` (`6G`)
- **Frames**: `2H` (`frames/2H.png`) and `6G` (`val_06_residential_no_clones.png`)
- **Coordinates**:
  - `way/1474672741` (`magniti_rear_wing`) at `xz = (-66.0, -148.1)`
  - `way/1474672740` (`avaliani_rear_outbuilding`) at `xz = (-64.3, -162.1)`
  - `way/798924292` (`tskaltubo_market_hall`) North rear wall at `xz = (-195.1, -209.2)` facing alley `1420749603`
- **Owners**: **`photo-tex-builder`** (`scripts/extract_photo_textures.py` -> `hero_magnitiRear.jpg`) + **`landmark-arch-eng`** (`src/world/landmarks.js:1924, 1962, 5555`)
- **Visual Symptom**:
  1. In `2H.png` (left building, `magniti_rear_wing`), TWO bright **blue Georgian street-address plaques** are still visibly baked into the stone texture along the lower facade! (Note: `gen_georgianHouse.jpg`, `gen_georgianHouseCream.jpg`, and `gen_georgianStoneClean.jpg` were verified clean — this leak is specifically inside `heroMagnitiRear`!)
  2. In `2H.png` (center, between `magniti_rear_wing` and `public_school_avaliani`), `avaliani_rear_outbuilding` (`way/1474672740`, `heightM = 3.4m`) uses `sideMat: mats.bazaarShopStall` with a bright terracotta hip roof, making it look like a squashed, half-sunken semi-transparent stall kiosk embedded in the asphalt apron.
  3. In `6G` (right side, driving SE down the Bazaar/Butano rear alley), the ~45m North wall of `tskaltubo_market_hall` (`way/798924292`) displays a severely stretched, vertically smeared blurry grey-blue glass texture.
- **Required Fix**:
  - `photo-tex-builder`: Strip the blue address plaque cleanly out of `hero_magnitiRear.jpg` (matching the clean job done on `gen_georgianHouse.jpg`).
  - `landmark-arch-eng`: Switch `avaliani_rear_outbuilding` (`1474672740`) from `bazaarShopStall` to clean masonry (`georgianStoneClean` or `georgianHouseCream`) with proper ground clearance, and tile/articulate the rear North wall of `tskaltubo_market_hall` (`way/798924292`) cleanly with proper UV repeat & pilasters instead of stretching a single photo across 45m.

#### Defect P1-5: Downtown Main-Pass Draw Calls Reach `390` (`> 350` Budget) + Invisible Rooftop Belvedere Towers on Sanatorium Iveria & Sanatorium Gelati
- **Frames**: `1A`, `5F`, `5H`, `7B`, `7D` + WebGL pass profiler (`Magnolia: 390` main-pass calls, `517` total incl. shadow pass at `1A`)
- **Coordinates**:
  - `way/683056374` (`sanatorium_iveria`) at `xz = (411.9, -171.6)`
  - `relation/11158884` (`sanatorium_gelati`) at `xz = (-383.3, 176.5)`
- **Owner**: **`landmark-arch-eng`** (`src/world/landmarks.js:6830-6853, 6891-6920` + mesh batching) + **`district-props-eng`** (`propsAndLife.js` `113` meshes)
- **Visual Symptom**:
  1. In dense downtown views (Magnolia `7A`/`7B`, Post Office `7D`, Mertskhali `1A`), main-pass draw calls peak at **`390`** (`481–517` total with shadow pass), exceeding the `<= 350` budget (while Stadium is `156` and Cold Lake is `118`).
  2. On both **Sanatorium Iveria (`5F`)** and **Sanatorium Gelati (`5H`)**, the required rooftop belvedere cupola/tower is **completely invisible** from the street approach!
- **Verified Root Cause**:
  - `landmarks.js:6832` places Iveria's cupola at `y = h + 0.8, z = -14.0`, and `landmarks.js:6895` places Gelati's belvedere at `y = h + 0.6, z = -11.5`. Both sit **below the peak of the pitched hip roof** and too far back behind the front pediment/ridge!
  - Draw calls: `landmarks.js` (`233` meshes) + `propsAndLife.js` (`113` meshes) + `roadsAndWater.js` (`42` meshes) + `terrain` (`4`) = `392` meshes simultaneously in frustum downtown.
- **Required Fix**:
  - `landmark-arch-eng`: Seat Iveria's & Gelati's belvedere towers proudly atop the roof ridge (`y = h + roofPeakH - 0.6`, closer to `z = -5..-7m` aligned with the central entrance/rotunda) so they visibly crown the skyline.
  - `landmark-arch-eng` & `district-props-eng`: Merge remaining identical-material static sign frames/trims or combine minor prop materials to bring worst-case downtown main-pass draw calls comfortably below `320` (`<= 350` ceiling).

---

### P2 — MEDIUM (Should Fix for High Visual Polish)

1. **`[P2-1 | district-props-eng + landmark-arch-eng]` 26 May Stadium LED Scoreboard Occluded & Dim (`Frame 3E`, `xz ~ 570, -110`)**: A NE bend tree crown overlaps the right side of the LED scoreboard (`26 მაისის სახელობის სტადიონი`), and the Georgian text reads somewhat small/dark from pitch distance. Remove/shift trees within `12m` of the scoreboard sightline and increase scoreboard sign font scale/brightness slightly.
2. **`[P2-2 | photo-tex-builder + water-roads-eng]` 26 May Stadium SW Curved Pavilion Texture & SW Concourse Apron (`Frames 3A, 3H`, `xz = (422.2, 77.9)` & `(454, 36)`)**: In `3A`, `stadiumSwPavilion` shows busy dark diagonal/vertical streaks and a high-contrast black rock plinth (unlike clean warm neoclassical cream stucco), and the cobblestone plaza looks uniform flat grey concrete; in `3H` bottom-center, the SW concourse apron creates sharp angular grey triangles around `way/1474694413`.
3. **`[P2-3 | district-props-eng]` Parked Car Slope Tilting / Curb Clipping in Mertskhali #1 Forecourt & Cream Gallery (`Frames 1A, 1G`, `xz ~ -28, 44..60` & `-50, -76`)**: Parked vehicles on sloped Tsereteli forecourts sit level horizontally while the curb/pavement slopes beneath them, causing front/rear wheels to float or clip curbs.
4. **`[P2-4 | landmark-arch-eng]` Apart Hotel (`way/1474267982`, `Frame 1H`, `xz = (25.9, 131.4)`) Missing Dark-Green Construction Fence Banner**: The 4F concrete structural skeleton looks great, but the prominent June 2026 dark-green perimeter construction fence/banner along Akaki Tsereteli St (`scout1_lower/step_161_shot_1_sv_42_3271_E_apart_hotel.png`) is not visible at its frontage.
5. **`[P2-5 | district-props-eng + water-roads-eng]` Cold Lake SW Promenade Tree Placement & NW Pier Approach (`Frames 4B, 4C`)**: In `4B` (`xz ~ 612, -138`), a large broadleaf trunk stands tightly against the SW cobblestone promenade edge blocking the lake view; in `4C` (`way/1172522383`, `xz = (599.9, -241.0)`), the NW wooden pier starts directly out of a green grass bank without a clearly visible concrete terrace pad/steps connecting it to the NW lakeside road.
6. **`[P2-6 | landmark-arch-eng]` Credo Bank (`801354941`) Blank White Side Wall & `Luka/MAGIGUGA` (`810171161`) Compressed Wall Height (`Frame 2E`)**: In `2E`, Credo Bank's exposed North/West wall immediately right of Luka is plain white concrete with bare dark rectangles, and `Luka/MAGIGUGA`'s 2F facade appears slightly squashed vertically under a low roofline.
7. **`[P2-7 | district-props-eng + photo-tex-builder]` `ჩვენი ქალაქი` (`way/801354936`, `Frame 1E`) Sign Occlusion & Flat Ground Brick**: Comparing to `scout1_lower/step_165_shot_1_sv_42_3285_W_our_city.png`, the front fan palm & blue umbrella sit right in front of the gold `ჩვენი ქალაქი` lettering from Tsereteli St (shift palms ~1.5m outward/shorter), and the ground-floor red brick wall looks overly solid/uniform without warm wood doorway & shop window accents.

---

### P3 — MINOR / POLISH (Nice-to-Have)

1. **`[P3-1 | district-props-eng]` Top-Down Map Bottom Legend Overlap (`Frame 7H`)**: At `960×540` viewport, the `Shota Rustaveli Roundabout` pin label overlaps the top edge of the `93m–166m ASL` elevation legend pill.
2. **`[P3-2 | district-props-eng]` Bare Foreground Slopes Below Sanatorium Geolog (`5G`) & Sanatorium Gelati (`5H`)**: Add park cedars/broadleaf trees and roadside shrubs on the bare green DEM slopes around `(-205, 200)` and `(-365, 215)` (matching June 2026 SV `scout3_park_rustaveli/step_60_shot_1.png`, where Geolog peeks through lush trees).
3. **`[P3-3 | landmark-arch-eng]` Hotel Nikala Rooftop Sign Contrast (`Frame 2C`)**: Darken the backing plate or add a subtle dark outline behind `სასტუმრო ნიკალა • HOTEL NIKALA` so it stays razor-sharp against bright afternoon clouds.

---

## 4. What Passed With Flying Colors (Verified Visually)

- **Cold Lake Water & Shoreline (`4B, 4D, 4E, 4F, 4H`)**: **0 DEM terrain pokes**, smooth reflective Colchis emerald/olive water, crisp cantilevered viewing platform w/ steel picket railing, NW wooden pier w/ teal-white slats, **Restaurant Lakeside** M-peaked folded white roof + emerald diagonal-braced glass + white/teal umbrellas + warm festoon lights + glass-balustrade wooden pier + triangular over-water dining pavilion, arched silver-rail Eastern Channel Footbridge, and lush weeping willows!
- **26 May Stadium Core (`3B, 3C, 3D, 3F, 3G, 3H`)**: Iconic 3D scalloped concrete NW wall + cypress row, twin brick-red grandstands + alternating blue/red seats + 3 flagpoles, mowed-stripe FIFA pitch + white markings + regulation goals/nets + sky-blue dugouts, brick-red oval running track + white lanes + sky-blue apron, SE bleachers + 2 sky-blue commentary booths + 4 floodlight towers, East white hexagonal clubhouse (`FC SAMGURALI`) + SE artificial training pitch + green ball-stop netting!
- **Named P0 Perimeter Landmarks (`5A–5H`)**: **Transfiguration Church** (true cross-in-square limestone basilica, octagonal drum, dark conical spire, gilded Orthodox cross & terracotta bell tower — zero flat box!), **Tskaltubo Sports Centre** (silver scalloped barrel vault, 8 angled white concrete buttresses & green glass atrium!), **Culture & Community Centre**, **Hotel Argo**, **Tskaltubo Plaza Hotel**, **Sanatorium Iveria**, **Sanatorium Geolog**, **Sanatorium Gelati** (all 100% unclipped inside expanded bounds!).
- **Tsereteli Heroes (`1A, 1D, 1F, 1G, 2D, 2G`)**: Clean daylight cream/grey limestone `oldUnivermag` (zero purple glare, zero baked red cars!), `1 Tsereteli`, `შპს როკო 2`, `Cream Shopping Gallery`, `Credo Bank` + `G&T Fast Food Drive` + articulated `Silknet` North wall!
- **Zero Clone-Army Residential Streets (`6A–6F, 6H`)**: Varied Imeretian facades, varied pitched roofs, stone yard walls, boxwood hedges, and lush trees across Gorgasali, 26 Maisi, Ninoshvili St & Lanes, Baratashvili St, and South-to-Mid Tsereteli!
- **Zero Core Regression (`7A–7G`)**: Magnolia front & articulated West wall, Park Hotel, Roundabout, Post Office, Miner Gatehouse, Mid Avaliani, and Central Bazaar are 100% intact with zero visual or runtime regressions.

---

## 5. Actionable Fix Assignment Summary by Worker

| Worker | Assigned Fixes |
| :--- | :--- |
| **`water-roads-eng`** | **P0-1** (lower Cold Lake NE pool `deckY` so `way/1172522389` isn't a 5.5m stone silo), **P1-1** (eliminate green DEM poke inside Mertskhali #1 south piloti colonnade), **P2-2** (clean SW Stadium concourse apron triangles & richer cobblestone texture), **P2-5** (connect Cold Lake NW pier to lakeside road w/ concrete pad/steps). |
| **`landmark-arch-eng`** | **P0-1** (align NE pool bamboo fence cleanly off footpath), **P0-2** (raise Mertskhali #1 inner courtyard slab/fountain above `115.6m` DEM), **P1-1** (sync Mertskhali #1 south colonnade floor), **P1-2** (stop piers from slicing `დეილი • DAILY` sign & raise north `ხვამლი` plinth), **P1-3** (move `თონე` bakery sign/canopy/steps to NNW 26 Maisi St face), **P1-4** (fix `avaliani_rear_outbuilding` stall material & `tskaltubo_market_hall` stretched North rear wall), **P1-5** (raise Iveria & Gelati belvedere towers above roof ridges + batch meshes for `<= 350` main-pass calls), **P2-1** (brighten/enlarge Stadium scoreboard), **P2-4** (Apart Hotel green construction fence), **P2-6** (Credo Bank side wall & Luka height), **P3-3** (Nikala roof sign contrast). |
| **`photo-tex-builder`** | **P1-4** (strip residual blue Georgian address plaque from `hero_magnitiRear.jpg`), **P2-2** (cleaner warm neoclassical `stadiumSwPavilion` texture), **P2-7** (add warm doorway/window detail to `chveniQalaqi` ground brick). |
| **`district-props-eng`** | **P1-2 & P2-3** (pitch/roll slope-clamp parked cars on Nikala plaza & Mertskhali/Cream forecourts), **P1-5** (help reduce downtown prop draw calls), **P2-1** (clear NE Stadium tree occluding LED scoreboard), **P2-5** (nudge giant tree trunk back from Cold Lake SW promenade), **P2-7** (shift fan palms ~1.5m outward from `ჩვენი ქალაქი` lettering), **P3-1** (avoid Roundabout pin overlap w/ elevation legend at 960×540), **P3-2** (add hillside trees below Geolog & Gelati). |

---

## 6. Phase 4 Re-Verification Pass (Round 2 — `dist/assets/index-0EJ55L6O.js`) — **FINAL VERDICT: PASS**

### 6.1 Round 2 Runtime, Texture, Draw-Call & Top-Down Map Gate

| Gate Check | Round 1 | Round 2 (`index-0EJ55L6O.js`) | Status |
| :--- | :--- | :--- | :--- |
| Bundle Hash Match on `127.0.0.1:5175` | `index-fSP_ykjG.js` | `index-0EJ55L6O.js` + `index-DAZviBSf.css` | **PASS** |
| Console Errors / Warnings / Page Errors | `0 / 0 / 0` | **`0 / 0 / 0`** | **PASS** |
| WebGL Errors (`gl.getError()`) | `0` | **`0`** across all 23 3D frames + 4 hotspots | **PASS** |
| Network Textures HTTP `200` / `failedTextures` | `365/365` / `[]` | **`365/365` (`0` non-200)** / **`[]`** | **PASS** |
| Main-Pass Draw Calls — **Magnolia (`SV-01`)** | `390` (FAIL `>350`) | **`302`** (**`-88` calls**, `shadow=94`, `tot=398`) | **PASS** |
| Main-Pass Draw Calls — **Mertskhali #1 (`1A`)** | `266` | **`233`** (**`-33` calls**, `shadow=93`, `tot=328`) | **PASS** |
| Main-Pass Draw Calls — **26 May Stadium** | `156` | **`148`** (**`-8` calls**, `shadow=76`, `tot=226`) | **PASS** |
| Main-Pass Draw Calls — **Cold Lake** | `118` | **`118`** (`shadow=78`, `tot=198`) | **PASS** |
| Main-Pass Draw Calls (All 23 R2 Frames) | peak `390` | **`min 76 / avg 195.9 / max 308`** (`<= 350`) | **PASS** |
| Total Calls incl. Shadow + Post-FX | `min 141 / avg 313.1 / max 517` | **`min 147 / avg 286.9 / max 401`** | **PASS** |
| Top-Down Map (`M`, `960×540`, `44` pins) | Minor legend overlap (`7H`) | **Zero legend/UI overlap**, Cold Lake & Stadium crisp | **PASS** |
| Safe Dry Teleports (Mertskhali, Stadium, Cold Lake) | `3/3` safe dry | **`3/3` safe dry** (`inWater: false`, `inBuilding: null`, `0.57–3.04m` to road, `3/33` Finds) | **PASS** |

### 6.2 Round 2 High-Resolution Contact Sheets (24 Frames Inspected via `view_file`)

1. `/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/e046cd75-ed9c-4d8b-900f-9e76efc05a1e/scratch/city_val_v4_r2/r2_01_mertskhali_and_tsereteli.png` (`1A, 1B, 1C, 1E, 1H, 2B, 2C, 2E`)
2. `/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/e046cd75-ed9c-4d8b-900f-9e76efc05a1e/scratch/city_val_v4_r2/r2_02_upper_tsereteli_stadium_lake.png` (`2F, 2H, 6G, 3A, 3E, 3H, 4B, 4C`)
3. `/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/e046cd75-ed9c-4d8b-900f-9e76efc05a1e/scratch/city_val_v4_r2/r2_03_pools_belvederes_and_map.png` (`4G, 5F, 5G, 5H, 6H, 7A, 7F, 7H`)
- Plus full-resolution (`960×540`) zooms verified on `frames/4G.png` and `frames/7H_topdown_map.png`, and telemetry archived in `.../scratch/city_val_v4_r2/val_v4_r2_metrics.json`.

### 6.3 Complete 17/17 Defect Closure Verification Table

| ID | Severity | Owner(s) | R2 Frame(s) | Visual Verification Result |
| :--- | :--- | :--- | :--- | :--- |
| **P0-1** | Critical | `water-roads-eng`, `landmark-arch-eng` | `4G` (+ raw `4G.png`) | **CLOSED** — 5.5m stone silo gone; pool sits naturally recessed (`<= 1.6m` stone skirt) with bamboo privacy fence aligned cleanly on deck rim and 100% clear of footpath `way/1172522387`. |
| **P0-2** | Critical | `landmark-arch-eng` | `1B` | **CLOSED** — Zero DEM grass in courtyard; crisp paved granite plaza, elevated circular 2-tier Soviet modernist stone fountain, 3-tier galleries & tiled soffit underside. |
| **P1-1** | High | `water-roads-eng`, `landmark-arch-eng` | `1C`, `6H` | **CLOSED** — Zero green grass poking through Mertskhali #1 south piloti colonnade; smooth terrain-conformed concrete arcade floor & framed commercial storefronts along full 86.6m frontage. |
| **P1-2** | High | `landmark-arch-eng`, `district-props-eng` | `2B` | **CLOSED** — `დეილი • DAILY` mounted proudly ahead of pier line (100% unsliced & legible); north `ხვამლი` wing raised cleanly above 26 Maisi sidewalk; parked plaza cars 4-wheel slope-clamped with zero bumper clipping. |
| **P1-3** | High | `landmark-arch-eng` | `2F` | **CLOSED** — `თონე` bakery storefront, 4 raised granite steps, burgundy canopy, red `თონე • TONE` signage & brick chimney now face NNW directly onto 26 Maisi St. |
| **P1-4** | High | `photo-tex-builder`, `landmark-arch-eng` | `2H`, `6G` | **CLOSED** — `magniti_rear_wing` (`2H` left) has **0** blue address plaques; `avaliani_rear_outbuilding` (`2H` center) is clean grounded stone masonry; `tskaltubo_market_hall` (`6G`) 51m North rear wall is cleanly tiled with rhythmic white pilasters & belt beam. |
| **P1-5** | High | `landmark-arch-eng`, `district-props-eng` | `5F`, `5H`, `7A` | **CLOSED** — Sanatorium Iveria (`5F`) & Sanatorium Gelati (`5H`) colonnaded rooftop belvedere cupolas visibly crown their rooflines; downtown main-pass draw calls reduced **`390 -> 302`** at Magnolia (`max 308 <= 350`). |
| **P2-1** | Medium | `district-props-eng`, `landmark-arch-eng` | `3E` | **CLOSED** — Occluding NE tree removed; enlarged, bright emissive `26 მაისის სახელობის სტადიონი • FC SAMGURALI 2 : 0` LED scoreboard clearly legible across the pitch. |
| **P2-2** | Medium | `photo-tex-builder`, `water-roads-eng` | `3A`, `3H` | **CLOSED** — Warm cream symmetrical neoclassical arched loggia facade on SW Pavilion (zero dark streaks/center bar), richer cobblestone plaza, and clean squared-off SW concourse apron around `way/1474694413`. |
| **P2-3** | Medium | `district-props-eng` | `1A`, `2B`, `2C` | **CLOSED** — All parked vehicles on Mertskhali #1 forecourt & Nikala flagstone plaza 4-wheel slope-clamped and clear of raised curbs. |
| **P2-4** | Medium | `landmark-arch-eng` | `1H` | **CLOSED** — Dark-green corrugated perimeter construction fence & `APART HOTEL TSKALTUBO CITY` banners wrap the Tsereteli & south frontage cleanly. |
| **P2-5** | Medium | `district-props-eng`, `water-roads-eng` | `4B`, `4C` | **CLOSED** — Occluding broadleaf trunk cleared from SW promenade opening wide lake vista (`4B`); concrete landing terrace, 12 steps & white handrails connect NW wooden pier to hillside path (`4C`). |
| **P2-6** | Medium | `landmark-arch-eng` | `2E` | **CLOSED** — Credo Bank North/West side wall articulated with white cornice, orange stripe, framed windows & `CREDO BANK` plaque; `Luka/MAGIGUGA` lifted to crisp full 2F proportions. |
| **P2-7** | Medium | `district-props-eng`, `photo-tex-builder` | `1E` | **CLOSED** — Fan palms & blue umbrellas shifted cleanly to flanks leaving gold `ჩვენი ქალაქი` 100% unobstructed; ground red brick enriched with honey-oak tavern windows, doorway & cobble plinth. |
| **P3-1** | Minor | `district-props-eng` | `7H` (+ raw `7H`) | **CLOSED** — `Shota Rustaveli Roundabout` and all map pin labels clear the bottom `93m–166m ASL` legend & HUD bars cleanly at `960×540`. |
| **P3-2** | Minor | `district-props-eng` | `5G`, `5H` | **CLOSED** — Lush framing Colchis cedar/broadleaf groves added to foreground slopes below Sanatorium Geolog & Sanatorium Gelati while keeping portico sightlines open. |
| **P3-3** | Minor | `landmark-arch-eng` | `2C` | **CLOSED** — High-contrast dark-emerald gold-framed backing plate renders `სასტუმრო ნიკალა • HOTEL NIKALA` razor-sharp against bright clouds. |

**Conclusion**: Zero open blockers, zero regressions, all runtime/texture/draw-call/map/visual quality gates **PASSED**. Ready for final ship!

