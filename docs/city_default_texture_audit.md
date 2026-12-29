# Bike Around Tskaltubo — City-Wide Driving & Default-Texture Audit

**Audit Date**: 2026-12-29  
**Live App Audited**: `http://127.0.0.1:5175/` (Chromium Headless Playwright + SwiftShader WebGL2, 15:00 June lighting)  
**Data Cross-Referenced**: `public/data/tskaltubo-world.json` (168 buildings, 269 road ways, 20 areas) vs. `src/world/landmarks.js` (`HERO_CFG`, 47 keys / 59 hero buildings) and raw OSM (`tskaltubo_full_osm.json`)  
**Visual Evidence**: **88 rider-eye & landmark frames** compiled into **11 labeled contact sheets** at:  
`/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/e046cd75-ed9c-4d8b-900f-9e76efc05a1e/scratch/city_audit/`  
**Live Runtime Health**: `0` console errors, `0` console warnings, `0` page errors, `242 / 242` textures HTTP 200 (`failedTextures: []`).

---

## 1. Executive Summary

Driving every drivable street in the live running world and cross-referencing every OSM footprint in `public/data/tskaltubo-world.json` against `src/world/landmarks.js` reveals a stark split between the richly photographed **Lado Avaliani / Rustaveli Square hero micro-corridor** (59 hero buildings) and the **remaining 65% of the city** (109 context buildings + 11 hero buildings with generic/plain wall leaks):

| Metric | Count | Share / Notes |
|---|---:|---|
| **Total OSM buildings in `tskaltubo-world.json`** | **168** | Playable bbox: `x ∈ [-420.36, 428.60]`, `z ∈ [-344.35, 344.35]` |
| **Non-hero buildings using 100% generic/default textures (`gen_*`)** | **109** | **64.9%** of all buildings; **108 / 109 visible from drivable streets** (**97** within ≤ 25m edge distance) |
| — `gen_georgianHouse` | **87** | Identical pale-cream house with repeated blue Georgian house-number plaque & terracotta hip roof |
| — `gen_georgianStone` | **12** | Weathered grey stone wall with barred windows & baked-in AC unit (used even on Transfiguration Church!) |
| — `gen_stalinistGrand` | **6** | Includes Sports Centre, Culture Centre, `1 Tsereteli St`, `way/798872225`, `way/798872243` |
| — `gen_sanatoriumRuinedOchre` | **3** | Sanatorium Iveria, Sanatorium Geolog, Sanatorium Gelati (flat/boxy extrusions) |
| — `gen_hotelModern` | **1** | Hotel Argo (`way/1446547031`, straddling eastern boundary) |
| — `gen_sanatoriumRuinedBlue` / `gen_sovietModernist` | **0 / 0** | Unused in current `pickContextStyle()` branches |
| **Hero buildings (`HERO_CFG`)** | **59** | Across 47 `HERO_CFG` keys (34 with bespoke 3D builders, 13 shell-only) |
| **Hero buildings with generic-texture (`gen_georgianHouse`) or plain windowless wall leaks** | **11** | **7** leak `gen_georgianHouse` (`brick_neoclassical` ×3, `avaliani_courtyard_block` ×2, `ochreWindowWall` ×2); **4** use plain windowless concrete/stone |
| **Hero landmarks with exposed blank windowless side/rear facades on drivable streets** | **7** | Magnolia (W), Clean House (S on Tsereteli), Silknet (N on Tsereteli), Credo Bank (E/S/W), Public School (E/NE on Imereti Sq), Market Plaza Strip (N on Tsereteli 1st Ln), Bank of Georgia (S rear) |
| **Priority Tier breakdown of the 109 generic-textured buildings** | **P0: 28 · P1: 72 · P2: 9** | **28 P0** critical landmarks & primary/secondary arterial buildings; **72 P1** residential street & bazaar rows; **9 P2** rear/setback outbuildings |
| **In-world buildings straddling/clipped at world boundary** | **6** | Sanatorium Iveria (`+33.7m E`), `way/798872247` (`+20.3m E`), Hotel Argo (`+10.6m E`), Sanatorium Gelati (`-17.0m W`), `way/798872225` (`+7.1m S`), `way/1473815071` (`+0.1m S`) |

---

## 2. Visual Contact Sheets Index (88 Frames Driven Across All Streets)

All 11 labeled high-resolution contact sheets (`1636 × 2084`, 8 frames per sheet, 100% road-pavement verified with zero building-camera collisions) are saved in `/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/e046cd75-ed9c-4d8b-900f-9e76efc05a1e/scratch/city_audit/`:

| Sheet | File | Corridor / Streets Driven | Key Visual Findings |
|---|---|---|---|
| **01** | `sheet_01_tsereteli_south_drive.png` | Akaki Tsereteli St South→Mid (Roundabout → Post Office → Hotel Tbilisi → Mertskhali → Clean House, ~42m step) | Purple-tinted car-baked Mertskhali wall; Magti corner `gen_georgianHouse` W/S wall; `1474267982`, `798872241`, `801354936`, `801354937` all generic; Clean House blank S wall; bare grass verges & zero trees/street life along 350m primary arterial |
| **02** | `sheet_02_mertskhali_and_neighbors.png` | Shopping Mall Mertskhali (`relation/3999286`, 4 Tsereteli St) 360° & aerial courtyard + all immediate neighbors | Confirms solid flat wall instead of open ground piloti colonnade; tiled red cars & purple glare in `oldUnivermag.jpg`; empty grass courtyard hole (no fountain/terraces); 8m slope stone wedge; all 4 neighbors generic |
| **03** | `sheet_03_tsereteli_north_imereti.png` | Akaki Tsereteli St North (Avaliani Jct → Silknet/Magniti → Imereti Sq → Qazbegi 2nd Ln) | `way/801354941` generic house smack on East Tsereteli between Silknet & Credo; blank Silknet N wall, Credo side walls & Public School E curved wall; empty grass Qazbegi 2nd Ln |
| **04** | `sheet_04_rustaveli_west_church_geolog.png` | Shota Rustaveli & Nikoloz Baratashvili St West/South (Roundabout → Park Gates → Church → Geolog → Gelati) | **Transfiguration Church (`way/798872226`) renders as an 18m flat-roofed apartment box with barred windows & an AC unit!** Geolog & Gelati flat `gen_sanatoriumRuinedOchre` boxes; `798872225` generic Stalinist box; bare faceted DEM hillsides |
| **05** | `sheet_05_rustaveli_east_sports_argo_miner.png` | Shota Rustaveli St Full East & North Loop (Magnolia → Park Hotel → Sports Centre → Culture Centre → Hotel Argo → Miner) | Magnolia blank W wall; `798872243`, Sports Centre (`798872245`), Culture Centre (`501233631`) all `gen_stalinistGrand`; `798872244` `gen_georgianHouse`; Hotel Argo (`1446547031`) `gen_hotelModern` straddling `xMax` |
| **06** | `sheet_06_eastern_boundary_stadium_coldlake.png` | Eastern Boundary (Otia Ioseliani St, 26 Maisi St East, Sanatorium Iveria, Stadium & Cold Lake sightlines + 95m aerial) | 26 May Stadium cut off at `xMax=428.6` (flat green polygon with foothill ridge trees growing inside pitch; grandstands/track/buildings omitted); Sanatorium Iveria `gen_sanatoriumRuinedOchre` & clipped `+33.7m E`; Cold Lake & Restaurant Lake Side **100% missing** |
| **07** | `sheet_07_avaliani_full_corridor.png` | Lado Avaliani St Full Length (East Miner → Mid Commercial → West Market & Bus Station Butano) | Best-polished corridor in the city; minor leaks on `avaliani_miner_corner_wall` (`ochreWindowWall`), Nikora/Silknet side/rear flanks, and `market_west_annex_2f` windowless dark-stone flank |
| **08** | `sheet_08_bazaar_butano_sidestreets.png` | Central Bazaar / Market / Butano Side Streets + Akaki Tsereteli 1st Lane | Market Plaza Strip blank N wall; entire rear bazaar/Butano cluster (`1474672720`, `1474672726–30`, `1474672721`, `801354924`, `1474672708`) generic; `801354938/939` (`avaliani_courtyard_block`) 100% `gen_georgianHouse` |
| **09** | `sheet_09_interior_streets_miner_post.png` | Interior service streets around Post Office, Neoclassical Row, Univermag, Orion, Prometheus, Terracotta & Miner | Rear of ALL 3 `brick_neoclassical` buildings (`652976819`, `1474267983`, `798872242`) shows `gen_georgianHouse`! Orion blank W/S stucco; Prometheus foliage-streaked rear; `1474267980` generic box behind Terracotta; Avaliani service loop shows `ochreWindowWall` clones |
| **10** | `sheet_10_gorgasali_26maisi_north.png` | Vakhtang Gorgasali St & 26 Maisi St North Quarter | **17+ identical `gen_georgianHouse` clones** (same blue house-number plaque repeated on every facade, identical red hip roofs, zero trees/fences/yard props) leading east into generic Sanatorium Iveria |
| **11** | `sheet_11_ninoshvili_west_quarter.png` | Egnate Ninoshvili St, 1st Lane, 2nd Lane & Dead-Ends I–II (West Quarter) | **40+ identical `gen_georgianHouse` & `gen_georgianStone` clones** carpeting bare green hillsides with zero trees/fences, framed by generic Sanatorium Geolog & Gelati on the ridge |

