# Bike Around Tskaltubo — Exhaustive Street-View Building & Micro-Feature Checklist

**Reference Imagery**: Official June 2026 Google Street View (58 stations) + targeted photospheres (4 stations) staged in `/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/e046cd75-ed9c-4d8b-900f-9e76efc05a1e/scratch/sv_catalog/` (`sv_01`..`sv_62`) and indexed with exact snapped camera poses in [`docs/streetview_inventory.json`](streetview_inventory.json), supplemented by Wikimedia/resort photos in `scratch/ref_photos/`.  
**Geospatial Source**: `public/data/tskaltubo-world.json` (OSM exact footprints + AWS Mapzen Terrarium 1:1 DEM m ASL).

> **Legend**: Every item ends with a verification checkbox `- [ ] Verified side-by-side` for `@visual-validator` to check off after side-by-side comparison (`SV-01`..`SV-62`). Discrepancies between the real June 2026 Street View and the pre-upgrade 3D codebase are called out under **Model Fixes Needed**.

---

## ZONE 1: Restaurant Magnolia, Park Hotel, Shota Rustaveli Roundabout & Park Gates

### 1.1 Restaurant Magnolia (`way/1446739343`, `facadeId: magnolia`)
- **Name**: Restaurant Magnolia / რესტორანი მაგნოლია
- **GPS / Elevation**: `42.326525, 42.601515` | Ground avg `101.1 m ASL` | Roof top `110.9 m ASL`
- **Footprint & Orientation**: `26.7m × 27.9m` (`frontEdge` `16.6m @ 179.7°` facing S onto Shota Rustaveli St)
- **Floors / Height**: `2F`, `9.8 m`
- **Roof**: Dark charcoal/slate low hipped main roof behind crisp white stepped classical parapet + **2 corner octagonal bronze-ribbed turret drums topped with scalloped teal-green oxidized copper domes & tall white needle finial spires**
- **Facade Material & Colors**: Warm pale cream/ivory-stone stucco (`#d7cbc1`), crisp white classical trim/pilasters/cornices (`#f4f2ec`), dark bronze turret frames
- **Window / Balcony Rhythm**: Symmetrical tall round-arched 2F French windows; projecting curved 6-column white Doric ground portico supporting an open upper terrace enclosed by turned white classical balustrades and 4 globe lampposts; sweeping curved exterior white-baluster staircases climbing left & right to the corner turrets
- **Entrance**: Recessed glazed ground entrance behind Doric portico; cream domed patio canopy positioned on left side of front terrace
- **Georgian / English Signage**: Raised golden rooftop lettering `მაგნოლია ❀ MAGNOLIA`
- **Surroundings**: Wide paved asphalt/concrete parking forecourt (sedans parked angled along curb), low stone curb with clipped boxwood hedge & white balustrade edge, tall pines/broadleaf trees flanking rear & park opposite
- **Ref Images**: `sv_catalog/sv_01_magnolia_frontal.png` (`SV-01`), `sv_catalog/sv_04_rustaveli_roundabout_magnolia.png` (`SV-04`), `ref_photos/Park_gates_in_Tskaltubo_2023-08-22.jpg`
- **Model Fixes Needed**: Map clean rectified photographic facade texture from `sv_01_magnolia_frontal.png`; ensure paved forecourt connects cleanly to Rustaveli St asphalt (zero grass gap).
- [ ] Verified side-by-side (`SV-01`, `SV-04`)

### 1.2 Park Hotel Tskaltubo (`way/501233632`, `facadeId: park_hotel`)
- **Name**: Park Hotel Tskaltubo / პარკ ჰოტელი წყალტუბო
- **GPS / Elevation**: `42.326549, 42.602020` | Ground avg `99.2 m ASL` | Roof top `108.0 m ASL`
- **Footprint & Orientation**: `50.4m × 20.1m` (`frontEdge` `20.0m @ 178.3°` facing S onto Shota Rustaveli St)
- **Floors / Height**: `2F`, `8.8 m`
- **Roof**: Charcoal-grey standing-seam hipped roof with shallow arched central gable pediment projecting above cornice
- **Facade Material & Colors**: Warm stone-grey/taupe stucco (`#c6c1b8`) with crisp white classical pilasters, molded window surrounds, and horizontal stringcourse
- **Window / Balcony Rhythm**: Long symmetrical 2-story hotel wings flanking a central projecting pedimented bay featuring a tall double-height round-arched recessed glass niche
- **Entrance**: Central double-height glazed entrance beneath arched pediment accessed via paved courtyard walkway
- **Georgian / English Signage**: Raised brushed-silver fascia lettering `პარკ ჰოტელი წყალტუბო • PARK HOTEL TSKALTUBO`
- **Surroundings**: **Continuous street-edge fence of alternating crisp white turned classical balustrade panels and ornate black wrought-iron grilles between capped stone piers** (`sv_02`); dark-green conical patio tent canopy on left lawn, tall leafy courtyard tree center, clipped hedges & conical arborvitae, continuous concrete sidewalk + asphalt street with curbside parked cars
- **Ref Images**: `sv_catalog/sv_02_park_hotel_frontal.png` (`SV-02`), `sv_catalog/sv_03_rustaveli_east_park_hotel.png` (`SV-03`)
- **Model Fixes Needed**: Add the real white-balustrade + black-wrought-iron perimeter fence visible right along the street in `sv_02`; apply rectified photo facade texture.
- [ ] Verified side-by-side (`SV-02`, `SV-03`)

### 1.3 Shota Rustaveli Square Roundabout (`microFeatures.roundabout`: `way/240137994`, `1241709652`, `1241868775`, `1241868776`)
- **GPS / Elevation**: `42.326231, 42.600482` | Ground `103.2 m ASL` | Outer radius `16.6m` (inner island `~10.9m`)
- **Exact Street-View Features**: Alternating **black-and-white painted curb blocks**, continuous neatly clipped **circular green boxwood ring hedge**, green lawn interior with a **SINGLE Canary Island date palm** centered on the island — **ZERO fountain**! Wide multi-lane asphalt ring surrounding it.
- **Ref Images**: `sv_catalog/sv_04_rustaveli_roundabout_magnolia.png` (`SV-04`), `ref_photos/Park_gates_in_Tskaltubo_2023-08-22.jpg`
- [ ] Verified side-by-side (`SV-04`)

### 1.4 Central Park Monumental Gates (`microFeatures.parkGates`)
- **GPS / Elevation**: `42.325970, 42.600520` | Ground `102.3 m ASL` | Bearing `353.9°` (facing N toward Roundabout)
- **Exact Street-View Features**: **6 sculptural Soviet modernist stepped limestone/concrete monument pylons (3 left, 3 right)** stepping symmetrically from tallest inner pair (~9–10m) to medium middle pair to shorter outer pair (~5.5m); each pylon flares into an **angled faceted diamond-shaped crown with carved relief medallions**; broad concrete steps opening into a paved park promenade framed by towering **Himalayan Deodar cedars** and whitewashed-trunk pines.
- **Ref Images**: `sv_catalog/sv_05_park_gates_frontal.png` (`SV-05`), `ref_photos/Park_gates_in_Tskaltubo.jpg`, `ref_photos/Tskaltubo_14_14_06_386000.jpeg`
- **Model Fixes Needed**: Verify all 6 stepped diamond-crowned pylons (3 per side) + relief details match `sv_05` silhouette and Deodar cedars frame both sides cleanly.
- [ ] Verified side-by-side (`SV-05`)

---

## ZONE 2: Post Office (Breeze-Block), Red-Brick & Limestone Row, Orion, Prometheus, Terracotta-Fin Hall & Old Univermag

### 2.1 Abandoned Soviet Post Office / Breeze-Block Hall (`way/652976815`, `facadeId: brutalist_breeze`)
- **Name**: Abandoned Soviet Post Office (Breeze-Block Hall) / ძველი ფოსტა · ბრუტალისტური შენობა
- **GPS / Elevation**: `42.326745, 42.600496` | Ground avg `105.2 m ASL` | Roof top `116.7 m ASL`
- **Footprint & Orientation**: `41.5m × 66.9m` (`frontEdge` `17.2m @ 100.6°` facing E/SE + prominent South facade facing roundabout)
- **Floors / Height**: `3F`, `11.5 m` (plus `~14.5m` rooftop cellular lattice mast)
- **Roof**: Flat Brutalist concrete roof with prominent galvanized steel lattice telecom tower + 3 white cellular dipole panels
- **Facade Material & Colors**: 3-tier Brutalist massing — (1) rough dark-grey stone/concrete base plinth; (2) recessed dark-glazed mezzanine supported by bold **white diagonal V-struts & vertical piers**; (3) dramatic overhanging **cantilevered upper horizontal box wrapped in dark-grey perforated geometric concrete breeze-block grille** framed by smooth light-grey/white concrete border bands (`#d8d4ca`)
- **Window / Balcony Rhythm**: Continuous horizontal perforated breeze-block screen across entire 3F (both South and East wings); recessed ribbon glazing across 2F; prominent **3-story projecting steel-and-glass stairwell tower** on South face with visible interior concrete zigzag flights
- **Entrance**: Sweeping **curved concrete pedestrian/vehicular ramp** ascending from the SE apron up to the mezzanine terrace beside the glass stairwell tower
- **Georgian / English Signage**: None (abandoned Soviet landmark)
- **Surroundings**: Wide open asphalt plaza / Rustaveli roundabout rim, concrete sidewalks, lush green trees wrapping west & rear
- **Ref Images**: `sv_catalog/sv_06_post_office_south_frontal.png` (`SV-06`), `sv_catalog/sv_07_post_office_se_corner.png` (`SV-07`), `ref_photos/Abandoned_post_office_if_Tskaltubo.jpg`
- **Model Fixes Needed**: Apply high-res rectified perforated breeze-block photo textures (`hero.brutalistBreeze` & `hero.postOfficeRight`) on BOTH South and East upper wings; refine V-struts, curved ramp slope, and transparent gridded glass stairwell to match `sv_06` & `sv_07`.
- [ ] Verified side-by-side (`SV-06`, `SV-07`)

