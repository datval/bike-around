import * as THREE from 'three';

/**
 * Interactive 3D Aerial City Map (accessible via Tab or map header toggle) + Opening Aerial Flight Swoop.
 * All pins use ONLY verified real OSM & Street View coordinates & altitudes from landmarksByKey / worldData.microFeatures.
 */
export class AerialCityMap {
  constructor(camera, domElement, terrain, landmarksByKey, worldData, labelsLayer, onDropIn) {
    this.camera = camera;
    this.domElement = domElement;
    this.terrain = terrain;
    this.worldData = worldData;
    this.labelsLayer = labelsLayer;
    this.onDropIn = onDropIn;

    this.active = false;
    this.transitioning = false;
    this.transT = 0;
    this.transFromPos = new THREE.Vector3();
    this.transFromLook = new THREE.Vector3();
    this.transToPos = new THREE.Vector3();
    this.transToLook = new THREE.Vector3();
    this.transOnDone = null;

    const b = worldData?.bounds || {};
    this.bounds = {
      xMin: b.xMin ?? -420,
      xMax: b.xMax ?? 428,
      zNorth: b.zNorth ?? -344,
      zSouth: b.zSouth ?? 344,
    };

    // Orbit parameters centered on Magnolia -> Prometheus -> Sanatorium Miner -> Avaliani -> Bazaar
    this.target = new THREE.Vector3(35, 12, 20);
    this.yaw = 0.24;
    this.pitch = 0.84;
    this.distance = 460;
    this.isDragging = false;
    this.dragMoved = false;
    this.lastX = 0;
    this.lastY = 0;

    this.raycaster = new THREE.Raycaster();
    this.mouse = new THREE.Vector2();
    this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

    const mf = worldData?.microFeatures || {};

    const makeLmStop = (key, label, type) => {
      const lm = landmarksByKey[key];
      if (!lm) return null;
      // Drop at road-facing front edge when available so rider lands right outside the facade
      const dropX = lm.frontEdge ? lm.frontEdge.x + lm.frontEdge.nx * 7 : lm.cx;
      const dropZ = lm.frontEdge ? lm.frontEdge.z + lm.frontEdge.nz * 7 : lm.cz;
      const elevM = Math.round(lm.groundAvg ?? terrain.getRealElevation(lm.cx, lm.cz));
      return {
        id: key,
        label: `${label} · ${elevM}m`,
        type,
        x: lm.cx,
        z: lm.cz,
        dropX,
        dropZ,
        pinY: (lm.roofTopElev ? lm.roofTopElev - terrain.baseElev : terrain.getHeight(lm.cx, lm.cz) + 10) + 5,
        el: null,
      };
    };

    const makeMicroStop = (id, label, type, feat) => {
      if (!feat || typeof feat.x !== 'number' || typeof feat.z !== 'number') return null;
      const elevM = Math.round(feat.elev ?? terrain.getRealElevation(feat.x, feat.z));
      return {
        id,
        label: `${label} · ${elevM}m`,
        type,
        x: feat.x,
        z: feat.z,
        dropX: feat.x,
        dropZ: feat.z,
        pinY: terrain.getHeight(feat.x, feat.z) + 10,
        el: null,
      };
    };

    // Curated verified Street View micro-zone stops (Magnolia -> Miner -> Lado Avaliani -> Market & Bus Station)
    this.stops = [
      makeLmStop('magnolia', 'Restaurant Magnolia', 'hotel'),
      makeLmStop('park_hotel', 'Park Hotel Tskaltubo', 'hotel'),
      makeMicroStop('park_gates', 'Central Park Gates', 'park', mf.parkGates),
      makeMicroStop('rustaveli_roundabout', 'Shota Rustaveli Roundabout', 'park', mf.roundabout),
      makeLmStop('brutalist_breeze', 'Breeze-Block Post Office', 'civic'),
      makeLmStop('brick_neoclassical', 'Red-Brick Neoclassical Row', 'civic'),
      makeLmStop('orion_basrelief', 'Orion Bas-Relief Hall', 'hotel'),
      makeLmStop('hotel_prometheus', 'Hotel Prometheus', 'hotel'),
      makeLmStop('terracotta_fin_hall', 'Terracotta-Fin HOTEL Hall', 'civic'),
      makeLmStop('old_univermag', 'Old Univermag', 'civic'),
      makeLmStop('sanatorium_miner', 'Sanatorium Miner (Shakhtiori)', 'sanatorium'),
      makeMicroStop('miner_fountain', 'Miner Basalt Fountain', 'bathhouse', mf.minerFountain),
      makeLmStop('hotel_tbilisi', 'Hotel Tbilisi', 'sanatorium'),
      makeLmStop('khinkali_house', 'Khinkali House+', 'hotel'),
      makeLmStop('nikora', 'Nikora Supermarket', 'civic'),
      makeLmStop('silknet_white', 'Silknet Building', 'civic'),
      makeLmStop('clean_house', 'Clean House', 'civic'),
      makeLmStop('magniti_hotel', 'Magniti / Hotel', 'hotel'),
      makeLmStop('market_sesili', 'Market "Sesili" & Bakery', 'civic'),
      makeMicroStop('imereti_square', 'Imereti Square', 'park', mf.imeretiSquare),
      makeLmStop('tskaltubo_market_hall', 'Tskaltubo Market Arched Hall', 'bathhouse'),
      makeLmStop('market_plaza_strip', 'Nabiji & PSP Plaza', 'civic'),
      makeLmStop('bazaar_beer_gallery', 'Beer Gallery & Merlin Salon', 'civic'),
      makeLmStop('busstation_butano', 'Bus Station LLC "BUTANO"', 'bathhouse'),
    ].filter(Boolean);

    this._createPins();
    this._bindEvents();
  }