---

## 3. Deep-Dive Audit: Shopping Mall Mertskhali ("მერცხალი" / 4 Akaki Tsereteli St) & Adjacent Buildings

### 3.1 Exact OSM Identification of Shopping Mall Mertskhali
Cross-referencing Tskaltubo's architectural registry (*C20: Architecture Guide to Tskaltubo — #40 Mercantile Center "Mertskhali", 4 Tsereteli Street, constructed 1983–1988*), Georgian business/municipal records (*„მერცხალი“ — ა. წერეთლის ქ. 4*), OpenStreetMap geometry/tags, and Street View (`sv_14_old_univermag_argonauts.png`) **unambiguously identifies**:

- **Exact OSM Building ID**: **`relation/3999286`** (multipolygon with **1 inner courtyard hole**)
- **Current OSM Tags**: `building=retail`, `building:levels=3`, `disused:shop=mall`, `name="ძველი უნივერმაღი"`, `name:en="Old Univermag"`, `name:ru="Старый Универмаг"`
- **Current World Metadata**: `facadeId: "old_univermag"`, `lm: "old_univermag"`, `nameEn: "Old Univermag (Argonauts Bas-Relief)"`, `heightM: 11.5m`, `areaM2: 3,855.1 m²`, footprint `86.6m × 44.5m`, GPS `42.328172, 42.599577`, world `cx = -1.91, cz = 36.46`, terrain slope `groundMin = 108.0m` → `groundMax = 115.98m` (**7.98m vertical slope across footprint!**), `frontEdge`: `86.63m @ 256°` facing WSW directly onto Akaki Tsereteli St (directly across from odd-numbered `way/798872241` = **1 Akaki Tsereteli St**).
- **Historical & Architectural Identity**: Built 1983–1988 as Tskaltubo's upscale three-story Soviet modernist shopping center **Mercantile Center "Mertskhali"** ("Swallow" / *მერცხალი*, also colloquially called *Old Univermag* / *ძველი უნივერმაღი* and housing the *Mertskhali* banquet hall in part of its wing at **4 Akaki Tsereteli St**). Its signature architectural form is a long stone-and-concrete modernist ring raised on an **open ground-floor piloti colonnade** around a **central landscaped courtyard with a fountain and three tiers of open interior terraces/galleries**, anchored by the **carved stone Argonauts bas-relief frieze**.

### 3.2 Everything Currently Wrong or Missing on Mertskhali (`relation/3999286`)
Visually confirmed in **Sheet 01 (`S01-4`, `S01-5`, `S01-6`)**, **Sheet 02 (`S02-1`–`S02-4`)**, and **Sheet 09 (`S09-5`)**:
1. **Severe Purple/Magenta Color Cast & Baked-In Parked Cars in `oldUnivermag.jpg`**: `HERO_CFG.old_univermag` tiles `heroUnivermag` (`uTile: 14, vTile: 11.5`) over all exterior and courtyard walls. Because `oldUnivermag.jpg` was extracted from the backlit Oct-2021 photosphere `sv_14_old_univermag_argonauts.png`, it carries strong **purple/magenta lens-flare glare** AND **two red parked hatchbacks + dark shadows baked flat into the wall texture**, repeating every 14m around the entire 87m × 45m perimeter AND inside the courtyard (`S02-1`, `S02-4`).
2. **Solid Flat Extruded Box Instead of Open 3D Ground-Floor Colonnade**: In real life (`sv_14`), the entire 1st floor along Akaki Tsereteli St is a **deep open-air recessed piloti arcade** supported by ~16–18 tall square white-concrete columns, with vehicles parked underneath and clear sightlines right through into the inner courtyard. Currently `buildHeroFootprintMesh()` extrudes a single opaque flat plane from ground to roof with zero colonnade recess, zero 3D pillars, and zero upper-floor vertical concrete fin/slit depth!
3. **Empty Bare-Grass Courtyard Hole (Zero Fountain, Zero Terraces)**: As seen in `S02-4`, the OSM courtyard hole is just empty green grass walled in by repeating purple car-baked textures — completely missing the **paved central courtyard plaza, central Soviet modernist fountain, and 3-floor open interior gallery terraces / railings** that define Mercantile Center Mertskhali.
4. **8.0m Hillside Slope Plinth Wedge & Missing Paved Forecourt/Sidewalk**: Because `groundMin=108.0m` (SE) and `groundMax=115.98m` (NW), the south corner (`S02-2`) exposes a towering raw dark-brown `stonePlinth` wedge sitting in empty grass, with **zero paved parking apron** connecting the building arcade to Akaki Tsereteli St asphalt (in `sv_14`, continuous wide asphalt/concrete runs right up under the colonnade!).
5. **Argonauts Bas-Relief Placement & Integration**: The carved Argonauts panel (`S02-1`) is floated as a single box slab (`muralW=22m`) centered on the flat purple wall instead of integrated cleanly into a limestone/concrete architectural wall bay with proper masonry framing and neutral stone palette.
6. **Missing Name, Address & Bilingual Signage**: Nowhere in `tskaltubo-world.json` or the 3D scene is `relation/3999286` identified as **Shopping Mall Mertskhali ("მერცხალი" / 4 Akaki Tsereteli St)** — it is only labeled "Old Univermag" and has zero signage.

### 3.3 Every Adjacent Building Around Mertskhali on Akaki Tsereteli St & Rustaveli Square
Every single structure surrounding `relation/3999286` along Akaki Tsereteli St and Rustaveli Square was audited visually (**Sheets 01, 02, 03, 09**):

| OSM ID | Relation to Mertskhali (4 Tsereteli) | Current Status / Texture | Exact Visual Defect Observed | Sheet Ref |
|---|---|---|---|---|
| **`relation/3999286`** | **Shopping Mall Mertskhali / Old Univermag (4 Akaki Tsereteli St)** | Hero (`old_univermag`) | Purple glare + baked red cars tiled every 14m; solid box (no open 3D colonnade); empty grass courtyard (no fountain/terraces); bare grass apron; missing Mertskhali name/signage | S01-4..6, S02-1..4, S09-5 |
| **`way/798872241`** | Directly **WEST across Tsereteli St** (`addr: 1 Akaki Tsereteli St`, `building=retail`, 10m, 389 m²) | **GENERIC `gen_stalinistGrand`** | Generic flat-roofed stone block directly opposite Mertskhali's main facade; needs real retail facade & shopfronts | S01-5..6, S02-5 |
| **`way/801354936`** | Directly **NW across Tsereteli St** (`Chveni Qalaqi` cafe POI @ `-58, 7`, 9.4m, 685 m²) | **GENERIC `gen_georgianHouse`** | Large 685 m² corner commercial/residential block showing generic cream house + repeated blue house plaque | S01-6..7, S02-6, S11-1 |
| **`way/801354935`** | Immediately west of `801354936` (`2 Egnate Ninoshvili St`, 6.45m, 167 m²) | **GENERIC `gen_georgianHouse`** | Generic house visible at Ninoshvili × Tsereteli corner | S11-1 |
| **`way/801354937`** | Directly **NW on West Tsereteli St** (`addr: 5 Akaki Tsereteli St`, 6.45m, 236 m²) | **GENERIC `gen_georgianHouse`** | Generic cream house fronting Tsereteli St between `801354936` and Clean House | S01-7 |
| **`way/1474267982`** | Immediately **SOUTH of Mertskhali** on East Tsereteli St (13.7m from road, 6.45m, 321 m²) | **GENERIC `gen_georgianHouse`** | Long 24m generic hipped house right between Mertskhali and Magti/Rustaveli Sq | S01-2..3, S02-7, S09-2 |
| **`way/798872242`** | **SE corner of Tsereteli St & Rustaveli Sq** (Magti / Moneta Express, 1,068 m², `brick_neoclassical`) | **HERO LEAK: `sideMat = gen_georgianHouse`** | Only tiny 10.8m ENE edge gets `heroBrickNeo`; **entire 50m Tsereteli-facing West & South walls show `gen_georgianHouse` + repeated blue plaques!** Zero bespoke 3D work (`lm !== 'brick_neoclassical'`) | S01-2, S02-8, S09-1..3 |
| **`way/1474267983`** | East of Magti on Rustaveli Sq (Cafe Nektari, 181 m², `brick_neoclassical`) | **HERO LEAK: `sideMat = gen_georgianHouse`** | Rear/side walls on `way/100742128` show `gen_georgianHouse`; zero bespoke 3D work | S09-3 |
| **`way/652976819`** | East edge of Rustaveli Sq (Red-Brick Neoclassical Row, 523 m², `brick_neoclassical`) | **HERO LEAK: `sideMat = gen_georgianHouse`** | Front E elevation is bespoke; **entire rear W wall facing Rustaveli interior service street shows `gen_georgianHouse`!** | S09-3 |
| **`way/652976815`** | South anchor at Tsereteli × Roundabout (Post Office / Breeze-Block Hall, 1,254 m²) | Hero (`brutalist_breeze`) | Good bespoke breeze-block shell; lower Tsereteli roadside apron bare grass | S01-1, S09-1 |
| **`way/300801348`** | SW across Tsereteli St (Hotel Tbilisi / Sanatorium Tbilisi, 19.5m, 3,662 m²) | Hero (`hotel_tbilisi`) | Impressive 5F landmark; hillside slope down to Tsereteli St is bare green grass with zero trees/terraces | S01-2..4 |
| **`way/1474267994`** | Just NW of Hotel Tbilisi on West slope (6.45m, 320 m²) | **GENERIC `gen_georgianHouse`** | Generic house visible behind/above Hotel Tbilisi & `798872241` | S01-5 |
| **`way/652976826`** | SE behind Mertskhali on Rustaveli Sq (Orion Bas-Relief Hall, 12.2m, 793 m²) | Hero (`orion_basrelief`) | East bas-relief front is great; **West & South walls facing `way/100742356` are completely blank flat cream stucco** | S09-2 |
| **`way/1474267989`** | Directly East behind Mertskhali (Hotel Prometheus, 14.8m, 908 m²) | Hero (`hotel_prometheus`) | Good front; rear West wall facing `way/956409847` tiles green tree-foliage streaks baked into `hotelPrometheus.jpg` | S09-4, S09-5 |
| **`way/1474267980`** | NE behind Mertskhali & Terracotta-Fin Hall (6.45m, 103 m²) | **GENERIC `gen_georgianHouse`** | Generic cream hip-roof house sitting directly behind Terracotta-Fin Hall | S09-6 |
| **`way/1299964566`** | North of Mertskhali at Tsereteli × Avaliani SW corner (Clean House, `9a Tsereteli`, 758 m²) | Hero (`clean_house`) | Avaliani & Fast-Food fronts great; **long South wall facing northbound Tsereteli riders is a completely blank grey concrete box!** | S01-8 |
| **`way/801354941`** | North of Avaliani Jct on **East Akaki Tsereteli St** (between Silknet & Credo Bank, 13.9m from road, 320 m²) | **GENERIC `gen_georgianHouse`** | **Glaring P0 gap** directly on primary highway between two hero landmarks! | S03-3, S03-4, S03-8, S10-1 |
| **Streetscape Gap** | Entire South-to-Mid Akaki Tsereteli St (350m: Roundabout → Clean House) | Missing props/foliage | **Zero roadside trees, zero parked cars, zero curbs/aprons/walls/bushes** along the entire 350m primary street corridor! | S01-1..8 |

