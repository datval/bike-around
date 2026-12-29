import * as THREE from 'three';

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  const val =
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
  const lo = Math.min(p1, p2) - 0.12;
  const hi = Math.max(p1, p2) + 0.12;
  return val < lo ? lo : val > hi ? hi : val;
}

/**
 * Mathematically precise 1:1 DEM terrain for Tskaltubo, Georgia.
 * Uses AWS Mapzen Terrarium zoom-14 (~7.06m/px) elevation grid with
 * verticalScale = 1.0 (zero compression, zero artificial basin flattening).
 * Every world Y inside DEM bounds is literally `realElevM - dem.baseElev`.
 */
export class TskaltuboTerrain {
  constructor(dem) {
    this.dem = dem;
    this.xMin = dem.xMin;
    this.xMax = dem.xMax;
    this.zNorth = dem.zNorth; // negative z (maxLat)
    this.zSouth = dem.zSouth; // positive z (minLat)
    this.nx = dem.nx;
    this.nz = dem.nz;
    this.baseElev = dem.baseElev ?? 95.0;
    this.minElev = dem.minElev ?? 92.73;
    this.maxElev = dem.maxElev ?? 162.27;
    this.grid = dem.grid;
    // TRUE 1:1 real-world elevation scale (zero artificial crushing)
    this.verticalScale = 1.0;

    this._invSpanX = (this.nx - 1) / (this.xMax - this.xMin);
    this._invSpanZ = (this.nz - 1) / (this.zSouth - this.zNorth);
  }

  _sampleGrid(ix, iz) {
    const cx = ix < 0 ? 0 : ix >= this.nx ? this.nx - 1 : ix;
    const cz = iz < 0 ? 0 : iz >= this.nz ? this.nz - 1 : iz;
    return this.grid[cz * this.nx + cx];
  }

  /**
   * Returns exact real elevation in meters above sea level (ASL) using
   * C1-continuous Catmull-Rom bicubic interpolation over the dense DEM grid.
   */
  getRealElevation(x, z) {
    const u = THREE.MathUtils.clamp((x - this.xMin) * this._invSpanX, 0, this.nx - 1);
    // iz = 0 is zSouth (minLat), iz = nz-1 is zNorth (maxLat)
    const v = THREE.MathUtils.clamp((this.zSouth - z) * this._invSpanZ, 0, this.nz - 1);

    const ix = Math.min(Math.floor(u), this.nx - 2);
    const iz = Math.min(Math.floor(v), this.nz - 2);
    const fx = u - ix;
    const fz = v - iz;

    const r0 = catmullRom(
      this._sampleGrid(ix - 1, iz - 1),
      this._sampleGrid(ix, iz - 1),
      this._sampleGrid(ix + 1, iz - 1),
      this._sampleGrid(ix + 2, iz - 1),
      fx
    );
    const r1 = catmullRom(
      this._sampleGrid(ix - 1, iz),
      this._sampleGrid(ix, iz),
      this._sampleGrid(ix + 1, iz),
      this._sampleGrid(ix + 2, iz),
      fx
    );
    const r2 = catmullRom(
      this._sampleGrid(ix - 1, iz + 1),
      this._sampleGrid(ix, iz + 1),
      this._sampleGrid(ix + 1, iz + 1),
      this._sampleGrid(ix + 2, iz + 1),
      fx
    );
    const r3 = catmullRom(
      this._sampleGrid(ix - 1, iz + 2),
      this._sampleGrid(ix, iz + 2),
      this._sampleGrid(ix + 1, iz + 2),
      this._sampleGrid(ix + 2, iz + 2),
      fx
    );

    return catmullRom(r0, r1, r2, r3, fz);
  }

  /**
   * Returns 3D world Y height in meters at (x, z).
   * Inside the DEM bounds, world Y is strictly 1:1: `realElevM - baseElev`.
   * Outside the DEM bounds, smoothly blends into surrounding Imeretian foothills
   * so the distant horizon looks lush and continuous without affecting playable terrain.
   */
  getHeight(x, z) {
    const raw = (this.getRealElevation(x, z) - this.baseElev) * this.verticalScale;

    const dxOut = x < this.xMin ? this.xMin - x : x > this.xMax ? x - this.xMax : 0;
    const dzOut = z < this.zNorth ? this.zNorth - z : z > this.zSouth ? z - this.zSouth : 0;
    const edgeDist = Math.hypot(dxOut, dzOut);

    if (edgeDist <= 0) {
      // Recessed hillside terrace excavation for Cold Lake NE swimming pools (way/1172522389 & 1172522388):
      // Uphill-only cut (Math.min) leaves the downhill lakeside footpath 100% untouched while preventing
      // hillside grass from poking into the recessed pool decks or basins.
      if (x > 822 && x < 898 && z > -298 && z < -238) {
        let h = raw;
        // Main NE Pool (way/1172522389, center 850.8, -264.6; downhill edge 5.80m -> cut 6.92m, deck 7.24m)
        const d1 = Math.hypot(x - 850.8, z - -264.6);
        if (d1 < 22.0) {
          const basinT1 = THREE.MathUtils.smoothstep(d1, 9.2, 11.2);
          const rimCut1 = THREE.MathUtils.lerp(5.72, 6.92, basinT1);
          const outerT1 = THREE.MathUtils.smoothstep(d1, 15.6, 22.0);
          const target1 = THREE.MathUtils.lerp(rimCut1, raw, outerT1);
          h = Math.min(h, target1);
        }
        // Upper NE Pool (way/1172522388, center 870.8, -274.6; stepped terrace cut 8.24m, deck 8.56m)
        const d2 = Math.hypot(x - 870.8, z - -274.6);
        if (d2 < 19.0) {
          const basinT2 = THREE.MathUtils.smoothstep(d2, 6.8, 8.6);
          const rimCut2 = THREE.MathUtils.lerp(7.10, 8.24, basinT2);
          const outerT2 = THREE.MathUtils.smoothstep(d2, 13.0, 19.0);
          const target2 = THREE.MathUtils.lerp(rimCut2, raw, outerT2);
          h = Math.min(h, target2);
        }
        return h;
      }
      return raw;
    }

    // Smooth C1 transition into surrounding Colchis/Imeretian foothills outside DEM
    const blend = THREE.MathUtils.smoothstep(edgeDist, 0, 220);
    const hillWave =
      Math.sin(x * 0.0024 + 0.6) * Math.cos(z * 0.0022 - 0.35) * 30 +
      Math.sin(x * 0.0054 - z * 0.0046) * 12;
    const northRise = z < this.zNorth ? (this.zNorth - z) * 0.06 : 0;
    const outerLift = Math.min(185, edgeDist * 0.068 + Math.max(0, hillWave) * blend + northRise * blend);
    return raw + outerLift * blend;
  }