  _createPins() {
    this.labelsLayer.innerHTML = '';
    for (const s of this.stops) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `map-pin ${s.type}`;
      btn.innerHTML = `<span class="map-pin-pill">${s.label}</span><span class="map-pin-dot"></span>`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.dropTo(s.dropX, s.dropZ);
      });
      this.labelsLayer.appendChild(btn);
      s.el = btn;
    }
  }

  _bindEvents() {
    this.domElement.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      this.isDragging = true;
      this.dragMoved = false;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    });

    window.addEventListener('pointermove', (e) => {
      if (!this.active || !this.isDragging) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      if (Math.hypot(dx, dy) > 4) this.dragMoved = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.yaw -= dx * 0.005;
      this.pitch = THREE.MathUtils.clamp(this.pitch + dy * 0.0045, 0.34, 1.38);
    });

    window.addEventListener('pointerup', (e) => {
      if (!this.active || !this.isDragging) return;
      this.isDragging = false;
      if (!this.dragMoved) {
        const rect = this.domElement.getBoundingClientRect();
        this.mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        this.mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        this.raycaster.setFromCamera(this.mouse, this.camera);
        const hit = new THREE.Vector3();
        if (this.raycaster.ray.intersectPlane(this.groundPlane, hit)) {
          const cx = THREE.MathUtils.clamp(hit.x, this.bounds.xMin + 12, this.bounds.xMax - 12);
          const cz = THREE.MathUtils.clamp(hit.z, this.bounds.zNorth + 12, this.bounds.zSouth - 12);
          this.dropTo(cx, cz);
        }
      }
    });

    this.domElement.addEventListener(
      'wheel',
      (e) => {
        if (!this.active) return;
        e.preventDefault();
        this.distance = THREE.MathUtils.clamp(this.distance + e.deltaY * 0.55, 130, 980);
      },
      { passive: false }
    );
  }

  getAerialCameraPos(out = new THREE.Vector3()) {
    const hDist = Math.cos(this.pitch) * this.distance;
    const vDist = Math.sin(this.pitch) * this.distance;
    return out.set(
      this.target.x + Math.sin(this.yaw) * hDist,
      this.target.y + vDist,
      this.target.z + Math.cos(this.yaw) * hDist
    );
  }

  open(bikePos) {
    this.active = true;
    const gy = this.terrain.getHeight(bikePos.x, bikePos.z);
    this.target.set(bikePos.x * 0.4 + 20, Math.max(6, gy * 0.6), bikePos.z * 0.4 + 10);
    this.transFromPos.copy(this.camera.position);
    this.transFromLook.set(bikePos.x, bikePos.y + 1.4, bikePos.z);
    this.getAerialCameraPos(this.transToPos);
    this.transToLook.copy(this.target);
    this.transT = 0;
    this.transitioning = true;
    this.transOnDone = null;
  }

  closeImmediate() {
    this.active = false;
    this.transitioning = false;
    this.transOnDone = null;
  }

  dropTo(x, z) {
    this.active = false;
    const gy = this.terrain.getHeight(x, z);
    this.transFromPos.copy(this.camera.position);
    this.transFromLook.copy(this.target);
    this.transToPos.set(x, gy + 2.2, z + 3.5);
    this.transToLook.set(x, gy + 1.3, z);
    this.transT = 0;
    this.transitioning = true;
    this.transOnDone = () => {
      if (this.onDropIn) this.onDropIn(x, z);
    };
  }

  /** Smooth opening swoop from above Magnolia & Roundabout down to the rider's handlebars! */
  playIntroSwoop(bikePos, bikeHeading, onComplete) {
    this.active = false;
    this.transFromPos.set(bikePos.x + 85, bikePos.y + 115, bikePos.z + 125);
    this.transFromLook.set(bikePos.x + 25, bikePos.y + 8, bikePos.z - 65);
    const fwdX = Math.sin(bikeHeading);
    const fwdZ = Math.cos(bikeHeading);
    this.transToPos.set(bikePos.x, bikePos.y + 1.5, bikePos.z);
    this.transToLook.set(bikePos.x + fwdX * 18, bikePos.y + 1.3, bikePos.z + fwdZ * 18);
    this.transT = 0;
    this.transitioning = true;
    this.transOnDone = onComplete;
  }

  update(dt, width, height) {
    if (this.transitioning) {
      this.transT = Math.min(1, this.transT + dt * 0.85);
      const t = this.transT;
      const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      this.camera.position.lerpVectors(this.transFromPos, this.transToPos, ease);
      const look = new THREE.Vector3().lerpVectors(this.transFromLook, this.transToLook, ease);
      this.camera.lookAt(look);
      if (this.transT >= 1) {
        this.transitioning = false;
        if (this.transOnDone) {
          const cb = this.transOnDone;
          this.transOnDone = null;
          cb();
        }
      }
    } else if (this.active) {
      const pos = this.getAerialCameraPos();
      this.camera.position.lerp(pos, Math.min(1, dt * 8));
      this.camera.lookAt(this.target);
    }

    // Project floating 3D landmark badges onto screen while 3D aerial view is open
    if (this.active) {
      const proj = new THREE.Vector3();
      for (const s of this.stops) {
        proj.set(s.x, s.pinY, s.z).project(this.camera);
        if (proj.z > 1) {
          s.el.style.display = 'none';
        } else {
          const px = (proj.x * 0.5 + 0.5) * width;
          const py = (-proj.y * 0.5 + 0.5) * height;
          s.el.style.display = 'inline-flex';
          s.el.style.left = `${px}px`;
          s.el.style.top = `${py}px`;
        }
      }
    }
  }
}