### 2.2 Red-Brick & Limestone Neoclassical Row (`way/652976819`, `facadeId: brick_neoclassical`)
- **Name**: Red-Brick & Limestone Neoclassical Row / აგურის ნეოკლასიკური შენობა
- **GPS / Elevation**: `42.326993, 42.600873` | Ground avg `104.8 m ASL` | Roof top `113.4 m ASL`
- **Footprint & Orientation**: `40.9m × 12.9m` (`frontEdge` `40.4m @ 95.7°` facing E onto Shota Rustaveli St)
- **Floors / Height**: `2F`, `8.6 m`
- **Roof**: Terracotta-red/brown hipped roof behind **TWO symmetrical triangular red-brick pediments** (one on the South projecting wing AND one on the North projecting wing!)
- **Facade Material & Colors**: **Symmetrical 3-part composition**: South & North projecting pavilion wings in exposed terracotta-red brick (`#b86b52`) articulated by crisp white fluted pilasters, horizontal stringcourses & triangular pediments; **central recessed wing in warm buff cut-limestone ashlar (`#dfd3be`)** on a dark rough-stone plinth
- **Window / Balcony Rhythm**: 3 bays per red-brick pavilion (tall 2F windows with white moldings, 1F openings with white classical balustrades); 4–5 regular rectangular 2F/1F sash bays across the buff-limestone center
- **Entrance**: Wide 6-step concrete/stone exterior entrance steps centered on the limestone facade with black wrought-iron handrail
- **Georgian / English Signage**: Small Georgian Post Office / municipal plaques near entry
- **Surroundings**: Broad paved concrete sidewalk, stone retaining plinth, streetlamps, curbside parked cars, tall deciduous trees opposite
- **Ref Images**: `sv_catalog/sv_08_brick_row_south_wing.png` (`SV-08`), `sv_catalog/sv_09_brick_row_limestone_center.png` (`SV-09`), `sv_catalog/sv_10_brick_row_north_nektari.png` (`SV-10`), `sv_catalog/sv_11_rustaveli_corridor_south.png` (`SV-11`), `ref_photos/Avaliani_Street_in_Tskaltubo.jpg`
- **Model Fixes Needed**: **CRITICAL** — Current `landmarks.js` puts a red-brick pedimented wing only on the left (South) and a white 4-column portico on the right! Street View (`sv_08`, `sv_09`, `sv_10`) proves `way/652976819` has **symmetrical red-brick pedimented wings on BOTH South and North ends** flanking the buff-limestone stepped center! (The white 4-column neoclassical portico belongs further south/north or on `1474267983`/`798872242`.)
- [ ] Verified side-by-side (`SV-08`, `SV-09`, `SV-10`, `SV-11`)

### 2.3 Neoclassical Row — Cafe Nektari (`way/1474267983`) & Corner Block — Magti (`way/798872242`)
- **GPS / Elevation**: `1474267983` (`42.327132, 42.600726`, gnd `104.5m`, `20.6m × 12.2m`) | `798872242` (`42.327146, 42.600293`, gnd `107.0m`, `20.8m × 51.6m`)
- **Floors / Height**: `2F`, `8.6 m` each | Hipped terracotta-red roof | Warm buff limestone stucco (`#dfd3be` / `#d9cdb8`)
- **Features & Signage**: Ground-floor commercial shops (`Nektari` cafe, `მაგთი / Magti` mobile shop, `Moneta Express` exchange), screened from Rustaveli St by mature shade trees, low stone garden curbs, clipped green boxwood hedges, and paved parking bays
- **Ref Images**: `sv_catalog/sv_10_brick_row_north_nektari.png` (`SV-10`)
- [ ] Verified side-by-side (`SV-10`)

### 2.4 Orion Bas-Relief Hall (`way/652976826`, `facadeId: orion_basrelief`)
- **Name**: Orion Bas-Relief Hall / ორიონი · საბჭოთა ბარელიეფი
- **GPS / Elevation**: `42.327507, 42.600211` | Ground avg `107.3 m ASL` | Roof top `119.5 m ASL`
- **Footprint & Orientation**: `28.2m × 33.9m` (`frontEdge` `23.2m @ 100.2°` facing E onto Shota Rustaveli Square)
- **Floors / Height**: `3F`, `12.2 m`
- **Roof**: Flat modernist parapet roofline
- **Facade Material & Colors**: Warm ochre-cream limestone stucco (`#d8ccb4`), dominated on its upper E facade by a **monumental rectangular carved ochre-gold Soviet modernist allegorical bas-relief panel**, framed by concrete trim with **lush dark-green Colchis ivy cascading thickly down the right (North) corner**
- **Window / Balcony Rhythm**: Blank monumental sculpted upper wall above dark-glazed ground terrace canopy
- **Surroundings**: Wide open asphalt Shota Rustaveli Square, concrete walkways, manicured low greenery & perimeter fence linking directly to Hotel Prometheus on right
- **Ref Images**: `sv_catalog/sv_12_orion_prometheus_west.png` (`SV-12`)
- **Model Fixes Needed**: Apply rectified photographic bas-relief panel texture from `sv_12`; keep ivy lush on right corner.
- [ ] Verified side-by-side (`SV-12`)

### 2.5 Hotel Prometheus (`way/1474267989`, `facadeId: hotel_prometheus`)
- **Name**: Hotel Prometheus / სასტუმრო პრომეთე
- **GPS / Elevation**: `42.327784, 42.600282` | Ground avg `106.0 m ASL` | Roof top `120.8 m ASL`
- **Footprint & Orientation**: `36.7m × 26.5m` (`frontEdge` `13.3m @ 100.2°` facing E/SE toward Shota Rustaveli Square)
- **Floors / Height**: `4F`, `14.8 m`
- **Roof**: Flat with **two symmetrical 4th-floor flanking loggia wings — each featuring 4 crisp white semicircular arches backed by dark forest-green/teal recessed soffits** — framing a recessed central penthouse terrace
- **Facade Material & Colors**: Crisp bright white painted stucco (`#e4e6e5`), dark forest-green recessed arch interiors & fascia accents, dark-tinted glass windows with white balconies
- **Window / Balcony Rhythm**: Regular modern hotel balcony rhythm on 2F–3F beneath the iconic 4-arch flanking top loggias
- **Georgian / English Signage**: Dark fascia sign across mid-upper front `სასტუმრო პრომეთე ❖ HOTEL PROMETHEUS`
- **Surroundings**: Distinctive **cream stone-pier & black wrought-iron square fence** enclosing front yard with a **central arched black steel pergola gateway**, manicured lawn/shrubs inside yard, wide asphalt Rustaveli Square with parked cars in front
- **Ref Images**: `sv_catalog/sv_12_orion_prometheus_west.png` (`SV-12`), `sv_catalog/sv_13_prometheus_terracotta_nw.png` (`SV-13`)
- [ ] Verified side-by-side (`SV-12`, `SV-13`)

