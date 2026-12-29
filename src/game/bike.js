import * as THREE from 'three';

/**
 * Compute a mathematically verified spawn position & heading directly on
 * Shota Rustaveli Street (real OSM centerline) right outside Restaurant Magnolia
 * & the Black-and-White Roundabout (~42.3263°N, 42.6008°–42.6012°E), facing
 * toward Restaurant Magnolia, Brutalist Breeze-Block Building, Red-Brick Row,
 * Hotel Prometheus, Terracotta-Fin Hall, Sanatorium Miner, and Lado Avaliani St.
 */
export function computeRustaveliSpawn(worldData) {
  const roads = worldData?.roads || [];
  const buildings = worldData?.buildings || [];
  const mf = worldData?.microFeatures || {};

  // Prefer the clean, straight, wide (15.5m) Shota Rustaveli Street boulevard (way/240137991)
  // just north of the roundabout merge outside Restaurant Magnolia & the Post Office —
  // NEVER on top of the multi-way roundabout exit split!
  const mainBoulevard =
    roads.find((r) => r.id === 240137991 && r.pts && r.pts.length >= 2) ||
    roads.find((r) => {
      const name = (r.nameEn || '').toLowerCase();
      return (
        name.includes('rustaveli') &&
        !r.roundabout &&
        (r.widthM || 0) >= 12 &&
        r.pts &&
        r.pts.length >= 2
      );
    });

  if (mainBoulevard) {
    const a = mainBoulevard.pts[0];
    const b = mainBoulevard.pts[1];
    // 70% along seg 0 (~5.2m cleanly past the merge node) dead-center on the 15.5m boulevard
    // with continuous raised pavements on both sides, Magnolia on the right, Post Office & Red-Brick Row on the left!
    const t = 0.7;
    const sx = a[0] + (b[0] - a[0]) * t;
    const sz = a[1] + (b[1] - a[1]) * t;
    let dx = b[0] - a[0];
    let dz = b[1] - a[1];
    // Guarantee Northbound orientation (-Z) straight along Shota Rustaveli St
    if (dz > 0) {
      dx = -dx;
      dz = -dz;
    }
    return {
      x: sx,
      z: sz,
      heading: Math.atan2(dx, dz),
      roadName: mainBoulevard.nameEn || 'Shota Rustaveli Street',
    };
  }

  const roundabout = mf.roundabout || null;
  const magnolia = buildings.find((b) => b.lm === 'magnolia' || b.facadeId === 'magnolia') || null;
  const rbX = roundabout ? roundabout.x : 72.71;
  const rbZ = roundabout ? roundabout.z : 252.01;
  const magX = magnolia ? magnolia.cx : 157.88;
  const magZ = magnolia ? magnolia.cz : 219.41;

  // Fallback: prefer non-roundabout Shota Rustaveli Street road segments north of the roundabout
  const candidates = roads.filter((r) => {
    const name = (r.nameEn || '').toLowerCase();
    return (
      name.includes('rustaveli') &&
      !r.roundabout &&
      r.hw !== 'footway' &&
      r.hw !== 'path' &&
      r.hw !== 'steps' &&
      r.pts &&
      r.pts.length >= 2
    );
  });

  const targetX = 120.2;
  const targetZ = 203.7;
  let best = null;
  let bestScore = Infinity;

  for (const r of candidates) {
    for (let i = 0; i < r.pts.length - 1; i++) {
      const a = r.pts[i];
      const b = r.pts[i + 1];
      const mx = (a[0] + b[0]) * 0.5;
      const mz = (a[1] + b[1]) * 0.5;
      const distToRb = Math.hypot(mx - rbX, mz - rbZ);
      if (distToRb < 45 || distToRb > 95) continue;
      const sideBias = mz < rbZ && mx > rbX ? 0 : 40;
      const score = Math.hypot(mx - targetX, mz - targetZ) + sideBias;
      if (score < bestScore) {
        bestScore = score;
        let dx = b[0] - a[0];
        let dz = b[1] - a[1];
        if (dz > 0) {
          dx = -dx;
          dz = -dz;
        }
        best = {
          x: mx,
          z: mz,
          heading: Math.atan2(dx, dz),
          roadName: r.nameEn || 'Shota Rustaveli Street',
        };
      }
    }
  }

  if (best) return best;

  // Final fallback: pick first primary/secondary road near origin
  for (const r of roads) {
    if ((r.hw === 'primary' || r.hw === 'secondary') && r.pts && r.pts.length >= 2) {
      const a = r.pts[0];
      const b = r.pts[1];
      return {
        x: (a[0] + b[0]) * 0.5,
        z: (a[1] + b[1]) * 0.5,
        heading: Math.atan2(b[0] - a[0], b[1] - a[1]),
        roadName: r.nameEn || 'Shota Rustaveli Street',
      };
    }
  }

  return { x: rbX * 0.5 + magX * 0.5, z: rbZ * 0.5 + magZ * 0.5, heading: Math.PI, roadName: 'Shota Rustaveli Street' };
}

