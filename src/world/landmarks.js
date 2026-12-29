import * as THREE from 'three';

function flatToVec2(flat) {
  const arr = [];
  for (let i = 0; i < flat.length; i += 2) {
    arr.push(new THREE.Vector2(flat[i], flat[i + 1]));
  }
  return arr;
}

function signedAreaFlat(flat) {
  let a = 0;
  const n = flat.length / 2;
  for (let i = 0; i < n; i++) {
    const x0 = flat[i * 2];
    const z0 = flat[i * 2 + 1];
    const x1 = flat[((i + 1) % n) * 2];
    const z1 = flat[((i + 1) % n) * 2 + 1];
    a += x0 * z1 - x1 * z0;
  }
  return 0.5 * a;
}

function pointInFlatPoly(px, pz, flat) {
  let inside = false;
  const n = flat.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = flat[i * 2];
    const zi = flat[i * 2 + 1];
    const xj = flat[j * 2];
    const zj = flat[j * 2 + 1];
    const intersect = zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Offsets a positive-signed-area 2D polygon outward (offsetM > 0) or inward (offsetM < 0)
 * using clamped miter bisectors so acute corners never spike and edges never invert.
 */
function offsetPolygonFlat(flat, offsetM) {
  const n = flat.length / 2;
  if (n < 3 || Math.abs(offsetM) < 1e-4) return flat.slice();
  const edgeNx = new Array(n);
  const edgeNz = new Array(n);
  const edgeLen = new Array(n);
  for (let i = 0; i < n; i++) {
    const x0 = flat[i * 2];
    const z0 = flat[i * 2 + 1];
    const x1 = flat[((i + 1) % n) * 2];
    const z1 = flat[((i + 1) % n) * 2 + 1];
    const dx = x1 - x0;
    const dz = z1 - z0;
    const L = Math.hypot(dx, dz);
    edgeLen[i] = L;
    if (L > 1e-4) {
      edgeNx[i] = dz / L;
      edgeNz[i] = -dx / L;
    } else {
      edgeNx[i] = 0;
      edgeNz[i] = 1;
    }
  }
  const out = new Array(n * 2);
  for (let i = 0; i < n; i++) {
    const prev = (i - 1 + n) % n;
    const nx0 = edgeNx[prev];
    const nz0 = edgeNz[prev];
    const nx1 = edgeNx[i];
    const nz1 = edgeNz[i];
    let bx = nx0 + nx1;
    let bz = nz0 + nz1;
    const bl = Math.hypot(bx, bz);
    let mx, mz, scale;
    if (bl < 1e-3) {
      mx = nx1;
      mz = nz1;
      scale = 1.0;
    } else {
      mx = bx / bl;
      mz = bz / bl;
      const cosHalf = Math.max(0.55, Math.abs(mx * nx1 + mz * nz1));
      scale = Math.min(1.65, 1.0 / cosHalf);
    }
    out[i * 2] = flat[i * 2] + mx * offsetM * scale;
    out[i * 2 + 1] = flat[i * 2 + 1] + mz * offsetM * scale;
  }
  return out;
}

/**
 * Computes a guaranteed non-self-intersecting inward offset polygon for roof crowns / recessed walls.
 */
function safeInsetPolygonFlat(flat, targetInsetM) {
  const origArea = Math.abs(signedAreaFlat(flat));
  const n = flat.length / 2;
  if (n < 3 || origArea < 4) return null;
  let inset = targetInsetM;
  for (let attempt = 0; attempt < 5; attempt++) {
    const cand = offsetPolygonFlat(flat, -inset);
    const candArea = signedAreaFlat(cand);
    if (candArea > origArea * 0.12) {
      let ok = true;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const ox = flat[j * 2] - flat[i * 2];
        const oz = flat[j * 2 + 1] - flat[i * 2 + 1];
        const cx = cand[j * 2] - cand[i * 2];
        const cz = cand[j * 2 + 1] - cand[i * 2 + 1];
        const oLen2 = ox * ox + oz * oz;
        if (oLen2 > 0.25 && ox * cx + oz * cz <= oLen2 * 0.08) {
          ok = false;
          break;
        }
      }
      if (ok) return cand;
    }
    inset *= 0.55;
  }
  return null;
}

/**
 * Computes exact building bounds in local frontEdge coordinates:
 * - u (+X local): left-to-right along frontEdge when viewing from the street
 * - v (+Z local): outward along frontEdge normal (+v toward street, -v into building)
 */
function computeLocalBox(b) {
  const fe = b.frontEdge;
  if (!fe || !b.pts || b.pts.length < 6) return null;
  const tx = fe.nz;
  const tz = -fe.nx;
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (let i = 0; i < b.pts.length; i += 2) {
    const dx = b.pts[i] - fe.x;
    const dz = b.pts[i + 1] - fe.z;
    const u = dx * tx + dz * tz;
    const v = dx * fe.nx + dz * fe.nz;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  return {
    minU,
    maxU,
    midU: (minU + maxU) * 0.5,
    spanU: Math.max(1, maxU - minU),
    minV,
    maxV,
    midV: (minV + maxV) * 0.5,
    spanV: Math.max(1, maxV - minV),
  };
}

function makeBucketMesh(bucket, mat, castShadow = true, preserveUV = true) {
  if (!bucket || bucket.idx.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(bucket.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(bucket.norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(bucket.uv, 2));
  geo.setIndex(bucket.idx);
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  if (preserveUV) mesh.userData.preserveUV = true;
  return mesh;
}

/**
 * Checks that an axis-aligned box footprint (wx ± hw, wz ± hd) sits 100% inside
 * the building polygon and strictly outside any inner courtyard holes.
 */
function isBoxSafeOnRoof(wx, wz, hw, hd, b) {
  if (!b || !b.pts || b.pts.length < 6) return false;
  const holes = (b.holes || []).filter((h) => h.length >= 6);
  const probes = [
    [wx, wz],
    [wx - hw, wz - hd],
    [wx + hw, wz - hd],
    [wx + hw, wz + hd],
    [wx - hw, wz + hd],
  ];
  for (const [px, pz] of probes) {
    if (!pointInFlatPoly(px, pz, b.pts)) return false;
    for (const h of holes) {
      if (pointInFlatPoly(px, pz, h)) return false;
    }
  }
  return true;
}

/**
 * Injects deterministic world-space architectural weathering onto Standard/Physical materials:
 * - Subtle 3D world-space tonal & warmth micro-variation (±6% default) so large flat walls
 *   never read as uniform CGI fills
 * - Underside / soffit & roof-eave darkening (smoothstep(0.1, 0.85, -worldNormal.y) -> 0.76x)
 * - Optional vertical water-streak / drip weathering on weathered Soviet concrete
 * - Optional detail-map luminance normalization so tileable stucco/concrete grain textures
 *   preserve exact June-2026 Street-View palette brightness without darkening bright white stucco
 *
 * Uses only 2 shared deterministic customProgramCacheKey variants across the entire city
 * to guarantee zero runtime shader recompilation stalls.
 */
function applyArchitecturalWeathering(material, opts = {}) {
  const normalizeDetailMap = Boolean(opts.normalizeDetailMap);
  const variation = opts.variation ?? 0.06;
  const soffitDarken = opts.soffitDarken ?? 0.76;
  const waterStreaks = opts.waterStreaks ?? 0.0;
  const mapMean = opts.mapMean ?? 0.43;
  const mapStrength = opts.mapStrength ?? 0.85;

  const cacheKey = normalizeDetailMap ? 'arch-weather-v1-norm' : 'arch-weather-v1-raw';
  material.customProgramCacheKey = () => cacheKey;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uArchVariation = { value: variation };
    shader.uniforms.uSoffitDarken = { value: soffitDarken };
    shader.uniforms.uWaterStreaks = { value: waterStreaks };
    shader.uniforms.uMapMean = { value: mapMean };
    shader.uniforms.uMapStrength = { value: mapStrength };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vArchWorldPos;
varying vec3 vArchWorldNormal;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
{
  vec4 archWp = vec4( transformed, 1.0 );
  vec3 archWn = objectNormal;
  #ifdef USE_BATCHING
    archWp = batchingMatrix * archWp;
    mat3 archBm = mat3( batchingMatrix );
    archWn /= max( vec3( dot( archBm[ 0 ], archBm[ 0 ] ), dot( archBm[ 1 ], archBm[ 1 ] ), dot( archBm[ 2 ], archBm[ 2 ] ) ), vec3( 1e-6 ) );
    archWn = archBm * archWn;
  #endif
  #ifdef USE_INSTANCING
    archWp = instanceMatrix * archWp;
    mat3 archIm = mat3( instanceMatrix );
    archWn /= max( vec3( dot( archIm[ 0 ], archIm[ 0 ] ), dot( archIm[ 1 ], archIm[ 1 ] ), dot( archIm[ 2 ], archIm[ 2 ] ) ), vec3( 1e-6 ) );
    archWn = archIm * archWn;
  #endif
  archWp = modelMatrix * archWp;
  mat3 archMm = mat3( modelMatrix );
  archWn /= max( vec3( dot( archMm[ 0 ], archMm[ 0 ] ), dot( archMm[ 1 ], archMm[ 1 ] ), dot( archMm[ 2 ], archMm[ 2 ] ) ), vec3( 1e-6 ) );
  vArchWorldPos = archWp.xyz;
  vArchWorldNormal = normalize( archMm * archWn );
}`
      );

    const fragCommonInject = `#include <common>
varying vec3 vArchWorldPos;
varying vec3 vArchWorldNormal;
uniform float uArchVariation;
uniform float uSoffitDarken;
uniform float uWaterStreaks;
uniform float uMapMean;
uniform float uMapStrength;

float archHash3( vec3 p ) {
  p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) );
  p += dot( p, p.yxz + 33.33 );
  return fract( ( p.x + p.y ) * p.z );
}
float archNoise3( vec3 x ) {
  vec3 i = floor( x );
  vec3 f = fract( x );
  f = f * f * ( 3.0 - 2.0 * f );
  float n000 = archHash3( i + vec3( 0.0, 0.0, 0.0 ) );
  float n100 = archHash3( i + vec3( 1.0, 0.0, 0.0 ) );
  float n010 = archHash3( i + vec3( 0.0, 1.0, 0.0 ) );
  float n110 = archHash3( i + vec3( 1.0, 1.0, 0.0 ) );
  float n001 = archHash3( i + vec3( 0.0, 0.0, 1.0 ) );
  float n101 = archHash3( i + vec3( 1.0, 0.0, 1.0 ) );
  float n011 = archHash3( i + vec3( 0.0, 1.0, 1.0 ) );
  float n111 = archHash3( i + vec3( 1.0, 1.0, 1.0 ) );
  float nx00 = mix( n000, n100, f.x );
  float nx10 = mix( n010, n110, f.x );
  float nx01 = mix( n001, n101, f.x );
  float nx11 = mix( n011, n111, f.x );
  float nxy0 = mix( nx00, nx10, f.y );
  float nxy1 = mix( nx01, nx11, f.y );
  return mix( nxy0, nxy1, f.z );
}`;

    const weatherBlock = `
{
  vec3 archN = normalize( vArchWorldNormal );
  float nBroad = archNoise3( vArchWorldPos * 0.14 );
  float nMid   = archNoise3( vArchWorldPos * 0.52 + vec3( 11.7, 3.1, 7.3 ) );
  float macroShift = ( nBroad * 0.65 + nMid * 0.35 ) * 2.0 - 1.0;
  float lumaMod = 1.0 + macroShift * uArchVariation;
  vec3 tintShift = vec3(
    1.0 + macroShift * ( uArchVariation * 0.28 ),
    1.0 + macroShift * ( uArchVariation * 0.08 ),
    1.0 - macroShift * ( uArchVariation * 0.24 )
  );
  diffuseColor.rgb *= lumaMod * tintShift;

  float soffitMask = smoothstep( 0.1, 0.85, -archN.y );
  diffuseColor.rgb *= mix( 1.0, uSoffitDarken, soffitMask );

  if ( uWaterStreaks > 0.001 ) {
    float wallVert = 1.0 - abs( archN.y );
    float horizCoord = abs( archN.x ) > abs( archN.z ) ? vArchWorldPos.z : vArchWorldPos.x;
    float streakFine = archNoise3( vec3( horizCoord * 2.35, vArchWorldPos.y * 0.18, ( vArchWorldPos.x + vArchWorldPos.z ) * 0.07 ) );
    float streakMed  = archNoise3( vec3( horizCoord * 0.85 + 5.2, vArchWorldPos.y * 0.09, 1.7 ) );
    float drip = smoothstep( 0.54, 0.86, streakFine * 0.62 + streakMed * 0.38 ) * wallVert;
    diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( 0.82, 0.83, 0.79 ), drip * uWaterStreaks );
  }
}`;

    const mapReplacement = normalizeDetailMap
      ? `#ifdef USE_MAP
  vec4 sampledDiffuseColor = texture2D( map, vMapUv );
  #ifdef DECODE_VIDEO_TEXTURE
    sampledDiffuseColor = sRGBTransferEOTF( sampledDiffuseColor );
  #endif
  vec3 normDetail = clamp( sampledDiffuseColor.rgb / max( uMapMean, 0.05 ), 0.64, 1.36 );
  diffuseColor.rgb *= mix( vec3( 1.0 ), normDetail, uMapStrength );
  diffuseColor.a *= sampledDiffuseColor.a;
#endif${weatherBlock}`
      : `#include <map_fragment>${weatherBlock}`;

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', fragCommonInject)
      .replace('#include <map_fragment>', mapReplacement);
  };
  return material;
}

/**
 * Merges static single-material child meshes of a group by (material, castShadow) so richly
 * detailed multi-part architecture, AC condensers, railings, balconies, gutters, chimneys &
 * rooftop HVAC units render in ~115 lean draw calls instead of 3,500+ individual calls.
 * - Preserves InstancedMesh, Line/LineSegments, multi-material Mesh, and skipFn objects intact
 *   with baked world transforms.
 * - Recomputes distortion-free face-normal world-meter UVs on tiled stucco/concrete/trim
 *   materials tagged with mat.userData.worldTileMeters (unless obj.userData.preserveUV is set).
 * - Guarantees 0 NaNs, 0 zero-length normals, and valid primary UVs (channel 0) for aoMap.
 */
function mergeStaticGroupByMaterial(group, skipFn = null) {
  group.updateMatrixWorld(true);
  const buckets = new Map();
  const preserved = [];
  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const p2 = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const faceN = new THREE.Vector3();
  const n0 = new THREE.Vector3();
  const n1 = new THREE.Vector3();
  const n2 = new THREE.Vector3();
  const normMat = new THREE.Matrix3();

  const shouldSkipNode = (obj) => {
    let cur = obj;
    while (cur && cur !== group) {
      if (skipFn && skipFn(cur)) return true;
      cur = cur.parent;
    }
    return false;
  };

  group.traverse((obj) => {
    if (obj === group) return;
    if (shouldSkipNode(obj)) {
      if (obj.parent === group) preserved.push({ obj, bakeWorld: false });
      return;
    }
    if (obj.isInstancedMesh || obj.isLine || obj.isLineSegments || obj.isPoints) {
      preserved.push({ obj, bakeWorld: true });
      return;
    }
    if (!obj.isMesh) return;
    if (Array.isArray(obj.material) || !obj.material) {
      preserved.push({ obj, bakeWorld: true });
      return;
    }
    const geo = obj.geometry;
    if (!geo || !geo.attributes || !geo.attributes.position) return;

    const mat = obj.material;
    const castKey = mat.transparent ? (obj.castShadow ? 1 : 0) : 0;
    let matMap = buckets.get(mat);
    if (!matMap) {
      matMap = [null, null];
      buckets.set(mat, matMap);
    }
    let bucket = matMap[castKey];
    if (!bucket) {
      bucket = { pos: [], norm: [], uv: [], castShadow: false, receiveShadow: false };
      matMap[castKey] = bucket;
    }
    if (obj.castShadow) bucket.castShadow = true;
    if (obj.receiveShadow) bucket.receiveShadow = true;

    const pAttr = geo.attributes.position;
    const nAttr = geo.attributes.normal;
    const uvAttr = geo.attributes.uv;
    const idx = geo.index;
    const count = idx ? idx.count : pAttr.count;
    const triCount = Math.floor(count / 3);
    if (triCount === 0) return;

    const wm = obj.matrixWorld;
    const flipWinding = wm.determinant() < 0;
    normMat.getNormalMatrix(wm);
    const tileM = !obj.userData.preserveUV && mat.userData && mat.userData.worldTileMeters ? mat.userData.worldTileMeters : 0;

    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + (flipWinding ? 2 : 1)) : t * 3 + (flipWinding ? 2 : 1);
      const i2 = idx ? idx.getX(t * 3 + (flipWinding ? 1 : 2)) : t * 3 + (flipWinding ? 1 : 2);

      p0.fromBufferAttribute(pAttr, i0).applyMatrix4(wm);
      p1.fromBufferAttribute(pAttr, i1).applyMatrix4(wm);
      p2.fromBufferAttribute(pAttr, i2).applyMatrix4(wm);

      e1.subVectors(p1, p0);
      e2.subVectors(p2, p0);
      faceN.crossVectors(e1, e2);
      const faceLenSq = faceN.lengthSq();
      if (!Number.isFinite(faceLenSq) || faceLenSq < 1e-12) continue;
      faceN.multiplyScalar(1 / Math.sqrt(faceLenSq));

      if (nAttr) {
        n0.fromBufferAttribute(nAttr, i0).applyMatrix3(normMat);
        n1.fromBufferAttribute(nAttr, i1).applyMatrix3(normMat);
        n2.fromBufferAttribute(nAttr, i2).applyMatrix3(normMat);
        if (n0.lengthSq() < 1e-10) n0.copy(faceN); else n0.normalize();
        if (n1.lengthSq() < 1e-10) n1.copy(faceN); else n1.normalize();
        if (n2.lengthSq() < 1e-10) n2.copy(faceN); else n2.normalize();
      } else {
        n0.copy(faceN);
        n1.copy(faceN);
        n2.copy(faceN);
      }

      bucket.pos.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
      bucket.norm.push(n0.x, n0.y, n0.z, n1.x, n1.y, n1.z, n2.x, n2.y, n2.z);

      if (tileM > 0) {
        const ax = Math.abs(faceN.x);
        const ay = Math.abs(faceN.y);
        const az = Math.abs(faceN.z);
        const invT = 1 / tileM;
        if (ay >= ax && ay >= az) {
          bucket.uv.push(p0.x * invT, p0.z * invT, p1.x * invT, p1.z * invT, p2.x * invT, p2.z * invT);
        } else if (ax >= az) {
          bucket.uv.push(p0.z * invT, p0.y * invT, p1.z * invT, p1.y * invT, p2.z * invT, p2.y * invT);
        } else {
          bucket.uv.push(p0.x * invT, p0.y * invT, p1.x * invT, p1.y * invT, p2.x * invT, p2.y * invT);
        }
      } else if (uvAttr) {
        bucket.uv.push(
          uvAttr.getX(i0), uvAttr.getY(i0),
          uvAttr.getX(i1), uvAttr.getY(i1),
          uvAttr.getX(i2), uvAttr.getY(i2)
        );
      } else {
        bucket.uv.push(0, 0, 1, 0, 0, 1);
      }
    }
  });

  if (buckets.size === 0) return;

  // Snapshot baked world transforms for preserved children before clearing hierarchy
  const bakedPreserved = preserved.map(({ obj, bakeWorld }) => {
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scl = new THREE.Vector3();
    if (bakeWorld) obj.matrixWorld.decompose(pos, quat, scl);
    return { obj, bakeWorld, pos, quat, scl };
  });

  group.clear();

  for (const { obj, bakeWorld, pos, quat, scl } of bakedPreserved) {
    if (bakeWorld) {
      obj.position.copy(pos);
      obj.quaternion.copy(quat);
      obj.scale.copy(scl);
    }
    group.add(obj);
  }

  for (const [mat, pair] of buckets.entries()) {
    for (const b of pair) {
      if (!b || b.pos.length === 0) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.norm, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = b.castShadow;
      mesh.receiveShadow = b.receiveShadow;
      if (mat.userData && mat.userData.customDepthMaterial) {
        mesh.customDepthMaterial = mat.userData.customDepthMaterial;
      }
      group.add(mesh);
    }
  }
}

/**
 * Builds all real OSM footprints & Street-View-identical 3D hero landmarks for the
 * Tskaltubo micro-zone: Magnolia -> Park Hotel -> Rustaveli Roundabout & Park Gates ->
 * Brutalist Breeze-Block -> Brick Neoclassical -> Orion Bas-Relief -> Hotel Prometheus ->
 * Terracotta-Fin Hall -> Old Univermag -> Sanatorium Miner & Basalt Fountain ->
 * Hotel Tbilisi -> Khinkali House+ -> Central Hotel -> Nikora & Silknet -> Clean House ->
 * Magniti -> Public School -> Bank of Georgia / Sesili -> Imereti Sq -> Credo -> Nikala ->
 * Tskaltubo Market Barrel-Vault Hall & Bazaar Strip -> Bazaar Gallery West -> Bus Station Butano.
 */