### 2.6 Terracotta-Fin `HOTEL` Hall (`way/652976823`, `facadeId: terracotta_fin_hall`)
- **Name**: Terracotta-Fin Hall (`HOTEL` / Carrefour) / ტერაკოტის სვეტებიანი დარბაზი
- **GPS / Elevation**: `42.328190, 42.600973` | Ground avg `102.7 m ASL` | Roof top `113.5 m ASL`
- **Footprint & Orientation**: `33.4m × 27.8m` (`frontEdge` `33.4m @ 95.3°` facing E onto Avaliani/Rustaveli junction)
- **Floors / Height**: `2F` monumental hall — **sloped trapezoidal profile**: `~8.4 m` at South end rising smoothly to `~12.2 m` at North end!
- **Roof**: Monopitch concrete slab sloping upward S→N (front) and downward E→W along the **North side flank (`sv_20`)**
- **Facade Material & Colors**: **6 thick inward-sloping deep terracotta-red (`#9c3f34`) trapezoidal concrete fins/piers** with crisp light-grey concrete leading edges (`#b9bab5`), recessed dark-tinted black-grid curtain glass wall behind, ribbed light-grey concrete side walls (`sv_20` shows a red-framed rectangular signboard on the North concrete side wall!)
- **Entrance**: 5-step wide grey granite/concrete podium across full front + **horizontal terracotta-red overhanging entrance canopy** across the center 2 bays
- **Georgian / English Signage**: Bold vertical dark metallic letters **`H O T E L`** mounted down the leftmost (South) sloped concrete pier edge
- **Surroundings**: Wide clean asphalt/concrete forecourt wrapping East and North faces, parked white sedans, concrete sidewalks & curbs leading into Avaliani St
- **Ref Images**: `sv_catalog/sv_15_terracotta_fin_hall_frontal.png` (`SV-15`), `sv_catalog/sv_13_prometheus_terracotta_nw.png` (`SV-13`), `sv_catalog/sv_19_avaliani_entry_corridor_nw.png` (`SV-19`), `sv_catalog/sv_20_avaliani_e01_terracotta_north_flank.png` (`SV-20`)
- **Model Fixes Needed**: Ensure the North side elevation (`sv_20`) also slopes down cleanly toward the West rear (not rectangular box) with light-grey ribbed concrete texture + red-framed side signboard.
- [ ] Verified side-by-side (`SV-13`, `SV-15`, `SV-19`, `SV-20`)

### 2.7 Old Univermag — Argonauts Bas-Relief (`relation/3999286`, `facadeId: old_univermag`)
- **Name**: Old Univermag (Argonauts Bas-Relief) / ძველი უნივერმაღი
- **GPS / Elevation**: `42.328172, 42.599577` | Ground avg `112.4 m ASL` | Roof top `123.9 m ASL`
- **Footprint & Orientation**: `86.7m × 44.5m` (multipolygon with **1 preserved inner courtyard hole**; `frontEdge` `86.6m @ 255.5°` facing WSW directly onto Akaki Tsereteli St)
- **Floors / Height**: `3F`, `11.5 m`
- **Roof**: Flat overhanging Soviet modernist concrete cornice
- **Facade Material & Colors**: Weathered grey precast concrete (`#a8a69e`) with vertical concrete slit fins/ribs across 2F–3F, deeply recessed dark ground-floor colonnade/arcade behind concrete piers, and the monumental **carved stone Soviet Argonauts bas-relief frieze**
- **Surroundings**: Wide Akaki Tsereteli St asphalt roadway, concrete sidewalk, parked vehicles in arcade bay
- **Ref Images**: `sv_catalog/sv_14_old_univermag_argonauts.png` (`SV-14`), `ref_photos/Georgia__Imereti__Tskaltubo_-_Заброшенный_торговый_центр__Цх.jpg`
- [ ] Verified side-by-side (`SV-14`)

---

## ZONE 3: Sanatorium Miner (Shakhtiori)

### 3.1 Sanatorium Miner Outer Perimeter Fence & Arched Gatehouse (`microFeatures.minerGate`)
- **GPS / Elevation**: Gatehouse at `42.328316, 42.601484` (`103.9 m ASL`, bearing `249.7°`) + perimeter running NW along East Avaliani St to `42.32865, 42.60105`
- **Exact Street-View Features**:
  - **Arched Gatehouse (`sv_16`, `sv_17`)**: Whitewashed weathered classical portal with central vehicle entry framed by tall fluted square piers with molded classical cornices + round-arched pedestrian side portal.
  - **Outer Street Fence (`sv_16`, `sv_19`, `sv_21`, `sv_22`)**: Tall **weathered cream fluted concrete piers with molded pyramidal caps** connected by **green/teal wrought-iron vertical spear fencing** on a low weathered stone plinth, backed by towering pines, cypresses, and lush overgrown deciduous forest. (NOTE: Rough-hewn tan stone block wall begins further NW at `way/798924157`!)
- **Ref Images**: `sv_catalog/sv_16_miner_gatehouse_june2026.png` (`SV-16`), `sv_catalog/sv_17_miner_gatehouse_closeup.png` (`SV-17`), `sv_catalog/sv_21_avaliani_e01_miner_outer_fence.png` (`SV-21`)
- **Model Fixes Needed**: `@street-craft` — Make sure the fence from Miner Gatehouse NW along `sv_19`–`sv_22` uses fluted cream piers + green/teal iron spear fencing (transitioning to the tall stone block wall at `798924157`).
- [ ] Verified side-by-side (`SV-16`, `SV-17`, `SV-19`, `SV-21`)

### 3.2 Sanatorium Miner Courtyard Basalt Fountain (`way/960644338`, `microFeatures.minerFountain`)
- **GPS / Elevation**: `42.328466, 42.602666` | Ground `105.6 m ASL` | Footprint `23.75m × 16.5m`
- **Exact Street-View Features**: Monumental rectangular stepped **dark basalt stone fountain basin** with broad stone coping/balustrades, stepped side retaining terrace, and central sculpted stone fountain pedestal directly on axis with Sanatorium Miner's central portico.
- **Ref Images**: `sv_catalog/sv_18_miner_courtyard_fountain_facade.png` (`SV-18`), `ref_photos/Georgia__Imereti_-_Meshakhte_Sanatorium_Building__Tskaltubo_.jpg`
- [ ] Verified side-by-side (`SV-18`)

### 3.3 Sanatorium Miner / Shakhtiori Main Building (`way/300801351`, `facadeId: sanatorium_miner`)
- **Name**: Sanatorium Miner (Shakhtiori) / სანატორიუმი შახტიორი
- **GPS / Elevation**: `42.328904, 42.602694` | Ground avg `110.1 m ASL` | Roof top `127.6 m ASL`
- **Footprint & Orientation**: `167.5m × 73.1m` sweeping concave crescent (`frontEdge` `27.1m @ 178.7°` facing S directly over basalt fountain)
- **Floors / Height**: `4F` monumental Stalinist neoclassical palace, `17.5 m`
- **Roof**: **Oxidized rust-red weathered standing-seam pitched hipped roof** running across sweeping curved wings + central pitched crest + **square colonnaded rooftop belvedere cupola on eastern wing**
- **Facade Material & Colors**: Warm golden-ochre limestone ashlar & cream-plastered classical columns (`#d8b454` / `#dfd2b0`), weathered terracotta/rust patina
- **Window / Balcony Rhythm**: Continuous sweeping curved 3F–4F arched loggia colonnade across the entire 167m crescent; central **projecting 5-scalloped-arch Georgian-Islamic portico** elevated on a rusticated terrace; **grand symmetrical double-flight stone staircases** descending left & right around a recessed semicircular **rusted-iron double-gate arch**
- **Surroundings**: Overgrown subtropical sanatorium park, towering conifers & broadleaf trees enclosing curved courtyard
- **Ref Images**: `sv_catalog/sv_18_miner_courtyard_fountain_facade.png` (`SV-18`), `ref_photos/shakhtiori_facade.jpg`, `ref_photos/Georgia__Imereti_-_Meshakhte_Sanatorium_Building__Tskaltubo_.jpg`
- [ ] Verified side-by-side (`SV-18`)

---

## ZONE 4A: East Lado Avaliani Street (Miner Wall → Khinkali House+ → Central Hotel)

### 4.1 Avaliani East Corner Residence (`way/798924157`, `facadeId: avaliani_miner_corner_wall`)
- **GPS / Elevation**: `42.329032, 42.601222` | Ground `109.1m` | Top `115.5m` | `15.0m × 15.7m` (`fe=15.0m @ 259.5°`)
- **Floors / Height / Roof**: `2F`, `6.4m`, light-metal hipped roof | Warm ochre/tan stucco (`#cbbd9c`)
- **Street Frontage**: Tall rough-hewn tan/grey rectangular stone-block compound wall with vertical grey concrete pilasters, heavy draping ivy, and wide **rusted-iron double driveway gate** inset at concrete sidewalk edge
- **Ref Images**: `sv_catalog/sv_23_avaliani_e03_vp1_ne_miner_wall.png` (`SV-23`)
- [ ] Verified side-by-side (`SV-23`)

