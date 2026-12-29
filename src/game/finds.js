/**
 * Neighborhoods and 33 Street-View-verified Tskaltubo "Finds"
 * (scavenger hunt + Anywhere dares) strictly anchored to real OSM & Street View
 * buildings and monuments across the full expanded Tskaltubo city map
 * (Sanatorium Gelati & Bus Station Butano -> Magnolia -> Mertskhali -> Miner ->
 *  26 May Stadium -> Cold Lake / Tsivi Tba).
 */
export function getTskaltuboDistrict(x, z) {
  // Cold Lake / Tsivi Tba basin, Lakeside Park promenade & Restaurant Lakeside
  if (x >= 540 && z <= -55) {
    return 'Cold Lake (Tsivi Tba)';
  }
  // 26 May Stadium (FC Samgurali), Otia Ioseliani St & Sanatorium Iveria hillside
  if (x >= 355 && z < 115) {
    return '26 May Stadium & Iveria';
  }
  // East Shota Rustaveli civic & hospitality corridor: Sports Centre, Hotel Argo & Tskaltubo Plaza
  if (x >= 235 && z >= 115) {
    return 'East Rustaveli & Sports Park';
  }
  // Western heritage slope: Transfiguration Church, Sanatorium Geolog & Sanatorium Gelati
  if (x <= -110 && z >= 135) {
    return 'Baratashvili & West Sanatoriums';
  }
  // Southern hero entrance: Restaurant Magnolia, Park Hotel, Central Park Gates, Roundabout, Breeze-Block Hall & Neoclassical Row
  if (z >= 135) {
    return 'Magnolia & Rustaveli Square';
  }
  // Mid-zone cultural & sanatorium terrace: Orion, Hotel Prometheus, Terracotta-Fin Hall, Mertskhali Mall (Old Univermag), Sanatorium Miner & Hotel Tbilisi
  if (z >= -65) {
    return 'Prometheus & Miner Terrace';
  }
  // Northwest bazaar & transit quarter: Imereti Square, Market Arched Hall, Nabiji/PSP Strip, Beer Gallery, Merlin & Bus Station "BUTANO"
  if (x < -118 || (x < -88 && z < -165)) {
    return 'Imereti Square & Tskaltubo Bazaar';
  }
  // Northern commercial spine: Khinkali House+, Nikora, Silknet, Clean House, Magniti, Market "Sesili" & Bakery, Mertskhali Tower & Nikala
  return 'Lado Avaliani Boulevard';
}

export const ALL_DISTRICTS = [
  'Magnolia & Rustaveli Square',
  'Prometheus & Miner Terrace',
  'Lado Avaliani Boulevard',
  'Imereti Square & Tskaltubo Bazaar',
  'Baratashvili & West Sanatoriums',
  'East Rustaveli & Sports Park',
  '26 May Stadium & Iveria',
  'Cold Lake (Tsivi Tba)',
];