---

## 4. Hero Buildings (`HERO_CFG`) with Generic Texture Leaks or Blank Exposed Walls

Even among the 59 buildings assigned a `facadeId` in `HERO_CFG`, **11 buildings** still render generic textures (`gen_georgianHouse`) or plain windowless concrete/stone shells, and **7 additional hero landmarks** expose large blank windowless side/rear walls directly to drivable streets:

### 4.1 The 11 `HERO_CFG` Generic-Leak & Plain-Wall Buildings

| OSM ID | `facadeId` | Name | Leak / Material Issue | Nearest Street (edge dist) | Sheet Ref |
|---|---|---|---|---|---|
| `way/798872242` | `brick_neoclassical` | Neoclassical Corner Block (Magti) | `sideMat: mats.georgianHouse` (`gen_georgianHouse`) covers entire 50m W/S Tsereteli & Rustaveli facades; skipped by bespoke builder (`lm !== 'brick_neoclassical'`) | Akaki Tsereteli St (11.8m) / Service #956409834 (1.9m) | S01-2, S02-8, S09-1..3 |
| `way/652976819` | `brick_neoclassical` | Red-Brick & Limestone Neoclassical Row | `sideMat: mats.georgianHouse` (`gen_georgianHouse`) covers entire 40m rear West elevation facing interior service road | Shota Rustaveli St (12.4m) / Service #100742128 (8.0m) | S09-3 |
| `way/1474267983` | `brick_neoclassical` | Neoclassical Row (Cafe Nektari) | `sideMat: mats.georgianHouse` (`gen_georgianHouse`) on rear/sides; skipped by bespoke builder | Service #100742128 (3.6m) | S09-3 |
| `way/801354938` | `avaliani_courtyard_block` | Avaliani South Apartment Block | **100% `mats.georgianHouse` (`gen_georgianHouse`)** on BOTH `frontMat` AND `sideMat`! | Egnate Ninoshvili 2nd Ln (21.1m) / Avaliani (22.2m) | S08-8 |
| `way/801354939` | `avaliani_courtyard_block` | Avaliani South Courtyard House | **100% `mats.georgianHouse` (`gen_georgianHouse`)** on BOTH `frontMat` AND `sideMat`! | Service #100744798 (17.3m) / Avaliani (28.3m) | S08-8 |
| `way/798924157` | `avaliani_miner_corner_wall` | Avaliani East Corner Residence (Miner Wall) | **100% `mats.ochreWindowWall`** (= yellow-tinted `gen_georgianHouse`) on BOTH `frontMat` AND `sideMat`! | Avaliani St service (2.0m) / Lado Avaliani St (28.1m) | S07-1, S09-8 |
| `way/798924158` | `avaliani_house_ochre_stairs` | Avaliani Ochre House with Exterior Staircase | `sideFront` uses `mats.ochreWindowWall` (= yellow-tinted `gen_georgianHouse`) facing Avaliani service loop | Avaliani St service (2.3m) / Lado Avaliani St (10.6m) | S07-2, S09-8 |
| `way/1474672737` | `market_west_annex_2f` | Market West Industrial Annex & Chimney | `frontMat` & `sideMat` = plain `mats.stonePlinth` (no windows/doors on Avaliani or service flanks) | Service #1369583134 (0.6m) / West Avaliani | S07-7, S08-4 |
| `way/1474672740` | `avaliani_rear_outbuilding` | Hotel Terrace Rear Annex | `frontMat` & `sideMat` = plain windowless `mats.weatheredConcrete` directly visible from Tsereteli St | Akaki Tsereteli St (12.0m) | S03-2 |
| `way/801354943` | `avaliani_rear_outbuilding` | Nikora East Yard Outbuilding | `frontMat` & `sideMat` = plain windowless `mats.weatheredConcrete` | Service #960644345 (12.3m) | S07-4 |
| `way/1474267981` | `avaliani_charcoal_gable` | Avaliani Dark-Gable Courtyard Structure | `frontMat` & `sideMat` = plain windowless `mats.concreteGrey` | Lado Avaliani St (26.1m) | S07-2 |

### 4.2 Additional Hero Landmarks with Prominent Blank/Underworked Side or Rear Elevations
- **`way/1446739343` (Restaurant Magnolia, `S05-1`)**: Huge blank windowless `warmCream` West facade facing the Roundabout approach.
- **`way/1299964566` (Clean House, `S01-8`)**: Long blank windowless `weatheredConcrete` South wall directly facing northbound Akaki Tsereteli St traffic.
- **`way/801354940` (Silknet / Impex / Hotel Imereti, `S03-3`)**: Blank windowless `crispWhite` North wall facing North Akaki Tsereteli St.
- **`way/810171161` (Credo Bank, `S03-4`, `S03-5`)**: Blank `warmCream` side/rear walls facing Akaki Tsereteli St and Vakhtang Gorgasali St.
- **`way/652975478` (Tskaltubo Public & Art School, `S03-6`, `S03-8`)**: Entire curved East/NE elevation facing Imereti Sq & Akaki Tsereteli St is blank `limestoneAshlar` with zero windows.
- **`way/798924293` / Market Plaza Strip (`market_plaza_strip`, `S08-1`, `S08-2`)**: Entire long North rear wall along Akaki Tsereteli 1st Lane is a completely blank cream slab.
- **`way/652975673` (Bank of Georgia / Sesili, `S08-8`)**: Blank `warmCream` rear South wall towering over Bazaar/Sesili South Alley.

---

## 5. Major Named Landmarks Currently Showing Default Generic Textures (Critical P0 Spotlight)

All 7 named perimeter landmarks registered in `scripts/build_world_data.py` (lines 1152–1250) have `facadeId: ""` and ZERO bespoke 3D builders in `src/world/landmarks.js`:

1. **Transfiguration Church (`way/798872226`, `42.326158, 42.597762`, `cx=-146.3, cz=260.2`, `18.0m`, `S04-4`)** — **WORST VISUAL DEFECT IN THE CITY**:
   - `build_world_data.py` sets `roofStyle: "church_dome"`, but `landmarks.js` NEVER handles `"church_dome"`, extruding the entire 18m footprint as a **flat-roofed rectangular apartment tower wrapped in `gen_georgianStone` (complete with steel security-barred apartment windows and a split air-conditioner unit tiled 3 stories high!)**. Completely missing Georgian cross-in-square stone walls, tall octagonal drum, conical roof, and gilded Orthodox cross!
2. **Tskaltubo Sports Centre (`way/798872245`, `42.327326, 42.602849`, `cx=267.8, cz=130.4`, `9.5m`, `2,608 m²`, `S05-3`, `S05-6`)**:
   - Huge 2,608 m² Soviet modernist sports hall directly fronting Shota Rustaveli St (16.9m) rendered as a flat `gen_stalinistGrand` generic box.
3. **Tskaltubo Culture & Community Centre (`way/501233631`, `42.325652, 42.602098`, `cx=205.9, cz=316.4`, `10.0m`, `2,180 m²`, `S05-4`)**:
   - Monumental Stalinist civic palace in Central Park south of Park Hotel rendered as a generic `gen_stalinistGrand` box.