### 4.2 Avaliani St #3 — Terracotta-Roof Georgian House (`way/798924154`, `facadeId: avaliani_house_terracotta_hip`)
- **GPS / Elevation**: `42.328597, 42.600684` | Ground `106.4m` | Top `110.8m` | `14.6m × 19.9m` (`fe=14.6m @ 39.5°`)
- **Floors / Height / Roof**: `1F`, `4.4m`, terracotta-red hipped metal/tile roof | Weathered cream stucco (`#d2cdc0`) with recessed side veranda & multi-pane Georgian windows
- **Street Frontage**: Low weathered cut-limestone pier wall with U-shaped iron grille inserts, green `3` address plaque, **green metal double driveway gate** on left, and a **towering dark-green columnar Italian cypress** rising right out of the concrete sidewalk!
- **Ref Images**: `sv_catalog/sv_24_avaliani_e03_vp1_sw_house3.png` (`SV-24`), `sv_catalog/sv_25_avaliani_e03_vp1_nw_corridor.png` (`SV-25`)
- [ ] Verified side-by-side (`SV-24`, `SV-25`)

### 4.3 Avaliani Ochre House with Exterior Staircase (`way/798924158`, `facadeId: avaliani_house_ochre_stairs`)
- **GPS / Elevation**: `42.328993, 42.600969` | Ground `108.0m` | Top `114.4m` | `16.6m × 12.2m` (`fe=13.1m @ 269.4°`)
- **Floors / Height / Roof**: `2F`, `6.4m`, silver/light-grey hipped roof | Ochre-beige stucco (`#cbbd9c`)
- **Features**: Visible **exterior concrete/metal staircase** climbing to 2F doorway under small white overhang canopy, satellite dish; fronted by stepped limestone pier wall + U-shaped black wrought-iron grilles, utility meters, fig & palm foliage, curved-arm streetlamp
- **Ref Images**: `sv_catalog/sv_26_avaliani_e04_vp2_ne_ochre_cream.png` (`SV-26`), `sv_catalog/sv_25_avaliani_e03_vp1_nw_corridor.png` (`SV-25`)
- [ ] Verified side-by-side (`SV-25`, `SV-26`)

### 4.4 Avaliani Cream Clipped-Gable (Jerkinhead) Residence (`way/798924159` & rear `way/798924160`, `facadeId: avaliani_house_cream_jerkinhead`)
- **GPS / Elevation**: `798924159` (`42.329116, 42.600732`, gnd `108.0m`, `8.7m × 15.6m`, `fe=8.6m @ 209.5°`) | `798924160` (`42.329335, 42.600936`, gnd `109.4m`, `10.3m × 14.7m`)
- **Floors / Height / Roof**: `2F`, `6.8m`, light galvanized metal **clipped-gable (jerkinhead) roof** | Clean cream stucco (`#e4dfd2`) with symmetrical twin tall vertical 2F windows
- **Street Frontage**: Continuous stepped limestone pier & U-grille retaining wall, dark brown/rust ornate arched driveway gate, lush fig/palm garden trees, concrete sidewalk
- **Ref Images**: `sv_catalog/sv_26_avaliani_e04_vp2_ne_ochre_cream.png` (`SV-26`)
- [ ] Verified side-by-side (`SV-26`)

### 4.5 Avaliani Mint-Green Bay-Window House (`way/798924155`, `facadeId: avaliani_house_mint_bay`)
- **GPS / Elevation**: `42.328700, 42.600459` | Ground `108.4m` | Top `114.8m` | `15.0m × 17.8m` (`fe=9.3m @ 39.4°`)
- **Floors / Height / Roof**: `2F`, `6.4m`, light-grey metal hipped roof | Pale seafoam/mint-green stucco (`#c8dbd2`) with **projecting canted left bay window** and dark-framed panes
- **Surroundings**: **Tall shaggy Chinese windmill fan palm** standing prominently in right yard (`sv_27`, `sv_28`), ivy-draped limestone pier wall, dark charcoal iron driveway gate on right, continuous concrete sidewalk
- **Ref Images**: `sv_catalog/sv_27_avaliani_e04_vp2_sw_mint_bay.png` (`SV-27`), `sv_catalog/sv_28_avaliani_e05_gap3_sw_mint_beige.png` (`SV-28`)
- [ ] Verified side-by-side (`SV-27`, `SV-28`)

### 4.6 Avaliani Dark-Gable Courtyard Structure (`way/1474267981`, `facadeId: avaliani_charcoal_gable`)
- **GPS / Elevation**: `42.328794, 42.600303` | Ground `109.0m` | Top `113.4m` | `5.0m × 12.9m` (`fe=4.9m @ 10.3°`)
- **Floors / Height / Roof**: `1–2F`, `4.4m`, dark charcoal gabled roof | Weathered grey stucco/masonry behind black wrought-iron gate & parked car
- **Ref Images**: `sv_catalog/sv_28_avaliani_e05_gap3_sw_mint_beige.png` (`SV-28`)
- [ ] Verified side-by-side (`SV-28`)

### 4.7 Khinkali House+ & Dental Clinic (`way/801354946`, `facadeId: khinkali_house`)
- **Name**: Khinkali House+ & Dental Clinic / ხინკლის სახლი+ · სტომატოლოგიური კლინიკა
- **GPS / Elevation**: `42.329292, 42.600428` | Ground `109.0m` | Top `113.5m` | `13.8m × 13.7m` (`fe=13.8m @ 207.4°` facing SW directly onto Avaliani St)
- **Floors / Height / Roof**: `1F`, `4.5m`, flat parapet roof with thin metal exhaust vent pipe
- **Facade Material & Colors**: **Warm two-tone rustic tan/ochre & grey cobblestone/fieldstone masonry cladding** (`#a89268`) with **3 wide semicircular arched bays** (left & center glazed dark-framed restaurant entries; right arched clinic entry)
- **Entrance**: Left: 5-step wide concrete terrace ascending to restaurant arches + dark fabric side awning on far left; Right: raised concrete landing with **crisp white turned classical balustrade** & steps
- **Georgian / English Signage**: Black rectangular upper-left fascia sign `ხინკლის ✪ სახლი +`; bright **green oval `Dental Clinic` sign** right-of-center
- **Surroundings**: Wide paved asphalt/concrete parking pull-off (white Georgian marshrutkas & blue hatchback parked cleanly), wooden/iron sidewalk bench, tall weathered concrete utility pole with tangled overhead cables crossing the street
- **Ref Images**: `sv_catalog/sv_29_avaliani_e06_vp3_ne_khinkali.png` (`SV-29`), `sv_catalog/sv_31_avaliani_e06_vp3_nw_corridor.png` (`SV-31`)
- [ ] Verified side-by-side (`SV-29`, `SV-31`)

### 4.8 Avaliani Long Sand-Beige Residence (`way/798924156`, `facadeId: avaliani_house_beige_long`)
- **GPS / Elevation**: `42.329030, 42.600000` | Ground `108.3m` | Top `112.7m` | `23.6m × 15.7m` (`fe=23.6m @ 9.4°`)
- **Floors / Height / Roof**: `1F`, `4.4m`, dark charcoal hipped metal roof | Elongated sand-beige plastered Georgian house (`#cfc5b2`) with covered side porch
- **Street Frontage**: Ivy-draped low stone pier retaining wall, **silver scrolled iron driveway gate** (center-right), **wooden/metal sidewalk bench**, and further west (`sv_34`) a **red-orange metal driveway gate under a thick green vine pergola**, concrete utility pole & sidewalk
- **Ref Images**: `sv_catalog/sv_30_avaliani_e06_vp3_sw_beige_long.png` (`SV-30`), `sv_catalog/sv_34_avaliani_e07_vp4_sw_red_gate.png` (`SV-34`)
- [ ] Verified side-by-side (`SV-30`, `SV-34`)

### 4.9 Avaliani Terracotta-Orange Gabled House (`way/798924162`, `facadeId: avaliani_house_terracotta_gable`)
- **GPS / Elevation**: `42.329530, 42.600724` | Ground `111.2m` | Top `119.4m` | `23.4m × 32.0m` (`fe=19.6m @ 190.5°`)
- **Floors / Height / Roof**: `2F`, `8.2m`, charcoal gabled roof | Terracotta-orange stucco (`#cc6544`) set back behind lush garden wall draped with **blooming purple wisteria & dense green ivy** (`sv_32`)
- **Ref Images**: `sv_catalog/sv_32_avaliani_e07_wisteria_central_east.png` (`SV-32`)
- [ ] Verified side-by-side (`SV-32`)

### 4.10 Central Hotel & Cafe Migel (`way/1474672716`, `facadeId: central_hotel_migel`)
- **Name**: Central Hotel & Cafe Migel / ცენტრალ ჰოტელი · კაფე მიგელი
- **GPS / Elevation**: `42.329522, 42.599831` | Ground `111.9m` | Top `124.1m` | `19.8m × 13.4m` (`fe=9.4m @ 183.0°` facing S onto Avaliani St)
- **Floors / Height / Roof**: **`3F + steep 4th-story dark-charcoal standing-seam mansard roof`**, `12.2 m`, with **2 projecting gable dormer windows** on South front (and East dormers)
- **Facade Material & Colors**: Warm pale butter-yellow stucco (`#e6d7a8`), dark brown/black window frames, dark charcoal metal mansard cladding
- **Window / Balcony Rhythm**:
  - **South street frontal (`sv_33`)**: 3 vertical window bays (dark glazed 1F cafe windows; 2F & 3F center bay recessed with black wrought-iron Juliette railings, left/right tall French windows); **projecting 3-story dark-glazed stairwell tower with red-framed canopy on the WEST (left) flank** (`sv_33`, `sv_35`)!
  - **East flank (`sv_32`)**: Recessed corner balconies with black metal railings + 3 stacked white split-AC condensers
