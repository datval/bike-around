/**
 * Exact 1:1 Top-Down Tskaltubo Map + Live Corner Minimap
 * --------------------------------------------------------------------------
 * Renders BOTH:
 *   1. Always-visible Live Corner Minimap (North-Up or Heading-Up toggle,
 *      exact OSM roads, buildings with courtyard holes, park, river, elevation
 *      contours, landmarks, live player arrow & breadcrumb trail).
 *   2. Expandable Full-Screen Exact 1:1 Top-Down Map with:
 *      - Exact WGS84 local tangent plane <-> Web Mercator slippy tile projection
 *        (zero drift across tiles; pixel-for-pixel alignment with OSM & Esri Satellite).
 *      - Layer Switcher: Vector + Elevation | OSM Map Overlay | Satellite Overlay
 *        with adjustable vector/footprint opacity slider.
 *      - Interactive Precision Inspector: hover any point or building for exact GPS,
 *        real ground altitude (m ASL), English + Georgian name, building height (m),
 *        and roof altitude (m ASL).
 *      - Click anywhere or click any landmark in the quick-jump sidebar to teleport.
 *      - Optional "3D Aerial View" switch callback.
 */

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const EARTH_CIRCUMFERENCE_M = 40075016.68557849;

const TILE_PROVIDERS = {
  osm: {
    url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
    minZoom: 13,
    maxZoom: 19,
    attribution: '© OpenStreetMap contributors',
  },
  satellite: {
    url: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
    minZoom: 13,
    maxZoom: 18,
    attribution: '© Esri, Maxar, Earthstar Geographics',
  },
};

/* ==========================================================================
   Exact Coordinate & Web Mercator Projection Helpers (Exported)
   ========================================================================== */

export function normalizeOrigin(rawOrigin) {
  const lat = rawOrigin?.lat ?? 42.3245;
  const lon = rawOrigin?.lon ?? 42.5998;
  const phi = lat * DEG2RAD;
  const metersPerLat =
    rawOrigin?.metersPerLat ??
    111132.92 - 559.82 * Math.cos(2 * phi) + 1.175 * Math.cos(4 * phi);
  const metersPerLon =
    rawOrigin?.metersPerLon ??
    111412.84 * Math.cos(phi) - 93.5 * Math.cos(3 * phi);
  return { lat, lon, metersPerLat, metersPerLon };
}

export function worldToLatLon(x, z, origin) {
  return {
    lat: origin.lat - z / origin.metersPerLat,
    lon: origin.lon + x / origin.metersPerLon,
  };
}

export function latLonToWorld(lat, lon, origin) {
  return {
    x: (lon - origin.lon) * origin.metersPerLon,
    z: -(lat - origin.lat) * origin.metersPerLat,
  };
}

