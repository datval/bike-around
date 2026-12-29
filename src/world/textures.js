import * as THREE from 'three';

const IS_BROWSER = typeof window !== 'undefined' && typeof document !== 'undefined';

function makeCanvas(w, h) {
  if (typeof document !== 'undefined' && document.createElement) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return [c, c.getContext('2d')];
  }
  return [null, null];
}

const COLOR_FALLBACK = [180, 175, 165, 255];
const NORMAL_FALLBACK = [128, 128, 255, 255];
const ORM_FALLBACK = [255, 224, 5, 255];

function makeFallbackDataTexture(
  repeatX = 1,
  repeatY = 1,
  isColor = true,
  clampEdges = false,
  channel = 0,
  fallbackPixel = COLOR_FALLBACK
) {
  const data = new Uint8Array(fallbackPixel || COLOR_FALLBACK);
  const tex = new THREE.DataTexture(data, 1, 1);
  tex.wrapS = clampEdges ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.wrapT = clampEdges ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.channel = channel;
  tex.needsUpdate = true;
  return tex;
}

function finalizeCanvas(canvas, repeatX = 1, repeatY = 1, isColor = true, clampEdges = false) {
  if (!canvas) {
    return makeFallbackDataTexture(repeatX, repeatY, isColor, clampEdges);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = clampEdges ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.wrapT = clampEdges ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function seededRandTex(seed) {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

const solidPlaceholderCache = new Map();
function getSolidPlaceholderCanvas(rgba) {
  if (!IS_BROWSER) return null;
  const key = rgba.join(',');
  if (solidPlaceholderCache.has(key)) return solidPlaceholderCache.get(key);
  const [c, ctx] = makeCanvas(2, 2);
  if (ctx) {
    ctx.fillStyle = `rgba(${rgba[0]},${rgba[1]},${rgba[2]},${(rgba[3] ?? 255) / 255})`;
    ctx.fillRect(0, 0, 2, 2);
  }
  solidPlaceholderCache.set(key, c);
  return c;
}

/**
 * Draws an immediate procedural RGBA botanical foliage canvas so alpha-cutout
 * trees, shrubs, palms, ivy, wisteria, and grass tufts ALWAYS render lush leaves
 * from frame 0 — even while remote PNGs are still streaming or if a proxy drops them.
 */
function makeFoliagePlaceholderCanvas(kind) {
  if (!IS_BROWSER) return null;
  const size = kind === 'contactShadow' ? 128 : 256;
  const [c, ctx] = makeCanvas(size, size);
  if (!ctx) return c;
  ctx.clearRect(0, 0, size, size);
  const w = size;
  const h = size;
  const cx = w * 0.5;
  const cy = h * 0.5;

  if (kind === 'contactShadow') {
    const grad = ctx.createRadialGradient(cx, cy, w * 0.06, cx, cy, w * 0.48);
    grad.addColorStop(0.0, 'rgba(12, 16, 12, 0.52)');
    grad.addColorStop(0.55, 'rgba(14, 18, 14, 0.28)');
    grad.addColorStop(1.0, 'rgba(14, 18, 14, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    return c;
  }

  if (kind === 'grassTuft') {
    const cols = ['#466c2b', '#567f34', '#65903c', '#3c6025'];
    for (let i = 0; i < 24; i++) {
      const f = i / 23;
      const bx = w * (0.14 + f * 0.72);
      const lean = (f - 0.5) * w * 0.42 + (seededRandTex(i * 11.3) - 0.5) * w * 0.14;
      const tipY = h * (0.10 + seededRandTex(i * 7.1) * 0.34);
      ctx.strokeStyle = cols[i % cols.length];
      ctx.lineWidth = w * 0.032;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(bx, h * 0.96);
      ctx.quadraticCurveTo(bx + lean * 0.35, h * 0.55, bx + lean, tipY);
      ctx.stroke();
    }
    return c;
  }

  if (kind === 'wisteria') {
    const topCols = ['#3c722d', '#4c8637', '#5a9440'];
    for (let i = 0; i < 18; i++) {
      const lx = w * (0.15 + seededRandTex(i * 5.7) * 0.70);
      const ly = h * (0.08 + seededRandTex(i * 9.1) * 0.28);
      ctx.fillStyle = topCols[i % topCols.length];
      ctx.beginPath();
      ctx.ellipse(lx, ly, w * 0.085, h * 0.055, seededRandTex(i * 3.3) * 3.1, 0, Math.PI * 2);
      ctx.fill();
    }
    const blCols = ['#9c74d4', '#b18be2', '#c5a5ee', '#8a62c4'];
    for (let s = 0; s < 5; s++) {
      const sx = w * (0.20 + s * 0.15);
      for (let b = 0; b < 11; b++) {
        const bf = b / 10;
        const bx = sx + (seededRandTex(s * 17 + b * 3) - 0.5) * w * 0.10 * (1 - bf * 0.5);
        const by = h * (0.24 + bf * 0.66);
        const br = w * (0.048 - bf * 0.018);
        ctx.fillStyle = blCols[(s + b) % blCols.length];
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    return c;
  }

  if (kind === 'palm') {
    const baseX = w * 0.5;
    const baseY = h * 0.96;
    const fanCy = h * 0.62;
    ctx.strokeStyle = '#5c6b36';
    ctx.lineWidth = w * 0.042;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(baseX, baseY);
    ctx.lineTo(baseX, fanCy);
    ctx.stroke();
    const cols = ['#3f742e', '#4d8637', '#5a943e', '#376828'];
    for (let i = 0; i < 23; i++) {
      const f = i / 22;
      const ang = -Math.PI * 0.94 + f * (Math.PI * 0.88);
      const len = h * (0.44 + (1.0 - Math.abs(f - 0.5) * 0.58) * 0.15);
      const midW = w * 0.036;
      const tipX = baseX + Math.cos(ang) * len;
      const tipY = fanCy + Math.sin(ang) * len;
      const px = -Math.sin(ang) * midW;
      const py = Math.cos(ang) * midW;
      const mx = baseX + Math.cos(ang) * len * 0.46;
      const my = fanCy + Math.sin(ang) * len * 0.46;
      ctx.fillStyle = cols[i % cols.length];
      ctx.beginPath();
      ctx.moveTo(baseX, fanCy);
      ctx.lineTo(mx + px, my + py);
      ctx.lineTo(tipX, tipY);
      ctx.lineTo(mx - px, my - py);
      ctx.closePath();
      ctx.fill();
    }
    return c;
  }

  if (kind === 'cedar' || kind === 'pine' || kind === 'cypress') {
    const isCypress = kind === 'cypress';
    const isCedar = kind === 'cedar';
    const cols = isCedar
      ? ['#285632', '#32663c', '#3d7845', '#4c8a4f', '#5a9858']
      : isCypress
        ? ['#265228', '#316531', '#3d7739', '#4b8843']
        : ['#305f27', '#3d7430', '#4e893a', '#609c44'];
    const sprays = isCypress ? 28 : 34;
    for (let i = 0; i < sprays; i++) {
      const rFrac = Math.sqrt((i + 0.5) / sprays);
      const ang = i * 2.399963;
      const sx = cx + Math.cos(ang) * rFrac * w * (isCypress ? 0.26 : 0.38);
      const sy = cy + Math.sin(ang) * rFrac * h * (isCypress ? 0.39 : 0.35);
      const needles = isCedar ? 14 : 11;
      const baseLen = (isCedar ? 0.145 : isCypress ? 0.115 : 0.155) * w;
      for (let n = 0; n < needles; n++) {
        const na = isCypress
          ? -Math.PI * 0.5 + (n / (needles - 1) - 0.5) * 1.45
          : (n / needles) * Math.PI * 2 + seededRandTex(i * 17 + n) * 0.4;
        const nLen = baseLen * (0.68 + seededRandTex(i * 23 + n) * 0.52);
        ctx.strokeStyle = cols[(i + n) % cols.length];
        ctx.lineWidth = isCypress ? 4.4 : isCedar ? 3.4 : 3.0;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + Math.cos(na) * nLen, sy + Math.sin(na) * nLen);
        ctx.stroke();
      }
    }
    return c;
  }

  // Default: broadleaf / ivy cluster
  const count = kind === 'ivy' ? 30 : 38;
  const cols = kind === 'ivy'
    ? ['#2e5d25', '#3c7630', '#4a8a39', '#5a9b43', '#447f35']
    : ['#315f26', '#3e7731', '#4d8c3b', '#5fa044', '#6cab4a'];
  for (let i = 0; i < count; i++) {
    const rFrac = Math.sqrt((i + 0.5) / count);
    const ang = i * 2.399963 + (kind === 'ivy' ? 0.5 : 0.0);
    const dist = rFrac * w * 0.37;
    const lx = cx + Math.cos(ang) * dist;
    const ly = cy + Math.sin(ang) * dist;
    const lLen = (kind === 'ivy' ? 0.15 : 0.165) * w * (0.8 + seededRandTex(i * 11.3) * 0.42);
    const lWid = lLen * (kind === 'ivy' ? 0.84 : 0.68);
    const rot = ang + (seededRandTex(i * 7.1) - 0.5) * 0.9;
    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(rot);
    ctx.fillStyle = cols[Math.min(cols.length - 1, Math.floor(rFrac * cols.length * 0.9 + seededRandTex(i * 3.7) * 1.3))];
    ctx.beginPath();
    ctx.moveTo(-lLen * 0.48, 0);
    ctx.bezierCurveTo(-lLen * 0.12, -lWid * 0.68, lLen * 0.25, -lWid * 0.46, lLen * 0.52, 0);
    ctx.bezierCurveTo(lLen * 0.25, lWid * 0.46, -lLen * 0.12, lWid * 0.68, -lLen * 0.48, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  return c;
}

/**
 * Prioritized, concurrency-limited, auto-retrying texture loader hooked into
 * THREE.DefaultLoadingManager:
 * - Pre-populates every texture with an immediate HTMLCanvasElement placeholder
 *   (procedural botanical leaves for foliage cutouts, neutral flat normal/ORM for PBR)
 *   so trees NEVER render bare while textures stream or if a remote proxy drops a file.
 * - Limits in-flight image fetches to 12 concurrent requests ordered by priority
 *   (0 = foliage + core roads/ground, 1 = hero facades, 2 = context/roofs, 3 = PBR maps)
 *   and automatically retries transient HTTP/proxy errors up to 3 times.
 * - Safely falls back to a 1x1 DataTexture during headless Node.js geometry audits.
 */
function createPhotoLoader() {
  const mgr = THREE.DefaultLoadingManager;
  const cache = new Map();
  const queue = [];
  const MAX_CONCURRENT = 12;
  const MAX_RETRIES = 3;
  let active = 0;
  let pumpScheduled = false;

  function schedulePump() {
    if (pumpScheduled) return;
    pumpScheduled = true;
    Promise.resolve().then(() => {
      pumpScheduled = false;
      pump();
    });
  }

  function startJob(job) {
    active++;
    let attempt = 0;

    const loadOnce = () => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => {
        // Release immutable WebGL2 texStorage2D allocated for the placeholder canvas
        // so Three.js cleanly allocates fresh storage matching img.width x img.height.
        job.tex.dispose();
        job.tex.image = img;
        job.tex.needsUpdate = true;
        active--;
        mgr.itemEnd(job.url);
        pump();
      };
      img.onerror = () => {
        if (attempt < MAX_RETRIES) {
          attempt++;
          const delayMs = 300 * attempt * attempt;
          setTimeout(loadOnce, delayMs);
          return;
        }
        active--;
        mgr.itemError(job.url);
        mgr.itemEnd(job.url);
        pump();
      };
      img.src = attempt === 0 ? job.url : `${job.url}${job.url.includes('?') ? '&' : '?'}r=${attempt}`;
    };

    loadOnce();
  }

  function pump() {
    if (queue.length > 1) {
      queue.sort((a, b) => a.priority - b.priority || a.seq - b.seq);
    }
    while (active < MAX_CONCURRENT && queue.length > 0) {
      startJob(queue.shift());
    }
  }

  let seqCounter = 0;

  return function loadPhoto(
    url,
    {
      repeatX = 1,
      repeatY = 1,
      isColor = true,
      clampEdges = false,
      anisotropy = 8,
      channel = 0,
      fallbackPixel = COLOR_FALLBACK,
      priority = 2,
      foliagePlaceholder = null,
    } = {}
  ) {
    if (!IS_BROWSER) {
      return makeFallbackDataTexture(repeatX, repeatY, isColor, clampEdges, channel, fallbackPixel);
    }
    const cacheKey = `${url}|${repeatX}|${repeatY}|${isColor ? 1 : 0}|${clampEdges ? 1 : 0}|${channel}`;
    if (cache.has(cacheKey)) {
      return cache.get(cacheKey);
    }

    const placeholderCanvas = foliagePlaceholder
      ? makeFoliagePlaceholderCanvas(foliagePlaceholder)
      : getSolidPlaceholderCanvas(fallbackPixel || COLOR_FALLBACK);

    const tex = new THREE.Texture(placeholderCanvas);
    tex.wrapS = clampEdges ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    tex.wrapT = clampEdges ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.channel = channel;
    tex.anisotropy = anisotropy;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    cache.set(cacheKey, tex);

    mgr.itemStart(url);
    queue.push({ url, tex, priority, seq: seqCounter++ });
    schedulePump();
    return tex;
  };
}

/**
 * Creates a crisp bilingual Georgian + English canvas signboard texture.
 */
export function makeCustomSignTexture({
  w = 512,
  h = 128,
  bg = '#1c2b24',
  fg = '#f4ead2',
  accent = '#d9a44e',
  borderColor = null,
  topText = '',
  bottomText = '',
  singleLine = false,
  fontWeight = 'bold',
  topSize = 40,
  bottomSize = 24,
  transparentBg = false,
}) {
  const [c, ctx] = makeCanvas(w, h);
  if (ctx) {
    if (!transparentBg) {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
    }
    if (borderColor) {
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = 6;
      ctx.strokeRect(6, 6, w - 12, h - 12);
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = fg;
    if (singleLine || !bottomText) {
      ctx.font = `${fontWeight} ${topSize}px "Plus Jakarta Sans", "Noto Sans Georgian", sans-serif`;
      ctx.fillText(topText, w * 0.5, h * 0.52, w - 24);
    } else {
      ctx.font = `${fontWeight} ${topSize}px "Plus Jakarta Sans", "Noto Sans Georgian", sans-serif`;
      ctx.fillText(topText, w * 0.5, h * 0.36, w - 24);
      ctx.fillStyle = accent;
      ctx.font = `700 ${bottomSize}px "Plus Jakarta Sans", "Noto Sans Georgian", sans-serif`;
      ctx.fillText(bottomText, w * 0.5, h * 0.75, w - 24);
    }
  }
  return finalizeCanvas(c, 1, 1, true, true);
}

/**
 * Loads real photographic, perspective-rectified June-2026 Google Street View &
 * Wikimedia Commons textures for Bike Around Tskaltubo, plus seamless PBR surface
 * normal/ORM maps, per-facade normal/ORM maps, botanical cutout RGBA atlases,
 * seamless bark maps, and contact shadow decals.
 *
 * Maintains 100% backwards-compatible export shape for landmarks.js, roadsAndWater.js,
 * terrain.js, and propsAndLife.js.
 */
export function createTskaltuboTextures() {
  const loadPhoto = createPhotoLoader();

  // =========================================================================
  // 1. PHOTOGRAPHIC GROUND, ROADS, SIDEWALKS, WALLS & ROOFS
  // =========================================================================
  const coreSurf = { repeatX: 1, repeatY: 1, priority: 0 };
  const grass = loadPhoto('/textures/materials/grass_real.jpg', coreSurf);
  const asphaltPlain = loadPhoto('/textures/materials/asphalt_plain_real.jpg', coreSurf);
  const asphaltPrimary = loadPhoto('/textures/materials/asphalt_primary_real.jpg', coreSurf);
  const asphaltLocal = asphaltPlain;
  const sidewalkConcrete = loadPhoto('/textures/materials/sidewalk_concrete.jpg', coreSurf);
  const curbConcrete = loadPhoto('/textures/materials/curb_concrete.jpg', coreSurf);
  const paverForecourt = loadPhoto('/textures/materials/paver_forecourt.jpg', coreSurf);
  const parkPaver = paverForecourt;
  const zebraCrosswalk = loadPhoto('/textures/materials/zebra_crosswalk_real.jpg', { repeatX: 1, repeatY: 1, clampEdges: true, priority: 0 });
  const stoneWallAvaliani = loadPhoto('/textures/materials/stone_wall_avaliani.jpg', { repeatX: 1, repeatY: 1, priority: 1 });
  const stonePlinth = stoneWallAvaliani;
  const limestoneAshlar = loadPhoto('/textures/materials/limestone_ashlar.jpg', { repeatX: 1, repeatY: 1, priority: 1 });
  const cinderBlock = loadPhoto('/textures/materials/cinder_block_real.jpg', { repeatX: 1, repeatY: 1, priority: 1 });
  const stucco = loadPhoto('/textures/materials/stucco_real.jpg', coreSurf);

  // Photographic Roof Textures
  const roofTerracotta = loadPhoto('/textures/materials/roof_terracotta_real.jpg', { repeatX: 2, repeatY: 2, priority: 2 });
  const roofMinerRust = loadPhoto('/textures/materials/roof_miner_rust_real.jpg', { repeatX: 2, repeatY: 2, priority: 2 });
  const roofCharcoalSeam = loadPhoto('/textures/materials/roof_charcoal_seam_real.jpg', { repeatX: 2, repeatY: 2, priority: 2 });
  const roofAsbestosCorrugated = loadPhoto('/textures/materials/roof_asbestos_real.jpg', { repeatX: 2, repeatY: 2, priority: 2 });
  const roofCopperScallop = loadPhoto('/textures/materials/roof_copper_scallop_real.jpg', { repeatX: 3, repeatY: 2, priority: 1 });

  // Stadium & Cold Lake / Tsivi Tba Surface Materials
  const stadiumPitchTurf = loadPhoto('/textures/materials/stadium_pitch_turf.jpg', { repeatX: 1, repeatY: 1, priority: 1 });
  const stadiumTrackRed = loadPhoto('/textures/materials/stadium_track_red.jpg', { repeatX: 1, repeatY: 1, priority: 1 });
  const lakesideCobble = loadPhoto('/textures/materials/lakeside_cobble.jpg', { repeatX: 1, repeatY: 1, priority: 1 });
  const woodPierPlanks = loadPhoto('/textures/materials/wood_pier_planks.jpg', { repeatX: 1, repeatY: 1, priority: 1 });
  const bambooFence = loadPhoto('/textures/materials/bamboo_fence.jpg', { repeatX: 1, repeatY: 1, priority: 1 });

  // Derived Linear Grayscale Bump Maps (kept intact for backwards compatibility; streamed last)
  const bump = {
    asphalt: loadPhoto('/textures/materials/asphalt_bump.jpg', { repeatX: 1, repeatY: 1, isColor: false, priority: 3 }),
    sidewalk: loadPhoto('/textures/materials/sidewalk_bump.jpg', { repeatX: 1, repeatY: 1, isColor: false, priority: 3 }),
    curb: loadPhoto('/textures/materials/curb_bump.jpg', { repeatX: 1, repeatY: 1, isColor: false, priority: 3 }),
    paver: loadPhoto('/textures/materials/paver_bump.jpg', { repeatX: 1, repeatY: 1, isColor: false, priority: 3 }),
    stone: loadPhoto('/textures/materials/stone_bump.jpg', { repeatX: 1, repeatY: 1, isColor: false, priority: 3 }),
    limestone: loadPhoto('/textures/materials/limestone_bump.jpg', { repeatX: 1, repeatY: 1, isColor: false, priority: 3 }),
    cinder: loadPhoto('/textures/materials/cinder_bump.jpg', { repeatX: 1, repeatY: 1, isColor: false, priority: 3 }),
    roof: loadPhoto('/textures/materials/roof_bump.jpg', { repeatX: 2, repeatY: 2, isColor: false, priority: 3 }),
    stucco: loadPhoto('/textures/materials/stucco_bump.jpg', { repeatX: 1, repeatY: 1, isColor: false, priority: 3 }),
    grass: loadPhoto('/textures/materials/grass_bump.jpg', { repeatX: 1, repeatY: 1, isColor: false, priority: 3 }),
  };

  // Tangent-Space RGB Normal Maps (NoColorSpace, RepeatWrapping, subsampling=0)
  const normalOpts = (rx = 1, ry = 1) => ({
    repeatX: rx,
    repeatY: ry,
    isColor: false,
    clampEdges: false,
    fallbackPixel: NORMAL_FALLBACK,
    priority: 3,
  });
  const waterNormal = loadPhoto('/textures/materials/water_normal.jpg', { ...normalOpts(), priority: 1 });
  const normals = {
    asphalt: loadPhoto('/textures/materials/asphalt_normal.jpg', normalOpts()),
    sidewalk: loadPhoto('/textures/materials/sidewalk_normal.jpg', normalOpts()),
    curb: loadPhoto('/textures/materials/curb_normal.jpg', normalOpts()),
    paver: loadPhoto('/textures/materials/paver_normal.jpg', normalOpts()),
    stone: loadPhoto('/textures/materials/stone_normal.jpg', normalOpts()),
    limestone: loadPhoto('/textures/materials/limestone_normal.jpg', normalOpts()),
    cinder: loadPhoto('/textures/materials/cinder_normal.jpg', normalOpts()),
    roof: loadPhoto('/textures/materials/roof_normal.jpg', normalOpts(2, 2)),
    stucco: loadPhoto('/textures/materials/stucco_normal.jpg', normalOpts()),
    grass: loadPhoto('/textures/materials/grass_normal.jpg', normalOpts()),
    water: waterNormal,
    waterNormal,
    stadiumPitchTurf: loadPhoto('/textures/materials/stadium_pitch_turf_normal.jpg', normalOpts()),
    stadiumTrackRed: loadPhoto('/textures/materials/stadium_track_red_normal.jpg', normalOpts()),
    lakesideCobble: loadPhoto('/textures/materials/lakeside_cobble_normal.jpg', normalOpts()),
    woodPierPlanks: loadPhoto('/textures/materials/wood_pier_planks_normal.jpg', normalOpts()),
    bambooFence: loadPhoto('/textures/materials/bamboo_fence_normal.jpg', normalOpts()),
  };

  // Linear Packed Surface ORM Maps (R=AO, G=Roughness, B=Metalness, NoColorSpace, channel=0)
  const ormOpts = (rx = 1, ry = 1) => ({
    repeatX: rx,
    repeatY: ry,
    isColor: false,
    clampEdges: false,
    channel: 0,
    fallbackPixel: ORM_FALLBACK,
    priority: 3,
  });
  const orm = {
    asphalt: loadPhoto('/textures/materials/asphalt_orm.jpg', ormOpts()),
    sidewalk: loadPhoto('/textures/materials/sidewalk_orm.jpg', ormOpts()),
    curb: loadPhoto('/textures/materials/curb_orm.jpg', ormOpts()),
    paver: loadPhoto('/textures/materials/paver_orm.jpg', ormOpts()),
    stone: loadPhoto('/textures/materials/stone_orm.jpg', ormOpts()),
    limestone: loadPhoto('/textures/materials/limestone_orm.jpg', ormOpts()),
    cinder: loadPhoto('/textures/materials/cinder_orm.jpg', ormOpts()),
    roof: loadPhoto('/textures/materials/roof_orm.jpg', ormOpts(2, 2)),
    stucco: loadPhoto('/textures/materials/stucco_orm.jpg', ormOpts()),
    grass: loadPhoto('/textures/materials/grass_orm.jpg', ormOpts()),
    stadiumPitchTurf: loadPhoto('/textures/materials/stadium_pitch_turf_orm.jpg', ormOpts()),
    stadiumTrackRed: loadPhoto('/textures/materials/stadium_track_red_orm.jpg', ormOpts()),
    lakesideCobble: loadPhoto('/textures/materials/lakeside_cobble_orm.jpg', ormOpts()),
    woodPierPlanks: loadPhoto('/textures/materials/wood_pier_planks_orm.jpg', ormOpts()),
    bambooFence: loadPhoto('/textures/materials/bamboo_fence_orm.jpg', ormOpts()),
  };

  const materials = {
    grass,
    asphaltPlain,
    asphaltPrimary,
    asphaltLocal,
    sidewalkConcrete,
    curbConcrete,
    paverForecourt,
    parkPaver,
    zebraCrosswalk,
    stoneWallAvaliani,
    stonePlinth,
    limestoneAshlar,
    cinderBlock,
    stucco,
    roofTerracotta,
    roofMinerRust,
    roofCharcoalSeam,
    roofAsbestosCorrugated,
    roofCopperScallop,
    stadiumPitchTurf,
    stadiumTrackRed,
    lakesideCobble,
    woodPierPlanks,
    bambooFence,
    waterNormal,
  };

  // =========================================================================
  // 2. PHOTOGRAPHIC CONTEXT & HERO BUILDING FACADES + PER-FACADE PBR MAPS
  // =========================================================================
  const single = { clampEdges: true };
  const tiled = { clampEdges: false };

  const contextFacadeSpecs = {
    stalinistGrand: ['gen_stalinistGrand', tiled],
    sanatoriumRuinedOchre: ['gen_sanatoriumRuinedOchre', tiled],
    sanatoriumRuinedBlue: ['gen_sanatoriumRuinedBlue', tiled],
    sovietModernist: ['gen_sovietModernist', tiled],
    hotelModern: ['gen_hotelModern', tiled],
    georgianHouse: ['gen_georgianHouse', tiled],
    georgianStone: ['gen_georgianStone', tiled],
    // 8 varied authentic Imeretian Georgian context facades
    georgianHouseCream: ['gen_georgianHouseCream', tiled],
    georgianHouseOchre: ['gen_georgianHouseOchre', tiled],
    georgianHousePeach: ['gen_georgianHousePeach', tiled],
    georgianHouseMint: ['gen_georgianHouseMint', tiled],
    georgianHouseBalcony: ['gen_georgianHouseBalcony', tiled],
    georgianBrickStucco: ['gen_georgianBrickStucco', tiled],
    georgianStoneClean: ['gen_georgianStoneClean', tiled],
    bazaarShopStall: ['gen_bazaarShopStall', tiled],
  };

  const heroFacadeSpecs = {
    // Rustaveli Square, Central Park & Historic Sanatoriums
    magnolia: ['magnolia', single],
    parkHotel: ['parkHotel', tiled],
    brutalistBreeze: ['brutalistBreeze', tiled],
    postOfficeRight: ['postOfficeRight', tiled],
    brutalistPlinth: ['brutalistPlinth', tiled],
    brickNeoclassical: ['brickNeoclassical', single],
    orionBasRelief: ['orionBasRelief', single],
    hotelPrometheus: ['hotelPrometheus', tiled],
    terracottaGlass: ['terracottaGlass', { clampEdges: false, repeatX: 0.28, repeatY: 0.28 }],
    terracottaSide: ['terracottaSide', { clampEdges: false, repeatX: 0.11, repeatY: 0.11 }],
    oldUnivermag: ['oldUnivermag', tiled],
    univermagArgonauts: ['univermagArgonauts', single],
    sanatoriumMiner: ['sanatoriumMiner', tiled],
    hotelTbilisi: ['hotelTbilisi', tiled],

    // East & Mid Lado Avaliani Street
    khinkaliHouse: ['khinkaliHouse', single],
    centralHotelMigel: ['centralHotelMigel', single],
    centralHotelSide: ['centralHotelSide', single],
    houseTerracottaHip: ['houseTerracottaHip', single],
    houseMintBay: ['houseMintBay', single],
    houseBeigeLong: ['houseBeigeLong', single],
    houseOchreStairs: ['houseOchreStairs', single],
    houseCreamJerkinhead: ['houseCreamJerkinhead', single],
    houseTerracottaGable: ['houseTerracottaGable', single],
    avalianiConcreteBlock: ['avalianiConcreteBlock', tiled],

    // Commercial Corridor: Nikora -> Silknet -> Clean House -> Magniti -> School -> BoG/Sesili
    nikora: ['nikora', single],
    silknet: ['silknet', single],
    silknetSouth: ['silknetSouth', single],
    cleanHouse: ['cleanHouse', single],
    cleanHouseFastFood: ['cleanHouseFastFood', single],
    magnitiHotel: ['magnitiHotel', single],
    magnitiSide: ['magnitiSide', single],
    magnitiRearWing: ['magnitiRearWing', tiled],
    publicSchoolAvaliani: ['publicSchoolAvaliani', single],
    bankOfGeorgiaSesili: ['bankOfGeorgiaSesili', single],
    marketSesili: ['marketSesili', single],

    // Imereti Square, Central Bazaar, West Avaliani & Bus Station LLC "BUTANO"
    nikalaHotel: ['nikalaHotel', tiled],
    credoBankImereti: ['credoBankImereti', single],
    marketHallGlass: ['marketHallGlass', tiled],
    marketHallFlank: ['marketHallFlank', single],
    marketPlazaStrip: ['marketPlazaStrip', single],
    bazaarBeerGallery: ['bazaarBeerGallery', single],
    beerGallery: ['bazaarBeerGallery', single],
    bazaarMerlin: ['bazaarMerlin', single],
    bazaarMagentaGifts: ['bazaarMagentaGifts', single],
    bazaarHallWest: ['bazaarHallWest', single],
    bazaarDentalPepsi: ['bazaarDentalPepsi', single],
    marketWestAnnex2f: ['marketWestAnnex2f', tiled],
    busstationAnnex: ['busstationAnnex', tiled],
    butanoWall: ['butanoWall', single],
    butanoFascia: ['butanoFascia', single],
    butanoSide: ['butanoSide', tiled],
    avalianiWestStoneHall: ['avalianiWestStoneHall', single],
    westPeachHouse: ['westPeachHouse', single],
    houseRedTerracotta: ['houseRedTerracotta', single],

    // Akaki Tsereteli & Mertskhali Corridor
    mertskhaliGlassTower: ['mertskhaliGlassTower', tiled],
    mertskhaliDailyGround: ['mertskhaliDailyGround', single],
    mertskhaliNorthStone: ['mertskhaliNorthStone', tiled],
    tsereteli1WhiteHall: ['tsereteli1WhiteHall', single],
    chveniQalaqi: ['chveniQalaqi', single],
    roko2Hardware: ['roko2Hardware', single],
    creamShoppingGallery: ['creamShoppingGallery', single],
    apartHotelTskaltubo: ['apartHotelTskaltubo', tiled],
    lukaMagiguga: ['lukaMagiguga', single],
    brickNeoclassicalSide: ['brickNeoclassicalSide', tiled],

    // Named P0 Perimeter Landmarks
    sportsCentreVault: ['sportsCentreVault', tiled],
    sportsCentreGlass: ['sportsCentreGlass', tiled],
    hotelArgo: ['hotelArgo', single],
    tskaltuboPlaza: ['tskaltuboPlaza', tiled],
    cultureCentre: ['cultureCentre', tiled],
    churchLimestone: ['churchLimestone', tiled],
    sanatoriumIveria: ['sanatoriumIveria', tiled],
    sanatoriumGeolog: ['sanatoriumGeolog', tiled],
    sanatoriumGelati: ['sanatoriumGelati', tiled],
    sanatoriumSinatle: ['sanatoriumSinatle', tiled],
    parkHotelRear: ['parkHotelRear', tiled],
    baratashviliCivic: ['baratashviliCivic', tiled],
    cafeRetroNk: ['cafeRetroNk', single],

    // 26 May Stadium & Cold Lake / Tsivi Tba
    stadiumSwPavilion: ['stadiumSwPavilion', tiled],
    stadiumWallScallop: ['stadiumWallScallop', tiled],
    stadiumScoreboard: ['stadiumScoreboard', single],
    lakesideRestaurant: ['lakesideRestaurant', tiled],
    chefCafeKiosk: ['chefCafeKiosk', single],
  };

  const facades = {};
  const hero = {};
  const facadeNormals = {};
  const facadeOrm = {};

  for (const [key, [stem, opts]] of Object.entries(contextFacadeSpecs)) {
    facades[key] = loadPhoto(`/textures/facades/${stem}.jpg`, { ...opts, priority: 2 });
    facadeNormals[key] = loadPhoto(`/textures/facades_pbr/${stem}_n.jpg`, {
      ...opts,
      isColor: false,
      fallbackPixel: NORMAL_FALLBACK,
      priority: 3,
    });
    facadeOrm[key] = loadPhoto(`/textures/facades_pbr/${stem}_orm.jpg`, {
      ...opts,
      isColor: false,
      channel: 0,
      fallbackPixel: ORM_FALLBACK,
      priority: 3,
    });
  }

  for (const [key, [stem, opts]] of Object.entries(heroFacadeSpecs)) {
    hero[key] = loadPhoto(`/textures/facades/${stem}.jpg`, { ...opts, priority: 1 });
    facadeNormals[key] = loadPhoto(`/textures/facades_pbr/${stem}_n.jpg`, {
      ...opts,
      isColor: false,
      fallbackPixel: NORMAL_FALLBACK,
      priority: 3,
    });
    facadeOrm[key] = loadPhoto(`/textures/facades_pbr/${stem}_orm.jpg`, {
      ...opts,
      isColor: false,
      channel: 0,
      fallbackPixel: ORM_FALLBACK,
      priority: 3,
    });
  }

  // =========================================================================
  // 3. BOTANICAL CUTOUT RGBA ATLASES, SEAMLESS BARKS & CONTACT SHADOW
  // Loaded FIRST (priority 0) AND pre-seeded with instant procedural canvases
  // so trees, hedges, palms, ivy & grass ALWAYS have lush leaves from frame 0!
  // =========================================================================
  const cutoutOpts = (kind) => ({
    repeatX: 1,
    repeatY: 1,
    isColor: true,
    clampEdges: true,
    priority: 0,
    foliagePlaceholder: kind,
  });
  const barkColorOpts = { repeatX: 1, repeatY: 1, isColor: true, clampEdges: false, priority: 0 };
  const barkNormOpts = {
    repeatX: 1,
    repeatY: 1,
    isColor: false,
    clampEdges: false,
    fallbackPixel: NORMAL_FALLBACK,
    priority: 3,
  };

  const foliage = {
    broadleaf: loadPhoto('/textures/foliage/broadleaf_cluster.png', cutoutOpts('broadleaf')),
    cedar: loadPhoto('/textures/foliage/cedar_bough.png', cutoutOpts('cedar')),
    pine: loadPhoto('/textures/foliage/pine_needle.png', cutoutOpts('pine')),
    cypress: loadPhoto('/textures/foliage/cypress_frond.png', cutoutOpts('cypress')),
    palm: loadPhoto('/textures/foliage/palm_frond.png', cutoutOpts('palm')),
    ivy: loadPhoto('/textures/foliage/ivy_cluster.png', cutoutOpts('ivy')),
    wisteria: loadPhoto('/textures/foliage/wisteria_cluster.png', cutoutOpts('wisteria')),
    grassTuft: loadPhoto('/textures/foliage/grass_tuft.png', cutoutOpts('grassTuft')),
    barkDeciduous: loadPhoto('/textures/foliage/bark_deciduous.jpg', barkColorOpts),
    barkDeciduousNormal: loadPhoto('/textures/foliage/bark_deciduous_n.jpg', barkNormOpts),
    barkPine: loadPhoto('/textures/foliage/bark_pine.jpg', barkColorOpts),
    barkPineNormal: loadPhoto('/textures/foliage/bark_pine_n.jpg', barkNormOpts),
    barkPalm: loadPhoto('/textures/foliage/bark_palm.jpg', barkColorOpts),
    barkPalmNormal: loadPhoto('/textures/foliage/bark_palm_n.jpg', barkNormOpts),
    contactShadow: loadPhoto('/textures/foliage/contact_shadow.png', cutoutOpts('contactShadow')),
  };

  // Soviet Mosaic (kept for backwards compatibility)
  const [mc, mctx] = makeCanvas(256, 128);
  if (mctx) {
    const mosaicPalette = ['#1f5f7a', '#d99838', '#c64b3b', '#3b8c75', '#f0dec0', '#2b3d59'];
    for (let y = 0; y < 128; y += 8) {
      for (let x = 0; x < 256; x += 8) {
        const idx = Math.floor(Math.abs(Math.sin(x * 0.04 + Math.cos(y * 0.06) * 2.5)) * mosaicPalette.length) % mosaicPalette.length;
        mctx.fillStyle = mosaicPalette[idx];
        mctx.fillRect(x, y, 7, 7);
      }
    }
  }
  const mosaic = finalizeCanvas(mc, 1, 1);

  return {
    grass,
    asphaltPlain,
    asphaltPrimary,
    asphaltLocal,
    sidewalkConcrete,
    curbConcrete,
    paverForecourt,
    parkPaver,
    zebraCrosswalk,
    stoneWallAvaliani,
    stonePlinth,
    limestoneAshlar,
    cinderBlock,
    stucco,
    roofTerracotta,
    roofMinerRust,
    roofCharcoalSeam,
    roofAsbestosCorrugated,
    roofCopperScallop,
    stadiumPitchTurf,
    stadiumTrackRed,
    lakesideCobble,
    woodPierPlanks,
    bambooFence,
    waterNormal,
    materials,
    bump,
    normals,
    orm,
    facades,
    hero,
    facadeNormals,
    facadeOrm,
    foliage,
    mosaic,
    makeCustomSignTexture,
  };
}

export const createTextures = createTskaltuboTextures;