- **Entrance**: Recessed glazed ground entry on left beside stairwell + paved gravel/concrete forecourt + galvanized metal picket gate on right
- **Ref Images**: `sv_catalog/sv_33_avaliani_e07_central_hotel_frontal.png` (`SV-33`), `sv_catalog/sv_32_avaliani_e07_wisteria_central_east.png` (`SV-32`), `sv_catalog/sv_35_avaliani_e07_nw_toward_nikora.png` (`SV-35`)
- **Model Fixes Needed**: Add the prominent **3-story dark-glazed vertical stairwell wing on the West (left) edge** (`sv_33`), map rectified `hero.centralHotel` onto South face and `hero.centralHotelSide` onto East face, and pave the front parking apron cleanly!
- [ ] Verified side-by-side (`SV-32`, `SV-33`, `SV-35`)

---

## ZONE 4B: Mid Lado Avaliani Street & Akaki Tsereteli Junction

### 4.11 Avaliani South Grey Concrete Building (`way/798924163`, `facadeId: avaliani_concrete_block`)
- **GPS / Elevation**: `42.329214, 42.599467` | Ground `111.0m` | Top `120.2m` | `12.7m × 16.3m` (`fe=12.7m @ 2.6°`)
- **Floors / Height / Roof**: `3F`, `9.2m`, flat roof | Weathered grey concrete block (`#a6a8a3`), heavily screened along Avaliani St by mature green shade trees & low stone pier retaining wall (`sv_35`, `f9909899/step_4.png`)
- **Ref Images**: `sv_catalog/sv_35_avaliani_e07_nw_toward_nikora.png` (`SV-35`)
- [ ] Verified side-by-side (`SV-35`)

### 4.12 Nikora Supermarket (`way/1474672717`, `facadeId: nikora`) + East Yard Outbuilding (`way/801354943`)
- **Name**: Nikora Supermarket / ნიკორა სუპერმარკეტი
- **GPS / Elevation**: `42.329653, 42.599467` | Ground `113.7m` | Top `118.5m` | `7.8m × 12.2m` (`fe=5.6m @ 182.3°`)
- **Floors / Height / Roof**: `1F`, `4.8m`, flat roof behind gently **curved/waved deep burgundy composite-metal parapet**
- **Facade Material & Colors**: Deep burgundy/maroon aluminum composite panels (`#8b2530`), large dark-framed glazed shopfront & entrance
- **Georgian Signage**: Crisp white-on-burgundy **`ნიკორა`** (Nikora) logo + red vertical window graphics
- **Surroundings**: Wide paved concrete parking forecourt; immediately WEST sits a **tall dark columnar Italian cypress**, a **1-story flat-roofed grey glass clothing shop pavilion up 5 concrete steps**, and an **ornate black arched wrought-iron courtyard gate** flush with Silknet's East wall (`sv_36`)
- **Ref Images**: `sv_catalog/sv_36_avaliani_m01_nikora_frontal.png` (`SV-36`), `sv_catalog/sv_35_avaliani_e07_nw_toward_nikora.png` (`SV-35`), `sv_catalog/sv_33_avaliani_e07_central_hotel_frontal.png` (`SV-33`)
- [ ] Verified side-by-side (`SV-35`, `SV-36`)

### 4.13 Silknet, Impex, Kido-Kido & Hotel Imereti (`way/801354940`, `facadeId: silknet_white`)
- **Name**: Silknet, Impex & Hotel Imereti / სილქნეტი · იმპექსი · სასტუმრო იმერეთი
- **GPS / Elevation**: `42.329803, 42.599304` | Ground `114.0m` | Top `121.6m` | `27.2m × 38.4m`
- **CRITICAL ORIENTATION FIX**: Main commercial frontage is the **38.4m WEST elevation (`bearing 271°`) facing Akaki Tsereteli St (`sv_38`)**, NOT the `12.7m` South gable end (`181°`, `sv_37`)!
- **Floors / Height / Roof**: `2F`, `7.6m`, flat roof with crisp white stepped merlon parapet
- **Facade Material & Colors**: Crisp bright white painted stucco (`#f0f0ec`) across both West and South elevations
- **Window / Balcony Rhythm & Signage**:
  - **38.4m West Main Frontage (`sv_38`, left-to-right / North-to-South)**:
    1. **Hotel Imereti**: Black oval rooftop parapet sign `IMERETI HOTEL`, curved white arched entrance canopy over steps, 2nd-floor projecting black wrought-iron balcony railing
    2. **Impex Pharmacy**: Bold green-and-white `IMPEX` storefront signage
    3. **Kido-Kido Bakery**: `კიდო-კიდო` bakery bay + red/blue ATM/payment terminal
    4. **Silknet & TBC**: Bold royal-blue fascia `სილქნეტი / SILKNET` + glass entrance
    - Full-length **5-step concrete terrace** running along the entire 38.4m West front above an asphalt parking apron!
  - **12.7m South End (`sv_37`, facing Avaliani St)**: 2F white windows + 1F blue `SILKNET` window bay (left) + dark green recessed door (right), fronted by a raised triangular grass median planted with **spiky yucca/agave palms** & traffic signal post!
- **Ref Images**: `sv_catalog/sv_38_tsereteli_silknet_west_frontage.png` (`SV-38`), `sv_catalog/sv_37_avaliani_m02_silknet_south_end.png` (`SV-37`), `sv_catalog/sv_36_avaliani_m01_nikora_frontal.png` (`SV-36`)
- **Model Fixes Needed**: Map `hero.silknet` onto the **38.4m West face (`brg=271°`)** with 5-step concrete terrace, black balcony, curved white canopy & `IMERETI HOTEL` oval sign aligned to West face; map `hero.silknetSouth` (from `sv_37`) onto the 12.7m South end!
- [ ] Verified side-by-side (`SV-36`, `SV-37`, `SV-38`)

### 4.14 Magniti Market & Hotel Terrace (`way/1474672742`, `facadeId: magniti_hotel`) + North Wing (`1474672741`) & Rear Annex (`1474672740`)
- **Name**: Magniti Market & Hotel Terrace / მაგნიტი · სასტუმრო ტერასა
- **GPS / Elevation**: `42.329731, 42.598734` | Ground `113.7m` | Top `124.5m` | `21.9m × 11.8m` (`fe=21.8m @ 208.2°` SW Avaliani + prominent East Tsereteli elevation!)
- **Floors / Height / Roof**: `3F`, `10.8m`, deep dark-brown/burgundy hipped roof with **wide overhanging dark-timber cantilevered 3F eaves**
- **Facade Material & Colors**: Warm sandstone-tan tile cladding on 1F piers (`#c9bca2`), pale cream/sand stucco on 2F–3F
- **Two Street Elevations**:
  - **SW Avaliani Frontal (`sv_42`)**: Glazed supermarket entrance flanked by sandstone piers, bold **red `მაგნიტი` (Magniti) sign** centered over entrance, vertical 2F/3F windows, cantilevered wrap-around 2F white-railed corner balcony on right, wide concrete sidewalk + blue PayBox kiosk
  - **East Akaki Tsereteli Elevation (`sv_39`)**: Ground-floor commercial arcade with red-bordered `სასტუმრო / CRYSTAL` bays, **2nd-floor recessed sandstone-framed balconies with white metal railings**, **3rd-floor cantilevered dark-eaved terrace with twin glass doors & lush potted greenery**, concrete sidewalk
- **North Wing (`1474672741`)**: `3F`, `10.2m`, `22.5m × 21.6m`, light cream stucco, burgundy hipped roof
- **Ref Images**: `sv_catalog/sv_42_avaliani_m03_magniti_sw_frontal.png` (`SV-42`), `sv_catalog/sv_39_tsereteli_magniti_east_elevation.png` (`SV-39`), `sv_catalog/sv_40_avaliani_m02_junction_corridor_wnw.png` (`SV-40`)
- **Model Fixes Needed**: Map rectified `hero.magniti` from `sv_42` onto SW face AND `hero.magnitiSide` from `sv_39` onto East Tsereteli face; ensure 3F cantilevered dark-brown eaves + greenery overhang cleanly.
- [ ] Verified side-by-side (`SV-39`, `SV-40`, `SV-42`)