/**
 * Tactile 3D Bicycle & Rider Controller for Bike Around Tskaltubo.
 * Supports:
 * - W/S pedal & brake, A/D smooth leaning steer, Shift sprint standing
 * - True 1:1 elevation slope physics (uphill climbing torque & realistic downhill coasting)
 * - Exact OSM polygon + courtyard hole collision detection
 * - X wheelie (+ live timer) / track-stand, X+S stoppie back-wheel lift
 * - Z no-handed riding (+ live timer), Space bunny hop, C skid + rubber decals
 * - B animated chrome bell flick, V toggle Handlebar / Behind view, Q glance back
 * - Touch controls (hold to pedal, slide to steer)
 */
export class BikeController {
  constructor(scene, terrain, colliders, roadsApi, audio, worldData = null) {
    this.scene = scene;
    this.terrain = terrain;
    this.colliders = colliders;
    this.roadsApi = roadsApi;
    this.audio = audio;
    this.worldData = worldData;

    // Playable world bounds derived directly from high-res terrain DEM / worldData
    const pad = 16;
    const b = worldData?.bounds;
    this.bounds = {
      xMin: (b?.xMin ?? terrain.xMin ?? -803) - 30 + pad,
      xMax: (b?.xMax ?? terrain.xMax ?? 803) + 30 - pad,
      zNorth: (b?.zNorth ?? terrain.zNorth ?? -722) - 30 + pad,
      zSouth: (b?.zSouth ?? terrain.zSouth ?? 722) + 30 - pad,
    };

    // Mathematically computed spawn right on Shota Rustaveli Street facing North along Rustaveli St
    const spawn = computeRustaveliSpawn(worldData);
    this.spawnInfo = spawn;
    this.pos = new THREE.Vector3(spawn.x, terrain.getHeight(spawn.x, spawn.z) + 0.24, spawn.z);
    this.heading = spawn.heading;
    this.speed = 0; // m/s
    this.steerAngle = 0;
    this.leanAngle = 0;
    this.slopePitchSmooth = 0;
    this.wheelSpin = 0;
    this.pedalPhase = 0;
    this.hopY = 0;
    this.hopVel = 0;

    // Tricks & stats
    this.viewMode = 'handlebar'; // 'handlebar' | 'behind'
    this.wheeliePitch = 0;
    this.wheelieTime = 0;
    this.bestWheelie = 0;
    this.noHandsBlend = 0;
    this.noHandsTime = 0;
    this.bestNoHands = 0;
    this.isSkidding = false;
    this.skidTotal = 0;
    this.hopCount = 0;
    this.bellCount = 0;
    this.bellFlick = 0;
    this.distanceMeters = 0;
    this.isDocked = false;
    this.glanceBack = false;
    this.stuckTimer = 0;
    this.lastSkidStamp = new THREE.Vector3(9999, 0, 9999);

    // Input state
    this.keys = {};
    this.touchPedal = false;
    this.touchSteer = 0;

    // Skid decals pool
    this.skidMarks = [];
    this.skidGeo = new THREE.PlaneGeometry(0.18, 0.9);
    this.skidGeo.rotateX(-Math.PI / 2);
    this.skidMat = new THREE.MeshBasicMaterial({
      color: '#191a1c',
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
    });

    this._buildBikeRig();
  }