4. **Hotel Argo (`way/1446547031`, `42.326678, 42.604752`, `cx=424.6, cz=202.4`, `13.5m`, `441 m²`, `S05-5`)**:
   - The ONLY building in the world using `gen_hotelModern`; straddles the eastern boundary (`x = [410.9, 439.2]` vs `xMax = 428.6`).
5. **Sanatorium Iveria (`way/683056374`, `42.330044, 42.604597`, `cx=411.9, cz=-171.6`, `15.5m`, `2,770 m²`, `S06-4`–`S06-8`, `S10-8`)**:
   - Iconic 1962 Stalinist Empire sanatorium flanking Miner & Cold Lake rendered as a boxy `gen_sanatoriumRuinedOchre` extrusion AND **clipped `33.7m` past `bounds.xMax = 428.6`** (`x = [360.4, 462.3]`).
6. **Sanatorium Geolog (`way/798872229`, `42.326995, 42.596726`, `cx=-236.9, cz=167.2`, `14.5m`, `3,648 m²`, `S04-6`, `S11-5`)**:
   - Massive 3,648 m² abandoned 1950s sanatorium overlooking Baratashvili St & Ninoshvili 1st Lane rendered as a flat `gen_sanatoriumRuinedOchre` box on bare DEM grass.
7. **Sanatorium Gelati (`relation/11158884`, `42.326911, 42.594950`, `cx=-383.3, cz=176.5`, `15.5m`, `4,573 m²`, `S04-7`, `S04-8`, `S11-5`)**:
   - Largest generic building in the world (4,573 m², 2 inner courtyards, `roofStyle: "belvedere"` unhandled!) rendered as a flat `gen_sanatoriumRuinedOchre` box AND **straddling `bounds.xMin = -420.36`** (`x = [-437.4, -332.0]`).

---

## 6. Eastern Boundary Audit: 26 May Stadium (`42.3292, 42.6055`) & Cold Lake / Tsivi Tba (`ტბა ცივი`)

Visually audited in **Sheet 06 (`S06-1`–`S06-8`)** and **Sheet 10 (`S10-8`)**, cross-referenced against `tskaltubo-world.json` bounds and raw OSM (`tskaltubo_full_osm.json`):

### 6.1 Current Hard Cutoff Boundaries
- **Playable World Bounds**: `minLon = 42.5945` (`xMin = -420.36m`) to **`maxLon = 42.6048` (`xMax = 428.60m`)**, `minLat = 42.3254` (`zSouth = +344.35m`) to `maxLat = 42.3316` (`zNorth = -344.35m`).
- **Core 1:1 DEM Bounds**: `xMin = -478.05m` to **`xMax = 486.30m`** (`maxLon = 42.6055`), `z ∈ [-410.99, +410.99]`.
- Beyond `x = 486.3m`, terrain switches to procedural outer foothills covered with `foothill-ridge-trees` cards.

### 6.2 What Is Cut Off or Undeveloped at 26 May Stadium (FC Samgurali)
Reference coordinate `42.3292, 42.6055` = world **`(x = 486.30, z = -77.76)`** — literally sitting RIGHT ON the outer edge of the DEM and **`57.7m` EAST of `bounds.xMax = 428.60m`**!
- **Main Stadium Compound (`relation/20167852`, "Tskaltubo Stadium", `x = [387.6, 671.8], z = [-172.4, 100.1]`)**: Present in `world.areas` ONLY as a flat untextured bright-green `kind: "pitch"` polygon (`S06-2`, `S06-3`, `S06-8`) — **85% outside playable bounds**, extending **185.5m past the DEM edge**, with **foothill ridge tree cards spawning directly across the field!**
- **Main Soccer Pitch (`way/1474694417`, `x = [444.9, 577.5], z = [-118.1, 10.8]`)**: **100% outside playable `xMax = 428.6m`**; rendered only as bare green quad with zero pitch lines, goals, corner flags, or floodlight masts.
- **Athletics Running Track (`way/957766430`, `x = [440.2, 582.3], z = [-123.8, 14.6]`)**: **100% OMITTED** from `world.areas`.
- **Secondary Soccer Training Pitch (`way/957766431`, `x = [538.3, 662.0], z = [-83.7, 37.3]`)**: **100% OMITTED** from `world.areas`.
- **Stadium Grandstands & Buildings — ALL 6 EXCLUDED from `world.buildings`**:
  - `way/1474694410` (`building=grandstand`, West Main Stand, `x = [425, 463], z = [-76, 13]`) — excluded!
  - `way/1474694409` (`building=grandstand`, North Stand, `x = [493, 584], z = [-137, -102]`) — excluded!
  - `way/1474694416` (`x = [436, 461], z = [-83, -59]`), `way/1474694413` (`x = [443, 466], z = [27, 45]`), `way/1474694415` (`x = [487, 512], z = [-129, -104]`), `way/1474694414` (`x = [585, 611], z = [-107, -76]`) — all excluded!
- **Access Roads Cut Off**: Otia Ioseliani St (`way/100738401`, runs to `x = 531, z = -184`) and 26 Maisi St (`way/130738834`, runs to `x = 531, z = -184`) both terminate mid-stride at `xMax = 428.6m` (`S06-1`, `S06-6`, `S06-7`).

### 6.3 What Is Cut Off or Undeveloped at Cold Lake / Tsivi Tba (`ტბა ცივი`)
- **Cold Lake (`way/850858142`, `name="ტბა ცივი"`, `natural=water, water=lake`, `42.330302, 42.608482`)**: World footprint **`x = [549.0, 899.6], z = [-280.2, -65.4]`** (`350.6m E-W × 214.8m N-S`) — sits **`120.4m` to `471.0m` EAST of `bounds.xMax = 428.6m`** and **`62.7m` to `413.3m` EAST of `dem.xMax = 486.3m`**. **100% MISSING** from `tskaltubo-world.json` (`S06-6`, `S06-7`, `S06-8`)!
- **Restaurant "Lake Side" (`way/652975812`, `amenity=restaurant, name="Lake Side"`, `42.331181, 42.608388`)**: World **`x = [715.4, 737.8], z = [-305.2, -287.5]`** — **100% MISSING**!
- **Lakeside Park (`way/964526331`, `leisure=park`, `x = [536.7, 729.6], z = [-203.5, -43.6]`)** and Lakeside Swimming Pools (`way/1172522388`, `way/1172522389`, `x = [839.8, 878.9], z = [-279.1, -253.7]`) — **100% MISSING**!
- **Feeder / Outflow Streams** (`way/1229975340`, `way/263463992`, `way/1181017892`, `way/1181017893`, `way/1229975343`) — **ALL MISSING**!
- **Sanatorium Iveria (`way/683056374`)**: Straddles the eastern edge (`x = [360.4, 462.3]`) and needs both full in-bounds DEM coverage and bespoke Stalinist architecture.
- **Additional Eastern Buildings Cut Off (30 buildings in `x ∈ [425, 921], z ∈ [-360, 220]`)**: Includes 4F Hotel `way/1473808638` (`x=[463,532]`), abandoned block `way/1473815068` (`x=[581,638]`), **Sanatorium Sinatle** (`way/798924139`, `x=[675,720], z=[205,267]`), and **Sanatorium Imereti** (`way/798924142`, `x=[761,921], z=[216,298]`).
- **Required Minimum Eastern Expansion**: To cleanly enclose 26 May Stadium, Sanatorium Iveria, Cold Lake, Restaurant Lake Side, and green shoreline margins, `bounds.xMax` must expand from `428.6m` (`lon 42.6048`) to at least **`~960–1,000m` (`lon ~42.6113–42.6118`)** with DEM padding to **`~1,040m`**!

---

## 7. Complete Exhaustive Inventory of All 109 Default/Generic-Textured Buildings

Every single non-hero building in `public/data/tskaltubo-world.json` rendered via `pickContextStyle()` (`gen_georgianHouse`, `gen_georgianStone`, `gen_stalinistGrand`, `gen_sanatoriumRuinedOchre`, `gen_hotelModern`) is enumerated below, sorted by Priority Tier (**P0: 28**, **P1: 72**, **P2: 9**; Total = **109**).

### 7.1 Priority Tier P0 — Critical Landmarks & Primary/Secondary Arterial Frontage (28 Buildings)