### 4.15 Clean House, Barbershop & Fast-Food Corner (`way/1299964566`, `facadeId: clean_house`)
- **Name**: Clean House, Barbershop & Fast-Food Corner / სუფთა სახლი · სწრაფი კვება
- **GPS / Elevation**: `42.329264, 42.598722` | Ground `115.2m` | Top `119.8m` | `15.1m × 54.1m` (`fe=14.2m @ 359.1°` facing N onto Avaliani St + East walkway elevation!)
- **Floors / Height / Roof**: `1F`, `4.6m`, flat roof wrapped by a **historic 1950s molded neoclassical dentil cornice**
- **Facade Material & Colors**: Pale weathered cream/sage-tinted stucco (`#b8d094` / `#d6d2c2`)
- **Two Street Elevations**:
  - **North Avaliani Frontal (`sv_43`)**: Left: arched barbershop/exchange doorway + **circular projecting white double-sided sign**; Right: bold bright **YELLOW fascia `სუფთა სახლი / CLEAN HOUSE`** over glazed shopfront
  - **East Walkway Side (`sv_41`)**: Recessed fast-food/kiosk windows under matching dentil cornice, **blue square patio umbrella** with outdoor cafe tables/chairs, **orange-and-white Bank of Georgia PayBox** on NE corner, yield & blue pedestrian crosswalk sign pole, red produce/flower stall under shade tree opposite
- **Surroundings**: Wide asphalt/concrete parking forecourt (no grass!), concrete utility poles & dense overhead cable web
- **Ref Images**: `sv_catalog/sv_43_avaliani_m03_clean_house_frontal.png` (`SV-43`), `sv_catalog/sv_41_avaliani_m03_clean_house_east_walkway.png` (`SV-41`)
- [ ] Verified side-by-side (`SV-41`, `SV-43`)

### 4.16 Tskaltubo Public & Art School (`way/652975478`, `facadeId: public_school_avaliani`)
- **Name**: Tskaltubo Public & Art School (Avaliani) / სამხატვრო სკოლა (ავალიანის ქ.)
- **GPS / Elevation**: `42.329950, 42.598600` | Ground `113.4m` | Top `120.8m` | `24.2m × 44.0m` (`fe=17.3m @ 208.2°`)
- **Floors / Height / Roof**: `2F`, `7.4m`, flat concrete coping parapet
- **Facade Material & Colors**: **Weathered cut-limestone ashlar masonry** (`#d4cbb5`) with visible block joint grid over a dark grey stone plinth
- **Window / Entrance Details**: 6 upper bays + 5 lower bays; 1F windows fitted with **white diamond-pattern metal security bars**; right-side **brown wooden double entrance door under a small dark-burgundy corrugated canopy**; central vertical galvanized downspout pipe; **3 white split-AC condensers** mounted on 2F wall
- **Surroundings**: Concrete sidewalk, curbside parked sedans, transitions west into Imereti Square
- **Ref Images**: `sv_catalog/sv_44_avaliani_m04_public_school_frontal.png` (`SV-44`)
- [ ] Verified side-by-side (`SV-44`)

### 4.17 Bank of Georgia & Market "Sesili" (`way/652975673`, `facadeId: bank_of_georgia_sesili`) + Side-Street Bakery (`way/1474672715`, `market_sesili`)
- **Name**: Bank of Georgia & Market "Sesili" / საქართველოს ბანკი · მარკეტი „სესილი“
- **GPS / Elevation**: `42.329359, 42.598376` | Ground `114.5m` | Top `125.9m` | `22.6m × 34.6m` (`fe=22.6m @ 9.6°`)
- **Floors / Height / Roof**: **`3F + attic`**, `11.4m`, **burgundy-red metal hipped roof** with **TWO symmetrical triangular roof dormers** flanking a tall **projecting vertical gridded-glass central stairwell**
- **Facade Material & Colors**: Warm cream-ochre stucco (`#d8cca9`) with white trim & 3F black wrought-iron Juliette balcony rails on both wings
- **Georgian Signage & 1F Bays**:
  - **Left wing**: Projecting bright **red `მარკეტი სესილი` / Coca-Cola fascia canopy**
  - **Right wing**: Crisp white + **orange `საქართველოს ბანკი` (Bank of Georgia)** fascia & orange corner pier + **bright yellow-orange diesel backup generator cabinet** parked beside front right + tall dark cypress tree immediately right
- **Adjacent `way/1474672715` (`market_sesili`)**: `1F`, `4.5m`, `6.4m × 19.9m`, concrete/grey stucco side-street bakery & blue-awning mini-market (`42.329624, 42.598175`)
- **Surroundings**: Wide paved asphalt parking apron, concrete utility poles with dense tangled black overhead wires crossing Avaliani St
- **Ref Images**: `sv_catalog/sv_45_avaliani_m04_bank_of_georgia_sesili.png` (`SV-45`), `sv_catalog/sv_43_avaliani_m03_clean_house_frontal.png` (`SV-43`)
- [ ] Verified side-by-side (`SV-45`)

---

## ZONE 5: Imereti Square, Central Bazaar & Bus Station LLC "BUTANO" + West End

### 5.1 Credo Bank (`way/810171161`, `facadeId: credo_bank_imereti`)
- **Name**: Credo Bank (Imereti Square) / კრედო ბანკი · იმერეთის მოედანი
- **GPS / Elevation**: `42.330324, 42.599408` | Ground `115.9m` | `26.2m × 25.8m` (`fe=26.2m @ 271.5°` facing W onto Imereti Square)
- **ACTUAL STREET-VIEW SPEC (`sv_49`)**:
  - **Floors / Height / Roof**: **`2F` (~`7.2 m`), FLAT roof** (NOT `3F` / `9.6m` hipped!)
  - **Facade Material & Colors**: Bold continuous **deep-maroon/burgundy horizontal 2F fascia band** spanning the entire 26m frontage with rectangular dark windows; white-plastered ground-floor colonnade piers + glazed shop/bank bays; orange-red **`კრედო ბანკი`** sign on left; full-width concrete entry steps + wide asphalt parking lot
- **Ref Images**: `sv_catalog/sv_49_imereti_sq_credo_bank_frontal.png` (`SV-49`)
- **Model Fixes Needed**: **HIGH PRIORITY FIX** — Change `810171161` in `build_world_data.py` & `landmarks.js` from 3F cream hipped (`9.6m`) to **2F flat-roofed horizontal maroon-banded commercial block (`~7.2m`)** and apply rectified photo texture from `sv_49`!
- [ ] Verified side-by-side (`SV-49`)

### 5.2 Nikala Hotel & Pharmadepot (`way/938206078`, `facadeId: nikala_hotel`)
- **Name**: Nikala Hotel & Pharmadepot / სასტუმრო ნიკალა · ფარმადეპო
- **GPS / Elevation**: `42.330654, 42.598608` | Ground `115.3m` | Top `126.5m` | `42.2m × 49.2m` (`fe=15.8m @ 176.2°` facing S onto Imereti Square)
- **ACTUAL STREET-VIEW SPEC (`sv_48`)**:
  - **Floors / Height / Roof**: **`3F` (~`11.2m`), flat parapet roofline with curved corner glass drum** (NOT peach stucco + emerald hipped roof!)
  - **Facade Material & Colors**: Contemporary **sage-green vertical glazed facade panels** alternating with **warm tan/ochre brick-stone vertical piers**, a distinctive **curved green-tinted glass corner tower** on the East/SE corner, recessed balconies, **teal-green `ფარმადეპო / PHARMADEPOT` pharmacy** spanning the ground floor, and prominent **rooftop blue-and-red sign `ნიკალა / NIKALA`**!
  - **Surroundings**: Wide open asphalt Imereti Square parking expanse with parked white marshrutkas & sedans
- **Ref Images**: `sv_catalog/sv_48_imereti_sq_north_credo_nikala.png` (`SV-48`)
- **Model Fixes Needed**: **HIGH PRIORITY FIX** — Replace peach stucco + emerald hipped roof with **3F flat-roofed sage-green & tan-stone facade + curved green-glass corner bay + teal Pharmadepot ground + rooftop `ნიკალა / NIKALA` sign**, using rectified photo texture from `sv_48`!
- [ ] Verified side-by-side (`SV-48`)

### 5.3 Pastry House "Aphrodite" & Beer Gallery (`way/1202845128`, `facadeId: bazaar_beer_gallery`)
- **GPS / Elevation**: `42.329755, 42.597948` | Ground `111.3m` | Top `115.7m` | `10.7m × 12.4m` (`fe=10.7m @ 22.6°`)
- **Floors / Height / Roof**: `1F`, `4.4m`, **red/burgundy ribbed metal gabled roof**
- **Facade & Signage**: Left/East bay (`sv_46`): warm peach stucco (`#d9a87c`), prominent light-blue hanging sign `ნამცხვრის სახლი აფროდიტე` (Pastry House Aphrodite), brown timber doorway, curved grey wrought-iron double courtyard gate immediately East; Right/West bay (`sv_47`): off-white/stone bay with black-and-gold sign **`ლუდის გალერეა / BEER GALLERY`** + white balustrade
- **Ref Images**: `sv_catalog/sv_46_imereti_sq_aphrodite_pastry_frontal.png` (`SV-46`), `sv_catalog/sv_47_imereti_sq_south_bazaar_row.png` (`SV-47`)
- [ ] Verified side-by-side (`SV-46`, `SV-47`)