export class FindsManager {
  constructor(landmarksByKey, worldData) {
    this.landmarks = landmarksByKey || {};
    this.foundIds = new Set();
    this.visitedDistricts = new Set(['Magnolia & Rustaveli Square']);
    this.photographedIds = new Set();
    this.lastBellTime = -99;

    const mf = worldData?.microFeatures || {};
    const lmPos = (k) => (this.landmarks[k] ? [this.landmarks[k].cx, this.landmarks[k].cz] : null);

    const nearLm = (key, radius, extraCheck = null) => {
      const p = lmPos(key);
      if (!p) return null;
      return (s) => Math.hypot(s.x - p[0], s.z - p[1]) < radius && (!extraCheck || extraCheck(s));
    };

    const nearMicro = (featureKey, radius, extraCheck = null) => {
      const feat = mf[featureKey];
      if (!feat || typeof feat.x !== 'number' || typeof feat.z !== 'number') return null;
      return (s) => Math.hypot(s.x - feat.x, s.z - feat.z) < radius && (!extraCheck || extraCheck(s));
    };

    const nearAny = (points, extraCheck = null) => {
      const valid = points.filter((p) => p && typeof p[0] === 'number' && typeof p[1] === 'number' && p[2] > 0);
      if (valid.length === 0) return null;
      return (s) =>
        valid.some(([px, pz, r]) => Math.hypot(s.x - px, s.z - pz) < r) &&
        (!extraCheck || extraCheck(s));
    };

    const candidates = [
      // 1. Magnolia & Rustaveli Square (4)
      {
        id: 'magnolia_arches',
        group: 'Magnolia & Rustaveli Square',
        title: 'Restaurant Magnolia',
        hint: 'Pedal right up to the six cream arches, curved Doric portico, and copper turret of Restaurant Magnolia.',
        caption: 'Warm Imeretian hospitality glowing beneath twin scalloped turquoise domes.',
        check: nearLm('magnolia', 44),
      },
      {
        id: 'park_gates',
        group: 'Magnolia & Rustaveli Square',
        title: 'Central Park Monumental Gates',
        hint: 'Pass beneath the six stepped brutalist diamond pylons and bronze statues south of the roundabout.',
        caption: 'The iconic Soviet-modernist gateway into Tskaltubo’s thermal park.',
        check: nearMicro('parkGates', 32),
      },
      {
        id: 'rustaveli_roundabout',
        group: 'Magnolia & Rustaveli Square',
        title: 'Black-and-White Roundabout',
        hint: 'Loop around the alternating curbed roundabout with its clipped boxwood hedge and lone Canary palm.',
        caption: 'Where Shota Rustaveli Street meets the avenue climbing toward the bazaar.',
        check: nearMicro('roundabout', 32),
      },
      {
        id: 'brutalist_breeze',
        group: 'Magnolia & Rustaveli Square',
        title: 'Breeze-Block Post Office',
        hint: 'Ride past the cantilevered perforated concrete grille and steel telecom mast north of the roundabout.',
        caption: 'A striking 1970s Soviet modernist silhouette frozen above its sweeping concrete ramp.',
        check: nearLm('brutalist_breeze', 44),
      },

      // 2. Prometheus & Miner Terrace (7)
      {
        id: 'brick_neoclassical',
        group: 'Prometheus & Miner Terrace',
        title: 'Red-Brick & Limestone Row',
        hint: 'Cruise north past the red-brick pilaster facade and four-column Tuscan portico along the avenue.',
        caption: 'Classic 1950s Tskaltubo civic symmetry facing the park slope.',
        check: nearLm('brick_neoclassical', 38),
      },
      {
        id: 'hotel_prometheus',
        group: 'Prometheus & Miner Terrace',
        title: 'Orion Mural & Hotel Prometheus',
        hint: 'Pass the carved sandstone bas-relief hall and the four-arch top-floor loggias of Hotel Prometheus.',
        caption: 'Crisp white stucco arches overlooking the black wrought-iron square fence.',
        check: nearLm('hotel_prometheus', 44),
      },
      {
        id: 'terracotta_fin_hall',
        group: 'Prometheus & Miner Terrace',
        title: 'Terracotta-Fin HOTEL Hall',
        hint: 'Stop beside the sloped brutalist portal with six inward-leaning terracotta-red piers.',
        caption: 'A bold wedge of 1970s concrete and deep red piers guarding the climb to Avaliani St.',
        check: nearLm('terracotta_fin_hall', 42),
      },
      {
        id: 'old_univermag',
        group: 'Prometheus & Miner Terrace',
        title: 'Argonauts of Old Univermag',
        hint: 'Ride up Tsereteli St to the ribbed concrete courtyard building with the carved Argonauts bas-relief.',
        caption: 'Colchis legend chiseled across the former Soviet department store.',
        check: nearLm('old_univermag', 52),
      },
      {
        id: 'mertskhali_mall',
        group: 'Prometheus & Miner Terrace',
        title: 'Shopping Mall Mertskhali (Old Univermag, 4 Tsereteli St)',
        hint: 'Roll into the paved piloti colonnade and central courtyard fountain of Shopping Mall Mertskhali at 4 Akaki Tsereteli St.',
        caption: 'Clean tuff-stone Soviet modernism opening onto three-tier courtyard galleries and a sunlit stone fountain.',
        check: nearAny([
          mf.mertskhaliMall?.frontEdge ? [mf.mertskhaliMall.frontEdge.x, mf.mertskhaliMall.frontEdge.z, 34] : [-23.5, 42.0, 34],
          mf.mertskhaliMall?.courtyard ? [mf.mertskhaliMall.courtyard.x, mf.mertskhaliMall.courtyard.z, 32] : [6.5, 40.5, 32],
        ]),
      },
      {
        id: 'sanatorium_miner',
        group: 'Prometheus & Miner Terrace',
        title: 'Sanatorium Miner (Shakhtiori)',
        hint: 'Climb the eastern terrace to the rust-red roof and golden-ochre colonnade of Sanatorium Miner (110m ASL).',
        caption: 'Completed in 1951 — a grand curved Stalinist Empire palace crowning the hillside.',
        check: nearLm('sanatorium_miner', 66),
      },
      {
        id: 'miner_fountain_bell',
        group: 'Prometheus & Miner Terrace',
        title: 'Echoes at Miner’s Basalt Fountain',
        hint: 'Ring your bell (B) beside the rectangular dark-basalt fountain south of Sanatorium Miner.',
        caption: 'Bronze scroll urns and weathered stone silent beneath the Himalayan cedars.',
        check: nearMicro('minerFountain', 38, (s) => s.justRangBell),
      },

      // 3. Lado Avaliani Boulevard (5)
      {
        id: 'hotel_tbilisi',
        group: 'Lado Avaliani Boulevard',
        title: 'Hillside Hotel Tbilisi',
        hint: 'Climb the western ridge (118m ASL) to the dark basalt ground floor and rooftop belvederes of Hotel Tbilisi.',
        caption: 'Five austere stories of 1951 sandstone watching over the town center.',
        check: nearLm('hotel_tbilisi', 58),
      },
      {
        id: 'khinkali_house',
        group: 'Lado Avaliani Boulevard',
        title: 'Khinkali House+ Corner',
        hint: 'Roll up Lado Avaliani St past the faceted dark-glass bay and burgundy scalloped awning.',
        caption: 'Steam, black pepper, and fresh Imeretian khinkali right above the ivy stone wall.',
        check: nearLm('khinkali_house', 36),
      },
      {
        id: 'nikora_silknet',
        group: 'Lado Avaliani Boulevard',
        title: 'Nikora & White Silknet',
        hint: 'Pedal past Nikora’s deep crimson storefront and the stepped crenellated white Silknet building.',
        caption: 'Everyday Tskaltubo street life beneath overhead cables and galvanized streetlamps.',
        check: nearLm('nikora', 36),
      },
      {
        id: 'avaliani_signal_sesili',
        group: 'Lado Avaliani Boulevard',
        title: 'Avaliani Signal & Bakery "Sesili"',
        hint: 'Reach the Lado Avaliani traffic light beside Clean House, Magniti, and Market "Sesili" & Bakery.',
        caption: 'Warm shotis puri from the corner bakery just steps before Imereti Square.',
        check: nearMicro('avalianiTrafficLight', 36),
      },
      {
        id: 'mertskhali_tower_nikala',
        group: 'Lado Avaliani Boulevard',
        title: 'Mertskhali Glass Tower & Nikala Plaza',
        hint: 'Pedal north up Akaki Tsereteli St to the emerald cylindrical glass tower of Banquet Hall Mertskhali and Hotel Nikala #13.',
        caption: 'Curved emerald curtain glass and wrought-iron balconies rising over the flagstone plaza beside Pharmadepot and Daily.',
        check: nearAny([
          lmPos('nikala_hotel') ? [...lmPos('nikala_hotel'), 52] : [-81.7, -239.3, 52],
          [-61.8, -216.6, 36],
        ]),
      },

      // 4. Imereti Square & Tskaltubo Bazaar (4)
      {
        id: 'imereti_square',
        group: 'Imereti Square & Tskaltubo Bazaar',
        title: 'Imereti Square Crossroads',
        hint: 'Follow Lado Avaliani St northwest to the busy bazaar junction at Imereti Square.',
        caption: 'Where shoppers, taxis, and village marshrutkas converge every morning.',
        check: nearMicro('imeretiSquare', 34),
      },
      {
        id: 'tskaltubo_market_hall',
        group: 'Imereti Square & Tskaltubo Bazaar',
        title: 'Tskaltubo Market Arched Hall',
        hint: 'Ride into Market Plaza right up to the monumental frosted-glass barrel-vault roof.',
        caption: 'Crates of Imeretian sulguni, churchkhela, herbs, and fresh orchard fruit under steel ribs.',
        check: nearLm('tskaltubo_market_hall', 52),
      },
      {
        id: 'bazaar_plaza_strip',
        group: 'Imereti Square & Tskaltubo Bazaar',
        title: 'Nabiji, PSP & Beer Gallery',
        hint: 'Browse the asbestos-roofed bazaar strip (Nabiji & PSP) and south-side Merlin & Beer Gallery shops.',
        caption: 'Colorful awnings, pharmacy signs, and lively stalls wrapping the asphalt plaza.',
        check: nearLm('market_plaza_strip', 44),
      },
      {
        id: 'busstation_butano',
        group: 'Imereti Square & Tskaltubo Bazaar',
        title: 'Bus Station LLC "BUTANO"',
        hint: 'Ring your bell (B) outside the mint-turquoise terminal with the cantilevered white canopy.',
        caption: 'Marshrutkas lined along white-curbed bays ready for Kutaisi and the caves.',
        check: nearLm('busstation_butano', 42, (s) => s.justRangBell),
      },

      // 5. Baratashvili & West Sanatoriums (1)
      {
        id: 'transfiguration_church',
        group: 'Baratashvili & West Sanatoriums',
        title: 'Transfiguration Church',
        hint: 'Ride west along Nikoloz Baratashvili St beneath the conical limestone spire and bell tower of Transfiguration Church.',
        caption: 'Warm cream Georgian cross-in-square stone masonry crowned by an octagonal drum and gilded Orthodox cross.',
        check: nearAny([
          lmPos('church_transfiguration') ? [...lmPos('church_transfiguration'), 54] : [-145.6, 260.6, 54],
          [-149.5, 290.0, 34],
        ]),
      },

      // 6. East Rustaveli & Sports Park (2)
      {
        id: 'sports_centre',
        group: 'East Rustaveli & Sports Park',
        title: 'Tskaltubo Sports Centre',
        hint: 'Cruise east along Shota Rustaveli St to the silver scalloped barrel-vault arena and emerald-glass atrium.',
        caption: 'Expressive Soviet-modernist concrete buttresses cradling Tskaltubo’s landmark athletic hall.',
        check: nearAny([
          lmPos('sports_centre') ? [...lmPos('sports_centre'), 64] : [267.8, 130.4, 64],
          [305.8, 129.6, 40],
        ]),
      },
      {
        id: 'hotel_argo_plaza',
        group: 'East Rustaveli & Sports Park',
        title: 'Hotel Argo & Tskaltubo Plaza',
        hint: 'Follow East Rustaveli St toward the stadium roundabout to find Hotel Argo’s curved glass corner and Tskaltubo Plaza’s four-column portico.',
        caption: 'Modern Imeretian hospitality standing where Tskaltubo’s thermal park opens toward the eastern hills.',
        check: nearAny([
          lmPos('argo') ? [...lmPos('argo'), 56] : [424.6, 202.4, 56],
          lmPos('tskaltubo_plaza') ? [...lmPos('tskaltubo_plaza'), 62] : [497.5, 174.3, 62],
        ]),
      },

      // 7. 26 May Stadium & Iveria (2)
      {
        id: 'stadium_26_may',
        group: '26 May Stadium & Iveria',
        title: '26 May Stadium (FC Samgurali)',
        hint: 'Ride up cypress-lined Otia Ioseliani St or into the SW cobblestone plaza of FC Samgurali’s 26 May Stadium.',
        caption: 'Brick-red grandstands, terracotta running track, waving Georgian flags, and matchday pride in Imereti.',
        check: nearAny([
          mf.stadium26May ? [mf.stadium26May.x, mf.stadium26May.z, 108] : [511.2, -53.6, 108],
          [474.3, -134.6, 48],
          [438.2, 60.9, 48],
          [545.6, -168.8, 42],
        ]),
      },
      {
        id: 'sanatorium_iveria',
        group: '26 May Stadium & Iveria',
        title: 'Sanatorium Iveria',
        hint: 'Climb the hillside opposite 26 May Stadium to the ochre semi-circular colonnade rotunda of Sanatorium Iveria.',
        caption: 'A monumental 1962 Stalinist Empire retreat with arched galleries and a rooftop belvedere cupola.',
        check: nearAny([
          lmPos('iveria') ? [...lmPos('iveria'), 62] : [411.9, -171.6, 62],
          [419.2, -136.7, 42],
        ]),
      },

      // 8. Cold Lake (Tsivi Tba) (2)
      {
        id: 'cold_lake_tsivi_tba',
        group: 'Cold Lake (Tsivi Tba)',
        title: 'Cold Lake (Tsivi Tba)',
        hint: 'Follow 26 Maisi St east to the stone-tile Lakeside Park promenade and cantilevered viewing platform over Tsivi Tba.',
        caption: 'Weeping willows, mirror-calm Colchis emerald water, and an arched pedestrian footbridge across the eastern bay.',
        check: nearAny([
          mf.coldLake?.viewingPlatform ? [mf.coldLake.viewingPlatform.x, mf.coldLake.viewingPlatform.z, 72] : [628.1, -133.3, 72],
          mf.coldLake ? [mf.coldLake.x, mf.coldLake.z, 170] : [699.3, -197.6, 170],
        ]),
      },
      {
        id: 'restaurant_lakeside',
        group: 'Cold Lake (Tsivi Tba)',
        title: 'Restaurant Lakeside',
        hint: 'Circle the northern shore of Cold Lake to the twin-peaked green-glass M-roof and festoon-lit terrace of Restaurant Lakeside.',
        caption: 'White canvas umbrellas, warm string lights, and an over-water dining pier floating above Tsivi Tba.',
        check: nearAny([
          lmPos('lakeside_restaurant') ? [...lmPos('lakeside_restaurant'), 52] : [726.6, -296.4, 52],
          [727.8, -284.0, 42],
        ]),
      },

      // 9. Anywhere Dares (6)
      {
        id: 'dare_colleagues',
        group: 'Anywhere',
        title: 'Colleagues',
        hint: 'Knock five times with the bell (B).',
        caption: 'They will always ring back for anybody who rings first.',
        check: (s) => s.bellCount >= 5,
      },
      {
        id: 'dare_signed',
        group: 'Anywhere',
        title: 'Signed',
        hint: 'Hold C and steer at speed to leave a black rubber skid line.',
        caption: 'Tskaltubo keeps your autograph until the next Imeretian rain.',
        check: (s) => s.skidTotal >= 0.65,
      },
      {
        id: 'dare_wheelie',
        group: 'Anywhere',
        title: 'Balance Artist',
        hint: 'Hold X while riding to pull a 3-second wheelie.',
        caption: 'Front wheel to the cedars, back tire humming on the asphalt.',
        check: (s) => s.bestWheelie >= 3.0,
      },
      {
        id: 'dare_nohands',
        group: 'Anywhere',
        title: 'Look Mom, No Hands',
        hint: 'Hold Z while cruising to ride no-handed for 3 seconds.',
        caption: 'Arms wide to the warm Colchis breeze.',
        check: (s) => s.bestNoHands >= 3.0,
      },
      {
        id: 'dare_airborne',
        group: 'Anywhere',
        title: 'Airborne',
        hint: 'Tap Space to bunny-hop over a curb or red-and-white crosswalk.',
        caption: 'A brief moment of weightlessness above Shota Rustaveli Street.',
        check: (s) => s.hopCount >= 1,
      },
      {
        id: 'dare_night_ride',
        group: 'Anywhere',
        title: 'Night Ride on Avaliani',
        hint: 'Open Settings (Esc) and drag Time of Day past Dusk while riding.',
        caption: 'LED streetlamps flicker on and your chrome headlight carves the boulevard.',
        check: (s) => s.nightFactor > 0.65 && s.speedKmh > 5,
      },
    ];

    // Only keep Finds backed by verified targets inside the current world pack
    this.items = candidates.filter((item) => typeof item.check === 'function');
    this._load();
  }