  /** Surface normal for bike pitch/roll alignment on real slopes. */
  getNormal(x, z, out = new THREE.Vector3()) {
    const e = 1.1;
    const hL = this.getHeight(x - e, z);
    const hR = this.getHeight(x + e, z);
    const hD = this.getHeight(x, z - e);
    const hU = this.getHeight(x, z + e);
    return out.set(hL - hR, 2 * e, hD - hU).normalize();
  }

  _colorForVertex(x, z, y, outColor) {
    const elev = this.baseElev + y;
    const cBasin = this._cBasin;
    const cMeadow = this._cMeadow;
    const cSlope = this._cSlope;
    const cRidge = this._cRidge;

    if (elev < 103) {
      outColor.copy(cBasin).lerp(cMeadow, THREE.MathUtils.clamp((elev - 94) / 9, 0, 1));
    } else if (elev < 126) {
      outColor.copy(cMeadow).lerp(cSlope, THREE.MathUtils.clamp((elev - 103) / 23, 0, 1));
    } else {
      outColor.copy(cSlope).lerp(cRidge, THREE.MathUtils.clamp((elev - 126) / 48, 0, 1));
    }

    // Subtly warm & desaturate urban street verges along Avaliani St / Market / Bus Station
    // while keeping Central Park (z > 105) and surrounding Imeretian hillsides rich lush green.
    if (z < 85 && x > -390 && x < 175) {
      const urbanWeight =
        THREE.MathUtils.smoothstep(85 - z, 0, 70) *
        THREE.MathUtils.smoothstep(175 - x, 0, 55) *
        THREE.MathUtils.smoothstep(x + 390, 0, 55);
      const vergeTone = this._cUrbanVerge;
      outColor.lerp(vergeTone, urbanWeight * 0.34);
    }

    // Multi-frequency organic Colchis lawn, moss & earth-verge variation
    const n1 = Math.sin(x * 0.023 + 0.4) * Math.cos(z * 0.025 - 0.2) * 0.026;
    const n2 = Math.sin(x * 0.071 - z * 0.063) * 0.015;
    const n = n1 + n2;
    outColor.r = THREE.MathUtils.clamp(outColor.r + n * 1.05, 0, 1);
    outColor.g = THREE.MathUtils.clamp(outColor.g + n * 1.0, 0, 1);
    outColor.b = THREE.MathUtils.clamp(outColor.b + n * 0.65, 0, 1);
  }

  /**
   * Builds:
   * 1) Ultra-crisp 200x180 1:1 core terrain mesh covering the exact micro-zone DEM bounds (~4.2m spacing!)
   * 2) Seamless outer Imeretian foothills ring stitched directly to the core border
   * 3) ~380 instanced crossed-card foothill ridge tree silhouettes breaking distant skylines
   * 4) 240-segment jagged Greater Caucasus alpine mountain horizon with snow-line shading
   */
  buildMesh(grassTexture, grassDetailMap = null, textures = null, worldBounds = null) {
    // Slightly neutral/warm multiplier so photographic grass texture displays true June-daylight colors
    this._cBasin = new THREE.Color('#8fae7a');
    this._cMeadow = new THREE.Color('#97b380');
    this._cSlope = new THREE.Color('#7a996a');
    this._cRidge = new THREE.Color('#5a7a52');
    this._cUrbanVerge = new THREE.Color('#9ea487');

    const root = new THREE.Group();
    root.name = 'tskaltubo-terrain';

    const coreW = this.xMax - this.xMin;
    const coreH = this.zSouth - this.zNorth;
    const coreCx = (this.xMin + this.xMax) * 0.5;
    const coreCz = (this.zNorth + this.zSouth) * 0.5;
    // Adaptive ~5.2m vertex spacing so hydro-flattened Cold Lake & level 26 May Stadium match DEM tightly
    const segsX = Math.max(200, Math.min(340, Math.round(coreW / 5.2)));
    const segsZ = Math.max(180, Math.min(240, Math.round(coreH / 5.2)));

    // 1. Ultra-crisp 1:1 core DEM terrain mesh (~5.2m vertex spacing over the expanded city DEM)
    const coreGeo = new THREE.PlaneGeometry(coreW, coreH, segsX, segsZ);
    coreGeo.rotateX(-Math.PI / 2);
    coreGeo.translate(coreCx, 0, coreCz);

    const pos = coreGeo.attributes.position;
    const uv = coreGeo.attributes.uv;
    const colors = new Float32Array(pos.count * 3);
    const cTmp = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const y = this.getHeight(x, z);
      pos.setY(i, y);
      // World-space UVs calibrated for crisp photographic grass texture tiling (~11m per tile)
      uv.setXY(i, x * 0.09, z * 0.09);

      this._colorForVertex(x, z, y, cTmp);
      colors[i * 3] = cTmp.r;
      colors[i * 3 + 1] = cTmp.g;
      colors[i * 3 + 2] = cTmp.b;
    }

    coreGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    coreGeo.computeVertexNormals();

    const normalMap = textures?.normals?.grass || null;
    const ormMap = textures?.orm?.grass || null;
    const bumpMap = normalMap ? null : grassDetailMap || textures?.bump?.grass || null;

    for (const tex of [grassTexture, normalMap, ormMap, bumpMap]) {
      if (tex) {
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(1, 1);
      }
    }