### 5.4 Beauty Salon "Merlin" (`way/1474672713`, `facadeId: bazaar_merlin_salon`) & 2-Story Bazaar Gifts & Toys (`way/1474672712`, `facadeId: bazaar_gifts_magenta`)
- **Merlin (`1474672713`)**: `42.329802, 42.597826`, gnd `111.2m`, `10.0m × 12.3m`, `1F`, `4.2m`, flat roof, warm beige/cream stucco with dark steel awning overhang, glass shop doors, colorful pink clothing display rack outside (`sv_47`)
- **Bazaar Gifts & Toys (`1474672712`)**: `42.329839, 42.597723`, gnd `111.4m`, `8.9m × 14.5m`, `2F`, `6.8m`, light silver metal gabled roof, crisp white/grey upper stucco (`#e4e1db`) over a **bold bright MAGENTA/PINK ground fascia `საჩუქრები · სათამაშოები`** (`sv_47`)
- **Ref Images**: `sv_catalog/sv_47_imereti_sq_south_bazaar_row.png` (`SV-47`)
- [ ] Verified side-by-side (`SV-47`)

### 5.5 Tskaltubo Market Arched Hall (`way/798924292`, `facadeId: tskaltubo_market_hall`)
- **Name**: Tskaltubo Market Arched Hall / წყალტუბოს ბაზარი
- **GPS / Elevation**: `42.330383, 42.597233` | Ground `112.6m` | Top `123.4m` | `55.9m × 51.8m` (`fe=55.8m @ 120.1°` SE Market Plaza + `51.8m` SW Avaliani St flank!)
- **Floors / Height / Roof**: `2F` monumental market hall, `10.8m`, **monumental curved steel-and-glass barrel-vault nave** flanked by lower rectangular side market wings
- **Two Critical Elevations**:
  - **SE Market Plaza Gable (`sv_50`)**: Huge semicircular steel-ribbed gridded-glass barrel-vault gable facing SE across `way/1474672739` asphalt Market Plaza; rusty metal cantilevered produce awning on thin blue steel posts; stacked produce crates, dark charcoal peaked vendor tent, packed market parking plaza
  - **SW Avaliani Street Flank (`sv_53`, `05abb980/step_4.png`)**: **CRITICAL — sits at `u = lb.minU` (`brg=210°`), NOT `lb.maxU`!** Concrete lower wall + tall vertical translucent corrugated glass/fiberglass upper clerestory wall + overhanging market canopy on blue steel posts + white woven grain/flour sacks + hanging `მარკეტი` / `IMPEX` banners along raised tiled sidewalk platform!
- **Ref Images**: `sv_catalog/sv_50_market_hall_se_gable.png` (`SV-50`), `sv_catalog/sv_53_market_hall_sw_avaliani_flank.png` (`SV-53`), `05abb980.../step_4.png`
- **Model Fixes Needed**: Confirm `@geo-architect`'s #23 fix moving SW Avaliani canopy/posts/flank texture to `u = lb.minU` (`hero.marketHallFlank`)!
- [ ] Verified side-by-side (`SV-50`, `SV-53`)

### 5.6 Market Plaza Strip — Ori Nabiji, PSP & Aversi (`way/798924293`, `facadeId: market_plaza_strip`)
- **Name**: Market Plaza Strip (Ori Nabiji, PSP & Aversi) / ბაზრის სავაჭრო რიგი · ორი ნაბიჯი · პსპ
- **GPS / Elevation**: `42.330396, 42.597939` | Ground `114.4m` | Top `118.9m` | `53.7m × 15.5m` (`fe=53.6m @ 206.0°`)
- **Floors / Height / Roof**: `1F`, `4.5m`, shallow corrugated grey/asbestos gabled roof with overhanging veranda on steel posts + 4 concrete steps
- **Georgian Signage**: Continuous commercial row featuring bright green **`ორი ნაბიჯი`** (Ori Nabiji), blue **`PSP`** pharmacy, **`ავერსი`** (Aversi), and `Khvanli` cafe; foreground coral/pink produce umbrellas & watermelon tables on asphalt Market Plaza
- **Ref Images**: `sv_catalog/sv_51_market_plaza_strip_nabiji.png` (`SV-51`), `sv_catalog/sv_50_market_hall_se_gable.png` (`SV-50`), `364ef394.../step_12.png`, `step_15.png`
- [ ] Verified side-by-side (`SV-50`, `SV-51`)

### 5.7 Bazaar Dental, Pepsi Shop & Fruit Stall (`way/1474672711`, `facadeId: bazaar_dental_pepsi_produce`)
- **GPS / Elevation**: `42.329686, 42.597628` | Ground `111.4m` | Top `118.8m` | `21.4m × 11.5m` (`fe=10.3m @ 294.4°`)
- **Floors / Height / Roof**: `2F`, `7.4m`, flat parapet roof | Bright cream/off-white stucco (`#ece8e0`)
- **Features**: Projecting 2F balcony with white metal railing topped by a **curved translucent green polycarbonate canopy**, purple dental clinic sign, ground-floor blue Pepsi shop bay, and street-side fruit/melon produce stall under green-and-white patterned awning
- **Ref Images**: `sv_catalog/sv_52_bazaar_west_gallery_court_june2026.png` (`SV-52`), `05abb980.../step_6.png`
- [ ] Verified side-by-side (`SV-52`)

### 5.8 Lado Avaliani 2-Story Bazaar Gallery West (`way/801354934`, `facadeId: bazaar_hall_west`)
- **Name**: Lado Avaliani 2-Story Bazaar Gallery West / ბაზრის ორსართულიანი გალერეა
- **GPS / Elevation**: `42.329835, 42.597289` | Ground `112.4m` | Top `120.2m` | `42.4m × 33.3m` (`fe=17.1m @ 29.9°`)
- **ACTUAL STREET-VIEW SPEC (`sv_52`)**:
  - **Floors / Height / Roof**: `2F`, `7.8m`, **TERRACOTTA-RED HIPPED METAL ROOF** (NOT light grey metal!)
  - **Facade Material & Colors**: Warm cream/beige stucco (`#dcd4c6`) arranged as a **U-shaped open bazaar courtyard gallery**
  - **Window / Balcony / Stairs**: Continuous **open 2nd-floor exterior balcony gallery** supported by square beige stucco pillars and lined with horizontal white/blue metal railings; **iconic diagonal exterior concrete-and-metal staircase** ascending on right-center to 2F; street-edge west wing (`sv_53`) features green corrugated produce awning, wooden crates & pink vendor umbrella
  - **Surroundings**: Concrete paved courtyard with parked blue marshrutka & delivery vans
- **Ref Images**: `sv_catalog/sv_52_bazaar_west_gallery_court_june2026.png` (`SV-52`), `sv_catalog/sv_53_market_hall_sw_avaliani_flank.png` (`SV-53`), `05abb980.../step_6.png`
- **Model Fixes Needed**: Change roof material of `bazaar_hall_west` from `roofLightMetal` to **terracotta-red hipped roof** (`roofTerracotta`), and map rectified courtyard gallery photo from `sv_52`!
- [ ] Verified side-by-side (`SV-52`, `SV-53`)

### 5.9 Market West Industrial Annex & Chimney (`way/1474672737`, `facadeId: market_west_annex_2f`)
- **GPS / Elevation**: `42.330408, 42.596594` | Ground `112.5m` | Top `119.2m` | `49.8m × 7.0m` (`fe=49.8m @ 211.2°`)
- **Floors / Height / Roof**: `1F` street-edge strip (`3.4m`) backed by `2F` industrial hall (`6.8m`), wavy grey asbestos corrugated roof
- **Features**:
  - **East end (`sv_54`)**: Grey concrete 1F + vertical corrugated galvanized sheet upper cladding + orange-bordered **`საცხობი` (Bakery)** sign framing open market passage
  - **Center/West (`sv_55`)**: Rough weathered grey pebbledash concrete street wall + wavy asbestos roof edge + **tall rusted-brown vertical cylindrical metal chimney flue with square cap** + 2F ribbon-windowed industrial hall behind + overhead power cables
- **Ref Images**: `sv_catalog/sv_54_market_west_annex_bakery.png` (`SV-54`), `sv_catalog/sv_55_market_west_annex_chimney.png` (`SV-55`)
- [ ] Verified side-by-side (`SV-54`, `SV-55`)