  _load() {
    try {
      const raw = localStorage.getItem('bike_tskaltubo_finds_v3');
      if (!raw) return;
      const parsed = JSON.parse(raw);
      const validIds = new Set(this.items.map((i) => i.id));
      (parsed.found || []).forEach((id) => {
        if (validIds.has(id)) this.foundIds.add(id);
      });
      (parsed.districts || []).forEach((d) => {
        if (ALL_DISTRICTS.includes(d)) this.visitedDistricts.add(d);
      });
      (parsed.photos || []).forEach((p) => this.photographedIds.add(p));
    } catch {
      // ignore storage issues
    }
  }

  _save() {
    try {
      localStorage.setItem(
        'bike_tskaltubo_finds_v3',
        JSON.stringify({
          found: [...this.foundIds],
          districts: [...this.visitedDistricts],
          photos: [...this.photographedIds],
        })
      );
    } catch {
      // ignore
    }
  }

  recordPhoto(landmarkKey) {
    if (landmarkKey) {
      this.photographedIds.add(landmarkKey);
      this._save();
    }
  }

  recordBell(elapsed) {
    this.lastBellTime = elapsed;
  }

  evaluate(state, elapsed, onDiscovered) {
    const dist = getTskaltuboDistrict(state.x, state.z);
    if (!this.visitedDistricts.has(dist)) {
      this.visitedDistricts.add(dist);
      this._save();
    }
    const enriched = {
      ...state,
      justRangBell: elapsed - this.lastBellTime < 1.2,
    };

    for (const item of this.items) {
      if (this.foundIds.has(item.id)) continue;
      if (item.check(enriched)) {
        this.foundIds.add(item.id);
        this._save();
        if (onDiscovered) onDiscovered(item);
        break; // celebrate one at a time cleanly
      }
    }
    return dist;
  }
}