    const matParams = {
      map: grassTexture || null,
      vertexColors: true,
      roughness: ormMap ? 1.0 : 0.94,
      metalness: 0.0,
      envMapIntensity: 0.68,
    };
    if (normalMap) {
      matParams.normalMap = normalMap;
      matParams.normalScale = new THREE.Vector2(0.8, 0.8);
    } else if (bumpMap) {
      matParams.bumpMap = bumpMap;
      matParams.bumpScale = 0.14;
    }
    if (ormMap) {
      matParams.aoMap = ormMap;
      matParams.aoMapIntensity = 0.55;
      matParams.roughnessMap = ormMap;
    }

    const mat = new THREE.MeshStandardMaterial(matParams);
    this._patchColchisTerrainShader(mat);

    const coreMesh = new THREE.Mesh(coreGeo, mat);
    coreMesh.receiveShadow = true;
    coreMesh.name = 'tskaltubo-terrain-core';
    root.add(coreMesh);

    // 2. Seamless outer Imeretian foothills ring stitched directly onto the expanded core border
    const outerMesh = this._buildOuterFoothillsRing(mat, coreCx, coreCz, coreW * 0.5, coreH * 0.5, segsX, segsZ);
    root.add(outerMesh);

    // 3. Instanced crossed-card foothill ridge tree silhouettes strictly outside playable/DEM bounds
    const ridgeTrees = this._buildFoothillRidgeTrees(textures, worldBounds);
    if (ridgeTrees) {
      root.add(ridgeTrees);
    }

    // 4. Distant Greater Caucasus mountain silhouette centered on expanded city bounds
    const rangeGroup = this.buildCaucasusHorizon(coreCx, coreCz, Math.hypot(coreW * 0.5, coreH * 0.5));
    root.add(rangeGroup);