export function formatLatLon(lat, lon, decimals = 5) {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(decimals)}°${ns}, ${Math.abs(lon).toFixed(decimals)}°${ew}`;
}

/** Forward Web Mercator (lat, lon) -> continuous slippy tile coordinates (tx, ty) at zoom z. */
function latLonToMercatorTile(lat, lon, z) {
  const n = 2 ** z;
  const tx = ((lon + 180) / 360) * n;
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const latRad = clampedLat * DEG2RAD;
  const ty =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { tx, ty };
}

/**
 * Inverse Web Mercator of tile corners (tx, ty) .. (tx+1, ty+1) -> exact world (x, z) meters.
 * Converting every tile's exact NW and SE corners through inverse Mercator into world meters
 * eliminates Web Mercator Y nonlinearity drift across the entire map.
 */
function tileCornersToWorld(tx, ty, z, origin) {
  const n = 2 ** z;
  const lonW = (tx / n) * 360 - 180;
  const lonE = ((tx + 1) / n) * 360 - 180;
  const latN = Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n))) * RAD2DEG;
  const latS =
    Math.atan(Math.sinh(Math.PI * (1 - (2 * (ty + 1)) / n))) * RAD2DEG;
  return {
    xW: (lonW - origin.lon) * origin.metersPerLon,
    xE: (lonE - origin.lon) * origin.metersPerLon,
    zN: -(latN - origin.lat) * origin.metersPerLat,
    zS: -(latS - origin.lat) * origin.metersPerLat,
  };
}

/* ==========================================================================
   Geometry & Elevation Helpers
   ========================================================================== */

function pointInRing(px, pz, ring) {
  if (!ring || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const zi = ring[i][1];
    const xj = ring[j][0];
    const zj = ring[j][1];
    const intersect =
      zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInPolygonWithHoles(px, pz, outer, holes) {
  if (!pointInRing(px, pz, outer)) return false;
  if (holes && holes.length) {
    for (let i = 0; i < holes.length; i++) {
      if (pointInRing(px, pz, holes[i])) return false;
    }
  }
  return true;
}

function computeRingBounds(pts) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let sumX = 0;
  let sumZ = 0;
  const len = pts.length;
  for (let i = 0; i < len; i++) {
    const x = pts[i][0];
    const z = pts[i][1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
    sumX += x;
    sumZ += z;
  }
  return {
    minX,
    maxX,
    minZ,
    maxZ,
    cx: len ? sumX / len : 0,
    cz: len ? sumZ / len : 0,
  };
}

function distSqPointToSegment(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  let t = 0;
  if (lenSq > 1e-9) {
    t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq));
  }
  const cx = ax + t * dx;
  const cz = az + t * dz;
  const ex = px - cx;
  const ez = pz - cz;
  return ex * ex + ez * ez;
}

function niceScaleLength(targetMeters) {
  const steps = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000];
  for (let i = 0; i < steps.length; i++) {
    if (steps[i] >= targetMeters) return steps[i];
  }
  return 2000;
}

function formatDistance(meters) {
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  return `${Math.round(meters)} m`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function hypsometricColor(t) {
  // Warm mineral valley (deep emerald-teal) -> sage green -> olive ochre -> warm stone ridge
  const stops = [
    [0.0, [34, 78, 66]],
    [0.25, [53, 104, 76]],
    [0.52, [93, 126, 77]],
    [0.78, [148, 137, 84]],
    [1.0, [179, 130, 91]],
  ];
  const ct = Math.max(0, Math.min(1, t));
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (ct >= t0 && ct <= t1) {
      const f = (ct - t0) / (t1 - t0 || 1);
      return [
        c0[0] + (c1[0] - c0[0]) * f,
        c0[1] + (c1[1] - c0[1]) * f,
        c0[2] + (c1[2] - c0[2]) * f,
      ];
    }
  }
  return stops[stops.length - 1][1];
}

function roadHierarchyRank(road) {
  const k = (road.hw || road.highway || road.kind || road.type || '').toLowerCase();
  if (road.bridge) return 6;
  if (k === 'primary' || k === 'trunk' || k === 'primary_link') return 5;
  if (k === 'secondary' || k === 'secondary_link') return 4;
  if (k === 'tertiary' || k === 'tertiary_link') return 3;
  if (k === 'residential' || k === 'unclassified' || k === 'living_street') return 2;
  if (k === 'service' || k === 'track') return 1;
  return 0; // footway, path, steps, cycleway, pedestrian
}

function defaultRoadWidthM(road) {
  if (typeof road.widthM === 'number' && road.widthM > 0) return road.widthM;
  if (typeof road.width === 'number' && road.width > 0) return road.width;
  const k = (road.hw || road.highway || road.kind || road.type || '').toLowerCase();
  if (k === 'primary' || k === 'trunk') return 9.5;
  if (k === 'secondary') return 8.0;
  if (k === 'tertiary') return 6.8;
  if (k === 'residential' || k === 'unclassified') return 5.4;
  if (k === 'pedestrian') return 4.8;
  if (k === 'service') return 3.6;
  return 2.4;
}

function classifyBuildingCategory(b) {
  const key = (b.lm || b.landmarkKey || b.key || '').toLowerCase();
  const fid = (b.facadeId || '').toLowerCase();
  const explicit = (b.kind || b.category || b.landmarkType || '').toLowerCase();
  const name = (b.nameEn || b.name || '').toLowerCase();

  if (explicit === 'bathhouse' || explicit.includes('bath') || explicit.includes('spring')) return 'bathhouse';
  if (
    explicit === 'sanatorium' ||
    name.includes('sanatorium') ||
    ['sanatorium_miner', 'shakhtiori', 'hotel_tbilisi', 'iveria', 'gelati', 'geolog'].includes(key)
  ) {
    return 'sanatorium';
  }
  if (
    explicit === 'hotel' ||
    explicit === 'restaurant' ||
    ['magnolia', 'park_hotel', 'hotel_prometheus', 'orion_basrelief', 'khinkali_house', 'magniti_hotel', 'nikala_hotel', 'argo'].includes(key) ||
    ['magnolia', 'park_hotel', 'hotel_prometheus', 'orion_basrelief', 'khinkali_house', 'magniti_hotel', 'nikala_hotel'].includes(fid)
  ) {
    return 'hotel';
  }
  if (
    explicit === 'transit' ||
    explicit === 'commercial' ||
    key.startsWith('bazaar_') ||
    [
      'tskaltubo_market_hall',
      'market_plaza_strip',
      'busstation_butano',
      'nikora',
      'silknet_white',
      'clean_house',
      'market_sesili',
      'terracotta_fin_hall',
      'old_univermag',
    ].includes(key) ||
    name.includes('market') ||
    name.includes('bazaar') ||
    name.includes('bus station')
  ) {
    return 'bazaar';
  }
  if (explicit === 'church' || name.includes('church') || key.includes('church')) return 'church';
  if (
    explicit === 'civic' ||
    explicit === 'museum' ||
    ['brutalist_breeze', 'brick_neoclassical', 'public_school_avaliani', 'sports_centre', 'community_centre'].includes(key) ||
    fid === 'brick_neoclassical'
  ) {
    return 'civic';
  }
  return 'building';
}

const FEATURED_POI_KINDS = new Set([
  'fountain',
  'spring',
  'suspension_bridge',
  'bridge',
  'square',
  'memorial',
  'monument',
  'artwork',
  'statue',
  'sculpture',
  'relief',
  'bust',
  'wayside_cross',
  'winery',
]);

function categoryDisplayLabel(cat) {
  switch (cat) {
    case 'bathhouse': return 'Bathhouse / Fountain';
    case 'sanatorium': return 'Sanatorium';
    case 'hotel': return 'Hotel / Dining';
    case 'bazaar': return 'Market / Shop / Transit';
    case 'church': return 'Church';
    case 'civic': return 'Civic / Architecture';
    case 'park': return 'Square / Gates';
    case 'poi': return 'Landmark';
    default: return 'Building';
  }
}

/* ==========================================================================
   Main Class: TopDownTskaltuboMap
   ========================================================================== */

export class TopDownTskaltuboMap {
  constructor(options = {}) {
    this.worldData = options.worldData || {};
    this.terrain = options.terrain || null;
    this.landmarksByKey = options.landmarksByKey || {};
    this.onTeleport = options.onTeleport || null;
    this.onOpen = options.onOpen || null;
    this.onClose = options.onClose || null;
    this.onSwitchToAerial = options.onSwitchToAerial || null;
    this.getPlayerState = options.getPlayerState || null;
    this.minimapContainer = options.minimapContainer || document.body;
    this.overlayContainer = options.overlayContainer || document.body;
    this.bindKeyboard = Boolean(options.bindKeyboard);

    this.origin = normalizeOrigin(this.worldData.origin);
    this.dem = this.worldData.dem || null;

    // Determine exact playable micro-zone bounds from worldData.bounds (fallback to dem)
    this.bounds = this._computeWorldBounds();

    // Preprocess geometry for fast rendering & exact hit-testing
    this.areas = this._prepareAreas();
    this.waterways = this._prepareWaterways();
    this.roads = this._prepareRoads();
    this.buildings = this._prepareBuildings();
    this.pois = this._preparePois();
    this.trees = Array.isArray(this.worldData.trees) ? this.worldData.trees : [];
    this.landmarksList = this._buildLandmarksDirectory();

    // Precompute DEM relief image & marching-squares contours
    this.minElev = this.dem?.minElev ?? 93;
    this.maxElev = this.dem?.maxElev ?? 145;
    this.elevCanvas = null;
    this.contours = [];
    this._buildElevationVisuals();

    // Player state & live trail
    this.player = { x: 102, z: 240, heading: Math.PI, speedKmh: 0 };
    this.trail = [];
    this._lastTrailX = null;
    this._lastTrailZ = null;

    // Minimap state (crisp micro-zone scale ~215m across 228px)
    this.minimapVisible = true;
    this.minimapRotate = false; // false = North-Up, true = Heading-Up
    this.minimapPxPerMeter = 1.05;
    this._miniDirty = true;

    // Full-screen map state
    this.fullOpen = false;
    this.layerMode = 'vector'; // 'vector' | 'osm' | 'satellite'
    this.vectorOpacity = 0.68; // opacity of vector overlay when OSM/Satellite is active
    this.showContours = true;
    this.sidebarCollapsed = false;
    this.sidebarFilter = 'all';
    this.sidebarQuery = '';

    // Camera for full-screen map (north-up exact projection)
    this.viewX = (this.bounds.xMin + this.bounds.xMax) * 0.5;
    this.viewZ = (this.bounds.zNorth + this.bounds.zSouth) * 0.5;
    this.pxPerMeter = 1.15;
    this.minPxPerMeter = 0.38;
    this.maxPxPerMeter = 14.0;

    // Pointer interaction state
    this._isDragging = false;
    this._dragMoved = false;
    this._dragStartX = 0;
    this._dragStartY = 0;
    this._lastPtrX = 0;
    this._lastPtrY = 0;
    this._activePointers = new Map();
    this._pinchDist = 0;

    // Hover & highlight state
    this.hoveredBuilding = null;
    this.hoveredPoi = null;
    this.hoveredRoad = null;
    this.hoveredWorld = null;
    this.highlightedLandmarkId = null;

    // Slippy tile cache (LRU Map: key -> { img, status: 'loading'|'ok'|'err', z, tx, ty })
    this.tileCache = new Map();
    this.maxCachedTiles = 260;

    // Animation / throttled redraw
    this._fullRaf = 0;
    this._miniRaf = 0;
    this._needsFullRender = false;
    this._needsMiniRender = true;
    this._destroyed = false;

    // Build DOM & wire events
    this._buildMinimapDOM();
    this._buildFullScreenDOM();
    this._bindEvents();
    this._renderSidebarList();
    this._fitCoreBounds();
    this._scheduleMiniRender();
  }

  /* ========================================================================
     Data Normalization & Spatial Preprocessing
     ======================================================================== */

  _computeWorldBounds() {
    const b = this.worldData.bounds;
    if (
      b &&
      typeof b.xMin === 'number' &&
      typeof b.xMax === 'number' &&
      typeof b.zNorth === 'number' &&
      typeof b.zSouth === 'number'
    ) {
      return {
        xMin: b.xMin,
        xMax: b.xMax,
        zNorth: b.zNorth,
        zSouth: b.zSouth,
      };
    }
    if (b && typeof b.minLat === 'number') {
      const nw = latLonToWorld(b.maxLat, b.minLon, this.origin);
      const se = latLonToWorld(b.minLat, b.maxLon, this.origin);
      return { xMin: nw.x, xMax: se.x, zNorth: nw.z, zSouth: se.z };
    }
    if (this.dem) {
      return {
        xMin: this.dem.xMin,
        xMax: this.dem.xMax,
        zNorth: this.dem.zNorth,
        zSouth: this.dem.zSouth,
      };
    }
    return { xMin: -804, xMax: 804, zNorth: -722, zSouth: 722 };
  }

  /** Accepts BOTH flat numeric rings [x0, z0, x1, z1, ...] and nested [[x, z, ...], ...]. */
  _extractRing2D(rawPts) {
    if (!Array.isArray(rawPts) || rawPts.length < 2) return [];
    if (typeof rawPts[0] === 'number') {
      const count = Math.floor(rawPts.length / 2);
      const out = new Array(count);
      for (let i = 0; i < count; i++) {
        out[i] = [rawPts[i * 2], rawPts[i * 2 + 1]];
      }
      return out;
    }
    const out = new Array(rawPts.length);
    for (let i = 0; i < rawPts.length; i++) {
      const p = rawPts[i];
      out[i] = [p[0], p[1]];
    }
    return out;
  }

  _prepareAreas() {
    const raw = this.worldData.areas || [];
    const order = {
      forest: 1,
      wood: 1,
      park: 2,
      garden: 3,
      grass: 3,
      meadow: 3,
      pitch: 4,
      plaza: 4,
      square: 4,
      water: 5,
      pond: 5,
      lake: 5,
      pool: 5,
      basin: 6,
      fountain_basin: 6,
    };
    const out = [];
    for (let i = 0; i < raw.length; i++) {
      const a = raw[i];
      const pts = this._extractRing2D(a.pts);
      if (pts.length < 3) continue;
      const holes = Array.isArray(a.holes)
        ? a.holes.map((h) => this._extractRing2D(h)).filter((h) => h.length >= 3)
        : [];
      const kind = (a.kind || a.type || a.landuse || a.leisure || a.natural || 'park').toLowerCase();
      const bounds = computeRingBounds(pts);
      out.push({
        ...a,
        kind,
        pts,
        holes,
        bounds,
        rank: order[kind] ?? 2,
      });
    }
    out.sort((a, b) => a.rank - b.rank);
    return out;
  }

  _prepareWaterways() {
    const raw = this.worldData.waterways || [];
    const out = [];
    for (let i = 0; i < raw.length; i++) {
      const w = raw[i];
      const pts = this._extractRing2D(w.pts);
      if (pts.length < 2) continue;
      out.push({
        ...w,
        pts,
        widthM: w.widthM || w.width || (w.kind === 'river' ? 9 : 4.5),
        culvert: Boolean(w.culvert),
        bounds: computeRingBounds(pts),
      });
    }
    return out;
  }

  _prepareRoads() {
    const raw = this.worldData.roads || [];
    const out = [];
    for (let i = 0; i < raw.length; i++) {
      const r = raw[i];
      const pts = this._extractRing2D(r.pts);
      if (pts.length < 2) continue;
      out.push({
        ...r,
        pts,
        widthM: defaultRoadWidthM(r),
        rank: roadHierarchyRank(r),
        hw: r.hw || r.highway || r.kind || 'path',
        nameEn: r.nameEn || r.name || '',
        nameKa: r.nameKa || '',
        bounds: computeRingBounds(pts),
      });
    }
    out.sort((a, b) => a.rank - b.rank);
    return out;
  }

  _prepareBuildings() {
    const raw = this.worldData.buildings || [];
    const out = [];
    for (let idx = 0; idx < raw.length; idx++) {
      const b = raw[idx];
      const pts = this._extractRing2D(b.pts);
      if (pts.length < 3) continue;
      const holes = Array.isArray(b.holes)
        ? b.holes.map((h) => this._extractRing2D(h)).filter((h) => h.length >= 3)
        : [];
      const bounds = computeRingBounds(pts);
      const cx = typeof b.cx === 'number' ? b.cx : bounds.cx;
      const cz = typeof b.cz === 'number' ? b.cz : bounds.cz;
      const landmarkKey = b.lm || b.landmarkKey || b.key || null;
      const category = classifyBuildingCategory(b);
      const groundAvg =
        typeof b.groundAvg === 'number'
          ? b.groundAvg
          : typeof b.groundElev === 'number'
            ? b.groundElev
            : this.getRealElevation(cx, cz);
      const groundMin = typeof b.groundMin === 'number' ? b.groundMin : groundAvg;
      const groundMax = typeof b.groundMax === 'number' ? b.groundMax : groundAvg;
      const levels = b.lvl || b.levels || null;
      const heightM =
        typeof b.heightM === 'number'
          ? b.heightM
          : typeof b.height === 'number'
            ? b.height
            : (levels || 2) * 3.4;
      const roofTopElev =
        typeof b.roofTopElev === 'number' ? b.roofTopElev : groundAvg + heightM;

      out.push({
        ...b,
        _idx: idx,
        pts,
        holes,
        bounds,
        cx,
        cz,
        landmarkKey,
        category,
        isLandmark: Boolean(landmarkKey || b.isLandmark || (b.nameEn && category !== 'building')),
        nameEn: b.nameEn || b.name || '',
        nameKa: b.nameKa || '',
        groundAvg,
        groundMin,
        groundMax,
        heightM,
        roofTopElev,
        levels,
        abandoned: Boolean(b.ab),
        roofStyle: b.roofStyle || '',
        frontEdge: b.frontEdge || null,
      });
    }
    return out;
  }

  _preparePois() {
    const rawPois = [
      ...(this.worldData.pois || []),
      ...(this.worldData.fountains || []).map((f) => ({ ...f, kind: f.kind || 'fountain' })),
      ...(this.worldData.bridges || []).map((br) => ({ ...br, kind: br.kind || 'bridge' })),
    ];
    const seen = new Set();
    const out = [];
    for (const p of rawPois) {
      const x = typeof p.x === 'number' ? p.x : p.cx;
      const z = typeof p.z === 'number' ? p.z : p.cz;
      if (typeof x !== 'number' || typeof z !== 'number') continue;
      const kind = (p.kind || p.category || p.type || 'poi').toLowerCase();
      const nameEn = p.nameEn || p.name || '';
      const dedupeKey = `${nameEn || kind}:${Math.round(x / 3)}:${Math.round(z / 3)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const elev =
        typeof p.elev === 'number'
          ? p.elev
          : typeof p.groundElev === 'number'
            ? p.groundElev
            : this.getRealElevation(x, z);
      out.push({
        ...p,
        x,
        z,
        elev,
        nameEn: nameEn || kind.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
        nameKa: p.nameKa || '',
        kind,
        hasRealName: Boolean(nameEn),
        featured: FEATURED_POI_KINDS.has(kind),
      });
    }
    return out;
  }

  _buildLandmarksDirectory() {
    const items = [];
    const seenKeys = new Set();
    const bldgByKey = new Map();
    for (const b of this.buildings) {
      if (b.landmarkKey) bldgByKey.set(b.landmarkKey, b);
    }
    const mf = this.worldData.microFeatures || {};

    // Curated route order across the verified Street View micro-zone
    const curatedSpecs = [
      { kind: 'bldg', key: 'magnolia', label: 'Restaurant Magnolia', cat: 'hotel', rank: 1 },
      { kind: 'bldg', key: 'park_hotel', label: 'Park Hotel Tskaltubo', cat: 'hotel', rank: 2 },
      { kind: 'micro', key: 'parkGates', label: 'Central Park Monumental Gates', cat: 'park', rank: 1 },
      { kind: 'micro', key: 'roundabout', label: 'Shota Rustaveli Roundabout', cat: 'park', rank: 1 },
      { kind: 'bldg', key: 'brutalist_breeze', label: 'Brutalist Breeze-Block Building', cat: 'civic', rank: 2 },
      { kind: 'bldg', key: 'brick_neoclassical', label: 'Red-Brick & Limestone Neoclassical Row', cat: 'civic', rank: 2 },
      { kind: 'bldg', key: 'orion_basrelief', label: 'Orion Bas-Relief Hall', cat: 'hotel', rank: 2 },
      { kind: 'bldg', key: 'hotel_prometheus', label: 'Hotel Prometheus', cat: 'hotel', rank: 1 },
      { kind: 'bldg', key: 'terracotta_fin_hall', label: 'Terracotta-Fin HOTEL Hall', cat: 'bazaar', rank: 1 },
      { kind: 'bldg', key: 'old_univermag', label: 'Old Univermag', cat: 'bazaar', rank: 2 },
      { kind: 'bldg', key: 'sanatorium_miner', label: 'Sanatorium Miner (Shakhtiori)', cat: 'sanatorium', rank: 1 },
      { kind: 'micro', key: 'minerFountain', label: 'Miner Basalt Fountain', cat: 'bathhouse', rank: 2 },
      { kind: 'bldg', key: 'hotel_tbilisi', label: 'Hotel Tbilisi', cat: 'sanatorium', rank: 1 },
      { kind: 'bldg', key: 'khinkali_house', label: 'Khinkali House+ & Dental Clinic', cat: 'hotel', rank: 2 },
      { kind: 'bldg', key: 'central_hotel_migel', label: 'Central Hotel & Cafe Migel', cat: 'hotel', rank: 2 },
      { kind: 'bldg', key: 'nikora', label: 'Nikora Supermarket', cat: 'bazaar', rank: 2 },
      { kind: 'bldg', key: 'silknet_white', label: 'Silknet, Impex & Hotel Imereti', cat: 'bazaar', rank: 2 },
      { kind: 'bldg', key: 'clean_house', label: 'Clean House & Fast-Food Corner', cat: 'bazaar', rank: 3 },
      { kind: 'bldg', key: 'magniti_hotel', label: 'Magniti Market & Hotel Terrace', cat: 'hotel', rank: 2 },
      { kind: 'bldg', key: 'public_school_avaliani', label: 'Public & Art School (Avaliani)', cat: 'civic', rank: 3 },
      { kind: 'bldg', key: 'bank_of_georgia_sesili', label: 'Bank of Georgia & Market "Sesili"', cat: 'bazaar', rank: 2 },
      { kind: 'micro', key: 'imeretiSquare', label: 'Imereti Square', cat: 'park', rank: 2 },
      { kind: 'bldg', key: 'credo_bank_imereti', label: 'Credo Bank (Imereti Sq)', cat: 'bazaar', rank: 3 },
      { kind: 'bldg', key: 'nikala_hotel', label: 'Nikala Hotel', cat: 'hotel', rank: 3 },
      { kind: 'bldg', key: 'tskaltubo_market_hall', label: 'Tskaltubo Market Arched Hall', cat: 'bazaar', rank: 1 },
      { kind: 'bldg', key: 'market_plaza_strip', label: 'Market Plaza (Ori Nabiji & PSP)', cat: 'bazaar', rank: 2 },
      { kind: 'bldg', key: 'bazaar_hall_west', label: 'Bazaar 2-Story Gallery West', cat: 'bazaar', rank: 2 },
      { kind: 'bldg', key: 'bazaar_beer_gallery', label: 'Pastry House "Aphrodite" & Beer', cat: 'bazaar', rank: 3 },
      { kind: 'bldg', key: 'bazaar_merlin_salon', label: 'Beauty Salon "Merlin"', cat: 'bazaar', rank: 3 },
      { kind: 'bldg', key: 'bazaar_gifts_magenta', label: 'Bazaar Gifts & Toys', cat: 'bazaar', rank: 3 },
      { kind: 'bldg', key: 'busstation_butano', label: 'Bus Station LLC "BUTANO"', cat: 'bazaar', rank: 1 },
    ];

    let orderIdx = 0;
    for (const spec of curatedSpecs) {
      if (spec.kind === 'bldg') {
        const b = bldgByKey.get(spec.key);
        if (!b) continue;
        seenKeys.add(spec.key);
        const approach = this._computeSafeApproachForBuilding(b);
        items.push({
          id: spec.key,
          nameEn: spec.label || b.nameEn,
          nameKa: b.nameKa || '',
          category: spec.cat || b.category,
          x: b.cx,
          z: b.cz,
          teleportX: approach.x,
          teleportZ: approach.z,
          groundAvg: b.groundAvg,
          heightM: b.heightM,
          roofTopElev: b.roofTopElev,
          building: b,
          rank: spec.rank,
          order: orderIdx++,
        });
      } else if (spec.kind === 'micro') {
        const feat = mf[spec.key];
        if (!feat || typeof feat.x !== 'number' || typeof feat.z !== 'number') continue;
        const id = `micro_${spec.key}`;
        seenKeys.add(id);
        // Offset slightly outside roundabout island or fountain basin so bike drops onto clear pavement
        let tx = feat.x;
        let tz = feat.z;
        if (spec.key === 'roundabout') {
          tx = feat.x + (feat.outerRadius || 22) * 0.95;
          tz = feat.z - 8;
        } else if (spec.key === 'minerFountain') {
          tx = feat.x;
          tz = feat.z + (feat.depthM || 16) * 0.65;
        }
        items.push({
          id,
          nameEn: spec.label || feat.nameEn || spec.key,
          nameKa: feat.nameKa || '',
          category: spec.cat || 'park',
          x: feat.x,
          z: feat.z,
          teleportX: tx,
          teleportZ: tz,
          groundAvg: feat.elev ?? this.getRealElevation(feat.x, feat.z),
          heightM: null,
          roofTopElev: null,
          microFeature: feat,
          rank: spec.rank,
          order: orderIdx++,
        });
      }
    }

    // Include remaining notable perimeter sanatoriums/church inside the micro-zone bbox (if present)
    const extraKeys = ['church_transfiguration', 'iveria', 'geolog', 'gelati'];
    for (const k of extraKeys) {
      if (seenKeys.has(k)) continue;
      const b = bldgByKey.get(k);
      if (!b) continue;
      seenKeys.add(k);
      const approach = this._computeSafeApproachForBuilding(b);
      items.push({
        id: k,
        nameEn: b.nameEn,
        nameKa: b.nameKa || '',
        category: b.category,
        x: b.cx,
        z: b.cz,
        teleportX: approach.x,
        teleportZ: approach.z,
        groundAvg: b.groundAvg,
        heightM: b.heightM,
        roofTopElev: b.roofTopElev,
        building: b,
        rank: 4,
        order: orderIdx++,
      });
    }

    return items;
  }

  _computeSafeApproachForBuilding(b) {
    // Prefer real OSM road-facing frontEdge pushed 7m outward along outward normal
    if (b.frontEdge && typeof b.frontEdge.x === 'number' && typeof b.frontEdge.nx === 'number') {
      const tx = b.frontEdge.x + b.frontEdge.nx * 7.5;
      const tz = b.frontEdge.z + b.frontEdge.nz * 7.5;
      if (!pointInPolygonWithHoles(tx, tz, b.pts, b.holes)) {
        return { x: tx, z: tz };
      }
      const tx2 = b.frontEdge.x - b.frontEdge.nx * 7.5;
      const tz2 = b.frontEdge.z - b.frontEdge.nz * 7.5;
      if (!pointInPolygonWithHoles(tx2, tz2, b.pts, b.holes)) {
        return { x: tx2, z: tz2 };
      }
    }
    // Fallback: step outside bounding box toward nearest road or origin
    const rx = (b.bounds.maxX - b.bounds.minX) * 0.5 + 7;
    const rz = (b.bounds.maxZ - b.bounds.minZ) * 0.5 + 7;
    const angle = Math.atan2(-b.cz, -b.cx);
    return {
      x: b.cx + Math.cos(angle) * rx,
      z: b.cz + Math.sin(angle) * rz,
    };
  }

  /* ========================================================================
     DEM Sampling, Hypsometric Relief Raster & Marching-Squares Contours
     ======================================================================== */

  /** Returns real ground elevation in meters ASL at world (x, z). */
  getRealElevation(x, z) {
    if (this.terrain && typeof this.terrain.getRealElevation === 'function') {
      return this.terrain.getRealElevation(x, z);
    }
    const dem = this.dem;
    if (!dem || !dem.grid || !dem.nx || !dem.nz) return 96.0;

    const u =
      Math.max(0, Math.min(1, (x - dem.xMin) / (dem.xMax - dem.xMin || 1))) *
      (dem.nx - 1);
    // Support both south-to-north (iz=0 at zSouth, existing convention) and north-to-south if marked
    const northFirst = dem.rowOrder === 'north_to_south' || dem.zOrder === 'north_to_south';
    const vNorm = northFirst
      ? (z - dem.zNorth) / (dem.zSouth - dem.zNorth || 1)
      : (dem.zSouth - z) / (dem.zSouth - dem.zNorth || 1);
    const v = Math.max(0, Math.min(1, vNorm)) * (dem.nz - 1);

    const ix0 = Math.floor(u);
    const iz0 = Math.floor(v);
    const ix1 = Math.min(ix0 + 1, dem.nx - 1);
    const iz1 = Math.min(iz0 + 1, dem.nz - 1);
    const fx = u - ix0;
    const fz = v - iz0;

    const h00 = dem.grid[iz0 * dem.nx + ix0];
    const h10 = dem.grid[iz0 * dem.nx + ix1];
    const h01 = dem.grid[iz1 * dem.nx + ix0];
    const h11 = dem.grid[iz1 * dem.nx + ix1];

    const h0 = h00 + (h10 - h00) * fx;
    const h1 = h01 + (h11 - h01) * fx;
    return h0 + (h1 - h0) * fz;
  }

  _buildElevationVisuals() {
    const dem = this.dem;
    if (!dem || !dem.grid || dem.grid.length === 0) return;

    let minE = Infinity;
    let maxE = -Infinity;
    for (let i = 0; i < dem.grid.length; i++) {
      const e = dem.grid[i];
      if (e < minE) minE = e;
      if (e > maxE) maxE = e;
    }
    this.minElev = minE;
    this.maxElev = Math.max(minE + 1, maxE);

    // 1. Pre-render smooth shaded relief offscreen canvas covering DEM bounds
    const W = 256;
    const H = 256;
    const off = document.createElement('canvas');
    off.width = W;
    off.height = H;
    const ctx = off.getContext('2d');
    const imgData = ctx.createImageData(W, H);
    const data = imgData.data;

    const spanX = dem.xMax - dem.xMin;
    const spanZ = dem.zSouth - dem.zNorth;
    const epsX = spanX / W;
    const epsZ = spanZ / H;
    const range = this.maxElev - this.minElev;

    for (let py = 0; py < H; py++) {
      const wz = dem.zNorth + ((py + 0.5) / H) * spanZ;
      for (let px = 0; px < W; px++) {
        const wx = dem.xMin + ((px + 0.5) / W) * spanX;
        const e = this.getRealElevation(wx, wz);
        const eL = this.getRealElevation(wx - epsX, wz);
        const eR = this.getRealElevation(wx + epsX, wz);
        const eN = this.getRealElevation(wx, wz - epsZ);
        const eS = this.getRealElevation(wx, wz + epsZ);

        // Hillshade from NW light source
        const dzdx = (eR - eL) / (2 * epsX);
        const dzdz = (eS - eN) / (2 * epsZ);
        const nx = -dzdx * 2.2;
        const nz = -dzdz * 2.2;
        const ny = 1.0;
        const invLen = 1 / Math.hypot(nx, ny, nz);
        const dot = (nx * -0.58 + ny * 0.62 + nz * -0.52) * invLen;
        const shade = 0.72 + Math.max(0, Math.min(1, dot)) * 0.44;

        const t = (e - this.minElev) / range;
        const rgb = hypsometricColor(t);
        const idx = (py * W + px) * 4;
        data[idx] = Math.max(0, Math.min(255, Math.round(rgb[0] * shade)));
        data[idx + 1] = Math.max(0, Math.min(255, Math.round(rgb[1] * shade)));
        data[idx + 2] = Math.max(0, Math.min(255, Math.round(rgb[2] * shade)));
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(imgData, 0, 0);
    this.elevCanvas = off;

    // 2. Extract crisp Marching-Squares vector contour segments every 5m ASL
    const cols = 76;
    const rows = 76;
    const vals = new Float32Array((cols + 1) * (rows + 1));
    for (let r = 0; r <= rows; r++) {
      const wz = dem.zNorth + (r / rows) * spanZ;
      for (let c = 0; c <= cols; c++) {
        const wx = dem.xMin + (c / cols) * spanX;
        vals[r * (cols + 1) + c] = this.getRealElevation(wx, wz);
      }
    }

    const step = 5; // 5m contour interval
    const firstLevel = Math.ceil(this.minElev / step) * step;
    const contours = [];

    for (let level = firstLevel; level <= this.maxElev; level += step) {
      const segs = [];
      for (let r = 0; r < rows; r++) {
        const z0 = dem.zNorth + (r / rows) * spanZ;
        const z1 = dem.zNorth + ((r + 1) / rows) * spanZ;
        for (let c = 0; c < cols; c++) {
          const x0 = dem.xMin + (c / cols) * spanX;
          const x1 = dem.xMin + ((c + 1) / cols) * spanX;

          const vTL = vals[r * (cols + 1) + c];
          const vTR = vals[r * (cols + 1) + c + 1];
          const vBR = vals[(r + 1) * (cols + 1) + c + 1];
          const vBL = vals[(r + 1) * (cols + 1) + c];

          const mask =
            (vTL >= level ? 8 : 0) |
            (vTR >= level ? 4 : 0) |
            (vBR >= level ? 2 : 0) |
            (vBL >= level ? 1 : 0);
          if (mask === 0 || mask === 15) continue;

          const interp = (va, vb) => {
            const d = vb - va;
            return Math.abs(d) < 1e-6 ? 0.5 : (level - va) / d;
          };

          const top = () => [x0 + interp(vTL, vTR) * (x1 - x0), z0];
          const right = () => [x1, z0 + interp(vTR, vBR) * (z1 - z0)];
          const bottom = () => [x0 + interp(vBL, vBR) * (x1 - x0), z1];
          const left = () => [x0, z0 + interp(vTL, vBL) * (z1 - z0)];

          const pushSeg = (pA, pB) => segs.push(pA[0], pA[1], pB[0], pB[1]);

          switch (mask) {
            case 1:
            case 14:
              pushSeg(left(), bottom());
              break;
            case 2:
            case 13:
              pushSeg(bottom(), right());
              break;
            case 3:
            case 12:
              pushSeg(left(), right());
              break;
            case 4:
            case 11:
              pushSeg(top(), right());
              break;
            case 5:
              pushSeg(left(), top());
              pushSeg(bottom(), right());
              break;
            case 6:
            case 9:
              pushSeg(top(), bottom());
              break;
            case 7:
            case 8:
              pushSeg(left(), top());
              break;
            case 10:
              pushSeg(top(), right());
              pushSeg(left(), bottom());
              break;
          }
        }
      }
      if (segs.length > 0) {
        contours.push({
          level,
          major: level % 10 === 0,
          segs: new Float32Array(segs),
        });
      }
    }
    this.contours = contours;
  }

  /* ========================================================================
     DOM Construction (Live Corner Minimap + Full-Screen Exact Map)
     ======================================================================== */

  _buildMinimapDOM() {
    const wrap = document.createElement('div');
    wrap.className = 'tdm-minimap-wrap';
    wrap.setAttribute('aria-label', 'Live Tskaltubo Minimap');

    wrap.innerHTML = `
      <canvas class="tdm-minimap-canvas" title="Click to open Full-Screen Exact 1:1 Tskaltubo Map (M)"></canvas>
      <div class="tdm-mini-topbar">
        <button type="button" class="tdm-mini-btn" data-action="rotate" title="Toggle North-Up / Heading-Up">
          <span class="tdm-mini-compass-icon">▲</span>
          <span class="tdm-mini-orient-lbl">N</span>
        </button>
        <button type="button" class="tdm-mini-btn" data-action="expand" title="Open Full-Screen Exact Map (M)">
          ⤢ Map
        </button>
      </div>
      <div class="tdm-mini-bottombar">
        <div class="tdm-mini-meta">
          <span class="tdm-mini-elev">96.0 m ASL</span>
          <span class="tdm-mini-scale">
            <span class="tdm-mini-scale-bar" style="width:42px"></span>
            <span class="tdm-mini-scale-lbl">50 m</span>
          </span>
        </div>
        <div class="tdm-mini-zoom-group">
          <button type="button" class="tdm-mini-btn" data-action="zoom-out" title="Zoom Out">−</button>
          <button type="button" class="tdm-mini-btn" data-action="zoom-in" title="Zoom In">+</button>
        </div>
      </div>
    `;

    this.minimapContainer.appendChild(wrap);
    this.miniWrap = wrap;
    this.miniCanvas = wrap.querySelector('.tdm-minimap-canvas');
    this.miniCtx = this.miniCanvas.getContext('2d');
    this.miniCompassIcon = wrap.querySelector('.tdm-mini-compass-icon');
    this.miniOrientLbl = wrap.querySelector('.tdm-mini-orient-lbl');
    this.miniRotateBtn = wrap.querySelector('[data-action="rotate"]');
    this.miniElevEl = wrap.querySelector('.tdm-mini-elev');
    this.miniScaleBar = wrap.querySelector('.tdm-mini-scale-bar');
    this.miniScaleLbl = wrap.querySelector('.tdm-mini-scale-lbl');

    this._resizeMinimapCanvas();
  }

  _buildFullScreenDOM() {
    const root = document.createElement('div');
    root.className = 'tdm-fullscreen tdm-hidden';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', 'Exact 1:1 Top-Down Map of Tskaltubo');

    const minStr = `${Math.round(this.minElev)}m`;
    const maxStr = `${Math.round(this.maxElev)}m ASL`;

    root.innerHTML = `
      <header class="tdm-toolbar">
        <div class="tdm-brand">
          <div class="tdm-brand-mark">1:1</div>
          <div class="tdm-brand-text">
            <span class="tdm-brand-eyebrow">EXACT GEODETIC MAP · WGS84 · TRUE m ASL</span>
            <span class="tdm-brand-title">
              Tskaltubo Top-Down Map
              <span class="tdm-brand-ka">წყალტუბო</span>
            </span>
          </div>
        </div>

        <div class="tdm-layer-bar">
          <div class="tdm-segmented" role="tablist" aria-label="Map Layer">
            <button type="button" class="tdm-seg-btn active" data-layer="vector">Vector + Elevation</button>
            <button type="button" class="tdm-seg-btn" data-layer="osm">OSM Map Overlay</button>
            <button type="button" class="tdm-seg-btn" data-layer="satellite">Satellite Overlay</button>
          </div>
          <label class="tdm-opacity-wrap tdm-dim" title="Adjust 3D World Vector Footprint Opacity over Map/Satellite">
            <span>Footprints</span>
            <input type="range" class="tdm-opacity-slider" min="0" max="100" value="68" />
            <span class="tdm-opacity-val">68%</span>
          </label>
        </div>

        <div class="tdm-actions">
          <button type="button" class="tdm-btn tdm-btn-accent" data-action="aerial" title="Switch to 3D Aerial Orbit View">
            3D Aerial View
          </button>
          <button type="button" class="tdm-btn" data-action="center-bike" title="Center on Bicycle">
            ⌖ Bike
          </button>
          <button type="button" class="tdm-btn tdm-btn-primary" data-action="close" title="Resume Ride (M / Esc)">
            Resume Ride
          </button>
        </div>
      </header>

      <div class="tdm-body">
        <aside class="tdm-sidebar">
          <div class="tdm-sidebar-head">
            <div class="tdm-sidebar-title-row">
              <span class="tdm-sidebar-title">Micro-Zone Landmarks</span>
              <span class="tdm-sidebar-count">0 places</span>
            </div>
            <input type="search" class="tdm-search-input" placeholder="Search Magnolia, Miner, Avaliani, Market…" />
            <div class="tdm-filter-pills">
              <button type="button" class="tdm-pill active" data-cat="all">All</button>
              <button type="button" class="tdm-pill" data-cat="sanatorium">Sanatoriums</button>
              <button type="button" class="tdm-pill" data-cat="hotel">Hotels &amp; Dining</button>
              <button type="button" class="tdm-pill" data-cat="bazaar">Bazaar &amp; Shops</button>
              <button type="button" class="tdm-pill" data-cat="park">Plazas &amp; Civic</button>
            </div>
          </div>
          <div class="tdm-landmark-list"></div>
        </aside>

        <div class="tdm-stage">
          <canvas class="tdm-full-canvas"></canvas>

          <button type="button" class="tdm-sidebar-toggle" data-action="toggle-sidebar" title="Toggle Landmarks Sidebar">
            ☰ Landmarks
          </button>

          <div class="tdm-stage-hint">
            Drag to pan · Scroll to zoom · Hover to inspect altitude &amp; height · Click anywhere to teleport
          </div>

          <div class="tdm-bottom-left">
            <div class="tdm-elev-legend">
              <span>${minStr}</span>
              <span class="tdm-elev-ramp"></span>
              <span>${maxStr}</span>
              <span style="opacity:0.55">· 5m contours</span>
            </div>
            <div class="tdm-cursor-bar">
              <span class="tdm-cursor-gps">42.32850°N, 42.59960°E</span>
              <span class="tdm-cursor-alt">105.0 m ASL</span>
              <span class="tdm-cursor-xz">X 0.0m · Z 0.0m</span>
            </div>
          </div>

          <div class="tdm-map-controls">
            <div class="tdm-ctrl-stack">
              <button type="button" class="tdm-ctrl-btn" data-action="zoom-in" title="Zoom In">+</button>
              <button type="button" class="tdm-ctrl-btn" data-action="zoom-out" title="Zoom Out">−</button>
              <button type="button" class="tdm-ctrl-btn" data-action="fit-core" title="Fit Entire Tskaltubo Core">⊡</button>
              <button type="button" class="tdm-ctrl-btn active" data-action="toggle-contours" title="Toggle 5m Elevation Contours">≈</button>
            </div>
            <div class="tdm-scale-attribution">
              <span class="tdm-scale-graphic">
                <span class="tdm-scale-line" style="width:64px"></span>
                <span class="tdm-scale-label">100 m</span>
              </span>
              <span class="tdm-attribution">OSM + Real DEM</span>
            </div>
          </div>

          <div class="tdm-inspector tdm-hidden"></div>
        </div>
      </div>
    `;

    this.overlayContainer.appendChild(root);
    this.fullRoot = root;
    this.fullStage = root.querySelector('.tdm-stage');
    this.fullCanvas = root.querySelector('.tdm-full-canvas');
    this.fullCtx = this.fullCanvas.getContext('2d');
    this.sidebarEl = root.querySelector('.tdm-sidebar');
    this.landmarkListEl = root.querySelector('.tdm-landmark-list');
    this.sidebarCountEl = root.querySelector('.tdm-sidebar-count');
    this.searchInputEl = root.querySelector('.tdm-search-input');
    this.opacityWrapEl = root.querySelector('.tdm-opacity-wrap');
    this.opacitySliderEl = root.querySelector('.tdm-opacity-slider');
    this.opacityValEl = root.querySelector('.tdm-opacity-val');
    this.aerialBtnEl = root.querySelector('[data-action="aerial"]');
    this.contourBtnEl = root.querySelector('[data-action="toggle-contours"]');
    this.inspectorEl = root.querySelector('.tdm-inspector');
    this.cursorGpsEl = root.querySelector('.tdm-cursor-gps');
    this.cursorAltEl = root.querySelector('.tdm-cursor-alt');
    this.cursorXzEl = root.querySelector('.tdm-cursor-xz');
    this.elevLegendEl = root.querySelector('.tdm-elev-legend');
    this.scaleLineEl = root.querySelector('.tdm-scale-line');
    this.scaleLabelEl = root.querySelector('.tdm-scale-label');
    this.attributionEl = root.querySelector('.tdm-attribution');

    if (!this.onSwitchToAerial) {
      this.aerialBtnEl.style.display = 'none';
    }
  }

  /* ========================================================================
     Event Binding
     ======================================================================== */

  _bindEvents() {
    this._onWindowResize = () => {
      this._resizeMinimapCanvas();
      if (this.fullOpen) {
        this._resizeFullCanvas();
        this._scheduleFullRender();
      }
      this._scheduleMiniRender();
    };
    window.addEventListener('resize', this._onWindowResize);

    // Minimap controls
    this.miniCanvas.addEventListener('click', () => {
      this.open();
    });
    this.miniWrap.querySelector('[data-action="expand"]').addEventListener('click', (e) => {
      e.stopPropagation();
      this.open();
    });
    this.miniRotateBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.minimapRotate = !this.minimapRotate;
      this.miniRotateBtn.classList.toggle('active', this.minimapRotate);
      this.miniOrientLbl.textContent = this.minimapRotate ? 'HDG' : 'N';
      this._scheduleMiniRender();
    });
    this.miniWrap.querySelector('[data-action="zoom-in"]').addEventListener('click', (e) => {
      e.stopPropagation();
      this.minimapPxPerMeter = Math.min(2.6, this.minimapPxPerMeter * 1.32);
      this._scheduleMiniRender();
    });
    this.miniWrap.querySelector('[data-action="zoom-out"]').addEventListener('click', (e) => {
      e.stopPropagation();
      this.minimapPxPerMeter = Math.max(0.28, this.minimapPxPerMeter / 1.32);
      this._scheduleMiniRender();
    });

    // Full-screen toolbar
    this.fullRoot.querySelectorAll('.tdm-seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setLayer(btn.dataset.layer);
      });
    });

    this.opacitySliderEl.addEventListener('input', (e) => {
      const pct = Number(e.target.value);
      this.vectorOpacity = pct / 100;
      this.opacityValEl.textContent = `${pct}%`;
      this._scheduleFullRender();
    });

    this.fullRoot.querySelector('[data-action="close"]').addEventListener('click', () => {
      this.close();
    });

    this.fullRoot.querySelector('[data-action="center-bike"]').addEventListener('click', () => {
      this.focusWorldPoint(this.player.x, this.player.z, Math.max(this.pxPerMeter, 1.6));
    });

    this.aerialBtnEl.addEventListener('click', () => {
      this.close();
      if (this.onSwitchToAerial) this.onSwitchToAerial();
    });

    this.fullRoot.querySelector('[data-action="toggle-sidebar"]').addEventListener('click', () => {
      this.sidebarCollapsed = !this.sidebarCollapsed;
      this.sidebarEl.classList.toggle('tdm-collapsed', this.sidebarCollapsed);
      // Resize canvas after sidebar flex transition
      setTimeout(() => {
        this._resizeFullCanvas();
        this._scheduleFullRender();
      }, 240);
      this._resizeFullCanvas();
      this._scheduleFullRender();
    });

    // Stage utility buttons
    this.fullRoot.querySelector('.tdm-map-controls [data-action="zoom-in"]').addEventListener('click', () => {
      this._zoomAroundScreenPoint(this.fullCanvas.clientWidth * 0.5, this.fullCanvas.clientHeight * 0.5, 1.42);
    });
    this.fullRoot.querySelector('.tdm-map-controls [data-action="zoom-out"]').addEventListener('click', () => {
      this._zoomAroundScreenPoint(this.fullCanvas.clientWidth * 0.5, this.fullCanvas.clientHeight * 0.5, 1 / 1.42);
    });
    this.fullRoot.querySelector('[data-action="fit-core"]').addEventListener('click', () => {
      this._fitCoreBounds();
      this._scheduleFullRender();
    });
    this.contourBtnEl.addEventListener('click', () => {
      this.showContours = !this.showContours;
      this.contourBtnEl.classList.toggle('active', this.showContours);
      this._scheduleFullRender();
    });

    // Sidebar search & category filters
    this.searchInputEl.addEventListener('input', (e) => {
      this.sidebarQuery = e.target.value.trim().toLowerCase();
      this._renderSidebarList();
    });
    this.fullRoot.querySelectorAll('.tdm-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        this.sidebarFilter = pill.dataset.cat;
        this.fullRoot.querySelectorAll('.tdm-pill').forEach((p) => p.classList.toggle('active', p === pill));
        this._renderSidebarList();
      });
    });

    // Canvas pointer pan / pinch-zoom / hover inspect / click-to-teleport
    this.fullCanvas.addEventListener('pointerdown', (e) => {
      if (!this.fullOpen) return;
      this.fullCanvas.setPointerCapture(e.pointerId);
      this._activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this._activePointers.size === 1) {
        this._isDragging = true;
        this._dragMoved = false;
        this._dragStartX = e.clientX;
        this._dragStartY = e.clientY;
        this._lastPtrX = e.clientX;
        this._lastPtrY = e.clientY;
        this.fullCanvas.classList.add('tdm-dragging');
      } else if (this._activePointers.size === 2) {
        const pts = Array.from(this._activePointers.values());
        this._pinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        this._dragMoved = true;
      }
    });

    this.fullCanvas.addEventListener('pointermove', (e) => {
      if (!this.fullOpen) return;
      const rect = this.fullCanvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      if (this._activePointers.has(e.pointerId)) {
        this._activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      if (this._activePointers.size === 2) {
        const pts = Array.from(this._activePointers.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        if (this._pinchDist > 10 && dist > 10) {
          const factor = dist / this._pinchDist;
          const midX = (pts[0].x + pts[1].x) * 0.5 - rect.left;
          const midY = (pts[0].y + pts[1].y) * 0.5 - rect.top;
          this._zoomAroundScreenPoint(midX, midY, factor);
        }
        this._pinchDist = dist;
        return;
      }

      if (this._isDragging) {
        const dx = e.clientX - this._lastPtrX;
        const dy = e.clientY - this._lastPtrY;
        if (Math.hypot(e.clientX - this._dragStartX, e.clientY - this._dragStartY) > 5) {
          this._dragMoved = true;
        }
        this._lastPtrX = e.clientX;
        this._lastPtrY = e.clientY;
        this.viewX -= dx / this.pxPerMeter;
        this.viewZ -= dy / this.pxPerMeter;
        this._clampView();
        this._scheduleFullRender();
      }

      this._updateHoverInspector(sx, sy);
    });

    const handlePointerUp = (e) => {
      this._activePointers.delete(e.pointerId);
      if (this._activePointers.size < 2) {
        this._pinchDist = 0;
      }
      if (!this._isDragging) return;
      this._isDragging = false;
      this.fullCanvas.classList.remove('tdm-dragging');

      if (!this._dragMoved && e.type === 'pointerup' && e.button === 0) {
        const rect = this.fullCanvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        this._handleMapClickTeleport(sx, sy);
      }
    };

    this.fullCanvas.addEventListener('pointerup', handlePointerUp);
    this.fullCanvas.addEventListener('pointercancel', handlePointerUp);
    this.fullCanvas.addEventListener('pointerleave', () => {
      if (!this._isDragging) {
        this.hoveredBuilding = null;
        this.hoveredPoi = null;
        this.hoveredRoad = null;
        this.inspectorEl.classList.add('tdm-hidden');
        this._scheduleFullRender();
      }
    });

    this.fullCanvas.addEventListener(
      'wheel',
      (e) => {
        if (!this.fullOpen) return;
        e.preventDefault();
        const rect = this.fullCanvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const factor = Math.exp(-e.deltaY * 0.00145);
        this._zoomAroundScreenPoint(sx, sy, factor);
      },
      { passive: false }
    );

    if (this.bindKeyboard) {
      this._onKeyDown = (e) => {
        if (document.activeElement === this.searchInputEl) {
          if (e.code === 'Escape') {
            this.searchInputEl.blur();
          }
          return;
        }
        if (e.code === 'KeyM' || e.code === 'Tab') {
          e.preventDefault();
          this.toggle();
        } else if (e.code === 'Escape' && this.fullOpen) {
          this.close();
        }
      };
      window.addEventListener('keydown', this._onKeyDown);
    }
  }

  /* ========================================================================
     Public API
     ======================================================================== */

  updatePlayer(x, z, heading, speedKmh = 0) {
    this.player.x = x;
    this.player.z = z;
    this.player.heading = heading;
    this.player.speedKmh = speedKmh;

    // Record breadcrumb trail every >= 3.5m traveled
    if (
      this._lastTrailX === null ||
      Math.hypot(x - this._lastTrailX, z - this._lastTrailZ) >= 3.5
    ) {
      this.trail.push([x, z]);
      if (this.trail.length > 650) this.trail.shift();
      this._lastTrailX = x;
      this._lastTrailZ = z;
    }

    if (this.minimapVisible && !this.fullOpen) {
      this._scheduleMiniRender();
    }
    if (this.fullOpen) {
      this._scheduleFullRender();
    }
  }

  open() {
    if (this.fullOpen) return;
    if (this.getPlayerState) {
      const s = this.getPlayerState();
      if (s) this.updatePlayer(s.x, s.z, s.heading, s.speedKmh);
    }
    this.fullOpen = true;
    this.fullRoot.classList.remove('tdm-hidden');
    this.miniWrap.classList.add('tdm-hidden');
    this._resizeFullCanvas();
    this._renderSidebarList();
    this._scheduleFullRender();
    if (this.onOpen) this.onOpen();
  }

  close() {
    if (!this.fullOpen) return;
    this.fullOpen = false;
    this.fullRoot.classList.add('tdm-hidden');
    this.inspectorEl.classList.add('tdm-hidden');
    if (this.minimapVisible) {
      this.miniWrap.classList.remove('tdm-hidden');
      this._scheduleMiniRender();
    }
    if (this.onClose) this.onClose();
  }

  toggle() {
    if (this.fullOpen) this.close();
    else this.open();
    return this.fullOpen;
  }

  isOpen() {
    return this.fullOpen;
  }

  setMinimapVisible(visible) {
    this.minimapVisible = Boolean(visible);
    const shouldShow = this.minimapVisible && !this.fullOpen;
    this.miniWrap.classList.toggle('tdm-hidden', !shouldShow);
    if (shouldShow) {
      this._resizeMinimapCanvas();
      this._scheduleMiniRender();
    }
  }

  setLayer(mode) {
    if (!['vector', 'osm', 'satellite'].includes(mode)) return;
    this.layerMode = mode;
    this.fullRoot.querySelectorAll('.tdm-seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.layer === mode);
    });
    const isOverlay = mode !== 'vector';
    this.opacityWrapEl.classList.toggle('tdm-dim', !isOverlay);
    this.elevLegendEl.style.display = isOverlay ? 'none' : 'inline-flex';
    this.attributionEl.textContent =
      mode === 'osm'
        ? TILE_PROVIDERS.osm.attribution
        : mode === 'satellite'
          ? TILE_PROVIDERS.satellite.attribution
          : 'Exact OSM + Real DEM';
    this._scheduleFullRender();
  }

  focusWorldPoint(x, z, targetPxPerMeter = null) {
    this.viewX = x;
    this.viewZ = z;
    if (typeof targetPxPerMeter === 'number' && targetPxPerMeter > 0) {
      this.pxPerMeter = Math.max(this.minPxPerMeter, Math.min(this.maxPxPerMeter, targetPxPerMeter));
    }
    this._clampView();
    this._scheduleFullRender();
  }

  worldToLatLon(x, z) {
    return worldToLatLon(x, z, this.origin);
  }

  latLonToWorld(lat, lon) {
    return latLonToWorld(lat, lon, this.origin);
  }

  clearTrail() {
    this.trail.length = 0;
    this._lastTrailX = null;
    this._lastTrailZ = null;
    this._scheduleMiniRender();
    if (this.fullOpen) this._scheduleFullRender();
  }

  destroy() {
    this._destroyed = true;
    cancelAnimationFrame(this._fullRaf);
    cancelAnimationFrame(this._miniRaf);
    window.removeEventListener('resize', this._onWindowResize);
    if (this._onKeyDown) window.removeEventListener('keydown', this._onKeyDown);
    this.miniWrap?.remove();
    this.fullRoot?.remove();
  }

  /* ========================================================================
     Viewport, Zoom & Coordinate Transforms
     ======================================================================== */

  _resizeMinimapCanvas() {
    const rect = this.miniWrap.getBoundingClientRect();
    const w = Math.max(120, Math.round(rect.width || 228));
    const h = Math.max(120, Math.round(rect.height || 228));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (this.miniCanvas.width !== Math.round(w * dpr) || this.miniCanvas.height !== Math.round(h * dpr)) {
      this.miniCanvas.width = Math.round(w * dpr);
      this.miniCanvas.height = Math.round(h * dpr);
    }
  }

  _resizeFullCanvas() {
    const rect = this.fullStage.getBoundingClientRect();
    const w = Math.max(200, Math.round(rect.width || window.innerWidth));
    const h = Math.max(200, Math.round(rect.height || window.innerHeight));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (this.fullCanvas.width !== Math.round(w * dpr) || this.fullCanvas.height !== Math.round(h * dpr)) {
      this.fullCanvas.width = Math.round(w * dpr);
      this.fullCanvas.height = Math.round(h * dpr);
    }
  }

  _fitCoreBounds() {
    const w = Math.max(320, this.fullStage.clientWidth || window.innerWidth - 304);
    const h = Math.max(320, this.fullStage.clientHeight || window.innerHeight - 60);
    // Focus tightly around the curated hero corridor (Magnolia -> Miner -> Avaliani -> Market/Butano)
    let minX = this.bounds.xMin;
    let maxX = this.bounds.xMax;
    let minZ = this.bounds.zNorth;
    let maxZ = this.bounds.zSouth;
    const heroItems = this.landmarksList.filter((i) => i.rank <= 3);
    if (heroItems.length >= 6) {
      minX = Infinity;
      maxX = -Infinity;
      minZ = Infinity;
      maxZ = -Infinity;
      for (const it of heroItems) {
        if (it.x < minX) minX = it.x;
        if (it.x > maxX) maxX = it.x;
        if (it.z < minZ) minZ = it.z;
        if (it.z > maxZ) maxZ = it.z;
      }
      const padM = 58;
      minX = Math.max(this.bounds.xMin, minX - padM);
      maxX = Math.min(this.bounds.xMax, maxX + padM);
      minZ = Math.max(this.bounds.zNorth, minZ - padM);
      maxZ = Math.min(this.bounds.zSouth, maxZ + padM);
    }
    const spanX = Math.max(220, maxX - minX);
    const spanZ = Math.max(220, maxZ - minZ);
    this.viewX = (minX + maxX) * 0.5;
    this.viewZ = (minZ + maxZ) * 0.5;
    this.pxPerMeter = Math.max(
      this.minPxPerMeter,
      Math.min(this.maxPxPerMeter, Math.min((w * 0.9) / spanX, (h * 0.88) / spanZ))
    );
  }

  _clampView() {
    const pad = 240;
    this.viewX = Math.max(this.bounds.xMin - pad, Math.min(this.bounds.xMax + pad, this.viewX));
    this.viewZ = Math.max(this.bounds.zNorth - pad, Math.min(this.bounds.zSouth + pad, this.viewZ));
  }

  _screenToWorldFull(sx, sy) {
    const w = this.fullStage.clientWidth || 1;
    const h = this.fullStage.clientHeight || 1;
    return {
      x: this.viewX + (sx - w * 0.5) / this.pxPerMeter,
      z: this.viewZ + (sy - h * 0.5) / this.pxPerMeter,
    };
  }

  _worldToScreenFull(wx, wz) {
    const w = this.fullStage.clientWidth || 1;
    const h = this.fullStage.clientHeight || 1;
    return {
      x: w * 0.5 + (wx - this.viewX) * this.pxPerMeter,
      y: h * 0.5 + (wz - this.viewZ) * this.pxPerMeter,
    };
  }

  _zoomAroundScreenPoint(sx, sy, factor) {
    const before = this._screenToWorldFull(sx, sy);
    this.pxPerMeter = Math.max(
      this.minPxPerMeter,
      Math.min(this.maxPxPerMeter, this.pxPerMeter * factor)
    );
    const w = this.fullStage.clientWidth || 1;
    const h = this.fullStage.clientHeight || 1;
    this.viewX = before.x - (sx - w * 0.5) / this.pxPerMeter;
    this.viewZ = before.z - (sy - h * 0.5) / this.pxPerMeter;
    this._clampView();
    this._scheduleFullRender();
  }

  /* ========================================================================
     Hit Testing, Precision Inspector & Click-to-Teleport
     ======================================================================== */

  _hitTestBuilding(wx, wz) {
    // Check landmarks first so important overlapping structures resolve cleanly
    for (let i = this.buildings.length - 1; i >= 0; i--) {
      const b = this.buildings[i];
      const bb = b.bounds;
      if (wx < bb.minX || wx > bb.maxX || wz < bb.minZ || wz > bb.maxZ) continue;
      if (pointInPolygonWithHoles(wx, wz, b.pts, b.holes)) return b;
    }
    return null;
  }

  _hitTestPoi(wx, wz) {
    const hitRadiusM = Math.max(8, 12 / this.pxPerMeter);
    let best = null;
    let bestD = hitRadiusM;
    for (let i = 0; i < this.pois.length; i++) {
      const p = this.pois[i];
      if (!p.featured && this.pxPerMeter < 2.8) continue;
      const d = Math.hypot(wx - p.x, wz - p.z);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  _hitTestRoad(wx, wz) {
    const maxDistM = Math.max(6, 10 / this.pxPerMeter);
    let best = null;
    let bestDistSq = maxDistM * maxDistM;
    for (let i = 0; i < this.roads.length; i++) {
      const r = this.roads[i];
      if (!r.nameEn) continue;
      const bb = r.bounds;
      if (
        wx < bb.minX - maxDistM ||
        wx > bb.maxX + maxDistM ||
        wz < bb.minZ - maxDistM ||
        wz > bb.maxZ + maxDistM
      ) {
        continue;
      }
      const pts = r.pts;
      for (let j = 0; j < pts.length - 1; j++) {
        const dSq = distSqPointToSegment(wx, wz, pts[j][0], pts[j][1], pts[j + 1][0], pts[j + 1][1]);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          best = r;
        }
      }
    }
    return best;
  }

  _updateHoverInspector(sx, sy) {
    const { x: wx, z: wz } = this._screenToWorldFull(sx, sy);
    this.hoveredWorld = { x: wx, z: wz };

    const { lat, lon } = this.worldToLatLon(wx, wz);
    const groundElev = this.getRealElevation(wx, wz);

    // Update bottom-left live geodetic bar always
    this.cursorGpsEl.textContent = formatLatLon(lat, lon, 5);
    this.cursorAltEl.textContent = `${groundElev.toFixed(1)} m ASL`;
    this.cursorXzEl.textContent = `X ${wx >= 0 ? '+' : ''}${wx.toFixed(1)}m · Z ${wz >= 0 ? '+' : ''}${wz.toFixed(1)}m`;

    const prevB = this.hoveredBuilding;
    const prevP = this.hoveredPoi;
    const b = this._hitTestBuilding(wx, wz);
    const p = b ? null : this._hitTestPoi(wx, wz);
    const r = !b && !p ? this._hitTestRoad(wx, wz) : null;

    this.hoveredBuilding = b;
    this.hoveredPoi = p;
    this.hoveredRoad = r;

    if (b !== prevB || p !== prevP) {
      this._scheduleFullRender();
    }

    if (this._isDragging) {
      this.inspectorEl.classList.add('tdm-hidden');
      return;
    }

    // Build crisp Precision Inspector tooltip
    if (b) {
      const title = b.nameEn || `Tskaltubo ${categoryDisplayLabel(b.category)}`;
      const kaHtml = b.nameKa ? `<div class="tdm-insp-ka">${escapeHtml(b.nameKa)}</div>` : '';
      const levelsText = b.levels ? ` · ${b.levels} fl` : '';
      const slopeRange =
        Math.abs(b.groundMax - b.groundMin) > 0.6
          ? ` (${b.groundMin.toFixed(1)}–${b.groundMax.toFixed(1)}m)`
          : '';
      const extras = [];
      if (b.holes.length > 0) extras.push(`${b.holes.length} courtyard${b.holes.length > 1 ? 's' : ''}`);
      if (b.abandoned) extras.push('Historic ruin');
      const extraNote = extras.length ? ` · ${extras.join(' · ')}` : '';

      this.inspectorEl.innerHTML = `
        <div class="tdm-insp-head">
          <div>
            <div class="tdm-insp-name">${escapeHtml(title)}</div>
            ${kaHtml}
          </div>
          <span class="tdm-insp-badge">${escapeHtml(categoryDisplayLabel(b.category))}</span>
        </div>
        <div class="tdm-insp-grid">
          <div class="tdm-insp-cell wide">
            <span class="tdm-insp-lbl">GPS Coordinates</span>
            <span class="tdm-insp-val mineral">${formatLatLon(lat, lon, 5)}</span>
          </div>
          <div class="tdm-insp-cell">
            <span class="tdm-insp-lbl">Ground Altitude</span>
            <span class="tdm-insp-val gold">${b.groundAvg.toFixed(1)} m ASL${slopeRange}</span>
          </div>
          <div class="tdm-insp-cell">
            <span class="tdm-insp-lbl">Building Height</span>
            <span class="tdm-insp-val">${b.heightM.toFixed(1)} m${levelsText}</span>
          </div>
          <div class="tdm-insp-cell wide">
            <span class="tdm-insp-lbl">Roof Altitude (Top)</span>
            <span class="tdm-insp-val gold">${b.roofTopElev.toFixed(1)} m ASL${extraNote}</span>
          </div>
        </div>
        <div class="tdm-insp-foot">Click to drop bicycle at entrance</div>
      `;
      this._positionInspector(sx, sy);
      this.inspectorEl.classList.remove('tdm-hidden');
    } else if (p) {
      const kaHtml = p.nameKa ? `<div class="tdm-insp-ka">${escapeHtml(p.nameKa)}</div>` : '';
      this.inspectorEl.innerHTML = `
        <div class="tdm-insp-head">
          <div>
            <div class="tdm-insp-name">${escapeHtml(p.nameEn)}</div>
            ${kaHtml}
          </div>
          <span class="tdm-insp-badge">${escapeHtml(p.kind.replace(/_/g, ' '))}</span>
        </div>
        <div class="tdm-insp-grid">
          <div class="tdm-insp-cell wide">
            <span class="tdm-insp-lbl">GPS Coordinates</span>
            <span class="tdm-insp-val mineral">${formatLatLon(lat, lon, 5)}</span>
          </div>
          <div class="tdm-insp-cell wide">
            <span class="tdm-insp-lbl">Ground Altitude</span>
            <span class="tdm-insp-val gold">${p.elev.toFixed(1)} m ASL</span>
          </div>
        </div>
        <div class="tdm-insp-foot">Click to teleport bicycle here</div>
      `;
      this._positionInspector(sx, sy);
      this.inspectorEl.classList.remove('tdm-hidden');
    } else if (r) {
      const kaHtml = r.nameKa ? `<div class="tdm-insp-ka">${escapeHtml(r.nameKa)}</div>` : '';
      const badge = r.bridge
        ? r.bridgeType === 'suspension'
          ? 'Suspension Bridge'
          : 'Bridge'
        : r.hw || 'Street';
      this.inspectorEl.innerHTML = `
        <div class="tdm-insp-head">
          <div>
            <div class="tdm-insp-name">${escapeHtml(r.nameEn)}</div>
            ${kaHtml}
          </div>
          <span class="tdm-insp-badge">${escapeHtml(badge)}</span>
        </div>
        <div class="tdm-insp-grid">
          <div class="tdm-insp-cell wide">
            <span class="tdm-insp-lbl">GPS Coordinates</span>
            <span class="tdm-insp-val mineral">${formatLatLon(lat, lon, 5)}</span>
          </div>
          <div class="tdm-insp-cell">
            <span class="tdm-insp-lbl">Road Altitude</span>
            <span class="tdm-insp-val gold">${groundElev.toFixed(1)} m ASL</span>
          </div>
          <div class="tdm-insp-cell">
            <span class="tdm-insp-lbl">Road Width</span>
            <span class="tdm-insp-val">${r.widthM.toFixed(1)} m</span>
          </div>
        </div>
        <div class="tdm-insp-foot">Click to drop bicycle on this road</div>
      `;
      this._positionInspector(sx, sy);
      this.inspectorEl.classList.remove('tdm-hidden');
    } else {
      this.inspectorEl.classList.add('tdm-hidden');
    }
  }

  _positionInspector(sx, sy) {
    const stageW = this.fullStage.clientWidth || 800;
    const stageH = this.fullStage.clientHeight || 600;
    const tipW = this.inspectorEl.offsetWidth || 260;
    const tipH = this.inspectorEl.offsetHeight || 150;
    const pad = 16;

    let left = sx + 18;
    let top = sy - 18;
    if (left + tipW + pad > stageW) left = sx - tipW - 18;
    if (left < pad) left = pad;
    if (top + tipH + pad > stageH) top = stageH - tipH - pad;
    if (top < pad) top = pad;

    this.inspectorEl.style.left = `${Math.round(left)}px`;
    this.inspectorEl.style.top = `${Math.round(top)}px`;
  }

  _handleMapClickTeleport(sx, sy) {
    const { x: wx, z: wz } = this._screenToWorldFull(sx, sy);
    let tx = wx;
    let tz = wz;

    // If user clicked directly inside a building footprint, drop them cleanly at its front entrance!
    const b = this._hitTestBuilding(wx, wz);
    if (b) {
      const safe = this._computeSafeApproachForBuilding(b);
      tx = safe.x;
      tz = safe.z;
    }

    // Clamp to reasonable playable core margin
    tx = Math.max(this.bounds.xMin + 5, Math.min(this.bounds.xMax - 5, tx));
    tz = Math.max(this.bounds.zNorth + 5, Math.min(this.bounds.zSouth - 5, tz));

    this.close();
    if (this.onTeleport) {
      this.onTeleport(tx, tz);
    }
  }

  /* ========================================================================
     Quick-Jump Landmarks Sidebar
     ======================================================================== */

  _renderSidebarList() {
    const q = this.sidebarQuery;
    const cat = this.sidebarFilter;

    const filtered = this.landmarksList.filter((item) => {
      if (cat !== 'all') {
        if (cat === 'park') {
          if (
            item.category !== 'park' &&
            item.category !== 'poi' &&
            item.category !== 'church' &&
            item.category !== 'civic' &&
            item.category !== 'bathhouse'
          ) {
            return false;
          }
        } else if (item.category !== cat) {
          return false;
        }
      }
      if (q) {
        const hay = `${item.nameEn} ${item.nameKa} ${item.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    this.sidebarCountEl.textContent = `${filtered.length} place${filtered.length === 1 ? '' : 's'}`;
    this.landmarkListEl.innerHTML = '';

    for (const item of filtered) {
      const dist = Math.hypot(item.x - this.player.x, item.z - this.player.z);
      const row = document.createElement('div');
      row.className = `tdm-lm-item${this.highlightedLandmarkId === item.id ? ' highlighted' : ''}`;
      row.setAttribute('role', 'button');
      row.setAttribute('tabindex', '0');

      const heightStr = item.heightM ? ` · H ${item.heightM.toFixed(0)}m` : '';
      const roofStr = item.roofTopElev ? ` · Roof ${item.roofTopElev.toFixed(0)}m` : '';

      row.innerHTML = `
        <span class="tdm-lm-dot ${escapeHtml(item.category)}"></span>
        <div class="tdm-lm-main">
          <div class="tdm-lm-name">${escapeHtml(item.nameEn)}</div>
          ${item.nameKa ? `<div class="tdm-lm-ka">${escapeHtml(item.nameKa)}</div>` : ''}
          <div class="tdm-lm-metrics">
            <span class="tdm-lm-alt">${item.groundAvg.toFixed(0)}m ASL</span>
            <span>${heightStr}${roofStr}</span>
            <span>· ${formatDistance(dist)}</span>
          </div>
        </div>
        <button type="button" class="tdm-lm-focus-btn" title="Zoom to inspect on map">⌖</button>
      `;

      row.addEventListener('mouseenter', () => {
        this.highlightedLandmarkId = item.id;
        this._scheduleFullRender();
      });
      row.addEventListener('mouseleave', () => {
        if (this.highlightedLandmarkId === item.id) {
          this.highlightedLandmarkId = null;
          this._scheduleFullRender();
        }
      });

      // Clicking the row teleports directly to the landmark!
      row.addEventListener('click', () => {
        this.close();
        if (this.onTeleport) {
          this.onTeleport(item.teleportX, item.teleportZ);
        }
      });

      // Clicking the crosshair icon pans & zooms to inspect alignment without closing!
      const focusBtn = row.querySelector('.tdm-lm-focus-btn');
      focusBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.highlightedLandmarkId = item.id;
        this.focusWorldPoint(item.x, item.z, 3.2);
      });

      this.landmarkListEl.appendChild(row);
    }
  }

  /* ========================================================================
     Web Mercator Slippy Tile Loader & Exact-Corner Renderer
     ======================================================================== */

  _getTileEntry(providerKey, z, tx, ty) {
    const key = `${providerKey}/${z}/${tx}/${ty}`;
    const existing = this.tileCache.get(key);
    if (existing) {
      // Refresh LRU order
      this.tileCache.delete(key);
      this.tileCache.set(key, existing);
      return existing;
    }

    // Evict oldest if over budget
    if (this.tileCache.size >= this.maxCachedTiles) {
      const oldestKey = this.tileCache.keys().next().value;
      this.tileCache.delete(oldestKey);
    }

    const provider = TILE_PROVIDERS[providerKey];
    const img = new Image();
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    const entry = { img, status: 'loading', z, tx, ty };
    this.tileCache.set(key, entry);

    img.onload = () => {
      entry.status = 'ok';
      if (!this._destroyed && this.fullOpen && this.layerMode === providerKey) {
        this._scheduleFullRender();
      }
    };
    img.onerror = () => {
      entry.status = 'err';
      // Trigger redraw so ancestor fallback renders cleanly
      if (!this._destroyed && this.fullOpen && this.layerMode === providerKey) {
        this._scheduleFullRender();
      }
    };
    img.src = provider.url(z, tx, ty);
    return entry;
  }

  _drawSlippyTileLayer(ctx, providerKey, width, height) {
    const provider = TILE_PROVIDERS[providerKey];
    if (!provider) return;

    // Choose integer zoom matching current screen meters-per-pixel (accounting for HiDPI sharpness)
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const metersPerCanvasPx = 1 / (this.pxPerMeter * Math.min(dpr, 1.5));
    const cosLat = Math.cos(this.origin.lat * DEG2RAD);
    const idealZ = Math.log2(
      (EARTH_CIRCUMFERENCE_M * cosLat) / (256 * metersPerCanvasPx)
    );
    const z = Math.max(
      provider.minZoom,
      Math.min(provider.maxZoom, Math.round(idealZ))
    );
    const maxTileIdx = 2 ** z - 1;

    // Determine visible world bounding box -> lat/lon -> tile index range
    const nwWorld = this._screenToWorldFull(0, 0);
    const seWorld = this._screenToWorldFull(width, height);
    const nwGeo = this.worldToLatLon(nwWorld.x, nwWorld.z);
    const seGeo = this.worldToLatLon(seWorld.x, seWorld.z);

    const tNW = latLonToMercatorTile(nwGeo.lat, nwGeo.lon, z);
    const tSE = latLonToMercatorTile(seGeo.lat, seGeo.lon, z);

    const txMin = Math.max(0, Math.floor(tNW.tx));
    const txMax = Math.min(maxTileIdx, Math.floor(tSE.tx));
    const tyMin = Math.max(0, Math.floor(tNW.ty));
    const tyMax = Math.min(maxTileIdx, Math.floor(tSE.ty));

    // Safety cap in case of extreme zoom-out
    if ((txMax - txMin + 1) * (tyMax - tyMin + 1) > 120) return;

    ctx.imageSmoothingEnabled = true;

    for (let ty = tyMin; ty <= tyMax; ty++) {
      for (let tx = txMin; tx <= txMax; tx++) {
        // Exact inverse Mercator per tile corner -> exact world (x, z) -> exact screen rect
        const corners = tileCornersToWorld(tx, ty, z, this.origin);
        const sNW = this._worldToScreenFull(corners.xW, corners.zN);
        const sSE = this._worldToScreenFull(corners.xE, corners.zS);
        const drawW = sSE.x - sNW.x;
        const drawH = sSE.y - sNW.y;

        const entry = this._getTileEntry(providerKey, z, tx, ty);
        if (entry.status === 'ok') {
          ctx.drawImage(entry.img, sNW.x, sNW.y, drawW + 0.4, drawH + 0.4);
          continue;
        }

        // Smoothly fall back to any cached ancestor tile (z-1 .. z-4) while loading or on 404
        let drewFallback = false;
        for (let az = z - 1; az >= Math.max(provider.minZoom, z - 4); az--) {
          const shift = z - az;
          const atx = tx >> shift;
          const aty = ty >> shift;
          const anc = this.tileCache.get(`${providerKey}/${az}/${atx}/${aty}`);
          if (anc && anc.status === 'ok') {
            const scale = 1 << shift;
            const subX = (tx - atx * scale) / scale;
            const subY = (ty - aty * scale) / scale;
            const iw = anc.img.naturalWidth || 256;
            const ih = anc.img.naturalHeight || 256;
            ctx.drawImage(
              anc.img,
              subX * iw,
              subY * ih,
              iw / scale,
              ih / scale,
              sNW.x,
              sNW.y,
              drawW + 0.4,
              drawH + 0.4
            );
            drewFallback = true;
            break;
          }
        }

        // If native tile failed (e.g. high zoom unavailable), proactively request z-1
        if (entry.status === 'err' && z > provider.minZoom && !drewFallback) {
          this._getTileEntry(providerKey, z - 1, tx >> 1, ty >> 1);
        }
      }
    }
  }

  /* ========================================================================
     Shared Vector Geometry Drawing (Used by BOTH Minimap & Full-Screen Map)
     ======================================================================== */

  _traceRing(ctx, pts) {
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i][0], pts[i][1]);
    }
    ctx.closePath();
  }

  _drawVectorWorld(ctx, pxPerMeter, opts) {
    const {
      isMinimap = false,
      overlayMode = false, // true when drawing over OSM or Satellite tiles
      vectorAlpha = 1.0,
      showContours = true,
      visMinX = -Infinity,
      visMaxX = Infinity,
      visMinZ = -Infinity,
      visMaxZ = Infinity,
    } = opts;

    const invScale = 1 / pxPerMeter;

    // 1. Elevation shaded relief raster (vector mode or subtle tint on minimap)
    if (!overlayMode && this.elevCanvas && this.dem) {
      ctx.save();
      ctx.globalAlpha = isMinimap ? 0.82 : 0.92;
      ctx.drawImage(
        this.elevCanvas,
        this.dem.xMin,
        this.dem.zNorth,
        this.dem.xMax - this.dem.xMin,
        this.dem.zSouth - this.dem.zNorth
      );
      ctx.restore();
    }

    // 2. Elevation contour lines (5m minor, 10m major)
    if (showContours && this.contours.length > 0) {
      ctx.save();
      ctx.lineCap = 'round';
      for (let i = 0; i < this.contours.length; i++) {
        const c = this.contours[i];
        if (isMinimap && !c.major) continue;
        ctx.beginPath();
        const segs = c.segs;
        for (let j = 0; j < segs.length; j += 4) {
          ctx.moveTo(segs[j], segs[j + 1]);
          ctx.lineTo(segs[j + 2], segs[j + 3]);
        }
        ctx.strokeStyle = overlayMode
          ? c.major
            ? 'rgba(244, 238, 225, 0.36)'
            : 'rgba(244, 238, 225, 0.16)'
          : c.major
            ? 'rgba(244, 238, 225, 0.24)'
            : 'rgba(244, 238, 225, 0.1)';
        ctx.lineWidth = (c.major ? 1.1 : 0.65) * invScale;
        ctx.stroke();
      }
      ctx.restore();
    }

    if (vectorAlpha <= 0.01) return;

    ctx.save();
    ctx.globalAlpha = vectorAlpha;

    // 3. Areas (Central Park, forests, lawns, ponds, pitches) with courtyard/island holes
    for (let i = 0; i < this.areas.length; i++) {
      const a = this.areas[i];
      const bb = a.bounds;
      if (bb.maxX < visMinX || bb.minX > visMaxX || bb.maxZ < visMinZ || bb.minZ > visMaxZ) {
        continue;
      }

      const isWater =
        a.kind === 'water' ||
        a.kind === 'pond' ||
        a.kind === 'lake' ||
        a.kind === 'pool' ||
        a.kind === 'basin' ||
        a.kind === 'fountain_basin';
      const isFountainBasin = a.kind === 'fountain_basin' || a.kind === 'pool';
      const isPark = a.kind === 'park' || a.kind === 'garden' || a.kind === 'grass' || a.kind === 'meadow';
      const isForest = a.kind === 'forest' || a.kind === 'wood';
      const isPitch = a.kind === 'pitch' || a.kind === 'plaza' || a.kind === 'square';

      ctx.beginPath();
      this._traceRing(ctx, a.pts);
      for (let h = 0; h < a.holes.length; h++) {
        this._traceRing(ctx, a.holes[h]);
      }

      if (overlayMode) {
        if (isWater) {
          ctx.fillStyle = isFountainBasin ? 'rgba(108, 214, 212, 0.42)' : 'rgba(72, 174, 198, 0.32)';
          ctx.strokeStyle = 'rgba(116, 219, 240, 0.85)';
        } else if (isPark || isForest) {
          ctx.fillStyle = 'rgba(74, 168, 108, 0.16)';
          ctx.strokeStyle = 'rgba(116, 214, 148, 0.55)';
        } else {
          ctx.fillStyle = 'rgba(220, 206, 175, 0.14)';
          ctx.strokeStyle = 'rgba(220, 206, 175, 0.45)';
        }
        ctx.fill('evenodd');
        ctx.lineWidth = 1.0 * invScale;
        ctx.stroke();
      } else {
        if (isFountainBasin) {
          ctx.fillStyle = '#47b2c2';
          ctx.strokeStyle = '#9ef0f7';
        } else if (isWater) {
          ctx.fillStyle = '#2d7a91';
          ctx.strokeStyle = '#68c3d6';
        } else if (isForest) {
          ctx.fillStyle = 'rgba(34, 72, 46, 0.72)';
          ctx.strokeStyle = 'rgba(84, 134, 92, 0.35)';
        } else if (isPark) {
          ctx.fillStyle = 'rgba(56, 114, 72, 0.62)';
          ctx.strokeStyle = 'rgba(115, 182, 128, 0.45)';
        } else if (isPitch) {
          ctx.fillStyle = 'rgba(166, 152, 122, 0.38)';
          ctx.strokeStyle = 'rgba(226, 214, 188, 0.35)';
        } else {
          ctx.fillStyle = 'rgba(64, 104, 72, 0.42)';
          ctx.strokeStyle = 'rgba(120, 168, 126, 0.28)';
        }
        ctx.fill('evenodd');
        ctx.lineWidth = 0.9 * invScale;
        ctx.stroke();
      }
    }

    // 4. Waterways (Tskaltubostskali stream/canal; underground culverts dashed)
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 0; i < this.waterways.length; i++) {
      const w = this.waterways[i];
      const bb = w.bounds;
      if (bb.maxX < visMinX || bb.minX > visMaxX || bb.maxZ < visMinZ || bb.minZ > visMaxZ) {
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(w.pts[0][0], w.pts[0][1]);
      for (let j = 1; j < w.pts.length; j++) {
        ctx.lineTo(w.pts[j][0], w.pts[j][1]);
      }
      const lineW = Math.max(2.0 * invScale, w.widthM);
      if (w.culvert) {
        ctx.setLineDash([4 * invScale, 4 * invScale]);
        ctx.strokeStyle = 'rgba(76, 176, 199, 0.48)';
      } else {
        ctx.setLineDash([]);
        ctx.strokeStyle = overlayMode ? 'rgba(64, 198, 224, 0.82)' : '#4cb0c7';
      }
      ctx.lineWidth = lineW;
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // 5. Roads (exact OSM polylines & widths, bridges & suspension bridges layered cleanly on top)
    for (let i = 0; i < this.roads.length; i++) {
      const r = this.roads[i];
      const bb = r.bounds;
      if (bb.maxX < visMinX || bb.minX > visMaxX || bb.maxZ < visMinZ || bb.minZ > visMaxZ) {
        continue;
      }
      if (isMinimap && r.rank === 0 && pxPerMeter < 0.55) continue;

      const pts = r.pts;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let j = 1; j < pts.length; j++) {
        ctx.lineTo(pts[j][0], pts[j][1]);
      }

      const minPx = r.rank >= 4 ? 2.4 : r.rank >= 2 ? 1.5 : 0.9;
      const roadW = Math.max(minPx * invScale, r.widthM);

      if (r.bridge) {
        ctx.strokeStyle = r.bridgeType === 'suspension' ? '#dfab59' : '#0c120f';
        ctx.lineWidth = roadW + 2.4 * invScale;
        ctx.stroke();
      } else if (r.rank >= 3 && !overlayMode) {
        ctx.strokeStyle = 'rgba(12, 18, 15, 0.72)';
        ctx.lineWidth = roadW + 1.4 * invScale;
        ctx.stroke();
      }

      if (overlayMode) {
        ctx.strokeStyle =
          r.rank >= 4
            ? 'rgba(246, 206, 118, 0.88)'
            : r.rank >= 2
              ? 'rgba(244, 238, 225, 0.76)'
              : 'rgba(166, 228, 216, 0.62)';
      } else {
        ctx.strokeStyle =
          r.rank >= 5
            ? '#e7c67d'
            : r.rank >= 4
              ? '#d8be88'
              : r.rank >= 3
                ? '#c6bfb0'
                : r.rank >= 2
                  ? '#9aa39b'
                  : 'rgba(218, 211, 194, 0.56)';
      }
      ctx.lineWidth = roadW;
      ctx.stroke();
    }

    // 5b. Verified OSM natural=tree points (visible when zoomed in)
    if (!isMinimap && pxPerMeter >= 1.25 && this.trees.length > 0) {
      ctx.fillStyle = overlayMode ? 'rgba(116, 218, 134, 0.68)' : 'rgba(94, 178, 106, 0.78)';
      const tr = 2.6 * invScale;
      for (let i = 0; i < this.trees.length; i++) {
        const t = this.trees[i];
        if (t[0] < visMinX || t[0] > visMaxX || t[1] < visMinZ || t[1] > visMaxZ) continue;
        ctx.beginPath();
        ctx.arc(t[0], t[1], tr, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 6. Buildings (exact outer rings + inner courtyard holes using evenodd fill!)
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      const bb = b.bounds;
      if (bb.maxX < visMinX || bb.minX > visMaxX || bb.maxZ < visMinZ || bb.minZ > visMaxZ) {
        continue;
      }

      const isHovered = !isMinimap && this.hoveredBuilding === b;
      const isHighlighted =
        !isMinimap &&
        this.highlightedLandmarkId &&
        (b.landmarkKey === this.highlightedLandmarkId || `bldg_${b._idx}` === this.highlightedLandmarkId);

      ctx.beginPath();
      this._traceRing(ctx, b.pts);
      for (let h = 0; h < b.holes.length; h++) {
        this._traceRing(ctx, b.holes[h]);
      }

      if (isHovered || isHighlighted) {
        ctx.fillStyle = 'rgba(108, 197, 184, 0.58)';
        ctx.strokeStyle = '#a8fff2';
        ctx.lineWidth = 2.2 * invScale;
      } else if (overlayMode) {
        // High-precision crisp outline over OSM/Satellite so user can verify 100% alignment
        if (b.category === 'bathhouse' || b.category === 'bazaar') {
          ctx.fillStyle = 'rgba(108, 197, 184, 0.34)';
          ctx.strokeStyle = '#7bf5e4';
        } else if (b.category === 'sanatorium') {
          ctx.fillStyle = 'rgba(223, 171, 89, 0.34)';
          ctx.strokeStyle = '#ffcf78';
        } else if (b.category === 'hotel') {
          ctx.fillStyle = 'rgba(208, 111, 78, 0.34)';
          ctx.strokeStyle = '#ff9a76';
        } else if (b.category === 'church') {
          ctx.fillStyle = 'rgba(244, 224, 158, 0.4)';
          ctx.strokeStyle = '#fff0bc';
        } else {
          ctx.fillStyle = 'rgba(108, 197, 184, 0.2)';
          ctx.strokeStyle = 'rgba(128, 232, 216, 0.92)';
        }
        ctx.lineWidth = (b.isLandmark ? 1.6 : 1.05) * invScale;
      } else {
        if (b.category === 'bathhouse') {
          ctx.fillStyle = '#58bfb2';
          ctx.strokeStyle = '#b4f3ea';
        } else if (b.category === 'bazaar') {
          ctx.fillStyle = '#56a89e';
          ctx.strokeStyle = '#a7e8df';
        } else if (b.category === 'sanatorium') {
          ctx.fillStyle = '#d8a24e';
          ctx.strokeStyle = '#f8dfa9';
        } else if (b.category === 'hotel') {
          ctx.fillStyle = '#c86f50';
          ctx.strokeStyle = '#f2b8a2';
        } else if (b.category === 'church') {
          ctx.fillStyle = '#e7d294';
          ctx.strokeStyle = '#fff5d1';
        } else if (b.category === 'civic') {
          ctx.fillStyle = '#7ea3b5';
          ctx.strokeStyle = '#c4dfec';
        } else {
          // Subtle height shading for regular buildings
          const hNorm = Math.min(1, Math.max(0, (b.heightM - 4) / 22));
          const l = Math.round(50 + hNorm * 24);
          ctx.fillStyle = `hsl(36, 16%, ${l}%)`;
          ctx.strokeStyle = 'rgba(15, 22, 18, 0.85)';
        }
        ctx.lineWidth = (b.isLandmark ? 1.35 : 0.75) * invScale;
      }

      ctx.fill('evenodd');
      ctx.stroke();

      // When hovering a landmark building with frontEdge, mark its exact road-facing facade!
      if (isHovered && b.frontEdge && typeof b.frontEdge.x === 'number') {
        ctx.beginPath();
        ctx.arc(b.frontEdge.x, b.frontEdge.z, 3.8 * invScale, 0, Math.PI * 2);
        ctx.fillStyle = '#dfab59';
        ctx.fill();
      }
    }

    // 6b. Verified microFeatures accents (Miner Basalt Fountain polygon & Roundabout island)
    const mf = this.worldData.microFeatures;
    if (mf) {
      if (mf.minerFountain && Array.isArray(mf.minerFountain.pts) && mf.minerFountain.pts.length >= 6) {
        const fRing = this._extractRing2D(mf.minerFountain.pts);
        if (fRing.length >= 3) {
          ctx.beginPath();
          this._traceRing(ctx, fRing);
          ctx.fillStyle = overlayMode ? 'rgba(108, 214, 212, 0.45)' : '#47b2c2';
          ctx.strokeStyle = '#a8f4fa';
          ctx.lineWidth = 1.4 * invScale;
          ctx.fill();
          ctx.stroke();
        }
      }
      if (mf.roundabout && typeof mf.roundabout.x === 'number') {
        const ir = mf.roundabout.innerRadius || 10.5;
        ctx.beginPath();
        ctx.arc(mf.roundabout.x, mf.roundabout.z, ir, 0, Math.PI * 2);
        ctx.fillStyle = overlayMode ? 'rgba(92, 178, 114, 0.35)' : '#3d744d';
        ctx.strokeStyle = '#e7e1d1';
        ctx.lineWidth = 1.6 * invScale;
        ctx.fill();
        ctx.stroke();
      }
    }

    // 7. POIs (featured fountains/springs/bridges always; minor shops only when zoomed in >= 2.8 px/m)
    for (let i = 0; i < this.pois.length; i++) {
      const p = this.pois[i];
      if (!p.featured && (isMinimap || pxPerMeter < 2.8)) continue;
      if (p.x < visMinX || p.x > visMaxX || p.z < visMinZ || p.z > visMaxZ) continue;
      const isHovered = !isMinimap && this.hoveredPoi === p;
      const r = (isHovered ? 5.8 : !p.featured ? 2.8 : isMinimap ? 2.6 : 4.2) * invScale;
      ctx.beginPath();
      ctx.arc(p.x, p.z, r, 0, Math.PI * 2);
      ctx.fillStyle =
        p.kind.includes('fountain') || p.kind === 'spring'
          ? '#6cc5b8'
          : p.featured
            ? '#dfab59'
            : 'rgba(234, 225, 205, 0.65)';
      ctx.fill();
      ctx.lineWidth = 1.3 * invScale;
      ctx.strokeStyle = '#0e1612';
      ctx.stroke();
    }

    ctx.restore();
  }

  _drawPlayerTrailAndArrow(ctx, pxPerMeter, isMinimap) {
    const invScale = 1 / pxPerMeter;

    // Breadcrumb riding trail
    if (this.trail.length >= 2) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(this.trail[0][0], this.trail[0][1]);
      for (let i = 1; i < this.trail.length; i++) {
        ctx.lineTo(this.trail[i][0], this.trail[i][1]);
      }
      ctx.lineTo(this.player.x, this.player.z);
      ctx.strokeStyle = 'rgba(108, 197, 184, 0.78)';
      ctx.lineWidth = (isMinimap ? 2.2 : 2.6) * invScale;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.setLineDash([5 * invScale, 4 * invScale]);
      ctx.stroke();
      ctx.restore();
    }

    // Directional bicycle marker (Three.js: fwdX = sin(heading), fwdZ = cos(heading))
    const fwdX = Math.sin(this.player.heading);
    const fwdZ = Math.cos(this.player.heading);
    const angle = Math.atan2(fwdZ, fwdX);

    ctx.save();
    ctx.translate(this.player.x, this.player.z);

    // Soft mineral beacon ring
    ctx.beginPath();
    ctx.arc(0, 0, (isMinimap ? 10 : 12) * invScale, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(108, 197, 184, 0.24)';
    ctx.fill();

    ctx.rotate(angle);
    const s = (isMinimap ? 7.5 : 8.8) * invScale;
    ctx.beginPath();
    ctx.moveTo(s * 1.25, 0);
    ctx.lineTo(-s * 0.85, -s * 0.78);
    ctx.lineTo(-s * 0.42, 0);
    ctx.lineTo(-s * 0.85, s * 0.78);
    ctx.closePath();
    ctx.fillStyle = '#6cc5b8';
    ctx.fill();
    ctx.lineWidth = 1.6 * invScale;
    ctx.strokeStyle = '#0c1510';
    ctx.stroke();

    ctx.restore();
  }

  /* ========================================================================
     Render Loops: Live Corner Minimap + Full-Screen Exact Top-Down Map
     ======================================================================== */

  _scheduleMiniRender() {
    this._needsMiniRender = true;
    if (this._miniRaf || this._destroyed) return;
    this._miniRaf = requestAnimationFrame(() => {
      this._miniRaf = 0;
      if (this._needsMiniRender) {
        this._needsMiniRender = false;
        this._renderMinimap();
      }
    });
  }

  _scheduleFullRender() {
    this._needsFullRender = true;
    if (this._fullRaf || this._destroyed) return;
    this._fullRaf = requestAnimationFrame(() => {
      this._fullRaf = 0;
      if (this._needsFullRender && this.fullOpen) {
        this._needsFullRender = false;
        this._renderFullScreen();
      }
    });
  }

  _renderMinimap() {
    if (!this.minimapVisible || this.fullOpen) return;
    const ctx = this.miniCtx;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = this.miniCanvas.width / dpr;
    const ch = this.miniCanvas.height / dpr;
    const ppm = this.minimapPxPerMeter;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#111b16';
    ctx.fillRect(0, 0, cw, ch);

    // Rotation angle: North-Up (0) or Heading-Up (bike forward vector points straight UP)
    const fwdX = Math.sin(this.player.heading);
    const fwdZ = Math.cos(this.player.heading);
    const rot = this.minimapRotate ? -Math.PI * 0.5 - Math.atan2(fwdZ, fwdX) : 0;

    // Update compass icon rotation smoothly
    this.miniCompassIcon.style.transform = `rotate(${(rot * RAD2DEG).toFixed(1)}deg)`;

    ctx.translate(cw * 0.5, ch * 0.5);
    if (rot !== 0) ctx.rotate(rot);
    ctx.scale(ppm, ppm);
    ctx.translate(-this.player.x, -this.player.z);

    // Generous visible world radius (diagonal half-extent)
    const halfDiagM = (Math.hypot(cw, ch) * 0.55) / ppm;
    this._drawVectorWorld(ctx, ppm, {
      isMinimap: true,
      overlayMode: false,
      vectorAlpha: 1.0,
      showContours: true,
      visMinX: this.player.x - halfDiagM,
      visMaxX: this.player.x + halfDiagM,
      visMinZ: this.player.z - halfDiagM,
      visMaxZ: this.player.z + halfDiagM,
    });

    this._drawPlayerTrailAndArrow(ctx, ppm, true);
    ctx.restore();

    // Draw crisp upright mini landmark labels in screen space for nearby prominent spots
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = '600 9.5px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const cosR = Math.cos(rot);
    const sinR = Math.sin(rot);
    let drawnLabels = 0;
    for (let i = 0; i < this.landmarksList.length && drawnLabels < 5; i++) {
      const lm = this.landmarksList[i];
      if (lm.rank > 3) continue;
      const dx = (lm.x - this.player.x) * ppm;
      const dz = (lm.z - this.player.z) * ppm;
      const sx = cw * 0.5 + dx * cosR - dz * sinR;
      const sy = ch * 0.5 + dx * sinR + dz * cosR;
      if (sx < 26 || sx > cw - 26 || sy < 34 || sy > ch - 34) continue;
      const label = lm.nameEn.replace(/^Sanatorium\s+/i, '').replace(/\s*\(.*?\)/g, '');
      ctx.fillStyle = 'rgba(11, 18, 14, 0.78)';
      const tw = ctx.measureText(label).width + 8;
      ctx.fillRect(sx - tw * 0.5, sy - 16, tw, 13);
      ctx.fillStyle = lm.category === 'bathhouse' ? '#8be8dc' : '#f4d396';
      ctx.fillText(label, sx, sy - 9.5);
      drawnLabels++;
    }
    ctx.restore();

    // Update minimap live altitude & scale bar
    const elev = this.getRealElevation(this.player.x, this.player.z);
    this.miniElevEl.textContent = `${elev.toFixed(1)} m ASL`;

    const niceM = niceScaleLength(48 / ppm);
    const barPx = Math.max(18, Math.min(82, Math.round(niceM * ppm)));
    this.miniScaleBar.style.width = `${barPx}px`;
    this.miniScaleLbl.textContent = niceM >= 1000 ? `${niceM / 1000} km` : `${niceM} m`;
  }

  _renderFullScreen() {
    if (!this.fullOpen) return;
    const ctx = this.fullCtx;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = this.fullCanvas.width / dpr;
    const height = this.fullCanvas.height / dpr;
    const ppm = this.pxPerMeter;
    const isOverlay = this.layerMode !== 'vector';

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0d1511';
    ctx.fillRect(0, 0, width, height);

    // 1. Draw real OSM or Satellite tiles in exact projected world rectangles
    if (isOverlay) {
      this._drawSlippyTileLayer(ctx, this.layerMode, width, height);
    }

    // 2. Transform into exact world (x, z) meters and draw vector world
    ctx.save();
    ctx.translate(width * 0.5, height * 0.5);
    ctx.scale(ppm, ppm);
    ctx.translate(-this.viewX, -this.viewZ);

    const nw = this._screenToWorldFull(0, 0);
    const se = this._screenToWorldFull(width, height);
    const padM = 30 / ppm;

    this._drawVectorWorld(ctx, ppm, {
      isMinimap: false,
      overlayMode: isOverlay,
      vectorAlpha: isOverlay ? this.vectorOpacity : 1.0,
      showContours: this.showContours,
      visMinX: nw.x - padM,
      visMaxX: se.x + padM,
      visMinZ: nw.z - padM,
      visMaxZ: se.z + padM,
    });

    // Subtle core boundary frame so the user sees the exact modeled Tskaltubo core
    ctx.strokeStyle = 'rgba(108, 197, 184, 0.32)';
    ctx.lineWidth = 1.4 / ppm;
    ctx.setLineDash([8 / ppm, 6 / ppm]);
    ctx.strokeRect(
      this.bounds.xMin,
      this.bounds.zNorth,
      this.bounds.xMax - this.bounds.xMin,
      this.bounds.zSouth - this.bounds.zNorth
    );
    ctx.setLineDash([]);

    // Player trail + directional arrow
    this._drawPlayerTrailAndArrow(ctx, ppm, false);

    ctx.restore();

    // 3. Draw crisp non-overlapping screen-space labels (Landmarks + Major Roads + Contour Elevs)
    this._drawFullScreenLabels(ctx, width, height, ppm);

    ctx.restore();

    // 4. Update dynamic graphic scale bar
    const niceM = niceScaleLength(90 / ppm);
    const barPx = Math.max(28, Math.min(160, Math.round(niceM * ppm)));
    this.scaleLineEl.style.width = `${barPx}px`;
    this.scaleLabelEl.textContent = niceM >= 1000 ? `${niceM / 1000} km` : `${niceM} m`;
  }

  _drawFullScreenLabels(ctx, width, height, ppm) {
    const placedBoxes = [];
    const collides = (x, y, w, h) => {
      for (let i = 0; i < placedBoxes.length; i++) {
        const b = placedBoxes[i];
        if (x < b.x + b.w && x + w > b.x && y < b.y + b.h && y + h > b.y) return true;
      }
      return false;
    };

    // Highlighted landmark first, then all landmarks sorted by prominence
    ctx.font = '600 11px "Plus Jakarta Sans", "Noto Sans Georgian", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const ordered = this.landmarksList.slice().sort((a, b) => (a.rank ?? 5) - (b.rank ?? 5));
    if (this.highlightedLandmarkId) {
      const idx = ordered.findIndex((l) => l.id === this.highlightedLandmarkId);
      if (idx > 0) {
        const [item] = ordered.splice(idx, 1);
        ordered.unshift(item);
      }
    }

    for (let i = 0; i < ordered.length; i++) {
      const lm = ordered[i];
      const sp = this._worldToScreenFull(lm.x, lm.z);
      if (sp.x < 40 || sp.x > width - 40 || sp.y < 30 || sp.y > height - 40) continue;

      const isHi = lm.id === this.highlightedLandmarkId;
      const altTag = ppm >= 1.15 ? ` · ${Math.round(lm.groundAvg)}m` : '';
      const text = `${lm.nameEn}${altTag}`;
      const tw = ctx.measureText(text).width + 14;
      const th = 20;
      const bx = sp.x - tw * 0.5;
      const by = sp.y - th - 7;

      if (!isHi && collides(bx - 4, by - 3, tw + 8, th + 6)) continue;
      placedBoxes.push({ x: bx - 4, y: by - 3, w: tw + 8, h: th + 6 });

      // Anchor dot
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, isHi ? 5.5 : 3.5, 0, Math.PI * 2);
      ctx.fillStyle =
        isHi
          ? '#a8fff2'
          : lm.category === 'bathhouse' || lm.category === 'bazaar'
            ? '#6cc5b8'
            : lm.category === 'sanatorium'
              ? '#dfab59'
              : lm.category === 'hotel'
                ? '#e0896a'
                : '#e6dfd0';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#0d1511';
      ctx.stroke();

      // Pill backdrop
      ctx.beginPath();
      ctx.roundRect(bx, by, tw, th, 6);
      ctx.fillStyle = isHi ? 'rgba(20, 48, 42, 0.96)' : 'rgba(13, 21, 17, 0.86)';
      ctx.fill();
      ctx.lineWidth = isHi ? 1.5 : 1;
      ctx.strokeStyle =
        isHi
          ? '#6cc5b8'
          : lm.category === 'bathhouse' || lm.category === 'bazaar'
            ? 'rgba(108, 197, 184, 0.55)'
            : lm.category === 'sanatorium'
              ? 'rgba(223, 171, 89, 0.55)'
              : lm.category === 'hotel'
                ? 'rgba(208, 111, 78, 0.55)'
                : 'rgba(235, 224, 200, 0.25)';
      ctx.stroke();

      ctx.fillStyle = '#f4eee1';
      ctx.fillText(text, sp.x, by + th * 0.5 + 0.5);
    }

    // Major street labels when zoomed in (>= 1.0 px/m)
    if (ppm >= 1.0 && this.layerMode !== 'osm') {
      ctx.font = '500 10px "Plus Jakarta Sans", system-ui, sans-serif';
      const seenNames = new Set();
      for (let i = this.roads.length - 1; i >= 0; i--) {
        const r = this.roads[i];
        if (r.rank < 3 || !r.nameEn || seenNames.has(r.nameEn)) continue;
        const mid = r.pts[Math.floor(r.pts.length * 0.5)];
        const sp = this._worldToScreenFull(mid[0], mid[1]);
        if (sp.x < 60 || sp.x > width - 60 || sp.y < 50 || sp.y > height - 60) continue;
        const tw = ctx.measureText(r.nameEn).width + 10;
        const th = 16;
        const bx = sp.x - tw * 0.5;
        const by = sp.y - th * 0.5;
        if (collides(bx, by, tw, th)) continue;
        placedBoxes.push({ x: bx, y: by, w: tw, h: th });
        seenNames.add(r.nameEn);

        ctx.fillStyle = 'rgba(12, 19, 15, 0.72)';
        ctx.beginPath();
        ctx.roundRect(bx, by, tw, th, 4);
        ctx.fill();
        ctx.fillStyle = 'rgba(244, 238, 225, 0.82)';
        ctx.fillText(r.nameEn, sp.x, sp.y + 0.5);
      }
    }
  }
}
