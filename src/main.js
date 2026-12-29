import './style.css';
import './ui/mapStyles.css';
import * as THREE from 'three';
import { TskaltuboTerrain } from './world/terrain.js';
import { createTskaltuboTextures } from './world/textures.js';
import { buildRoadsAndWater } from './world/roadsAndWater.js';
import { buildBuildingsAndLandmarks } from './world/landmarks.js';
import { buildPropsAndLife } from './world/propsAndLife.js';
import { createSkyAndLighting } from './game/skyAndLighting.js';
import { BikeAudio } from './game/audio.js';
import { BikeController } from './game/bike.js';
import { FindsManager, ALL_DISTRICTS } from './game/finds.js';
import { AerialCityMap } from './game/cityMap.js';
import {
  TopDownTskaltuboMap,
  normalizeOrigin,
  worldToLatLon,
  latLonToWorld,
  formatLatLon,
} from './game/topDownMap.js';

const canvas = document.getElementById('game-canvas');
const loadingOverlay = document.getElementById('loading-overlay');
const loadingBar = document.getElementById('loading-bar');
const loadingStatus = document.getElementById('loading-status');
const btnStartRide = document.getElementById('btn-start-ride');

const hud = document.getElementById('hud');
const hudTime = document.getElementById('hud-time');
const hudViewLabel = document.getElementById('hud-view-label');
const hudFindsCount = document.getElementById('hud-finds-count');
const hudDistrict = document.getElementById('hud-district');
const hudStreetEn = document.getElementById('hud-street-en');
const hudStreetKa = document.getElementById('hud-street-ka');
const hudGps = document.getElementById('hud-gps');
const hudNearby = document.getElementById('hud-nearby-landmark');
const hudSpeed = document.getElementById('hud-speed');
const hudElev = document.getElementById('hud-elev');
const hudCompass = document.getElementById('hud-compass');
const hudDistance = document.getElementById('hud-distance');

const trickBanner = document.getElementById('trick-banner');
const trickName = document.getElementById('trick-name');
const trickTimer = document.getElementById('trick-timer');
const chatterBubble = document.getElementById('chatter-bubble');

const findToast = document.getElementById('find-toast');
const findToastTitle = document.getElementById('find-toast-title');
const findToastCaption = document.getElementById('find-toast-caption');

const mapOverlay = document.getElementById('map-overlay');
const mapLabelsLayer = document.getElementById('map-labels-layer');
const menuModal = document.getElementById('menu-modal');
const findsListEl = document.getElementById('finds-list');
const sliderTime = document.getElementById('slider-time');
const settingTimeDesc = document.getElementById('setting-time-desc');
const photoFlash = document.getElementById('photo-flash');

function setProgress(pct, msg) {
  loadingBar.style.width = `${pct}%`;
  loadingStatus.textContent = msg;
}

function headingToCompass(rad) {
  // In Three.js: +z is South, -z is North, +x is East, -x is West
  const deg = (((Math.atan2(Math.sin(rad), -Math.cos(rad)) * 180) / Math.PI) + 360) % 360;
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(deg / 45) % 8];
}

function parseSVTimeParam(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const s = String(raw).trim();
  if (/^\d{1,2}:\d{2}$/.test(s)) {
    const [hh, mm] = s.split(':').map(Number);
    return THREE.MathUtils.clamp(hh * 60 + mm, 0, 1439);
  }
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  // Treat values <= 24 as hours (e.g., sv_time=13 -> 13:00 = 780 mins), larger as minutes
  const mins = n <= 24 ? Math.round(n * 60) : Math.round(n);
  return THREE.MathUtils.clamp(mins, 0, 1439);
}