  _buildBikeRig() {
    this.root = new THREE.Group();
    this.root.name = 'player-bike';

    // Pivot at rear wheel axle (majorR 0.34 + tubeR 0.042 = 0.382) so both tire bottoms touch local y = 0.000
    // (flush with +0.24m road asphalt without sinking or floating!) and wheelies pitch around the back axle.
    this.pitchPivot = new THREE.Group();
    this.pitchPivot.position.set(0, 0.382, -0.52);
    this.root.add(this.pitchPivot);

    this.bikeBody = new THREE.Group();
    this.bikeBody.position.set(0, -0.34, 0.52);
    this.pitchPivot.add(this.bikeBody);

    const frameMat = new THREE.MeshStandardMaterial({ color: '#3b9b91', roughness: 0.32, metalness: 0.45 }); // Tskaltubo mineral turquoise frame!
    const chromeMat = new THREE.MeshStandardMaterial({ color: '#dde3e6', roughness: 0.18, metalness: 0.88 });
    const leatherMat = new THREE.MeshStandardMaterial({ color: '#6b4226', roughness: 0.78 });
    const tireMat = new THREE.MeshStandardMaterial({ color: '#1b1d1f', roughness: 0.9 });
    const basketMat = new THREE.MeshStandardMaterial({ color: '#b58d57', roughness: 0.92 });

    // Wheels
    const wheelGeo = new THREE.TorusGeometry(0.34, 0.042, 8, 20);
    const hubGeo = new THREE.CylinderGeometry(0.04, 0.04, 0.1, 8);
    hubGeo.rotateZ(Math.PI / 2);

    this.rearWheel = new THREE.Group();
    this.rearWheel.position.set(0, 0.34, -0.52);
    const rwTire = new THREE.Mesh(wheelGeo, tireMat);
    rwTire.rotation.y = Math.PI / 2;
    this.rearWheel.add(rwTire, new THREE.Mesh(hubGeo, chromeMat));
    // Spokes
    for (let s = 0; s < 4; s++) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.64, 0.01), chromeMat);
      spoke.rotation.x = (s / 4) * Math.PI;
      this.rearWheel.add(spoke);
    }
    this.bikeBody.add(this.rearWheel);

    // Frame tubes (diamond city bike frame)
    const downTube = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.026, 0.72, 8), frameMat);
    downTube.position.set(0, 0.58, 0.15);
    downTube.rotation.x = Math.PI * 0.28;
    const topTube = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.62, 8), frameMat);
    topTube.position.set(0, 0.82, 0.05);
    topTube.rotation.x = Math.PI * 0.48;
    const seatTube = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.58, 8), frameMat);
    seatTube.position.set(0, 0.64, -0.22);
    seatTube.rotation.x = -0.22;
    const chainStay = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.48, 6), frameMat);
    chainStay.position.set(0, 0.38, -0.32);
    chainStay.rotation.x = Math.PI * 0.5;
    const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.06, 0.26), leatherMat);
    saddle.position.set(0, 0.96, -0.27);
    this.bikeBody.add(downTube, topTube, seatTube, chainStay, saddle);

    // Steering fork + handlebars + chrome bell + woven wicker basket + headlight!
    this.forkGroup = new THREE.Group();
    this.forkGroup.position.set(0, 0.84, 0.42);
    this.bikeBody.add(this.forkGroup);

    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.028, 0.34, 8), chromeMat);
    stem.position.set(0, 0.14, -0.02);
    this.forkGroup.add(stem);

    for (const fx of [-0.065, 0.065]) {
      const blade = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.012, 0.54, 6), frameMat);
      blade.position.set(fx, -0.24, 0.07);
      blade.rotation.x = -0.24;
      this.forkGroup.add(blade);
    }

    this.frontWheel = new THREE.Group();
    this.frontWheel.position.set(0, -0.5, 0.13);
    const fwTire = new THREE.Mesh(wheelGeo, tireMat);
    fwTire.rotation.y = Math.PI / 2;
    this.frontWheel.add(fwTire, new THREE.Mesh(hubGeo, chromeMat));
    for (let s = 0; s < 4; s++) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.64, 0.01), chromeMat);
      spoke.rotation.x = (s / 4) * Math.PI;
      this.frontWheel.add(spoke);
    }
    this.forkGroup.add(this.frontWheel);

    // Swept city cruiser handlebars (clearly visible in Handlebar POV!)
    const barCenter = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.58, 10), chromeMat);
    barCenter.rotation.z = Math.PI / 2;
    barCenter.position.set(0, 0.28, -0.02);
    this.forkGroup.add(barCenter);

    for (const side of [-1, 1]) {
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.023, 0.15, 10), leatherMat);
      grip.rotation.z = Math.PI / 2;
      grip.rotation.y = side * 0.22;
      grip.position.set(side * 0.31, 0.28, -0.05);
      this.forkGroup.add(grip);

      const brake = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.014, 0.024), chromeMat);
      brake.position.set(side * 0.22, 0.255, 0.035);
      brake.rotation.y = side * 0.2;
      this.forkGroup.add(brake);
    }

    // Classic brass-and-chrome bicycle bell right on the left handlebar!
    this.bellDome = new THREE.Mesh(
      new THREE.SphereGeometry(0.032, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55),
      new THREE.MeshStandardMaterial({ color: '#e6c068', roughness: 0.2, metalness: 0.9 })
    );
    this.bellDome.position.set(-0.15, 0.315, -0.02);
    this.bellLever = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.01, 0.015), chromeMat);
    this.bellLever.position.set(-0.125, 0.31, -0.045);
    this.forkGroup.add(this.bellDome, this.bellLever);

    // Front wicker basket with folded cream Tskaltubo park map!
    const basket = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.2, 0.22), basketMat);
    basket.position.set(0, 0.07, 0.15);
    const mapFold = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.04, 0.12), new THREE.MeshStandardMaterial({ color: '#f3ead4' }));
    mapFold.position.set(0.03, 0.17, 0.14);
    mapFold.rotation.y = 0.25;
    this.forkGroup.add(basket, mapFold);

    // Vintage chrome headlight + real SpotLight beam for Dusk/Night rides!
    const lampHousing = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.042, 0.08, 10), chromeMat);
    lampHousing.rotation.x = Math.PI / 2;
    lampHousing.position.set(0, 0.19, 0.24);
    this.lampLensMat = new THREE.MeshStandardMaterial({
      color: '#fff6d8',
      emissive: '#ffdf96',
      emissiveIntensity: 0.15,
    });
    const lampLens = new THREE.Mesh(new THREE.CircleGeometry(0.035, 10), this.lampLensMat);
    lampLens.position.set(0, 0.19, 0.281);
    this.forkGroup.add(lampHousing, lampLens);

    this.headlight = new THREE.SpotLight('#ffecc4', 0, 44, Math.PI * 0.28, 0.55, 1.3);
    this.headlight.position.set(0, 0.22, 0.32);
    this.headlightTarget = new THREE.Object3D();
    this.headlightTarget.position.set(0, -1.2, 16);
    this.forkGroup.add(this.headlight, this.headlightTarget);
    this.headlight.target = this.headlightTarget;

    // Third-person Animated Rider (hidden in handlebar POV so it never blocks camera!)
    this.riderGroup = new THREE.Group();
    const jacketMat = new THREE.MeshStandardMaterial({ color: '#c45b42', roughness: 0.78 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: '#26323c', roughness: 0.88 });
    const skinMat = new THREE.MeshStandardMaterial({ color: '#e0bc9e', roughness: 0.72 });

    this.riderTorso = new THREE.Group();
    this.riderTorso.position.set(0, 1.05, -0.22);
    const torsoMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.15, 0.56, 10), jacketMat);
    torsoMesh.position.set(0, 0.26, 0.08);
    torsoMesh.rotation.x = 0.32;
    torsoMesh.castShadow = true;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 10), skinMat);
    head.position.set(0, 0.62, 0.18);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.148, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), new THREE.MeshStandardMaterial({ color: '#1f362d' }));
    cap.position.set(0, 0.65, 0.18);
    this.riderTorso.add(torsoMesh, head, cap);

    // Arms (raise playfully when pressing Z for no-hands!)
    this.armL = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.04, 0.54, 6), jacketMat);
    this.armL.position.set(-0.22, 0.38, 0.28);
    this.armL.rotation.x = 1.15;
    this.armR = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.04, 0.54, 6), jacketMat);
    this.armR.position.set(0.22, 0.38, 0.28);
    this.armR.rotation.x = 1.15;
    this.riderTorso.add(this.armL, this.armR);
    this.riderGroup.add(this.riderTorso);

    // Pedaling legs
    this.legL = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.055, 0.58, 6), pantsMat);
    this.legL.position.set(-0.11, 0.68, -0.1);
    this.legR = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.055, 0.58, 6), pantsMat);
    this.legR.position.set(0.11, 0.68, -0.1);
    this.riderGroup.add(this.legL, this.legR);

    this.bikeBody.add(this.riderGroup);
    this.riderGroup.visible = false;

    this.scene.add(this.root);
  }

  setViewMode(mode) {
    this.viewMode = mode;
    this.riderGroup.visible = mode === 'behind';
  }

  toggleView() {
    this.setViewMode(this.viewMode === 'handlebar' ? 'behind' : 'handlebar');
    return this.viewMode;
  }

  ringBell() {
    this.bellCount++;
    this.bellFlick = 1.0;
    this.audio.playBell();
  }

  teleportTo(x, z, heading = null, snapRoad = true) {
    const cx = THREE.MathUtils.clamp(x, this.bounds.xMin, this.bounds.xMax);
    const cz = THREE.MathUtils.clamp(z, this.bounds.zNorth, this.bounds.zSouth);
    const nr = this.roadsApi.getNearestRoad(cx, cz);

    let tx = cx;
    let tz = cz;
    const insideBuilding = this._isColliding(cx, cz);
    if (nr && (insideBuilding || (snapRoad && nr.dist < 22))) {
      tx = nr.x;
      tz = nr.z;
    } else if (insideBuilding && nr) {
      tx = nr.x;
      tz = nr.z;
    }

    this.pos.set(tx, this.terrain.getHeight(tx, tz) + 0.24, tz);
    if (heading !== null) {
      this.heading = heading;
    } else if (nr) {
      this.heading = Math.atan2(nr.dirX, nr.dirZ);
    }
    this.speed = 0;
    this.wheeliePitch = 0;
    this.hopY = 0;
    this.hopVel = 0;
    this.isDocked = false;
    this._syncTransform(0, 0.016);
  }

  snapToNearestRoad() {
    const nr = this.roadsApi.getNearestRoad(this.pos.x, this.pos.z);
    if (nr) {
      this.teleportTo(nr.x, nr.z, Math.atan2(nr.dirX, nr.dirZ), true);
    } else {
      this.teleportTo(this.pos.x, this.pos.z, null, true);
    }
  }

  _addSkidMark() {
    if (this.pos.distanceTo(this.lastSkidStamp) < 0.65) return;
    this.lastSkidStamp.copy(this.pos);
    const m = new THREE.Mesh(this.skidGeo, this.skidMat);
    m.position.set(this.pos.x, this.terrain.getHeight(this.pos.x, this.pos.z) + 0.275, this.pos.z);
    m.rotation.y = this.heading;
    this.scene.add(m);
    this.skidMarks.push(m);
    if (this.skidMarks.length > 140) {
      const old = this.skidMarks.shift();
      this.scene.remove(old);
    }
  }

  setNightFactor(nightFactor) {
    const on = nightFactor > 0.35;
    this.headlight.intensity = on ? (nightFactor - 0.3) * 18.0 : 0;
    this.lampLensMat.emissiveIntensity = 0.15 + nightFactor * 2.5;
  }

  update(dt, controlsEnabled, camera, nightFactor) {
    const clampedDt = Math.min(dt, 0.05);

    const kForward = controlsEnabled && (this.keys.KeyW || this.keys.ArrowUp || this.touchPedal);
    const kBack = controlsEnabled && (this.keys.KeyS || this.keys.ArrowDown);
    const kLeft = controlsEnabled && (this.keys.KeyA || this.keys.ArrowLeft);
    const kRight = controlsEnabled && (this.keys.KeyD || this.keys.ArrowRight);
    const kShift = controlsEnabled && (this.keys.ShiftLeft || this.keys.ShiftRight);
    const kWheelie = controlsEnabled && this.keys.KeyX;
    const kNoHands = controlsEnabled && this.keys.KeyZ;
    const kSkid = controlsEnabled && this.keys.KeyC;
    this.glanceBack = controlsEnabled && !!this.keys.KeyQ;

    if (this.isDocked) {
      this.speed *= 0.85;
    } else {
      // True 1:1 elevation slope sampled smoothly across a 3.0m wheelbase
      const fwdX = Math.sin(this.heading);
      const fwdZ = Math.cos(this.heading);
      const hBehind = this.terrain.getHeight(this.pos.x - fwdX * 1.5, this.pos.z - fwdZ * 1.5);
      const hAhead = this.terrain.getHeight(this.pos.x + fwdX * 1.5, this.pos.z + fwdZ * 1.5);
      const rawSlope = (hAhead - hBehind) / 3.0;
      const slope = THREE.MathUtils.clamp(rawSlope, -0.32, 0.32);

      // Tuned for true 1:1 Tskaltubo relief (95m Central Park -> 114m Medea / 110m Shakhtiori / 142m Gelati):
      // Uphills feel authentically steeper yet never stall (standing sprint helps noticeably),
      // while coasting downhill back toward Central Park picks up realistic speed!
      const baseMaxSpeed = kShift ? 12.8 : 9.6; // ~34.5 km/h seated flat, ~46 km/h sprint flat
      const slopeSpeedMod =
        slope > 0
          ? Math.max(0.54, 1 - slope * 2.15)
          : Math.min(1.48, 1 - slope * 2.2);
      const effectiveMaxSpeed = baseMaxSpeed * slopeSpeedMod;

      const baseAccel = kShift ? 11.8 : 8.2;
      // Low-gear climbing torque assist while actively pedaling uphill so steep slopes never stall
      const climbTorqueAssist = kForward && slope > 0.02 ? Math.min(4.4, slope * 13.5) : 0;

      if (kForward) {
        if (this.speed < effectiveMaxSpeed) {
          this.speed += (baseAccel + climbTorqueAssist) * clampedDt;
        }
      } else if (kBack) {
        if (this.speed > 0.4) {
          this.speed -= 14.5 * clampedDt;
        } else {
          this.speed -= 3.8 * clampedDt;
        }
      }

      // Gravity along the true 1:1 slope (stronger coasting pull downhill, balanced pull uphill)
      const gravityGain = slope > 0 ? 11.0 : 14.2;
      this.speed -= slope * gravityGain * clampedDt;

      // Rolling resistance & aerodynamic drag (gentle coasting on flats & downhills)
      const drag = kSkid ? 4.2 : 0.38;
      this.speed -= Math.sign(this.speed) * Math.min(Math.abs(this.speed), drag * clampedDt);
      this.speed *= 1 - 0.042 * clampedDt;

      // Smoothly bleed excess speed if above current slope-adjusted cap instead of jarring hard-clip
      const hardDownhillCap = kShift ? 16.5 : 14.8; // up to ~53-59 km/h fast downhill tuck
      if (this.speed > effectiveMaxSpeed && slope >= -0.02) {
        this.speed = THREE.MathUtils.lerp(this.speed, effectiveMaxSpeed, Math.min(1, clampedDt * 2.8));
      }
      this.speed = THREE.MathUtils.clamp(this.speed, -2.5, hardDownhillCap);

      // Steering & leaning
      let steerInput = (kLeft ? 1 : 0) - (kRight ? 1 : 0) + this.touchSteer;
      steerInput = THREE.MathUtils.clamp(steerInput, -1, 1);

      const targetSteer = steerInput * (kSkid ? 0.82 : 0.56);
      this.steerAngle = THREE.MathUtils.lerp(this.steerAngle, targetSteer, Math.min(1, clampedDt * 9));

      const turnFactor = Math.min(1, Math.abs(this.speed) / 2.2);
      const turnRate = (kSkid ? 2.65 : 1.85) * (this.speed >= 0 ? 1 : -1);
      this.heading += this.steerAngle * turnRate * turnFactor * clampedDt;

      const targetLean = -this.steerAngle * Math.min(1, Math.abs(this.speed) / 7.5) * 0.36;
      this.leanAngle = THREE.MathUtils.lerp(this.leanAngle, targetLean, Math.min(1, clampedDt * 8));

      // Move bicycle within core terrain bounds
      const moveX = Math.sin(this.heading) * this.speed * clampedDt;
      const moveZ = Math.cos(this.heading) * this.speed * clampedDt;
      const nextX = THREE.MathUtils.clamp(this.pos.x + moveX, this.bounds.xMin, this.bounds.xMax);
      const nextZ = THREE.MathUtils.clamp(this.pos.z + moveZ, this.bounds.zNorth, this.bounds.zSouth);

      // Exact OSM polygon + courtyard-hole collision with smooth axis-slide resolution
      let blocked = false;
      let resolvedX = nextX;
      let resolvedZ = nextZ;

      if (this._isColliding(nextX, nextZ)) {
        blocked = true;
        // Try sliding along X-only or Z-only so courtyard & facade walls glide smoothly
        const canSlideX = !this._isColliding(nextX, this.pos.z);
        const canSlideZ = !this._isColliding(this.pos.x, nextZ);
        if (canSlideX && !canSlideZ) {
          resolvedX = nextX;
          resolvedZ = this.pos.z;
          this.speed *= 0.72;
        } else if (canSlideZ && !canSlideX) {
          resolvedX = this.pos.x;
          resolvedZ = nextZ;
          this.speed *= 0.72;
        } else {
          resolvedX = this.pos.x;
          resolvedZ = this.pos.z;
          this.speed *= 0.35;
        }
      }

      const stepDist = Math.hypot(resolvedX - this.pos.x, resolvedZ - this.pos.z);
      this.distanceMeters += stepDist;
      this.pos.x = resolvedX;
      this.pos.z = resolvedZ;

      // Auto-unstuck guard
      if (kForward && blocked && stepDist < 0.02) {
        this.stuckTimer += clampedDt;
        if (this.stuckTimer > 1.8) {
          this.stuckTimer = 0;
          this.snapToNearestRoad();
        }
      } else {
        this.stuckTimer = 0;
      }

      // Bunny hop physics
      if (this.hopY > 0 || this.hopVel > 0) {
        this.hopY += this.hopVel * clampedDt;
        this.hopVel -= 16.5 * clampedDt;
        if (this.hopY <= 0) {
          this.hopY = 0;
          this.hopVel = 0;
        }
      }

      // Wheelie (X) & Stoppie (X + S)
      let targetPitch = 0;
      if (kWheelie && kBack && this.speed > 1.5) {
        targetPitch = 0.38; // Nose-down stoppie back-wheel lift!
      } else if (kWheelie && this.speed > 1.2) {
        targetPitch = -0.52; // Wheelie!
        this.wheelieTime += clampedDt;
        if (this.wheelieTime > this.bestWheelie) this.bestWheelie = this.wheelieTime;
      } else {
        this.wheelieTime = 0;
      }
      this.wheeliePitch = THREE.MathUtils.lerp(this.wheeliePitch, targetPitch, Math.min(1, clampedDt * 8));

      // No-handed riding (Z)
      const doingNoHands = kNoHands && this.speed > 2.0 && !kWheelie;
      this.noHandsBlend = THREE.MathUtils.lerp(this.noHandsBlend, doingNoHands ? 1 : 0, Math.min(1, clampedDt * 6));
      if (doingNoHands) {
        this.noHandsTime += clampedDt;
        if (this.noHandsTime > this.bestNoHands) this.bestNoHands = this.noHandsTime;
      } else {
        this.noHandsTime = 0;
      }

      // Skidding (C + steering at speed)
      this.isSkidding = kSkid && Math.abs(this.speed) > 2.2 && Math.abs(steerInput) > 0.15;
      if (this.isSkidding) {
        this.skidTotal += clampedDt;
        this._addSkidMark();
      }

      // Wheel spin & pedal cadence
      this.wheelSpin += (this.speed / 0.34) * clampedDt;
      if (kForward) {
        this.pedalPhase += clampedDt * (kShift ? 11.5 : 8.2);
      }
    }

    this.pos.y = this.terrain.getHeight(this.pos.x, this.pos.z) + 0.24 + this.hopY;
    this.bellFlick = Math.max(0, this.bellFlick - clampedDt * 5.5);

    this._syncTransform(kShift ? 1 : 0, clampedDt);
    if (controlsEnabled) {
      this._updateCamera(camera, clampedDt, kShift);
    }

    // Update audio engine (Central Park south of Park Gates + Sanatorium Miner pine terrace)
    const nearRoad = this.roadsApi.getNearestRoad(this.pos.x, this.pos.z);
    const isParkSurface = nearRoad && nearRoad.bucketKey === 'parkPath' && nearRoad.dist < 4.5;
    const inPark =
      (this.pos.z > 262 && this.pos.x > -120 && this.pos.x < 340) ||
      (this.pos.x > 165 && this.pos.z > -65 && this.pos.z < 55);
    this.audio.update(this.speed, kForward, this.isSkidding, isParkSurface, inPark, nightFactor > 0.65);

    return {
      nearRoad,
      speedKmh: Math.round(Math.abs(this.speed) * 3.6),
      activeTrick: this.wheelieTime > 0.25
        ? { name: 'WHEELIE', time: this.wheelieTime }
        : this.noHandsTime > 0.25
        ? { name: 'NO HANDS', time: this.noHandsTime }
        : this.isSkidding
        ? { name: 'SKID', time: this.skidTotal }
        : null,
    };
  }

  triggerHop() {
    if (this.hopY <= 0.02 && !this.isDocked) {
      this.hopVel = 5.4;
      this.hopCount++;
      this.audio.playHop();
    }
  }

  _isColliding(px, pz) {
    for (let i = 0; i < this.colliders.length; i++) {
      const c = this.colliders[i];
      const dx = px - c.cx;
      const dz = pz - c.cz;
      const minR = c.r + 0.85;
      if (dx * dx + dz * dz < minR * minR) {
        if (this._pointInPoly(px, pz, c.pts, c.holes)) {
          return true;
        }
      }
    }
    return false;
  }

  _pointInRing(px, pz, pts) {
    if (!pts || pts.length < 6) return false;
    let inside = false;
    const n = pts.length / 2;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = pts[i * 2], zi = pts[i * 2 + 1];
      const xj = pts[j * 2], zj = pts[j * 2 + 1];
      const intersect = zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-9) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }

  /**
   * Courtyard-aware polygon containment check:
   * returns true ONLY if inside the outer ring AND NOT inside any inner courtyard hole!
   */
  _pointInPoly(px, pz, pts, holes = null) {
    if (!this._pointInRing(px, pz, pts)) return false;
    if (holes && holes.length > 0) {
      for (let h = 0; h < holes.length; h++) {
        if (this._pointInRing(px, pz, holes[h])) return false;
      }
    }
    return true;
  }

  _syncTransform(isStanding, dt = 0.016) {
    this.root.position.copy(this.pos);
    this.root.rotation.set(0, this.heading, 0);

    // Align bike pitch smoothly with true 1:1 hill slope + wheelie pitch
    const fwdX = Math.sin(this.heading);
    const fwdZ = Math.cos(this.heading);
    const targetSlopePitch = THREE.MathUtils.clamp(
      -Math.atan2(
        this.terrain.getHeight(this.pos.x + fwdX * 1.5, this.pos.z + fwdZ * 1.5) -
          this.terrain.getHeight(this.pos.x - fwdX * 1.5, this.pos.z - fwdZ * 1.5),
        3.0
      ),
      -0.36,
      0.36
    );
    this.slopePitchSmooth = THREE.MathUtils.lerp(this.slopePitchSmooth, targetSlopePitch, Math.min(1, dt * 10));

    this.pitchPivot.rotation.x = this.slopePitchSmooth + this.wheeliePitch;
    this.bikeBody.rotation.z = this.leanAngle;

    this.forkGroup.rotation.y = this.steerAngle * 0.78;
    this.rearWheel.rotation.x = this.wheelSpin;
    this.frontWheel.rotation.x = this.wheelSpin;
    this.bellLever.rotation.y = this.bellFlick * 0.65;

    // Animate third-person cyclist
    this.riderTorso.position.y = 1.05 + isStanding * 0.14 + Math.sin(this.pedalPhase) * 0.025;
    this.riderTorso.rotation.x = -this.noHandsBlend * 0.28 + isStanding * 0.12;
    this.armL.rotation.x = THREE.MathUtils.lerp(1.15, -0.65, this.noHandsBlend);
    this.armL.rotation.z = THREE.MathUtils.lerp(0, 0.95, this.noHandsBlend);
    this.armR.rotation.x = THREE.MathUtils.lerp(1.15, -0.65, this.noHandsBlend);
    this.armR.rotation.z = THREE.MathUtils.lerp(0, -0.95, this.noHandsBlend);

    const legSwing = Math.sin(this.pedalPhase) * 0.52;
    this.legL.rotation.x = legSwing;
    this.legR.rotation.x = -legSwing;
  }

  _updateCamera(camera, dt, isStanding) {
    const fwdX = Math.sin(this.heading);
    const fwdZ = Math.cos(this.heading);
    const lookDir = this.glanceBack ? -1 : 1;

    if (this.viewMode === 'handlebar') {
      // Immersive First-Person View right over the turquoise bicycle handlebars!
      const bob = Math.sin(this.pedalPhase) * (isStanding ? 0.045 : 0.018) * Math.min(1, Math.abs(this.speed) / 3);
      const eyeH = 1.48 + (isStanding ? 0.14 : 0) + bob - this.wheeliePitch * 0.35;
      const eyeBack = -0.05;

      const camPos = new THREE.Vector3(
        this.pos.x + fwdX * eyeBack,
        this.pos.y + eyeH,
        this.pos.z + fwdZ * eyeBack
      );
      camera.position.lerp(camPos, Math.min(1, dt * 18));

      const lookTarget = new THREE.Vector3(
        this.pos.x + fwdX * 18 * lookDir,
        this.pos.y + 1.25 - this.wheeliePitch * 6.5,
        this.pos.z + fwdZ * 18 * lookDir
      );
      camera.lookAt(lookTarget);
      camera.rotation.z += this.leanAngle * 0.32 * lookDir;
    } else {
      // Smooth Third-Person Chase View behind the cyclist
      const dist = 4.6;
      const height = 2.35;
      const desired = new THREE.Vector3(
        this.pos.x - fwdX * dist * lookDir,
        this.pos.y + height,
        this.pos.z - fwdZ * dist * lookDir
      );
      camera.position.lerp(desired, Math.min(1, dt * 8.5));
      camera.lookAt(this.pos.x + fwdX * 4 * lookDir, this.pos.y + 1.25, this.pos.z + fwdZ * 4 * lookDir);
    }
  }
}