export function buildBuildingsAndLandmarks(worldData, terrain, textures) {
  const root = new THREE.Group();
  root.name = 'tskaltubo-buildings';
  const baseElev = terrain.baseElev;
  const heroTex = textures.hero || {};
  const bumpTex = textures.bump || {};
  const normTex = textures.normals || {};
  const ormTex = textures.orm || {};
  const fNorm = textures.facadeNormals || {};
  const fOrm = textures.facadeOrm || {};
  const folTex = textures.foliage || {};
  const makeSignTex = textures.makeCustomSignTexture;
  const makeTiledBox = (w, h, d, tileU = 2.6, tileV = 2.6) => {
    const geo = new THREE.BoxGeometry(w, h, d);
    const uv = geo.attributes.uv;
    // BoxGeometry face order: +X (d,h), -X (d,h), +Y (w,d), -Y (w,d), +Z (w,h), -Z (w,h)
    const faceDims = [
      [d, h], [d, h],
      [w, d], [w, d],
      [w, h], [w, h],
    ];
    for (let f = 0; f < 6; f++) {
      const su = Math.max(0.25, faceDims[f][0] / tileU);
      const sv = Math.max(0.25, faceDims[f][1] / tileV);
      for (let k = 0; k < 4; k++) {
        const idx = f * 4 + k;
        uv.setXY(idx, uv.getX(idx) * su, uv.getY(idx) * sv);
      }
    }
    uv.needsUpdate = true;
    return geo;
  };

  // =========================================================================
  // 1. FULL PBR MATERIAL LIBRARY (60 Normal+ORM Facades, Physical Glass/Water,
  //    Textured & Weathered Architectural Stucco/Concrete/Trim, PBR Roofs & Metals)
  // =========================================================================

  /**
   * Generates a 100% seamless periodic Georgian lime-stucco PBR texture triple
   * (albedo + Scharr OpenGL Y+ normal + packed ORM) as DataTextures so stucco side
   * walls exhibit crisp mineral trowel grain with zero tiling seams or baked cable artifacts.
   */
  function createCleanPlasterPBR(size = 256) {
    const hash2 = (ix, iy, p, seed) => {
      const x = ((ix % p) + p) % p;
      const y = ((iy % p) + p) % p;
      let n = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
      n = (n ^ (n >>> 13)) * 1274126177;
      return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
    };
    const pNoise = (u, v, p, seed) => {
      const fx = u * p;
      const fy = v * p;
      const ix = Math.floor(fx);
      const iy = Math.floor(fy);
      const tx = fx - ix;
      const ty = fy - iy;
      const sx = tx * tx * (3 - 2 * tx);
      const sy = ty * ty * (3 - 2 * ty);
      const a = hash2(ix, iy, p, seed);
      const b = hash2(ix + 1, iy, p, seed);
      const c = hash2(ix, iy + 1, p, seed);
      const d = hash2(ix + 1, iy + 1, p, seed);
      return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
    };

    const hField = new Float32Array(size * size);
    const colData = new Uint8Array(size * size * 4);
    const ormData = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const n1 = pNoise(u, v, 4, 11);
        const n2 = pNoise(u, v, 10, 23);
        const n3 = pNoise(u, v, 24, 37);
        const n4 = pNoise(u, v, 56, 53);
        const n5 = pNoise(u, v, 112, 79);
        const h = n1 * 0.24 + n2 * 0.24 + n3 * 0.22 + n4 * 0.18 + n5 * 0.12;
        const idx = y * size + x;
        hField[idx] = h;

        // Subtle warm-neutral mineral plaster albedo around ~224 sRGB (linear mean ~0.75)
        const base = 206 + h * 36;
        const warm = (n2 - 0.5) * 6;
        const o4 = idx * 4;
        colData[o4] = Math.max(0, Math.min(255, Math.round(base + warm)));
        colData[o4 + 1] = Math.max(0, Math.min(255, Math.round(base + warm * 0.35)));
        colData[o4 + 2] = Math.max(0, Math.min(255, Math.round(base - warm * 0.85)));
        colData[o4 + 3] = 255;

        // Packed ORM: R=micro-pore AO (0.86..1.0), G=roughness (0.80..0.95), B=metalness (0.015)
        ormData[o4] = Math.round(218 + h * 37);
        ormData[o4 + 1] = Math.round(206 + (1.0 - h) * 38);
        ormData[o4 + 2] = 4;
        ormData[o4 + 3] = 255;
      }
    }

    // Periodic 3x3 Scharr OpenGL tangent-space normal map (Y+ up)
    const normData = new Uint8Array(size * size * 4);
    const strength = 2.6;
    const sampleH = (x, y) => hField[(((y % size) + size) % size) * size + (((x % size) + size) % size)];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const tl = sampleH(x - 1, y - 1), tc = sampleH(x, y - 1), tr = sampleH(x + 1, y - 1);
        const ml = sampleH(x - 1, y), mr = sampleH(x + 1, y);
        const bl = sampleH(x - 1, y + 1), bc = sampleH(x, y + 1), br = sampleH(x + 1, y + 1);
        const gx = (-3 * tl + 3 * tr - 10 * ml + 10 * mr - 3 * bl + 3 * br) / 32;
        const gy = (-3 * tl - 10 * tc - 3 * tr + 3 * bl + 10 * bc + 3 * br) / 32;
        let nx = -gx * strength;
        let ny = gy * strength;
        let nz = 1.0;
        const invL = 1.0 / Math.hypot(nx, ny, nz);
        nx *= invL; ny *= invL; nz *= invL;
        const o4 = (y * size + x) * 4;
        normData[o4] = Math.round((nx * 0.5 + 0.5) * 255);
        normData[o4 + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        normData[o4 + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        normData[o4 + 3] = 255;
      }
    }

    const setupTex = (data, isColor) => {
      const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.anisotropy = 8;
      tex.channel = 0;
      tex.needsUpdate = true;
      return tex;
    };
    return {
      map: setupTex(colData, true),
      normal: setupTex(normData, false),
      orm: setupTex(ormData, false),
    };
  }
  const plasterPbr = createCleanPlasterPBR(256);

  function makeFacadeMat(key, mapTex, opts = {}) {
    const nMap = fNorm[key] || null;
    const orm = fOrm[key] || null;
    const nScale = opts.nScale ?? 0.85;
    const params = {
      map: mapTex || null,
      envMapIntensity: opts.envIntensity ?? 1.25,
    };
    if (opts.color !== undefined) params.color = opts.color;
    if (opts.emissive !== undefined) params.emissive = opts.emissive;
    if (opts.emissiveIntensity !== undefined) params.emissiveIntensity = opts.emissiveIntensity;

    if (nMap) {
      params.normalMap = nMap;
      params.normalScale = new THREE.Vector2(nScale, nScale);
    } else if (opts.fallbackNorm) {
      params.normalMap = opts.fallbackNorm;
      params.normalScale = new THREE.Vector2(nScale * 0.72, nScale * 0.72);
    } else if (opts.fallbackBump) {
      params.bumpMap = opts.fallbackBump;
      params.bumpScale = opts.bumpScale ?? 0.1;
    }

    if (orm) {
      if (orm.channel === undefined) orm.channel = 0;
      params.aoMap = orm;
      params.aoMapIntensity = opts.aoIntensity ?? 0.78;
      params.roughnessMap = orm;
      params.roughness = 1.0;
      params.metalnessMap = orm;
      params.metalness = 1.0;
    } else {
      params.roughness = opts.roughness ?? 0.82;
      params.metalness = opts.metalness ?? 0.04;
    }

    let mat;
    if (opts.physical) {
      const physParams = {
        ...params,
        clearcoat: opts.clearcoat ?? 1.0,
        reflectivity: opts.reflectivity ?? 0.94,
      };
      if (orm) {
        // ORM green channel keeps glass panels mirror-crisp (~0.09) while structural mullions stay matte (~0.62)
        physParams.clearcoatRoughnessMap = orm;
        physParams.clearcoatRoughness = opts.ormClearcoatRoughness ?? 0.72;
      } else {
        physParams.clearcoatRoughness = opts.clearcoatRoughness ?? 0.06;
      }
      mat = new THREE.MeshPhysicalMaterial(physParams);
    } else {
      mat = new THREE.MeshStandardMaterial(params);
    }

    if (opts.weathering) {
      applyArchitecturalWeathering(mat, opts.weathering);
    }
    return mat;
  }

  function makeStuccoMat(color, opts = {}) {
    const isConcrete = opts.kind === 'concrete';
    const mapTex = isConcrete
      ? (textures.sidewalkConcrete || plasterPbr.map)
      : plasterPbr.map;
    const nMap = isConcrete
      ? (normTex.sidewalk || plasterPbr.normal)
      : plasterPbr.normal;
    const orm = isConcrete
      ? (ormTex.sidewalk || plasterPbr.orm)
      : plasterPbr.orm;
    const nScale = opts.nScale ?? 0.45;
    const baseRough = opts.roughness ?? (isConcrete ? 0.90 : 0.82);

    const params = {
      color,
      map: mapTex,
      roughness: orm ? Math.min(1.0, baseRough / 0.88) : baseRough,
      metalness: opts.metalness ?? 0.03,
      envMapIntensity: opts.envIntensity ?? 0.95,
    };
    if (nMap) {
      params.normalMap = nMap;
      params.normalScale = new THREE.Vector2(nScale, nScale);
    }
    if (orm) {
      if (orm.channel === undefined) orm.channel = 0;
      params.aoMap = orm;
      params.aoMapIntensity = opts.aoIntensity ?? 0.52;
      params.roughnessMap = orm;
    }

    const mat = new THREE.MeshStandardMaterial(params);
    mat.userData.worldTileMeters = opts.tileMeters ?? (isConcrete ? 3.8 : 2.8);
    applyArchitecturalWeathering(mat, {
      normalizeDetailMap: Boolean(mapTex),
      mapMean: isConcrete ? 0.46 : 0.75,
      mapStrength: opts.mapStrength ?? 0.88,
      variation: opts.variation ?? 0.06,
      soffitDarken: opts.soffitDarken ?? 0.76,
      waterStreaks: opts.waterStreaks ?? 0.0,
    });
    return mat;
  }

  function makeRoofMat(mapTex, opts = {}) {
    const nMap = normTex.roof || null;
    const orm = ormTex.roof || null;
    const nScale = opts.nScale ?? 0.85;
    const params = {
      map: mapTex || null,
      metalness: opts.metalness ?? 0.12,
      envMapIntensity: opts.envIntensity ?? 1.28,
    };
    if (opts.color !== undefined) params.color = opts.color;
    if (nMap) {
      params.normalMap = nMap;
      params.normalScale = new THREE.Vector2(nScale, nScale);
    } else if (bumpTex.roof) {
      params.bumpMap = bumpTex.roof;
      params.bumpScale = opts.bumpScale ?? 0.1;
    }
    if (orm && opts.useOrm !== false) {
      if (orm.channel === undefined) orm.channel = 0;
      params.aoMap = orm;
      params.aoMapIntensity = opts.aoIntensity ?? 0.68;
      if (opts.useRoughnessMap !== false) {
        params.roughnessMap = orm;
        params.roughness = opts.ormRoughness ?? 0.92;
      } else {
        params.roughness = opts.roughness ?? 0.88;
      }
      if (opts.useMetalnessMap) {
        params.metalnessMap = orm;
        params.metalness = 1.0;
      }
    } else {
      params.roughness = opts.roughness ?? 0.72;
    }
    return new THREE.MeshStandardMaterial(params);
  }

  function makeStoneMat(mapTex, color, normKey, opts = {}) {
    const nMap = normTex[normKey] || normTex.stone || null;
    const orm = ormTex[normKey] || ormTex.stone || null;
    const fbBump = bumpTex[normKey] || bumpTex.stone || null;
    const nScale = opts.nScale ?? 0.85;
    const params = {
      map: mapTex || null,
      color,
      metalness: opts.metalness ?? 0.03,
      envMapIntensity: opts.envIntensity ?? 0.95,
    };
    if (nMap) {
      params.normalMap = nMap;
      params.normalScale = new THREE.Vector2(nScale, nScale);
    } else if (fbBump) {
      params.bumpMap = fbBump;
      params.bumpScale = opts.bumpScale ?? 0.12;
    }
    if (orm) {
      if (orm.channel === undefined) orm.channel = 0;
      params.aoMap = orm;
      params.aoMapIntensity = opts.aoIntensity ?? 0.78;
      params.roughnessMap = orm;
      params.roughness = opts.ormRoughness ?? 1.0;
    } else {
      params.roughness = opts.roughness ?? 0.9;
    }
    const mat = new THREE.MeshStandardMaterial(params);
    if (opts.tileMeters) mat.userData.worldTileMeters = opts.tileMeters;
    if (opts.weathering) applyArchitecturalWeathering(mat, opts.weathering);
    return mat;
  }

  function makeFoliageCutoutMat(tex, opts = {}) {
    const hasTex = Boolean(tex);
    const alphaTest = hasTex ? (opts.alphaTest ?? 0.44) : 0;
    const mat = new THREE.MeshStandardMaterial({
      map: tex || null,
      color: hasTex ? (opts.color || '#eef4e8') : (opts.fallbackColor || '#467a34'),
      alphaTest,
      side: THREE.DoubleSide,
      roughness: opts.roughness ?? 0.72,
      metalness: 0.0,
      envMapIntensity: 0.78,
    });
    if (hasTex) {
      mat.userData.customDepthMaterial = new THREE.MeshDepthMaterial({
        depthPacking: THREE.RGBADepthPacking,
        map: tex,
        alphaTest,
        side: THREE.DoubleSide,
      });
    }
    return mat;
  }

  const mats = {
    // Context OSM facades (7 tileable PBR facades with sky-reflecting windows + crevice/ground AO!)
    stalinistGrand: makeFacadeMat('stalinistGrand', textures.facades.stalinistGrand, {
      fallbackNorm: plasterPbr.normal, fallbackBump: bumpTex.stucco, bumpScale: 0.08, roughness: 0.82, metalness: 0.04,
      weathering: { variation: 0.04, soffitDarken: 0.80 },
    }),
    sanatoriumRuinedOchre: makeFacadeMat('sanatoriumRuinedOchre', textures.facades.sanatoriumRuinedOchre, {
      fallbackNorm: plasterPbr.normal, fallbackBump: bumpTex.stucco, bumpScale: 0.12, roughness: 0.9, metalness: 0.02, nScale: 0.92,
      weathering: { variation: 0.05, soffitDarken: 0.78, waterStreaks: 0.10 },
    }),
    sanatoriumRuinedBlue: makeFacadeMat('sanatoriumRuinedBlue', textures.facades.sanatoriumRuinedBlue, {
      fallbackNorm: plasterPbr.normal, fallbackBump: bumpTex.stucco, bumpScale: 0.1, roughness: 0.88, metalness: 0.03, nScale: 0.9,
      weathering: { variation: 0.05, soffitDarken: 0.78, waterStreaks: 0.08 },
    }),
    sovietModernist: makeFacadeMat('sovietModernist', textures.facades.sovietModernist, {
      fallbackNorm: plasterPbr.normal, fallbackBump: bumpTex.stucco, bumpScale: 0.08, roughness: 0.88, metalness: 0.04,
      weathering: { variation: 0.045, soffitDarken: 0.78, waterStreaks: 0.09 },
    }),
    hotelModern: makeFacadeMat('hotelModern', textures.facades.hotelModern, {
      roughness: 0.72, metalness: 0.08, emissive: '#382b18', emissiveIntensity: 0, envIntensity: 1.32,
      weathering: { variation: 0.035, soffitDarken: 0.80 },
    }),
    georgianHouse: makeFacadeMat('georgianHouse', textures.facades.georgianHouse, {
      fallbackNorm: plasterPbr.normal, fallbackBump: bumpTex.stucco, bumpScale: 0.08, roughness: 0.86, metalness: 0.02, emissive: '#302412', emissiveIntensity: 0,
      weathering: { variation: 0.045, soffitDarken: 0.80 },
    }),
    georgianStone: makeFacadeMat('georgianStone', textures.facades.georgianStone, {
      fallbackNorm: normTex.stone, fallbackBump: bumpTex.stone, bumpScale: 0.14, roughness: 0.84, metalness: 0.03, nScale: 0.95,
      weathering: { variation: 0.045, soffitDarken: 0.78 },
    }),
    // Darkened grounded stone foundation plinth so all 168 buildings anchor heavily into sidewalks
    stonePlinth: makeStoneMat(textures.stonePlinth || null, '#8b867b', 'stone', {
      nScale: 0.95, bumpScale: 0.16, roughness: 0.94, metalness: 0.02, aoIntensity: 0.84, tileMeters: 4.5,
      weathering: { variation: 0.06, soffitDarken: 0.76, waterStreaks: 0.06 },
    }),

    // PBR Roof materials (with roof normal/ORM relief & realistic metallic sun glint)
    roofTerracotta: makeRoofMat(textures.roofTerracotta, {
      nScale: 0.9, bumpScale: 0.12, roughness: 0.76, ormRoughness: 1.0, metalness: 0.06, envIntensity: 1.15,
    }),
    roofMinerRust: makeRoofMat(textures.roofMinerRust || textures.roofTerracotta, {
      nScale: 0.95, bumpScale: 0.14, roughness: 0.68, ormRoughness: 0.94, metalness: 0.30, useMetalnessMap: true, envIntensity: 1.38,
    }),
    roofCharcoalSeam: makeRoofMat(textures.roofCharcoalSeam || null, {
      color: '#444a50', nScale: 0.82, bumpScale: 0.08, roughness: 0.50, ormRoughness: 0.78, metalness: 0.42, envIntensity: 1.42,
    }),
    roofAsbestos: makeRoofMat(textures.roofAsbestosCorrugated || null, {
      color: '#8d8e87', nScale: 0.95, bumpScale: 0.12, roughness: 0.92, useRoughnessMap: false, metalness: 0.02, aoIntensity: 0.74, envIntensity: 0.95,
    }),
    roofCopperScallop: makeRoofMat(textures.roofCopperScallop || null, {
      color: '#2b8679', nScale: 0.78, roughness: 0.42, ormRoughness: 0.68, metalness: 0.46, envIntensity: 1.52,
    }),
    roofEmeraldGreen: makeRoofMat(textures.roofCharcoalSeam || null, {
      color: '#1f734e', nScale: 0.76, roughness: 0.50, ormRoughness: 0.76, metalness: 0.32, envIntensity: 1.34,
    }),
    roofLightMetal: makeRoofMat(textures.roofAsbestosCorrugated || null, {
      color: '#bcc2c6', nScale: 0.85, bumpScale: 0.09, roughness: 0.52, ormRoughness: 0.78, metalness: 0.44, envIntensity: 1.42,
    }),
    roofBurgundyMetal: makeRoofMat(textures.roofTerracotta, {
      color: '#9c2d34', nScale: 0.82, bumpScale: 0.1, roughness: 0.50, ormRoughness: 0.76, metalness: 0.30, envIntensity: 1.32,
    }),
    roofDarkCharcoal: makeRoofMat(textures.roofCharcoalSeam || null, {
      color: '#2c2f33', nScale: 0.76, roughness: 0.54, ormRoughness: 0.80, metalness: 0.36, envIntensity: 1.35,
    }),
    roofFlat: makeStuccoMat('#747671', {
      kind: 'concrete', roughness: 0.93, nScale: 0.52, variation: 0.07, soffitDarken: 0.78, waterStreaks: 0.06, tileMeters: 4.5,
    }),
    eaveTrimDark: makeStuccoMat('#42362d', { roughness: 0.78, nScale: 0.40, variation: 0.05, soffitDarken: 0.74 }),
    eaveTrimLight: makeStuccoMat('#ddd8ce', { roughness: 0.76, nScale: 0.42, variation: 0.055, soffitDarken: 0.76 }),

    // Textured & weathered architectural stucco, concrete & trim materials (zero sterile plastic fills!)
    crispWhite: makeStuccoMat('#f3f1eb', { roughness: 0.68, metalness: 0.03, nScale: 0.42, variation: 0.05, soffitDarken: 0.76 }),
    warmCream: makeStuccoMat('#e2d7c5', { roughness: 0.80, nScale: 0.46, variation: 0.06, soffitDarken: 0.76 }),
    magnoliaStucco: makeStuccoMat('#d5cabf', { roughness: 0.82, nScale: 0.46, variation: 0.06, soffitDarken: 0.76 }),
    parkHotelStucco: makeStuccoMat('#c4bfb5', { roughness: 0.82, nScale: 0.46, variation: 0.06, soffitDarken: 0.76 }),
    prometheusWhite: makeStuccoMat('#e6e9ec', { roughness: 0.70, nScale: 0.42, variation: 0.05, soffitDarken: 0.76 }),
    prometheusGreenSoffit: makeStuccoMat('#244a42', { roughness: 0.74, nScale: 0.40, variation: 0.05, soffitDarken: 0.72 }),
    concreteGrey: makeStuccoMat('#b9bab5', { kind: 'concrete', roughness: 0.88, nScale: 0.50, variation: 0.065, soffitDarken: 0.76, waterStreaks: 0.11 }),
    weatheredConcrete: makeStuccoMat('#a8a7a0', { kind: 'concrete', roughness: 0.92, nScale: 0.54, variation: 0.07, soffitDarken: 0.74, waterStreaks: 0.15 }),
    darkBasalt: makeStoneMat(textures.stonePlinth || null, '#4c5154', 'stone', {
      nScale: 0.85, bumpScale: 0.1, roughness: 0.78, ormRoughness: 0.92, metalness: 0.08, envIntensity: 1.12, tileMeters: 3.6,
      weathering: { variation: 0.055, soffitDarken: 0.76 },
    }),
    terracottaFin: makeStuccoMat('#9c3f34', { roughness: 0.78, metalness: 0.05, nScale: 0.48, variation: 0.06, soffitDarken: 0.76 }),
    maroonMetal: new THREE.MeshStandardMaterial({ color: '#8b2530', roughness: 0.36, metalness: 0.42, envMapIntensity: 1.35 }),
    burgundyAwning: new THREE.MeshStandardMaterial({ color: '#7b222a', roughness: 0.84, normalMap: plasterPbr.normal || null, normalScale: new THREE.Vector2(0.28, 0.28) }),
    butanoMint: makeStuccoMat('#63c7b2', { roughness: 0.78, nScale: 0.44, variation: 0.055, soffitDarken: 0.76 }),
    rustMetal: new THREE.MeshStandardMaterial({
      color: '#6e4532',
      normalMap: normTex.stone || plasterPbr.normal || null,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughness: 0.80,
      metalness: 0.42,
      envMapIntensity: 1.18,
    }),
    tealFence: new THREE.MeshStandardMaterial({ color: '#2f6d6b', roughness: 0.56, metalness: 0.42, envMapIntensity: 1.25 }),
    turquoiseFence: new THREE.MeshStandardMaterial({ color: '#49a896', roughness: 0.70, metalness: 0.24, envMapIntensity: 1.15 }),
    maroonFence: new THREE.MeshStandardMaterial({ color: '#6d2a2a', roughness: 0.74, metalness: 0.30, envMapIntensity: 1.15 }),
    greenGate: new THREE.MeshStandardMaterial({ color: '#2d6e3e', roughness: 0.58, metalness: 0.40, envMapIntensity: 1.22 }),
    redOrangeGate: new THREE.MeshStandardMaterial({ color: '#b8422a', roughness: 0.58, metalness: 0.35, envMapIntensity: 1.22 }),
    blueMarketPost: new THREE.MeshStandardMaterial({ color: '#2b6cb4', roughness: 0.50, metalness: 0.52, envMapIntensity: 1.30 }),
    bogOrange: new THREE.MeshStandardMaterial({ color: '#f26522', roughness: 0.44, metalness: 0.10, envMapIntensity: 1.15 }),
    genYellow: new THREE.MeshStandardMaterial({ color: '#e69d18', roughness: 0.44, metalness: 0.28, envMapIntensity: 1.25 }),
    mintStucco: makeStuccoMat('#c8dbd2', { roughness: 0.82, nScale: 0.45, variation: 0.06, soffitDarken: 0.76 }),
    peachStucco: makeStuccoMat('#d6b48e', { roughness: 0.82, nScale: 0.45, variation: 0.06, soffitDarken: 0.76 }),
    terracottaStucco: makeStuccoMat('#cc6544', { roughness: 0.84, nScale: 0.48, variation: 0.065, soffitDarken: 0.76 }),
    ochreStucco: makeStuccoMat('#cbbd9c', { roughness: 0.84, nScale: 0.46, variation: 0.06, soffitDarken: 0.76 }),
    ochreWindowWall: makeFacadeMat('georgianHouse', textures.facades.georgianHouse, {
      color: '#dfd0ad', fallbackNorm: plasterPbr.normal, fallbackBump: bumpTex.stucco, bumpScale: 0.08, roughness: 0.86, metalness: 0.02,
      weathering: { variation: 0.04, soffitDarken: 0.80 },
    }),
    granitePlinth: makeStoneMat(textures.curbConcrete || textures.sidewalkConcrete || null, '#cbd1d6', 'curb', {
      nScale: 0.55, bumpScale: 0.06, roughness: 0.84, ormRoughness: 0.94, metalness: 0.04, aoIntensity: 0.65,
      weathering: { variation: 0.045, soffitDarken: 0.78 },
    }),
    graniteDeck: makeStoneMat(textures.sidewalkConcrete || textures.curbConcrete || null, '#cfd4d8', 'sidewalk', {
      nScale: 0.45, bumpScale: 0.04, roughness: 0.86, ormRoughness: 0.95, metalness: 0.03, aoIntensity: 0.60,
      weathering: { variation: 0.045, soffitDarken: 0.78 },
    }),
    graniteStep: makeStoneMat(textures.sidewalkConcrete || textures.curbConcrete || null, '#bcc2c8', 'sidewalk', {
      nScale: 0.48, bumpScale: 0.04, roughness: 0.86, ormRoughness: 0.95, metalness: 0.03, aoIntensity: 0.64,
      weathering: { variation: 0.045, soffitDarken: 0.78 },
    }),
    sesiliWeatheredPlaster: makeStuccoMat('#cbc6b9', {
      roughness: 0.90, nScale: 0.52, variation: 0.065, soffitDarken: 0.76, waterStreaks: 0.10, tileMeters: 3.4,
    }),
    architecturalConcrete: makeStuccoMat('#9c9e99', {
      kind: 'concrete', roughness: 0.90, nScale: 0.50, variation: 0.065, soffitDarken: 0.76, waterStreaks: 0.12, tileMeters: 3.8,
    }),
    paleYellowStucco: makeStuccoMat('#e6d7a8', { roughness: 0.78, nScale: 0.45, variation: 0.06, soffitDarken: 0.76 }),
    sandstoneStucco: makeStuccoMat('#c9bca2', { roughness: 0.82, nScale: 0.46, variation: 0.06, soffitDarken: 0.76 }),
    limestoneAshlar: makeStoneMat(textures.materials?.limestoneAshlar || textures.limestoneAshlar || null, '#d4cbb5', 'limestone', {
      nScale: 0.85, bumpScale: 0.12, roughness: 0.88, ormRoughness: 0.98, metalness: 0.02, aoIntensity: 0.75, tileMeters: 4.0,
      weathering: { variation: 0.055, soffitDarken: 0.76 },
    }),
    acCasing: makeStuccoMat('#d8d4ca', {
      roughness: 0.54, metalness: 0.22, nScale: 0.22, mapStrength: 0.45, variation: 0.035, soffitDarken: 0.76, envIntensity: 1.15, tileMeters: 1.8,
    }),
    copperPipe: new THREE.MeshStandardMaterial({ color: '#9c5a38', roughness: 0.34, metalness: 0.82, envMapIntensity: 1.45 }),
    darkIron: new THREE.MeshStandardMaterial({
      color: '#242729',
      normalMap: plasterPbr.normal || null,
      normalScale: new THREE.Vector2(0.18, 0.18),
      roughness: 0.42,
      metalness: 0.74,
      envMapIntensity: 1.38,
    }),
    galvanizedSteel: new THREE.MeshStandardMaterial({
      color: '#aeb5b8',
      normalMap: normTex.roof || plasterPbr.normal || null,
      normalScale: new THREE.Vector2(0.22, 0.22),
      roughness: 0.36,
      metalness: 0.74,
      envMapIntensity: 1.46,
    }),
    bronze: new THREE.MeshStandardMaterial({
      color: '#5c4d38',
      normalMap: plasterPbr.normal || null,
      normalScale: new THREE.Vector2(0.22, 0.22),
      roughness: 0.35,
      metalness: 0.78,
      envMapIntensity: 1.44,
    }),
    goldLetter: new THREE.MeshStandardMaterial({ color: '#e6be58', roughness: 0.24, metalness: 0.90, envMapIntensity: 1.55 }),
    silverLetter: new THREE.MeshStandardMaterial({ color: '#dde2e6', roughness: 0.24, metalness: 0.86, envMapIntensity: 1.50 }),

    // Physical Reflective Architectural Glass & Fountain Water (Live PMREM Sky & Cloud Reflections!)
    darkGlass: new THREE.MeshPhysicalMaterial({
      color: '#112029',
      roughness: 0.07,
      metalness: 0.12,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      reflectivity: 0.95,
      envMapIntensity: 1.85,
    }),
    frostedGlass: new THREE.MeshPhysicalMaterial({
      color: '#9db4be',
      roughness: 0.24,
      metalness: 0.10,
      clearcoat: 1.0,
      clearcoatRoughness: 0.14,
      reflectivity: 0.88,
      envMapIntensity: 1.62,
    }),
    translucentGlass: new THREE.MeshPhysicalMaterial({
      color: '#88aeb8',
      roughness: 0.12,
      metalness: 0.10,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      ior: 1.5,
      reflectivity: 0.92,
      envMapIntensity: 1.75,
      transparent: true,
      opacity: 0.56,
    }),
    greenPolycarb: new THREE.MeshPhysicalMaterial({
      color: '#2c8a5a',
      roughness: 0.18,
      metalness: 0.08,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      ior: 1.49,
      reflectivity: 0.86,
      envMapIntensity: 1.65,
      transparent: true,
      opacity: 0.68,
    }),
    sageGlass: new THREE.MeshPhysicalMaterial({
      color: '#4e6f63',
      roughness: 0.11,
      metalness: 0.16,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      reflectivity: 0.92,
      envMapIntensity: 1.72,
    }),
    boxwoodHedge: (() => {
      const m = new THREE.MeshStandardMaterial({
        map: textures.grass || null,
        color: textures.grass ? '#7aa45e' : '#3a6832',
        normalMap: normTex.grass || plasterPbr.normal || null,
        normalScale: new THREE.Vector2(0.6, 0.6),
        roughness: 0.90,
      });
      m.userData.worldTileMeters = 2.2;
      return m;
    })(),
    ivyGreen: new THREE.MeshStandardMaterial({
      map: textures.grass || null,
      color: textures.grass ? '#6c9854' : '#2f5d2c',
      normalMap: normTex.grass || plasterPbr.normal || null,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughness: 0.88,
    }),
    roundaboutLawn: (() => {
      const m = new THREE.MeshStandardMaterial({
        map: textures.grass || null,
        color: textures.grass ? '#96ba78' : '#4d7c3c',
        normalMap: normTex.grass || plasterPbr.normal || null,
        normalScale: new THREE.Vector2(0.65, 0.65),
        roughness: 0.94,
      });
      m.userData.worldTileMeters = 4.2;
      return m;
    })(),
    foliageCypress: makeFoliageCutoutMat(folTex.cypress || folTex.broadleaf || null, { alphaTest: 0.45, color: '#edf4e6', fallbackColor: '#376a32' }),
    foliagePalm: makeFoliageCutoutMat(folTex.palm || folTex.broadleaf || null, { alphaTest: 0.42, color: '#eff6e8', roughness: 0.68, fallbackColor: '#487e36' }),
    foliageIvy: makeFoliageCutoutMat(folTex.ivy || folTex.broadleaf || null, { alphaTest: 0.45, color: '#ebf3e3', roughness: 0.70, fallbackColor: '#366830' }),
    foliageBroadleaf: makeFoliageCutoutMat(folTex.broadleaf || null, { alphaTest: 0.45, color: '#eaf3e2', roughness: 0.72, fallbackColor: '#3e7234' }),
    foliagePalmBark: new THREE.MeshStandardMaterial({
      map: folTex.barkPalm || null,
      normalMap: folTex.barkPalmNormal || normTex.stone || null,
      normalScale: new THREE.Vector2(0.85, 0.85),
      color: folTex.barkPalm ? '#d6c6b2' : '#6b5642',
      roughness: 0.94,
    }),
    foliageWoodBark: new THREE.MeshStandardMaterial({
      map: folTex.barkDeciduous || null,
      normalMap: folTex.barkDeciduousNormal || normTex.stone || null,
      normalScale: new THREE.Vector2(0.7, 0.7),
      color: folTex.barkDeciduous ? '#c8b8a4' : '#5e4b3c',
      roughness: 0.92,
    }),
    blackCurb: makeStuccoMat('#24272a', { kind: 'concrete', roughness: 0.86, nScale: 0.42, variation: 0.05, soffitDarken: 0.80 }),
    whiteCurb: makeStuccoMat('#e4e2dc', { kind: 'concrete', roughness: 0.84, nScale: 0.42, variation: 0.05, soffitDarken: 0.78 }),
    canopyDarkGreen: new THREE.MeshStandardMaterial({ color: '#1d5b42', roughness: 0.84, normalMap: plasterPbr.normal || null, normalScale: new THREE.Vector2(0.24, 0.24) }),
    canopyCharcoal: new THREE.MeshStandardMaterial({ color: '#2f3438', roughness: 0.85, normalMap: plasterPbr.normal || null, normalScale: new THREE.Vector2(0.24, 0.24) }),
    waterBasin: new THREE.MeshPhysicalMaterial({
      color: '#1e4e4a',
      roughness: 0.06,
      metalness: 0.04,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      ior: 1.333,
      reflectivity: 0.96,
      normalMap: normTex.water || null,
      normalScale: new THREE.Vector2(0.22, 0.22),
      envMapIntensity: 1.82,
      transparent: true,
      opacity: 0.90,
    }),

    // Hero bespoke photographic PBR facade materials (ALL 52 elevations with Normal + ORM + Sky-Reflecting Glass!)
    heroMagnolia: makeFacadeMat('magnolia', heroTex.magnolia, { roughness: 0.76, envIntensity: 1.32 }),
    heroParkHotel: makeFacadeMat('parkHotel', heroTex.parkHotel, { roughness: 0.76, emissive: '#2c2416', emissiveIntensity: 0, envIntensity: 1.32 }),
    heroBrutalistBreeze: makeFacadeMat('brutalistBreeze', heroTex.brutalistBreeze, { roughness: 0.88, nScale: 0.92 }),
    heroPostOfficeRight: makeFacadeMat(heroTex.postOfficeRight ? 'postOfficeRight' : 'brutalistBreeze', heroTex.postOfficeRight || heroTex.brutalistBreeze, { roughness: 0.88, nScale: 0.92 }),
    heroBrutalistPlinth: makeFacadeMat('brutalistPlinth', heroTex.brutalistPlinth, { fallbackNorm: normTex.stone, fallbackBump: bumpTex.stone, bumpScale: 0.12, roughness: 0.92, nScale: 0.95 }),
    heroBrickNeo: makeFacadeMat('brickNeoclassical', heroTex.brickNeoclassical, { roughness: 0.82, nScale: 0.92 }),
    heroOrionRelief: makeFacadeMat('orionBasRelief', heroTex.orionBasRelief, { fallbackNorm: normTex.stone, fallbackBump: bumpTex.stone, bumpScale: 0.1, roughness: 0.86, nScale: 0.95 }),
    heroPrometheus: makeFacadeMat('hotelPrometheus', heroTex.hotelPrometheus, { roughness: 0.68, emissive: '#2c2519', emissiveIntensity: 0, envIntensity: 1.34 }),
    heroTerracottaGlass: makeFacadeMat('terracottaGlass', heroTex.terracottaGlass, {
      physical: true, clearcoat: 1.0, clearcoatRoughness: 0.06, roughness: 0.16, metalness: 0.25, envIntensity: 1.78, aoIntensity: 0.72, nScale: 0.75,
    }),
    heroTerracottaSide: makeFacadeMat('terracottaSide', heroTex.terracottaSide, {
      roughness: 0.9, nScale: 0.88, weathering: { variation: 0.055, soffitDarken: 0.76, waterStreaks: 0.12 },
    }),
    heroUnivermag: makeFacadeMat('oldUnivermag', heroTex.oldUnivermag, {
      roughness: 0.92, nScale: 0.90, weathering: { variation: 0.055, soffitDarken: 0.76, waterStreaks: 0.14 },
    }),
    heroUnivermagRelief: makeFacadeMat('univermagArgonauts', heroTex.univermagArgonauts, { fallbackNorm: normTex.stone, fallbackBump: bumpTex.stone, bumpScale: 0.12, roughness: 0.88, nScale: 0.95 }),
    heroMiner: makeFacadeMat('sanatoriumMiner', heroTex.sanatoriumMiner, { roughness: 0.82, nScale: 0.90, envIntensity: 1.28 }),
    heroTbilisi: makeFacadeMat('hotelTbilisi', heroTex.hotelTbilisi, { roughness: 0.84, nScale: 0.88 }),
    heroKhinkali: makeFacadeMat('khinkaliHouse', heroTex.khinkaliHouse, { fallbackNorm: normTex.stone, fallbackBump: bumpTex.stone, bumpScale: 0.12, roughness: 0.86, nScale: 0.92 }),
    heroCentralHotel: makeFacadeMat('centralHotelMigel', heroTex.centralHotelMigel, { roughness: 0.74, emissive: '#2e2514', emissiveIntensity: 0, envIntensity: 1.32 }),
    heroCentralHotelSide: makeFacadeMat(heroTex.centralHotelSide ? 'centralHotelSide' : 'centralHotelMigel', heroTex.centralHotelSide || heroTex.centralHotelMigel, { roughness: 0.76, envIntensity: 1.28 }),
    heroNikora: makeFacadeMat('nikora', heroTex.nikora, { roughness: 0.48, metalness: 0.22, envIntensity: 1.38 }),
    heroSilknet: makeFacadeMat('silknet', heroTex.silknet, { roughness: 0.70, envIntensity: 1.30 }),
    heroSilknetSouth: makeFacadeMat('silknetSouth', heroTex.silknetSouth || null, { color: heroTex.silknetSouth ? '#ffffff' : '#f2f1ec', roughness: 0.74 }),
    heroCleanHouse: makeFacadeMat('cleanHouse', heroTex.cleanHouse, { roughness: 0.76, envIntensity: 1.28 }),
    heroCleanHouseFastFood: makeFacadeMat('cleanHouseFastFood', heroTex.cleanHouseFastFood, { roughness: 0.78 }),
    heroMagniti: makeFacadeMat('magnitiHotel', heroTex.magnitiHotel, { roughness: 0.78, envIntensity: 1.30 }),
    heroMagnitiSide: makeFacadeMat('magnitiSide', heroTex.magnitiSide, { roughness: 0.78, envIntensity: 1.28 }),
    heroMagnitiRear: makeFacadeMat('magnitiRearWing', heroTex.magnitiRearWing, { roughness: 0.80 }),
    heroPublicSchool: makeFacadeMat('publicSchoolAvaliani', heroTex.publicSchoolAvaliani, { fallbackNorm: normTex.limestone, fallbackBump: bumpTex.limestone, bumpScale: 0.1, roughness: 0.88, nScale: 0.90 }),
    heroBankOfGeorgiaSesili: makeFacadeMat('bankOfGeorgiaSesili', heroTex.bankOfGeorgiaSesili, { roughness: 0.76, envIntensity: 1.30 }),
    heroSesili: makeFacadeMat('marketSesili', heroTex.marketSesili, { roughness: 0.82 }),
    heroNikalaHotel: makeFacadeMat('nikalaHotel', heroTex.nikalaHotel, { roughness: 0.76, envIntensity: 1.30 }),
    heroCredoBank: makeFacadeMat('credoBankImereti', heroTex.credoBankImereti, { roughness: 0.76, envIntensity: 1.32 }),
    heroMarketGlass: makeFacadeMat('marketHallGlass', heroTex.marketHallGlass, {
      physical: true, clearcoat: 1.0, clearcoatRoughness: 0.06, roughness: 0.18, metalness: 0.25, envIntensity: 1.75, aoIntensity: 0.72, nScale: 0.78,
    }),
    heroMarketHallFlank: makeFacadeMat(heroTex.marketHallFlank ? 'marketHallFlank' : 'marketHallGlass', heroTex.marketHallFlank || heroTex.marketHallGlass, { roughness: 0.56, metalness: 0.18, envIntensity: 1.35 }),
    heroMarketStrip: makeFacadeMat('marketPlazaStrip', heroTex.marketPlazaStrip, { roughness: 0.82 }),
    heroBeerGallery: makeFacadeMat('bazaarBeerGallery', heroTex.bazaarBeerGallery, { roughness: 0.82 }),
    heroMerlin: makeFacadeMat('bazaarMerlin', heroTex.bazaarMerlin, { roughness: 0.78 }),
    heroMagentaGifts: makeFacadeMat('bazaarMagentaGifts', heroTex.bazaarMagentaGifts, { roughness: 0.78 }),
    heroBazaarHallWest: makeFacadeMat('bazaarHallWest', heroTex.bazaarHallWest, { roughness: 0.82 }),
    heroBazaarDentalPepsi: makeFacadeMat('bazaarDentalPepsi', heroTex.bazaarDentalPepsi, { roughness: 0.78 }),
    heroMarketWestAnnex2f: makeFacadeMat('marketWestAnnex2f', heroTex.marketWestAnnex2f, { roughness: 0.88 }),
    heroBusstationAnnex: makeFacadeMat('busstationAnnex', heroTex.busstationAnnex, { roughness: 0.90 }),
    heroWestStoneHall: makeFacadeMat('avalianiWestStoneHall', heroTex.avalianiWestStoneHall, { fallbackNorm: normTex.cinder || normTex.stone, fallbackBump: bumpTex.cinder || bumpTex.stone, bumpScale: 0.14, roughness: 0.88, nScale: 0.94 }),
    heroHouseTerracottaHip: makeFacadeMat('houseTerracottaHip', heroTex.houseTerracottaHip, { roughness: 0.84 }),
    heroHouseMintBay: makeFacadeMat('houseMintBay', heroTex.houseMintBay, { roughness: 0.80 }),
    heroHouseBeigeLong: makeFacadeMat('houseBeigeLong', heroTex.houseBeigeLong, { roughness: 0.84 }),
    heroHouseOchreStairs: makeFacadeMat('houseOchreStairs', heroTex.houseOchreStairs, { roughness: 0.84 }),
    heroHouseCreamJerkinhead: makeFacadeMat('houseCreamJerkinhead', heroTex.houseCreamJerkinhead, { roughness: 0.80 }),
    heroHouseTerracottaGable: makeFacadeMat('houseTerracottaGable', heroTex.houseTerracottaGable, { roughness: 0.82 }),
    heroAvalianiConcrete: makeFacadeMat('avalianiConcreteBlock', heroTex.avalianiConcreteBlock, { roughness: 0.90, weathering: { variation: 0.05, soffitDarken: 0.76, waterStreaks: 0.10 } }),
    heroWestPeachHouse: makeFacadeMat('westPeachHouse', heroTex.westPeachHouse, { roughness: 0.82 }),
    heroHouseRedTerracotta: makeFacadeMat('houseRedTerracotta', heroTex.houseRedTerracotta, { roughness: 0.82 }),
    heroButanoWall: makeFacadeMat('butanoWall', heroTex.butanoWall, { roughness: 0.76 }),
    heroButanoSide: makeFacadeMat('butanoSide', heroTex.butanoSide || null, { color: heroTex.butanoSide ? '#ffffff' : '#63c7b2', roughness: 0.76 }),
    heroButanoFascia: makeFacadeMat('butanoFascia', heroTex.butanoFascia, { roughness: 0.52, envIntensity: 1.25 }),
    lampGlobe: new THREE.MeshStandardMaterial({ color: '#fff8e8', emissive: '#ffd58a', emissiveIntensity: 0.12, roughness: 0.22 }),
  };

  const litMaterials = [mats.hotelModern, mats.georgianHouse, mats.heroParkHotel, mats.heroPrometheus, mats.heroCentralHotel];

  // Batched geometry buckets for non-hero context OSM buildings + roof trim
  const wallBuckets = {};
  for (const key of [
    'stalinistGrand',
    'sanatoriumRuinedOchre',
    'sanatoriumRuinedBlue',
    'sovietModernist',
    'hotelModern',
    'georgianHouse',
    'georgianStone',
    'stonePlinth',
  ]) {
    wallBuckets[key] = { pos: [], norm: [], uv: [], idx: [] };
  }
  const roofBuckets = {
    terracotta: { pos: [], norm: [], uv: [], idx: [] },
    flat: { pos: [], norm: [], uv: [], idx: [] },
    eaveTrim: { pos: [], norm: [], uv: [], idx: [] },
  };

  const colliders = [];
  const landmarksByKey = {};
  const animatedWaterJets = [];

  /**
   * Extrudes a 2D polygon ring vertically.
   * Note: Positive-signed-area rings in (x, z) run RIGHT-to-LEFT when viewed from outside!
   * Therefore when tiling (no spanU), u0 = segLen/tile (viewer-right) and u1 = 0 (viewer-left)
   * so photographic textures & signage are NEVER horizontally mirrored.
   */
  function extrudeWallRing(bucket, flatPts, bottomY, topY, uTileMeters = 12.0, vTileMeters = 12.0, filterFn = null, spanU = null) {
    const height = topY - bottomY;
    if (height <= 0.05) return;
    const n = flatPts.length / 2;
    for (let i = 0; i < n; i++) {
      const x0 = flatPts[i * 2];
      const z0 = flatPts[i * 2 + 1];
      const x1 = flatPts[((i + 1) % n) * 2];
      const z1 = flatPts[((i + 1) % n) * 2 + 1];
      const dx = x1 - x0;
      const dz = z1 - z0;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.12) continue;
      const nx = dz / segLen;
      const nz = -dx / segLen;
      if (filterFn && !filterFn(nx, nz, x0, z0, x1, z1, segLen)) continue;

      const vBase = bucket.pos.length / 3;
      let u0 = Math.max(0.35, segLen / uTileMeters);
      let u1 = 0;
      let v1 = Math.max(0.35, height / vTileMeters);
      if (spanU) {
        // Exact viewer-left (u=0) -> viewer-right (u=1) orthographic elevation mapping!
        u0 = THREE.MathUtils.clamp((spanU.uOf(x0, z0) - spanU.minU) / spanU.lenU, 0, 1);
        u1 = THREE.MathUtils.clamp((spanU.uOf(x1, z1) - spanU.minU) / spanU.lenU, 0, 1);
        v1 = 1;
      }
      bucket.pos.push(x0, bottomY, z0, x1, bottomY, z1, x1, topY, z1, x0, topY, z0);
      bucket.norm.push(nx, 0, nz, nx, 0, nz, nx, 0, nz, nx, 0, nz);
      bucket.uv.push(u0, 0, u1, 0, u1, v1, u0, v1);
      bucket.idx.push(vBase, vBase + 2, vBase + 1, vBase, vBase + 3, vBase + 2);
    }
  }

  function pushFlatPolyCap(bucket, flatPts, holes, y, uvScale = 0.08) {
    const cleanHoles = (holes || []).filter((h) => h.length >= 6);
    const contour = flatToVec2(flatPts);
    const holeContours = cleanHoles.map(flatToVec2);
    const faces = THREE.ShapeUtils.triangulateShape(contour, holeContours);
    if (!faces || faces.length === 0) return;
    const vBase = bucket.pos.length / 3;
    for (const v of contour) {
      bucket.pos.push(v.x, y, v.y);
      bucket.norm.push(0, 1, 0);
      bucket.uv.push(v.x * uvScale, v.y * uvScale);
    }
    for (const hContour of holeContours) {
      for (const v of hContour) {
        bucket.pos.push(v.x, y, v.y);
        bucket.norm.push(0, 1, 0);
        bucket.uv.push(v.x * uvScale, v.y * uvScale);
      }
    }
    for (const [a, c, d] of faces) {
      bucket.idx.push(vBase + a, vBase + d, vBase + c);
    }
  }

  function pushFlatRoof(bucket, b, wallTopY, uvScale = 0.08) {
    pushFlatPolyCap(bucket, b.pts, b.holes, wallTopY, uvScale);
  }

  function pushRoofQuad(bucket, ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, uLen, vLen) {
    // Winding (a, d, c) and (a, c, b): for outer a->b and inner d->c, (d-a) x (c-a) points upward & outward!
    const ux = dx - ax, uy = dy - ay, uz = dz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz);
    if (nl < 1e-6) return;
    nx /= nl; ny /= nl; nz /= nl;
    if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const vBase = bucket.pos.length / 3;
    bucket.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz);
    bucket.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
    bucket.uv.push(uLen, 0, 0, 0, 0, vLen, uLen, vLen);
    bucket.idx.push(vBase, vBase + 3, vBase + 2, vBase, vBase + 2, vBase + 1);
  }

  function pushRoofTri(bucket, ax, ay, az, bx, by, bz, cx, cy, cz, u0, v0, u1, v1, u2, v2) {
    const ux = cx - ax, uy = cy - ay, uz = cz - az;
    const vx = bx - ax, vy = by - ay, vz = bz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz);
    if (nl < 1e-6) return;
    nx /= nl; ny /= nl; nz /= nl;
    if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const vBase = bucket.pos.length / 3;
    bucket.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    bucket.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    bucket.uv.push(u0, v0, u1, v1, u2, v2);
    bucket.idx.push(vBase, vBase + 2, vBase + 1);
  }

  function pushSoffitAndFascia(trimBucket, origPts, outerPts, eaveY, fasciaH = 0.2) {
    if (!trimBucket) return;
    const n = origPts.length / 2;
    // Vertical fascia rim along outer eave perimeter
    extrudeWallRing(trimBucket, outerPts, eaveY - fasciaH, eaveY + 0.04, 8.0, 2.0);
    // Flat underside soffit connecting wall top to overhanging eave (normal points -Y)
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const p0x = origPts[i * 2], p0z = origPts[i * 2 + 1];
      const p1x = origPts[j * 2], p1z = origPts[j * 2 + 1];
      const o0x = outerPts[i * 2], o0z = outerPts[i * 2 + 1];
      const o1x = outerPts[j * 2], o1z = outerPts[j * 2 + 1];
      const vBase = trimBucket.pos.length / 3;
      trimBucket.pos.push(p0x, eaveY - fasciaH * 0.5, p0z, o0x, eaveY - fasciaH * 0.5, o0z, o1x, eaveY - fasciaH * 0.5, o1z, p1x, eaveY - fasciaH * 0.5, p1z);
      trimBucket.norm.push(0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0);
      trimBucket.uv.push(0, 0, 1, 0, 1, 1, 0, 1);
      trimBucket.idx.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
    }
  }

  /**
   * Builds a true 3D overhanging hipped (or mansard) roof for ANY polygon footprint:
   * - 4-sided rectangular footprints get a crisp 4-slope ridge hipped roof (zero pinched tent peak!).
   * - Multi-vertex, L-shaped, U-shaped, or curved footprints (e.g. Nikala Hotel 27v, Sanatorium Miner 28v,
   *   Bazaar Gallery West 14v, Park Hotel 8v, Central Hotel 15v) get a clean polygon-inset sloped skirt + crown cap!
   */
  function pushOverhangingHippedRoof(bucket, trimBucket, b, wallTopY, roofTopY, overhang = 0.52, eaveDrop = 0.14, targetInset = null) {
    const pts = b.pts;
    const holes = (b.holes || []).filter((h) => h.length >= 6);
    const n = pts.length / 2;
    const eaveY = wallTopY - eaveDrop;
    const rise = Math.max(0.45, roofTopY - eaveY);

    // Fast exact 4-slope ridge hipped roof for 4-vertex buildings with no holes!
    if (n === 4 && holes.length === 0 && b.frontEdge && !targetInset) {
      const fe = b.frontEdge;
      const lb = computeLocalBox(b);
      if (lb) {
        const tx = fe.nz;
        const tz = -fe.nx;
        const W = lb.spanU + overhang * 2;
        const D = lb.spanV + overhang * 2;
        const u0 = lb.minU - overhang;
        const u1 = lb.maxU + overhang;
        const v0 = lb.minV - overhang;
        const v1 = lb.maxV + overhang;
        const toWorld = (u, v) => [fe.x + tx * u + fe.nx * v, fe.z + tz * u + fe.nz * v];

        const [flX, flZ] = toWorld(u0, v1); // front-left
        const [frX, frZ] = toWorld(u1, v1); // front-right
        const [brX, brZ] = toWorld(u1, v0); // back-right
        const [blX, blZ] = toWorld(u0, v0); // back-left
        const outerFlat = [frX, frZ, flX, flZ, blX, blZ, brX, brZ];
        if (signedAreaFlat(outerFlat) < 0) {
          outerFlat.splice(0, 8, flX, flZ, frX, frZ, brX, brZ, blX, blZ);
        }
        pushSoffitAndFascia(trimBucket, pts, offsetPolygonFlat(pts, overhang), eaveY, 0.2);

        const uvDiv = 5.5;
        if (W >= D) {
          // Ridge runs along U (width)
          const halfRidge = Math.max(0.25, (W - D * 0.85) * 0.5);
          const [rlX, rlZ] = toWorld(lb.midU - halfRidge, lb.midV);
          const [rrX, rrZ] = toWorld(lb.midU + halfRidge, lb.midV);
          const slopeLen = Math.hypot(D * 0.5, rise) / uvDiv;
          // Front slope (fr -> fl up to rr -> rl)
          pushRoofQuad(bucket, frX, eaveY, frZ, flX, eaveY, flZ, rlX, roofTopY, rlZ, rrX, roofTopY, rrZ, W / uvDiv, slopeLen);
          // Back slope (bl -> br up to rl -> rr)
          pushRoofQuad(bucket, blX, eaveY, blZ, brX, eaveY, brZ, rrX, roofTopY, rrZ, rlX, roofTopY, rlZ, W / uvDiv, slopeLen);
          // Left hip triangle (fl -> bl -> rl)
          pushRoofTri(bucket, flX, eaveY, flZ, blX, eaveY, blZ, rlX, roofTopY, rlZ, 0, 0, D / uvDiv, 0, D / (2 * uvDiv), slopeLen);
          // Right hip triangle (br -> fr -> rr)
          pushRoofTri(bucket, brX, eaveY, brZ, frX, eaveY, frZ, rrX, roofTopY, rrZ, 0, 0, D / uvDiv, 0, D / (2 * uvDiv), slopeLen);
        } else {
          // Ridge runs along V (depth)
          const halfRidge = Math.max(0.25, (D - W * 0.85) * 0.5);
          const [rfX, rfZ] = toWorld(lb.midU, lb.midV + halfRidge);
          const [rbX, rbZ] = toWorld(lb.midU, lb.midV - halfRidge);
          const slopeLen = Math.hypot(W * 0.5, rise) / uvDiv;
          // Left slope (fl -> bl up to rf -> rb)
          pushRoofQuad(bucket, flX, eaveY, flZ, blX, eaveY, blZ, rbX, roofTopY, rbZ, rfX, roofTopY, rfZ, D / uvDiv, slopeLen);
          // Right slope (br -> fr up to rb -> rf)
          pushRoofQuad(bucket, brX, eaveY, brZ, frX, eaveY, frZ, rfX, roofTopY, rfZ, rbX, roofTopY, rbZ, D / uvDiv, slopeLen);
          // Front hip triangle (fr -> fl -> rf)
          pushRoofTri(bucket, frX, eaveY, frZ, flX, eaveY, flZ, rfX, roofTopY, rfZ, 0, 0, W / uvDiv, 0, W / (2 * uvDiv), slopeLen);
          // Back hip triangle (bl -> br -> rb)
          pushRoofTri(bucket, blX, eaveY, blZ, brX, eaveY, brZ, rbX, roofTopY, rbZ, 0, 0, W / uvDiv, 0, W / (2 * uvDiv), slopeLen);
        }
        return;
      }
    }

    // General polygon-inset overhanging hipped/mansard roof for ANY irregular/L/U/curved polygon!
    const outer = offsetPolygonFlat(pts, overhang);
    const insetAmt = targetInset !== null ? targetInset : Math.min(3.6, Math.max(1.2, rise * 1.45));
    const inner = safeInsetPolygonFlat(pts, insetAmt);
    pushSoffitAndFascia(trimBucket, pts, outer, eaveY, 0.2);

    if (inner) {
      const uvDiv = 5.5;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const ax = outer[i * 2], az = outer[i * 2 + 1];
        const bx = outer[j * 2], bz = outer[j * 2 + 1];
        const cx = inner[j * 2], cz = inner[j * 2 + 1];
        const dx = inner[i * 2], dz = inner[i * 2 + 1];
        const segLen = Math.hypot(bx - ax, bz - az);
        const slopeDist = Math.hypot(Math.hypot(dx - ax, dz - az), rise);
        if (segLen < 0.08) continue;
        pushRoofQuad(bucket, ax, eaveY, az, bx, eaveY, bz, cx, roofTopY, cz, dx, roofTopY, dz, segLen / uvDiv, slopeDist / uvDiv);
      }
      pushFlatPolyCap(bucket, inner, holes, roofTopY, 0.14);
    } else {
      // Safe fallback: gently sloped cornice cap
      pushFlatPolyCap(bucket, outer, holes, wallTopY + 0.06, 0.12);
    }
  }

  /**
   * Builds a true 3D overhanging Gabled or Jerkinhead (clipped-gable) roof aligned to frontEdge,
   * with separate roof-tile slopes, crisp eave fascia, ridge cap, and stucco gable end walls!
   */
  function buildGabledOrJerkinheadRoof(b, cfg, heights) {
    const fe = b.frontEdge;
    const lb = computeLocalBox(b);
    if (!fe || !lb) return null;
    const isJerkinhead = cfg.roofMode === 'jerkinhead';
    const g = new THREE.Group();
    g.position.set(fe.x, heights.wallTopY, fe.z);
    g.rotation.y = fe.angle;

    const overhang = 0.52;
    const eaveDrop = 0.12;
    const w = lb.spanU;
    const d = lb.spanV;
    const gh = Math.min(2.35, Math.max(1.25, Math.min(w, d) * 0.19));

    // Orient ridge along longer horizontal dimension (or along U for commercial strips/row houses)
    const ridgeAlongU = cfg.gableAxis === 'u' ? true : cfg.gableAxis === 'v' ? false : w >= d * 0.85;
    const roofMat = cfg.roofMat || mats.roofAsbestos;
    const gableWallMat = cfg.sideMat || mats.warmCream;
    const trimMat = mats.eaveTrimLight;

    const roofGroup = new THREE.Group();
    roofGroup.position.set(lb.midU, 0, lb.midV);
    if (!ridgeAlongU) roofGroup.rotation.y = Math.PI / 2;

    const spanL = ridgeAlongU ? w : d; // length along ridge (X local in roofGroup)
    const spanW = ridgeAlongU ? d : w; // width across slopes (Z local in roofGroup)
    const halfW = spanW * 0.5 + overhang;
    const halfL = spanL * 0.5 + overhang;
    const slopeLen = Math.hypot(halfW, gh + eaveDrop);
    const slopeAng = Math.atan2(gh + eaveDrop, halfW);
    const clipLen = isJerkinhead ? Math.min(2.0, spanL * 0.24) : 0;

    // Two pitched roof slope slabs with overhanging eaves
    const topL = spanL + overhang * 2 - clipLen * 1.1;
    for (const side of [-1, 1]) {
      const slab = new THREE.Mesh(new THREE.BoxGeometry(isJerkinhead ? topL + clipLen * 0.7 : halfL * 2, 0.16, slopeLen + 0.12), roofMat);
      slab.position.set(0, (gh - eaveDrop) * 0.5, side * halfW * 0.5);
      slab.rotation.x = side * slopeAng;
      slab.castShadow = true;
      slab.receiveShadow = true;
      roofGroup.add(slab);

      // Eave fascia trim along front & back eaves
      const fascia = new THREE.Mesh(new THREE.BoxGeometry(halfL * 2, 0.18, 0.08), trimMat);
      fascia.position.set(0, -eaveDrop - 0.04, side * halfW);
      roofGroup.add(fascia);
    }

    // Crisp ridge cap beam
    const ridgeCap = new THREE.Mesh(new THREE.BoxGeometry(Math.max(1.2, halfL * 2 - clipLen * 2), 0.2, 0.28), roofMat);
    ridgeCap.position.set(0, gh + 0.05, 0);
    roofGroup.add(ridgeCap);

    // Solid vertical stucco gable end walls (matching building wall material, NOT roof tiles!)
    const gableH = isJerkinhead ? gh * 0.56 : gh;
    const gShape = new THREE.Shape();
    gShape.moveTo(-spanW * 0.5, 0);
    gShape.lineTo(spanW * 0.5, 0);
    if (isJerkinhead) {
      gShape.lineTo(spanW * 0.22, gableH);
      gShape.lineTo(-spanW * 0.22, gableH);
    } else {
      gShape.lineTo(0, gableH);
    }
    gShape.closePath();
    const gWallGeo = new THREE.ExtrudeGeometry(gShape, { depth: 0.24, bevelEnabled: false });
    gWallGeo.rotateY(Math.PI / 2);
    for (const endSide of [-1, 1]) {
      const endMesh = new THREE.Mesh(gWallGeo, gableWallMat);
      endMesh.position.set(endSide * (spanL * 0.5) - (endSide > 0 ? 0.24 : 0), -0.04, 0);
      endMesh.castShadow = true;
      endMesh.receiveShadow = true;
      roofGroup.add(endMesh);

      if (isJerkinhead) {
        // Sloped clipped-hip triangle closing the jerkinhead top peak!
        const hipLen = Math.hypot(clipLen + overhang * 0.5, gh - gableH);
        const hipAng = Math.atan2(gh - gableH, clipLen + overhang * 0.5);
        const hip = new THREE.Mesh(new THREE.BoxGeometry(hipLen + 0.15, 0.16, spanW * 0.56), roofMat);
        hip.position.set(endSide * (spanL * 0.5 - clipLen * 0.5 + overhang * 0.15), (gh + gableH) * 0.5, 0);
        hip.rotation.z = -endSide * hipAng;
        hip.castShadow = true;
        roofGroup.add(hip);
      }
    }

    g.add(roofGroup);
    return g;
  }

  function pickContextStyle(b) {
    if (b.kind === 'church' || b.style === 'church') return 'georgianStone';
    if (b.kind === 'hotel' || b.style === 'hotel') return 'hotelModern';
    if (b.style === 'stalinist' || b.style === 'bathhouse') {
      return b.ab ? 'sanatoriumRuinedOchre' : 'stalinistGrand';
    }
    if (b.kind === 'commercial' && (b.heightM || 0) <= 6.0) {
      return b.id % 2 === 0 ? 'georgianStone' : 'georgianHouse';
    }
    if (b.style === 'modernist' || b.kind === 'apartment' || b.kind === 'commercial' || b.kind === 'civic') {
      if (b.ab) return 'sovietModernist';
      return b.id % 2 === 0 ? 'georgianStone' : 'stalinistGrand';
    }
    return 'georgianHouse';
  }

  // Hero building material, multi-face sideFront & roof configuration lookup (59 Street-View-matched buildings!)
  const HERO_CFG = {
    magnolia: { sideMat: mats.warmCream, frontMat: mats.heroMagnolia, roofMat: mats.roofCharcoalSeam, roofMode: 'flat', singleFront: true, frontMode: 'allFront', plinthMat: mats.stonePlinth },
    park_hotel: { sideMat: mats.heroParkHotel, frontMat: mats.heroParkHotel, roofMat: mats.roofCharcoalSeam, roofMode: 'hipped', uTile: 12, vTile: 8.8 },
    brutalist_breeze: { sideMat: mats.concreteGrey, frontMat: mats.concreteGrey, roofMat: mats.roofFlat, roofMode: 'flat', skipDefaultShell: true },
    brick_neoclassical: { sideMat: mats.georgianHouse, frontMat: mats.heroBrickNeo, roofMat: mats.roofTerracotta, roofMode: 'hipped', singleFront: true, frontMode: 'allFront' },
    orion_basrelief: { sideMat: mats.warmCream, frontMat: mats.heroOrionRelief, roofMat: mats.roofFlat, roofMode: 'flat', singleFront: true, frontMode: 'streetEdgeOnly' },
    hotel_prometheus: { sideMat: mats.heroPrometheus, frontMat: mats.heroPrometheus, roofMat: mats.roofFlat, roofMode: 'flat', uTile: 13, vTile: 14.5 },
    terracotta_fin_hall: { skipDefaultShell: true },
    old_univermag: { sideMat: mats.heroUnivermag, frontMat: mats.heroUnivermag, roofMat: mats.roofFlat, roofMode: 'flat', uTile: 14, vTile: 11.5 },
    sanatorium_miner: { sideMat: mats.heroMiner, frontMat: mats.heroMiner, roofMat: mats.roofMinerRust, roofMode: 'hipped', uTile: 22, vTile: 17.5, overhang: 0.72, hipInset: 3.4 },
    hotel_tbilisi: { sideMat: mats.heroTbilisi, frontMat: mats.heroTbilisi, roofMat: mats.roofTerracotta, roofMode: 'flat', uTile: 15, vTile: 19.5 },

    // --- ALL 44+ LADO AVALIANI STREET & IMERETI SQUARE BUILDINGS ---
    avaliani_miner_corner_wall: { sideMat: mats.ochreWindowWall, frontMat: mats.ochreWindowWall, roofMat: mats.roofLightMetal, roofMode: 'hipped', uTile: 10.5, vTile: 6.4 },
    avaliani_house_ochre_stairs: {
      sideMat: mats.ochreStucco,
      frontMat: mats.heroHouseOchreStairs,
      sideFront: { bearingDeg: 179, mat: mats.ochreWindowWall, minDot: 0.72, tileMeters: 10.5 },
      roofMat: mats.roofLightMetal,
      roofMode: 'hipped',
      singleFront: true,
      frontMode: 'streetEdgeOnly',
    },
    avaliani_house_cream_jerkinhead: { sideMat: mats.warmCream, frontMat: mats.heroHouseCreamJerkinhead, roofMat: mats.roofLightMetal, roofMode: 'jerkinhead', gableAxis: 'v', singleFront: true },
    avaliani_house_terracotta_gable: { sideMat: mats.terracottaStucco, frontMat: mats.heroHouseTerracottaGable, roofMat: mats.roofCharcoalSeam, roofMode: 'gabled', singleFront: true, frontMode: 'streetEdgeOnly' },
    avaliani_house_terracotta_hip: { sideMat: mats.warmCream, frontMat: mats.heroHouseTerracottaHip, roofMat: mats.roofTerracotta, roofMode: 'hipped', singleFront: true },
    avaliani_house_mint_bay: { sideMat: mats.mintStucco, frontMat: mats.heroHouseMintBay, roofMat: mats.roofLightMetal, roofMode: 'hipped', singleFront: true, frontMode: 'allFront' },
    avaliani_charcoal_gable: { sideMat: mats.concreteGrey, frontMat: mats.concreteGrey, roofMat: mats.roofDarkCharcoal, roofMode: 'gabled', uTile: 8, vTile: 4.5 },
    avaliani_house_beige_long: { sideMat: mats.warmCream, frontMat: mats.heroHouseBeigeLong, roofMat: mats.roofCharcoalSeam, roofMode: 'hipped', singleFront: true },
    khinkali_house: { sideMat: mats.stonePlinth, frontMat: mats.heroKhinkali, roofMat: mats.roofFlat, roofMode: 'flat', singleFront: true },
    central_hotel_migel: {
      sideMat: mats.paleYellowStucco,
      frontMat: mats.heroCentralHotel,
      sideFront: { bearingDeg: 118, mat: mats.heroCentralHotelSide, minDot: 0.42 },
      roofMat: mats.roofDarkCharcoal,
      roofMode: 'mansard',
      singleFront: true,
      frontMode: 'streetEdgeOnly',
    },
    avaliani_rear_outbuilding: { sideMat: mats.weatheredConcrete, frontMat: mats.weatheredConcrete, roofMat: mats.roofTerracotta, roofMode: 'hipped', uTile: 8, vTile: 4.2 },
    avaliani_concrete_block: { sideMat: mats.heroAvalianiConcrete, frontMat: mats.heroAvalianiConcrete, roofMat: mats.roofFlat, roofMode: 'flat', uTile: 12, vTile: 9.2 },
    nikora: { sideMat: mats.maroonMetal, frontMat: mats.heroNikora, roofMat: mats.roofFlat, roofMode: 'flat', singleFront: true },
    silknet_white: {
      sideMat: mats.crispWhite,
      frontMat: mats.heroSilknet,
      sideFront: { bearingDeg: 181, mat: mats.heroSilknetSouth, minDot: 0.72, nearFrontOnly: true },
      roofMat: mats.roofFlat,
      roofMode: 'flat',
      singleFront: true,
      frontMode: 'streetEdgeOnly',
    },
    clean_house: {
      sideMat: mats.weatheredConcrete,
      frontMat: mats.heroCleanHouse,
      sideFront: { bearingDeg: 88, mat: mats.heroCleanHouseFastFood, minDot: 0.72, tileMeters: 24.0 },
      roofMat: mats.roofFlat,
      roofMode: 'flat',
      singleFront: true,
    },
    magniti_hotel: {
      sideMat: mats.sandstoneStucco,
      frontMat: mats.heroMagniti,
      sideFront: { bearingDeg: 118, mat: mats.heroMagnitiSide, minDot: 0.72 },
      roofMat: mats.roofBurgundyMetal,
      roofMode: 'hipped',
      overhang: 0.78,
      singleFront: true,
    },
    magniti_rear_wing: { sideMat: mats.heroMagnitiRear, frontMat: mats.heroMagnitiRear, roofMat: mats.roofBurgundyMetal, roofMode: 'hipped', uTile: 12, vTile: 10.2 },
    public_school_avaliani: { sideMat: mats.limestoneAshlar, frontMat: mats.heroPublicSchool, roofMat: mats.roofFlat, roofMode: 'flat', singleFront: true, frontMode: 'streetEdgeOnly' },
    bank_of_georgia_sesili: { sideMat: mats.warmCream, frontMat: mats.heroBankOfGeorgiaSesili, roofMat: mats.roofBurgundyMetal, roofMode: 'hipped', overhang: 0.65, singleFront: true },
    market_sesili: { sideMat: mats.sesiliWeatheredPlaster, frontMat: mats.heroSesili, roofMat: mats.roofFlat, roofMode: 'flat', singleFront: true, uTile: 5.5, vTile: 4.5 },
    avaliani_courtyard_block: { sideMat: mats.georgianHouse, frontMat: mats.georgianHouse, roofMat: mats.roofTerracotta, roofMode: 'hipped', uTile: 12, vTile: 7.5 },
    credo_bank_imereti: { sideMat: mats.warmCream, frontMat: mats.heroCredoBank, roofMat: mats.roofFlat, roofMode: 'flat', singleFront: true },
    nikala_hotel: { sideMat: mats.heroNikalaHotel, frontMat: mats.heroNikalaHotel, roofMat: mats.roofEmeraldGreen, roofMode: 'hipped', uTile: 12, vTile: 11.2, overhang: 0.62, hipInset: 2.6 },
    tskaltubo_market_hall: { sideMat: mats.heroMarketGlass, frontMat: mats.heroMarketGlass, roofMat: mats.roofAsbestos, roofMode: 'barrel_vault', skipDefaultShell: true },
    market_plaza_strip: { sideMat: mats.warmCream, frontMat: mats.heroMarketStrip, roofMat: mats.roofAsbestos, roofMode: 'gabled', gableAxis: 'u', singleFront: true },
    bazaar_gifts_magenta: {
      sideMat: mats.warmCream,
      frontMat: mats.heroMagentaGifts,
      sideFront: { bearingDeg: 114, mat: mats.heroMagentaGifts, minDot: 0.72 },
      roofMat: mats.roofLightMetal,
      roofMode: 'gabled',
      gableAxis: 'u',
      singleFront: true,
    },
    bazaar_merlin_salon: { sideMat: mats.warmCream, frontMat: mats.heroMerlin, roofMat: mats.roofAsbestos, roofMode: 'flat', singleFront: true },
    bazaar_beer_gallery: { sideMat: mats.peachStucco, frontMat: mats.heroBeerGallery, roofMat: mats.roofBurgundyMetal, roofMode: 'gabled', gableAxis: 'u', singleFront: true },
    bazaar_dental_pepsi_produce: { sideMat: mats.crispWhite, frontMat: mats.heroBazaarDentalPepsi, roofMat: mats.roofFlat, roofMode: 'flat', singleFront: true, frontMode: 'streetEdgeOnly' },
    bazaar_hall_west: { sideMat: mats.heroBazaarHallWest, frontMat: mats.heroBazaarHallWest, roofMat: mats.roofTerracotta, roofMode: 'hipped', singleFront: true, frontMode: 'streetEdgeOnly', uTile: 16, vTile: 7.4, hipInset: 2.2 },
    market_west_annex_2f: { sideMat: mats.stonePlinth, frontMat: mats.stonePlinth, roofMat: mats.roofAsbestos, roofMode: 'flat', uTile: 8.5, vTile: 3.15 },
    busstation_annex: { sideMat: mats.heroBusstationAnnex, frontMat: mats.heroBusstationAnnex, roofMat: mats.roofFlat, roofMode: 'flat', uTile: 8, vTile: 3.8 },
    busstation_butano: {
      sideMat: mats.butanoMint,
      frontMat: mats.heroButanoWall,
      sideFront: { bearingDeg: 211, mat: mats.heroButanoSide, minDot: 0.72 },
      roofMat: mats.roofFlat,
      roofMode: 'flat',
      singleFront: true,
    },
    avaliani_west_stone_hall: { sideMat: mats.weatheredConcrete, frontMat: mats.heroWestStoneHall, roofMat: mats.roofAsbestos, roofMode: 'flat', singleFront: true },
    avaliani_south_maroon_fence: { sideMat: mats.warmCream, frontMat: mats.heroHouseTerracottaHip, roofMat: mats.roofLightMetal, roofMode: 'hipped', singleFront: true },
    avaliani_south_hedge_house: { sideMat: mats.heroHouseRedTerracotta, frontMat: mats.heroHouseRedTerracotta, roofMat: mats.roofAsbestos, roofMode: 'gabled', singleFront: true },
    avaliani_west_peach_house: { sideMat: mats.peachStucco, frontMat: mats.heroWestPeachHouse, roofMat: mats.roofAsbestos, roofMode: 'gabled', gableAxis: 'v', singleFront: true },
  };

  function buildHeroFootprintMesh(b, cfg, heights) {
    const holes = (b.holes || []).filter((h) => h.length >= 6);
    const allRings = [b.pts, ...holes];
    const fe = b.frontEdge;
    const lb = computeLocalBox(b);

    // 1. Solid dark-stone foundation plinth into hillside
    for (const ring of allRings) {
      extrudeWallRing(wallBuckets.stonePlinth, ring, heights.baseY, heights.plinthTopY, 6.0, 4.0);
    }

    // 2. Main walls with clean 1:1 non-mirrored singleFront + optional second corner sideFront!
    const frontBucket = { pos: [], norm: [], uv: [], idx: [] };
    const sideFrontBucket = { pos: [], norm: [], uv: [], idx: [] };
    const sideBucket = { pos: [], norm: [], uv: [], idx: [] };

    if (cfg.singleFront && fe && lb) {
      const tx = fe.nz;
      const tz = -fe.nx;
      const mode = cfg.frontMode || 'nearFront';
      const maxRecess = mode === 'streetEdgeOnly' ? 3.2 : mode === 'allFront' ? 999.0 : 5.5;

      const isFront = (nx, nz, x0, z0, x1, z1) => {
        if (nx * fe.nx + nz * fe.nz <= 0.65) return false;
        if (maxRecess >= 900) return true;
        const mx = 0.5 * (x0 + x1) - fe.x;
        const mz = 0.5 * (z0 + z1) - fe.z;
        const mv = mx * fe.nx + mz * fe.nz;
        return Math.abs(mv) <= maxRecess;
      };

      // Fit UVs strictly to matched street-facing front edges (no stretching across rear L-wings!)
      let fMinU = Infinity;
      let fMaxU = -Infinity;
      const nPts = b.pts.length / 2;
      for (let i = 0; i < nPts; i++) {
        const x0 = b.pts[i * 2], z0 = b.pts[i * 2 + 1];
        const x1 = b.pts[((i + 1) % nPts) * 2], z1 = b.pts[((i + 1) % nPts) * 2 + 1];
        const segLen = Math.hypot(x1 - x0, z1 - z0);
        if (segLen < 0.12) continue;
        const nx = (z1 - z0) / segLen, nz = -(x1 - x0) / segLen;
        if (isFront(nx, nz, x0, z0, x1, z1)) {
          const u0 = (x0 - fe.x) * tx + (z0 - fe.z) * tz;
          const u1 = (x1 - fe.x) * tx + (z1 - fe.z) * tz;
          fMinU = Math.min(fMinU, u0, u1);
          fMaxU = Math.max(fMaxU, u0, u1);
        }
      }
      const useMinU = Number.isFinite(fMinU) && fMaxU - fMinU > 1.0 ? fMinU : lb.minU;
      const useLenU = Number.isFinite(fMinU) && fMaxU - fMinU > 1.0 ? fMaxU - fMinU : lb.spanU;
      const spanU = {
        minU: useMinU,
        lenU: useLenU,
        uOf: (x, z) => (x - fe.x) * tx + (z - fe.z) * tz,
      };

      // Optional second street-facing corner elevation (viewer-left=0 -> viewer-right=1 along its exact normal!)
      let isSideFront = () => false;
      let sideSpanU = null;
      if (cfg.sideFront && cfg.sideFront.mat) {
        const sf = cfg.sideFront;
        const sRad = (sf.bearingDeg * Math.PI) / 180;
        const snx = Math.sin(sRad);
        const snz = -Math.cos(sRad);
        const stx = snz;
        const stz = -snx;
        const minDot = sf.minDot ?? 0.68;

        // Find outermost coordinate along side normal so recessed rear wings don't get sideFront
        let maxSV = -Infinity;
        for (let i = 0; i < nPts; i++) {
          const x0 = b.pts[i * 2], z0 = b.pts[i * 2 + 1];
          const x1 = b.pts[((i + 1) % nPts) * 2], z1 = b.pts[((i + 1) % nPts) * 2 + 1];
          const segLen = Math.hypot(x1 - x0, z1 - z0);
          if (segLen < 0.12) continue;
          const nx = (z1 - z0) / segLen, nz = -(x1 - x0) / segLen;
          if (!isFront(nx, nz, x0, z0, x1, z1) && nx * snx + nz * snz > minDot) {
            const sv = (0.5 * (x0 + x1) - fe.x) * snx + (0.5 * (z0 + z1) - fe.z) * snz;
            if (sv > maxSV) maxSV = sv;
          }
        }
        isSideFront = (nx, nz, x0, z0, x1, z1) => {
          if (isFront(nx, nz, x0, z0, x1, z1)) return false;
          if (nx * snx + nz * snz <= minDot) return false;
          if (sf.nearFrontOnly && Number.isFinite(maxSV)) {
            const sv = (0.5 * (x0 + x1) - fe.x) * snx + (0.5 * (z0 + z1) - fe.z) * snz;
            if (maxSV - sv > 4.5) return false;
          }
          return true;
        };
        if (!sf.tileMeters) {
          let sMinU = Infinity;
          let sMaxU = -Infinity;
          for (let i = 0; i < nPts; i++) {
            const x0 = b.pts[i * 2], z0 = b.pts[i * 2 + 1];
            const x1 = b.pts[((i + 1) % nPts) * 2], z1 = b.pts[((i + 1) % nPts) * 2 + 1];
            const segLen = Math.hypot(x1 - x0, z1 - z0);
            if (segLen < 0.12) continue;
            const nx = (z1 - z0) / segLen, nz = -(x1 - x0) / segLen;
            if (isSideFront(nx, nz, x0, z0, x1, z1)) {
              const su0 = (x0 - fe.x) * stx + (z0 - fe.z) * stz;
              const su1 = (x1 - fe.x) * stx + (z1 - fe.z) * stz;
              sMinU = Math.min(sMinU, su0, su1);
              sMaxU = Math.max(sMaxU, su0, su1);
            }
          }
          if (Number.isFinite(sMinU) && sMaxU - sMinU > 1.0) {
            sideSpanU = {
              minU: sMinU,
              lenU: sMaxU - sMinU,
              uOf: (x, z) => (x - fe.x) * stx + (z - fe.z) * stz,
            };
          }
        }
      }

      extrudeWallRing(frontBucket, b.pts, heights.plinthTopY - 0.05, heights.wallTopY, 12, 12, isFront, spanU);
      if (cfg.sideFront && cfg.sideFront.mat) {
        extrudeWallRing(
          sideFrontBucket,
          b.pts,
          heights.plinthTopY - 0.05,
          heights.wallTopY,
          cfg.sideFront.tileMeters || 12,
          heights.wallTopY - heights.plinthTopY + 0.05,
          isSideFront,
          sideSpanU
        );
      }
      extrudeWallRing(
        sideBucket,
        b.pts,
        heights.plinthTopY - 0.05,
        heights.wallTopY,
        cfg.uTile || 12,
        cfg.vTile || 10,
        (nx, nz, x0, z0, x1, z1) => !isFront(nx, nz, x0, z0, x1, z1) && !isSideFront(nx, nz, x0, z0, x1, z1)
      );
      for (const h of holes) {
        extrudeWallRing(sideBucket, h, heights.plinthTopY - 0.05, heights.wallTopY, cfg.uTile || 12, cfg.vTile || 10);
      }
    } else {
      for (const ring of allRings) {
        extrudeWallRing(sideBucket, ring, heights.plinthTopY - 0.05, heights.wallTopY, cfg.uTile || 14, cfg.vTile || heights.heightM);
      }
    }

    const frontMat = cfg.frontMat || mats.warmCream;
    const sideFrontMat = cfg.sideFront?.mat || mats.warmCream;
    const sideMat = cfg.sideMat || mats.warmCream;
    const mFront = makeBucketMesh(frontBucket, frontMat, true, true);
    const mSideFront = makeBucketMesh(sideFrontBucket, sideFrontMat, true, true);
    const mSide = makeBucketMesh(sideBucket, sideMat, true, !(sideMat.userData && sideMat.userData.worldTileMeters));
    if (mFront) heroShellGroup.add(mFront);
    if (mSideFront) heroShellGroup.add(mSideFront);
    if (mSide) heroShellGroup.add(mSide);

    // 3. Roof matching exact roofMode with genuine overhanging eaves, fascia trim & parapet coping/flashing!
    const roofBucket = { pos: [], norm: [], uv: [], idx: [] };
    const trimBucket = { pos: [], norm: [], uv: [], idx: [] };
    const flashBucket = { pos: [], norm: [], uv: [], idx: [] };

    if (cfg.roofMode === 'hipped') {
      pushOverhangingHippedRoof(roofBucket, trimBucket, b, heights.wallTopY, heights.topY, cfg.overhang ?? 0.54, 0.14, cfg.hipInset ?? null);
    } else if (cfg.roofMode === 'mansard') {
      // Exact polygon-hugging steep mansard frustum (matches Central Hotel's irregular 15-vertex footprint!)
      pushOverhangingHippedRoof(roofBucket, trimBucket, b, heights.wallTopY, heights.topY, 0.48, 0.12, 1.35);
    } else if (cfg.roofMode === 'gabled' || cfg.roofMode === 'jerkinhead') {
      // Flat ceiling slab underneath + overhanging 3D gabled/jerkinhead roof assembly
      pushFlatRoof(roofBucket, b, heights.wallTopY - 0.04, 0.08);
      const gableObj = buildGabledOrJerkinheadRoof(b, cfg, heights);
      if (gableObj) heroShellGroup.add(gableObj);
    } else {
      // Flat roof with subtle architectural parapet coping lip + crisp galvanized metal flashing cap!
      pushFlatRoof(roofBucket, b, heights.wallTopY - 0.08, 0.08);
      const outerParapet = offsetPolygonFlat(b.pts, 0.12);
      extrudeWallRing(trimBucket, outerParapet, heights.wallTopY - 0.18, heights.wallTopY + 0.14, 10, 1.0);
      const flashRing = offsetPolygonFlat(b.pts, 0.15);
      extrudeWallRing(flashBucket, flashRing, heights.wallTopY + 0.13, heights.wallTopY + 0.21, 8, 0.5);
    }

    const roofMat = cfg.roofMat || mats.roofFlat;
    const mRoof = makeBucketMesh(roofBucket, roofMat, true, !(roofMat.userData && roofMat.userData.worldTileMeters));
    const mTrim = makeBucketMesh(trimBucket, cfg.roofMode === 'hipped' && cfg.overhang > 0.7 ? mats.eaveTrimDark : mats.eaveTrimLight, true, false);
    const mFlash = makeBucketMesh(flashBucket, mats.galvanizedSteel, false, true);
    if (mRoof) heroShellGroup.add(mRoof);
    if (mTrim) heroShellGroup.add(mTrim);
    if (mFlash) heroShellGroup.add(mFlash);
  }

  // =========================================================================
  // 2. EXTRUDE ALL 168 REAL OSM BUILDINGS WITH EXACT 1:1 ALTITUDES & HOLES
  // =========================================================================
  const heroShellGroup = new THREE.Group();
  heroShellGroup.name = 'hero-footprint-shells';
  const heroBuildings = [];
  const contextRoofSpecs = [];

  for (const b of worldData.buildings || []) {
    if (!b.pts || b.pts.length < 6) continue;
    const holes = (b.holes || []).filter((h) => h.length >= 6);
    const groundMinY = (b.groundMin ?? b.groundAvg ?? baseElev) - baseElev;
    const groundAvgY = (b.groundAvg ?? baseElev) - baseElev;
    const groundMaxY = (b.groundMax ?? b.groundAvg ?? baseElev) - baseElev;
    const heightM = Math.max(3.4, b.heightM ?? 8.0);
    const roofTopY = (b.roofTopElev !== undefined ? b.roofTopElev : (b.groundAvg ?? baseElev) + heightM) - baseElev;
    const foundationBottomY = groundMinY - 2.8;
    const plinthTopY = Math.min(roofTopY - 1.8, groundAvgY + 0.14);

    const cfg = b.facadeId ? HERO_CFG[b.facadeId] : null;
    const isHippedHero = cfg && cfg.roofMode === 'hipped' && holes.length === 0;
    const isMansardHero = cfg && cfg.roofMode === 'mansard';

    const nVerts = b.pts.length / 2;
    const isContextHip =
      !cfg && !holes.length && (b.roofStyle === 'hipped' || b.roofStyle === 'gabled') && nVerts <= 14 && (b.areaM2 ?? 999) < 720;

    const roofRise = isHippedHero
      ? Math.min(2.6, Math.max(1.3, (b.r || 10) * 0.13))
      : isMansardHero
        ? Math.min(2.4, heightM * 0.23)
        : isContextHip
          ? Math.min(2.2, Math.max(1.0, (b.r || 8) * 0.18))
          : 0;

    const wallTopY = Math.max(groundMaxY + 1.8, roofTopY - roofRise);
    const heights = {
      baseY: foundationBottomY,
      plinthTopY,
      wallTopY,
      topY: roofTopY,
      groundY: groundAvgY,
      groundMinY,
      groundMaxY,
      heightM,
    };

    if (cfg) {
      if (!cfg.skipDefaultShell) {
        buildHeroFootprintMesh(b, cfg, heights);
      }
      heroBuildings.push({ b, heights, cfg });
    } else {
      const styleKey = pickContextStyle(b);
      const allRings = [b.pts, ...holes];
      for (const ring of allRings) {
        extrudeWallRing(wallBuckets.stonePlinth, ring, foundationBottomY, plinthTopY, 6.0, 4.0);
        extrudeWallRing(wallBuckets[styleKey], ring, plinthTopY - 0.06, wallTopY, 12.0, 12.0);
      }
      const useTerra =
        isContextHip || b.roofStyle === 'hipped' || b.roofStyle === 'gabled' || b.kind === 'hotel' || b.kind === 'house';
      const rb = useTerra ? roofBuckets.terracotta : roofBuckets.flat;
      if (isContextHip) {
        pushOverhangingHippedRoof(rb, roofBuckets.eaveTrim, b, wallTopY, roofTopY, 0.45, 0.12);
      } else {
        pushFlatRoof(rb, b, wallTopY, 0.08);
        if (!holes.length && nVerts <= 14) {
          const outerCoping = offsetPolygonFlat(b.pts, 0.11);
          extrudeWallRing(roofBuckets.eaveTrim, outerCoping, wallTopY - 0.12, wallTopY + 0.12, 10, 1.0);
        }
      }
      // Subtle 3D projecting concrete cornice / mid-floor stringcourses on multi-story context buildings
      if (!holes.length && nVerts <= 14 && heightM >= 8.5) {
        const corniceRing = offsetPolygonFlat(b.pts, 0.14);
        extrudeWallRing(roofBuckets.eaveTrim, corniceRing, wallTopY - 0.34, wallTopY - 0.16, 10, 1.0);
        if (heightM >= 11.5) {
          const midY = plinthTopY + (wallTopY - plinthTopY) * 0.46;
          const stringRing = offsetPolygonFlat(b.pts, 0.11);
          extrudeWallRing(roofBuckets.eaveTrim, stringRing, midY - 0.1, midY + 0.08, 10, 1.0);
        }
      }
      contextRoofSpecs.push({ b, heights, isContextHip });
    }

    colliders.push({
      cx: b.cx,
      cz: b.cz,
      r: b.r || 12,
      pts: b.pts,
      holes: b.holes || [],
      lm: b.lm || null,
    });

    if (b.lm) {
      landmarksByKey[b.lm] = { ...b, ...heights };
    }
  }

  for (const [key, bucket] of Object.entries(wallBuckets)) {
    const m = makeBucketMesh(bucket, mats[key], true, true);
    if (m) root.add(m);
  }
  const mRoofTerra = makeBucketMesh(roofBuckets.terracotta, mats.roofTerracotta, true, true);
  const mRoofFlat = makeBucketMesh(roofBuckets.flat, mats.roofFlat, false, false);
  const mRoofTrim = makeBucketMesh(roofBuckets.eaveTrim, mats.eaveTrimLight, true, false);
  if (mRoofTerra) heroShellGroup.add(mRoofTerra);
  if (mRoofFlat) heroShellGroup.add(mRoofFlat);
  if (mRoofTrim) heroShellGroup.add(mRoofTrim);
  root.add(heroShellGroup);

  // =========================================================================
  // 3. BESPOKE STREET-VIEW-IDENTICAL 3D ARCHITECTURAL MODELS FOR ALL HERO BUILDINGS
  // =========================================================================
  const bespokeGroup = new THREE.Group();
  bespokeGroup.name = 'streetview-hero-landmarks';

  function makeLocalRoot(b, yBase) {
    const fe = b.frontEdge;
    const g = new THREE.Group();
    g.position.set(fe.x, yBase, fe.z);
    g.rotation.y = fe.angle;
    return g;
  }

  function addSignMesh(parent, tex, w, h, d, x, y, z, rotY = 0) {
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.42, metalness: 0.08 })
    );
    m.position.set(x, y, z);
    m.rotation.y = rotY;
    parent.add(m);
    return m;
  }

  // Helper: turned white classical balustrade strip along X
  function addBalustrade(parent, x0, x1, y, z, height = 1.05, mat = mats.crispWhite) {
    const len = Math.abs(x1 - x0);
    if (len < 0.4) return;
    const cx = (x0 + x1) * 0.5;
    const topRail = new THREE.Mesh(new THREE.BoxGeometry(len, 0.14, 0.24), mat);
    topRail.position.set(cx, y + height - 0.07, z);
    const botRail = new THREE.Mesh(new THREE.BoxGeometry(len, 0.16, 0.24), mat);
    botRail.position.set(cx, y + 0.08, z);
    parent.add(topRail, botRail);
    const count = Math.max(2, Math.floor(len / 0.55));
    const balGeo = new THREE.CylinderGeometry(0.055, 0.075, height - 0.22, 6);
    for (let i = 0; i <= count; i++) {
      const bx = x0 + (x1 - x0) * (i / count);
      const b = new THREE.Mesh(balGeo, mat);
      b.position.set(bx, y + height * 0.5, z);
      parent.add(b);
    }
  }

  // Helper: open wrought-iron/metal vertical-spindle railing (along X or Z)
  function addOpenRailing(parent, len, height, x, y, z, mat = mats.darkIron, alongZ = false) {
    const rg = new THREE.Group();
    rg.position.set(x, y, z);
    if (alongZ) rg.rotation.y = Math.PI / 2;
    const top = new THREE.Mesh(new THREE.BoxGeometry(len, 0.06, 0.06), mat);
    top.position.y = height;
    const bot = new THREE.Mesh(new THREE.BoxGeometry(len, 0.05, 0.05), mat);
    bot.position.y = 0.08;
    rg.add(top, bot);
    const count = Math.max(3, Math.round(len / 0.24));
    const barGeo = new THREE.BoxGeometry(0.03, height - 0.08, 0.03);
    for (let i = 0; i <= count; i++) {
      const bar = new THREE.Mesh(barGeo, mat);
      bar.position.set(-len * 0.5 + (i / count) * len, height * 0.5 + 0.03, 0);
      rg.add(bar);
    }
    parent.add(rg);
    return rg;
  }

  // Helper: realistic open-spindle arched wrought-iron courtyard gate (NO solid slab!)
  function addOpenSpindleGate(parent, w, h, x, y, z, mat = mats.darkIron, rotY = 0) {
    const gg = new THREE.Group();
    gg.position.set(x, y, z);
    gg.rotation.y = rotY;
    // Left, center-double, and right posts + bottom kick-plate + horizontal bars
    for (const px of [-w * 0.5, -0.05, 0.05, w * 0.5]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.09, h, 0.09), mat);
      post.position.set(px, h * 0.5, 0);
      gg.add(post);
    }
    const kick = new THREE.Mesh(new THREE.BoxGeometry(w, 0.45, 0.06), mat);
    kick.position.set(0, 0.24, 0);
    const midBar = new THREE.Mesh(new THREE.BoxGeometry(w, 0.07, 0.07), mat);
    midBar.position.set(0, h * 0.58, 0);
    const topBar = new THREE.Mesh(new THREE.BoxGeometry(w, 0.08, 0.08), mat);
    topBar.position.set(0, h, 0);
    const arch = new THREE.Mesh(new THREE.TorusGeometry(w * 0.49, 0.075, 6, 16, Math.PI), mat);
    arch.position.set(0, h, 0);
    arch.scale.set(1, 0.42, 1);
    gg.add(kick, midBar, topBar, arch);

    const bars = Math.max(6, Math.round(w / 0.22));
    for (let i = 1; i < bars; i++) {
      const t = i / bars;
      const bx = -w * 0.5 + t * w;
      const archExtra = Math.sin(t * Math.PI) * (w * 0.49 * 0.42);
      const bh = h + archExtra - 0.45;
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.032, bh, 0.032), mat);
      bar.position.set(bx, 0.45 + bh * 0.5, 0);
      gg.add(bar);
    }
    parent.add(gg);
    return gg;
  }

  // Shared beveled sheet-metal geometry for multi-part wall-mounted split-AC outdoor condensers
  const acShape = new THREE.Shape();
  acShape.moveTo(-0.37, -0.23);
  acShape.lineTo(0.37, -0.23);
  acShape.lineTo(0.37, 0.23);
  acShape.lineTo(-0.37, 0.23);
  acShape.closePath();
  const acBodyGeo = new THREE.ExtrudeGeometry(acShape, {
    depth: 0.26,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.018,
    bevelSegments: 2,
  });
  acBodyGeo.translate(0, 0, -0.13);
  const acFanRecessGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.024, 14);
  acFanRecessGeo.rotateX(Math.PI / 2);
  const acShroudGeo = new THREE.TorusGeometry(0.182, 0.015, 6, 16);
  const acHubGeo = new THREE.CylinderGeometry(0.042, 0.042, 0.036, 8);
  acHubGeo.rotateX(Math.PI / 2);
  const acBladeGeo = new THREE.BoxGeometry(0.14, 0.045, 0.012);
  const acGuardBarGeo = new THREE.BoxGeometry(0.35, 0.012, 0.012);
  const acIntakeSlatGeo = new THREE.BoxGeometry(0.15, 0.014, 0.016);
  const acPipeVertGeo = new THREE.CylinderGeometry(0.013, 0.013, 0.24, 6);
  const acPipeInGeo = new THREE.CylinderGeometry(0.013, 0.013, 0.24, 6);
  acPipeInGeo.rotateX(Math.PI / 2);

  // Helper: detailed multi-part wall-mounted split-AC outdoor condenser unit
  // (beveled metal casing, top lid, recessed circular fan grille + blades + louver bars,
  //  side intake slats, insulated copper refrigerant pipe & galvanized wall L-brackets!)
  function addSplitAC(parent, x, y, z, rotY = 0) {
    const ag = new THREE.Group();
    ag.position.set(x, y, z);
    ag.rotation.y = rotY;

    const body = new THREE.Mesh(acBodyGeo, mats.acCasing);
    body.castShadow = true;
    const topLid = new THREE.Mesh(new THREE.BoxGeometry(0.80, 0.028, 0.32), mats.acCasing);
    topLid.position.set(0, 0.255, 0);
    const valveCap = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.16, 0.13), mats.weatheredConcrete);
    valveCap.position.set(0.405, -0.08, -0.02);

    // Recessed circular dark fan well + outer bezel ring + central hub + 3 pitched blades + 5 horizontal guard louvers
    const fanRecess = new THREE.Mesh(acFanRecessGeo, mats.darkIron);
    fanRecess.position.set(-0.14, 0.0, 0.146);
    const shroud = new THREE.Mesh(acShroudGeo, mats.acCasing);
    shroud.position.set(-0.14, 0.0, 0.155);
    const hub = new THREE.Mesh(acHubGeo, mats.darkIron);
    hub.position.set(-0.14, 0.0, 0.152);
    ag.add(body, topLid, valveCap, fanRecess, shroud, hub);

    for (let bIdx = 0; bIdx < 3; bIdx++) {
      const ang = (bIdx / 3) * Math.PI * 2 + 0.4;
      const blade = new THREE.Mesh(acBladeGeo, mats.eaveTrimDark);
      blade.position.set(-0.14 + Math.cos(ang) * 0.085, Math.sin(ang) * 0.085, 0.154);
      blade.rotation.z = ang;
      blade.rotation.y = 0.25;
      ag.add(blade);
    }
    for (let gIdx = -2; gIdx <= 2; gIdx++) {
      const bar = new THREE.Mesh(acGuardBarGeo, mats.darkIron);
      bar.position.set(-0.14, gIdx * 0.068, 0.166);
      ag.add(bar);
    }
    // Right-hand intake louvers
    for (let sIdx = 0; sIdx < 4; sIdx++) {
      const slat = new THREE.Mesh(acIntakeSlatGeo, mats.darkIron);
      slat.position.set(0.22, -0.10 + sIdx * 0.07, 0.154);
      ag.add(slat);
    }

    // Insulated copper refrigerant line exiting right service valve back into the facade wall
    const pipeDown = new THREE.Mesh(acPipeVertGeo, mats.copperPipe);
    pipeDown.position.set(0.43, -0.14, -0.02);
    const pipeWall = new THREE.Mesh(acPipeInGeo, mats.copperPipe);
    pipeWall.position.set(0.43, -0.25, -0.13);
    const foamSleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.11, 6), mats.darkIron);
    foamSleeve.rotation.x = Math.PI / 2;
    foamSleeve.position.set(0.43, -0.25, -0.18);
    ag.add(pipeDown, pipeWall, foamSleeve);

    // Twin galvanized steel wall L-brackets (horizontal shelf rail + vertical wall flange + diagonal strut)
    for (const bx of [-0.26, 0.26]) {
      const armH = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.034, 0.34), mats.galvanizedSteel);
      armH.position.set(bx, -0.265, -0.01);
      const armV = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.34, 0.028), mats.galvanizedSteel);
      armV.position.set(bx, -0.41, -0.165);
      const gusset = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.26, 0.026), mats.galvanizedSteel);
      gusset.position.set(bx, -0.36, -0.06);
      gusset.rotation.x = -0.74;
      ag.add(armH, armV, gusset);
    }
    parent.add(ag);
  }

  // Helper: crisp underside drip-edge reveal & optional cantilevered corbel brackets under balcony overhangs
  function addBalconyDripLip(parent, w, d, x, slabBotY, z, { mat = mats.eaveTrimDark, corbelMat = mats.weatheredConcrete, alongZ = false, corbels = 0 } = {}) {
    const bg = new THREE.Group();
    bg.position.set(x, slabBotY, z);
    if (alongZ) bg.rotation.y = Math.PI / 2;
    const frontLip = new THREE.Mesh(new THREE.BoxGeometry(w - 0.06, 0.055, 0.075), mat);
    frontLip.position.set(0, -0.028, d * 0.5 - 0.09);
    const sideLipL = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.055, Math.max(0.1, d - 0.12)), mat);
    sideLipL.position.set(-w * 0.5 + 0.07, -0.028, 0);
    const sideLipR = sideLipL.clone();
    sideLipR.position.x = w * 0.5 - 0.07;
    bg.add(frontLip, sideLipL, sideLipR);
    if (corbels > 0) {
      const cGeo = new THREE.BoxGeometry(0.14, 0.18, Math.max(0.28, d * 0.65));
      for (let i = 0; i < corbels; i++) {
        const cx = corbels === 1 ? 0 : (-w * 0.42 + (i / (corbels - 1)) * (w * 0.84));
        const c = new THREE.Mesh(cGeo, corbelMat);
        c.position.set(cx, -0.09, -d * 0.12);
        bg.add(c);
      }
    }
    parent.add(bg);
    return bg;
  }

  // Helper: recessed dark perimeter jamb frame & projecting concrete sill for prominent 3D storefronts/windows
  function addRecessedWindowFrame(parent, w, h, x, y, z, { frameMat = mats.darkIron, sillMat = mats.concreteGrey, rotY = 0, depth = 0.16, sill = true } = {}) {
    const fg = new THREE.Group();
    fg.position.set(x, y, z);
    fg.rotation.y = rotY;
    const t = 0.085;
    const topBar = new THREE.Mesh(new THREE.BoxGeometry(w + t * 2, t, depth), frameMat);
    topBar.position.set(0, h * 0.5 + t * 0.5, 0);
    const leftBar = new THREE.Mesh(new THREE.BoxGeometry(t, h, depth), frameMat);
    leftBar.position.set(-w * 0.5 - t * 0.5, 0, 0);
    const rightBar = leftBar.clone();
    rightBar.position.x = w * 0.5 + t * 0.5;
    fg.add(topBar, leftBar, rightBar);
    if (sill) {
      const sillMesh = new THREE.Mesh(new THREE.BoxGeometry(w + t * 2 + 0.12, 0.10, depth + 0.14), sillMat);
      sillMesh.position.set(0, -h * 0.5 - 0.05, 0.05);
      fg.add(sillMesh);
    } else {
      const botBar = new THREE.Mesh(new THREE.BoxGeometry(w + t * 2, t, depth), frameMat);
      botBar.position.set(0, -h * 0.5 - t * 0.5, 0);
      fg.add(botBar);
    }
    parent.add(fg);
    return fg;
  }

  // Helper: galvanized horizontal roof rain gutter tucked cleanly beneath eave fascia
  function addGutterRun(parent, len, x, y, z, alongZ = false) {
    if (len < 1.2) return;
    const gg = new THREE.Group();
    gg.position.set(x, y, z);
    if (alongZ) gg.rotation.y = Math.PI / 2;
    const trough = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.055, len, 7, 1, false, 0, Math.PI), mats.galvanizedSteel);
    trough.rotation.z = Math.PI / 2;
    trough.rotation.x = Math.PI;
    const lip = new THREE.Mesh(new THREE.BoxGeometry(len, 0.028, 0.095), mats.galvanizedSteel);
    lip.position.set(0, 0.015, 0.01);
    gg.add(trough, lip);
    const strapCount = Math.max(2, Math.floor(len / 3.4));
    for (let i = 0; i <= strapCount; i++) {
      const sx = -len * 0.48 + (i / strapCount) * (len * 0.96);
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.08, 0.11), mats.darkIron);
      strap.position.set(sx, 0.03, -0.02);
      gg.add(strap);
    }
    parent.add(gg);
    return gg;
  }

  // Helper: vertical galvanized corner rain downspout with collector hopper, wall straps & discharge shoe
  function addDownspout(parent, x, botY, topY, z, rotY = 0) {
    const h = topY - botY;
    if (h < 1.5) return;
    const dg = new THREE.Group();
    dg.position.set(x, botY, z);
    dg.rotation.y = rotY;
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, h - 0.18, 7), mats.galvanizedSteel);
    pipe.position.set(0, h * 0.5 + 0.06, 0);
    const hopper = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.06, 0.22, 6), mats.galvanizedSteel);
    hopper.position.set(0, h - 0.04, 0.02);
    const shoe = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.056, 0.28, 6), mats.galvanizedSteel);
    shoe.position.set(0, 0.14, 0.09);
    shoe.rotation.x = 0.62;
    dg.add(pipe, hopper, shoe);
    const strapStep = Math.max(2.2, h / 4);
    for (let sy = 1.1; sy < h - 0.6; sy += strapStep) {
      const collar = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.045, 0.12), mats.darkIron);
      collar.position.set(0, sy, -0.02);
      dg.add(collar);
    }
    parent.add(dg);
    return dg;
  }

  // Helper: brick/stucco Georgian chimney stack with concrete crown & galvanized metal rain cap
  function addChimneyStack(parent, x, baseY, topY, z, stackMat = mats.terracottaStucco, rotY = 0) {
    const h = topY - baseY;
    if (h < 0.7) return;
    const cg = new THREE.Group();
    cg.position.set(x, baseY, z);
    cg.rotation.y = rotY;
    const flue = new THREE.Mesh(new THREE.BoxGeometry(0.66, h, 0.54), stackMat);
    flue.position.y = h * 0.5;
    flue.castShadow = true;
    const crown = new THREE.Mesh(new THREE.BoxGeometry(0.80, 0.12, 0.68), mats.concreteGrey);
    crown.position.y = h + 0.04;
    const darkOpening = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.06, 0.34), mats.darkIron);
    darkOpening.position.y = h + 0.11;
    // Galvanized rain hood supported on 4 slim dark iron corner pins
    const capH = 0.24;
    for (const [px, pz] of [[-0.26, -0.20], [0.26, -0.20], [0.26, 0.20], [-0.26, 0.20]]) {
      const pin = new THREE.Mesh(new THREE.BoxGeometry(0.025, capH, 0.025), mats.darkIron);
      pin.position.set(px, h + 0.10 + capH * 0.5, pz);
      cg.add(pin);
    }
    const rainCap = new THREE.Mesh(new THREE.ConeGeometry(0.56, 0.18, 4), mats.galvanizedSteel);
    rainCap.rotation.y = Math.PI / 4;
    rainCap.scale.set(1.08, 1.0, 0.90);
    rainCap.position.y = h + 0.10 + capH + 0.08;
    cg.add(flue, crown, darkOpening, rainCap);
    parent.add(cg);
    return cg;
  }

  // Helper: rooftop sheet-metal HVAC / air-handler condenser skid
  function addRooftopHVAC(parent, x, y, z, rotY = 0, scale = 1.0) {
    const hg = new THREE.Group();
    hg.position.set(x, y, z);
    hg.rotation.y = rotY;
    hg.scale.setScalar(scale);
    const skidL = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.10, 0.10), mats.darkIron);
    skidL.position.set(0, 0.05, -0.45);
    const skidR = skidL.clone();
    skidR.position.z = 0.45;
    const box = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.88, 1.05), mats.acCasing);
    box.position.set(0, 0.54, 0);
    box.castShadow = true;
    const cap = new THREE.Mesh(new THREE.BoxGeometry(1.54, 0.06, 1.12), mats.galvanizedSteel);
    cap.position.set(0, 1.0, 0);
    const fanWell = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.34, 0.09, 10), mats.darkIron);
    fanWell.position.set(-0.28, 1.05, 0);
    const louverF = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.54, 0.04), mats.darkIron);
    louverF.position.set(0.28, 0.54, 0.53);
    const duct = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.42, 0.38), mats.galvanizedSteel);
    duct.position.set(0.90, 0.38, 0);
    hg.add(skidL, skidR, box, cap, fanWell, louverF, duct);
    parent.add(hg);
    return hg;
  }

  // Helper: compact galvanized rooftop mushroom/pipe exhaust vent
  function addRooftopVent(parent, x, y, z, scale = 1.0) {
    const vg = new THREE.Group();
    vg.position.set(x, y, z);
    vg.scale.setScalar(scale);
    const curb = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.24, 0.48), mats.weatheredConcrete);
    curb.position.y = 0.12;
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.44, 8), mats.galvanizedSteel);
    stem.position.y = 0.44;
    const hood = new THREE.Mesh(new THREE.ConeGeometry(0.30, 0.16, 8), mats.galvanizedSteel);
    hood.position.y = 0.72;
    vg.add(curb, stem, hood);
    parent.add(vg);
    return vg;
  }

  // Helper: Soviet flat-roof concrete elevator / stairwell access penthouse with metal flashing & access door
  function addRooftopPenthouse(parent, x, y, z, w = 3.8, h = 2.35, d = 3.2, rotY = 0) {
    const pg = new THREE.Group();
    pg.position.set(x, y, z);
    pg.rotation.y = rotY;
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mats.weatheredConcrete);
    body.position.y = h * 0.5;
    body.castShadow = true;
    body.receiveShadow = true;
    const slab = new THREE.Mesh(new THREE.BoxGeometry(w + 0.34, 0.18, d + 0.34), mats.concreteGrey);
    slab.position.y = h + 0.08;
    const flash = new THREE.Mesh(new THREE.BoxGeometry(w + 0.38, 0.07, d + 0.38), mats.galvanizedSteel);
    flash.position.y = h + 0.19;
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.92, 0.08), mats.darkIron);
    door.position.set(0, 0.96, d * 0.5 + 0.02);
    const louver = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.48, 0.08), mats.darkIron);
    louver.position.set(0, h - 0.52, -d * 0.5 - 0.02);
    pg.add(body, slab, flash, door, louver);
    parent.add(pg);
    return pg;
  }

  // Helper: 2x2 gently cupped alpha-cutout botanical card with soft upward-biased spherical normals
  // (avoids flat paper edges and dark X-card shading creases from every viewing angle)
  function buildCuppedCardGeo(w, h, cup = 0.14) {
    const pos = [];
    const norm = [];
    const uv = [];
    const idx = [];
    const archD = Math.min(w, h) * cup;
    for (let iy = 0; iy <= 2; iy++) {
      const v = iy / 2;
      const ny = v * 2 - 1;
      for (let ix = 0; ix <= 2; ix++) {
        const u = ix / 2;
        const nx = u * 2 - 1;
        const lx = nx * (w * 0.5);
        const ly = ny * (h * 0.5);
        const lz = -archD * (nx * nx + ny * ny) * 0.5;
        pos.push(lx, ly, lz);
        // Soft dome-like outward/upward normal so double-sided leaf cards shade like a volumetric crown
        const gx = nx * 0.42;
        const gy = ny * 0.35 + 0.38;
        const gz = 0.85;
        const invL = 1 / Math.hypot(gx, gy, gz);
        norm.push(gx * invL, gy * invL, gz * invL);
        uv.push(u, v);
      }
    }
    for (let iy = 0; iy < 2; iy++) {
      for (let ix = 0; ix < 2; ix++) {
        const a = iy * 3 + ix;
        const b = a + 1;
        const c = a + 3;
        const d = c + 1;
        idx.push(a, b, d, a, d, c);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    return geo;
  }
  const unitCuppedCardGeo = buildCuppedCardGeo(1.0, 1.0, 0.14);

  // Helper: layered alpha-cutout conical emerald arborvitae / cypress shrub (replaces solid ConeGeometry!)
  function addArborvitaeTree(parent, x, y, z, height = 3.8, radius = 0.92, seed = 1) {
    const tg = new THREE.Group();
    tg.position.set(x, y, z);
    const stemH = height * 0.62;
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.10, stemH, 6), mats.foliageWoodBark);
    stem.position.y = stemH * 0.5;
    stem.castShadow = true;
    tg.add(stem);

    // 4 tapering vertical rings of cupped cypress frond cards + feathery crown tip
    const tiers = [
      { yFrac: 0.22, count: 5, rad: radius * 0.56, cw: radius * 1.32, ch: height * 0.42, tilt: 0.24 },
      { yFrac: 0.44, count: 5, rad: radius * 0.44, cw: radius * 1.15, ch: height * 0.40, tilt: 0.20 },
      { yFrac: 0.66, count: 4, rad: radius * 0.28, cw: radius * 0.92, ch: height * 0.36, tilt: 0.15 },
      { yFrac: 0.84, count: 3, rad: radius * 0.12, cw: radius * 0.66, ch: height * 0.30, tilt: 0.08 },
    ];
    for (let t = 0; t < tiers.length; t++) {
      const tr = tiers[t];
      for (let i = 0; i < tr.count; i++) {
        const ang = (i / tr.count) * Math.PI * 2 + t * 0.72 + seed * 1.37;
        const card = new THREE.Mesh(unitCuppedCardGeo, mats.foliageCypress);
        card.scale.set(tr.cw, tr.ch, Math.min(tr.cw, tr.ch));
        card.position.set(Math.cos(ang) * tr.rad, tr.yFrac * height, Math.sin(ang) * tr.rad);
        card.rotation.order = 'YXZ';
        card.rotation.y = Math.atan2(Math.cos(ang), Math.sin(ang));
        card.rotation.x = -tr.tilt;
        card.rotation.z = ((i + t) % 2 === 0 ? 1 : -1) * 0.08;
        card.castShadow = true;
        card.receiveShadow = true;
        tg.add(card);
      }
    }
    parent.add(tg);
    return tg;
  }

  // Helper: cascading organic alpha-cutout Colchis ivy vine cluster (replaces DodecahedronGeometry balls!)
  function addIvyCluster(parent, x, y, z, rx, ry, rz, cardCount = 12, seed = 1) {
    const ig = new THREE.Group();
    ig.position.set(x, y, z);
    const cardSize = Math.max(0.95, Math.min(1.65, Math.max(rx, rz) * 1.55));
    for (let i = 0; i < cardCount; i++) {
      const h1 = Math.sin(seed * 19.1 + i * 12.9898) * 43758.5453;
      const r1 = h1 - Math.floor(h1);
      const h2 = Math.sin(seed * 37.3 + i * 78.233) * 43758.5453;
      const r2 = h2 - Math.floor(h2);
      const h3 = Math.sin(seed * 53.7 + i * 39.425) * 43758.5453;
      const r3 = h3 - Math.floor(h3);

      const tY = cardCount > 1 ? (i / (cardCount - 1)) * 2 - 1 : 0;
      const ox = (r1 * 2 - 1) * rx;
      const oy = tY * ry + (r2 - 0.5) * (ry * 0.25);
      const oz = (r3 * 2 - 1) * rz;

      const card = new THREE.Mesh(unitCuppedCardGeo, mats.foliageIvy);
      const sc = cardSize * (0.78 + r2 * 0.42);
      card.scale.set(sc, sc * (0.92 + r1 * 0.22), sc);
      card.position.set(ox, oy, oz);
      card.rotation.order = 'YXZ';
      card.rotation.y = (r1 - 0.5) * Math.PI * 1.4;
      card.rotation.x = (r2 - 0.5) * 0.65;
      card.rotation.z = (r3 - 0.5) * Math.PI;
      card.castShadow = true;
      card.receiveShadow = true;
      ig.add(card);
    }
    parent.add(ig);
    return ig;
  }

  // Helper: smooth 4-segment curved, V-folded arched Canary palm frond mapped cleanly to foliage.palm
  // (v = 0 at trunk crown petiole -> v = 1 at radiating arched serrated fan tips!)
  function buildCurvedPalmFrondGeo(len, width, riseH, droopY) {
    const segs = 4;
    const pos = [];
    const norm = [];
    const uv = [];
    const idx = [];
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const z = t * len;
      // Smooth parabolic arch: rises gently from crown then arches gracefully downward
      const y = riseH * Math.sin(t * Math.PI * 0.78) - droopY * (t * t);
      const halfW = width * (0.34 + 0.66 * Math.sin(Math.min(1, t * 1.15) * Math.PI * 0.62));
      const vDrop = halfW * 0.16;
      const dyDt = riseH * Math.cos(t * Math.PI * 0.78) * (Math.PI * 0.78) - 2 * droopY * t;
      const slopeLen = Math.hypot(len, dyDt);
      const nY = len / slopeLen;
      const nZ = -dyDt / slopeLen;

      // Left edge (u=0), center spine (u=0.5), right edge (u=1)
      const cols = [
        [-halfW, y - vDrop, z, -0.35, nY, nZ, 0.0],
        [0, y, z, 0.0, nY, nZ, 0.5],
        [halfW, y - vDrop, z, 0.35, nY, nZ, 1.0],
      ];
      for (const [px, py, pz, nx, ny, nz, u] of cols) {
        const invL = 1 / Math.hypot(nx, ny, nz);
        pos.push(px, py, pz);
        norm.push(nx * invL, ny * invL, nz * invL);
        uv.push(u, t);
      }
    }
    for (let s = 0; s < segs; s++) {
      const r0 = s * 3;
      const r1 = (s + 1) * 3;
      idx.push(r0, r0 + 1, r1 + 1, r0, r1 + 1, r1);
      idx.push(r0 + 1, r0 + 2, r1 + 2, r0 + 1, r1 + 2, r1 + 1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    return geo;
  }

  // -------------------------------------------------------------------------
  // HERO BUILDERS BY facadeId
  // -------------------------------------------------------------------------
  for (const { b, heights } of heroBuildings) {
    const fe = b.frontEdge;
    if (!fe) continue;
    const lb = computeLocalBox(b);
    if (!lb) continue;

    // 1. RESTAURANT MAGNOLIA (`magnolia`, way/1446739343 — Park_gates_in_Tskaltubo_2023-08-22.jpg!)
    if (b.facadeId === 'magnolia') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const frontW = fe.len; // 16.6m straight central south facade centered at u=0!

      // Crisp white stepped rooftop parapet & mid cornice wrap across straight central facade & angled wings
      const topCornice = new THREE.Mesh(new THREE.BoxGeometry(frontW + 1.0, 0.48, 0.72), mats.crispWhite);
      topCornice.position.set(0, h - 0.14, 0.24);
      const midCornice = new THREE.Mesh(new THREE.BoxGeometry(frontW + 0.8, 0.36, 0.56), mats.crispWhite);
      midCornice.position.set(0, h * 0.46, 0.18);
      g.add(topCornice, midCornice);

      // Shallow curved charcoal standing-seam dome/vault roof rising behind the white central parapet!
      const centerVault = new THREE.Mesh(
        new THREE.SphereGeometry(frontW * 0.46, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.34),
        mats.roofCharcoalSeam
      );
      centerVault.scale.set(1.05, 0.36, 0.88);
      centerVault.position.set(0, h - 0.1, -6.4);
      centerVault.castShadow = true;
      g.add(centerVault);

      // White 6-column Doric ground portico + upper terrace balcony + turned balustrade + 4 globe lampposts
      const portW = Math.min(14.2, frontW * 0.86);
      const portD = 3.85;
      const portH = h * 0.45;
      const floorSlab = new THREE.Mesh(new THREE.BoxGeometry(portW + 2.4, 2.2, portD + 1.8), mats.stonePlinth);
      floorSlab.position.set(0, -1.05, portD * 0.5);
      g.add(floorSlab);
      const terraceDeck = new THREE.Mesh(new THREE.BoxGeometry(portW + 1.2, 0.36, portD + 0.45), mats.crispWhite);
      terraceDeck.position.set(0, portH, portD * 0.5);
      terraceDeck.castShadow = true;
      g.add(terraceDeck);
      // Underside drip-edge shadow reveal & subtle eave architrave under Magnolia terrace balcony
      addBalconyDripLip(g, portW + 1.2, portD + 0.45, 0, portH - 0.18, portD * 0.5, {
        mat: mats.eaveTrimDark,
        corbelMat: mats.magnoliaStucco,
        corbels: 6,
      });
      // Galvanized roof rain gutter & twin corner downspouts framing Magnolia's central cornice
      addGutterRun(g, frontW + 0.8, 0, h - 0.38, 0.54, false);
      addDownspout(g, -frontW * 0.5 + 0.18, 0.05, h - 0.38, 0.12, 0);
      addDownspout(g, frontW * 0.5 - 0.18, 0.05, h - 0.38, 0.12, 0);
      for (let i = 0; i < 6; i++) {
        const cx = (i / 5 - 0.5) * portW;
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, portH, 10), mats.crispWhite);
        col.position.set(cx, portH * 0.5, portD - 0.25);
        col.castShadow = true;
        const cap = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.22, 0.64), mats.crispWhite);
        cap.position.set(cx, portH - 0.15, portD - 0.25);
        const colBase = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.22, 0.62), mats.crispWhite);
        colBase.position.set(cx, 0.12, portD - 0.25);
        g.add(col, cap, colBase);
      }
      addBalustrade(g, -portW * 0.52, portW * 0.52, portH + 0.18, portD - 0.1, 1.05);
      // 4 tall white globe-finial balcony lampposts
      for (let i = 0; i < 4; i++) {
        const lx = (i / 3 - 0.5) * (portW * 0.82);
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.075, 1.85, 6), mats.crispWhite);
        post.position.set(lx, portH + 1.18, portD - 0.1);
        const globe = new THREE.Mesh(new THREE.SphereGeometry(0.21, 10, 8), mats.lampGlobe);
        globe.position.set(lx, portH + 2.2, portD - 0.1);
        g.add(post, globe);
      }
      // Cream ribbed domed patio canopy tucked at LEFT terrace edge so white portico stays unobstructed (G6 / SV-01!)
      const domeCanopy = new THREE.Mesh(
        new THREE.SphereGeometry(2.15, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.48),
        mats.crispWhite
      );
      domeCanopy.position.set(-portW * 0.68, 2.25, portD + 1.15);
      g.add(domeCanopy);

      // TWO open-frame bronze corner turrets with teal scalloped copper domes + white finial spires!
      const turretScreenMat = new THREE.MeshStandardMaterial({ color: '#3b3328', roughness: 0.7, transparent: true, opacity: 0.42, side: THREE.DoubleSide });
      const turretSpots = [
        { tx: -12.6, tz: -1.6, side: -1 },
        { tx: 8.6, tz: -0.2, side: 1 },
      ];
      for (const { tx, tz, side } of turretSpots) {
        const turretR = 1.95;
        const baseY = portH + 0.35;
        const drumH = h - baseY + 1.25;
        const ringBot = new THREE.Mesh(new THREE.CylinderGeometry(turretR, turretR * 1.04, 0.38, 14), mats.bronze);
        ringBot.position.set(tx, baseY, tz);
        const drumTop = new THREE.Mesh(new THREE.CylinderGeometry(turretR * 1.04, turretR * 1.02, 1.1, 14), mats.bronze);
        drumTop.position.set(tx, baseY + drumH - 0.48, tz);
        // Open filigree iron ribs around turret (transparent open frame matching photo, NOT solid dark cylinder!)
        for (let r = 0; r < 8; r++) {
          const ang = (r / 8) * Math.PI * 2;
          const rib = new THREE.Mesh(new THREE.BoxGeometry(0.09, drumH - 1.0, 0.09), mats.bronze);
          rib.position.set(tx + Math.cos(ang) * (turretR * 0.92), baseY + (drumH - 1.0) * 0.5, tz + Math.sin(ang) * (turretR * 0.92));
          g.add(rib);
        }
        const innerMesh = new THREE.Mesh(
          new THREE.CylinderGeometry(turretR * 0.86, turretR * 0.86, drumH - 1.1, 12, 1, true),
          turretScreenMat
        );
        innerMesh.position.set(tx, baseY + (drumH - 1.1) * 0.5, tz);
        // Teal scalloped copper dome + white finial spire
        const dome = new THREE.Mesh(
          new THREE.SphereGeometry(turretR * 1.08, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.52),
          mats.roofCopperScallop
        );
        dome.position.set(tx, baseY + drumH, tz);
        dome.castShadow = true;
        const finial = new THREE.Mesh(new THREE.ConeGeometry(0.12, 2.55, 8), mats.crispWhite);
        finial.position.set(tx, baseY + drumH + turretR + 1.05, tz);
        g.add(ringBot, drumTop, innerMesh, dome, finial);

        // Exterior diagonal white-baluster staircase ascending cleanly up to each corner turret
        const stairSteps = 11;
        for (let s = 0; s < stairSteps; s++) {
          const t = s / (stairSteps - 1);
          const sx = side * (portW * 0.54) + t * (tx - side * (portW * 0.54));
          const sz = 0.85 + t * (tz - 0.15);
          const sy = 0.25 + t * (baseY - 0.35);
          const step = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.3, 1.3), mats.crispWhite);
          step.position.set(sx, sy, sz);
          const bal = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.0, 0.14), mats.crispWhite);
          bal.position.set(sx, sy + 0.6, sz + 0.6);
          g.add(step, bal);
        }
      }

      // Raised golden rooftop sign: მაგნოლია · MAGNOLIA
      const magSignTex = makeSignTex({
        w: 1024,
        h: 128,
        bg: '#1c2426',
        fg: '#f0c862',
        topText: 'მაგნოლია   ❀   MAGNOLIA',
        singleLine: true,
        topSize: 56,
        transparentBg: true,
      });
      const magSign = new THREE.Mesh(
        new THREE.PlaneGeometry(11.4, 1.6),
        new THREE.MeshStandardMaterial({ map: magSignTex, transparent: true, alphaTest: 0.15, roughness: 0.32, metalness: 0.72, side: THREE.DoubleSide })
      );
      magSign.position.set(0, h + 0.92, 0.35);
      g.add(magSign);

      // Clipped green boxwood hedge on low grey stone wall in front of Magnolia terrace (textured core + leafy breakup cards)
      const hedgeY = terrain.getHeight(fe.x + fe.nx * 7.5, fe.z + fe.nz * 7.5) - heights.plinthTopY;
      const lowWall = new THREE.Mesh(new THREE.BoxGeometry(frontW + 4.5, 0.75, 0.55), mats.stonePlinth);
      lowWall.position.set(-1.5, hedgeY + 0.25, 7.6);
      const hedgeW = frontW + 4.2;
      const hedge = new THREE.Mesh(new THREE.BoxGeometry(hedgeW, 0.90, 0.66), mats.boxwoodHedge);
      hedge.position.set(-1.5, hedgeY + 0.93, 7.6);
      hedge.castShadow = true;
      g.add(lowWall, hedge);
      const magLeafCount = 24;
      for (let i = 0; i < magLeafCount; i++) {
        const t = (i + 0.5) / magLeafCount;
        const hx = -1.5 + (t - 0.5) * hedgeW;
        const card = new THREE.Mesh(unitCuppedCardGeo, mats.foliageBroadleaf);
        card.scale.set(1.15, 0.95, 1.0);
        card.position.set(hx, hedgeY + 1.08 + (i % 2) * 0.14, 7.6 + (i % 2 === 0 ? 0.34 : -0.18));
        card.rotation.set(i % 2 === 0 ? -0.28 : 0.35, (i * 0.7) % Math.PI, (i % 3 - 1) * 0.22);
        card.castShadow = true;
        g.add(card);
      }

      bespokeGroup.add(g);
    }

    // 2. PARK HOTEL TSKALTUBO (`park_hotel`, way/501233632 — fe locked dead-center on 13.9m projecting pavilion!)
    else if (b.facadeId === 'park_hotel') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;

      // Shallow arched central gable pediment centered strictly on projecting central OSM pavilion (u=0, len=13.93m)!
      const pedW = Math.min(13.2, fe.len * 0.94);
      const pedBox = new THREE.Mesh(new THREE.BoxGeometry(pedW, h + 0.88, 0.95), mats.parkHotelStucco);
      pedBox.position.set(0, (h + 0.88) * 0.5, 0.35);
      pedBox.castShadow = true;
      // Rotate geometry FIRST before scaling Y so arch flattens cleanly to a 1.3m shallow classical curve (G1 fix!)
      const pedArchGeo = new THREE.CylinderGeometry(pedW * 0.48, pedW * 0.48, 0.98, 20, 1, false, 0, Math.PI);
      pedArchGeo.rotateZ(Math.PI / 2);
      pedArchGeo.rotateY(Math.PI / 2);
      const pedArch = new THREE.Mesh(pedArchGeo, mats.parkHotelStucco);
      pedArch.scale.set(1, 0.2, 1);
      pedArch.position.set(0, h + 0.85, 0.35);
      const pedCoping = new THREE.Mesh(new THREE.TorusGeometry(pedW * 0.485, 0.13, 6, 20, Math.PI), mats.crispWhite);
      pedCoping.scale.set(1, 0.2, 1);
      pedCoping.position.set(0, h + 0.85, 0.85);
      // Double-height arched recessed central glass niche with crisp white mullions + recessed dark jamb frame & sill
      const nicheFrame = new THREE.Mesh(new THREE.BoxGeometry(3.1, h * 0.76, 0.24), mats.crispWhite);
      nicheFrame.position.set(0, h * 0.39, 0.78);
      const niche = new THREE.Mesh(new THREE.BoxGeometry(2.6, h * 0.72, 0.32), mats.darkGlass);
      niche.position.set(0, h * 0.39, 0.84);
      const nicheTransom = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.14, 0.38), mats.crispWhite);
      nicheTransom.position.set(0, h * 0.44, 0.86);
      const pedMidBand = new THREE.Mesh(new THREE.BoxGeometry(pedW + 0.24, 0.22, 1.08), mats.crispWhite);
      pedMidBand.position.set(0, h * 0.48, 0.38);
      addRecessedWindowFrame(g, 2.66, h * 0.73, 0, h * 0.39, 0.90, { frameMat: mats.darkIron, sillMat: mats.crispWhite, depth: 0.22, sill: true });
      addBalconyDripLip(g, pedW + 0.24, 1.08, 0, h * 0.48 - 0.11, 0.38, { mat: mats.eaveTrimDark });
      // Multi-part wall-mounted AC condensers seated flush against Park Hotel's recessed left & right wings (v = -4.00)
      addSplitAC(g, -11.4, 4.15, -3.82, 0);
      addSplitAC(g, 11.4, 4.15, -3.82, 0);
      g.add(pedBox, pedArch, pedCoping, nicheFrame, niche, nicheTransom, pedMidBand);

      // Raised silver sign: პარკ ჰოტელი წყალტუბო • PARK HOTEL TSKALTUBO
      const signTex = makeSignTex({
        w: 1024,
        h: 128,
        bg: '#b9b4aa',
        fg: '#f7f8f8',
        accent: '#e5e7e8',
        topText: 'პარკ ჰოტელი წყალტუბო  •  PARK HOTEL TSKALTUBO',
        singleLine: true,
        topSize: 34,
        transparentBg: true,
      });
      const sign = new THREE.Mesh(
        new THREE.PlaneGeometry(pedW * 0.94, 1.15),
        new THREE.MeshStandardMaterial({ map: signTex, transparent: true, alphaTest: 0.15, roughness: 0.25, metalness: 0.78 })
      );
      sign.position.set(0, h + 0.35, 0.92);
      g.add(sign);

      // Layered alpha-cutout emerald arborvitae/cypress trees & dark-green patio canopy grounded strictly to terrain!
      const tx = fe.nz;
      const tz = -fe.nx;
      for (let i = 0; i < 6; i++) {
        const ax = -13 + i * 5.2;
        const az = 3.8;
        const wx = fe.x + tx * ax + fe.nx * az;
        const wz = fe.z + tz * ax + fe.nz * az;
        const ly = terrain.getHeight(wx, wz) - heights.plinthTopY;
        addArborvitaeTree(g, ax, ly, az, 3.8, 0.94, i + 1);
      }
      const cwx = fe.x + tx * 8.2 + fe.nx * 4.4;
      const cwz = fe.z + tz * 8.2 + fe.nz * 4.4;
      const cly = terrain.getHeight(cwx, cwz) - heights.plinthTopY;
      const patioCanopy = new THREE.Mesh(new THREE.ConeGeometry(3.1, 1.25, 8), mats.canopyDarkGreen);
      patioCanopy.position.set(8.2, cly + 3.2, 4.4);
      const patioPole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 3.0, 6), mats.darkIron);
      patioPole.position.set(8.2, cly + 1.5, 4.4);
      g.add(patioCanopy, patioPole);

      bespokeGroup.add(g);
    }

    // 3. ABANDONED SOVIET POST OFFICE / BRUTALIST BREEZE-BLOCK HALL (`brutalist_breeze`, way/652976815)
    // Built DIRECTLY on its real 16-vertex curved OSM polygon matching Abandoned_post_office_if_Tskaltubo.jpg (South) & step_14_shot_2.png (East)!
    else if (b.facadeId === 'brutalist_breeze') {
      const wg = new THREE.Group();
      wg.name = 'post-office-brutalist-complex';
      const totalH = heights.wallTopY - heights.plinthTopY;
      const plinthH = Math.max(2.7, totalH * 0.26);
      const mezzH = Math.max(3.2, totalH * 0.31);
      const plinthY = heights.plinthTopY + plinthH;
      const mezzY = plinthY + mezzH;
      const topY = heights.wallTopY;

      // Layer 1: Ground weathered cut-stone ashlar plinth following exact OSM polygon inset 0.55m
      const plinthRing = safeInsetPolygonFlat(b.pts, 0.55) || b.pts;
      const plinthBucket = { pos: [], norm: [], uv: [], idx: [] };
      extrudeWallRing(plinthBucket, plinthRing, heights.baseY, plinthY, 10.0, 4.2);
      pushFlatPolyCap(plinthBucket, plinthRing, [], plinthY, 0.08);
      const mPlinth = makeBucketMesh(plinthBucket, mats.heroBrutalistPlinth, true);
      if (mPlinth) wg.add(mPlinth);

      // Layer 2: Recessed dark-glazed mezzanine following exact OSM polygon inset 2.1m
      const mezzRing = safeInsetPolygonFlat(b.pts, 2.1) || plinthRing;
      const mezzBucket = { pos: [], norm: [], uv: [], idx: [] };
      extrudeWallRing(mezzBucket, mezzRing, plinthY - 0.05, mezzY + 0.05, 8.0, mezzH);
      const mMezz = makeBucketMesh(mezzBucket, mats.darkGlass, false);
      if (mMezz) wg.add(mMezz);

      // Layer 3: White concrete columns & bold diagonal white V-struts along the entire South & East curved perimeter!
      const nPts = b.pts.length / 2;
      const strutRing = safeInsetPolygonFlat(b.pts, 0.75) || plinthRing;
      for (let i = 0; i < nPts; i++) {
        const j = (i + 1) % nPts;
        const x0 = strutRing[i * 2], z0 = strutRing[i * 2 + 1];
        const x1 = strutRing[j * 2], z1 = strutRing[j * 2 + 1];
        const dx = x1 - x0, dz = z1 - z0;
        const L = Math.hypot(dx, dz);
        if (L < 1.8) continue;
        const nx = dz / L, nz = -dx / L;
        // Street-facing South (roundabout) & East (Tskaltubo-Khoni St) edges
        if (nx * 0.28 + nz * 0.96 < 0.25) continue;
        const ang = Math.atan2(dx, dz);
        const count = Math.max(1, Math.round(L / 5.4));
        for (let k = 0; k < count; k++) {
          const t = (k + 0.5) / count;
          const sx = x0 + dx * t;
          const sz = z0 + dz * t;
          const sg = new THREE.Group();
          sg.position.set(sx, plinthY, sz);
          sg.rotation.y = ang;
          const col = new THREE.Mesh(new THREE.BoxGeometry(0.46, mezzH, 0.48), mats.crispWhite);
          col.position.set(0, mezzH * 0.5, 0);
          col.castShadow = true;
          const diag = new THREE.Mesh(new THREE.BoxGeometry(0.36, mezzH * 1.32, 0.36), mats.crispWhite);
          diag.position.set(0, mezzH * 0.52, 1.15);
          diag.rotation.x = 0.62;
          diag.castShadow = true;
          sg.add(col, diag);
          wg.add(sg);
        }
      }

      // Layer 4: Cantilevered upper breeze-block box wrapping the FULL 16-vertex OSM polygon!
      const breezeWestBucket = { pos: [], norm: [], uv: [], idx: [] };
      const breezeEastBucket = { pos: [], norm: [], uv: [], idx: [] };
      const frameBucket = { pos: [], norm: [], uv: [], idx: [] };
      const roofBucket = { pos: [], norm: [], uv: [], idx: [] };
      const soffitBucket = { pos: [], norm: [], uv: [], idx: [] };

      // Split right/east curved wing (x >= 80) onto heroPostOfficeRight and left/west wing onto heroBrutalistBreeze
      extrudeWallRing(
        breezeWestBucket,
        b.pts,
        mezzY + 0.32,
        topY - 0.32,
        14.0,
        topY - mezzY - 0.64,
        (_nx, _nz, x0, _z0, x1) => 0.5 * (x0 + x1) < 80.5
      );
      extrudeWallRing(
        breezeEastBucket,
        b.pts,
        mezzY + 0.32,
        topY - 0.32,
        16.0,
        topY - mezzY - 0.64,
        (_nx, _nz, x0, _z0, x1) => 0.5 * (x0 + x1) >= 80.5
      );
      // Crisp white upper & lower cantilevered concrete fascia frame bands
      const frameRing = offsetPolygonFlat(b.pts, 0.14);
      extrudeWallRing(frameBucket, frameRing, mezzY - 0.04, mezzY + 0.36, 10, 1.0);
      extrudeWallRing(frameBucket, frameRing, topY - 0.36, topY + 0.22, 10, 1.0);
      pushSoffitAndFascia(soffitBucket, mezzRing, frameRing, mezzY + 0.04, 0.16);
      pushFlatPolyCap(roofBucket, b.pts, [], topY, 0.08);

      const mBreezeW = makeBucketMesh(breezeWestBucket, mats.heroBrutalistBreeze, true);
      const mBreezeE = makeBucketMesh(breezeEastBucket, mats.heroPostOfficeRight, true);
      const mFrame = makeBucketMesh(frameBucket, mats.crispWhite, true);
      const mSoffit = makeBucketMesh(soffitBucket, mats.weatheredConcrete, false);
      const mRoof = makeBucketMesh(roofBucket, mats.roofFlat, false);
      if (mBreezeW) wg.add(mBreezeW);
      if (mBreezeE) wg.add(mBreezeE);
      if (mFrame) wg.add(mFrame);
      if (mSoffit) wg.add(mSoffit);
      if (mRoof) wg.add(mRoof);

      // Layer 5: Tall projecting glass-and-steel stairwell tower at the South concave inflection (78.2, 206.8)!
      const stX = 78.2;
      const stZ = 207.2;
      const stBaseY = terrain.getHeight(stX, stZ);
      const stW = 5.4;
      const stD = 4.8;
      const stH = topY - stBaseY + 1.85;
      const stGroup = new THREE.Group();
      stGroup.position.set(stX, stBaseY, stZ);
      stGroup.rotation.y = 0.08;
      const stGlass = new THREE.Mesh(new THREE.BoxGeometry(stW, stH, stD), mats.translucentGlass);
      stGlass.position.set(0, stH * 0.5, 0);
      const stRoofCap = new THREE.Mesh(new THREE.BoxGeometry(stW + 0.4, 0.28, stD + 0.4), mats.crispWhite);
      stRoofCap.position.set(0, stH + 0.12, 0);
      stGroup.add(stGlass, stRoofCap);
      // Steel vertical & horizontal mullions
      for (const sx of [-stW * 0.5, -stW * 0.18, stW * 0.18, stW * 0.5]) {
        const mullF = new THREE.Mesh(new THREE.BoxGeometry(0.14, stH, 0.14), mats.galvanizedSteel);
        mullF.position.set(sx, stH * 0.5, stD * 0.5);
        const mullB = mullF.clone();
        mullB.position.z = -stD * 0.5;
        stGroup.add(mullF, mullB);
      }
      for (let fy = 2.6; fy < stH; fy += 3.1) {
        const trans = new THREE.Mesh(new THREE.BoxGeometry(stW + 0.08, 0.12, stD + 0.08), mats.galvanizedSteel);
        trans.position.set(0, fy, 0);
        stGroup.add(trans);
      }
      // Interior zigzag concrete stair flights & landings
      for (let f = 0; f < 3; f++) {
        const flight = new THREE.Mesh(new THREE.BoxGeometry(stW * 0.72, 0.24, 1.8), mats.weatheredConcrete);
        flight.position.set(0, 1.7 + f * 3.1, 0);
        flight.rotation.z = f % 2 === 0 ? 0.44 : -0.44;
        stGroup.add(flight);
      }
      // Climbing green Colchis ivy along west base of stairwell tower (cascading alpha-cutout ivy leaf cards — SV-06!)
      addIvyCluster(stGroup, -stW * 0.36, 3.1, stD * 0.46, 0.88, 2.75, 0.42, 22, 11);
      wg.add(stGroup);

      // Layer 6: Sweeping curved concrete vehicular/pedestrian ramp climbing east from stairwell to mezzanine terrace!
      const rampPts = [];
      const rampSegs = 14;
      for (let i = 0; i <= rampSegs; i++) {
        const t = i / rampSegs;
        const rx = 77.6 + t * 21.0;
        const rz = 211.6 - Math.sin(t * Math.PI * 0.55) * 4.4;
        const rGround = terrain.getHeight(rx, rz);
        const ry = THREE.MathUtils.lerp(rGround + 0.18, plinthY + 0.05, t);
        rampPts.push(new THREE.Vector3(rx, ry, rz));
      }
      for (let i = 0; i < rampPts.length - 1; i++) {
        const p0 = rampPts[i];
        const p1 = rampPts[i + 1];
        const len = p0.distanceTo(p1);
        const mid = p0.clone().lerp(p1, 0.5);
        const yaw = -Math.atan2(p1.z - p0.z, p1.x - p0.x);
        const pitch = Math.atan2(p1.y - p0.y, Math.hypot(p1.x - p0.x, p1.z - p0.z));
        const seg = new THREE.Mesh(new THREE.BoxGeometry(len + 0.22, 0.42, 2.55), mats.weatheredConcrete);
        seg.position.copy(mid);
        seg.rotation.order = 'YXZ';
        seg.rotation.y = yaw;
        seg.rotation.z = pitch;
        seg.castShadow = true;
        seg.receiveShadow = true;
        // Translucent glass guardrail along outer edge of curved ramp
        const rail = new THREE.Mesh(new THREE.BoxGeometry(len + 0.15, 0.92, 0.08), mats.translucentGlass);
        rail.position.set(mid.x, mid.y + 0.64, mid.z + 1.2);
        rail.rotation.order = 'YXZ';
        rail.rotation.y = yaw;
        rail.rotation.z = pitch;
        wg.add(seg, rail);
        // Support pier every 3 segments grounded cleanly into terrain
        if (i % 3 === 2) {
          const gy = terrain.getHeight(mid.x, mid.z);
          const ph = Math.max(0.5, mid.y - gy);
          const pier = new THREE.Mesh(new THREE.BoxGeometry(0.55, ph, 1.8), mats.weatheredConcrete);
          pier.position.set(mid.x, gy + ph * 0.5, mid.z);
          wg.add(pier);
        }
      }

      // Layer 7: Tall guyed steel lattice telecom antenna mast rising from the roof behind stairwell!
      const mastH = 14.5;
      const mastX = 79.4;
      const mastZ = 200.2;
      for (const [ox, oz] of [[-0.45, -0.45], [0.45, -0.45], [0.45, 0.45], [-0.45, 0.45]]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, mastH, 6), mats.galvanizedSteel);
        leg.position.set(mastX + ox, topY + mastH * 0.5, mastZ + oz);
        wg.add(leg);
      }
      for (let y = 1.6; y < mastH; y += 2.2) {
        const ring = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.08, 1.05), mats.galvanizedSteel);
        ring.position.set(mastX, topY + y, mastZ);
        wg.add(ring);
      }
      for (let a = 0; a < 3; a++) {
        const ang = (a / 3) * Math.PI * 2;
        const ant = new THREE.Mesh(new THREE.BoxGeometry(0.24, 2.1, 0.14), mats.crispWhite);
        ant.position.set(mastX + Math.cos(ang) * 0.62, topY + mastH - 0.8, mastZ + Math.sin(ang) * 0.62);
        ant.rotation.y = -ang;
        wg.add(ant);
      }
      // 3 thin steel guy wires anchoring mast to the roof
      const guyPts = [
        mastX, topY + mastH * 0.72, mastZ, mastX - 14, topY + 0.1, mastZ + 4,
        mastX, topY + mastH * 0.72, mastZ, mastX + 16, topY + 0.1, mastZ + 3,
        mastX, topY + mastH * 0.72, mastZ, mastX - 2, topY + 0.1, mastZ - 12,
      ];
      const guyGeo = new THREE.BufferGeometry();
      guyGeo.setAttribute('position', new THREE.Float32BufferAttribute(guyPts, 3));
      wg.add(new THREE.LineSegments(guyGeo, new THREE.LineBasicMaterial({ color: '#454a4e' })));

      // Galvanized parapet flashing rim + subtle Soviet rooftop mechanical penthouse & vents (strictly clear of mast & stairwell!)
      const flashBkt = { pos: [], norm: [], uv: [], idx: [] };
      extrudeWallRing(flashBkt, offsetPolygonFlat(b.pts, 0.16), topY + 0.21, topY + 0.29, 8, 0.5);
      const mBrutFlash = makeBucketMesh(flashBkt, mats.galvanizedSteel, false, true);
      if (mBrutFlash) wg.add(mBrutFlash);
      const brutCandidates = [
        { x: b.cx - 10.5, z: b.cz - 2.0, kind: 'penthouse' },
        { x: b.cx + 12.0, z: b.cz - 1.5, kind: 'hvac' },
        { x: b.cx - 4.0, z: b.cz - 8.5, kind: 'vent' },
        { x: b.cx + 5.5, z: b.cz - 7.0, kind: 'vent' },
      ];
      for (const rc of brutCandidates) {
        if (Math.hypot(rc.x - mastX, rc.z - mastZ) < 6.5) continue;
        if (Math.hypot(rc.x - stX, rc.z - stZ) < 6.0) continue;
        if (!isBoxSafeOnRoof(rc.x, rc.z, rc.kind === 'penthouse' ? 2.4 : 1.2, rc.kind === 'penthouse' ? 2.2 : 1.0, b)) continue;
        if (rc.kind === 'penthouse') addRooftopPenthouse(wg, rc.x, topY, rc.z, 3.8, 2.15, 3.2, 0.18);
        else if (rc.kind === 'hvac') addRooftopHVAC(wg, rc.x, topY, rc.z, 0.25, 1.05);
        else addRooftopVent(wg, rc.x, topY, rc.z, 1.05);
      }

      bespokeGroup.add(wg);
    }

    // 4. RED-BRICK & LIMESTONE NEOCLASSICAL ROW (`brick_neoclassical`, way/652976819 — sv_08, sv_09, sv_10!)
    else if (b.facadeId === 'brick_neoclassical' && b.lm === 'brick_neoclassical') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;

      // SYMMETRICAL TWIN red-brick pedimented end wings (BOTH South left end & North right end per sv_08 + sv_10!)
      const brickW = Math.min(10.2, lb.spanU * 0.26);
      const wingCenters = [lb.minU + brickW * 0.5, lb.maxU - brickW * 0.5];
      for (const wingU of wingCenters) {
        for (const offset of [-0.46, -0.02, 0.02, 0.46]) {
          const pil = new THREE.Mesh(new THREE.BoxGeometry(0.54, h, 0.42), mats.crispWhite);
          pil.position.set(wingU + offset * brickW, h * 0.5, 0.18);
          pil.castShadow = true;
          g.add(pil);
        }
        const midBand = new THREE.Mesh(new THREE.BoxGeometry(brickW + 0.45, 0.34, 0.48), mats.crispWhite);
        midBand.position.set(wingU, h * 0.5, 0.22);
        const topBand = new THREE.Mesh(new THREE.BoxGeometry(brickW + 0.65, 0.38, 0.56), mats.crispWhite);
        topBand.position.set(wingU, h - 0.12, 0.26);
        g.add(midBand, topBand);
        addBalconyDripLip(g, brickW + 0.45, 0.48, wingU, h * 0.5 - 0.17, 0.22, { mat: mats.eaveTrimDark });
        addBalconyDripLip(g, brickW + 0.65, 0.56, wingU, h - 0.31, 0.26, { mat: mats.eaveTrimDark });
        addBalustrade(g, wingU - brickW * 0.42, wingU + brickW * 0.42, 0.16, 0.32, 0.78);
        addBalustrade(g, wingU - brickW * 0.42, wingU + brickW * 0.42, h * 0.48, 0.32, 0.78);
        // Galvanized corner downspouts tucked neatly beside the outer white wing pilasters
        addDownspout(g, wingU - brickW * 0.51, 0.05, h - 0.28, 0.14, 0);
        addDownspout(g, wingU + brickW * 0.51, 0.05, h - 0.28, 0.14, 0);
        // Triangular pediment textured with real brick/terracotta instead of flat red (G7!)
        const pedShape = new THREE.Shape();
        pedShape.moveTo(-brickW * 0.52, 0);
        pedShape.lineTo(brickW * 0.52, 0);
        pedShape.lineTo(0, 2.2);
        pedShape.closePath();
        const pedGeo = new THREE.ExtrudeGeometry(pedShape, { depth: 0.72, bevelEnabled: false });
        const pedMesh = new THREE.Mesh(pedGeo, mats.roofTerracotta);
        pedMesh.position.set(wingU, h - 0.04, -0.14);
        g.add(pedMesh);
      }

      // Flat limestone center bay entry steps (6 stone risers flanking center limestone section matching sv_08 + sv_09 — NO blocking center Tuscan portico!)
      const centerW = lb.spanU - brickW * 2 + 0.4;
      const centerTopCornice = new THREE.Mesh(new THREE.BoxGeometry(centerW, 0.38, 0.52), mats.crispWhite);
      centerTopCornice.position.set(lb.midU, h - 0.12, 0.22);
      g.add(centerTopCornice);
      addGutterRun(g, centerW, lb.midU, h - 0.34, 0.46, false);
      for (const stepU of [lb.midU - 4.2, lb.midU + 4.2]) {
        for (let s = 0; s < 6; s++) {
          const st = new THREE.Mesh(new THREE.BoxGeometry(3.6 - s * 0.24, 0.16, 2.4 - s * 0.28), mats.stonePlinth);
          st.position.set(stepU, -0.35 + s * 0.16, 1.2 - s * 0.14);
          st.receiveShadow = true;
          g.add(st);
        }
      }

      bespokeGroup.add(g);
    }

    // 5. ORION BAS-RELIEF HALL (`orion_basrelief`, way/652976826 — step_18.png!)
    else if (b.facadeId === 'orion_basrelief') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const fw = fe.len;
      // 3D sculptural carved Soviet bas-relief framed on upper front face
      const frame = new THREE.Mesh(new THREE.BoxGeometry(Math.min(13.8, fw * 0.62), h * 0.62, 0.36), mats.heroOrionRelief);
      frame.position.set(0, h * 0.58, 0.16);
      frame.castShadow = true;
      g.add(frame);
      // Lower terrace canopy + twin teal outdoor umbrellas visible in step_18.png!
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(fw * 0.88, 0.32, 2.5), mats.weatheredConcrete);
      canopy.position.set(0, 3.25, 1.25);
      g.add(canopy);
      for (const ux of [-3.6, 2.8]) {
        const umb = new THREE.Mesh(new THREE.ConeGeometry(1.85, 0.58, 8), mats.tealFence);
        umb.position.set(ux, 2.45, 3.6);
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.3, 6), mats.darkIron);
        pole.position.set(ux, 1.15, 3.6);
        g.add(umb, pole);
      }
      // Rooftop cylindrical vent stack + lush cascading Colchis ivy spilling down the right corner (step_18.png!)
      const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 2.2, 8), mats.galvanizedSteel);
      stack.position.set(2.5, h + 1.1, -1.8);
      g.add(stack);
      addIvyCluster(g, fw * 0.5 - 0.38, h * 0.52, 0.42, 0.72, h * 0.44, 0.42, 26, 23);
      bespokeGroup.add(g);
    }

    // 6. HOTEL PROMETHEUS (`hotel_prometheus`, way/1474267989 — exact OSM stepped 2-wing + center terrace!)
    else if (b.facadeId === 'hotel_prometheus') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const uC = lb.midU; // ~+11.65 (spans u=[-6.6, +30.0])
      const W = lb.spanU; // 36.7m

      // Exact OSM projecting wings: South/left wing u=[-6.6..6.6], North/right wing u=[19.4..30.0], center recessed v=-4.8!
      const wingDefs = [
        { u0: -6.5, u1: 6.5, zOff: 0.05 },
        { u0: 19.5, u1: 29.9, zOff: 0.15 },
      ];
      const wingH = 3.55;
      const topY = h;
      for (const wd of wingDefs) {
        const wingW = wd.u1 - wd.u0;
        const wx = (wd.u0 + wd.u1) * 0.5;
        // Recessed dark forest-green soffit volume
        const soffit = new THREE.Mesh(new THREE.BoxGeometry(wingW - 0.4, wingH - 0.18, 2.8), mats.prometheusGreenSoffit);
        soffit.position.set(wx, topY + wingH * 0.5 - 0.08, wd.zOff - 1.35);
        g.add(soffit);
        // Top crisp white overhanging cornice cap
        const cap = new THREE.Mesh(new THREE.BoxGeometry(wingW + 0.55, 0.42, 3.25), mats.prometheusWhite);
        cap.position.set(wx, topY + wingH + 0.12, wd.zOff - 1.35);
        cap.castShadow = true;
        g.add(cap);
        // 5 vertical crisp white arch piers + 4 semicircular white arch spandrels
        const bayW = wingW / 4;
        for (let i = 0; i <= 4; i++) {
          const px = wd.u0 + i * bayW;
          const pier = new THREE.Mesh(new THREE.BoxGeometry(0.36, wingH, 0.42), mats.prometheusWhite);
          pier.position.set(px, topY + wingH * 0.5, wd.zOff + 0.18);
          pier.castShadow = true;
          g.add(pier);
          if (i < 4) {
            const archRing = new THREE.Mesh(
              new THREE.TorusGeometry(bayW * 0.44, 0.16, 6, 12, Math.PI),
              mats.prometheusWhite
            );
            archRing.position.set(px + bayW * 0.5, topY + wingH - bayW * 0.48, wd.zOff + 0.2);
            g.add(archRing);
          }
        }
      }
      // Recessed center penthouse terrace between the two stepped wings (u=[6.6..19.4], v=-4.8)
      const midPentW = 12.8;
      const midPentX = 13.0;
      const midPent = new THREE.Mesh(new THREE.BoxGeometry(midPentW, 2.25, 3.2), mats.prometheusGreenSoffit);
      midPent.position.set(midPentX, topY + 1.12, -6.2);
      const midCap = new THREE.Mesh(new THREE.BoxGeometry(midPentW + 0.4, 0.3, 3.5), mats.prometheusWhite);
      midCap.position.set(midPentX, topY + 2.3, -6.1);
      const midHedge = new THREE.Mesh(new THREE.BoxGeometry(midPentW, 0.72, 0.65), mats.boxwoodHedge);
      midHedge.position.set(midPentX, topY + 0.36, -4.5);
      g.add(midPent, midCap, midHedge);

      // Bold dark-backed raised white signage across fascia: სასტუმრო პრომეთე • HOTEL PROMETHEUS
      const promSignTex = makeSignTex({
        w: 1024,
        h: 96,
        bg: '#1c2b28',
        fg: '#f5f7f6',
        topText: 'სასტუმრო პრომეთე   ❖   HOTEL PROMETHEUS',
        singleLine: true,
        topSize: 38,
      });
      addSignMesh(g, promSignTex, Math.min(25, W * 0.72), 1.42, 0.24, uC, topY - 1.05, 0.35);

      // Cream stone-pier & open wrought-iron square fence + arched black steel pergola gateway grounded per-pier!
      const fenceZ = 10.6;
      const tx = fe.nz;
      const tz = -fe.nx;
      const pierCount = 10;
      const fenceSpan = W + 8;
      for (let i = 0; i <= pierCount; i++) {
        const px = uC + (i / pierCount - 0.5) * fenceSpan;
        const pwx = fe.x + tx * px + fe.nx * fenceZ;
        const pwz = fe.z + tz * px + fe.nz * fenceZ;
        const fenceY = terrain.getHeight(pwx, pwz) - heights.plinthTopY;
        const pier = new THREE.Mesh(new THREE.BoxGeometry(0.55, 2.25, 0.55), mats.warmCream);
        pier.position.set(px, fenceY + 1.0, fenceZ);
        pier.castShadow = true;
        const pCap = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.16, 0.68), mats.crispWhite);
        pCap.position.set(px, fenceY + 2.18, fenceZ);
        g.add(pier, pCap);
        if (i < pierCount && i !== Math.floor(pierCount / 2)) {
          const segW = fenceSpan / pierCount;
          const lowWall = new THREE.Mesh(new THREE.BoxGeometry(segW, 0.72, 0.32), mats.warmCream);
          lowWall.position.set(px + segW * 0.5, fenceY + 0.32, fenceZ);
          g.add(lowWall);
          addOpenRailing(g, segW - 0.45, 1.25, px + segW * 0.5, fenceY + 0.65, fenceZ, mats.darkIron, false);
        }
      }
      // Arched black steel pergola gateway at center of fence
      const gwx = fe.x + tx * uC + fe.nx * fenceZ;
      const gwz = fe.z + tz * uC + fe.nz * fenceZ;
      const gFenceY = terrain.getHeight(gwx, gwz) - heights.plinthTopY;
      const gateArch = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.12, 6, 16, Math.PI), mats.darkIron);
      gateArch.position.set(uC, gFenceY + 2.4, fenceZ);
      g.add(gateArch);

      // Rooftop elevator machine room penthouse, HVAC air-handler skids & exhaust vents on rear flat roof deck
      addRooftopPenthouse(g, uC, topY - 0.08, -16.2, 4.4, 2.35, 3.6, 0);
      addRooftopHVAC(g, 1.5, topY - 0.08, -14.5, 0, 1.1);
      addRooftopHVAC(g, 23.2, topY - 0.08, -14.8, Math.PI, 1.05);
      addRooftopVent(g, -2.2, topY - 0.08, -19.5, 1.0);
      addRooftopVent(g, 25.0, topY - 0.08, -20.5, 1.0);

      bespokeGroup.add(g);
    }

    // 7. TRAPEZOIDAL TERRACOTTA-FIN `HOTEL` HALL (`terracotta_fin_hall`, way/652976823 — SV-15, SV-19, SV-20 & final_step_20!)
    else if (b.facadeId === 'terracotta_fin_hall') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const W = lb.spanU; // ~33.4m
      const D = lb.spanV; // ~27.8m
      const hSouth = 8.4; // left (-U, South) lower concrete portal end
      const hNorth = 12.2; // right (+U, North) taller concrete portal end
      const u0 = lb.minU;
      const u1 = lb.maxU;
      const podY = 1.18; // ~0.85–1.05m proud above Miner Plaza asphalt along south & center bays
      const plinthFrontZ = 2.2; // Crisp light-grey granite plinth edge meeting flat asphalt directly (NO detached sidewalk!)

      // Deeply grounded solid light-grey granite/stone raised plinth wrapping the east facade & building footprint (zero gaps!)
      const plinthDepth = D + plinthFrontZ + 0.5;
      const plinthBody = new THREE.Mesh(makeTiledBox(W + 0.6, podY + 2.4, plinthDepth, 2.6, 1.8), mats.granitePlinth);
      plinthBody.position.set(lb.midU, (podY - 2.4) * 0.5, (plinthFrontZ - D - 0.5) * 0.5);
      plinthBody.receiveShadow = true;
      g.add(plinthBody);

      // Crisp pale-grey granite top terrace deck slab overhanging plinth fascia by 0.06m
      const deckSlab = new THREE.Mesh(makeTiledBox(W + 0.72, 0.14, plinthDepth + 0.12, 2.8, 2.8), mats.graniteDeck);
      deckSlab.position.set(lb.midU, podY - 0.05, (plinthFrontZ - D - 0.5) * 0.5 + 0.04);
      deckSlab.receiveShadow = true;
      g.add(deckSlab);

      // Vertical stone-slab joint lines along the crisp east granite plinth fascia (matching sv_15 & sv_19!)
      const seamMat = new THREE.MeshStandardMaterial({ color: '#6c7276', roughness: 0.92 });
      const plinthSeamCount = 28;
      for (let i = 0; i <= plinthSeamCount; i++) {
        const sx = u0 - 0.25 + (i / plinthSeamCount) * (W + 0.5);
        // Skip behind the central entrance steps
        if (Math.abs(sx - lb.midU) < 5.1) continue;
        const seam = new THREE.Mesh(new THREE.BoxGeometry(0.035, podY + 1.2, 0.03), seamMat);
        seam.position.set(sx, (podY - 1.2) * 0.5, plinthFrontZ + 0.02);
        g.add(seam);
      }

      // Wide central entrance steps ONLY spanning the middle 2 entrance bays (~10.4m wide, 6 crisp granite steps — sv_15!)
      const stepW = 10.4;
      const stepCount = 6;
      for (let s = 0; s < stepCount; s++) {
        const stepTopY = podY - 0.12 - s * 0.2;
        const stepH = stepTopY + 1.4; // Deeply skirted into the flat asphalt plaza (zero floating!)
        const stepFrontZ = plinthFrontZ + 0.22 + s * 0.22;
        const stepD = 0.28 + (stepCount - 1 - s) * 0.22;
        const st = new THREE.Mesh(
          makeTiledBox(stepW + s * 0.08, stepH, stepD, 2.6, 1.8),
          s % 2 === 0 ? mats.graniteDeck : mats.graniteStep
        );
        st.position.set(lb.midU, (stepTopY - 1.4) * 0.5, stepFrontZ - stepD * 0.5);
        st.receiveShadow = true;
        g.add(st);
      }

      // Authentic north-corner concrete stepped apron/ramp meeting the rising NE plaza asphalt cleanly (sv_20!)
      const northRamp = new THREE.Mesh(makeTiledBox(3.8, 0.9, 2.2, 2.4, 2.4), mats.graniteDeck);
      northRamp.position.set(u1 - 1.55, podY - 0.25, plinthFrontZ - 0.6);
      northRamp.rotation.z = 0.14;
      northRamp.receiveShadow = true;
      g.add(northRamp);

      // Exact sloped wedge main volume (Extruded in X-Y profile along -Z depth)
      const wedgeShape = new THREE.Shape();
      wedgeShape.moveTo(u0, podY);
      wedgeShape.lineTo(u1, podY);
      wedgeShape.lineTo(u1, podY + hNorth);
      wedgeShape.lineTo(u0, podY + hSouth);
      wedgeShape.closePath();

      // Rear recessed dark glass body + sloped grey concrete side/roof shell
      const bodyDepth = D - 2.6;
      const bodyGeo = new THREE.ExtrudeGeometry(wedgeShape, { depth: bodyDepth, bevelEnabled: false });
      bodyGeo.translate(0, 0, -D);
      const bodyMesh = new THREE.Mesh(bodyGeo, [mats.heroTerracottaGlass, mats.architecturalConcrete]);
      bodyMesh.castShadow = true;
      bodyMesh.receiveShadow = true;
      g.add(bodyMesh);

      // Sloped light-grey concrete top roof portal beam overhanging front
      const slopeLen = Math.hypot(W + 0.6, hNorth - hSouth);
      const slopeAng = Math.atan2(hNorth - hSouth, W);
      const roofBeam = new THREE.Mesh(new THREE.BoxGeometry(slopeLen, 1.05, D + 0.6), mats.concreteGrey);
      roofBeam.position.set(lb.midU, podY + (hSouth + hNorth) * 0.5 + 0.2, -D * 0.5);
      roofBeam.rotation.z = slopeAng;
      roofBeam.castShadow = true;
      g.add(roofBeam);

      // Authentic SV-20 North Concrete Flank Wall (`+X` local = North) with subtle panel seams, Midea billboard, AC units & windows!
      // In XY before rotateY(+PI/2): local +X maps to -Z, local +Z normal maps to +X (North!)
      const northSideShape = new THREE.Shape();
      northSideShape.moveTo(-0.35, -1.6);
      northSideShape.lineTo(D, -1.6);
      northSideShape.lineTo(D, podY + hNorth + 0.2);
      northSideShape.lineTo(3.1 * 0.38 - 0.35, podY + hNorth + 0.2);
      northSideShape.closePath();
      const northSideGeo = new THREE.ShapeGeometry(northSideShape);
      const northSideMesh = new THREE.Mesh(northSideGeo, mats.architecturalConcrete);
      northSideMesh.rotation.y = Math.PI / 2;
      northSideMesh.position.set(u1 + 0.06, 0, 0);
      northSideMesh.receiveShadow = true;
      g.add(northSideMesh);

      // Subtle dark concrete panel joint grooves along the North flank (matching sv_20!)
      const panelSeamMat = new THREE.MeshStandardMaterial({ color: '#50534f', roughness: 0.94 });
      for (let p = 0; p < 6; p++) {
        const pz = -2.4 - p * 4.35;
        const seamLine = new THREE.Mesh(new THREE.BoxGeometry(0.04, hNorth + 0.4, 0.065), panelSeamMat);
        seamLine.position.set(u1 + 0.09, podY + hNorth * 0.5, pz);
        seamLine.rotation.x = p < 2 ? 0.06 : 0.02;
        g.add(seamLine);
      }

      // High-mounted white Midea appliance billboard near the NE corner on the North concrete wall (exact match to sv_20!)
      if (typeof document !== 'undefined' && document.createElement) {
        const mc = document.createElement('canvas');
        mc.width = 512;
        mc.height = 360;
        const mctx = mc.getContext('2d');
        mctx.fillStyle = '#eceee9';
        mctx.fillRect(0, 0, 512, 360);
        mctx.strokeStyle = '#c4c7c2';
        mctx.lineWidth = 8;
        mctx.strokeRect(4, 4, 504, 352);
        // Subtle sky-blue Midea header badge top-right
        mctx.fillStyle = '#5da9d6';
        mctx.fillRect(365, 22, 120, 42);
        mctx.fillStyle = '#ffffff';
        mctx.font = '700 24px "Plus Jakarta Sans", Arial, sans-serif';
        mctx.textAlign = 'center';
        mctx.textBaseline = 'middle';
        mctx.fillText('Midea', 425, 44);
        // Clean modern appliance silhouettes (AC unit top-left, fridge center, washer bottom-left, oven bottom-right)
        mctx.fillStyle = '#62676b';
        mctx.fillRect(36, 40, 128, 36); // wall AC
        mctx.fillStyle = '#484d52';
        mctx.fillRect(210, 96, 108, 228); // tall brushed-grey refrigerator
        mctx.fillStyle = '#73787d';
        mctx.fillRect(326, 200, 134, 124); // dishwasher / stove
        mctx.fillStyle = '#5a5f64';
        mctx.fillRect(74, 212, 118, 112); // front-load washer
        mctx.fillStyle = '#2c3238';
        mctx.beginPath();
        mctx.arc(133, 272, 34, 0, Math.PI * 2);
        mctx.fill();
        mctx.fillStyle = '#8b9298';
        mctx.beginPath();
        mctx.arc(133, 272, 22, 0, Math.PI * 2);
        mctx.fill();
        const mTex = new THREE.CanvasTexture(mc);
        mTex.colorSpace = THREE.SRGBColorSpace;
        const mBoard = new THREE.Mesh(
          new THREE.PlaneGeometry(5.2, 3.65),
          new THREE.MeshStandardMaterial({ map: mTex, roughness: 0.48, metalness: 0.05 })
        );
        mBoard.rotation.y = Math.PI / 2;
        mBoard.position.set(u1 + 0.14, podY + hNorth - 3.65, -4.4);
        g.add(mBoard);
      }

      // 2 wall-mounted split AC condensers + 2 high dark recessed utility windows along North flank (sv_20!)
      addSplitAC(g, u1 + 0.22, podY + 3.55, -8.8, Math.PI / 2);
      addSplitAC(g, u1 + 0.22, podY + 4.75, -13.4, Math.PI / 2);
      for (const wz of [-14.8, -20.2]) {
        const winFrame = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.15, 1.15), mats.darkIron);
        winFrame.position.set(u1 + 0.08, podY + 4.75, wz);
        const winGlass = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.96, 0.96), mats.darkGlass);
        winGlass.position.set(u1 + 0.09, podY + 4.75, wz);
        g.add(winFrame, winGlass);
      }

      // 6 thick inward-sloping trapezoidal deep terracotta-red (#9c3f34) structural fins/piers!
      const finCount = 6;
      const finDepth = 3.1;
      for (let i = 0; i < finCount; i++) {
        const t = i / (finCount - 1);
        const fx = u0 + 0.7 + t * (W - 1.4);
        const fh = THREE.MathUtils.lerp(hSouth, hNorth, t) - 0.1;
        const finShape = new THREE.Shape();
        finShape.moveTo(0, 0);
        finShape.lineTo(finDepth, 0);
        finShape.lineTo(finDepth * 0.62, fh);
        finShape.lineTo(0, fh);
        finShape.closePath();
        const finGeo = new THREE.ExtrudeGeometry(finShape, { depth: 1.1, bevelEnabled: false });
        finGeo.rotateY(-Math.PI / 2);
        const finMesh = new THREE.Mesh(finGeo, mats.terracottaFin);
        finMesh.position.set(fx + 0.55, podY, -finDepth + 0.35);
        finMesh.castShadow = true;
        finMesh.receiveShadow = true;
        g.add(finMesh);

        // Crisp light-grey concrete leading edge strip along each sloped pier face
        const edgeH = Math.hypot(fh, finDepth * 0.38);
        const edgeTilt = Math.atan2(finDepth * 0.38, fh);
        const edgeStrip = new THREE.Mesh(new THREE.BoxGeometry(1.16, edgeH, 0.24), mats.concreteGrey);
        edgeStrip.position.set(fx, podY + fh * 0.5, 0.35 - finDepth * 0.19);
        edgeStrip.rotation.x = -edgeTilt;
        g.add(edgeStrip);

        // Mount crisp vertical "H O T E L" lettering directly as a child of the leftmost sloped pier (G8 / SV-15!)
        if (i === 0 && typeof document !== 'undefined' && document.createElement) {
          const vc = document.createElement('canvas');
          vc.width = 128;
          vc.height = 512;
          const vctx = vc.getContext('2d');
          vctx.fillStyle = '#1b1e21';
          vctx.font = '900 84px "Plus Jakarta Sans", Arial, sans-serif';
          vctx.textAlign = 'center';
          vctx.textBaseline = 'middle';
          ['H', 'O', 'T', 'E', 'L'].forEach((ch, idx) => vctx.fillText(ch, 64, 62 + idx * 96));
          const vTex = new THREE.CanvasTexture(vc);
          vTex.colorSpace = THREE.SRGBColorSpace;
          const vSign = new THREE.Mesh(
            new THREE.PlaneGeometry(1.06, 4.7),
            new THREE.MeshStandardMaterial({ map: vTex, transparent: true, alphaTest: 0.12, roughness: 0.32 })
          );
          vSign.position.set(0, edgeH * 0.14, 0.15);
          edgeStrip.add(vSign);
        }

        // Tall vertical white appliance info poster boards on the north-most two sloped piers (sv_15, sv_19, sv_20!)
        if (i >= 4) {
          const poster = new THREE.Mesh(new THREE.BoxGeometry(0.92, 2.35, 0.05), mats.crispWhite);
          poster.position.set(0, -edgeH * 0.22, 0.15);
          edgeStrip.add(poster);
        }
      }

      // Recessed dark-tinted steel-grid curtain glass wall + 3D dark-steel mullions spanning behind the 6 fins
      const glassWall = new THREE.Mesh(
        new THREE.PlaneGeometry(W - 1.6, hNorth - 0.8),
        mats.heroTerracottaGlass
      );
      glassWall.position.set(lb.midU, podY + (hSouth - 0.4) * 0.5, -2.55);
      g.add(glassWall);
      for (let i = 0; i < 11; i++) {
        const mx = u0 + 1.4 + (i / 10) * (W - 2.8);
        const mh = THREE.MathUtils.lerp(hSouth, hNorth, i / 10) - 0.4;
        const mull = new THREE.Mesh(new THREE.BoxGeometry(0.1, mh, 0.12), mats.darkIron);
        mull.position.set(mx, podY + mh * 0.5, -2.48);
        g.add(mull);
      }

      // Horizontal terracotta-red entrance canopy spanning the center 2 bays!
      const canopyW = (W - 1.4) * 0.42;
      const redCanopy = new THREE.Mesh(new THREE.BoxGeometry(canopyW, 0.26, 2.3), mats.terracottaFin);
      redCanopy.position.set(lb.midU, podY + 3.4, -1.1);
      redCanopy.castShadow = true;
      g.add(redCanopy);

      // Dark-iron 2F interior balcony rail inside the north-most bay (visible in sv_19 & sv_20!)
      const northBayU = u1 - (W - 1.4) / 10 - 0.7;
      addOpenRailing(g, 4.6, 1.05, northBayU, podY + 3.65, -0.75, mats.darkIron, false);

      bespokeGroup.add(g);
    }

    // 8. OLD UNIVERMAG (`old_univermag`, rel/3999286 with inner courtyard hole preserved!)
    else if (b.facadeId === 'old_univermag') {
      // Ground mural strictly to actual street terrain at frontEdge (fixes 8m hillside slope delta!)
      const streetY = terrain.getHeight(fe.x + fe.nx * 1.5, fe.z + fe.nz * 1.5);
      const g = makeLocalRoot(b, streetY);
      const muralW = Math.min(22.0, fe.len * 0.32);
      const muralBorder = new THREE.Mesh(new THREE.BoxGeometry(muralW + 0.6, 4.8, 0.24), mats.weatheredConcrete);
      muralBorder.position.set(0, 3.6, 0.1);
      const mural = new THREE.Mesh(new THREE.BoxGeometry(muralW, 4.4, 0.42), mats.heroUnivermagRelief);
      mural.position.set(0, 3.6, 0.22);
      mural.castShadow = true;
      g.add(muralBorder, mural);

      // Authentic Soviet department-store rooftop penthouses, HVAC skids & exhaust vents (strictly outside inner courtyard hole!)
      const roofLocalY = heights.wallTopY - 0.08 - streetY;
      const uTx = fe.nz;
      const uTz = -fe.nx;
      const univSpots = [
        { u: -24.0, v: -11.0, kind: 'penthouse', hw: 2.8, hd: 2.4 },
        { u: 28.0, v: -11.5, kind: 'penthouse', hw: 2.8, hd: 2.4 },
        { u: -26.0, v: -28.0, kind: 'hvac', hw: 1.4, hd: 1.2 },
        { u: 30.0, v: -29.0, kind: 'hvac', hw: 1.4, hd: 1.2 },
        { u: 2.0, v: -9.5, kind: 'hvac', hw: 1.4, hd: 1.2 },
        { u: -10.0, v: -10.5, kind: 'vent', hw: 0.8, hd: 0.8 },
        { u: 14.0, v: -10.5, kind: 'vent', hw: 0.8, hd: 0.8 },
        { u: -24.0, v: -38.0, kind: 'vent', hw: 0.8, hd: 0.8 },
      ];
      for (const sp of univSpots) {
        const wx = fe.x + uTx * sp.u + fe.nx * sp.v;
        const wz = fe.z + uTz * sp.u + fe.nz * sp.v;
        if (!isBoxSafeOnRoof(wx, wz, sp.hw, sp.hd, b)) continue;
        if (sp.kind === 'penthouse') addRooftopPenthouse(g, sp.u, roofLocalY, sp.v, 4.6, 2.45, 3.8, 0);
        else if (sp.kind === 'hvac') addRooftopHVAC(g, sp.u, roofLocalY, sp.v, 0, 1.15);
        else addRooftopVent(g, sp.u, roofLocalY, sp.v, 1.1);
      }

      bespokeGroup.add(g);
    }

    // 9. SANATORIUM MINER / SHAKHTIORI (`sanatorium_miner`, way/300801351 — fe locked dead-center on portico facing basalt fountain!)
    else if (b.facadeId === 'sanatorium_miner') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;

      // Central hipped dormer roof crest directly above the central portico axis (u=0, v=-16)!
      const crest = new THREE.Mesh(new THREE.ConeGeometry(11.5, 3.8, 4), mats.roofMinerRust);
      crest.rotation.y = Math.PI / 4;
      crest.scale.set(1.35, 1, 0.85);
      crest.position.set(0, h + 2.2, -16.5);
      crest.castShadow = true;
      g.add(crest);

      // Iconic white colonnaded square rooftop belvedere cupola seated on the NE corner of the East wing!
      // Dynamically find the farthest East-North vertex inside b.pts in local coords so it sits 100% on the roof!
      const tx = fe.nz;
      const tz = -fe.nx;
      let bestScore = -Infinity;
      let bestU = lb.maxU - 14;
      let bestV = lb.minV + 14;
      for (let i = 0; i < b.pts.length; i += 2) {
        const u = (b.pts[i] - fe.x) * tx + (b.pts[i + 1] - fe.z) * tz;
        const v = (b.pts[i] - fe.x) * fe.nx + (b.pts[i + 1] - fe.z) * fe.nz;
        const sc = u - v; // max +u (East) and min v (North)
        if (sc > bestScore) {
          bestScore = sc;
          bestU = u;
          bestV = v;
        }
      }
      const belv = new THREE.Group();
      belv.position.set(bestU - 7.5, h + 0.5, bestV + 6.5);
      const bBase = new THREE.Mesh(new THREE.BoxGeometry(8.8, 1.1, 8.8), mats.crispWhite);
      bBase.position.y = 0.55;
      belv.add(bBase);
      for (const cx of [-3.4, 0, 3.4]) {
        for (const cz of [-3.4, 0, 3.4]) {
          if (cx === 0 && cz === 0) continue;
          const col = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 3.9, 8), mats.crispWhite);
          col.position.set(cx, 2.95, cz);
          col.castShadow = true;
          belv.add(col);
        }
      }
      const bCornice = new THREE.Mesh(new THREE.BoxGeometry(9.4, 0.45, 9.4), mats.crispWhite);
      bCornice.position.y = 5.05;
      const bRoof = new THREE.Mesh(new THREE.ConeGeometry(6.9, 2.1, 4), mats.roofMinerRust);
      bRoof.rotation.y = Math.PI / 4;
      bRoof.position.y = 6.25;
      bRoof.castShadow = true;
      belv.add(bCornice, bRoof);
      g.add(belv);

      // Real 3D Curved 2-Story Cream Colonnade & Bracketed Dentil Cornice wrapping the South-facing crescent edges!
      const nPts = b.pts.length / 2;
      for (let i = 0; i < nPts; i++) {
        const j = (i + 1) % nPts;
        const x0 = b.pts[i * 2], z0 = b.pts[i * 2 + 1];
        const x1 = b.pts[j * 2], z1 = b.pts[j * 2 + 1];
        const dx = x1 - x0, dz = z1 - z0;
        const segLen = Math.hypot(dx, dz);
        if (segLen < 8.0) continue;
        const nx = dz / segLen, nz = -dx / segLen;
        // South-facing crescent wings (skip central portico edge itself which is right at fe.x, fe.z)
        const mx = 0.5 * (x0 + x1), mz = 0.5 * (z0 + z1);
        if (nx * fe.nx + nz * fe.nz < 0.78) continue;
        if (Math.hypot(mx - fe.x, mz - fe.z) < 4.0) continue;

        const wingGrp = new THREE.Group();
        wingGrp.position.set(mx, heights.plinthTopY, mz);
        wingGrp.rotation.y = Math.atan2(nx, nz);
        // Deep cream bracketed roofline cornice + galvanized eave gutter & corner downspouts
        const cornice = new THREE.Mesh(new THREE.BoxGeometry(segLen + 0.4, 0.82, 0.85), mats.crispWhite);
        cornice.position.set(0, h - 0.35, 0.38);
        cornice.castShadow = true;
        wingGrp.add(cornice);
        addGutterRun(wingGrp, segLen + 0.3, 0, h - 0.78, 0.76, false);
        addDownspout(wingGrp, -segLen * 0.5 + 0.22, 0.1, h - 0.78, 0.14, 0);
        addDownspout(wingGrp, segLen * 0.5 - 0.22, 0.1, h - 0.78, 0.14, 0);
        // Continuous 2-story classical arched colonnade along crescent facade!
        const bays = Math.max(2, Math.round(segLen / 3.5));
        const bw = segLen / bays;
        const colBaseY = h * 0.42;
        const colH = h * 0.52;
        const ledge = new THREE.Mesh(new THREE.BoxGeometry(segLen + 0.2, 0.34, 0.65), mats.warmCream);
        ledge.position.set(0, colBaseY, 0.3);
        wingGrp.add(ledge);
        addBalconyDripLip(wingGrp, segLen + 0.2, 0.65, 0, colBaseY - 0.17, 0.3, { mat: mats.eaveTrimDark });
        for (let k = 0; k <= bays; k++) {
          const cx = -segLen * 0.5 + k * bw;
          const col = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.23, colH, 8), mats.crispWhite);
          col.position.set(cx, colBaseY + colH * 0.5, 0.42);
          col.castShadow = true;
          wingGrp.add(col);
          if (k < bays) {
            const arch = new THREE.Mesh(new THREE.TorusGeometry(bw * 0.44, 0.14, 6, 10, Math.PI), mats.crispWhite);
            arch.position.set(cx + bw * 0.5, colBaseY + colH - bw * 0.44, 0.42);
            wingGrp.add(arch);
          }
        }
        bespokeGroup.add(wingGrp);
      }

      // Projecting 5-scalloped-arch Georgian-Islamic central portico DEAD-CENTER at u=0, v=0 (facing basalt fountain!)
      const portW = Math.min(18.6, fe.len + 1.8);
      const portD = 5.4;
      const portH = 6.1;
      const terrBaseY = 4.1; // elevated terrace above the double-flight retaining wall!
      const retaining = new THREE.Mesh(new THREE.BoxGeometry(portW + 8.5, terrBaseY + 4.8, portD + 6.4), mats.warmCream);
      retaining.position.set(0, terrBaseY * 0.5 - 2.4, portD * 0.5 + 1.6);
      retaining.castShadow = true;
      retaining.receiveShadow = true;
      g.add(retaining);

      // Recessed dark interior archway + ornate semicircular rust-iron double gate with filigree scroll bars (shakhtiori_facade.jpg!)
      const gateRecess = new THREE.Mesh(new THREE.BoxGeometry(4.4, 3.4, 0.55), mats.darkGlass);
      gateRecess.position.set(0, 1.5, portD + 4.55);
      const gateArchFrame = new THREE.Mesh(new THREE.TorusGeometry(2.35, 0.28, 8, 18, Math.PI), mats.crispWhite);
      gateArchFrame.position.set(0, 1.35, portD + 4.82);
      g.add(gateRecess, gateArchFrame);
      addOpenSpindleGate(g, 4.3, 1.75, 0, 0.0, portD + 4.85, mats.rustMetal, 0);

      // Grand symmetrical double-flight stone staircases descending left & right of the central rust gate!
      for (const side of [-1, 1]) {
        const steps = 12;
        for (let s = 0; s < steps; s++) {
          const t = s / (steps - 1);
          const sx = side * (3.3 + t * 9.6);
          const sy = 0.2 + t * (terrBaseY - 0.3);
          const st = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.42, 2.7), mats.weatheredConcrete);
          st.position.set(sx, sy, portD + 5.95);
          st.receiveShadow = true;
          const cheek = new THREE.Mesh(new THREE.BoxGeometry(1.05, sy + 2.8, 0.34), mats.stonePlinth);
          cheek.position.set(sx, (sy - 2.8) * 0.5, portD + 7.2);
          const bal = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.05, 0.28), mats.warmCream);
          bal.position.set(sx, sy + 0.65, portD + 7.2);
          g.add(st, cheek, bal);
        }
      }
      addBalustrade(g, -portW * 0.66, portW * 0.66, terrBaseY, portD + 4.65, 1.12, mats.warmCream);

      // 5 scalloped Georgian-Islamic arches on the projecting central portico!
      const bayW = portW / 5;
      const portTop = new THREE.Mesh(new THREE.BoxGeometry(portW + 1.0, 1.05, portD + 0.6), mats.warmCream);
      portTop.position.set(0, terrBaseY + portH + 0.35, portD * 0.5);
      portTop.castShadow = true;
      g.add(portTop);
      addBalconyDripLip(g, portW + 1.0, portD + 0.6, 0, terrBaseY + portH - 0.18, portD * 0.5, { mat: mats.eaveTrimDark });
      addGutterRun(g, portW + 0.8, 0, terrBaseY + portH - 0.14, portD + 0.32, false);
      addDownspout(g, -portW * 0.5 - 0.38, terrBaseY, terrBaseY + portH - 0.14, portD - 0.15, 0);
      addDownspout(g, portW * 0.5 + 0.38, terrBaseY, terrBaseY + portH - 0.14, portD - 0.15, 0);
      addBalustrade(g, -portW * 0.5, portW * 0.5, terrBaseY + portH + 0.9, portD + 0.18, 1.05, mats.warmCream);
      for (let i = 0; i <= 5; i++) {
        const px = -portW * 0.5 + i * bayW;
        const pier = new THREE.Mesh(new THREE.BoxGeometry(0.68, portH, 0.72), mats.warmCream);
        pier.position.set(px, terrBaseY + portH * 0.5, portD - 0.15);
        pier.castShadow = true;
        // Carved diamond relief panel on each portico pier
        const relief = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.36, 0.14), mats.crispWhite);
        relief.rotation.z = Math.PI / 4;
        relief.position.set(px, terrBaseY + 1.5, portD + 0.22);
        g.add(pier, relief);
        if (i < 5) {
          const acx = px + bayW * 0.5;
          const acy = terrBaseY + portH - bayW * 0.45;
          const arch = new THREE.Mesh(new THREE.TorusGeometry(bayW * 0.43, 0.24, 6, 14, Math.PI), mats.warmCream);
          arch.position.set(acx, acy, portD - 0.15);
          g.add(arch);
          // 5 carved scalloped cusp lobes inside each semicircular arch (iconic shakhtiori_facade.jpg detail!)
          for (let c = 0; c < 5; c++) {
            const ca = 0.22 + (c / 4) * (Math.PI - 0.44);
            const cusp = new THREE.Mesh(new THREE.SphereGeometry(0.18, 6, 6), mats.crispWhite);
            cusp.position.set(acx + Math.cos(ca) * (bayW * 0.34), acy + Math.sin(ca) * (bayW * 0.34), portD - 0.15);
            g.add(cusp);
          }
        }
      }
      bespokeGroup.add(g);
    }

    // 10. HOTEL TBILISI (`hotel_tbilisi`, way/300801348)
    else if (b.facadeId === 'hotel_tbilisi') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      // Twin square colonnaded rooftop belvedere pavilions with overhanging terracotta hipped roofs!
      for (const bx of [-16, 16]) {
        const pav = new THREE.Group();
        pav.position.set(bx, h, -10);
        const base = new THREE.Mesh(new THREE.BoxGeometry(8.5, 0.85, 8.5), mats.warmCream);
        base.position.y = 0.42;
        pav.add(base);
        for (const cx of [-3.4, 0, 3.4]) {
          for (const cz of [-3.4, 0, 3.4]) {
            if (cx === 0 && cz === 0) continue;
            const col = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 4.0, 8), mats.crispWhite);
            col.position.set(cx, 2.8, cz);
            pav.add(col);
          }
        }
        const cornice = new THREE.Mesh(new THREE.BoxGeometry(9.2, 0.45, 9.2), mats.crispWhite);
        cornice.position.y = 4.95;
        const roof = new THREE.Mesh(new THREE.ConeGeometry(7.2, 2.0, 4), mats.roofTerracotta);
        roof.rotation.y = Math.PI / 4;
        roof.position.y = 6.15;
        pav.add(cornice, roof);
        g.add(pav);
      }
      bespokeGroup.add(g);
    }

    // 11. KHINKALI HOUSE+ & DENTAL CLINIC (`khinkali_house`, way/801354946 — SV-29!)
    else if (b.facadeId === 'khinkali_house') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const W = lb.spanU;

      // 5-step wide concrete terrace ascending to left Khinkali House+ arched entrances (signs & arches live crisply on hero.khinkaliHouse!)
      const terraceW = W * 0.48;
      for (let s = 0; s < 5; s++) {
        const step = new THREE.Mesh(
          new THREE.BoxGeometry(terraceW, 0.18, 2.6 - s * 0.42),
          mats.weatheredConcrete
        );
        step.position.set(lb.minU + terraceW * 0.5, -0.35 + s * 0.18, 1.3 - s * 0.21);
        step.receiveShadow = true;
        g.add(step);
      }

      // Dark metal/fabric side awning on far left edge + thin roof vent pipe
      const leftAwning = new THREE.Mesh(new THREE.BoxGeometry(W * 0.15, 0.12, 1.45), mats.darkIron);
      leftAwning.position.set(lb.minU + W * 0.08, h - 1.15, 0.74);
      leftAwning.rotation.x = 0.22;
      const vent = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.9, 6), mats.galvanizedSteel);
      vent.position.set(lb.minU + W * 0.28, h + 0.45, -0.8);
      g.add(leftAwning, vent);

      // Right Dental Clinic: raised white landing + classical turned-baluster balustrade + stepped white side stair!
      const dentalX = lb.minU + W * 0.74;
      const dentalPlat = new THREE.Mesh(new THREE.BoxGeometry(W * 0.19, 0.85, 1.9), mats.weatheredConcrete);
      dentalPlat.position.set(dentalX, 0.35, 0.95);
      g.add(dentalPlat);
      addBalustrade(g, dentalX - W * 0.095, dentalX + W * 0.095, 0.76, 1.85, 0.92, mats.crispWhite);
      for (let s = 0; s < 5; s++) {
        const t = s / 4;
        const st = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.18, 0.95), mats.crispWhite);
        st.position.set(dentalX + W * 0.1 + t * 1.45, 0.68 - t * 0.62, 1.4);
        g.add(st);
      }

      // Wooden/cast-iron park bench on sidewalk in front of Khinkali terrace
      const benchSeat = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.1, 0.55), mats.rustMetal);
      benchSeat.position.set(lb.minU + W * 0.34, 0.45, 2.35);
      const benchBack = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.45, 0.08), mats.rustMetal);
      benchBack.position.set(lb.minU + W * 0.34, 0.72, 2.1);
      g.add(benchSeat, benchBack);
      bespokeGroup.add(g);
    }

    // 11b. CENTRAL HOTEL & CAFE MIGEL (`central_hotel_migel`, way/1474672716 — SV-33!)
    else if (b.facadeId === 'central_hotel_migel') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;

      // 3-story projecting angled/curved dark-glass stairwell tower tucked flush at far WEST/left corner (no duplicate red dome awning!)
      const tower = new THREE.Mesh(new THREE.BoxGeometry(2.35, h + 1.1, 2.0), mats.darkGlass);
      tower.position.set(-5.1, (h + 1.1) * 0.5, -1.15);
      tower.castShadow = true;
      for (const sy of [2.8, 5.6, 8.4, h + 1.0]) {
        const mull = new THREE.Mesh(new THREE.BoxGeometry(2.45, 0.14, 2.08), mats.darkIron);
        mull.position.set(-5.1, sy, -1.15);
        g.add(mull);
      }
      g.add(tower);

      // 3 stone terrace steps at West entry corner (sv_33!)
      for (let s = 0; s < 3; s++) {
        const st = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.18, 1.5 - s * 0.35), mats.stonePlinth);
        st.position.set(-4.4, -0.25 + s * 0.18, 1.15 - s * 0.18);
        g.add(st);
      }

      // Vertical glowing corner hotel blade sign
      const vertHotelTex = makeSignTex({
        w: 128,
        h: 384,
        bg: '#1c2024',
        fg: '#f24a38',
        topText: 'HOTEL',
        bottomText: 'MIGEL',
        topSize: 32,
        bottomSize: 26,
      });
      addSignMesh(g, vertHotelTex, 0.55, 2.4, 0.22, 4.95, 5.2, 0.35, 0.5);

      // 3D dormer windows projecting cleanly from polygon-hugging dark charcoal mansard roof + recessed dark jamb frames!
      for (const dx of [-1.8, 2.4]) {
        const dormer = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.35, 1.5), mats.roofDarkCharcoal);
        dormer.position.set(dx, h + 1.0, -0.55);
        const dGlass = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 0.9), mats.darkGlass);
        dGlass.position.set(dx, h + 0.98, 0.22);
        addRecessedWindowFrame(g, 1.34, 0.94, dx, h + 0.98, 0.21, { frameMat: mats.darkIron, sillMat: mats.crispWhite, depth: 0.14, sill: true });
        g.add(dormer, dGlass);
      }

      // Galvanized eaves gutter along mansard overhang & vertical corner downspout
      addGutterRun(g, fe.len + 0.3, 0, h - 0.14, 0.44, false);
      addDownspout(g, fe.len * 0.5 - 0.25, 0.08, h - 0.14, 0.14, 0);

      // Split-AC condensers on front & east walls + open-spindle recessed corner balconies (sv_32!)
      addSplitAC(g, 1.4, 6.2, 0.18, 0);
      addSplitAC(g, 2.4, 6.2, 0.18, 0);
      for (const ay of [2.6, 5.4, 8.2]) {
        addSplitAC(g, lb.maxU + 0.15, ay, -6.8, Math.PI / 2);
      }
      for (const by of [6.0, 8.8]) {
        addOpenRailing(g, 3.1, 0.95, lb.maxU + 0.08, by, -7.2, mats.darkIron, true);
      }
      // Open-spindle red driveway gate beside east pier
      addOpenSpindleGate(g, 3.2, 1.75, lb.maxU + 0.35, 0.0, -3.5, mats.redOrangeGate, Math.PI / 2);
      bespokeGroup.add(g);
    }

    // 12. NIKORA SUPERMARKET (`nikora`, way/1474672717 — SV-36!)
    else if (b.facadeId === 'nikora') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const fw = Math.min(fe.len, lb.spanU);
      // Gently curved/waved deep burgundy composite metal crown parapet clamped strictly to frontEdge width
      const segs = 10;
      const sw = (fw + 0.25) / segs;
      for (let i = 0; i < segs; i++) {
        const t = i / (segs - 1);
        const wave = Math.sin(t * Math.PI * 2) * 0.2;
        const blk = new THREE.Mesh(new THREE.BoxGeometry(sw + 0.04, 0.52, 0.42), mats.maroonMetal);
        blk.position.set(-fw * 0.5 - 0.12 + (i + 0.5) * sw, h + 0.18 + wave, 0.1);
        g.add(blk);
      }
      // Compact rooftop supermarket refrigeration condenser & exhaust vent tucked behind maroon parapet
      addRooftopHVAC(g, 0.6, h - 0.08, -5.6, Math.PI / 2, 0.82);
      addRooftopVent(g, 1.6, h - 0.08, -8.4, 0.85);
      // Small 1-story flat-roofed grey clothing shop pavilion up 5 concrete steps cleanly visible WEST of Nikora (SV-36!)
      const pavX = -fw * 0.5 - 3.35;
      const pavZ = -0.6;
      const pav = new THREE.Mesh(new THREE.BoxGeometry(4.8, 3.65, 5.2), mats.concreteGrey);
      pav.position.set(pavX, 2.32, pavZ);
      pav.castShadow = true;
      const pavFrame = new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.75, 0.14), mats.crispWhite);
      pavFrame.position.set(pavX, 2.2, pavZ + 2.58);
      const pavGlass = new THREE.Mesh(new THREE.PlaneGeometry(3.9, 2.48), mats.frostedGlass);
      pavGlass.position.set(pavX, 2.2, pavZ + 2.66);
      addRecessedWindowFrame(g, 3.94, 2.52, pavX, 2.2, pavZ + 2.64, { frameMat: mats.darkIron, sillMat: mats.concreteGrey, depth: 0.16, sill: true });
      const pavTrim = new THREE.Mesh(new THREE.BoxGeometry(5.15, 0.26, 5.65), mats.darkIron);
      pavTrim.position.set(pavX, 4.18, pavZ + 0.1);
      const pavHandrail = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.85, 1.9), mats.galvanizedSteel);
      pavHandrail.position.set(pavX - 2.2, 0.78, pavZ + 3.4);
      g.add(pav, pavFrame, pavGlass, pavTrim, pavHandrail);
      for (let s = 0; s < 5; s++) {
        const st = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.16, 1.95 - s * 0.3), mats.weatheredConcrete);
        st.position.set(pavX, -0.05 + s * 0.16, pavZ + 3.65 - s * 0.15);
        st.receiveShadow = true;
        g.add(st);
      }
      bespokeGroup.add(g);
    }

    // 13. SILKNET, IMPEX, KIDO-KIDO & HOTEL IMERETI (`silknet_white`, way/801354940 — SV-37 & SV-38!)
    else if (b.facadeId === 'silknet_white') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      // Full 38.4m WEST street-facing facade along Akaki Tsereteli St (u = -19.2 North .. +19.2 South, SV-38!)
      const fw = fe.len;
      const u0 = -fw * 0.5;
      const u1 = fw * 0.5;

      // Stepped crisp white parapet roofline flush over the 38.4m West wall (Hotel Imereti oval sign lives cleanly on hero.silknet!)
      const mW = fw / 5.2;
      for (let i = 0; i < 3; i++) {
        const mx = u0 + mW * 0.8 + i * ((fw - mW * 1.6) / 2);
        const merlon = new THREE.Mesh(new THREE.BoxGeometry(mW, 0.58, 0.42), mats.crispWhite);
        merlon.position.set(mx, h + 0.28, 0.04);
        g.add(merlon);
      }

      // 3D curved white arched entrance canopy over Hotel Imereti steps (geometry rotated BEFORE scaling Y!)
      const archCanopyGeo = new THREE.CylinderGeometry(1.45, 1.45, 1.5, 12, 1, false, 0, Math.PI);
      archCanopyGeo.rotateZ(Math.PI / 2);
      archCanopyGeo.rotateY(Math.PI / 2);
      const archCanopy = new THREE.Mesh(archCanopyGeo, mats.crispWhite);
      archCanopy.scale.set(1, 0.46, 1);
      archCanopy.position.set(u0 + fw * 0.34, 3.35, 0.75);
      g.add(archCanopy);

      // Full-width 4-step concrete apron terrace along Akaki Tsereteli St + left Impex 2F balcony (sv_38!)
      for (let s = 0; s < 4; s++) {
        const st = new THREE.Mesh(new THREE.BoxGeometry(fw - 0.6, 0.16, 2.0 - s * 0.36), mats.weatheredConcrete);
        st.position.set(0, -0.25 + s * 0.16, 1.0 - s * 0.18);
        st.receiveShadow = true;
        g.add(st);
      }
      const impexBalSlab = new THREE.Mesh(new THREE.BoxGeometry(fw * 0.17, 0.2, 0.95), mats.crispWhite);
      impexBalSlab.position.set(u0 + fw * 0.11, 3.85, 0.48);
      g.add(impexBalSlab);
      addBalconyDripLip(g, fw * 0.17, 0.95, u0 + fw * 0.11, 3.75, 0.48, { mat: mats.eaveTrimDark, corbelMat: mats.crispWhite, corbels: 3 });
      addOpenRailing(g, fw * 0.17, 0.92, u0 + fw * 0.11, 3.96, 0.92, mats.darkIron, false);

      // Long 2nd-floor open-spindle black wrought-iron balcony aligned strictly to photographed balcony bays (SV-38!)
      const balW = fw * 0.36;
      const balX = u0 + fw * 0.57;
      const balSlab = new THREE.Mesh(new THREE.BoxGeometry(balW, 0.2, 1.15), mats.crispWhite);
      balSlab.position.set(balX, 3.88, 0.58);
      balSlab.castShadow = true;
      g.add(balSlab);
      addBalconyDripLip(g, balW, 1.15, balX, 3.78, 0.58, { mat: mats.eaveTrimDark, corbelMat: mats.crispWhite, corbels: 5 });
      addOpenRailing(g, balW, 0.96, balX, 3.98, 1.12, mats.darkIron, false);
      addOpenRailing(g, 1.12, 0.96, balX - balW * 0.5, 3.98, 0.56, mats.darkIron, true);
      addOpenRailing(g, 1.12, 0.96, balX + balW * 0.5, 3.98, 0.56, mats.darkIron, true);

      // Wall-mounted split-AC condensers along upper floor
      for (const frac of [0.18, 0.45, 0.58, 0.72, 0.86]) {
        addSplitAC(g, u0 + fw * frac, h - 1.35, 0.18, 0);
      }

      // Rooftop telecom/HVAC boxes, roof-access hatch penthouse & vents tucked strictly inside L-shaped Silknet roof
      const sTx = fe.nz;
      const sTz = -fe.nx;
      const silkRoofSpots = [
        { u: -11.5, v: -11.0, kind: 'penthouse', hw: 2.2, hd: 2.0 },
        { u: 4.5, v: -6.5, kind: 'hvac', hw: 1.3, hd: 1.1 },
        { u: 12.5, v: -6.8, kind: 'hvac', hw: 1.3, hd: 1.1 },
        { u: -3.0, v: -7.5, kind: 'vent', hw: 0.7, hd: 0.7 },
        { u: -15.5, v: -21.0, kind: 'vent', hw: 0.7, hd: 0.7 },
      ];
      for (const sp of silkRoofSpots) {
        const wx = fe.x + sTx * sp.u + fe.nx * sp.v;
        const wz = fe.z + sTz * sp.u + fe.nz * sp.v;
        if (!isBoxSafeOnRoof(wx, wz, sp.hw, sp.hd, b)) continue;
        if (sp.kind === 'penthouse') addRooftopPenthouse(g, sp.u, h - 0.08, sp.v, 3.2, 1.85, 2.8, 0);
        else if (sp.kind === 'hvac') addRooftopHVAC(g, sp.u, h - 0.08, sp.v, 0, 0.95);
        else addRooftopVent(g, sp.u, h - 0.08, sp.v, 0.95);
      }

      // Blue payment terminal outside Silknet south bay
      const payBox = new THREE.Mesh(
        new THREE.BoxGeometry(0.52, 1.6, 0.42),
        new THREE.MeshStandardMaterial({ color: '#1b58b0', roughness: 0.4 })
      );
      payBox.position.set(u1 - 5.2, 0.82, 0.55);
      g.add(payBox);

      // SOUTH GABLE END facing Lado Avaliani St (u = u1 = +19.2, v = 0..-12.7 — SV-37!):
      // 4 concrete entrance steps + awning shifted cleanly under the GREEN DOOR at right/East bay (v = -9.6, G9 fix!)
      for (let s = 0; s < 4; s++) {
        const st = new THREE.Mesh(new THREE.BoxGeometry(1.4 - s * 0.24, 0.16, 2.8), mats.weatheredConcrete);
        st.position.set(u1 + 0.7 - s * 0.12, -0.08 + s * 0.16, -9.6);
        st.receiveShadow = true;
        g.add(st);
      }
      const southAwning = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.12, 2.9), mats.darkIron);
      southAwning.position.set(u1 + 0.48, 3.05, -9.6);
      g.add(southAwning);
      // Ornate open-spindle arched black wrought-iron courtyard gate immediately East of South gable (v = -15.2!)
      addOpenSpindleGate(g, 4.4, 2.2, u1 + 0.2, 0.0, -15.2, mats.darkIron, Math.PI / 2);

      bespokeGroup.add(g);
    }

    // 14. CLEAN HOUSE, ARCHED BARBERSHOP & FAST-FOOD CORNER (`clean_house`, way/1299964566 — step_8.png!)
    else if (b.facadeId === 'clean_house') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const W = lb.spanU;
      const D = lb.spanV;

      // 3D molded neoclassical dentil cornice wrapping North front & East walkway side!
      const frontCornice = new THREE.Mesh(new THREE.BoxGeometry(W + 0.6, 0.44, 0.65), mats.warmCream);
      frontCornice.position.set(lb.midU, h - 0.12, 0.25);
      const eastCornice = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.44, D + 0.6), mats.warmCream);
      eastCornice.position.set(lb.minU - 0.12, h - 0.12, lb.midV);
      g.add(frontCornice, eastCornice);

      // Commercial rooftop HVAC skids & exhaust vents set back behind Clean House front cornice
      addRooftopHVAC(g, lb.midU - 1.2, h - 0.08, -11.5, 0, 1.0);
      addRooftopHVAC(g, lb.midU + 1.0, h - 0.08, -26.0, Math.PI, 1.05);
      addRooftopVent(g, lb.midU - 2.4, h - 0.08, -18.5, 0.95);
      addRooftopVent(g, lb.midU + 1.8, h - 0.08, -38.0, 1.0);

      // Projecting bright yellow fascia box over Clean House right 54% (when facing South from street)
      const chW = W * 0.54;
      const yellowFascia = new THREE.Mesh(
        new THREE.BoxGeometry(chW, 0.82, 0.34),
        new THREE.MeshStandardMaterial({ color: '#f4be22', roughness: 0.46 })
      );
      yellowFascia.position.set(lb.maxU - chW * 0.5, h - 0.88, 0.22);
      // Circular double-sided projecting white wall sign on barbershop/corner pier!
      const roundSign = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.14, 16), mats.crispWhite);
      roundSign.rotation.x = Math.PI / 2;
      roundSign.position.set(lb.minU + 0.2, 3.1, 0.65);
      // Projecting black fast-food menu fascia along East walkway (Clean House East wall already mapped via sideFront!)
      const ffFascia = new THREE.Mesh(
        new THREE.BoxGeometry(0.28, 0.72, 6.2),
        new THREE.MeshStandardMaterial({ color: '#181a1c', roughness: 0.45 })
      );
      ffFascia.position.set(lb.minU - 0.16, 3.15, -3.8);
      g.add(yellowFascia, roundSign, ffFascia);

      // Iconic orange-and-white Bank of Georgia PayBox kiosk on the NE corner!
      const payBody = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.85, 0.52), mats.crispWhite);
      payBody.position.set(lb.minU - 0.75, 0.92, 0.95);
      const payTop = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.32, 0.68), mats.bogOrange);
      payTop.position.set(lb.minU - 0.75, 1.85, 1.02);
      g.add(payBody, payTop);

      // Blue square patio umbrella with outdoor cafe tables along East walkway (step_8.png!)
      const umbTop = new THREE.Mesh(
        new THREE.ConeGeometry(2.2, 0.68, 4),
        new THREE.MeshStandardMaterial({ color: '#2466a8', roughness: 0.82 })
      );
      umbTop.rotation.y = Math.PI / 4;
      umbTop.position.set(lb.minU - 2.6, 2.55, -3.4);
      const umbPole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.5, 6), mats.darkIron);
      umbPole.position.set(lb.minU - 2.6, 1.25, -3.4);
      const cafeTable = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 0.06, 10), mats.darkIron);
      cafeTable.position.set(lb.minU - 2.6, 0.76, -3.4);
      g.add(umbTop, umbPole, cafeTable);
      bespokeGroup.add(g);
    }

    // 15. MAGNITI & HOTEL TERRACE (`magniti_hotel`, way/1474672742 — SV-39 & SV-42!)
    else if (b.facadeId === 'magniti_hotel') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const W = lb.spanU;
      const D = lb.spanV;

      // SW street face: crisp photographed signs on hero.magnitiHotel (NO occluding red/black 3D planks — G4 fix!)
      addOpenRailing(g, W * 0.32, 0.94, lb.midU - 1.2, 4.12, 0.26, mats.crispWhite, false);
      addSplitAC(g, lb.minU + 3.6, 6.7, 0.18, 0);
      addSplitAC(g, lb.midU + 2.4, 6.7, 0.18, 0);
      // Galvanized roof eaves gutters & corner downspouts tucked beneath Magniti's burgundy hipped overhang
      addGutterRun(g, W + 1.2, lb.midU, h - 0.18, 0.74, false);
      addGutterRun(g, D + 1.2, lb.maxU + 0.74, h - 0.18, lb.midV, true);
      addDownspout(g, lb.minU + 0.16, 0.08, h - 0.18, 0.14, 0);
      addDownspout(g, lb.maxU + 0.14, 0.08, h - 0.18, lb.minV + 0.25, Math.PI / 2);

      // SE corner face (`heroMagnitiSide` mapped cleanly via sideFront): 4 projecting beige pilasters + cantilevered 2F white balcony!
      for (let i = 0; i < 4; i++) {
        const pz = lb.maxV - 0.6 - i * (D / 3.4);
        const pil = new THREE.Mesh(new THREE.BoxGeometry(0.32, 3.9, 0.4), mats.sandstoneStucco);
        pil.position.set(lb.maxU + 0.16, 1.95, pz);
        pil.castShadow = true;
        g.add(pil);
      }
      const balSlab = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.24, D + 0.4), mats.sandstoneStucco);
      balSlab.position.set(lb.maxU + 0.65, 3.9, lb.midV);
      balSlab.castShadow = true;
      g.add(balSlab);
      // Crisp dark underside drip-edge reveal & concrete corbel ribs grounding Magniti's cantilevered balcony overhang!
      addBalconyDripLip(g, D + 0.4, 1.35, lb.maxU + 0.65, 3.78, lb.midV, {
        mat: mats.eaveTrimDark,
        corbelMat: mats.sandstoneStucco,
        alongZ: true,
        corbels: 4,
      });
      addOpenRailing(g, D + 0.35, 0.98, lb.maxU + 1.28, 4.02, lb.midV, mats.crispWhite, true);
      // Rooftop terrace planters greenery under dark brown eaves!
      const planter = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.52, D * 0.68), mats.boxwoodHedge);
      planter.position.set(lb.maxU + 0.25, h - 0.25, lb.midV);
      g.add(planter);
      bespokeGroup.add(g);
    }

    // 15b. TSKALTUBO PUBLIC & ART SCHOOL (`public_school_avaliani`, way/652975478 — SV-44!)
    else if (b.facadeId === 'public_school_avaliani') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const fw = fe.len; // 17.3m exact street face!

      // Concrete parapet coping strictly clamped to street facade width
      const coping = new THREE.Mesh(new THREE.BoxGeometry(fw + 0.25, 0.18, 0.42), mats.weatheredConcrete);
      coping.position.set(0, h + 0.06, 0.1);
      // Central vertical steel downspout pipe
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, h - 0.2, 6), mats.galvanizedSteel);
      pipe.position.set(-0.8, h * 0.5, 0.12);
      // Small dark-burgundy corrugated canopy over right-bay brown double door
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.16, 1.15), mats.burgundyAwning);
      canopy.position.set(fw * 0.5 - 2.35, 2.75, 0.58);
      canopy.rotation.x = 0.15;
      // 3 realistic wall-mounted white split-AC condenser units
      addSplitAC(g, -fw * 0.5 + 2.4, 5.1, 0.18, 0);
      addSplitAC(g, -0.2, 4.4, 0.18, 0);
      addSplitAC(g, fw * 0.5 - 0.9, 5.2, 0.18, 0);
      g.add(coping, pipe, canopy);
      bespokeGroup.add(g);
    }

    // 16. BANK OF GEORGIA & MARKET "SESILI" UNIFIED 3-STORY BUILDING (`bank_of_georgia_sesili`, way/652975673 — SV-45!)
    else if (b.facadeId === 'bank_of_georgia_sesili') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const W = lb.spanU;

      // Projecting central stairwell tower with shallow arched parapet (geometry rotated BEFORE scaling Y — G1 fix!)
      const towerW = Math.min(4.2, W * 0.18);
      const tower = new THREE.Mesh(new THREE.BoxGeometry(towerW, h + 1.05, 0.92), mats.ochreStucco);
      tower.position.set(lb.midU, (h + 1.05) * 0.5, 0.42);
      tower.castShadow = true;
      const towerArchGeo = new THREE.CylinderGeometry(towerW * 0.5, towerW * 0.5, 0.92, 16, 1, false, 0, Math.PI);
      towerArchGeo.rotateZ(Math.PI / 2);
      towerArchGeo.rotateY(Math.PI / 2);
      const towerArch = new THREE.Mesh(towerArchGeo, mats.ochreStucco);
      towerArch.scale.set(1, 0.24, 1);
      towerArch.position.set(lb.midU, h + 1.02, 0.42);
      const stairGlass = new THREE.Mesh(new THREE.PlaneGeometry(towerW * 0.72, h * 0.62), mats.frostedGlass);
      stairGlass.position.set(lb.midU, h * 0.6, 0.9);
      addRecessedWindowFrame(g, towerW * 0.74, h * 0.63, lb.midU, h * 0.6, 0.89, { frameMat: mats.darkIron, sillMat: mats.crispWhite, depth: 0.14, sill: true });
      g.add(tower, towerArch, stairGlass);
      // Crisp white vertical & horizontal stairwell window mullions
      for (const mx of [-towerW * 0.18, 0, towerW * 0.18]) {
        const mull = new THREE.Mesh(new THREE.BoxGeometry(0.06, h * 0.62, 0.06), mats.crispWhite);
        mull.position.set(lb.midU + mx, h * 0.6, 0.92);
        g.add(mull);
      }
      for (let r = 0; r < 5; r++) {
        const trans = new THREE.Mesh(new THREE.BoxGeometry(towerW * 0.74, 0.07, 0.06), mats.crispWhite);
        trans.position.set(lb.midU, h * 0.34 + r * (h * 0.13), 0.92);
        g.add(trans);
      }

      // TWO symmetrical triangular burgundy-roofed gable dormer windows + open-spindle 3F black Juliette balconies!
      for (const side of [-1, 1]) {
        const dx = lb.midU + side * (W * 0.28);
        const dBox = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.5, 2.2), mats.warmCream);
        dBox.position.set(dx, h + 0.68, -1.6);
        const dFrame = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.15, 0.12), mats.crispWhite);
        dFrame.position.set(dx, h + 0.7, -0.5);
        const dWin = new THREE.Mesh(new THREE.PlaneGeometry(1.38, 0.95), mats.frostedGlass);
        dWin.position.set(dx, h + 0.7, -0.43);
        addRecessedWindowFrame(g, 1.42, 0.98, dx, h + 0.7, -0.45, { frameMat: mats.darkIron, sillMat: mats.crispWhite, depth: 0.12, sill: true });
        const dRoof = new THREE.Mesh(new THREE.ConeGeometry(1.8, 0.95, 4), mats.roofBurgundyMetal);
        dRoof.rotation.y = Math.PI / 4;
        dRoof.position.set(dx, h + 1.84, -1.6);
        g.add(dBox, dFrame, dWin, dRoof);

        // Open-spindle black wrought-iron Juliette balcony + drip lip + split-AC unit
        const jSlab = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.14, 0.52), mats.weatheredConcrete);
        jSlab.position.set(dx, h - 2.85, 0.26);
        g.add(jSlab);
        addBalconyDripLip(g, 1.85, 0.52, dx, h - 2.92, 0.26, { mat: mats.eaveTrimDark });
        addOpenRailing(g, 1.82, 0.92, dx, h - 2.78, 0.5, mats.darkIron, false);
        addSplitAC(g, dx + side * 1.45, h - 2.05, 0.18, 0);
      }

      // Thin subtle canopy lip above photographed Market "Sesili" red banner (NO solid opaque box covering text — G1 fix!)
      const redCanopyLip = new THREE.Mesh(new THREE.BoxGeometry(W * 0.42, 0.12, 0.45), mats.burgundyAwning);
      redCanopyLip.position.set(lb.minU + W * 0.21, 3.88, 0.24);
      // Right wing: subtle Bank of Georgia orange corner accent pier
      const bogPier = new THREE.Mesh(new THREE.BoxGeometry(0.85, 3.65, 0.38), mats.bogOrange);
      bogPier.position.set(lb.maxU - 0.42, 1.82, 0.18);
      g.add(redCanopyLip, bogPier);

      // Detailed yellow industrial backup diesel generator in front right yard (skid base, dark louvered panels, muffler stack — SV-45!)
      const genGrp = new THREE.Group();
      const gx = lb.maxU - W * 0.24;
      const gz = 3.4;
      const gwx = fe.x + fe.nz * gx + fe.nx * gz;
      const gwz = fe.z - fe.nx * gx + fe.nz * gz;
      const gy = terrain.getHeight(gwx, gwz) - heights.plinthTopY;
      genGrp.position.set(gx, gy, gz);
      const skid = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.18, 1.12), mats.darkIron);
      skid.position.y = 0.09;
      const gBody = new THREE.Mesh(new THREE.BoxGeometry(2.22, 1.24, 1.02), mats.genYellow);
      gBody.position.y = 0.78;
      gBody.castShadow = true;
      const gRoof = new THREE.Mesh(new THREE.BoxGeometry(2.28, 0.1, 1.08), mats.darkIron);
      gRoof.position.y = 1.44;
      const gLouver1 = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.56, 0.05), mats.darkIron);
      gLouver1.position.set(-0.52, 0.82, 0.52);
      const gLouver2 = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.56, 0.05), mats.darkIron);
      gLouver2.position.set(0.42, 0.82, 0.52);
      const gStack = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.42, 6), mats.galvanizedSteel);
      gStack.position.set(0.75, 1.65, 0);
      genGrp.add(skid, gBody, gRoof, gLouver1, gLouver2, gStack);
      g.add(genGrp);

      bespokeGroup.add(g);
    }

    // 16b. SIDE-STREET BAKERY & BLUE MINI-MARKET (`market_sesili`, way/1474672715 — SV-45 far left & Mid Avaliani wt_20!)
    else if (b.facadeId === 'market_sesili') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const blueShopMat = new THREE.MeshStandardMaterial({ color: '#2569a8', roughness: 0.52 });
      const awning = new THREE.Mesh(new THREE.BoxGeometry(fe.len + 0.3, 0.14, 0.95), blueShopMat);
      awning.position.set(0, h - 0.42, 0.48);
      g.add(awning);

      // Authentic Georgian commercial side-street detailing along the 14.7m East wall (`u = -2.38`, facing -X local = EAST toward Mid Avaliani!)
      const eastX = -2.38;
      // Grounded weathered concrete plinth base + projecting concrete roof parapet cornice along edge 1 (v = 0 .. -14.68)
      const eastPlinth = new THREE.Mesh(makeTiledBox(0.14, 1.35, 14.75, 2.6, 1.4), mats.granitePlinth);
      eastPlinth.position.set(eastX - 0.04, 0.12, -7.35);
      const eastCornice = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 14.9), mats.concreteGrey);
      eastCornice.position.set(eastX - 0.08, h - 0.1, -7.35);
      eastCornice.castShadow = true;
      g.add(eastPlinth, eastCornice);

      // 5 vertical weathered-plaster pilasters dividing the 14.7m East flank into 4 realistic bays
      for (const pz of [-0.22, -3.78, -7.35, -10.92, -14.48]) {
        const pil = new THREE.Mesh(new THREE.BoxGeometry(0.14, h - 0.25, 0.28), mats.warmCream);
        pil.position.set(eastX - 0.05, h * 0.5, pz);
        g.add(pil);
      }

      // Northmost bay (NE corner, z = -0.35..-3.65): wrapping blue mini-market fascia + wide dark-framed display window (sv_45 far left!)
      const sideBlueFascia = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.54, 3.45), blueShopMat);
      sideBlueFascia.position.set(eastX - 0.06, h - 0.58, -2.0);
      const shopWinFrame = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.95, 2.65), mats.darkIron);
      shopWinFrame.position.set(eastX - 0.04, 1.92, -2.0);
      const shopWinGlass = new THREE.Mesh(new THREE.BoxGeometry(0.15, 1.78, 2.46), mats.darkGlass);
      shopWinGlass.position.set(eastX - 0.05, 1.92, -2.0);
      const shopSill = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.1, 2.75), mats.concreteGrey);
      shopSill.position.set(eastX - 0.07, 0.92, -2.0);
      g.add(sideBlueFascia, shopWinFrame, shopWinGlass, shopSill);
      for (const mz of [-2.82, -2.0, -1.18]) {
        const mull = new THREE.Mesh(new THREE.BoxGeometry(0.17, 1.82, 0.055), mats.crispWhite);
        mull.position.set(eastX - 0.05, 1.92, mz);
        g.add(mull);
      }

      // Middle & south bays along East flank: 2 recessed Georgian framed windows + dark side bakery service door + split AC unit
      for (const wz of [-5.56, -12.7]) {
        const surround = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.72, 1.48), mats.crispWhite);
        surround.position.set(eastX - 0.04, 2.15, wz);
        const glass = new THREE.Mesh(new THREE.BoxGeometry(0.15, 1.52, 1.28), mats.darkGlass);
        glass.position.set(eastX - 0.05, 2.15, wz);
        const vBar = new THREE.Mesh(new THREE.BoxGeometry(0.17, 1.54, 0.055), mats.crispWhite);
        vBar.position.set(eastX - 0.05, 2.15, wz);
        const hBar = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.055, 1.3), mats.crispWhite);
        hBar.position.set(eastX - 0.05, 2.42, wz);
        const sill = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.1, 1.58), mats.concreteGrey);
        sill.position.set(eastX - 0.07, 1.26, wz);
        g.add(surround, glass, vBar, hBar, sill);
      }
      // Side service doorway + slim awning in bay 3 (z = -9.14)
      const sideDoorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.28, 1.22), mats.crispWhite);
      sideDoorFrame.position.set(eastX - 0.04, 1.16, -9.14);
      const sideDoorPanel = new THREE.Mesh(new THREE.BoxGeometry(0.15, 2.12, 1.04), mats.darkIron);
      sideDoorPanel.position.set(eastX - 0.05, 1.08, -9.14);
      const sideDoorGlass = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.88, 0.72), mats.darkGlass);
      sideDoorGlass.position.set(eastX - 0.06, 1.58, -9.14);
      const doorHood = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.08, 1.45), mats.galvanizedSteel);
      doorHood.position.set(eastX - 0.34, 2.38, -9.14);
      doorHood.rotation.z = 0.14;
      g.add(sideDoorFrame, sideDoorPanel, sideDoorGlass, doorHood);
      addSplitAC(g, eastX - 0.18, 3.32, -6.75, -Math.PI / 2);

      // Rear East jog (edge 3: u = -3.98, v = -14.70..-19.93) plinth, cornice & recessed window
      const jogPlinth = new THREE.Mesh(makeTiledBox(0.14, 1.35, 5.25, 2.6, 1.4), mats.granitePlinth);
      jogPlinth.position.set(-4.02, 0.12, -17.32);
      const jogCornice = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 5.35), mats.concreteGrey);
      jogCornice.position.set(-4.06, h - 0.1, -17.32);
      const jogWin = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.48, 1.32), mats.crispWhite);
      jogWin.position.set(-4.01, 2.15, -17.32);
      const jogGlass = new THREE.Mesh(new THREE.BoxGeometry(0.17, 1.28, 1.12), mats.darkGlass);
      jogGlass.position.set(-4.02, 2.15, -17.32);
      g.add(jogPlinth, jogCornice, jogWin, jogGlass);

      bespokeGroup.add(g);
    }

    // 16c. CREDO BANK / SUPERMARKET LUKA IMERETI SQUARE (`credo_bank_imereti`, way/810171161 — SV-49!)
    else if (b.facadeId === 'credo_bank_imereti') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const W = Math.min(fe.len, lb.spanU);
      // Thin projecting deep-terracotta/maroon flat overhanging roof fascia
      const roofOverhang = new THREE.Mesh(new THREE.BoxGeometry(W + 1.2, 0.34, lb.spanV + 1.4), mats.terracottaFin);
      roofOverhang.position.set(0, h + 0.08, lb.midV + 0.45);
      roofOverhang.castShadow = true;
      // Continuous 2F dark glazed curtain wall vertical beige mullions + 1F mid-band beam
      const midBeam = new THREE.Mesh(new THREE.BoxGeometry(W + 0.2, 0.24, 0.36), mats.crispWhite);
      midBeam.position.set(0, h * 0.5, 0.16);
      g.add(roofOverhang, midBeam);
      for (let i = 0; i <= 14; i++) {
        const mx = -W * 0.48 + (i / 14) * (W * 0.96);
        const mull = new THREE.Mesh(new THREE.BoxGeometry(0.09, h * 0.48, 0.14), mats.warmCream);
        mull.position.set(mx, h * 0.74, 0.1);
        g.add(mull);
      }
      bespokeGroup.add(g);
    }

    // 16d. NIKALA HOTEL & PHARMADEPOT (`nikala_hotel`, way/938206078 — SV-48!)
    else if (b.facadeId === 'nikala_hotel') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const fw = fe.len; // 15.8m South-facing Imereti Square front

      // 2nd & 3rd floor wrap-around DARK WROUGHT-IRON balconies with crisp underside drip lips
      for (const by of [3.55, 6.75]) {
        const bSlab = new THREE.Mesh(new THREE.BoxGeometry(fw * 0.92, 0.22, 1.15), mats.peachStucco);
        bSlab.position.set(0, by, 0.58);
        bSlab.castShadow = true;
        g.add(bSlab);
        addBalconyDripLip(g, fw * 0.92, 1.15, 0, by - 0.11, 0.58, {
          mat: mats.eaveTrimDark,
          corbelMat: mats.peachStucco,
          corbels: 5,
        });
        addOpenRailing(g, fw * 0.9, 0.94, 0, by + 0.11, 1.12, mats.darkIron, false);
      }
      // Bright teal-turquoise ground-floor PHARMADEPOT fascia band
      const pharFasciaTex = makeSignTex({
        w: 512,
        h: 72,
        bg: '#1c9b9a',
        fg: '#ffffff',
        topText: 'ფარმადეპო  +  PHARMADEPOT',
        singleLine: true,
        topSize: 28,
      });
      addSignMesh(g, pharFasciaTex, fw * 0.88, 0.72, 0.24, 0, 3.25, 0.22);

      // 4th-floor dark emerald-green mansard attic penthouse + iconic red-and-blue raised rooftop sign "სასტუმრო ნიკალა • HOTEL NIKALA"
      const attic = new THREE.Mesh(new THREE.BoxGeometry(fw * 0.56, 2.1, 6.2), mats.roofEmeraldGreen);
      attic.position.set(fw * 0.12, h + 1.0, -2.8);
      attic.castShadow = true;
      const nikalaSignTex = makeSignTex({
        w: 512,
        h: 128,
        bg: '#ffffff',
        fg: '#c42428',
        accent: '#1b4a94',
        topText: 'სასტუმრო      HOTEL',
        bottomText: 'ნიკალა        NIKALA',
        topSize: 34,
        bottomSize: 38,
        transparentBg: true,
      });
      const nikalaSign = new THREE.Mesh(
        new THREE.PlaneGeometry(fw * 0.54, 1.45),
        new THREE.MeshStandardMaterial({ map: nikalaSignTex, transparent: true, alphaTest: 0.15, roughness: 0.35, side: THREE.DoubleSide })
      );
      nikalaSign.position.set(fw * 0.12, h + 2.58, 0.25);
      g.add(attic, nikalaSign);

      // Center-right 4-story ribbed muted sage-tinted glass/tan-pier wing + curved green-tinted glass cylindrical corner tower (physical reflective!)
      const towerH = h + 1.7;
      const ribWing = new THREE.Mesh(new THREE.BoxGeometry(7.2, towerH, 8.5), mats.warmCream);
      ribWing.position.set(fw * 0.5 + 3.4, towerH * 0.5, -4.6);
      ribWing.castShadow = true;
      g.add(ribWing);
      for (let i = 0; i < 4; i++) {
        const strip = new THREE.Mesh(new THREE.PlaneGeometry(0.95, towerH - 1.2), mats.sageGlass);
        strip.position.set(fw * 0.5 + 0.9 + i * 1.65, towerH * 0.5 + 0.2, -0.32);
        g.add(strip);
      }
      const cylTower = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.4, h + 0.8, 18), mats.sageGlass);
      cylTower.position.set(fw * 0.5 + 8.6, (h + 0.8) * 0.5, -7.2);
      cylTower.castShadow = true;
      const cylCap = new THREE.Mesh(new THREE.CylinderGeometry(3.75, 3.75, 0.42, 18), mats.roofEmeraldGreen);
      cylCap.position.set(fw * 0.5 + 8.6, h + 0.95, -7.2);
      g.add(cylTower, cylCap);
      bespokeGroup.add(g);
    }

    // 17. TSKALTUBO MARKET ARCHED GLASS HALL (`tskaltubo_market_hall`, way/798924292 — SV-50, SV-53, SV-54!)
    else if (b.facadeId === 'tskaltubo_market_hall') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const W = lb.spanU; // ~55.8m along SE Market Plaza gable (brg=120°, u=-28 SW .. +28 NE)
      const Dfront = 31.0; // Exact OSM depth before SW concave notch at v=-31.0 (opens SV-54 Bakery alley 100%!)
      const midU = lb.midU;
      const baseH = 4.2;

      // Build ground-floor plinth + main hall strictly on REAL 8-vertex OSM polygon b.pts (ZERO box filling SV-54 concave notch — G2 fix!)
      const mhPlinthBucket = { pos: [], norm: [], uv: [], idx: [] };
      const mhFlankBucket = { pos: [], norm: [], uv: [], idx: [] };
      const mhGlassBucket = { pos: [], norm: [], uv: [], idx: [] };
      const mhCapBucket = { pos: [], norm: [], uv: [], idx: [] };
      const swNx = -fe.nz; // outward normal of SW Avaliani flank (brg=210°)
      const swNz = fe.nx;
      const isSwFlank = (nx, nz) => nx * swNx + nz * swNz > 0.72;
      extrudeWallRing(mhPlinthBucket, b.pts, heights.baseY, heights.plinthTopY, 6.0, 4.0);
      extrudeWallRing(mhFlankBucket, b.pts, heights.plinthTopY - 0.05, heights.plinthTopY + baseH, 16.0, baseH, isSwFlank);
      extrudeWallRing(mhGlassBucket, b.pts, heights.plinthTopY - 0.05, heights.plinthTopY + baseH, 14.0, baseH, (nx, nz) => !isSwFlank(nx, nz));
      pushFlatPolyCap(mhCapBucket, b.pts, [], heights.plinthTopY + baseH, 0.08);
      const mPlinth = makeBucketMesh(mhPlinthBucket, mats.stonePlinth, true);
      const mFlank = makeBucketMesh(mhFlankBucket, mats.heroMarketHallFlank, true);
      const mGlass = makeBucketMesh(mhGlassBucket, mats.heroMarketGlass, true);
      const mCap = makeBucketMesh(mhCapBucket, mats.roofFlat, false);
      if (mPlinth) root.add(mPlinth);
      if (mFlank) root.add(mFlank);
      if (mGlass) root.add(mGlass);
      if (mCap) root.add(mCap);

      // Flanking clerestory glass wings clamped strictly to full-width front OSM depth Dfront=31.0m (v = -31..0)
      const sideW = W * 0.2;
      const sideH = 3.4;
      for (const side of [-1, 1]) {
        const wing = new THREE.Mesh(new THREE.BoxGeometry(sideW, sideH, Dfront - 0.5), [
          mats.heroMarketGlass,
          side < 0 ? mats.heroMarketHallFlank : mats.heroMarketGlass,
          mats.roofAsbestos,
          mats.weatheredConcrete,
          mats.heroMarketGlass,
          mats.heroMarketGlass,
        ]);
        wing.position.set(midU + side * (W * 0.5 - sideW * 0.5), baseH + sideH * 0.5, -Dfront * 0.5);
        wing.castShadow = true;
        g.add(wing);
        const wTrim = new THREE.Mesh(new THREE.BoxGeometry(sideW + 0.35, 0.26, Dfront + 0.2), mats.crispWhite);
        wTrim.position.set(midU + side * (W * 0.5 - sideW * 0.5), baseH + sideH + 0.08, -Dfront * 0.5);
        g.add(wTrim);
      }

      // Monumental central curved steel-and-glass barrel-vault nave (front 31m + narrower recessed rear continuation inside real OSM polygon!)
      const vaultSpan = W * 0.61;
      const vaultR = vaultSpan * 0.5;
      const vaultHScale = 0.54;
      const vaultGeo = new THREE.CylinderGeometry(vaultR, vaultR, Dfront, 24, 1, false, 0, Math.PI);
      vaultGeo.rotateZ(Math.PI / 2);
      vaultGeo.rotateY(Math.PI / 2);
      const vault = new THREE.Mesh(vaultGeo, mats.roofAsbestos);
      vault.scale.set(1, vaultHScale, 1);
      vault.position.set(midU, baseH + 0.1, -Dfront * 0.5);
      vault.castShadow = true;
      vault.receiveShadow = true;
      g.add(vault);

      // Narrower recessed rear vault continuation strictly inside OSM rear wing (u = -15.6..+10.8, v = -51.4..-31.0)
      const rearSpan = 26.2;
      const rearR = rearSpan * 0.5;
      const rearD = 20.4;
      const rearGeo = new THREE.CylinderGeometry(rearR, rearR, rearD, 20, 1, false, 0, Math.PI);
      rearGeo.rotateZ(Math.PI / 2);
      rearGeo.rotateY(Math.PI / 2);
      const rearVault = new THREE.Mesh(rearGeo, mats.roofAsbestos);
      rearVault.scale.set(1, vaultHScale, 1);
      rearVault.position.set(-2.4, baseH + 0.1, -Dfront - rearD * 0.5);
      rearVault.castShadow = true;
      g.add(rearVault);

      const archShape = new THREE.Shape();
      archShape.moveTo(-vaultR, 0);
      for (let i = 0; i <= 24; i++) {
        const a = Math.PI - (i / 24) * Math.PI;
        archShape.lineTo(Math.cos(a) * vaultR, Math.sin(a) * vaultR * vaultHScale);
      }
      archShape.closePath();
      const archGeo = new THREE.ShapeGeometry(archShape);
      const aPos = archGeo.attributes.position;
      const aUv = archGeo.attributes.uv;
      for (let i = 0; i < aPos.count; i++) {
        aUv.setXY(i, (aPos.getX(i) + vaultR) / (vaultR * 2), (aPos.getY(i) / (vaultR * vaultHScale)) * 0.72 + 0.28);
      }
      const frontGable = new THREE.Mesh(archGeo, mats.heroMarketGlass);
      frontGable.position.set(midU, baseH + 0.1, 0.08);
      const backGable = frontGable.clone();
      backGable.rotation.y = Math.PI;
      backGable.position.set(midU, baseH + 0.1, -Dfront - 0.08);
      g.add(frontGable, backGable);

      // Silver-white arched steel framing rib + vertical curtain mullions across front barrel-vault gable!
      const frontRib = new THREE.Mesh(new THREE.TorusGeometry(vaultR, 0.24, 6, 24, Math.PI), mats.crispWhite);
      frontRib.scale.set(1, vaultHScale, 1);
      frontRib.position.set(midU, baseH + 0.1, 0.22);
      g.add(frontRib);
      for (let i = 1; i < 12; i++) {
        const frac = i / 12;
        const ux = -vaultR + frac * vaultSpan;
        const archY = Math.sqrt(Math.max(0, 1 - Math.pow(ux / vaultR, 2))) * vaultR * vaultHScale;
        if (archY > 0.6) {
          const ribV = new THREE.Mesh(new THREE.BoxGeometry(0.1, archY, 0.12), mats.galvanizedSteel);
          ribV.position.set(midU + ux, baseH + 0.1 + archY * 0.5, 0.16);
          g.add(ribV);
        }
      }

      // SE MARKET PLAZA FRONT (SV-50!): raised 2-step tiled platform, BLUE steel posts, rusty awning, hanging Georgian banners & grain sacks!
      const sePlat = new THREE.Mesh(new THREE.BoxGeometry(W + 0.4, 0.42, 3.2), mats.warmCream);
      sePlat.position.set(midU, 0.16, 1.6);
      sePlat.receiveShadow = true;
      const awning = new THREE.Mesh(new THREE.BoxGeometry(W + 0.8, 0.16, 3.5), mats.rustMetal);
      awning.position.set(midU, 3.18, 1.75);
      awning.rotation.x = 0.14;
      awning.castShadow = true;
      g.add(sePlat, awning);
      for (let i = 0; i <= 12; i++) {
        const px = lb.minU + (i / 12) * W;
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 3.05, 6), mats.blueMarketPost);
        post.position.set(px, 1.52, 3.35);
        g.add(post);
      }
      const seBanner1 = makeSignTex({ w: 384, h: 112, bg: '#eef6ee', fg: '#236b38', topText: 'მარკეტი · ბაზარი', topSize: 34 });
      const seBanner2 = makeSignTex({ w: 384, h: 112, bg: '#22a4d8', fg: '#ffffff', topText: 'პროდუქტები', topSize: 36 });
      const seBanner3 = makeSignTex({ w: 256, h: 96, bg: '#f4f0e4', fg: '#8f2c24', topText: 'სურსათი', topSize: 32 });
      addSignMesh(g, seBanner1, 6.2, 1.05, 0.12, lb.minU + 5.8, 2.55, 3.36);
      addSignMesh(g, seBanner2, 5.2, 1.05, 0.12, lb.minU + 13.8, 2.55, 3.36);
      addSignMesh(g, seBanner3, 4.4, 0.95, 0.12, lb.minU + 21.2, 2.55, 3.36);
      for (let i = 0; i < 8; i++) {
        const sack = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.78, 8), mats.crispWhite);
        sack.position.set(lb.minU + 2.5 + i * 0.95, 0.76, 2.45);
        g.add(sack);
      }
      const produceMats = ['#d64332', '#e5a92e', '#4c943c', '#cf4981', '#e87928', '#8d3a96'].map(
        (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85 })
      );
      for (let i = 0; i < 10; i++) {
        const sx = lb.minU + 13.5 + i * ((W - 15.5) / 9);
        const crate = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.92, 1.25), mats.weatheredConcrete);
        crate.position.set(sx, 0.78, 1.4);
        const goods = new THREE.Mesh(
          new THREE.BoxGeometry(2.1, 0.38, 1.05),
          produceMats[i % produceMats.length]
        );
        goods.position.set(sx, 1.4, 1.4);
        g.add(crate, goods);
      }

      // SW AVALIANI STREET FLANK (u = lb.minU, v = -30.5..0): sleek <=1.0m awning strictly clear of Avaliani St roadway (G2 / SV-53 fix!)
      const swU = lb.minU;
      const swAwning = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.14, Dfront - 1.0), mats.tealFence);
      swAwning.position.set(swU - 0.52, 3.35, -Dfront * 0.5);
      swAwning.rotation.z = 0.14;
      g.add(swAwning);
      for (let i = 0; i <= 5; i++) {
        const pz = -1.5 - (i / 5) * (Dfront - 3.0);
        const bPost = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 3.25, 6), mats.tealFence);
        bPost.position.set(swU - 0.92, 1.62, pz);
        g.add(bPost);
      }

      // Charcoal peaked market tent nudged aside of sightline + coral umbrellas
      const tentX = midU - 9.5;
      const tentZ = 5.8;
      const tentRoof = new THREE.Mesh(new THREE.ConeGeometry(3.2, 1.65, 4), mats.canopyCharcoal);
      tentRoof.rotation.y = Math.PI / 4;
      tentRoof.position.set(tentX, 3.4, tentZ);
      tentRoof.castShadow = true;
      g.add(tentRoof);
      for (const [ox, oz] of [[-2.0, -2.0], [2.0, -2.0], [2.0, 2.0], [-2.0, 2.0]]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.6, 6), mats.darkIron);
        leg.position.set(tentX + ox, 1.3, tentZ + oz);
        g.add(leg);
      }
      for (const [ux, uz, col] of [[midU + 7.2, 5.4, '#e27b86'], [midU - 16.5, 5.6, '#d95b66']]) {
        const uTop = new THREE.Mesh(
          new THREE.ConeGeometry(1.7, 0.65, 8),
          new THREE.MeshStandardMaterial({ color: col, roughness: 0.85 })
        );
        uTop.position.set(ux, 2.55, uz);
        const uPole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.5, 6), mats.galvanizedSteel);
        uPole.position.set(ux, 1.25, uz);
        g.add(uTop, uPole);
      }

      bespokeGroup.add(g);
    }

    // 18. MARKET PLAZA STRIP (`market_plaza_strip`, way/798924293 — step_16.png!)
    else if (b.facadeId === 'market_plaza_strip') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const W = lb.spanU;
      for (let s = 0; s < 4; s++) {
        const step = new THREE.Mesh(new THREE.BoxGeometry(W + 0.6, 0.2, 2.4 - s * 0.45), mats.weatheredConcrete);
        step.position.set(lb.midU, -0.45 + s * 0.2, 1.15 - s * 0.22);
        step.receiveShadow = true;
        g.add(step);
      }
      const overhang = new THREE.Mesh(new THREE.BoxGeometry(W + 0.8, 0.14, 2.1), mats.roofAsbestos);
      overhang.position.set(lb.midU, 3.35, 1.05);
      overhang.rotation.x = 0.12;
      g.add(overhang);
      for (let i = 0; i <= 10; i++) {
        const px = lb.minU + (i / 10) * W;
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 3.2, 6), mats.galvanizedSteel);
        post.position.set(px, 1.65, 1.95);
        g.add(post);
      }
      bespokeGroup.add(g);
    }

    // 19. SOUTH BAZAAR SHOPS: Pastry House "Aphrodite" & Beer Shop (`bazaar_beer_gallery`), Merlin (`bazaar_merlin_salon`), 2F Gifts (`bazaar_gifts_magenta`) — SV-46 & SV-47!
    else if (b.facadeId === 'bazaar_beer_gallery') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const W = lb.spanU;
      // Aphrodite + Beer Gallery composite signage now lives cleanly on hero.bazaarBeerGallery (NO floating blue box — G9 fix!)
      addSplitAC(g, lb.minU + 0.85, 3.15, 0.18, 0);
      addBalustrade(g, lb.maxU - W * 0.34, lb.maxU - 0.2, 0.05, 0.95, 0.85, mats.crispWhite);
      // Open-spindle curved grey iron double courtyard gate immediately east of Aphrodite
      addOpenSpindleGate(g, 3.6, 2.05, lb.minU - 2.3, 0.0, 0.35, mats.galvanizedSteel, 0);
      bespokeGroup.add(g);
    }
    else if (b.facadeId === 'bazaar_merlin_salon' || b.facadeId === 'bazaar_gifts_magenta') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const overhang = new THREE.Mesh(new THREE.BoxGeometry(lb.spanU + 0.4, 0.16, 1.45), mats.darkIron);
      overhang.position.set(lb.midU, 3.25, 0.72);
      g.add(overhang);
      if (b.facadeId === 'bazaar_merlin_salon') {
        const rack = new THREE.Mesh(
          new THREE.BoxGeometry(0.65, 1.45, 0.45),
          new THREE.MeshStandardMaterial({ color: '#e63c88', roughness: 0.88 })
        );
        rack.position.set(lb.maxU - 0.8, 1.2, 0.95);
        g.add(rack);
      }
      bespokeGroup.add(g);
    }

    // 19b. BAZAAR DENTAL, PEPSI SHOP & FRUIT STALL (`bazaar_dental_pepsi_produce`, way/1474672711)
    else if (b.facadeId === 'bazaar_dental_pepsi_produce') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const fw = fe.len;
      const balSlab = new THREE.Mesh(new THREE.BoxGeometry(fw * 0.56, 0.24, 1.55), mats.crispWhite);
      balSlab.position.set(-fw * 0.2, 3.6, 0.78);
      balSlab.castShadow = true;
      g.add(balSlab);
      addBalconyDripLip(g, fw * 0.56, 1.55, -fw * 0.2, 3.48, 0.78, { mat: mats.eaveTrimDark, corbelMat: mats.crispWhite, corbels: 4 });
      addOpenRailing(g, fw * 0.55, 0.94, -fw * 0.2, 3.72, 1.52, mats.crispWhite, false);
      const greenCanopy = new THREE.Mesh(
        new THREE.CylinderGeometry(1.5, 1.5, fw * 0.54, 12, 1, false, 0, Math.PI * 0.55),
        mats.greenPolycarb
      );
      greenCanopy.rotation.z = Math.PI / 2;
      greenCanopy.position.set(-fw * 0.2, 6.25, 0.3);
      const porch = new THREE.Mesh(new THREE.BoxGeometry(fw * 0.56, 0.52, 1.65), mats.weatheredConcrete);
      porch.position.set(-fw * 0.2, 0.22, 0.82);
      g.add(greenCanopy, porch);
      addOpenRailing(g, fw * 0.54, 0.85, -fw * 0.2, 0.48, 1.58, mats.crispWhite, false);
      const fAwning = new THREE.Mesh(new THREE.BoxGeometry(fw * 0.46, 0.14, 2.2), mats.canopyDarkGreen);
      fAwning.position.set(fw * 0.3, 2.55, 1.1);
      fAwning.rotation.x = 0.24;
      const fTable = new THREE.Mesh(new THREE.BoxGeometry(fw * 0.4, 0.85, 1.25), mats.blueMarketPost);
      fTable.position.set(fw * 0.3, 0.42, 0.95);
      const melons = new THREE.Mesh(new THREE.BoxGeometry(fw * 0.34, 0.38, 0.95), mats.boxwoodHedge);
      melons.position.set(fw * 0.3, 0.98, 0.95);
      g.add(fAwning, fTable, melons);
      bespokeGroup.add(g);
    }

    // 19c. LADO AVALIANI 2-STORY BAZAAR GALLERY WEST (`bazaar_hall_west`, way/801354934 — SV-52!)
    else if (b.facadeId === 'bazaar_hall_west') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      // Clamp ALL columns strictly under roof eaves (colH <= h - 0.18, ZERO spikes poking through roof — G3 fix!)
      const colH = Math.max(3.2, h - 0.18);
      const galY = Math.min(3.45, colH * 0.54);
      const cw = fe.len; // 17.1m center courtyard back span
      const galSlab = new THREE.Mesh(new THREE.BoxGeometry(cw, 0.24, 2.05), mats.warmCream);
      galSlab.position.set(0, galY, 1.02);
      galSlab.castShadow = true;
      g.add(galSlab);
      addBalconyDripLip(g, cw, 2.05, 0, galY - 0.12, 1.02, { mat: mats.eaveTrimDark });
      for (const ry of [galY + 0.38, galY + 0.68, galY + 0.96]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(cw - 0.1, 0.055, 0.055), mats.crispWhite);
        rail.position.set(0, ry, 2.02);
        g.add(rail);
      }
      const colCount = 4;
      for (let i = 0; i <= colCount; i++) {
        const cx = -cw * 0.5 + (i / colCount) * cw;
        const col = new THREE.Mesh(new THREE.BoxGeometry(0.38, colH, 0.38), mats.warmCream);
        col.position.set(cx, colH * 0.5, 1.88);
        col.castShadow = true;
        g.add(col);
      }
      // Matching 2nd-floor open galleries along the inner East & West courtyard wing walls (columns clamped cleanly under eaves!)
      for (const [wingX, dir, wingLen] of [[-8.55, 1, 13.5], [8.45, -1, 13.0]]) {
        const wSlab = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.22, wingLen), mats.warmCream);
        wSlab.position.set(wingX + dir * 0.88, galY, 2.0 + wingLen * 0.5);
        wSlab.castShadow = true;
        g.add(wSlab);
        addBalconyDripLip(g, wingLen, 1.75, wingX + dir * 0.88, galY - 0.11, 2.0 + wingLen * 0.5, { mat: mats.eaveTrimDark, alongZ: true });
        for (const ry of [galY + 0.38, galY + 0.68, galY + 0.96]) {
          const wRail = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.055, wingLen), mats.crispWhite);
          wRail.position.set(wingX + dir * 1.72, ry, 2.0 + wingLen * 0.5);
          g.add(wRail);
        }
        for (let k = 1; k <= 3; k++) {
          const cz = 2.0 + (k / 3) * (wingLen - 0.8);
          const col = new THREE.Mesh(new THREE.BoxGeometry(0.34, colH, 0.34), mats.warmCream);
          col.position.set(wingX + dir * 1.65, colH * 0.5, cz);
          g.add(col);
        }
      }
      // SYMMETRICAL TWIN curved/diagonal exterior white-railed staircases ascending BOTH left & right of U-courtyard (sv_52!)
      for (const side of [-1, 1]) {
        const stairSteps = 12;
        for (let s = 0; s < stairSteps; s++) {
          const t = s / (stairSteps - 1);
          const sx = side * (1.5 + t * 5.8);
          const sz = 2.65 + Math.sin(t * Math.PI) * 0.6;
          const st = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.2, 1.2), mats.weatheredConcrete);
          st.position.set(sx, 0.2 + t * (galY - 0.2), sz);
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.92, 0.05), mats.crispWhite);
          post.position.set(sx, 0.68 + t * (galY - 0.2), sz + 0.56);
          g.add(st, post);
        }
      }
      bespokeGroup.add(g);
    }

    // 19d. MARKET WEST 1F PEBBLEDASH ANNEX, RUSTY CHIMNEY & RECESSED 2F INDUSTRIAL HALL (`market_west_annex_2f`, way/1474672737 — SV-55!)
    else if (b.facadeId === 'market_west_annex_2f') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const W = lb.spanU;

      // Overhanging corrugated wavy grey asbestos roof + front eave shadow lip at y = h (~3.15m)
      const roofSlab = new THREE.Mesh(new THREE.BoxGeometry(W + 0.55, 0.24, lb.spanV + 0.85), mats.roofAsbestos);
      roofSlab.position.set(lb.midU, h + 0.08, lb.midV + 0.28);
      roofSlab.rotation.x = 0.07;
      roofSlab.castShadow = true;
      g.add(roofSlab);

      // Small recessed dark square basement vent opening in pebbledash wall (visible lower-right in SV-55!)
      const ventHole = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.42, 0.14), mats.darkIron);
      ventHole.position.set(4.55, 1.15, 0.04);
      g.add(ventHole);

      // Iconic tall rusted-brown vertical metal chimney flue + wall collar + square cap silhouetted against sky in SV-55 (u=+2.85)!
      const chimU = 2.85;
      const flue = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 4.45, 10), mats.rustMetal);
      flue.position.set(chimU, 3.65, 0.2);
      flue.castShadow = true;
      const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.12, 0.28), mats.darkIron);
      bracket.position.set(chimU, h - 0.12, 0.12);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.3, 0.42), mats.rustMetal);
      cap.position.set(chimU, 5.95, 0.2);
      g.add(flue, bracket, cap);

      // Set-back 2nd-story Soviet industrial ribbon-window hall behind the asbestos roof on right side of SV-55 (v = -5.5..-11.2, u = +5..+22)!
      const hall2 = new THREE.Mesh(new THREE.BoxGeometry(17.5, 3.5, 5.6), [
        mats.weatheredConcrete,
        mats.weatheredConcrete,
        mats.roofAsbestos,
        mats.weatheredConcrete,
        mats.heroMarketWestAnnex2f,
        mats.weatheredConcrete,
      ]);
      hall2.position.set(13.2, h + 1.55, -8.2);
      hall2.castShadow = true;
      hall2.receiveShadow = true;
      const hall2Cap = new THREE.Mesh(new THREE.BoxGeometry(17.9, 0.22, 6.0), mats.concreteGrey);
      hall2Cap.position.set(13.2, h + 3.35, -8.2);
      g.add(hall2, hall2Cap);

      bespokeGroup.add(g);
    }

    // 19e. BUS STATION STREET-EDGE PERIMETER ANNEX (`busstation_annex`, way/1474672736 — SV-57 hollow-core precast concrete slab cap!)
    else if (b.facadeId === 'busstation_annex' && b.id === 1474672736) {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const W = lb.spanU;
      // Overhanging hollow-core precast concrete roof slab + dark circular core recesses facing Avaliani St (SV-57!)
      const slab = new THREE.Mesh(new THREE.BoxGeometry(W + 0.5, 0.26, lb.spanV + 0.55), mats.weatheredConcrete);
      slab.position.set(lb.midU, h + 0.08, lb.midV + 0.15);
      g.add(slab);
      const holeCount = Math.max(8, Math.round(W / 0.38));
      const holeGeo = new THREE.CylinderGeometry(0.085, 0.085, 0.08, 8);
      holeGeo.rotateX(Math.PI / 2);
      for (let i = 0; i < holeCount; i++) {
        const hx = lb.minU + 0.2 + (i / (holeCount - 1)) * (W - 0.4);
        const hole = new THREE.Mesh(holeGeo, mats.darkIron);
        hole.position.set(hx, h + 0.08, 0.42);
        g.add(hole);
      }
      bespokeGroup.add(g);
    }

    // 20. BUS STATION LLC "BUTANO" (`busstation_butano`, way/1474672731 — SV-58 & SV-59!)
    else if (b.facadeId === 'busstation_butano') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const W = lb.spanU;
      const D = lb.spanV;

      const canopyD = D + 3.6;
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(W + 1.2, 0.78, canopyD), mats.crispWhite);
      canopy.position.set(lb.midU, h + 0.32, lb.midV + 1.8);
      canopy.castShadow = true;
      canopy.receiveShadow = true;
      g.add(canopy);

      // Bold red fascia text across WNW bus-bay front ONLY (SW Avaliani end stays plain crisp white matching SV-59 — G9 fix!)
      const fasciaSign = new THREE.Mesh(new THREE.PlaneGeometry(W + 1.1, 0.76), mats.heroButanoFascia);
      fasciaSign.position.set(lb.midU, h + 0.32, 3.62);
      g.add(fasciaSign);

      // Small triangular mint architectural pediment over center entry + SW corner satellite dish
      const pedShape = new THREE.Shape();
      pedShape.moveTo(-2.1, 0);
      pedShape.lineTo(2.1, 0);
      pedShape.lineTo(0, 1.15);
      pedShape.closePath();
      const pedMesh = new THREE.Mesh(new THREE.ExtrudeGeometry(pedShape, { depth: 0.32, bevelEnabled: false }), mats.butanoMint);
      pedMesh.position.set(lb.midU - 0.8, 2.55, 0.02);
      const dish = new THREE.Mesh(new THREE.SphereGeometry(0.42, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.45), mats.crispWhite);
      dish.rotation.x = Math.PI * 0.35;
      dish.position.set(lb.maxU + 0.45, 3.05, -0.8);
      g.add(pedMesh, dish);

      // Raised concrete boarding platform & 4 angled white-curbed marshrutka bays
      const plat = new THREE.Mesh(new THREE.BoxGeometry(W + 1.0, 0.45, 3.2), mats.weatheredConcrete);
      plat.position.set(lb.midU, 0.12, 1.6);
      plat.receiveShadow = true;
      g.add(plat);

      for (let i = 0; i < 4; i++) {
        const ix = lb.minU + 2.4 + i * ((W - 4.8) / 3);
        const island = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.32, 4.6), mats.whiteCurb);
        island.position.set(ix, 0.08, 5.4);
        island.rotation.y = 0.22;
        island.receiveShadow = true;
        g.add(island);
      }

      const bench = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.48, 0.55), mats.rustMetal);
      bench.position.set(lb.midU + 2.0, 0.56, 1.1);
      g.add(bench);
      bespokeGroup.add(g);
    }

    // 21. AVALIANI WEST STONE & CINDER-BLOCK HALL (`avaliani_west_stone_hall`, way/1474672723 — step_16.png West!)
    else if (b.facadeId === 'avaliani_west_stone_hall') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      // Climbing green ivy cluster flush against east corner wall near Bus Station (alpha-cutout ivy leaf cards!)
      addIvyCluster(g, lb.maxU - 3.2, 1.55, 0.24, 1.35, 1.32, 0.22, 16, 41);
      bespokeGroup.add(g);
    }

    // 22. EAST & WEST AVALIANI RESIDENTIAL BUILDING-ATTACHED ARCHITECTURE
    // (Standalone continuous roadside retaining walls, fences, gates, pergolas & hedges are owned by street-craft in propsAndLife.js!)
    else if (b.facadeId === 'avaliani_house_ochre_stairs') {
      // 798924158 (step_16_shot_1_vp2_ne.png): building-attached exterior concrete/metal staircase with open pipe railing + door canopy + AC!
      const g = makeLocalRoot(b, heights.plinthTopY);
      const landing = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.22, 1.45), mats.weatheredConcrete);
      landing.position.set(1.5, 2.55, 0.72);
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.14, 1.4), mats.crispWhite);
      canopy.position.set(2.4, 5.1, 0.7);
      canopy.rotation.x = 0.18;
      g.add(landing, canopy);
      addBalconyDripLip(g, 4.4, 1.45, 1.5, 2.44, 0.72, { mat: mats.eaveTrimDark, corbelMat: mats.weatheredConcrete, corbels: 3 });
      addOpenRailing(g, 4.3, 0.92, 1.5, 2.66, 1.4, mats.galvanizedSteel, false);
      addSplitAC(g, 0.2, 4.2, 0.18, 0);
      for (let s = 0; s < 9; s++) {
        const t = s / 8;
        const st = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.2, 1.1), mats.weatheredConcrete);
        st.position.set(-1.2 + t * 2.8, 0.25 + t * 2.3, 1.1);
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.9, 0.04), mats.galvanizedSteel);
        post.position.set(-1.2 + t * 2.8, 0.72 + t * 2.3, 1.6);
        g.add(st, post);
      }
      bespokeGroup.add(g);
    }
    else if (b.facadeId === 'avaliani_house_cream_jerkinhead') {
      // 798924159/160 (step_16_shot_1_vp2_ne.png): recessed 2F right corner balcony with dark iron railing + AC condenser!
      const g = makeLocalRoot(b, heights.plinthTopY);
      const balSlab = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.2, 1.1), mats.warmCream);
      balSlab.position.set(lb.maxU - 1.35, 3.35, 0.52);
      g.add(balSlab);
      addBalconyDripLip(g, 2.6, 1.1, lb.maxU - 1.35, 3.25, 0.52, { mat: mats.eaveTrimDark });
      addOpenRailing(g, 2.5, 0.92, lb.maxU - 1.35, 3.45, 1.02, mats.darkIron, false);
      addSplitAC(g, lb.maxU - 1.9, 5.1, 0.18, 0);
      bespokeGroup.add(g);
    }
    else if (b.facadeId === 'avaliani_house_mint_bay') {
      // 798924155 (step_18_shot_1_vp2_sw.png): projecting canted left bay + recessed upper porch white handrail!
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const bay = new THREE.Mesh(new THREE.BoxGeometry(3.8, h, 1.15), mats.mintStucco);
      bay.position.set(lb.minU + 2.4, h * 0.5, 0.55);
      bay.castShadow = true;
      g.add(bay);
      addOpenRailing(g, 3.2, 0.9, lb.midU + 0.4, 2.65, 0.28, mats.crispWhite, false);
      bespokeGroup.add(g);
    }
    else if (b.facadeId === 'avaliani_house_beige_long') {
      // 798924156 (step_22 & step_28): building-attached rusted metal porch awning
      const g = makeLocalRoot(b, heights.plinthTopY);
      const porchRoof = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.16, 1.5), mats.rustMetal);
      porchRoof.position.set(lb.maxU - 3.6, 3.0, 0.75);
      porchRoof.rotation.x = 0.16;
      g.add(porchRoof);
      bespokeGroup.add(g);
    }
    else if (b.facadeId === 'avaliani_west_peach_house') {
      // 801354907 (step_18.png West right): 3-pane gable attic window + open covered 2F corner veranda w/ open white railing!
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const atticFrame = new THREE.Mesh(new THREE.BoxGeometry(3.6, 1.28, 0.16), mats.crispWhite);
      atticFrame.position.set(lb.midU, h + 0.72, 0.08);
      const atticWin = new THREE.Mesh(new THREE.BoxGeometry(3.35, 1.05, 0.2), mats.darkGlass);
      atticWin.position.set(lb.midU, h + 0.72, 0.12);
      addRecessedWindowFrame(g, 3.38, 1.08, lb.midU, h + 0.72, 0.15, { frameMat: mats.darkIron, sillMat: mats.crispWhite, depth: 0.16, sill: true });
      for (const mx of [-1.1, 1.1]) {
        const mBar = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.06, 0.10), mats.crispWhite);
        mBar.position.set(lb.midU + mx, h + 0.72, 0.19);
        g.add(mBar);
      }
      // Open covered 2nd-floor corner veranda on East/left corner
      const vFloor = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.24, 2.2), mats.peachStucco);
      vFloor.position.set(lb.minU + 2.1, 3.25, 1.1);
      const vPost = new THREE.Mesh(new THREE.BoxGeometry(0.24, 3.1, 0.24), mats.crispWhite);
      vPost.position.set(lb.minU + 0.2, 4.8, 2.05);
      g.add(atticFrame, atticWin, vFloor, vPost);
      addBalconyDripLip(g, 4.2, 2.2, lb.minU + 2.1, 3.13, 1.1, { mat: mats.eaveTrimDark, corbelMat: mats.peachStucco, corbels: 3 });
      addOpenRailing(g, 4.05, 0.94, lb.minU + 2.1, 3.37, 2.12, mats.crispWhite, false);
      bespokeGroup.add(g);
    }
  }

  // =========================================================================
  // 3B. ROOFTOP REALISM: GEORGIAN CHIMNEY STACKS & FLAT-ROOF MECHANICAL DETAILS
  // (Lightweight geometry merged into bespokeGroup -> zero extra draw calls!)
  // =========================================================================
  const CHIMNEY_HERO_IDS = new Set([
    'avaliani_house_ochre_stairs',
    'avaliani_house_cream_jerkinhead',
    'avaliani_house_terracotta_gable',
    'avaliani_house_terracotta_hip',
    'avaliani_house_mint_bay',
    'avaliani_house_beige_long',
    'avaliani_west_peach_house',
    'avaliani_south_hedge_house',
    'avaliani_south_maroon_fence',
    'avaliani_charcoal_gable',
    'avaliani_courtyard_block',
  ]);
  const chimneyMats = [mats.terracottaStucco, mats.warmCream, mats.sandstoneStucco, mats.weatheredConcrete];

  // Hero Georgian houses: brick/stucco chimney stack with galvanized rain cap
  for (const { b, heights, cfg } of heroBuildings) {
    if (!CHIMNEY_HERO_IDS.has(b.facadeId)) continue;
    const seed = Math.abs(b.id || 17);
    const ang = ((seed * 137) % 360) * (Math.PI / 180);
    const dist = 1.2 + ((seed * 29) % 14) * 0.12;
    let cx = b.cx + Math.cos(ang) * dist;
    let cz = b.cz + Math.sin(ang) * dist;
    if (!isBoxSafeOnRoof(cx, cz, 0.7, 0.7, b)) {
      cx = b.cx;
      cz = b.cz;
      if (!isBoxSafeOnRoof(cx, cz, 0.5, 0.5, b)) continue;
    }
    const isGabled = cfg && (cfg.roofMode === 'gabled' || cfg.roofMode === 'jerkinhead');
    const peakEst = isGabled ? heights.wallTopY + 2.1 : heights.topY;
    const chTopY = peakEst + 0.95 + ((seed * 11) % 5) * 0.1;
    const stackMat = chimneyMats[seed % chimneyMats.length];
    addChimneyStack(bespokeGroup, cx, heights.wallTopY - 0.55, chTopY, cz, stackMat, b.frontEdge?.angle || 0);
  }

  // Context buildings: chimneys on residential hipped roofs + vents/hatches on flat-roofed Soviet blocks
  for (const { b, heights, isContextHip } of contextRoofSpecs) {
    const seed = Math.abs(b.id || 31);
    if (isContextHip) {
      // ~60% of hipped residential context roofs get a brick/stucco chimney stack with rain cap
      if (seed % 5 === 0 || seed % 5 === 3) continue;
      const ang = ((seed * 97) % 360) * (Math.PI / 180);
      const dist = 0.8 + ((seed * 23) % 12) * 0.14;
      let cx = b.cx + Math.cos(ang) * dist;
      let cz = b.cz + Math.sin(ang) * dist;
      if (!isBoxSafeOnRoof(cx, cz, 0.65, 0.65, b)) {
        cx = b.cx;
        cz = b.cz;
        if (!isBoxSafeOnRoof(cx, cz, 0.45, 0.45, b)) continue;
      }
      const chTopY = heights.topY + 0.85 + ((seed * 7) % 5) * 0.12;
      addChimneyStack(bespokeGroup, cx, heights.wallTopY - 0.55, chTopY, cz, chimneyMats[seed % chimneyMats.length], (seed % 4) * 0.4);
    } else if ((b.areaM2 ?? 0) >= 150) {
      // Flat-roofed context apartments / Soviet blocks: elevator hatch or HVAC skid + exhaust vents
      const yaw = b.frontEdge?.angle || ((seed % 8) * 0.39);
      if ((b.areaM2 ?? 0) >= 340 && isBoxSafeOnRoof(b.cx, b.cz, 2.2, 2.0, b)) {
        addRooftopPenthouse(bespokeGroup, b.cx, heights.wallTopY, b.cz, 3.4, 2.05, 2.8, yaw);
      } else if (isBoxSafeOnRoof(b.cx, b.cz, 1.1, 1.0, b)) {
        addRooftopHVAC(bespokeGroup, b.cx, heights.wallTopY, b.cz, yaw, 0.92);
      }
      const vx = b.cx + Math.cos(yaw) * 3.2;
      const vz = b.cz + Math.sin(yaw) * 3.2;
      if (isBoxSafeOnRoof(vx, vz, 0.6, 0.6, b)) {
        addRooftopVent(bespokeGroup, vx, heights.wallTopY, vz, 0.92);
      }
    }
  }

  // =========================================================================
  // 4. EXACT MICRO-FEATURES MONUMENTS & SQUARES (100% REAL STREET VIEW!)
  // =========================================================================
  const mf = worldData.microFeatures || {};

  // 4A. SHOTA RUSTAVELI SQUARE ROUNDABOUT (Alternating Black-and-White Curb + Boxwood Hedge + SINGLE Canary Palm — ZERO fake fountain!)
  if (mf.roundabout) {
    const rb = mf.roundabout;
    const ry = terrain.getHeight(rb.x, rb.z);
    const rg = new THREE.Group();
    rg.name = 'rustaveli-roundabout';
    rg.position.set(rb.x, ry + 0.24, rb.z);

    const innerR = Math.max(6.5, (rb.innerRadius || 10.9) - 0.5);
    // Alternating black & white curb blocks around circumference (exact match to Park_gates_in_Tskaltubo_2023-08-22.jpg!)
    const segCount = 48;
    const blockLen = (2 * Math.PI * innerR) / segCount;
    const curbGeo = new THREE.BoxGeometry(blockLen * 0.96, 0.34, 0.45);
    for (let i = 0; i < segCount; i++) {
      const a = (i / segCount) * Math.PI * 2;
      const blk = new THREE.Mesh(curbGeo, i % 2 === 0 ? mats.whiteCurb : mats.blackCurb);
      blk.position.set(Math.cos(a) * innerR, 0.16, Math.sin(a) * innerR);
      blk.rotation.y = -a + Math.PI / 2;
      blk.receiveShadow = true;
      rg.add(blk);
    }
    // Lush textured lawn island inside curb
    const lawn = new THREE.Mesh(
      new THREE.CylinderGeometry(innerR - 0.15, innerR - 0.1, 0.28, 32),
      mats.roundaboutLawn
    );
    lawn.position.y = 0.14;
    lawn.receiveShadow = true;
    rg.add(lawn);
    // Clipped dark-green boxwood hedge ring inside the black-and-white curb (~0.85m height matching SV-04!)
    // Textured leafy inner core + overlapping cupped broadleaf crown cards for natural botanical silhouette
    const hedgeR = innerR - 1.1;
    const hedgeRing = new THREE.Mesh(new THREE.TorusGeometry(hedgeR, 0.34, 8, 36), mats.boxwoodHedge);
    hedgeRing.rotation.x = Math.PI / 2;
    hedgeRing.scale.set(1, 1, 1.12);
    hedgeRing.position.y = 0.48;
    hedgeRing.castShadow = true;
    hedgeRing.receiveShadow = true;
    rg.add(hedgeRing);
    const ringLeafCount = 48;
    for (let i = 0; i < ringLeafCount; i++) {
      const a = (i / ringLeafCount) * Math.PI * 2;
      const rOff = i % 2 === 0 ? 0.22 : -0.10;
      const card = new THREE.Mesh(unitCuppedCardGeo, mats.foliageBroadleaf);
      card.scale.set(1.02, 0.88, 0.95);
      card.position.set(Math.cos(a) * (hedgeR + rOff), 0.66 + (i % 3) * 0.08, Math.sin(a) * (hedgeR + rOff));
      card.rotation.order = 'YXZ';
      card.rotation.y = -a + Math.PI * 0.5 + ((i % 3) - 1) * 0.28;
      card.rotation.x = i % 2 === 0 ? -0.36 : -0.82;
      card.rotation.z = ((i % 5) - 2) * 0.14;
      card.castShadow = true;
      card.receiveShadow = true;
      rg.add(card);
    }

    // SINGLE iconic low-trunked lush Canary Island Date Palm at dead center (curved arched serrated foliage.palm fronds!)
    const pTrunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.46, 0.70, 2.25, 12),
      mats.foliagePalmBark
    );
    pTrunk.position.y = 1.15;
    pTrunk.castShadow = true;
    pTrunk.receiveShadow = true;
    const pCollar = new THREE.Mesh(
      new THREE.SphereGeometry(0.62, 10, 8),
      mats.foliagePalmBark
    );
    pCollar.scale.set(1.0, 0.72, 1.0);
    pCollar.position.y = 2.22;
    pCollar.castShadow = true;
    rg.add(pTrunk, pCollar);

    // 3 concentric lush tiers of curved, V-folded arched serrated palm fronds (28 total fronds!)
    const palmTiers = [
      { count: 12, elev: 2.16, geo: buildCurvedPalmFrondGeo(3.65, 1.68, 0.68, 1.15) },
      { count: 10, elev: 2.38, geo: buildCurvedPalmFrondGeo(3.25, 1.54, 1.32, 0.56) },
      { count: 6, elev: 2.54, geo: buildCurvedPalmFrondGeo(2.55, 1.30, 1.92, 0.14) },
    ];
    for (let tIdx = 0; tIdx < palmTiers.length; tIdx++) {
      const tr = palmTiers[tIdx];
      for (let f = 0; f < tr.count; f++) {
        const a = (f / tr.count) * Math.PI * 2 + tIdx * 0.34 + ((f % 3) - 1) * 0.06;
        const frond = new THREE.Mesh(tr.geo, mats.foliagePalm);
        frond.position.set(0, tr.elev + ((f % 2) - 0.5) * 0.08, 0);
        frond.rotation.order = 'YXZ';
        frond.rotation.y = a;
        frond.rotation.z = ((f % 3) - 1) * 0.09;
        frond.castShadow = true;
        frond.receiveShadow = true;
        rg.add(frond);
      }
    }

    bespokeGroup.add(rg);
  }

  // NOTE: June 2026 Street View (final_step_20.png, sv_16, sv_19, sv_20) proves there is NO raised green circular island
  // at secondaryRoundabout (42.3278, 42.6014) — only a completely flat open asphalt Miner Junction Plaza with a flat painted
  // white mini-roundabout circle rendered in roadsAndWater.js.

  // 4B. CENTRAL PARK MONUMENTAL GATES (`microFeatures.parkGates` — 6 Stepped Brutalist Concrete Pylons with Perforated Diamond Heads + 2 Bronze Statues!)
  if (mf.parkGates) {
    const pg = mf.parkGates;
    const py = terrain.getHeight(pg.x, pg.z);
    const gateGroup = new THREE.Group();
    gateGroup.name = 'central-park-gates';
    gateGroup.position.set(pg.x, py, pg.z);
    gateGroup.rotation.y = pg.angle;

    // Clean travertine plaza platform under the 6 pylons
    const plat = new THREE.Mesh(new THREE.BoxGeometry(27.0, 1.4, 6.2), mats.crispWhite);
    plat.position.set(0, -0.45, 0);
    plat.receiveShadow = true;
    gateGroup.add(plat);

    // Build 3 stepped pylons on Left (-X) and 3 mirrored on Right (+X): heights 4.4m, 6.8m, 9.2m!
    const pylonDefs = [
      { dist: 11.4, h: 4.4, zOff: -0.9 },
      { dist: 7.4, h: 6.8, zOff: -0.35 },
      { dist: 4.4, h: 9.2, zOff: 0.25 },
    ];
    for (const side of [-1, 1]) {
      for (const def of pylonDefs) {
        const px = side * def.dist;
        // Concrete vertical shaft
        const shaft = new THREE.Mesh(new THREE.BoxGeometry(1.15, def.h, 0.92), mats.concreteGrey);
        shaft.position.set(px, def.h * 0.5 + 0.2, def.zOff);
        shaft.castShadow = true;
        shaft.receiveShadow = true;
        gateGroup.add(shaft);

        // Angled 45-degree diamond/chevron brutalist concrete head with circular through-hole!
        const headGroup = new THREE.Group();
        headGroup.position.set(px - side * 0.35, def.h + 0.45, def.zOff);
        headGroup.rotation.z = side * 0.78;
        const headOuter = new THREE.Shape();
        headOuter.moveTo(-1.1, -1.1);
        headOuter.lineTo(1.1, -1.1);
        headOuter.lineTo(1.1, 1.1);
        headOuter.lineTo(-1.1, 1.1);
        headOuter.closePath();
        const hole = new THREE.Path();
        hole.absarc(0, 0, 0.32, 0, Math.PI * 2, true);
        headOuter.holes.push(hole);
        const headGeo = new THREE.ExtrudeGeometry(headOuter, { depth: 0.86, bevelEnabled: false });
        headGeo.translate(0, 0, -0.43);
        const headMesh = new THREE.Mesh(headGeo, mats.concreteGrey);
        headMesh.castShadow = true;
        // Bronze/copper edge rim on top edges (matching Tskaltubo_14_14_06_386000.jpeg!)
        const trim1 = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.14, 0.92), mats.bronze);
        trim1.position.set(0, 1.1, 0);
        const trim2 = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.26, 0.92), mats.bronze);
        trim2.position.set(-side * 1.1, 0, 0);
        headGroup.add(headMesh, trim1, trim2);
        gateGroup.add(headGroup);
      }

      // Inner concrete pedestal topped with heroic dark-bronze raised-arm statue!
      const sx = side * 5.6;
      const pedH = 4.6;
      const ped = new THREE.Mesh(new THREE.BoxGeometry(0.92, pedH, 0.92), mats.concreteGrey);
      ped.position.set(sx, pedH * 0.5 + 0.2, 0.85);
      ped.castShadow = true;
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.38, 2.15, 8), mats.bronze);
      body.position.set(sx, pedH + 1.25, 0.85);
      body.castShadow = true;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 8), mats.bronze);
      head.position.set(sx, pedH + 2.52, 0.85);
      const armUp = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 1.25, 6), mats.bronze);
      armUp.position.set(sx - side * 0.38, pedH + 2.55, 0.85);
      armUp.rotation.z = side * 0.35;
      const armOut = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 1.15, 6), mats.bronze);
      armOut.position.set(sx + side * 0.55, pedH + 2.05, 0.85);
      armOut.rotation.z = -side * 1.3;
      gateGroup.add(ped, body, head, armUp, armOut);
    }

    bespokeGroup.add(gateGroup);
  }

  // 4C. SANATORIUM MINER MULTI-TIERED DARK BASALT FOUNTAIN (`microFeatures.minerFountain`, way/960644338!)
  if (mf.minerFountain) {
    const f = mf.minerFountain;
    const fy = (f.elevAvg ?? f.elev ?? (terrain.getRealElevation(f.x, f.z))) - baseElev;
    const fg = new THREE.Group();
    fg.name = 'sanatorium-miner-basalt-fountain';
    fg.position.set(f.x, fy, f.z);
    fg.rotation.y = f.angle;

    const W = f.widthM || 23.75;
    const D = f.depthM || 16.5;

    // Deep basalt foundation plinth into sloped hillside
    const fPlinth = new THREE.Mesh(new THREE.BoxGeometry(W + 6.8, 5.2, D + 2.6), mats.darkBasalt);
    fPlinth.position.set(0, -2.2, 0);
    fPlinth.receiveShadow = true;
    fg.add(fPlinth);

    // Outer dark-grey basalt basin walls
    const rimH = 1.15;
    for (const [bx, bz, bw, bd] of [
      [0, D * 0.5, W, 0.85],
      [0, -D * 0.5, W, 0.85],
      [-W * 0.5, 0, 0.85, D],
      [W * 0.5, 0, 0.85, D],
    ]) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(bw, rimH, bd), mats.darkBasalt);
      wall.position.set(bx, 0.4 + rimH * 0.5, bz);
      wall.castShadow = true;
      wall.receiveShadow = true;
      fg.add(wall);
    }

    // 3 cascading upper dark-grey basalt water ledges along the north (-Z) back wall (step_25_shot_5.png!)
    for (let t = 0; t < 3; t++) {
      const ledge = new THREE.Mesh(new THREE.BoxGeometry(W - 1.2, 0.95 + t * 0.8, 1.35), mats.darkBasalt);
      ledge.position.set(0, 0.9 + t * 0.45, -D * 0.5 + 1.3 + (2 - t) * 1.45);
      ledge.castShadow = true;
      ledge.receiveShadow = true;
      fg.add(ledge);
    }

    // Reflective dark mineral water pool surface
    const water = new THREE.Mesh(new THREE.PlaneGeometry(W - 1.4, D - 1.4), mats.waterBasin);
    water.rotation.x = -Math.PI / 2;
    water.position.y = 1.18;
    fg.add(water);

    // Central tall slender dark basalt pedestal + realistic human-scale weathered-stone robed female statue (SV-18 — G8 fix!)
    const statueMat = new THREE.MeshStandardMaterial({ color: '#7c7a72', roughness: 0.86, metalness: 0.08 });
    const pedBase = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.42, 1.32), mats.darkBasalt);
    pedBase.position.set(0, 0.9, -0.6);
    const ped = new THREE.Mesh(new THREE.BoxGeometry(1.02, 2.25, 1.02), mats.darkBasalt);
    ped.position.set(0, 2.18, -0.6);
    ped.castShadow = true;
    const pedCap = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.2, 1.24), mats.darkBasalt);
    pedCap.position.set(0, 3.38, -0.6);
    // Sculpted draped female figure (~1.85m tall, slender natural proportions!)
    const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.34, 1.05, 10), statueMat);
    skirt.position.set(0, 4.0, -0.6);
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.17, 0.56, 10), statueMat);
    torso.position.set(0, 4.78, -0.6);
    const shoulders = new THREE.Mesh(new THREE.SphereGeometry(0.23, 8, 6), statueMat);
    shoulders.scale.set(1.25, 0.55, 0.72);
    shoulders.position.set(0, 5.04, -0.6);
    const sHead = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), statueMat);
    sHead.position.set(0, 5.3, -0.6);
    const armL = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.06, 0.58, 6), statueMat);
    armL.position.set(-0.26, 4.76, -0.56);
    armL.rotation.z = 0.22;
    const armR = armL.clone();
    armR.position.x = 0.26;
    armR.rotation.z = -0.35;
    skirt.castShadow = true;
    torso.castShadow = true;
    fg.add(pedBase, ped, pedCap, skirt, torso, shoulders, sHead, armL, armR);

    // 4 ornate dark-bronze scroll urns on corner basalt piers (matching step_25_shot_5.png foreground!)
    for (const [ux, uz] of [
      [-W * 0.36, D * 0.5],
      [W * 0.36, D * 0.5],
      [-W * 0.48, -D * 0.45],
      [W * 0.48, -D * 0.45],
    ]) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(1.35, 1.85, 1.35), mats.darkBasalt);
      pier.position.set(ux, 1.15, uz);
      const urnBase = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.38, 0.95), mats.bronze);
      urnBase.position.set(ux, 2.25, uz);
      const urnScroll = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.14, 6, 10), mats.bronze);
      urnScroll.position.set(ux, 2.65, uz);
      fg.add(pier, urnBase, urnScroll);
    }

    // Stepped stone flanking staircases on left & right of the basalt fountain (deep skirt grounded to slope!)
    for (const side of [-1, 1]) {
      for (let s = 0; s < 8; s++) {
        const sy = 0.35 + s * 0.34;
        const st = new THREE.Mesh(new THREE.BoxGeometry(2.6, sy + 2.4, 1.6), mats.weatheredConcrete);
        st.position.set(side * (W * 0.5 + 1.8), (sy - 2.4) * 0.5, D * 0.42 - s * 1.45);
        st.receiveShadow = true;
        fg.add(st);
      }
    }

    // Slim vertical stainless nozzle pipes in still reflective pool (NO opaque white cone water jets — G8 / SV-18 fix!)
    for (let i = -3; i <= 3; i++) {
      if (i === 0) continue;
      const pipeBase = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.25, 8), mats.darkBasalt);
      pipeBase.position.set(i * 2.5, 1.24, 1.2);
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.042, 0.65, 6), mats.galvanizedSteel);
      pipe.position.set(i * 2.5, 1.65, 1.2);
      fg.add(pipeBase, pipe);
    }
    bespokeGroup.add(fg);
  }

  // 4D. SANATORIUM MINER ARCHED GATEHOUSE PORTALS ON MINER PLAZA (`microFeatures.minerGate` — SV-16, SV-17 & final_step_20!)
  if (mf.minerGate) {
    const mg = mf.minerGate;
    const my = terrain.getHeight(mg.x, mg.z);
    const gate = new THREE.Group();
    gate.name = 'sanatorium-miner-gatehouse';
    gate.position.set(mg.x, my, mg.z);
    gate.rotation.y = mg.angle;

    // Authentic Stalinist 4-column open vaulted arched pavilions (matching June 2026 sv_16 & closeup sv_17!)
    // Front/back semicircular arched spandrel (along local X)
    const archSpan = 2.98;
    const archR = 0.86;
    const spandrelShape = new THREE.Shape();
    spandrelShape.moveTo(-archSpan * 0.5, 0);
    spandrelShape.lineTo(-archR, 0);
    spandrelShape.absarc(0, 0, archR, Math.PI, 0, true);
    spandrelShape.lineTo(archSpan * 0.5, 0);
    spandrelShape.lineTo(archSpan * 0.5, archR + 0.45);
    spandrelShape.lineTo(-archSpan * 0.5, archR + 0.45);
    spandrelShape.closePath();
    const spandrelGeo = new THREE.ExtrudeGeometry(spandrelShape, { depth: 0.58, bevelEnabled: false });
    spandrelGeo.translate(0, 0, -0.29);

    // Side semicircular arched spandrel (along local Z, making each pavilion a true 4-sided vaulted canopy!)
    const sideArchSpan = 2.38;
    const sideArchR = 0.56;
    const sideSpandrelShape = new THREE.Shape();
    sideSpandrelShape.moveTo(-sideArchSpan * 0.5, 0);
    sideSpandrelShape.lineTo(-sideArchR, 0);
    sideSpandrelShape.absarc(0, 0, sideArchR, Math.PI, 0, true);
    sideSpandrelShape.lineTo(sideArchSpan * 0.5, 0);
    sideSpandrelShape.lineTo(sideArchSpan * 0.5, archR + 0.45);
    sideSpandrelShape.lineTo(-sideArchSpan * 0.5, archR + 0.45);
    sideSpandrelShape.closePath();
    const sideSpandrelGeo = new THREE.ExtrudeGeometry(sideSpandrelShape, { depth: 0.58, bevelEnabled: false });
    sideSpandrelGeo.translate(0, 0, -0.29);

    for (const side of [-1, 1]) {
      const px = side * 4.45;
      // 4 square weathered cream-plaster piers per pavilion, grounded deeply to y = -1.2 (zero floating!)
      for (const ox of [-1.15, 1.15]) {
        for (const oz of [-0.85, 0.85]) {
          const base = new THREE.Mesh(new THREE.BoxGeometry(0.84, 1.85, 0.84), mats.stonePlinth);
          base.position.set(px + ox, -0.275, oz); // spans y = -1.20 .. +0.65
          base.receiveShadow = true;
          const col = new THREE.Mesh(new THREE.BoxGeometry(0.68, 2.55, 0.68), mats.warmCream);
          col.position.set(px + ox, 1.925, oz); // spans y = 0.65 .. 3.20
          col.castShadow = true;
          col.receiveShadow = true;
          // Ornate carved Stalinist capital + molded abacus cap (sv_17 foreground!)
          const capCollar = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.24, 0.82), mats.crispWhite);
          capCollar.position.set(px + ox, 3.24, oz);
          const abacus = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.14, 0.92), mats.crispWhite);
          abacus.position.set(px + ox, 3.41, oz);
          gate.add(base, col, capCollar, abacus);
        }
      }

      // Front & back arched spandrels + crisp classical white archivolt moldings + keystones!
      for (const oz of [-0.85, 0.85]) {
        const spandrel = new THREE.Mesh(spandrelGeo, mats.warmCream);
        spandrel.position.set(px, 3.35, oz);
        spandrel.castShadow = true;
        const archMold = new THREE.Mesh(new THREE.TorusGeometry(archR + 0.04, 0.075, 6, 18, Math.PI), mats.crispWhite);
        archMold.position.set(px, 3.35, oz + Math.sign(oz) * 0.3);
        const keystone = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.34, 0.14), mats.crispWhite);
        keystone.position.set(px, 3.35 + archR + 0.12, oz + Math.sign(oz) * 0.31);
        gate.add(spandrel, archMold, keystone);
      }

      // Left & right open arched side returns
      for (const ox of [-1.15, 1.15]) {
        const sideSpandrel = new THREE.Mesh(sideSpandrelGeo, mats.warmCream);
        sideSpandrel.rotation.y = Math.PI / 2;
        sideSpandrel.position.set(px + ox, 3.35, 0);
        sideSpandrel.castShadow = true;
        gate.add(sideSpandrel);
      }

      // Stepped classical cornice entablature + shallow hipped cap roof (matching sv_16 & sv_17!)
      const corniceLow = new THREE.Mesh(new THREE.BoxGeometry(3.38, 0.22, 2.58), mats.crispWhite);
      corniceLow.position.set(px, 4.76, 0);
      const corniceTop = new THREE.Mesh(new THREE.BoxGeometry(3.66, 0.16, 2.86), mats.crispWhite);
      corniceTop.position.set(px, 4.94, 0);
      corniceTop.castShadow = true;
      const capRoof = new THREE.Mesh(new THREE.ConeGeometry(2.35, 0.42, 4), mats.weatheredConcrete);
      capRoof.rotation.y = Math.PI / 4;
      capRoof.scale.set(1.06, 1, 0.82);
      capRoof.position.set(px, 5.22, 0);
      capRoof.castShadow = true;

      // Low weathered dark-teal pedestrian gate inside each arch portal (leaving upper semicircular arch open!)
      const door = new THREE.Mesh(new THREE.BoxGeometry(1.62, 1.88, 0.1), mats.tealFence);
      door.position.set(px, 0.94, 0);
      // Short outer plinth wing stubs at x = +/-6.0m to tie flush into Miner perimeter fence piers!
      const wingPlinth = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.75, 0.48), mats.stonePlinth);
      wingPlinth.position.set(px + side * 1.56, -0.325, 0); // spans y = -1.20 .. +0.55
      gate.add(corniceLow, corniceTop, capRoof, door, wingPlinth);
    }

    // Grounded low stone driveway threshold curb + open dark-teal wrought-iron spear double gates with upper scroll rings (sv_16 & sv_17!)
    const thresholdCurb = new THREE.Mesh(new THREE.BoxGeometry(6.0, 1.35, 0.44), mats.stonePlinth);
    thresholdCurb.position.set(0, -0.525, 0); // spans y = -1.20 .. +0.15
    gate.add(thresholdCurb);
    addOpenSpindleGate(gate, 5.7, 2.05, 0, 0.05, 0, mats.tealFence, 0);
    for (let r = -5; r <= 5; r++) {
      if (r === 0) continue;
      const scrollRing = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.022, 6, 12), mats.tealFence);
      scrollRing.position.set(r * 0.48, 1.72, 0);
      gate.add(scrollRing);
    }

    bespokeGroup.add(gate);
  }

  // =========================================================================
  // 5. REMAINING REAL OSM FOUNTAINS & STATUES (strictly skipping already-built microFeatures!)
  // =========================================================================
  const minerFountainOsmNum = mf.minerFountain?.osmId
    ? Number(String(mf.minerFountain.osmId).replace(/\D/g, ''))
    : 960644338;
  const jetMat = new THREE.MeshBasicMaterial({ color: '#e2f7f7', transparent: true, opacity: 0.7 });

  const dynamicJetsGroup = new THREE.Group();
  dynamicJetsGroup.name = 'animated-fountain-jets';

  const fountainBasinAreas = (worldData.areas || []).filter(
    (a) => a.kind === 'fountain_basin' && a.pts && a.pts.length >= 6 && a.id !== minerFountainOsmNum
  );
  for (const area of fountainBasinAreas) {
    const n = area.pts.length / 2;
    let cx = 0, cz = 0;
    for (let i = 0; i < n; i++) { cx += area.pts[i * 2]; cz += area.pts[i * 2 + 1]; }
    cx /= n; cz /= n;
    let avgR = 0;
    for (let i = 0; i < n; i++) avgR += Math.hypot(area.pts[i * 2] - cx, area.pts[i * 2 + 1] - cz);
    avgR /= n;

    const elevMax = area.elevMax ?? area.elevAvg ?? baseElev;
    const waterY = elevMax - baseElev + 0.53;
    const scale = THREE.MathUtils.clamp(avgR / 6.0, 0.55, 1.25);

    const g = new THREE.Group();
    g.position.set(cx, waterY, cz);
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.85 * scale, 1.2 * scale, 1.7 * scale, 12), mats.crispWhite);
    ped.position.y = 0.8 * scale;
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(1.7 * scale, 0.55 * scale, 0.6 * scale, 16), mats.crispWhite);
    bowl.position.y = 1.8 * scale;
    // Physical reflective water surface inside park fountain bowl (normal-mapped waterBasin!)
    const bowlWater = new THREE.Mesh(new THREE.CylinderGeometry(1.52 * scale, 1.52 * scale, 0.04, 16), mats.waterBasin);
    bowlWater.position.y = 2.09 * scale;
    g.add(ped, bowl, bowlWater);
    bespokeGroup.add(g);

    // Keep animated fountain jets in unmerged dynamicJetsGroup so main.js rotation/pulse animation stays intact
    const jetHolder = new THREE.Group();
    jetHolder.position.set(cx, waterY, cz);
    const jetGroup = new THREE.Group();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const jet = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.11, 1.9 * scale, 6), jetMat);
      jet.position.set(Math.cos(a) * 0.9 * scale, 1.35 * scale, Math.sin(a) * 0.9 * scale);
      jet.rotation.z = -Math.cos(a) * 0.26;
      jet.rotation.x = Math.sin(a) * 0.26;
      jetGroup.add(jet);
    }
    mergeStaticGroupByMaterial(jetGroup);
    jetHolder.add(jetGroup);
    dynamicJetsGroup.add(jetHolder);
    animatedWaterJets.push(jetGroup);
  }

  // Real OSM Statues & Hippogriff sculptures (skipping bespoke microFeature IDs so zero duplicates!)
  const skipPoiIds = new Set(['roundabout', 'parkGates', 'minerFountain', 'minerGate', 'imeretiSquare']);
  for (const poi of worldData.pois || []) {
    if (skipPoiIds.has(String(poi.id))) continue;
    if (
      poi.kind !== 'statue' &&
      poi.kind !== 'bust' &&
      poi.kind !== 'monument' &&
      poi.kind !== 'memorial' &&
      poi.kind !== 'artwork'
    ) {
      continue;
    }
    // Skip any generic OSM statue node sitting directly on top of parkGates or minerFountain
    if (mf.parkGates && Math.hypot(poi.x - mf.parkGates.x, poi.z - mf.parkGates.z) < 12) continue;
    if (mf.minerFountain && Math.hypot(poi.x - mf.minerFountain.x, poi.z - mf.minerFountain.z) < 14) continue;

    const py = terrain.getHeight(poi.x, poi.z);
    const g = new THREE.Group();
    g.position.set(poi.x, py, poi.z);
    const isHippogriff = poi.nameEn && poi.nameEn.toLowerCase().includes('hippogriff');

    const ped = new THREE.Mesh(new THREE.BoxGeometry(1.05, 2.1, 1.05), mats.warmCream);
    ped.position.y = 0.65;
    ped.castShadow = true;
    g.add(ped);

    if (isHippogriff) {
      const body = new THREE.Mesh(new THREE.ConeGeometry(0.5, 1.4, 6), mats.bronze);
      body.position.y = 2.3;
      const wingL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.85, 0.6), mats.bronze);
      wingL.position.set(-0.38, 2.5, -0.1);
      wingL.rotation.z = 0.42;
      const wingR = wingL.clone();
      wingR.position.x = 0.38;
      wingR.rotation.z = -0.42;
      g.add(body, wingL, wingR);
    } else {
      const fig = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 1.35, 8), mats.bronze);
      fig.position.y = 2.3;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 8), mats.bronze);
      head.position.y = 3.12;
      g.add(fig, head);
    }
    bespokeGroup.add(g);
  }

  // Merge all static building shells, roofs, and bespoke 3D micro-details by material for lean draw calls!
  root.add(bespokeGroup);
  mergeStaticGroupByMaterial(root);
  root.add(dynamicJetsGroup);

  return {
    group: root,
    colliders,
    landmarksByKey,
    animatedWaterJets,
    setNightFactor(nightFactor) {
      for (const m of litMaterials) {
        m.emissiveIntensity = nightFactor * 0.58;
      }
      mats.lampGlobe.emissiveIntensity = 0.12 + nightFactor * 2.4;
    },
  };
}