async function boot() {
  window.__worldReady = false;
  window.__texturesLoaded = false;

  // Hook Three.js DefaultLoadingManager before any TextureLoader requests begin
  // so Street View validation captures never render blank/unloaded photo facades.
  let texLoadStarted = false;
  let texAllLoaded = false;
  let texPending = 0;
  const texFailedUrls = [];
  const texWaiters = [];
  let onTextureUpdateHook = null;

  const mgr = THREE.DefaultLoadingManager;
  const prevOnStart = mgr.onStart;
  const prevOnProgress = mgr.onProgress;
  const prevOnLoad = mgr.onLoad;
  const prevOnError = mgr.onError;

  mgr.onStart = (url, itemsLoaded, itemsTotal) => {
    texLoadStarted = true;
    texAllLoaded = false;
    texPending = Math.max(0, itemsTotal - itemsLoaded);
    window.__texturesLoaded = false;
    if (typeof prevOnStart === 'function') prevOnStart(url, itemsLoaded, itemsTotal);
  };
  mgr.onProgress = (url, itemsLoaded, itemsTotal) => {
    texLoadStarted = true;
    texPending = Math.max(0, itemsTotal - itemsLoaded);
    if (typeof onTextureUpdateHook === 'function') onTextureUpdateHook(false);
    if (typeof prevOnProgress === 'function') prevOnProgress(url, itemsLoaded, itemsTotal);
  };
  mgr.onLoad = () => {
    texAllLoaded = true;
    texPending = 0;
    window.__texturesLoaded = true;
    if (typeof onTextureUpdateHook === 'function') onTextureUpdateHook(true);
    while (texWaiters.length) {
      const resolve = texWaiters.shift();
      resolve();
    }
    if (typeof prevOnLoad === 'function') prevOnLoad();
  };
  mgr.onError = (url) => {
    texFailedUrls.push(url);
    console.warn('[SV-Validation] Texture failed to load:', url);
    if (typeof prevOnError === 'function') prevOnError(url);
  };

  setProgress(15, 'Fetching precision 1:1 OpenStreetMap & 7m DEM micro-zone pack…');
  const resp = await fetch('/data/tskaltubo-world.json');
  const worldData = await resp.json();
  const geoOrigin = normalizeOrigin(worldData.origin);

  const roadCount = worldData.roads?.length || 0;
  const bldgCount = worldData.buildings?.length || 0;

  setProgress(35, 'Initializing 3D renderer & true 1:1 Colchis elevation terrain…');
  await new Promise((r) => setTimeout(r, 0));

  // Probe WebGL2 capabilities on an offscreen 1x1 canvas before creating WebGLRenderer
  // so outputBufferType: HalfFloatType is safely enabled only when supported.
  let isSoftwareGL = false;
  let supportsHalfFloatRT = false;
  try {
    const probeCanvas = document.createElement('canvas');
    const probeGl = probeCanvas.getContext('webgl2');
    if (probeGl) {
      const dbg = probeGl.getExtension('WEBGL_debug_renderer_info');
      const ren = dbg ? String(probeGl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : '';
      isSoftwareGL = /swiftshader|llvmpipe|software|mesa offscreen|angle.*swiftshader/i.test(ren);
      supportsHalfFloatRT = Boolean(
        probeGl.getExtension('EXT_color_buffer_float') ||
          probeGl.getExtension('EXT_color_buffer_half_float')
      );
      const loseExt = probeGl.getExtension('WEBGL_lose_context');
      if (loseExt) loseExt.loseContext();
    }
  } catch {
    // fallback conservatively
  }

  let hasHDROutput = false;
  let renderer;
  if (supportsHalfFloatRT) {
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        preserveDrawingBuffer: true, // enables P postcard screenshots
        powerPreference: 'high-performance',
        outputBufferType: THREE.HalfFloatType,
      });
      hasHDROutput = true;
    } catch {
      hasHDROutput = false;
    }
  }
  if (!renderer) {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      preserveDrawingBuffer: true, // enables P postcard screenshots
      powerPreference: 'high-performance',
    });
  }

  try {
    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const ren = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : '';
    if (ren) {
      isSoftwareGL = /swiftshader|llvmpipe|software|mesa offscreen|angle.*swiftshader/i.test(ren);
    }
  } catch {
    // ignore
  }

  let currentQuality = isSoftwareGL ? 'low' : 'standard';
  renderer.setPixelRatio(isSoftwareGL ? 1 : Math.min(window.devicePixelRatio, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);

  // Keep directional shadows enabled even on software GL (on-demand updates for SwiftShader speed)
  // Three.js r188 removed PCFSoftShadowMap in favor of PCFShadowMap
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = !isSoftwareGL;
  renderer.shadowMap.needsUpdate = true;

  // Photographic AgX tone mapping calibrated for physical Sky + PMREM IBL
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 0.90;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.12, 4800);

  const textures = createTskaltuboTextures();
  const terrain = new TskaltuboTerrain(worldData.dem);
  const terrainMesh = terrain.buildMesh(
    textures.grass,
    textures.normals?.grass || textures.bump?.grass || null,
    textures
  );
  scene.add(terrainMesh);

  setProgress(52, `Draping ${roadCount} real streets, crosswalks & Market Plaza…`);
  const roadsApi = buildRoadsAndWater(worldData, terrain, textures);
  scene.add(roadsApi.group);

  setProgress(68, `Building ${bldgCount} exact OSM footprints & Street-View hero facades…`);
  const landmarksApi = buildBuildingsAndLandmarks(worldData, terrain, textures);
  scene.add(landmarksApi.group);

  setProgress(84, 'Placing Himalayan cedars, streetlamps, traffic signals & marshrutkas…');
  const propsApi = buildPropsAndLife(worldData, terrain, roadsApi, landmarksApi, currentQuality);
  scene.add(propsApi.group);

  const skyApi = createSkyAndLighting(scene, currentQuality, renderer);

  // Native r188 HDR MSAA post-processing: ContactAOPass FIRST, then subtle HDR-only UnrealBloomPass
  let postEffects = null;
  let contactAOPass = null;
  if (hasHDROutput && typeof renderer.setEffects === 'function') {
    try {
      postEffects = skyApi.createPostEffects?.(camera, currentQuality, isSoftwareGL) || null;
      if (postEffects?.effects?.length) {
        contactAOPass = postEffects.contactAOPass || null;
        renderer.setEffects(postEffects.effects);
      }
    } catch (err) {
      console.warn('[PostFX] Native HDR post-processing unavailable, falling back to direct render:', err);
      postEffects = null;
      contactAOPass = null;
      try {
        renderer.setEffects([]);
      } catch {
        // ignore
      }
    }
  }

  const audio = new BikeAudio();
  const bike = new BikeController(scene, terrain, landmarksApi.colliders, roadsApi, audio, worldData);
  const finds = new FindsManager(landmarksApi.landmarksByKey, worldData);

  // Place bike directly on Shota Rustaveli Street outside Restaurant Magnolia & the Roundabout
  bike.teleportTo(bike.spawnInfo.x, bike.spawnInfo.z, bike.spawnInfo.heading, true);

  // State machine: 'splash' | 'intro' | 'riding' | 'topdown' | 'aerial' | 'menu' | 'sv'
  let appMode = 'splash';
  let hudHidden = false;
  let toastTimeout = null;
  let chatterTimeout = null;

  function syncMinimapVisibility() {
    const show = appMode === 'riding' && !hudHidden;
    topDownMap.setMinimapVisible(show);
  }

  function showChatter(line) {
    chatterBubble.textContent = line;
    chatterBubble.classList.remove('hidden');
    clearTimeout(chatterTimeout);
    chatterTimeout = setTimeout(() => chatterBubble.classList.add('hidden'), 4200);
  }

  function computeLandmarkHeading(x, z) {
    let best = null;
    let bestD = 62;
    for (const lm of Object.values(landmarksApi.landmarksByKey || {})) {
      const d = Math.hypot(lm.cx - x, lm.cz - z);
      if (d > 4 && d < bestD) {
        bestD = d;
        best = lm;
      }
    }
    return best ? Math.atan2(best.cx - x, best.cz - z) : null;
  }

  const cityMap = new AerialCityMap(
    camera,
    canvas,
    terrain,
    landmarksApi.landmarksByKey,
    worldData,
    mapLabelsLayer,
    (x, z) => {
      bike.teleportTo(x, z, computeLandmarkHeading(x, z));
      topDownMap.updatePlayer(bike.pos.x, bike.pos.z, bike.heading, 0);
      appMode = 'riding';
      mapOverlay.classList.add('hidden');
      hud.classList.remove('hidden');
      syncMinimapVisibility();
    }
  );

  // Exact 1:1 Top-Down Map + Always-Visible Corner Minimap
  const topDownMap = new TopDownTskaltuboMap({
    worldData,
    terrain,
    landmarksByKey: landmarksApi.landmarksByKey,
    bindKeyboard: false,
    onTeleport: (x, z) => {
      bike.teleportTo(x, z, computeLandmarkHeading(x, z));
      topDownMap.updatePlayer(bike.pos.x, bike.pos.z, bike.heading, 0);
      appMode = 'riding';
      mapOverlay.classList.add('hidden');
      menuModal.classList.add('hidden');
      hud.classList.remove('hidden');
      syncMinimapVisibility();
      const elev = terrain.getRealElevation(bike.pos.x, bike.pos.z).toFixed(1);
      const nr = roadsApi.getNearestRoad(bike.pos.x, bike.pos.z, true);
      const where = nr && nr.dist < 50 && nr.nameEn ? nr.nameEn : 'Tskaltubo';
      showChatter(`Dropped onto ${where} (${elev} m ASL).`);
    },
    onOpen: () => {
      if (appMode === 'splash' || appMode === 'intro') {
        topDownMap.close();
        return;
      }
      cityMap.closeImmediate();
      mapOverlay.classList.add('hidden');
      menuModal.classList.add('hidden');
      hud.classList.add('hidden');
      appMode = 'topdown';
    },
    onClose: () => {
      if (appMode === 'topdown') {
        appMode = 'riding';
        hud.classList.remove('hidden');
        syncMinimapVisibility();
      }
    },
    onSwitchToAerial: () => {
      openAerialMap();
    },
    getPlayerState: () => ({
      x: bike.pos.x,
      z: bike.pos.z,
      heading: bike.heading,
      speedKmh: Math.round(Math.abs(bike.speed) * 3.6),
    }),
  });

  // Hide minimap during splash/intro; sync initial player marker
  topDownMap.setMinimapVisible(false);
  topDownMap.updatePlayer(bike.pos.x, bike.pos.z, bike.heading, 0);

  // Position aerial preview camera nicely over Magnolia, Rustaveli Roundabout, Prometheus & Sanatorium Miner
  camera.position.set(145, 145, 290);
  camera.lookAt(50, 14, 40);

  function applyTimeOfDay(mins) {
    const info = skyApi.setTimeOfDay(mins);
    landmarksApi.setNightFactor(info.nightFactor);
    propsApi.setNightFactor(info.nightFactor);
    propsApi.setSunDirection?.(info.sunDir);
    bike.setNightFactor(info.nightFactor);
    if (!renderer.shadowMap.autoUpdate) renderer.shadowMap.needsUpdate = true;
    hudTime.textContent = `${info.clock} · ${info.label}`;
    settingTimeDesc.textContent = `${info.clock} · ${info.label} across Tskaltubo`;
    sliderTime.value = String(mins);
  }
  applyTimeOfDay(930); // 3:30 PM warm Imeretian afternoon

  function showFindToast(item) {
    audio.playFindChime();
    findToastTitle.textContent = item.title;
    findToastCaption.textContent = item.caption;
    findToast.classList.remove('hidden');
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => findToast.classList.add('hidden'), 5600);
    updateFindsUI();
  }

  function updateFindsUI() {
    const total = finds.items.length;
    const count = finds.foundIds.size;
    hudFindsCount.textContent = `${count} / ${total}`;
    document.getElementById('stat-finds').textContent = `${count} / ${total}`;
    document.getElementById('stat-districts').textContent = `${finds.visitedDistricts.size} / ${ALL_DISTRICTS.length}`;
    document.getElementById('stat-distance').textContent = `${(bike.distanceMeters / 1000).toFixed(2)} km`;
    document.getElementById('stat-wheelie').textContent = `${bike.bestWheelie.toFixed(1)}s`;

    // Render grouped Finds list inside Esc menu
    const groups = new Map();
    for (const item of finds.items) {
      if (!groups.has(item.group)) groups.set(item.group, []);
      groups.get(item.group).push(item);
    }
    let html = '';
    for (const [grp, items] of groups.entries()) {
      const doneInGrp = items.filter((i) => finds.foundIds.has(i.id)).length;
      html += `<div class="finds-group-title">${grp} (${doneInGrp}/${items.length})</div><div class="finds-group-grid">`;
      for (const item of items) {
        const found = finds.foundIds.has(item.id);
        html += `
          <div class="find-item ${found ? 'found' : ''}">
            <div class="find-item-head">
              <span class="find-item-title">${item.title}</span>
              <span class="find-item-badge">${found ? 'FOUND' : 'HINT'}</span>
            </div>
            <div class="find-item-hint">${found ? item.caption : item.hint}</div>
          </div>`;
      }
      html += '</div>';
    }
    findsListEl.innerHTML = html;
  }
  updateFindsUI();

  function openMenu(tabName = 'finds') {
    if (appMode === 'splash' || appMode === 'intro') return;
    if (topDownMap.isOpen()) topDownMap.close();
    cityMap.closeImmediate();
    appMode = 'menu';
    mapOverlay.classList.add('hidden');
    menuModal.classList.remove('hidden');
    syncMinimapVisibility();
    updateFindsUI();
    document.querySelectorAll('.modal-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabName));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tabName}`));
  }

  function closeMenu() {
    menuModal.classList.add('hidden');
    appMode = 'riding';
    hud.classList.remove('hidden');
    syncMinimapVisibility();
  }

  function openTopDownMap() {
    if (appMode === 'splash' || appMode === 'intro') return;
    cityMap.closeImmediate();
    mapOverlay.classList.add('hidden');
    menuModal.classList.add('hidden');
    hud.classList.add('hidden');
    appMode = 'topdown';
    topDownMap.open();
  }

  function openAerialMap() {
    if (appMode === 'splash' || appMode === 'intro') return;
    if (topDownMap.isOpen()) topDownMap.close();
    menuModal.classList.add('hidden');
    hud.classList.add('hidden');
    appMode = 'aerial';
    syncMinimapVisibility();
    mapOverlay.classList.remove('hidden');
    cityMap.open(bike.pos);
  }

  function closeAerialToRide() {
    if (appMode !== 'aerial') return;
    cityMap.dropTo(bike.pos.x, bike.pos.z);
  }

  function togglePrimaryMap() {
    if (appMode === 'splash' || appMode === 'intro') return;
    if (appMode === 'topdown') {
      topDownMap.close();
    } else if (appMode === 'aerial') {
      closeAerialToRide();
    } else {
      openTopDownMap();
    }
  }

  function toggleMapViewMode() {
    if (appMode === 'splash' || appMode === 'intro' || appMode === 'menu') return;
    if (appMode === 'topdown') {
      topDownMap.close();
      openAerialMap();
    } else if (appMode === 'aerial') {
      openTopDownMap();
    } else if (appMode === 'riding') {
      openAerialMap();
    }
  }

  // Landmark proximity list for live HUD nearby callout & postcard logging
  const namedLandmarks = Object.values(landmarksApi.landmarksByKey);

  function findNearestLandmark(x, z, maxDist = 95) {
    let nearLm = null;
    let nearLmDist = maxDist;
    for (const lm of namedLandmarks) {
      const d = Math.hypot(x - lm.cx, z - lm.cz);
      if (d < nearLmDist) {
        nearLmDist = d;
        nearLm = lm;
      }
    }
    return nearLm ? { lm: nearLm, dist: nearLmDist } : null;
  }

  function takePhoto() {
    audio.playShutter();
    photoFlash.classList.add('flash');
    requestAnimationFrame(() => {
      setTimeout(() => photoFlash.classList.remove('flash'), 60);
    });
    const prevHud = hud.classList.contains('hud-hidden');
    hud.classList.add('hud-hidden');
    topDownMap.setMinimapVisible(false);
    if (!renderer.shadowMap.autoUpdate) renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera);
    try {
      const link = document.createElement('a');
      link.download = `tskaltubo-ride-${Date.now()}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
    } catch {
      // ignore download block
    }
    if (!prevHud) hud.classList.remove('hud-hidden');
    syncMinimapVisibility();
    const near = findNearestLandmark(bike.pos.x, bike.pos.z, 95);
    if (near) {
      finds.recordPhoto(near.lm.lm || near.lm.key || near.lm.nameEn);
      showChatter(`Postcard saved near ${near.lm.nameEn}.`);
    } else {
      showChatter('Postcard photo saved.');
    }
  }

  function setQuality(q) {
    currentQuality = q;
    const pr = q === 'low' ? 1 : q === 'high' ? Math.min(window.devicePixelRatio, 2) : Math.min(window.devicePixelRatio, 1.5);
    renderer.setPixelRatio(isSoftwareGL ? 1 : pr);
    renderer.shadowMap.enabled = true;
    skyApi.setQuality?.(q);
    postEffects?.setQuality?.(q, isSoftwareGL);
    if (!renderer.shadowMap.autoUpdate) renderer.shadowMap.needsUpdate = true;
    document.querySelectorAll('.quality-btn').forEach((b) => b.classList.toggle('active', b.dataset.q === q));
  }

  function startExperience() {
    if (appMode !== 'splash') return;
    audio.unlock();
    loadingOverlay.classList.add('fade-out');
    setTimeout(() => loadingOverlay.classList.add('hidden'), 650);
    appMode = 'intro';
    cityMap.playIntroSwoop(bike.pos, bike.heading, () => {
      appMode = 'riding';
      hud.classList.remove('hidden');
      syncMinimapVisibility();
      showChatter('Outside Restaurant Magnolia & Rustaveli Roundabout — pedal with W toward Prometheus, Sanatorium Miner, Avaliani St & Tskaltubo Market.');
    });
  }

  // Reveal Start Ride button once world is built
  setProgress(100, `Tskaltubo 1:1 ready · ${bldgCount} buildings · ${roadCount} streets · 7m DEM`);
  btnStartRide.classList.remove('hidden');
  btnStartRide.addEventListener('click', startExperience);

  // Keyboard controls
  window.addEventListener('keydown', (e) => {
    // Allow typing inside Top-Down Map sidebar search box without triggering game hotkeys
    const activeTag = document.activeElement?.tagName;
    if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') {
      if (e.code === 'Escape') {
        document.activeElement.blur();
        if (appMode === 'topdown') topDownMap.close();
      }
      return;
    }

    if (appMode === 'splash' && (e.code === 'Enter' || e.code === 'Space')) {
      e.preventDefault();
      startExperience();
      return;
    }

    bike.keys[e.code] = true;

    if (e.code === 'Escape') {
      if (appMode === 'menu') closeMenu();
      else if (appMode === 'topdown') topDownMap.close();
      else if (appMode === 'aerial') closeAerialToRide();
      else if (appMode === 'riding') openMenu('finds');
      return;
    }

    if (e.code === 'KeyM' && (appMode === 'riding' || appMode === 'topdown' || appMode === 'aerial')) {
      e.preventDefault();
      togglePrimaryMap();
      return;
    }

    if (e.code === 'Tab' && (appMode === 'riding' || appMode === 'topdown' || appMode === 'aerial')) {
      e.preventDefault();
      toggleMapViewMode();
      return;
    }

    if (appMode !== 'riding') return;

    audio.unlock();

    if (e.code === 'Space') {
      e.preventDefault();
      bike.triggerHop();
    } else if (e.code === 'KeyB') {
      bike.ringBell();
      finds.recordBell(timer.getElapsed());
    } else if (e.code === 'KeyV') {
      const m = bike.toggleView();
      hudViewLabel.textContent = m === 'handlebar' ? 'Handlebar' : 'Behind';
      document.getElementById('opt-cam-fp').classList.toggle('active', m === 'handlebar');
      document.getElementById('opt-cam-tp').classList.toggle('active', m === 'behind');
    } else if (e.code === 'KeyR') {
      bike.snapToNearestRoad();
      showChatter('Snapped cleanly back onto the nearest Tskaltubo road.');
    } else if (e.code === 'KeyP') {
      takePhoto();
    } else if (e.code === 'KeyH') {
      hudHidden = !hudHidden;
      hud.classList.toggle('hud-hidden', hudHidden);
      syncMinimapVisibility();
    }
  });

  window.addEventListener('keyup', (e) => {
    bike.keys[e.code] = false;
  });

  // Touch Controls (Hold anywhere to pedal, slide horizontally to steer)
  let touchOriginX = null;
  canvas.addEventListener('touchstart', (e) => {
    if (appMode !== 'riding') return;
    audio.unlock();
    bike.touchPedal = true;
    touchOriginX = e.touches[0].clientX;
  });
  canvas.addEventListener('touchmove', (e) => {
    if (appMode !== 'riding' || touchOriginX === null) return;
    const dx = e.touches[0].clientX - touchOriginX;
    bike.touchSteer = THREE.MathUtils.clamp(-dx / 90, -1, 1);
  });
  canvas.addEventListener('touchend', () => {
    bike.touchPedal = false;
    bike.touchSteer = 0;
    touchOriginX = null;
  });

  // UI Button Bindings
  document.getElementById('btn-map').addEventListener('click', togglePrimaryMap);
  document.getElementById('btn-close-map').addEventListener('click', closeAerialToRide);
  document.getElementById('btn-switch-topdown').addEventListener('click', openTopDownMap);
  document.getElementById('btn-view').addEventListener('click', () => {
    const m = bike.toggleView();
    hudViewLabel.textContent = m === 'handlebar' ? 'Handlebar' : 'Behind';
    document.getElementById('opt-cam-fp').classList.toggle('active', m === 'handlebar');
    document.getElementById('opt-cam-tp').classList.toggle('active', m === 'behind');
  });
  document.getElementById('btn-finds').addEventListener('click', () => openMenu('finds'));
  document.getElementById('btn-menu').addEventListener('click', () => openMenu('settings'));
  document.getElementById('btn-resume').addEventListener('click', closeMenu);

  document.querySelectorAll('.modal-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.modal-tab').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
    });
  });

  sliderTime.addEventListener('input', (e) => applyTimeOfDay(Number(e.target.value)));
  document.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => applyTimeOfDay(Number(btn.dataset.mins)));
  });

  document.getElementById('opt-cam-fp').addEventListener('click', () => {
    bike.setViewMode('handlebar');
    hudViewLabel.textContent = 'Handlebar';
    document.getElementById('opt-cam-fp').classList.add('active');
    document.getElementById('opt-cam-tp').classList.remove('active');
  });
  document.getElementById('opt-cam-tp').addEventListener('click', () => {
    bike.setViewMode('behind');
    hudViewLabel.textContent = 'Behind';
    document.getElementById('opt-cam-tp').classList.add('active');
    document.getElementById('opt-cam-fp').classList.remove('active');
  });

  document.querySelectorAll('.quality-btn').forEach((btn) => {
    btn.addEventListener('click', () => setQuality(btn.dataset.q));
  });

  const optSound = document.getElementById('opt-sound');
  optSound.addEventListener('click', () => {
    const next = !audio.enabled;
    audio.setEnabled(next);
    optSound.classList.toggle('active', next);
    optSound.textContent = next ? 'Sound On' : 'Sound Off';
  });

  // =========================================================================
  // Exact Street View Camera Validation Hook & URL Query Mode
  // =========================================================================
  let svState = null;
  let svDirtyFrames = 0;
  let worldBuilt = false;

  function applySVFov(fovDeg, fovMode = 'vertical') {
    const safeFov = THREE.MathUtils.clamp(Number(fovDeg) || 85, 10, 140);
    if (fovMode === 'horizontal') {
      const hRad = THREE.MathUtils.degToRad(safeFov);
      const vRad = 2 * Math.atan(Math.tan(hRad * 0.5) / Math.max(0.25, camera.aspect));
      camera.fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(vRad), 10, 140);
    } else {
      camera.fov = safeFov;
    }
    camera.updateProjectionMatrix();
    contactAOPass?.setCamera?.(camera);
  }

  function renderSVNow(extraFrames = 1) {
    // Under SwiftShader software WebGL, avoid queuing redundant full-scene frames
    svDirtyFrames = isSoftwareGL ? 0 : Math.max(svDirtyFrames, extraFrames);
    if (appMode === 'sv') {
      skyApi.updateAnchor(camera.position.x, camera.position.y, camera.position.z, false);
      if (!renderer.shadowMap.autoUpdate) renderer.shadowMap.needsUpdate = true;
      renderer.render(scene, camera);
    }
  }

  function finalizeWorldReadyIfDone() {
    if (!worldBuilt) return;
    if (!texLoadStarted || texAllLoaded || texPending === 0) {
      window.__texturesLoaded = true;
      window.__worldReady = true;
      if (appMode === 'sv') {
        renderSVNow(1);
      }
    }
  }

  onTextureUpdateHook = (allDone) => {
    if (appMode === 'sv' && (allDone || !isSoftwareGL)) {
      renderSVNow(allDone ? 1 : 0);
    }
    if (allDone) {
      finalizeWorldReadyIfDone();
    }
  };

  function waitForTexturesAndRender(timeoutMs = 20000) {
    return new Promise((resolve) => {
      const done = () => {
        if (appMode === 'sv') {
          renderSVNow(1);
        }
        requestAnimationFrame(() => {
          resolve({
            worldReady: Boolean(window.__worldReady),
            texturesLoaded: Boolean(window.__texturesLoaded),
            pendingTextures: texPending,
            failedTextures: [...texFailedUrls],
          });
        });
      };

      if (!texLoadStarted || texAllLoaded || texPending === 0) {
        finalizeWorldReadyIfDone();
        done();
        return;
      }

      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        finalizeWorldReadyIfDone();
        done();
      };
      const timer = setTimeout(finish, timeoutMs);
      texWaiters.push(finish);
    });
  }

  function setSVCamera(lat, lon, headingDeg, pitchDeg = 5, fovDeg = 85, hideHud = true, opts = {}) {
    const numLat = Number(lat);
    const numLon = Number(lon);
    const numHeading = Number.isFinite(Number(headingDeg)) ? Number(headingDeg) : 0;
    const numPitch = Number.isFinite(Number(pitchDeg)) ? Number(pitchDeg) : 5;
    const numFov = Number.isFinite(Number(fovDeg)) ? Number(fovDeg) : 85;
    const shouldHideHud = hideHud !== false && hideHud !== 0 && hideHud !== '0' && hideHud !== 'false';
    const fovMode = opts?.fovMode === 'horizontal' ? 'horizontal' : 'vertical';
    const rawHeight = opts?.heightM ?? opts?.height ?? opts?.sv_height;
    const heightM = rawHeight !== undefined && rawHeight !== null && rawHeight !== '' && Number.isFinite(Number(rawHeight))
      ? Number(rawHeight)
      : 2.45;

    if (!Number.isFinite(numLat) || !Number.isFinite(numLon)) {
      throw new Error(`Invalid Street View coordinates: lat=${lat}, lon=${lon}`);
    }

    // Exact worldData WGS84 tangent-plane projection
    const { x, z } = latLonToWorld(numLat, numLon, geoOrigin);
    const groundY = terrain.getHeight(x, z);
    const y = groundY + heightM;

    // Compass heading: 0°=N(-Z), 90°=E(+X), 180°=S(+Z), 270°=W(-X); pitch: + up, - down
    const hRad = THREE.MathUtils.degToRad(numHeading);
    const pRad = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(numPitch, -89, 89));
    const dirX = Math.sin(hRad) * Math.cos(pRad);
    const dirY = Math.sin(pRad);
    const dirZ = -Math.cos(hRad) * Math.cos(pRad);

    appMode = 'sv';
    svState = {
      lat: numLat,
      lon: numLon,
      headingDeg: numHeading,
      pitchDeg: numPitch,
      fovDeg: numFov,
      fovMode,
      heightM,
      hideHud: shouldHideHud,
    };

    // Dismiss splash, maps, modals, and toasts cleanly
    loadingOverlay.classList.add('hidden');
    loadingOverlay.classList.remove('fade-out');
    if (topDownMap.isOpen()) topDownMap.close();
    cityMap.closeImmediate();
    mapOverlay.classList.add('hidden');
    menuModal.classList.add('hidden');
    findToast.classList.add('hidden');
    chatterBubble.classList.add('hidden');
    trickBanner.classList.add('hidden');

    if (shouldHideHud) {
      hudHidden = true;
      hud.classList.add('hidden');
      hud.classList.add('hud-hidden');
      topDownMap.setMinimapVisible(false);
      if (bike.root) bike.root.visible = false;
    } else {
      hudHidden = false;
      hud.classList.remove('hidden');
      hud.classList.remove('hud-hidden');
      if (bike.root) bike.root.visible = true;
    }

    if (opts?.time !== undefined && opts?.time !== null) {
      const mins = parseSVTimeParam(opts.time);
      if (mins !== null) applyTimeOfDay(mins);
    }

    camera.aspect = window.innerWidth / window.innerHeight;
    applySVFov(numFov, fovMode);
    camera.up.set(0, 1, 0);
    camera.position.set(x, y, z);
    camera.lookAt(x + dirX * 100, y + dirY * 100, z + dirZ * 100);
    camera.updateMatrixWorld(true);

    renderSVNow(4);

    return {
      ok: true,
      lat: numLat,
      lon: numLon,
      x,
      y,
      z,
      groundY,
      realElev: terrain.getRealElevation(x, z),
      headingDeg: numHeading,
      pitchDeg: numPitch,
      fovDeg: numFov,
      verticalFov: camera.fov,
      aspect: camera.aspect,
      hideHud: shouldHideHud,
      worldReady: Boolean(window.__worldReady),
      texturesLoaded: Boolean(window.__texturesLoaded),
      pendingTextures: texPending,
    };
  }

  function exitSVCamera() {
    svState = null;
    svDirtyFrames = 0;
    if (bike.root) bike.root.visible = true;
    camera.fov = 62;
    camera.updateProjectionMatrix();
    contactAOPass?.setCamera?.(camera);
    hudHidden = false;
    hud.classList.remove('hidden');
    hud.classList.remove('hud-hidden');
    appMode = 'riding';
    syncMinimapVisibility();
  }

  window.__setSVCamera = setSVCamera;
  window.__worldToLatLon = (x, z) => worldToLatLon(x, z, geoOrigin);
  window.__setSVTime = (rawTime) => {
    const mins = parseSVTimeParam(rawTime);
    if (mins !== null) {
      applyTimeOfDay(mins);
      if (appMode === 'sv') renderSVNow(3);
    }
    return mins;
  };
  window.__waitSVReady = waitForTexturesAndRender;
  window.__exitSVCamera = exitSVCamera;
  window.__svInfo = () => ({
    appMode,
    worldReady: Boolean(window.__worldReady),
    texturesLoaded: Boolean(window.__texturesLoaded),
    pendingTextures: texPending,
    failedTextures: [...texFailedUrls],
    isSoftwareGL,
    quality: currentQuality,
    timeMinutes: skyApi.getCurrentMinutes(),
    cameraPos: camera.position.toArray(),
    cameraFov: camera.fov,
    svState,
    hasEnvironment: Boolean(scene.environment),
    hasPostEffects: Boolean(postEffects),
  });

  // Apply URL query parameters on startup if present
  // Supported: ?sv_lat=...&sv_lon=...&sv_heading=...&sv_pitch=...&sv_fov=...&sv_hud=0&sv_time=13&sv_height=2.45&sv_fov_mode=vertical
  const urlParams = new URLSearchParams(window.location.search);
  const paramTime = parseSVTimeParam(urlParams.get('sv_time'));
  if (paramTime !== null) {
    applyTimeOfDay(paramTime);
  }
  const paramLat = urlParams.get('sv_lat');
  const paramLon = urlParams.get('sv_lon');
  if (paramLat !== null && paramLon !== null && Number.isFinite(Number(paramLat)) && Number.isFinite(Number(paramLon))) {
    const paramHeading = urlParams.has('sv_heading') ? Number(urlParams.get('sv_heading')) : 0;
    const paramPitch = urlParams.has('sv_pitch') ? Number(urlParams.get('sv_pitch')) : 5;
    const paramFov = urlParams.has('sv_fov') ? Number(urlParams.get('sv_fov')) : 85;
    const paramHudRaw = urlParams.get('sv_hud');
    const hideHudParam = paramHudRaw === null ? true : !(paramHudRaw === '1' || paramHudRaw === 'true');
    const paramHeight = urlParams.has('sv_height') ? Number(urlParams.get('sv_height')) : 2.45;
    const paramFovMode = urlParams.get('sv_fov_mode') || 'vertical';
    setSVCamera(Number(paramLat), Number(paramLon), paramHeading, paramPitch, paramFov, hideHudParam, {
      heightM: paramHeight,
      fovMode: paramFovMode,
    });
  }

  worldBuilt = true;
  // Wait one frame so any TextureLoader requests queued during scene setup have registered
  requestAnimationFrame(() => {
    finalizeWorldReadyIfDone();
  });

  // Resize handler
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    if (appMode === 'sv' && svState) {
      applySVFov(svState.fovDeg, svState.fovMode);
    } else {
      camera.updateProjectionMatrix();
      contactAOPass?.setCamera?.(camera);
    }
    renderer.setSize(window.innerWidth, window.innerHeight);
    if (appMode === 'sv') {
      renderSVNow(2);
    }
  });

  // Main Animation Loop (uses Three.js r188 Timer — zero Clock deprecation warnings)
  const timer = new THREE.Timer();
  timer.connect(document);
  let hudAccum = 0;
  let shadowFrameCount = 0;

  function animate(timestamp) {
    requestAnimationFrame(animate);
    timer.update(timestamp);
    const dt = Math.min(timer.getDelta(), 0.05);
    const elapsed = timer.getElapsed();

    // Street View validation camera mode: keep exact locked pose & light anchor without overriding camera
    if (appMode === 'sv') {
      skyApi.updateAnchor(camera.position.x, camera.position.y, camera.position.z, false);
      if (!isSoftwareGL) {
        skyApi.update?.(dt, elapsed);
        roadsApi.update?.(dt, elapsed);
      }
      if (!isSoftwareGL || svDirtyFrames > 0) {
        if (svDirtyFrames > 0) svDirtyFrames--;
        if (!renderer.shadowMap.autoUpdate) renderer.shadowMap.needsUpdate = true;
        renderer.render(scene, camera);
      }
      return;
    }

    // Gentle aerial drift during splash screen centered over Magnolia -> Miner -> Avaliani micro-zone
    if (appMode === 'splash') {
      const a = elapsed * 0.085;
      camera.position.set(
        45 + Math.sin(a) * 215,
        148 + Math.sin(elapsed * 0.3) * 10,
        40 + Math.cos(a) * 215
      );
      camera.lookAt(45, 14, 40);
    }

    // Animate fountains & water shimmer
    for (let i = 0; i < landmarksApi.animatedWaterJets.length; i++) {
      const j = landmarksApi.animatedWaterJets[i];
      j.rotation.y = elapsed * 1.4;
      const pulse = 0.92 + Math.sin(elapsed * 5.2 + i) * 0.1;
      j.scale.set(1, pulse, 1);
    }

    // Update bike physics & camera
    const ridingActive = appMode === 'riding';
    const bikeStatus = bike.update(dt, ridingActive, camera, skyApi.getNightFactor());

    // Update aerial map / intro swoop camera
    if (appMode === 'aerial' || cityMap.transitioning) {
      cityMap.update(dt, window.innerWidth, window.innerHeight);
    }

    // Keep sky dome & sun shadow frustum anchored near active viewpoint, and drift clouds & water ripples
    const isAerialView = appMode === 'aerial' || appMode === 'splash';
    const anchor = appMode === 'aerial' ? cityMap.target : bike.pos;
    skyApi.updateAnchor(anchor.x, anchor.y, anchor.z, isAerialView);
    skyApi.update?.(dt, elapsed);
    roadsApi.update?.(dt, elapsed);

    // Animate strolling pedestrians
    propsApi.update(dt, elapsed, ridingActive ? bike.pos : null, showChatter);

    // Update live corner minimap & HUD at ~12 Hz for crisp smoothness
    hudAccum += dt;
    if (ridingActive && hudAccum > 0.08) {
      hudAccum = 0;

      // Sync exact 1:1 live corner minimap
      topDownMap.updatePlayer(bike.pos.x, bike.pos.z, bike.heading, bikeStatus.speedKmh);

      const realElev = terrain.getRealElevation(bike.pos.x, bike.pos.z);
      const { lat, lon } = worldToLatLon(bike.pos.x, bike.pos.z, geoOrigin);

      hudSpeed.textContent = String(bikeStatus.speedKmh);
      hudElev.textContent = `${realElev.toFixed(1)} m ASL`;
      hudCompass.textContent = headingToCompass(bike.heading);
      hudDistance.textContent = `${(bike.distanceMeters / 1000).toFixed(2)} km`;
      hudGps.textContent = formatLatLon(lat, lon, 5);

      // Street name readout (Georgian + English from real OSM)
      const nr = roadsApi.getNearestRoad(bike.pos.x, bike.pos.z, true);
      if (nr && nr.dist < 65 && nr.nameEn) {
        hudStreetEn.textContent = nr.nameEn;
        hudStreetKa.textContent = nr.nameKa || 'წყალტუბო';
      } else if (bike.pos.z > 262 && bike.pos.x > -120 && bike.pos.x < 340) {
        hudStreetEn.textContent = 'Tskaltubo Central Park Path';
        hudStreetKa.textContent = 'წყალტუბოს ცენტრალური პარკი';
      } else {
        hudStreetEn.textContent = 'Tskaltubo Town Lane';
        hudStreetKa.textContent = 'წყალტუბო';
      }

      // Check nearest verified landmark within 95m & display real ASL altitude + building height
      const near = findNearestLandmark(bike.pos.x, bike.pos.z, 95);
      if (near) {
        const nearLm = near.lm;
        const lmElev = Math.round(nearLm.groundAvg ?? terrain.getRealElevation(nearLm.cx, nearLm.cz));
        const lmHeight = nearLm.heightM != null ? Number(nearLm.heightM) : null;
        const hStr = lmHeight !== null ? ` · ${Number.isInteger(lmHeight) ? lmHeight : lmHeight.toFixed(1)}m tall` : '';
        hudNearby.textContent = `Near ${nearLm.nameEn} (${Math.round(near.dist)}m) · ${lmElev}m ASL${hStr}`;
        hudNearby.classList.remove('hidden');
      } else {
        hudNearby.classList.add('hidden');
      }

      // Trick banner
      if (bikeStatus.activeTrick) {
        trickName.textContent = bikeStatus.activeTrick.name;
        trickTimer.textContent = `${bikeStatus.activeTrick.time.toFixed(1)}s`;
        trickBanner.classList.remove('hidden');
      } else {
        trickBanner.classList.add('hidden');
      }

      // Evaluate Finds & Districts
      const district = finds.evaluate(
        {
          x: bike.pos.x,
          z: bike.pos.z,
          speedKmh: bikeStatus.speedKmh,
          bellCount: bike.bellCount,
          skidTotal: bike.skidTotal,
          bestWheelie: bike.bestWheelie,
          bestNoHands: bike.bestNoHands,
          hopCount: bike.hopCount,
          nightFactor: skyApi.getNightFactor(),
        },
        elapsed,
        showFindToast
      );
      hudDistrict.textContent = district;
    }

    // Skip 3D GPU work while opaque 2D Top-Down Map or Menu covers the screen
    if (appMode !== 'topdown' && appMode !== 'menu') {
      if (!isSoftwareGL || appMode !== 'splash' || elapsed < 0.5) {
        if (!renderer.shadowMap.autoUpdate) {
          if (shadowFrameCount % 4 === 0) renderer.shadowMap.needsUpdate = true;
          shadowFrameCount++;
        }
        renderer.render(scene, camera);
      }
    }
  }

  animate();
}

boot().catch((err) => {
  console.error('Failed to initialize Bike Around Tskaltubo:', err);
  loadingStatus.textContent = `Error loading Tskaltubo map: ${err.message}`;
});