| OSM ID | Name / OSM Address | Default Texture | Kind / Style | Height | Area | Lat, Lon | World (cx, cz) | Nearest Drivable Street (edge dist) | Visible? | Tier | Sheet Ref |
|---|---|---|---|---:|---:|---|---|---|:-:|:-:|---|
| `way/810171162` | — | `gen_georgianHouse` | house / georgian | 6.45m | 211 m² | 42.330542, 42.599576 | (-1.99, -226.8) | 26 Maisi St (3.5m) | Yes | **P0** | Sheet 10 |
| `way/810171153` | — | `gen_georgianHouse` | house / georgian | 6.45m | 128 m² | 42.325955, 42.596362 | (-266.86, 282.72) | Unnamed (service #100744820) (2.8m); Nikoloz Baratashvili Street 5.4m | Yes | **P0** | Sheet 04 |
| `way/801354936` | — | `gen_georgianHouse` | house / georgian | 9.4m | 685 m² | 42.328485, 42.598783 | (-67.37, 1.62) | Egnate Ninoshvili Street (4.7m); Akaki Tsereteli Street 10.9m | Yes | **P0** | Sheet 01, 02 |
| `way/810171163` | — | `gen_georgianHouse` | house / georgian | 6.45m | 101 m² | 42.330578, 42.599855 | (20.98, -230.85) | 26 Maisi St (11.1m) | Yes | **P0** | Sheet 10 |
| `way/810171176` | — | `gen_georgianHouse` | house / georgian | 9.4m | 467 m² | 42.330745, 42.602873 | (269.74, -249.36) | Unnamed (service #960646700) (3.5m); 26 Maisi St 11.8m | Yes | **P0** | Sheet 10 |
| `way/1473815072` | — | `gen_georgianHouse` | house / georgian | 3.3m | 22 m² | 42.326050, 42.597476 | (-175.05, 272.12) | Nikoloz Baratashvili Street (12m) | Yes | **P0** | Sheet 04 |
| `way/798872225` | — | `gen_stalinistGrand` | apartment / modernist | 13.15m | 1708 m² | 42.325560, 42.597869 | (-142.64, 326.52) | Unnamed (service #964888223) (10m); Nikoloz Baratashvili Street 12.1m | Yes | **P0** | Sheet 04 |
| `way/1474267982` | — | `gen_georgianHouse` | house / georgian | 6.45m | 321 m² | 42.327317, 42.599915 | (25.95, 131.42) | Unnamed (service #100742356) (5.4m); Akaki Tsereteli Street 13.7m | Yes | **P0** | Sheet 01, 02 |
| `way/801354941` | — | `gen_georgianHouse` | house / georgian | 6.45m | 320 m² | 42.330071, 42.599357 | (-20.07, -174.5) | Vakhtang Gorgasali Street (1.9m); Akaki Tsereteli Street 13.9m | Yes | **P0** | Sheet 03, 10 |
| `way/798872241` | _(addr: 1 აკაკი წერეთელის ქუჩა)_ | `gen_stalinistGrand` | commercial / commercial | 10m | 389 m² | 42.328103, 42.598914 | (-56.54, 44.12) | Egnate Ninoshvili 1st Lane (1.6m); Akaki Tsereteli Street 14m | Yes | **P0** | Sheet 01, 02 |
| `way/810171173` | — | `gen_georgianHouse` | house / georgian | 9.4m | 344 m² | 42.330690, 42.601966 | (195, -243.3) | Vakhtang Gorgasali Street (12.2m); 26 Maisi St 15.2m | Yes | **P0** | Sheet 10 |
| `way/1446547031` | Hotel Argo / სასტუმრო არგო | `gen_hotelModern` | hotel / hotel | 13.5m | 441 m² | 42.326678, 42.604752 | (424.63, 202.43) | Unnamed (service #127168682) (13.3m); Rustaveli St 16.6m | Yes | **P0** | Sheet 05 |
| `way/798872245` | Tskaltubo Sports Centre / წყალტუბოს სპორტის სასახლე | `gen_stalinistGrand` | civic / modernist | 9.5m | 2608 m² | 42.327326, 42.602849 | (267.77, 130.36) | Shota Rustaveli Street (16.9m) | Yes | **P0** | Sheet 05 |
| `way/810171167` | — | `gen_georgianHouse` | house / georgian | 3.3m | 84 m² | 42.330568, 42.600159 | (46.04, -229.7) | 26 Maisi St (19.6m) | Yes | **P0** | Sheet 10 |
| `way/798872244` | — | `gen_georgianHouse` | house / georgian | 6.45m | 686 m² | 42.327031, 42.604220 | (380.76, 163.16) | Unnamed (service #100740800) (5.6m); Rustaveli St 19.7m | Yes | **P0** | Sheet 05 |
| `way/798872226` | Transfiguration Church / ფერისცვალების ტაძარი | `gen_georgianStone` | church / church | 18m | 295 m² | 42.326154, 42.597834 | (-145.55, 260.58) | Nikoloz Baratashvili Street (22.5m) | Yes | **P0** | Sheet 04 |
| `way/801354937` | _(addr: 5 აკაკი წერეთელის ქუჩა)_ | `gen_georgianHouse` | house / georgian | 6.45m | 236 m² | 42.328726, 42.598688 | (-75.19, -25.13) | Unnamed (service #100744798) (21.8m); Akaki Tsereteli Street 22.8m | Yes | **P0** | Sheet 01, 02 |
| `way/810171164` | — | `gen_georgianHouse` | house / georgian | 6.45m | 198 m² | 42.330419, 42.599834 | (19.28, -213.2) | Vakhtang Gorgasali Street (21.8m); 26 Maisi St 23.1m | Yes | **P0** | Sheet 10 |
| `way/798872227` | — | `gen_georgianHouse` | house / georgian | 9.4m | 407 m² | 42.325808, 42.595989 | (-297.65, 299.01) | Unnamed (service #100744820) (0.6m); Nikoloz Baratashvili Street 23.9m | Yes | **P0** | Sheet 04 |
| `way/798872247` | — | `gen_georgianHouse` | house / georgian | 6.45m | 1050 m² | 42.327799, 42.604722 | (422.17, 77.89) | Unnamed (service #957766429) (1.4m); Unnamed(secondary#910410863) 29.4m | Yes | **P0** | Sheet 05 |
| `way/683056374` | Sanatorium Iveria / სანატორიუმი ივერია | `gen_sanatoriumRuinedOchre` | sanatorium / stalinist | 15.5m | 2770 m² | 42.330044, 42.604597 | (411.87, -171.56) | Unnamed (service #1204492357) (12.5m); 26 Maisi St 39.9m | Yes | **P0** | Sheet 06, 10 |
| `relation/11158884` | Sanatorium Gelati / სანატორიუმი გელათი | `gen_sanatoriumRuinedOchre` | sanatorium / stalinist | 15.5m | 4573 m² | 42.326911, 42.594950 | (-383.29, 176.53) | Unnamed (service #100741518) (8m); Nikoloz Baratashvili Street 41.1m | Yes | **P0** | Sheet 04 |
| `way/801354935` | _(addr: 2 ეგნატე ნინოშვილის ქუჩა)_ | `gen_georgianHouse` | house / georgian | 6.45m | 167 m² | 42.328499, 42.598474 | (-92.81, 0.07) | Egnate Ninoshvili Street (5.6m); Akaki Tsereteli Street 41.7m | Yes | **P0** | Sheet 11 |
| `way/1474267980` | — | `gen_georgianHouse` | house / georgian | 6.45m | 103 m² | 42.328374, 42.600546 | (77.97, 14) | Unnamed (service #956409849) (9.2m); Lado Avaliani Street 44.9m | Yes | **P0** | Sheet 09 (S09-6) |
| `way/798872229` | Sanatorium Geolog / სანატორიუმი გეოლოგი | `gen_sanatoriumRuinedOchre` | sanatorium / stalinist | 14.5m | 3648 m² | 42.326995, 42.596726 | (-236.91, 167.18) | Unnamed (service #963872860) (5.1m); Nikoloz Baratashvili Street 63m | Yes | **P0** | Sheet 04 |
| `way/501233631` | Tskaltubo Culture & Community Centre / კულტურის სახლი | `gen_stalinistGrand` | civic / stalinist | 10m | 2180 m² | 42.325652, 42.602098 | (205.87, 316.41) | Unnamed (service #918637536) (27.2m) | Yes | **P0** | Sheet 05 |
| `way/798872243` | — | `gen_stalinistGrand` | apartment / modernist | 13.15m | 811 m² | 42.326605, 42.602723 | (257.44, 210.48) | Unnamed (service #127168682) (27.4m) | Yes | **P0** | Sheet 05 |
| `way/1181884133` | — | `gen_georgianHouse` | house / georgian | 3.3m | 136 m² | 42.326116, 42.603178 | (294.91, 264.85) | Unnamed (service #127168682) (7.7m) | Yes | **P0** | Sheet 05 |

### 7.2 Priority Tier P1 — Drivable Residential Streets, Bazaar/Butano Rear & Gorgasali/Ninoshvili Frontage (72 Buildings)

| OSM ID | Name / OSM Address | Default Texture | Kind / Style | Height | Area | Lat, Lon | World (cx, cz) | Nearest Drivable Street (edge dist) | Visible? | Tier | Sheet Ref |
|---|---|---|---|---:|---:|---|---|---|:-:|:-:|---|
| `way/1474672720` | — | `gen_georgianStone` | commercial / commercial | 3.5m | 21 m² | 42.331269, 42.595933 | (-302.28, -307.6) | Akaki Tsereteli 1st Lane (1.8m) | Yes | **P1** | Sheet 08 |
| `way/1474672730` | — | `gen_georgianStone` | commercial / commercial | 6.85m | 637 m² | 42.331318, 42.596361 | (-266.97, -313.03) | Akaki Tsereteli 1st Lane (3.6m) | Yes | **P1** | Sheet 08 |
| `way/1474672729` | — | `gen_georgianHouse` | commercial / commercial | 3.5m | 78 m² | 42.331147, 42.596623 | (-245.35, -294.07) | Akaki Tsereteli 1st Lane (15.5m) | Yes | **P1** | Sheet 08 |
| `way/798872235` | _(addr: 7 ეგნატე ნინოშვილის ქუჩა)_ | `gen_georgianHouse` | house / georgian | 6.45m | 191 m² | 42.328372, 42.596788 | (-231.8, 14.24) | Egnate Ninoshvili 1st Lane (4.7m) | Yes | **P1** | Sheet 11 |
| `way/798872233` | _(addr: 10 ეგნატე ნინოშვილის I შესახვევი)_ | `gen_georgianHouse` | house / georgian | 6.45m | 186 m² | 42.328129, 42.597321 | (-187.84, 41.18) | Egnate Ninoshvili 1st Lane (7.5m) | Yes | **P1** | Sheet 11 |
| `way/1474267994` | — | `gen_georgianHouse` | house / georgian | 6.45m | 320 m² | 42.327745, 42.598250 | (-111.31, 83.81) | Egnate Ninoshvili 1st Lane (9.3m) | Yes | **P1** | Sheet 11 |
| `way/1594244199` | _(addr: 9ა ეგნატე ნინოშვილის ქუჩა)_ | `gen_georgianHouse` | house / georgian | 6.45m | 119 m² | 42.328288, 42.596087 | (-289.52, 23.58) | Egnate Ninoshvili 1st Lane (10.9m) | Yes | **P1** | Sheet 11 |
| `way/798872231` | _(addr: 4 ეგნატე ნინოშვილის I შესახვევი)_ | `gen_georgianHouse` | house / georgian | 6.45m | 173 m² | 42.328021, 42.598042 | (-128.38, 53.17) | Egnate Ninoshvili 1st Lane (11m) | Yes | **P1** | Sheet 11 |
| `way/798872232` | _(addr: 6 ეგნატე ნინოშვილის I შესახვევი)_ | `gen_georgianHouse` | house / georgian | 6.45m | 208 m² | 42.327967, 42.597761 | (-151.54, 59.16) | Egnate Ninoshvili 1st Lane (13.7m) | Yes | **P1** | Sheet 11 |
| `way/798872234` | _(addr: 8 ეგნატე ნინოშვილის I შესახვევი)_ | `gen_georgianHouse` | house / georgian | 6.45m | 176 m² | 42.328096, 42.597549 | (-169.06, 44.88) | Egnate Ninoshvili 1st Lane (20.8m) | Yes | **P1** | Sheet 11 |
| `way/798924167` | _(addr: 14 ეგნატე ნინოშვილის ქუჩა)_ | `gen_georgianHouse` | house / georgian | 6.45m | 281 m² | 42.328900, 42.596382 | (-265.25, -44.39) | Egnate Ninoshvili 2nd Lane (4m) | Yes | **P1** | Sheet 11 |
| `way/1474672710` | _(addr: 4 ეგნატე ნინოშვილის II შესახვევი)_ | `gen_georgianHouse` | house / georgian | 6.45m | 196 m² | 42.329187, 42.596847 | (-226.93, -76.27) | Egnate Ninoshvili 2nd Lane (6.3m) | Yes | **P1** | Sheet 11 |
| `way/801354926` | _(addr: 19 ლადო ავალიანის ქუჩა)_ | `gen_georgianStone` | commercial / commercial | 3.5m | 271 m² | 42.329613, 42.596784 | (-232.11, -123.67) | Egnate Ninoshvili 2nd Lane (6.4m) | Yes | **P1** | Sheet 11 |
| `way/801354925` | _(addr: 19 ეგნატე ნინოშვილის II შესახვევი)_ | `gen_georgianHouse` | commercial / commercial | 3.5m | 115 m² | 42.329655, 42.596972 | (-216.63, -128.24) | Egnate Ninoshvili 2nd Lane (7.6m) | Yes | **P1** | Sheet 11 |
| `way/801354933` | _(addr: 15 ეგნატე ნინოშვილის II შესახვევი)_ | `gen_georgianHouse` | house / georgian | 9.4m | 361 m² | 42.329210, 42.596236 | (-277.27, -78.85) | Egnate Ninoshvili 2nd Lane (8.5m) | Yes | **P1** | Sheet 11 |
| `way/798924168` | _(addr: 16 ეგნატე ნინოშვილის ქუჩა)_ | `gen_georgianHouse` | house / georgian | 6.45m | 244 m² | 42.328853, 42.596165 | (-283.16, -39.23) | Egnate Ninoshvili 2nd Lane (10.5m) | Yes | **P1** | Sheet 11 |
| `way/801354927` | _(addr: 17 ეგნატე ნინოშვილის II შესახვევი)_ | `gen_georgianHouse` | commercial / commercial | 3.5m | 131 m² | 42.329550, 42.596615 | (-246.05, -116.64) | Egnate Ninoshvili 2nd Lane (14m) | Yes | **P1** | Sheet 11 |
| `way/801354928` | _(addr: 15ა ეგნატე ნინოშვილის II შესახვევი)_ | `gen_georgianStone` | commercial / commercial | 3.5m | 127 m² | 42.329511, 42.596460 | (-258.78, -112.28) | Egnate Ninoshvili 2nd Lane (22.1m) | Yes | **P1** | Sheet 11 |
| `way/1474672714` | — | `gen_georgianHouse` | house / georgian | 3.3m | 74 m² | 42.329482, 42.597689 | (-157.5, -109.06) | Egnate Ninoshvili 2nd Lane (22.1m); Lado Avaliani Street 42.8m | Yes | **P1** | Sheet 11 |
| `way/798924170` | _(addr: 18 ეგნატე ნინოშვილის ქუჩა)_ | `gen_georgianHouse` | house / georgian | 6.45m | 155 m² | 42.328671, 42.595657 | (-325.03, -18.98) | Egnate Ninoshvili Street (4.6m) | Yes | **P1** | Sheet 11 |
| `way/798924169` | _(addr: 16ა ეგნატე ნინოშვილის ქუჩა)_ | `gen_georgianHouse` | house / georgian | 3.3m | 79 m² | 42.328642, 42.596128 | (-286.18, -15.78) | Egnate Ninoshvili Street (5.5m) | Yes | **P1** | Sheet 11 |
| `way/801354920` | _(addr: 18ა ეგნატე ნინოშვილის ქუჩა)_ | `gen_georgianHouse` | house / georgian | 6.45m | 115 m² | 42.329076, 42.595481 | (-339.47, -63.96) | Egnate Ninoshvili Street (9.8m) | Yes | **P1** | Sheet 11 |
| `way/798872236` | _(addr: 5 ეგნატე ნინოშვილის ქუჩა)_ | `gen_georgianHouse` | house / georgian | 6.45m | 163 m² | 42.328439, 42.597124 | (-204.06, 6.75) | Egnate Ninoshvili Street (11.2m) | Yes | **P1** | Sheet 11 |
| `way/798872240` | _(addr: 6 ეგნატე ნინოშვილის ქუჩა)_ | `gen_georgianHouse` | house / georgian | 6.45m | 157 m² | 42.328740, 42.597619 | (-163.25, -26.65) | Egnate Ninoshvili Street (12.8m) | Yes | **P1** | Sheet 11 |
| `way/798872239` | _(addr: 4 ეგნატე ნინოშვილის ქუჩა)_ | `gen_georgianHouse` | house / georgian | 6.45m | 107 m² | 42.328662, 42.598093 | (-124.21, -17.99) | Egnate Ninoshvili Street (14.3m) | Yes | **P1** | Sheet 11 |
| `way/798872237` | _(addr: 3 ეგნატე ნინოშვილის ქუჩა)_ | `gen_georgianHouse` | house / georgian | 6.45m | 141 m² | 42.328372, 42.597390 | (-182.16, 14.23) | Egnate Ninoshvili Street (17m) | Yes | **P1** | Sheet 11 |
| `way/801354910` | _(addr: 13 ეგნატე ნინოშვილის ქუჩა)_ | `gen_georgianHouse` | house / georgian | 6.45m | 158 m² | 42.329041, 42.594908 | (-386.76, -60.12) | Egnate Ninoshvili Street (22m) | Yes | **P1** | Sheet 11 |
| `way/798872238` | _(addr: 3ა ეგნატე ნინოშვილის ქუჩა)_ | `gen_georgianHouse` | house / georgian | 3.3m | 57 m² | 42.328317, 42.597600 | (-164.85, 20.34) | Egnate Ninoshvili Street (22.6m) | Yes | **P1** | Sheet 11 |
| `way/798924165` | _(addr: 12 ეგნატე ნინოშვილის ქუჩა)_ | `gen_georgianHouse` | house / georgian | 6.45m | 132 m² | 42.328884, 42.596873 | (-224.81, -42.61) | Unnamed (residential #1389530321) (14.7m) | Yes | **P1** | Sheet 11 |
| `way/798924164` | _(addr: 8 ეგნატე ნინოშვილის ქუჩა)_ | `gen_georgianHouse` | house / georgian | 6.45m | 310 m² | 42.328855, 42.597243 | (-194.29, -39.45) | Unnamed (residential #1389530321) (17.3m) | Yes | **P1** | Sheet 11 |
| `way/798924166` | _(addr: 10 ეგნატე ნინოშვილის ქუჩა)_ | `gen_georgianHouse` | house / georgian | 6.45m | 108 m² | 42.328887, 42.597024 | (-212.36, -43) | Unnamed (residential #1389530321) (18.2m) | Yes | **P1** | Sheet 11 |
| `way/801354932` | _(addr: 13 ეგნატე ნინოშვილის II შესახვევი)_ | `gen_georgianHouse` | house / georgian | 6.45m | 132 m² | 42.329195, 42.596002 | (-296.52, -77.18) | Unnamed (service #100740533) (3.8m) | Yes | **P1** | Sheet 11 |
| `way/801354921` | _(addr: 3 ეგნატე ნინოშვილის II შესახვევი)_ | `gen_georgianHouse` | house / georgian | 6.45m | 156 m² | 42.329125, 42.595643 | (-326.11, -69.4) | Unnamed (service #100740533) (5.8m) | Yes | **P1** | Sheet 11 |
| `way/801354922` | _(addr: 5 ეგნატე ნინოშვილის II შესახვევი)_ | `gen_georgianHouse` | house / georgian | 6.45m | 163 m² | 42.329268, 42.595701 | (-321.36, -85.35) | Unnamed (service #100740533) (8.7m) | Yes | **P1** | Sheet 11 |
| `way/801354929` | _(addr: 11 ეგნატე ნინოშვილის II შესახვევი)_ | `gen_georgianHouse` | house / georgian | 6.45m | 200 m² | 42.329399, 42.596173 | (-282.43, -99.84) | Unnamed (service #100740533) (10.9m) | Yes | **P1** | Sheet 11 |
| `way/801354931` | _(addr: 7ა ეგნატე ნინოშვილის II შესახვევი)_ | `gen_georgianHouse` | commercial / commercial | 3.5m | 222 m² | 42.329687, 42.595917 | (-303.59, -131.89) | Unnamed (service #100740533) (18.4m) | Yes | **P1** | Sheet 11 |
| `way/801354930` | _(addr: 9 ეგნატე ნინოშვილის II შესახვევი)_ | `gen_georgianStone` | commercial / commercial | 3.5m | 255 m² | 42.329647, 42.596145 | (-284.8, -127.39) | Unnamed (service #100740533) (19.3m) | Yes | **P1** | Sheet 11 |
| `way/1474267990` | — | `gen_georgianHouse` | house / georgian | 3.3m | 42 m² | 42.326448, 42.596789 | (-231.73, 227.99) | Unnamed (service #100740907) (0.5m); Nikoloz Baratashvili Street 44.9m | Yes | **P1** | Sheet 04 |
| `way/810171147` | — | `gen_georgianHouse` | house / georgian | 6.45m | 229 m² | 42.327271, 42.596001 | (-296.64, 136.47) | Unnamed (service #100741518) (19.5m) | Yes | **P1** | Sheet 04 |
| `way/810171152` | — | `gen_georgianHouse` | house / georgian | 6.45m | 115 m² | 42.325852, 42.595416 | (-344.88, 294.17) | Unnamed (service #100744820) (18.7m); Nikoloz Baratashvili Street 33.2m | Yes | **P1** | Sheet 04 |
| `way/1474267991` | — | `gen_georgianHouse` | house / georgian | 3.3m | 70 m² | 42.327606, 42.595840 | (-309.91, 99.33) | Unnamed (service #1241443632) (16m) | Yes | **P1** | Sheet 04 |
| `way/1473808650` | — | `gen_georgianHouse` | house / georgian | 9.4m | 415 m² | 42.326175, 42.604602 | (412.26, 258.31) | Unnamed (service #127168682) (44.6m) | Yes | **P1** | Sheet 05 |
| `way/1474672726` | _(building=roof)_ | `gen_georgianStone` | commercial / commercial | 3.5m | 47 m² | 42.331048, 42.596096 | (-288.81, -283.06) | Unnamed (service #1369583133) (1.7m) | Yes | **P1** | Sheet 08 |
| `way/1474672727` | — | `gen_georgianHouse` | commercial / commercial | 3.5m | 42 m² | 42.331078, 42.596013 | (-295.66, -286.39) | Unnamed (service #1369583133) (2.4m) | Yes | **P1** | Sheet 08 |
| `way/1474672728` | — | `gen_georgianStone` | commercial / commercial | 3.5m | 112 m² | 42.331150, 42.596035 | (-293.87, -294.37) | Unnamed (service #1369583133) (2.4m) | Yes | **P1** | Sheet 08 |
| `way/938206077` | — | `gen_georgianHouse` | house / georgian | 6.45m | 134 m² | 42.329896, 42.599648 | (3.93, -155.04) | Unnamed (service #960644345) (9.2m); Akaki Tsereteli Street 42.4m | Yes | **P1** | Sheet 10 |
| `way/1474672718` | — | `gen_georgianHouse` | house / georgian | 3.3m | 52 m² | 42.329819, 42.599668 | (5.62, -146.53) | Unnamed (service #960644345) (12m); Lado Avaliani Street 37.3m | Yes | **P1** | Sheet 10 |
| `way/801354944` | — | `gen_georgianHouse` | house / georgian | 6.45m | 131 m² | 42.329700, 42.600182 | (47.94, -133.34) | Unnamed (service #960644346) (9.8m); Lado Avaliani Street 38.2m | Yes | **P1** | Sheet 10 |
| `way/801354945` | — | `gen_georgianHouse` | house / georgian | 6.45m | 215 m² | 42.329590, 42.600374 | (63.78, -121.09) | Unnamed (service #960644346) (10.4m); Lado Avaliani Street 35.3m | Yes | **P1** | Sheet 10 |
| `way/1474672721` | — | `gen_georgianHouse` | commercial / commercial | 3.5m | 60 m² | 42.331192, 42.595876 | (-306.95, -299.01) | Unnamed (service #963872817) (1.1m) | Yes | **P1** | Sheet 08 |
| `way/801354924` | _(addr: 21 ლადო ავალიანის ქუჩა)_ | `gen_georgianStone` | commercial / commercial | 3.5m | 156 m² | 42.329858, 42.596627 | (-245.01, -150.83) | Unnamed (service #963872842) (9.4m) | Yes | **P1** | Sheet 08 |
| `way/1594244198` | — | `gen_georgianHouse` | house / georgian | 3.3m | 59 m² | 42.328522, 42.595349 | (-350.36, -2.43) | Unnamed (service #964881924) (0.9m) | Yes | **P1** | Sheet 11 |
| `way/798924172` | _(addr: 5 ეგნატე ნინოშვილის I ჩიხი)_ | `gen_georgianHouse` | house / georgian | 9.4m | 432 m² | 42.328133, 42.594912 | (-386.37, 40.75) | Unnamed (service #964881924) (5.8m) | Yes | **P1** | Sheet 11 |
| `way/798924171` | _(addr: 9 ეგნატე ნინოშვილის ქუჩა)_ | `gen_georgianHouse` | house / georgian | 9.4m | 491 m² | 42.328277, 42.595753 | (-317.12, 24.8) | Unnamed (service #964881924) (16.8m) | Yes | **P1** | Sheet 11 |
| `way/810171174` | — | `gen_georgianHouse` | house / georgian | 6.45m | 223 m² | 42.330581, 42.602302 | (222.67, -231.21) | Vakhtang Gorgasali Street (1.1m); 26 Maisi St 31.1m | Yes | **P1** | Sheet 10 |
| `way/810171169` | — | `gen_georgianHouse` | house / georgian | 6.45m | 302 m² | 42.330183, 42.600545 | (77.89, -186.97) | Vakhtang Gorgasali Street (2.4m); 26 Maisi St 62.8m | Yes | **P1** | Sheet 10 |
| `way/801354942` | — | `gen_georgianHouse` | house / georgian | 6.45m | 220 m² | 42.330035, 42.599830 | (18.92, -170.56) | Vakhtang Gorgasali Street (5m); Akaki Tsereteli Street 56.2m | Yes | **P1** | Sheet 10 |
| `way/810171170` | — | `gen_georgianHouse` | house / georgian | 6.45m | 265 m² | 42.330164, 42.600806 | (99.43, -184.81) | Vakhtang Gorgasali Street (9.3m) | Yes | **P1** | Sheet 10 |
| `way/810171171` | — | `gen_georgianHouse` | house / georgian | 6.45m | 195 m² | 42.330210, 42.601983 | (196.4, -189.98) | Vakhtang Gorgasali Street (10m) | Yes | **P1** | Sheet 10 |
| `way/798924161` | — | `gen_georgianHouse` | house / georgian | 6.45m | 173 m² | 42.329692, 42.601094 | (123.13, -132.38) | Vakhtang Gorgasali Street (10.6m) | Yes | **P1** | Sheet 10 |
| `way/810171166` | — | `gen_georgianHouse` | house / georgian | 6.45m | 169 m² | 42.330302, 42.600253 | (53.85, -200.2) | Vakhtang Gorgasali Street (10.7m); 26 Maisi St 46.4m | Yes | **P1** | Sheet 10 |
| `way/810171165` | — | `gen_georgianHouse` | house / georgian | 6.45m | 151 m² | 42.330296, 42.600050 | (37.12, -199.5) | Vakhtang Gorgasali Street (11.2m); 26 Maisi St 42.3m | Yes | **P1** | Sheet 10 |
| `way/810171172` | — | `gen_georgianHouse` | house / georgian | 6.45m | 159 m² | 42.330426, 42.601879 | (187.82, -213.93) | Vakhtang Gorgasali Street (18.5m); 26 Maisi St 53.5m | Yes | **P1** | Sheet 10 |
| `way/810171175` | — | `gen_georgianHouse` | house / georgian | 6.45m | 234 m² | 42.330539, 42.602536 | (242, -226.44) | Vakhtang Gorgasali Street (19.1m); 26 Maisi St 33.7m | Yes | **P1** | Sheet 10 |
| `way/801354913` | _(addr: 2 ეგნატე ნინოშვილის I ჩიხი)_ | `gen_georgianHouse` | house / georgian | 6.45m | 190 m² | 42.328802, 42.594769 | (-398.22, -33.55) | ეგნატე ნინოშვილის I ჩიხი (2.8m) | Yes | **P1** | Sheet 11 |
| `way/801354912` | _(addr: 11 ეგნატე ნინოშვილის ქუჩა)_ | `gen_georgianHouse` | house / georgian | 6.45m | 237 m² | 42.328828, 42.595017 | (-377.75, -36.39) | ეგნატე ნინოშვილის I ჩიხი (3.5m) | Yes | **P1** | Sheet 11 |
| `way/798924177` | _(addr: 1ა ეგნატე ნინოშვილის I ჩიხი)_ | `gen_georgianHouse` | house / georgian | 6.45m | 201 m² | 42.328548, 42.594761 | (-398.85, -5.32) | ეგნატე ნინოშვილის I ჩიხი (10.1m) | Yes | **P1** | Sheet 11 |
| `way/801354918` | _(addr: 4 ეგნატე ნინოშვილის II ჩიხი)_ | `gen_georgianStone` | commercial / commercial | 3.5m | 265 m² | 42.330028, 42.595476 | (-339.9, -169.68) | ეგნატე ნინოშვილის II ჩიხი (6.8m) | Yes | **P1** | Sheet 11 |
| `way/801354915` | _(addr: 6 ეგნატე ნინოშვილის II ჩიხი)_ | `gen_georgianHouse` | commercial / commercial | 3.5m | 160 m² | 42.330081, 42.595240 | (-359.37, -175.63) | ეგნატე ნინოშვილის II ჩიხი (7.1m) | Yes | **P1** | Sheet 08 |
| `way/801354909` | _(addr: 22 ეგნატე ნინოშვილის ქუჩა)_ | `gen_stalinistGrand` | commercial / commercial | 6.85m | 363 m² | 42.329778, 42.594962 | (-382.31, -141.99) | ეგნატე ნინოშვილის II ჩიხი (8.9m) | Yes | **P1** | Sheet 11 |
| `way/1474672706` | — | `gen_georgianStone` | commercial / commercial | 3.5m | 59 m² | 42.329799, 42.595371 | (-348.56, -144.33) | ეგნატე ნინოშვილის II ჩიხი (9.6m) | Yes | **P1** | Sheet 11 |
| `way/801354919` | _(addr: 20 ეგნატე ნინოშვილის ქუჩა)_ | `gen_georgianHouse` | commercial / commercial | 3.5m | 181 m² | 42.329642, 42.595418 | (-344.7, -126.83) | ეგნატე ნინოშვილის II ჩიხი (14.3m) | Yes | **P1** | Sheet 11 |

### 7.3 Priority Tier P2 — Deep-Setback / Rear-Yard Outbuildings & Fringe Houses (9 Buildings)

| OSM ID | Name / OSM Address | Default Texture | Kind / Style | Height | Area | Lat, Lon | World (cx, cz) | Nearest Drivable Street (edge dist) | Visible? | Tier | Sheet Ref |
|---|---|---|---|---:|---:|---|---|---|:-:|:-:|---|
| `way/810171168` | — | `gen_georgianHouse` | house / georgian | 6.45m | 187 m² | 42.330390, 42.600495 | (73.75, -209.94) | Vakhtang Gorgasali Street (25.7m); 26 Maisi St 44.3m | Yes | **P2** | Sheet 10 |
| `way/1474672709` | — | `gen_georgianHouse` | house / georgian | 6.45m | 110 m² | 42.329475, 42.596327 | (-269.75, -108.33) | Unnamed (service #100740533) (27m) | Yes | **P2** | Sheet 11 |
| `way/810171148` | — | `gen_georgianHouse` | house / georgian | 3.3m | 63 m² | 42.327420, 42.595959 | (-300.08, 119.94) | Unnamed (service #1241443632) (27.8m) | Yes | **P2** | Sheet 04 |
| `way/1473808649` | — | `gen_georgianHouse` | house / georgian | 3.3m | 74 m² | 42.327205, 42.603448 | (317.13, 143.86) | Unnamed (service #100740800) (28.7m); Unnamed(secondary#1214048915) 42.7m | Yes | **P2** | Sheet 05 |
| `way/1474672708` | — | `gen_georgianStone` | commercial / commercial | 3.5m | 45 m² | 42.329628, 42.596490 | (-256.31, -125.31) | Unnamed (service #963872842) (29.4m) | Yes | **P2** | Sheet 08 |
| `way/1474694411` | — | `gen_georgianHouse` | house / georgian | 3.3m | 53 m² | 42.328569, 42.604679 | (418.64, -7.63) | Otia Ioseliani Street (31.8m) | Yes | **P2** | Sheet 06, 10 |
| `way/1473815071` | — | `gen_georgianHouse` | house / georgian | 3.3m | 67 m² | 42.325443, 42.597223 | (-195.95, 339.55) | Unnamed (service #964888223) (34.9m); Nikoloz Baratashvili Street 49.9m | Yes | **P2** | Sheet 04 |
| `way/1474672707` | — | `gen_georgianHouse` | commercial / commercial | 3.5m | 105 m² | 42.329805, 42.596060 | (-291.76, -145.01) | Unnamed (service #100740533) (35.8m) | Yes | **P2** | Sheet 11 |
| `way/810171146` | — | `gen_georgianHouse` | house / georgian | 6.45m | 171 m² | 42.327392, 42.596278 | (-273.79, 123.03) | Unnamed (service #100741518) (47.8m) | Occluded | **P2** | Sheet 04 |

---

## 8. Prioritized Remediation Roadmap

1. **P0-A — Rebuild Shopping Mall Mertskhali (`relation/3999286`, 4 Akaki Tsereteli St) & Tsereteli St Corridor**:
   - Re-extract / neutral-grade clean limestone-concrete facade textures (eliminating purple glare and baked-in red cars from `oldUnivermag.jpg`).
   - Build a genuine 3D open-air recessed ground-floor piloti colonnade along Akaki Tsereteli St, paved street-to-arcade forecourt, 3-tier open courtyard gallery terraces + central fountain inside the `holes[0]` courtyard, integrated Argonauts bas-relief bay, and bilingual `მერცხალი • MERTSKHALI (4 Tsereteli St)` signage.
   - Give bespoke facades to EVERY adjacent Tsereteli St building: `way/798872241` (#1 Tsereteli), `way/801354936` (Chveni Qalaqi), `way/801354937` (#5 Tsereteli), `way/1474267982`, `way/801354941` (between Silknet & Credo), and fix `way/798872242` (Magti corner `sideMat` leak) + Clean House's blank South wall + Tsereteli St street trees, parked cars, and hedges.
2. **P0-B — Build Bespoke 3D Landmarks for the 7 Named Generic Perimeter Landmarks**:
   - **Transfiguration Church (`way/798872226`)** FIRST (replace the 18m AC-unit apartment box with true Georgian cross-in-square stone architecture, octagonal drum, conical dome & gilded cross!).
   - **Tskaltubo Sports Centre (`way/798872245`)**, **Culture & Community Centre (`way/501233631`)**, **Hotel Argo (`way/1446547031`)**, **Sanatorium Iveria (`way/683056374`)**, **Sanatorium Geolog (`way/798872229`)**, and **Sanatorium Gelati (`relation/11158884`)**.
3. **P0-C — Eliminate All 11 `HERO_CFG` Generic/Plain Leaks & 7 Blank Exposed Hero Side Walls**:
   - Replace `sideMat: mats.georgianHouse` on `brick_neoclassical` (×3), replace `avaliani_courtyard_block` (×2) and `ochreWindowWall` (×2) with bespoke/varied textures, and add proper side/rear architectural detailing on Magnolia (W), Clean House (S), Silknet (N), Credo Bank, Public School (E), Market Plaza Strip (N), and Bank of Georgia (S).
4. **P0-D — Eastern World Expansion (26 May Stadium + Cold Lake / Tsivi Tba + Restaurant Lake Side)**:
   - Expand `bounds.xMax` to `~960–1,000m` (keeping `geoOrigin` bit-for-bit identical!), include Stadium grandstands/track/pitches/floodlights, Cold Lake water polygon + shoreline paths + Lakeside Park + Restaurant Lake Side, and suppress `foothill-ridge-trees` inside the stadium and lake footprint.
5. **P1/P2 — Break Up the 90+ Residential Clone-Army Houses (Gorgasali, 26 Maisi, Ninoshvili, Bazaar/Butano Rear)**:
   - Strip the baked-in blue Georgian address plaque from `gen_georgianHouse`, expand the context facade library from 1 dominant residential texture (`87` houses!) to **8–12 varied authentic Imeretian Georgian house/stone/stucco/balcony facade palettes + varied roof colors (terracotta, charcoal, galvanized silver, green metal, corrugated slate)**, and populate Gorgasali, 26 Maisi, Baratashvili West, and Ninoshvili streets with authentic stone garden walls, iron gates, cypresses, palms, and shade trees.