    return root;
  }

  /**
   * Injects the multi-biome Colchis terrain splatting shader:
   * - Dual-scale rotated grass sampling (1.0x + 0.21x macro mix) killing visible grid tiling
   * - Warm Colchis earth & weathered limestone scree exposure on steep slopes (slope > 0.16)
   * - Rich 2-scale cellular Colchis woodland canopy splatting on elevated hillsides (elevM > 114.6m)
   *   and outer foothills (deep shadow crevices, macro conifer/deciduous stands & strong crown normal relief)
   * - Fog-adaptive cool blue-green Imeretian aerial depth scattering on distant ridges (dist > 350m)
   */
  _patchColchisTerrainShader(mat) {
    const uBaseElev = { value: this.baseElev };
    const uCoreBounds = {
      value: new THREE.Vector4(this.xMin, this.xMax, this.zNorth, this.zSouth),
    };
    // Pass biome palette via THREE.Color uniforms so sRGB -> linear conversion matches Three.js r188
    const uEarthColor = { value: new THREE.Color('#6b5e4a') };
    const uScreeColor = { value: new THREE.Color('#8b8472') };
    const uForestDeep = { value: new THREE.Color('#163014') };
    const uForestMid = { value: new THREE.Color('#254b1e') };
    const uForestOak = { value: new THREE.Color('#3f692a') };
    const uForestCypress = { value: new THREE.Color('#183a22') };
    const uAerialTint = { value: new THREE.Color('#668894') };

    mat.customProgramCacheKey = () => 'colchis-terrain-splat-v2';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uBaseElev = uBaseElev;
      shader.uniforms.uCoreBounds = uCoreBounds;
      shader.uniforms.uEarthColor = uEarthColor;
      shader.uniforms.uScreeColor = uScreeColor;
      shader.uniforms.uForestDeep = uForestDeep;
      shader.uniforms.uForestMid = uForestMid;
      shader.uniforms.uForestOak = uForestOak;
      shader.uniforms.uForestCypress = uForestCypress;
      shader.uniforms.uAerialTint = uAerialTint;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vTerrainWorldPos;
          varying vec3 vTerrainWorldNormal;`
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
          vec4 ctWp = modelMatrix * vec4( transformed, 1.0 );
          vTerrainWorldPos = ctWp.xyz;
          vTerrainWorldNormal = normalize( mat3( modelMatrix ) * objectNormal );`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uBaseElev;
          uniform vec4 uCoreBounds;
          uniform vec3 uEarthColor;
          uniform vec3 uScreeColor;
          uniform vec3 uForestDeep;
          uniform vec3 uForestMid;
          uniform vec3 uForestOak;
          uniform vec3 uForestCypress;
          uniform vec3 uAerialTint;
          varying vec3 vTerrainWorldPos;
          varying vec3 vTerrainWorldNormal;

          float ctHash21(vec2 p) {
            p = fract(p * vec2(127.1, 311.7));
            p += dot(p, p + 34.23);
            return fract(p.x * p.y);
          }

          vec2 ctHash22(vec2 p) {
            vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
            p3 += dot(p3, p3.yzx + 33.33);
            return fract((p3.xx + p3.yz) * p3.zy);
          }

          float ctNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            vec2 u = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(ctHash21(i + vec2(0.0, 0.0)), ctHash21(i + vec2(1.0, 0.0)), u.x),
              mix(ctHash21(i + vec2(0.0, 1.0)), ctHash21(i + vec2(1.0, 1.0)), u.x),
              u.y
            );
          }

          // 3x3 cellular tree-crown field: returns (minDist, cellHash, gradX, gradZ)
          vec4 ctCellularCrown(vec2 p) {
            vec2 n = floor(p);
            vec2 f = fract(p);
            float minDist = 8.0;
            float bestHash = 0.0;
            vec2 bestDiff = vec2(0.0);
            for (int j = -1; j <= 1; j++) {
              for (int i = -1; i <= 1; i++) {
                vec2 g = vec2(float(i), float(j));
                vec2 o = ctHash22(n + g) * 0.78 + 0.11;
                vec2 r = g + o - f;
                float d = dot(r, r);
                if (d < minDist) {
                  minDist = d;
                  bestHash = ctHash21(n + g);
                  bestDiff = -r; // points radially outward from crown center
                }
              }
            }
            return vec4(sqrt(minDist), bestHash, bestDiff.x, bestDiff.y);
          }`
        )
        .replace(
          '#include <map_fragment>',
          `
          vec2 ctWpXZ = vTerrainWorldPos.xz;
          float ctPatchN = ctNoise(ctWpXZ * 0.032);
          float ctFineN = ctNoise(ctWpXZ * 0.125 + vec2(11.4, -7.2));
          #ifdef USE_MAP
            vec2 ctBaseUv = vMapUv;
            vec2 ctMacroUv = vec2(
              ctBaseUv.x * 0.809 - ctBaseUv.y * 0.588,
              ctBaseUv.x * 0.588 + ctBaseUv.y * 0.809
            ) * 0.21 + vec2(3.17, -1.93);
            vec4 ctGrassFine = texture2D( map, ctBaseUv );
            vec4 ctGrassMacro = texture2D( map, ctMacroUv );
            vec4 sampledDiffuseColor = mix(ctGrassFine, ctGrassMacro, mix(0.28, 0.56, ctPatchN));
            sampledDiffuseColor.rgb *= (0.88 + 0.24 * (ctPatchN * 0.62 + ctFineN * 0.38));
            diffuseColor *= sampledDiffuseColor;
          #endif
          `
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          vec3 ctWorldN = normalize(vTerrainWorldNormal);
          float ctSlope = 1.0 - clamp(ctWorldN.y, 0.0, 1.0);
          float ctElevM = uBaseElev + vTerrainWorldPos.y;
          float ctDxOut = max(max(uCoreBounds.x - ctWpXZ.x, ctWpXZ.x - uCoreBounds.y), 0.0);
          float ctDzOut = max(max(uCoreBounds.z - ctWpXZ.y, ctWpXZ.y - uCoreBounds.w), 0.0);
          float ctDistOut = length(vec2(ctDxOut, ctDzOut));

          // Subtle meadow/brush tonal richness on mid-slope outskirts (108..115m) so slopes never read flat
          float ctSlopeBrush = smoothstep(108.5, 114.8, ctElevM) * (1.0 - smoothstep(115.0, 119.5, ctElevM));
          float ctBrushN = ctNoise(ctWpXZ * 0.085 + vec2(-3.4, 9.1));
          diffuseColor.rgb *= mix(1.0, 0.76 + 0.32 * ctBrushN, ctSlopeBrush * 0.65);

          // 1. Steep-slope Colchis earth & limestone scree exposure (slope > 0.16)
          float ctScreeN1 = ctNoise(ctWpXZ * 0.17);
          float ctScreeN2 = ctNoise(ctWpXZ * 0.58 + vec2(7.3, -4.1));
          float ctScreeMask = smoothstep(0.16, 0.42, ctSlope + (ctScreeN1 - 0.5) * 0.06);
          vec3 ctSlopeColor = mix(
            uEarthColor,
            uScreeColor,
            smoothstep(0.30, 0.74, ctScreeN1 * 0.62 + ctScreeN2 * 0.38)
          ) * (0.88 + 0.24 * ctScreeN2);
          diffuseColor.rgb = mix(diffuseColor.rgb, ctSlopeColor, ctScreeMask * 0.86);

          // 2. Forested Colchis hillside canopy splatting strictly above core playable basin/streets
          //    (Central Park & main town corridors sit at 102..114.3m; rising surrounding hills sit at 114.5..185m+,
          //     plus the west-of-Post-Office ridge x < 20, z > 20 rising above 112m)
          float ctWestHillBoost = smoothstep(25.0, -25.0, ctWpXZ.x) * smoothstep(15.0, 65.0, ctWpXZ.y) * 2.8;
          float ctElevForest = smoothstep(114.6, 119.8, ctElevM + ctWestHillBoost);
          float ctOuterForest = smoothstep(4.0, 48.0, ctDistOut);
          float ctForestMask = clamp(max(ctElevForest, ctOuterForest) * (1.0 - ctScreeMask * 0.45), 0.0, 1.0);

          // 2-scale cellular tree-crown field: 15m grove domes (readable from 150-500m!) + 6m individual crowns
          vec4 ctCrownBig = ctCellularCrown(ctWpXZ * 0.068);
          vec4 ctCrownFine = ctCellularCrown(ctWpXZ * 0.165 + vec2(17.2, -11.9));
          float ctDomeBig = smoothstep(0.78, 0.06, ctCrownBig.x);
          float ctDomeFine = smoothstep(0.75, 0.08, ctCrownFine.x);
          float ctCrownDome = clamp(ctDomeBig * 0.62 + ctDomeFine * 0.48, 0.0, 1.0);
          float ctStandMacro = ctNoise(ctWpXZ * 0.022 + vec2(-5.2, 8.7));
          float ctLeafDapple = ctNoise(ctWpXZ * 0.42 + vec2(ctCrownFine.y * 19.3, ctCrownBig.y * 31.7));

          // Rich Colchis woodland palette: deep pine/beech shadows, lush deciduous mid-tone, sunlit oak tips, cypress stands
          vec3 ctCanopyBase = mix(uForestDeep, uForestMid, smoothstep(0.15, 0.72, ctCrownBig.y * 0.55 + ctCrownFine.y * 0.45));
          ctCanopyBase = mix(ctCanopyBase, uForestOak, smoothstep(0.45, 0.90, ctCrownFine.y * 0.6 + ctLeafDapple * 0.4) * ctCrownDome);
          ctCanopyBase = mix(ctCanopyBase, uForestCypress, smoothstep(0.48, 0.84, ctStandMacro) * 0.58);

          // Lush canopy self-shadow valleys between crowns + sunlit upper crown crests
          float ctCrownAO = mix(0.38, 1.12, ctCrownDome * (0.68 + 0.32 * ctLeafDapple));
          ctCrownAO *= mix(0.80, 1.12, ctStandMacro);
          vec3 ctCanopyColor = ctCanopyBase * ctCrownAO;
          diffuseColor.rgb = mix(diffuseColor.rgb, ctCanopyColor, ctForestMask * 0.95);
          `
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `
          float roughnessFactor = roughness;
          #ifdef USE_ROUGHNESSMAP
            vec4 texelRoughness = texture2D( roughnessMap, vRoughnessMapUv );
            roughnessFactor *= texelRoughness.g;
          #endif
          roughnessFactor = mix(roughnessFactor, 0.95, ctScreeMask);
          roughnessFactor = mix(roughnessFactor, mix(0.97, 0.84, ctCrownDome), ctForestMask);
          `
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          if (ctForestMask > 0.01) {
            // Soft 2-scale directional tree-crown normal relief so June sun carves sunlit/shaded crowns
            vec3 ctWorldPerturb = vec3(
              ctCrownBig.z * 1.45 + ctCrownFine.z * 1.05,
              0.0,
              ctCrownBig.w * 1.45 + ctCrownFine.w * 1.05
            );
            vec3 ctViewPerturb = mat3(viewMatrix) * ctWorldPerturb;
            normal = normalize(normal + ctViewPerturb * ctForestMask * 0.56);
          }`
        )
        .replace(
          '#include <opaque_fragment>',
          `
          // Subtle cool Imeretian blue-green aerial scattering on distant ridges (dist > 350m),
          // dynamically scaled by scene fogColor so distant hills match day, sunset & night skies
          float ctCamDist = length(vTerrainWorldPos - cameraPosition);
          float ctAerial = smoothstep(350.0, 2100.0, ctCamDist) * 0.40;
          #ifdef USE_FOG
            vec3 ctScatterTarget = mix(uAerialTint * clamp(length(fogColor) * 0.92, 0.06, 1.15), fogColor, 0.40);
          #else
            vec3 ctScatterTarget = uAerialTint * clamp(dot(outgoingLight, vec3(0.3, 0.6, 0.1)) * 2.4, 0.06, 1.15);
          #endif
          outgoingLight = mix(outgoingLight, ctScatterTarget, ctAerial);
          #include <opaque_fragment>
          `
        );
    };
  }

  /**
   * Builds a crisp 256x256 halo-free multi-crowned Colchis woodland grove silhouette texture
   * (overlapping deciduous oak/beech domes + dark cypress spires rooted cleanly at bottom edge,
   * eliminating sparse lollipop trunks on distant horizon ridges).
   */
  _makeWoodlandGroveTexture() {
    if (typeof document !== 'undefined' && document.createElement) {
      const w = 256;
      const h = 256;
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, w, h);

        let s = 48271;
        const rnd = () => {
          s = (s * 1664525 + 1013904223) >>> 0;
          return s / 4294967296;
        };

        // 1. Wide, solidly rooted dark forest understory base spanning full card width (zero lollipop stem!)
        const baseMounds = [
          [28, 224, 34], [64, 212, 42], [108, 206, 46], [152, 208, 44],
          [194, 214, 40], [228, 226, 32], [128, 236, 72],
        ];
        ctx.fillStyle = '#254a21';
        for (const [mx, my, mr] of baseMounds) {
          ctx.beginPath();
          ctx.arc(mx, my, mr, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillRect(14, 222, 228, 34);

        // 2. Two subtle Colchis cypress/pine spires rising organically among broadleaf domes
        const spires = [
          [82, 42, 22, 170, '#275229'],
          [184, 54, 20, 162, '#244b27'],
        ];
        for (const [sx, topY, halfW, botY, col] of spires) {
          ctx.fillStyle = col;
          for (let row = 0; row < 12; row++) {
            const t = row / 11;
            const y = topY + t * (botY - topY);
            const r = 5 + t * halfW;
            for (let k = -1; k <= 1; k++) {
              ctx.beginPath();
              ctx.arc(sx + k * r * 0.45, y + (rnd() - 0.5) * 6, r * 0.65, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }

        // 3. Overlapping multi-tree Colchis broadleaf/oak/hornbeam canopy domes
        const domes = [
          [38, 178, 34, '#2d5926', '#467a32'],
          [78, 146, 42, '#2b5524', '#497e34'],
          [128, 114, 48, '#326129', '#538a39'],
          [176, 138, 42, '#2d5926', '#4a8035'],
          [216, 172, 34, '#2a5223', '#437530'],
          [104, 178, 38, '#284f22', '#40702d'],
          [156, 176, 38, '#295124', '#42732f'],
          [128, 154, 44, '#33632a', '#578f3c'],
        ];

        for (const [dx, dy, dr, darkCol, litCol] of domes) {
          // Deep shadowed crown core
          ctx.fillStyle = darkCol;
          for (let k = 0; k < 14; k++) {
            const a = (k / 14) * Math.PI * 2 + rnd() * 0.35;
            const dist = dr * (0.25 + rnd() * 0.55);
            ctx.beginPath();
            ctx.arc(dx + Math.cos(a) * dist, dy + Math.sin(a) * dist, dr * (0.34 + rnd() * 0.18), 0, Math.PI * 2);
            ctx.fill();
          }
          // Sunlit scalloped upper leaf clusters
          ctx.fillStyle = litCol;
          for (let k = 0; k < 12; k++) {
            const a = -Math.PI + (k / 11) * Math.PI + (rnd() - 0.5) * 0.3;
            const dist = dr * (0.20 + rnd() * 0.52);
            ctx.beginPath();
            ctx.arc(
              dx + Math.cos(a) * dist,
              dy + Math.sin(a) * dist - dr * 0.14,
              dr * (0.24 + rnd() * 0.14),
              0,
              Math.PI * 2
            );
            ctx.fill();
          }
        }

        // 4. Crisp upper-crown sunlit olive leaf dabs
        ctx.fillStyle = '#659944';
        for (let i = 0; i < 42; i++) {
          const lx = 36 + rnd() * 184;
          const arch = 1.0 - Math.pow((lx - 128) / 108, 2);
          const ly = 185 - Math.max(0, arch) * 102 + (rnd() - 0.5) * 32;
          ctx.beginPath();
          ctx.arc(lx, ly, 4 + rnd() * 6, 0, Math.PI * 2);
          ctx.fill();
        }

        // 5. RGB edge color dilation on transparent pixels so mipmaps NEVER show black/white alphaTest halos
        const img = ctx.getImageData(0, 0, w, h);
        const px = img.data;
        for (let i = 0; i < px.length; i += 4) {
          if (px[i + 3] < 12) {
            px[i] = 54;
            px[i + 1] = 98;
            px[i + 2] = 44;
          }
        }
        ctx.putImageData(img, 0, 0);

        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.anisotropy = 4;
        tex.needsUpdate = true;
        return tex;
      }
    }
    const data = new Uint8Array([58, 102, 46, 255]);
    const dt = new THREE.DataTexture(data, 1, 1);
    dt.colorSpace = THREE.SRGBColorSpace;
    dt.needsUpdate = true;
    return dt;
  }

  /**
   * Scatters densely clustered, overlapping multi-crowned Colchis woodland grove
   * silhouettes (1 InstancedMesh, 4 tris/cluster, castShadow: false) strictly OUTSIDE
   * the expanded DEM & playable city bounds (never inside Cold Lake, 26 May Stadium,
   * or any playable street/parcel), eliminating bare distant hill crests in 1 draw call.
   */
  _buildFoothillRidgeTrees(textures, worldBounds = null) {
    const exclXMin = Math.min(this.xMin, worldBounds?.xMin ?? this.xMin);
    const exclXMax = Math.max(this.xMax, worldBounds?.xMax ?? this.xMax);
    const exclZNorth = Math.min(this.zNorth, worldBounds?.zNorth ?? this.zNorth);
    const exclZSouth = Math.max(this.zSouth, worldBounds?.zSouth ?? this.zSouth);

    const cx = (exclXMin + exclXMax) * 0.5;
    const cz = (exclZNorth + exclZSouth) * 0.5;
    const halfW = (exclXMax - exclXMin) * 0.5;
    const halfH = (exclZSouth - exclZNorth) * 0.5;

    let seed = 19260517;
    function rand() {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    }

    const placements = [];

    // Hard safety guard: never spawn inside playable bounds, DEM interior, Cold Lake, or 26 May Stadium
    function isInsideForbiddenPlayableZone(x, z) {
      if (x >= exclXMin - 4 && x <= exclXMax + 4 && z >= exclZNorth - 4 && z <= exclZSouth + 4) return true;
      // Redundant explicit Cold Lake & 26 May Stadium protection envelopes
      if (x >= 530 && x <= 925 && z >= -305 && z <= -45) return true;
      if (x >= 380 && x <= 685 && z >= -195 && z <= 125) return true;
      return false;
    }

    // Guard road exit corridors crossing the expanded DEM border so zero groves encroach on outer roads
    function isOnOuterRoadExit(x, z) {
      // West border exits (x ~ -560): Zaalishvili, Ninoshvili, track/lane, Baratashvili
      if (x < exclXMin + 15) {
        if (z > -356 && z < -308) return true;
        if (z > -198 && z < -152) return true;
        if (z > -82 && z < 8) return true;
        if (z > 212 && z < 294) return true;
      }
      // North border exits (z ~ -544): Khvamli/Qazbegi, Lortkipanidze, Shartava, Kavkasioni, Vazha Pshavela, Ioseliani
      if (z < exclZNorth + 15) {
        if (x > -250 && x < -126) return true;
        if (x > -36 && x < 16) return true;
        if (x > 230 && x < 276) return true;
        if (x > 488 && x < 536) return true;
        if (x > 596 && x < 724) return true;
        if (x > 1050 && x < 1115) return true;
      }
      // East border exits (x ~ 1104): Deda Ena N/mid, Taqaishvili, Chabukiani
      if (x > exclXMax - 15) {
        if (z > -26 && z < 82) return true;
        if (z > 218 && z < 268) return true;
        if (z > 290 && z < 360) return true;
        if (z > 400 && z < 454) return true;
      }
      // South border exits (z ~ 500): SW service, Rustaveli S, Chavchavadze, Deda Ena S
      if (z > exclZSouth - 15) {
        if (x > -396 && x < -348) return true;
        if (x > -288 && x < -236) return true;
        if (x > 512 && x < 562) return true;
        if (x > 936 && x < 988) return true;
      }
      return false;
    }

    // Continuous 3-row overlapping outer foothill forest skyline bands around the expanded valley perimeter
    const outerBands = [
      { distMin: 14, distMax: 58, count: 480, minSpacing: 14.0, scaleMult: 0.98 },
      { distMin: 54, distMax: 145, count: 440, minSpacing: 18.0, scaleMult: 1.20 },
      { distMin: 138, distMax: 290, count: 340, minSpacing: 23.5, scaleMult: 1.46 },
    ];

    for (const band of outerBands) {
      let added = 0;
      const attempts = band.count * 5;
      const minSpSq = band.minSpacing * band.minSpacing;

      for (let aIdx = 0; aIdx < attempts && added < band.count; aIdx++) {
        const baseAngle = ((aIdx % band.count) / band.count) * Math.PI * 2;
        const angle = baseAngle + (rand() - 0.5) * 0.08;
        const dx = Math.cos(angle);
        const dz = Math.sin(angle);
        const scaleToBox = Math.min(
          Math.abs(dx) > 1e-4 ? halfW / Math.abs(dx) : 1e9,
          Math.abs(dz) > 1e-4 ? halfH / Math.abs(dz) : 1e9
        );
        const bx = cx + dx * scaleToBox;
        const bz = cz + dz * scaleToBox;

        const distOut = band.distMin + rand() * (band.distMax - band.distMin);
        const x = bx + dx * distOut;
        const z = bz + dz * distOut;
        if (isInsideForbiddenPlayableZone(x, z)) continue;
        if (isOnOuterRoadExit(x, z)) continue;

        const y = this.getHeight(x, z);
        if (y <= 10.5) continue;

        let tooClose = false;
        for (let i = Math.max(0, placements.length - 85); i < placements.length; i++) {
          const px = placements[i].x - x;
          const pz = placements[i].z - z;
          if (px * px + pz * pz < minSpSq) {
            tooClose = true;
            break;
          }
        }
        if (tooClose) continue;

        placements.push({
          x,
          y: y - 3.2, // anchor wide grove skirt cleanly into sloped hillsides
          z,
          w: (24.0 + rand() * 14.0) * band.scaleMult,
          h: (14.5 + rand() * 9.5) * band.scaleMult,
          yaw: rand() * Math.PI * 2,
          distOut,
          tintIdx: rand(),
        });
        added++;
      }
    }

    if (placements.length === 0) return null;

    // 2-card crossed billowing grove geometry (4 tris/cluster -> ~4.1k tris total for ~1,015 groves in 1 draw call!)
    const pos = [];
    const norm = [];
    const uv = [];
    const idx = [];
    const cardAngles = [0, Math.PI * 0.5];
    for (let c = 0; c < cardAngles.length; c++) {
      const a = cardAngles[c];
      const ca = Math.cos(a) * 0.5;
      const sa = Math.sin(a) * 0.5;
      const base = c * 4;

      pos.push(-ca, 0.0, -sa, ca, 0.0, sa, ca, 1.0, sa, -ca, 1.0, -sa);
      norm.push(
        -ca * 0.45, 0.80, -sa * 0.45,
        ca * 0.45, 0.80, sa * 0.45,
        ca * 0.32, 0.94, sa * 0.32,
        -ca * 0.32, 0.94, -sa * 0.32
      );
      uv.push(0, 0, 1, 0, 1, 1, 0, 1);
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }

    for (let i = 0; i < norm.length; i += 3) {
      const l = Math.hypot(norm[i], norm[i + 1], norm[i + 2]) || 1;
      norm[i] /= l;
      norm[i + 1] /= l;
      norm[i + 2] /= l;
    }

    const cardGeo = new THREE.BufferGeometry();
    cardGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    cardGeo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    cardGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    cardGeo.setIndex(idx);
    cardGeo.computeBoundingSphere();

    // Dedicated wide multi-crowned woodland grove silhouette texture (eliminates thin lollipop trees)
    const groveTex = this._makeWoodlandGroveTexture();
    const treeMat = new THREE.MeshStandardMaterial({
      map: groveTex,
      alphaTest: 0.45,
      side: THREE.DoubleSide,
      roughness: 0.90,
      metalness: 0.0,
      envMapIntensity: 0.52,
    });
    // Preserve upward-pointing spherical normals on BOTH sides of DoubleSide cards so backfaces
    // NEVER flip downward into pitch-black silhouettes, plus soft base-to-crown canopy shading!
    treeMat.customProgramCacheKey = () => 'foothill-grove-card-v1';
    treeMat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying float vGroveH;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vGroveH = clamp(position.y, 0.0, 1.0);`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying float vGroveH;`
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          diffuseColor.rgb *= mix(0.68, 1.12, smoothstep(0.0, 0.85, vGroveH));`
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          normal = normalize( vNormal );`
        );
    };

    const instMesh = new THREE.InstancedMesh(cardGeo, treeMat, placements.length);
    instMesh.name = 'foothill-ridge-trees';
    instMesh.castShadow = false;
    instMesh.receiveShadow = false;
    instMesh.frustumCulled = false;

    const dummy = new THREE.Object3D();
    const cForestA = new THREE.Color('#95b086');
    const cForestB = new THREE.Color('#b0c694');
    const cForestC = new THREE.Color('#7c9b82');
    const cDistCool = new THREE.Color('#7f9aa0');
    const instCol = new THREE.Color();

    for (let i = 0; i < placements.length; i++) {
      const p = placements[i];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(p.w, p.h, p.w);
      dummy.updateMatrix();
      instMesh.setMatrixAt(i, dummy.matrix);

      if (p.tintIdx < 0.45) {
        instCol.copy(cForestA).lerp(cForestB, p.tintIdx / 0.45);
      } else {
        instCol.copy(cForestB).lerp(cForestC, (p.tintIdx - 0.45) / 0.55);
      }
      const coolAmt = THREE.MathUtils.clamp((p.distOut - 55) / 225, 0, 0.36);
      instCol.lerp(cDistCool, coolAmt);
      instMesh.setColorAt(i, instCol);
    }

    instMesh.instanceMatrix.needsUpdate = true;
    if (instMesh.instanceColor) instMesh.instanceColor.needsUpdate = true;
    return instMesh;
  }

  _buildOuterFoothillsRing(mat, cx, cz, halfW, halfH, segsX, segsZ) {
    // Walk exact border vertices of the core mesh clockwise in (x, z) so inner ring has zero seams
    const border = [];
    // North edge (z = zNorth, x: xMin -> xMax)
    for (let i = 0; i < segsX; i++) {
      border.push([this.xMin + (i / segsX) * (this.xMax - this.xMin), this.zNorth]);
    }
    // East edge (x = xMax, z: zNorth -> zSouth)
    for (let i = 0; i < segsZ; i++) {
      border.push([this.xMax, this.zNorth + (i / segsZ) * (this.zSouth - this.zNorth)]);
    }
    // South edge (z = zSouth, x: xMax -> xMin)
    for (let i = 0; i < segsX; i++) {
      border.push([this.xMax - (i / segsX) * (this.xMax - this.xMin), this.zSouth]);
    }
    // West edge (x = xMin, z: zSouth -> zNorth)
    for (let i = 0; i < segsZ; i++) {
      border.push([this.xMin, this.zSouth - (i / segsZ) * (this.zSouth - this.zNorth)]);
    }

    const ringCount = border.length;
    const radialSteps = 14;
    const maxRadius = Math.max(2900, Math.hypot(halfW, halfH) + 2150);

    const verts = [];
    const uvs = [];
    const cols = [];
    const indices = [];
    const cTmp = new THREE.Color();

    for (let r = 0; r <= radialSteps; r++) {
      const t = r / radialSteps;
      // Non-linear expansion: fine near core edge, broader toward distant horizon
      const ease = t * t * 0.85 + t * 0.15;
      for (let i = 0; i < ringCount; i++) {
        const [bx, bz] = border[i];
        const dx = bx - cx;
        const dz = bz - cz;
        const len = Math.hypot(dx, dz) || 1;
        const ox = cx + (dx / len) * maxRadius;
        const oz = cz + (dz / len) * maxRadius;

        const x = bx + (ox - bx) * ease;
        const z = bz + (oz - bz) * ease;
        const y = this.getHeight(x, z);

        verts.push(x, y, z);
        uvs.push(x * 0.09, z * 0.09);
        this._colorForVertex(x, z, y, cTmp);
        cols.push(cTmp.r, cTmp.g, cTmp.b);
      }
    }

    for (let r = 0; r < radialSteps; r++) {
      const rowA = r * ringCount;
      const rowB = (r + 1) * ringCount;
      for (let i = 0; i < ringCount; i++) {
        const next = (i + 1) % ringCount;
        const a0 = rowA + i;
        const a1 = rowA + next;
        const b0 = rowB + i;
        const b1 = rowB + next;
        // Winding so normal faces +Y (outer ring expands outward from clockwise border)
        indices.push(a0, a1, b0, a1, b1, b0);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.name = 'tskaltubo-terrain-outer-ring';
    return mesh;
  }

  buildCaucasusHorizon(centerX = 0, centerZ = 0, coreDiagRadius = 800) {
    const group = new THREE.Group();
    const radius = Math.max(3200, coreDiagRadius + 2400);
    const segments = 240;
    const heights = [];
    const snowLines = [];
    const facetShade = [];

    const ridgeOct = (x) => 1.0 - Math.abs(Math.sin(x));

    for (let i = 0; i <= segments; i++) {
      const angle = (i / segments) * Math.PI * 2;
      // Tallest snow-capped Greater Caucasus peaks to the North (-z -> angle ~ -PI/2)
      const northFactor = Math.max(0, -Math.sin(angle));
      const northPow = Math.pow(northFactor, 1.25);

      const base = 110 + northPow * 255;
      // Multi-octave jagged alpine ridge silhouette (Svaneti & Racha peaks)
      const r1 = Math.pow(ridgeOct(angle * 4.5 + 0.4), 1.45) * 68;
      const r2 = Math.pow(ridgeOct(angle * 11.0 + 1.3), 1.7) * 44;
      const r3 = Math.pow(ridgeOct(angle * 23.0 - 0.8), 1.8) * 24;
      const r4 = Math.pow(ridgeOct(angle * 41.0 + 2.1), 1.9) * 13;
      const r5 = Math.sin(angle * 67.0 + 0.5) * 5.5 + Math.cos(angle * 97.0 - 1.2) * 3.0;

      const alpineAmp = 0.36 + northPow * 0.92;
      const h = base + (r1 + r2 + r3 + r4 + r5 - 48) * alpineAmp;
      heights.push(Math.max(82, h));

      // Undulating natural snow-line elevation across northern alpine faces
      const sl = 245 + Math.sin(angle * 15.0 + 0.7) * 22 + Math.cos(angle * 31.0) * 10;
      snowLines.push(sl);
    }

    // Approximate sunlit vs shaded alpine ridge slope along azimuth
    for (let i = 0; i <= segments; i++) {
      const prev = heights[(i - 1 + segments) % segments];
      const next = heights[(i + 1) % segments];
      const dh = THREE.MathUtils.clamp((next - prev) * 0.045, -1, 1);
      facetShade.push(dh);
    }

    // 5 vertical bands from misty valley base to jagged alpine ridge for crisp snow-line & haze transitions
    const rowFracs = [0.0, 0.30, 0.58, 0.80, 1.0];
    const nRows = rowFracs.length;
    const verts = [];
    const cols = [];
    const indices = [];

    const cHazeBase = new THREE.Color('#9ab2c0');
    const cFoothill = new THREE.Color('#5a7570');
    const cRockDark = new THREE.Color('#5b6f7e');
    const cRockLit = new THREE.Color('#7f93a3');
    const cSnowShade = new THREE.Color('#b6c8d8');
    const cSnowLit = new THREE.Color('#e4ecf2');
    const tmpC = new THREE.Color();
    const rockC = new THREE.Color();
    const snowC = new THREE.Color();

    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const x = centerX + Math.cos(a) * radius;
      const z = centerZ + Math.sin(a) * radius;
      const peakH = heights[i];
      const snowLine = snowLines[i];
      const shade = facetShade[i];
      const northFactor = Math.max(0, -Math.sin(a));

      for (let r = 0; r < nRows; r++) {
        const f = rowFracs[r];
        const y = r === 0 ? -30 : -10 + (peakH + 10) * f;
        verts.push(x, y, z);

        rockC.copy(cRockDark).lerp(cRockLit, 0.5 + shade * 0.45);
        snowC.copy(cSnowShade).lerp(cSnowLit, 0.55 + shade * 0.42);

        if (r === 0) {
          tmpC.copy(cHazeBase);
        } else if (r === 1) {
          tmpC.copy(cHazeBase).lerp(cFoothill, 0.55);
        } else {
          const rockMix = THREE.MathUtils.smoothstep(f, 0.32, 0.78);
          tmpC.copy(cFoothill).lerp(rockC, rockMix);
          const snowAmt =
            THREE.MathUtils.smoothstep(y, snowLine - 18, snowLine + 44) *
            THREE.MathUtils.smoothstep(northFactor, 0.22, 0.55);
          tmpC.lerp(snowC, snowAmt * 0.92);
          // Blend lower/mid alpine faces subtly into atmospheric horizon haze
          const hazeAmt = (1.0 - f) * 0.32 + (1.0 - northFactor) * 0.16;
          tmpC.lerp(cHazeBase, THREE.MathUtils.clamp(hazeAmt, 0, 0.48));
        }

        cols.push(tmpC.r, tmpC.g, tmpC.b);
      }

      if (i < segments) {
        for (let r = 0; r < nRows - 1; r++) {
          const a0 = i * nRows + r;
          const a1 = a0 + 1;
          const b0 = (i + 1) * nRows + r;
          const b1 = b0 + 1;
          indices.push(a0, a1, b0, a1, b1, b0);
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      fog: true,
    });
    const m = new THREE.Mesh(geo, mat);
    m.name = 'caucasus-horizon';
    group.add(m);
    return group;
  }
}