### 5.10 Avaliani West South Residence — Maroon Fence (`way/801354923`, `facadeId: avaliani_south_maroon_fence`)
- **GPS / Elevation**: `42.329989, 42.596464` | Ground `115.9m` | Top `120.3m` | `17.6m × 11.7m` (`fe=17.6m @ 46.2°`)
- **Features**: `1F` hipped cream house screened completely along Avaliani St by a **tall weathered maroon-red corrugated sheet-metal fence on a low concrete curb**, backed by lush green garden trees
- **Ref Images**: `sv_catalog/sv_56_avaliani_west_maroon_fence.png` (`SV-56`)
- [ ] Verified side-by-side (`SV-56`)

### 5.11 Bus Station LLC "BUTANO" (`way/1474672731`, `facadeId: busstation_butano`) & Yard Annexes (`1474672732`–`36`, `1474672724`–`25`)
- **Name**: Bus Station LLC "BUTANO" / ავტოსადგური შპს „ბუტანო“
- **GPS / Elevation**: `42.330680, 42.596226` | Ground `112.5m` | Top `117.0m` | `19.3m × 7.5m` (`fe=19.2m @ 301.0°` WNW boarding apron + SW Avaliani-facing end!)
- **Floors / Height / Roof**: `1F`, `4.5m`, flat roof with deep **cantilevered crisp white overhanging canopy** projecting ~3.6m over the concrete boarding platform
- **Facade Material & Colors**: **Pale mint-aqua stucco (`#63c7b2` / `#8fd4c4`)** with 4 symmetrical dark-glazed/teal-trimmed window & doorway bays, wooden waiting bench, raised concrete curb platform
- **Georgian Signage (June 2026 Verified!)**: Centered bold **RED GEORGIAN LETTERING `ავტოსადგური`** on crisp white cantilevered WNW fascia (with subtle thin green border stripes; historic 2014 `LLC "BUTANO"` signage was updated to clean `ავტოსადგური`!)
- **Bus Yard & Surrounding Annexes (`sv_57`, `sv_58`, `sv_59`)**:
  - Wide paved asphalt/concrete boarding yard with **white concrete lane-divider blocks down the center** (`sv_59`) and parked white Georgian Mercedes Sprinter marshrutkas!
  - **`way/1474672736`** (SW street-edge perimeter annex, `sv_57`): Rough grey concrete masonry wall topped with **exposed hollow-core precast concrete slabs**, heavily draped on its West corner by a huge spreading green fig tree!
  - **`way/1474672725` / `1474672724`** (`sv_59` left): Low 1F concrete yard shops/sheds framing the West edge of the bus yard.
- **Ref Images**: `sv_catalog/sv_58_busstation_butano_apron_frontal.png` (`SV-58`), `sv_catalog/sv_59_busstation_butano_junction_side.png` (`SV-59`), `sv_catalog/sv_57_busstation_perimeter_fig_wall.png` (`SV-57`), `ref_photos/Tskaltubo_14_17_13_809000.jpeg`, `ref_photos/2014_Imeretia__Ckaltubo__Dworzec_autobusowy.jpg`
- **Model Fixes Needed**: Update WNW canopy fascia texture from `sv_58` (`ავტოსადგური` red on white) and ensure the boarding yard is full clean asphalt with white center jersey divider blocks (zero grass!).
- [ ] Verified side-by-side (`SV-57`, `SV-58`, `SV-59`)

### 5.12 Avaliani West Cinder-Block & Galvanized Hall (`way/1474672723`, `facadeId: avaliani_west_stone_hall`)
- **GPS / Elevation**: `42.330849, 42.595726` | Ground `115.8m` | Top `119.8m` | `33.8m × 14.8m` (`fe=33.8m @ 208.5°`)
- **Floors / Height / Roof**: `1F`, `4.0m`, flat/shallow asbestos roof
- **Features**: Long rough-textured weathered grey cinder-block/stone masonry wall (`#9d9a90`) topped on its eastern half by **rusted corrugated galvanized sheet-metal cladding**, climbing green ivy cluster near east corner, gravel verge, blue wheeled dumpsters near Bus Station entry, overhead utility lines
- **Ref Images**: `sv_catalog/sv_60_avaliani_west_cinder_hall.png` (`SV-60`), `sv_catalog/sv_62_avaliani_west_end_corridor_wnw.png` (`SV-62`)
- [ ] Verified side-by-side (`SV-60`, `SV-62`)

### 5.13 Avaliani West End Residential Row: Turquoise Fence (`801354917`), Trimmed Hedge (`801354916`) & West Peach Gabled House (`801354907`)
- **`way/801354917`** (`42.330241, 42.595930`, gnd `117.4m`, `14.6m × 14.4m`, `2F`, `6.4m`): Terracotta-stucco gabled house screened by **weathered turquoise metal-and-concrete panel fence under a lush green grapevine pergola** (`sv_61`)
- **`way/801354916`** (`42.330467, 42.595635`, gnd `115.8m`, `16.7m × 11.1m`, `2F`, `6.2m`): Cream-beige garden house screened by a **tall, dense, neatly trimmed green privet hedge (~2.2m high)** lining the entire SW sidewalk + wooden utility pole (`sv_61`, `sv_62`)
- **`way/801354907`** (`42.330725, 42.595141`, gnd `120.2m`, `15.8m × 17.7m`, `2F + attic`, `7.8m`, `facadeId: avaliani_west_peach_house`): **Sandy-peach stucco gabled house (`#d6b48e`)** anchoring the West bend of Avaliani St, with asbestos gabled roof, **3-pane horizontal attic gable window**, and an **open covered 2nd-floor corner veranda with white railing** (`sv_61`, `sv_62`)
- **Ref Images**: `sv_catalog/sv_61_avaliani_west_end_peach_hedge.png` (`SV-61`), `sv_catalog/sv_62_avaliani_west_end_corridor_wnw.png` (`SV-62`)
- [ ] Verified side-by-side (`SV-61`, `SV-62`)

---

## Summary of Priority Architectural & Streetscape Fixes Flagged for Swarm

| Building / Feature | OSM ID | Current Model Issue | Real June 2026 Street View Ground Truth | Primary Ref |
|---|---|---|---|---|
| **Nikala Hotel & Pharmadepot** | `way/938206078` | Peach stucco + emerald hipped roof | **3F sage-green & tan-stone facade, curved green-glass corner tower, teal `ფარმადეპო`, blue/red rooftop `ნიკალა / NIKALA`** | `sv_48` |
| **Credo Bank (Imereti Sq)** | `way/810171161` | 3F cream hipped (`9.6m`) | **2F flat-roofed (`~7.2m`), bold continuous deep-maroon 2F band, white ground piers, `კრედო ბანკი`** | `sv_49` |
| **Bazaar Gallery West** | `way/801354934` | Light-grey metal hipped roof | **Terracotta-red hipped metal roof**, U-shaped 2F gallery w/ blue/white rails + right diagonal exterior stairs | `sv_52` |
| **Red-Brick Neoclassical Row** | `way/652976819` | Only South red-brick wing | **Symmetrical: BOTH South & North red-brick pedimented wings** with white pilasters flanking limestone center | `sv_08`, `sv_09`, `sv_10` |
| **Silknet / Hotel Imereti** | `way/801354940` | Front mapped to 12.7m South end | **Main 5 storefronts sit on 38.4m WEST face (`brg=271°`)** on Tsereteli St; South end has blue Silknet bay + green door | `sv_38`, `sv_37` |
| **Magniti & Hotel Terrace** | `way/1474672742` | Oblique/single-face focus | **Both faces high-visibility**: SW Avaliani red `მაგნიტი`; East Tsereteli recessed 2F balconies + 3F dark eaves/greenery | `sv_42`, `sv_39` |
| **Tskaltubo Market Hall** | `way/798924292` | SW flank miswired to `lb.maxU` | **SW Avaliani flank is `u = lb.minU` (`brg=210°`)** with concrete base + corrugated translucent clerestory + canopy | `sv_53`, `sv_50` |
| **Central Hotel & Migel** | `way/1474672716` | Missing West glass stairwell | **3F dark-glazed projecting stairwell wing w/ red canopy** on West edge beside Nikora + paved apron | `sv_33`, `sv_32` |
| **Bus Station LLC "BUTANO"** | `way/1474672731` | Outdated signage / yard | **Pale mint 1F terminal, crisp white canopy w/ centered red `ავტოსადგური`**, asphalt yard w/ white center divider blocks | `sv_58`, `sv_59` |
| **Terracotta-Fin Hall** | `way/652976823` | Rectangular side check | **North concrete side wall slopes down E→W** with ribbed panels & red-framed wall sign | `sv_20`, `sv_15` |
| **Sanatorium Miner Outer Fence** | `way/300801351` | Stone wall too far east | **Fluted cream concrete piers + green/teal iron spear fence** from Gatehouse NW to `798924157` | `sv_16`, `sv_21`, `sv_22` |
| **Park Hotel Street Fence** | `way/501233632` | Missing street fence | **Alternating crisp white classical balustrade & ornate black wrought-iron fence** along Rustaveli sidewalk | `sv_02` |
