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

  // Shared vertex-colored PBR materials collapsing ~40+ opaque untextured solid-color accent materials into 3 draw calls!
  const solidBatchMats = {
    matte: new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.68, metalness: 0.08, envMapIntensity: 1.15 }),
    semiMetal: new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.44, metalness: 0.44, envMapIntensity: 1.28 }),
    brightMetal: new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.30, metalness: 0.80, envMapIntensity: 1.48 }),
  };

  const getSolidBatchMat = (mat) => {
    if (
      !mat ||
      !mat.isMeshStandardMaterial ||
      mat.isMeshPhysicalMaterial ||
      mat.map ||
      mat.normalMap ||
      mat.roughnessMap ||
      mat.metalnessMap ||
      mat.bumpMap ||
      mat.alphaMap ||
      mat.transparent ||
      mat.alphaTest > 0 ||
      mat.side !== THREE.FrontSide ||
      mat.vertexColors ||
      mat.emissiveMap ||
      (mat.emissive && mat.emissive.getHex() !== 0) ||
      mat.userData?.noVertexColorBatch
    ) {
      return null;
    }
    const met = mat.metalness ?? 0;
    if (met >= 0.65) return solidBatchMats.brightMetal;
    if (met >= 0.25) return solidBatchMats.semiMetal;
    return solidBatchMats.matte;
  };

  const shouldSkipNode = (obj) => {
    let cur = obj;
    while (cur && cur !== group) {
      if (skipFn && skipFn(cur)) return true;
      cur = cur.parent;
    }
    return false;
  };

  const pushTriRange = (obj, geo, mat, startIdx, triLen) => {
    if (!mat || triLen <= 0) return;
    const batchMat = getSolidBatchMat(mat);
    const targetMat = batchMat || mat;
    const castKey = obj.castShadow ? 1 : 0;
    let matMap = buckets.get(targetMat);
    if (!matMap) {
      matMap = [null, null];
      buckets.set(targetMat, matMap);
    }
    let bucket = matMap[castKey];
    if (!bucket) {
      bucket = { pos: [], norm: [], uv: [], col: batchMat ? [] : null, castShadow: false, receiveShadow: false };
      matMap[castKey] = bucket;
    }
    if (obj.castShadow) bucket.castShadow = true;
    if (obj.receiveShadow) bucket.receiveShadow = true;

    const pAttr = geo.attributes.position;
    const nAttr = geo.attributes.normal;
    const uvAttr = geo.attributes.uv;
    const idx = geo.index;
    const wm = obj.matrixWorld;
    const flipWinding = wm.determinant() < 0;
    normMat.getNormalMatrix(wm);
    const tileM = !obj.userData.preserveUV && targetMat.userData && targetMat.userData.worldTileMeters ? targetMat.userData.worldTileMeters : 0;
    const cr = batchMat ? mat.color.r : 1;
    const cg = batchMat ? mat.color.g : 1;
    const cb = batchMat ? mat.color.b : 1;

    for (let t = 0; t < triLen; t++) {
      const base = startIdx + t * 3;
      const i0 = idx ? idx.getX(base) : base;
      const i1 = idx ? idx.getX(base + (flipWinding ? 2 : 1)) : base + (flipWinding ? 2 : 1);
      const i2 = idx ? idx.getX(base + (flipWinding ? 1 : 2)) : base + (flipWinding ? 1 : 2);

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
      if (bucket.col) {
        bucket.col.push(cr, cg, cb, cr, cg, cb, cr, cg, cb);
      }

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
    if (!obj.isMesh || !obj.material) return;
    const geo = obj.geometry;
    if (!geo || !geo.attributes || !geo.attributes.position) return;

    const idx = geo.index;
    const totalCount = idx ? idx.count : geo.attributes.position.count;
    if (Array.isArray(obj.material)) {
      const groups = geo.groups;
      if (!groups || groups.length === 0) {
        preserved.push({ obj, bakeWorld: true });
        return;
      }
      for (const grp of groups) {
        const gMat = obj.material[grp.materialIndex];
        const gCount = grp.count === Infinity ? (totalCount - grp.start) : grp.count;
        pushTriRange(obj, geo, gMat, grp.start, Math.floor(gCount / 3));
      }
      return;
    }

    pushTriRange(obj, geo, obj.material, 0, Math.floor(totalCount / 3));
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
      if (b.col) {
        geo.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
      }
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

  function makeCtxFacadeMat(key, fallbackKey, fallbackTint, opts = {}) {
    const tex = textures.facades?.[key];
    const hasTex = Boolean(tex);
    const fbTex = textures.facades?.[fallbackKey] || textures.facades.georgianHouse;
    return makeFacadeMat(hasTex ? key : fallbackKey, hasTex ? tex : fbTex, {
      color: hasTex ? '#ffffff' : fallbackTint,
      fallbackNorm: opts.fallbackNorm || plasterPbr.normal,
      fallbackBump: opts.fallbackBump || bumpTex.stucco,
      bumpScale: opts.bumpScale ?? 0.08,
      roughness: opts.roughness ?? 0.85,
      metalness: opts.metalness ?? 0.02,
      emissive: opts.emissive ?? '#2c2212',
      emissiveIntensity: 0,
      nScale: opts.nScale ?? 0.88,
      weathering: opts.weathering || { variation: 0.045, soffitDarken: 0.80 },
    });
  }

  function makeHeroOptMat(key, fallbackTex, fallbackKey, opts = {}) {
    const tex = heroTex[key];
    const hasTex = Boolean(tex);
    const useKey = hasTex ? key : fallbackKey;
    const useTex = hasTex ? tex : fallbackTex;
    const mergedOpts = { ...opts };
    if (!hasTex && opts.fallbackColor !== undefined) {
      mergedOpts.color = opts.fallbackColor;
    }
    delete mergedOpts.fallbackColor;
    return makeFacadeMat(useKey, useTex, mergedOpts);
  }

  const mats = {
    // Context OSM facades (original 7 + 8 new varied authentic Imeretian facades — zero clone-army repeats!)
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
    georgianHouseCream: makeCtxFacadeMat('georgianHouseCream', 'georgianHouse', '#f0e7d6'),
    georgianHouseOchre: makeCtxFacadeMat('georgianHouseOchre', 'georgianHouse', '#e4d0a6'),
    georgianHousePeach: makeCtxFacadeMat('georgianHousePeach', 'georgianHouse', '#e6c6a8'),
    georgianHouseMint: makeCtxFacadeMat('georgianHouseMint', 'georgianHouse', '#cfe2d8'),
    georgianHouseBalcony: makeCtxFacadeMat('georgianHouseBalcony', 'georgianHouse', '#e5dcd0'),
    georgianBrickStucco: makeCtxFacadeMat('georgianBrickStucco', 'georgianHouse', '#d8b4a0', { roughness: 0.88, nScale: 0.92 }),
    georgianStoneClean: makeCtxFacadeMat('georgianStoneClean', 'georgianStone', '#d6d2c6', { fallbackNorm: normTex.stone, fallbackBump: bumpTex.stone, bumpScale: 0.12 }),
    bazaarShopStall: makeCtxFacadeMat('bazaarShopStall', 'georgianStone', '#ddd4c4', { roughness: 0.84 }),
    // Darkened grounded stone foundation plinth so all buildings anchor heavily into sidewalks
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

    // --- PHASE 2: 28 NEW HERO, TSERETELI, P0 LANDMARK, 26 MAY STADIUM & COLD LAKE PBR MATERIALS ---
    heroMertskhaliGlassTower: makeHeroOptMat('mertskhaliGlassTower', heroTex.marketHallGlass, 'marketHallGlass', {
      physical: true, clearcoat: 1.0, clearcoatRoughness: 0.05, roughness: 0.14, metalness: 0.24, envIntensity: 1.82, aoIntensity: 0.72, nScale: 0.72, fallbackColor: '#4e9678',
    }),
    heroMertskhaliDailyGround: makeHeroOptMat('mertskhaliDailyGround', heroTex.nikalaHotel, 'nikalaHotel', { roughness: 0.72, envIntensity: 1.32 }),
    heroMertskhaliNorthStone: makeHeroOptMat('mertskhaliNorthStone', textures.limestoneAshlar, 'limestone', {
      fallbackNorm: normTex.limestone, roughness: 0.88, nScale: 0.92, fallbackColor: '#d9d0be',
    }),
    heroTsereteli1WhiteHall: makeHeroOptMat('tsereteli1WhiteHall', heroTex.silknet, 'silknet', { roughness: 0.74, envIntensity: 1.28 }),
    heroChveniQalaqi: makeHeroOptMat('chveniQalaqi', heroTex.terracottaGlass, 'terracottaGlass', {
      physical: true, clearcoat: 0.9, clearcoatRoughness: 0.08, roughness: 0.22, metalness: 0.18, envIntensity: 1.65,
    }),
    heroRoko2Hardware: makeHeroOptMat('roko2Hardware', heroTex.magnitiHotel, 'magnitiHotel', { roughness: 0.78, envIntensity: 1.28 }),
    heroCreamShoppingGallery: makeHeroOptMat('creamShoppingGallery', heroTex.publicSchoolAvaliani, 'publicSchoolAvaliani', {
      fallbackNorm: normTex.limestone, roughness: 0.84, nScale: 0.90, fallbackColor: '#e7decb',
    }),
    heroApartHotel: makeHeroOptMat('apartHotelTskaltubo', heroTex.avalianiConcreteBlock, 'avalianiConcreteBlock', {
      roughness: 0.92, nScale: 0.92, weathering: { variation: 0.06, soffitDarken: 0.75, waterStreaks: 0.10 },
    }),
    heroLukaMagiguga: makeHeroOptMat('lukaMagiguga', heroTex.credoBankImereti, 'credoBankImereti', { roughness: 0.68, envIntensity: 1.36 }),
    heroBrickNeoSide: makeHeroOptMat('brickNeoclassicalSide', heroTex.brickNeoclassical, 'brickNeoclassical', {
      roughness: 0.84, nScale: 0.92, fallbackColor: '#d9c5b4',
    }),
    heroSportsCentreVault: makeHeroOptMat('sportsCentreVault', textures.roofAsbestosCorrugated, 'roof', {
      roughness: 0.42, metalness: 0.46, envIntensity: 1.48, fallbackColor: '#c8ced2',
    }),
    heroSportsCentreGlass: makeHeroOptMat('sportsCentreGlass', heroTex.marketHallGlass, 'marketHallGlass', {
      physical: true, clearcoat: 1.0, clearcoatRoughness: 0.06, roughness: 0.16, metalness: 0.22, envIntensity: 1.78, fallbackColor: '#4c9474',
    }),
    heroHotelArgo: makeHeroOptMat('hotelArgo', textures.facades.hotelModern, 'hotelModern', {
      roughness: 0.72, emissive: '#2e2414', emissiveIntensity: 0, envIntensity: 1.34,
    }),
    heroTskaltuboPlaza: makeHeroOptMat('tskaltuboPlaza', heroTex.parkHotel, 'parkHotel', {
      roughness: 0.76, emissive: '#2c2416', emissiveIntensity: 0, envIntensity: 1.32, fallbackColor: '#ebe2d0',
    }),
    heroCultureCentre: makeHeroOptMat('cultureCentre', textures.facades.stalinistGrand, 'stalinistGrand', {
      roughness: 0.82, nScale: 0.90, fallbackColor: '#e6dcc8',
    }),
    heroChurchLimestone: makeHeroOptMat('churchLimestone', textures.limestoneAshlar, 'limestone', {
      fallbackNorm: normTex.limestone, fallbackBump: bumpTex.limestone, bumpScale: 0.12, roughness: 0.84, nScale: 0.92, fallbackColor: '#e5dac2',
      weathering: { variation: 0.045, soffitDarken: 0.78 },
    }),
    heroSanatoriumIveria: makeHeroOptMat('sanatoriumIveria', textures.facades.sanatoriumRuinedOchre, 'sanatoriumRuinedOchre', {
      roughness: 0.86, nScale: 0.92, fallbackColor: '#e6d8bd', weathering: { variation: 0.05, soffitDarken: 0.76, waterStreaks: 0.09 },
    }),
    heroSanatoriumGeolog: makeHeroOptMat('sanatoriumGeolog', textures.facades.sanatoriumRuinedOchre, 'sanatoriumRuinedOchre', {
      roughness: 0.88, nScale: 0.92, fallbackColor: '#ddd0b4', weathering: { variation: 0.055, soffitDarken: 0.76, waterStreaks: 0.11 },
    }),
    heroSanatoriumGelati: makeHeroOptMat('sanatoriumGelati', textures.facades.sanatoriumRuinedOchre, 'sanatoriumRuinedOchre', {
      roughness: 0.86, nScale: 0.92, fallbackColor: '#e2d2b6', weathering: { variation: 0.05, soffitDarken: 0.76, waterStreaks: 0.10 },
    }),
    heroSanatoriumSinatle: makeHeroOptMat('sanatoriumSinatle', textures.facades.sanatoriumRuinedOchre, 'sanatoriumRuinedOchre', {
      roughness: 0.86, nScale: 0.90, fallbackColor: '#dfd4be', weathering: { variation: 0.05, soffitDarken: 0.76, waterStreaks: 0.10 },
    }),
    heroParkHotelRear: makeHeroOptMat('parkHotelRear', heroTex.parkHotel, 'parkHotel', {
      roughness: 0.78, emissive: '#2a2214', emissiveIntensity: 0, envIntensity: 1.28,
    }),
    heroBaratashviliCivic: makeHeroOptMat('baratashviliCivic', textures.facades.stalinistGrand, 'stalinistGrand', {
      roughness: 0.80, fallbackColor: '#ebe4d8',
    }),
    heroCafeRetroNk: makeHeroOptMat('cafeRetroNk', heroTex.khinkaliHouse, 'khinkaliHouse', {
      roughness: 0.82, fallbackColor: '#e2d3bc',
    }),
    heroStadiumSwPavilion: makeHeroOptMat('stadiumSwPavilion', textures.facades.stalinistGrand, 'stalinistGrand', {
      roughness: 0.82, nScale: 0.90, fallbackColor: '#e6d7be',
    }),
    heroStadiumWallScallop: makeHeroOptMat('stadiumWallScallop', textures.sidewalkConcrete, 'sidewalk', {
      fallbackNorm: normTex.sidewalk, roughness: 0.92, nScale: 0.85, fallbackColor: '#a8a69d',
      weathering: { variation: 0.06, soffitDarken: 0.76, waterStreaks: 0.12 },
    }),
    heroStadiumScoreboard: (() => {
      if (heroTex.stadiumScoreboard) {
        return new THREE.MeshStandardMaterial({
          map: heroTex.stadiumScoreboard,
          emissiveMap: heroTex.stadiumScoreboard,
          emissive: new THREE.Color('#ffffff'),
          emissiveIntensity: 0.35,
          roughness: 0.32,
          metalness: 0.12,
        });
      }
      const fbTex = makeSignTex({
        w: 1024,
        h: 384,
        bg: '#0c1614',
        fg: '#f6d458',
        accent: '#6ef0a4',
        borderColor: '#2d6e54',
        topText: '26 მაისის სახელობის სტადიონი',
        bottomText: 'FC SAMGURALI   2  :  0   GUESTS',
        topSize: 48,
        bottomSize: 40,
      });
      return new THREE.MeshStandardMaterial({
        map: fbTex,
        emissiveMap: fbTex,
        emissive: new THREE.Color('#ffffff'),
        emissiveIntensity: 0.38,
        roughness: 0.30,
        metalness: 0.12,
      });
    })(),
    heroLakesideRestaurant: makeHeroOptMat('lakesideRestaurant', heroTex.marketHallGlass, 'marketHallGlass', {
      physical: true, clearcoat: 1.0, clearcoatRoughness: 0.05, roughness: 0.12, metalness: 0.24, envIntensity: 1.88, fallbackColor: '#247c5b',
    }),
    heroChefCafeKiosk: makeHeroOptMat('chefCafeKiosk', heroTex.cleanHouseFastFood, 'cleanHouseFastFood', {
      roughness: 0.74, envIntensity: 1.28,
    }),

    // Architectural, Stadium & Cold Lake shared accent materials (lean single-bucket merging!)
    emeraldGlass: new THREE.MeshPhysicalMaterial({
      color: '#2e7d60',
      roughness: 0.09,
      metalness: 0.18,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      reflectivity: 0.96,
      envMapIntensity: 1.90,
    }),
    blueGlass: new THREE.MeshPhysicalMaterial({
      color: '#265c8a',
      roughness: 0.09,
      metalness: 0.18,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      reflectivity: 0.95,
      envMapIntensity: 1.85,
    }),
    creamTuff: makeStoneMat(textures.materials?.limestoneAshlar || textures.limestoneAshlar || null, '#dcd5c6', 'limestone', {
      nScale: 0.82, roughness: 0.88, ormRoughness: 0.96, metalness: 0.02, aoIntensity: 0.72, tileMeters: 3.6,
      weathering: { variation: 0.05, soffitDarken: 0.76, waterStreaks: 0.09 },
    }),
    redBrick: makeStuccoMat('#a84d3c', { roughness: 0.88, nScale: 0.62, variation: 0.065, soffitDarken: 0.76, tileMeters: 2.4 }),
    orangeAccent: new THREE.MeshStandardMaterial({ color: '#e26a28', roughness: 0.50, metalness: 0.08, envMapIntensity: 1.15 }),
    fenceDarkGreen: new THREE.MeshStandardMaterial({ color: '#134e32', roughness: 0.56, metalness: 0.36, envMapIntensity: 1.20 }),
    seatBlue: new THREE.MeshStandardMaterial({ color: '#1b5eb8', roughness: 0.42, metalness: 0.08, envMapIntensity: 1.18 }),
    seatRed: new THREE.MeshStandardMaterial({ color: '#c42b2e', roughness: 0.44, metalness: 0.08, envMapIntensity: 1.15 }),
    skyBlueBooth: new THREE.MeshStandardMaterial({ color: '#3998d6', roughness: 0.46, metalness: 0.18, envMapIntensity: 1.25 }),
    darkTimber: makeStuccoMat('#463428', { roughness: 0.84, nScale: 0.48, variation: 0.055, soffitDarken: 0.74, tileMeters: 2.2 }),
    canvasWhite: makeStuccoMat('#f4efe4', { roughness: 0.86, nScale: 0.24, variation: 0.03, soffitDarken: 0.84, tileMeters: 3.0 }),
    bambooFence: makeStoneMat(textures.materials?.bambooFence || null, textures.materials?.bambooFence ? '#e8dec8' : '#b89b62', 'stone', {
      nScale: 0.78, roughness: 0.86, metalness: 0.02, aoIntensity: 0.72, tileMeters: 2.4,
      weathering: { variation: 0.05, soffitDarken: 0.78 },
    }),
    goalNetWhite: new THREE.MeshStandardMaterial({
      color: '#eef2f0',
      roughness: 0.82,
      metalness: 0.0,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
    }),
    ballStopGreen: new THREE.MeshStandardMaterial({
      color: '#2c6838',
      roughness: 0.85,
      metalness: 0.05,
      transparent: true,
      opacity: 0.36,
      side: THREE.DoubleSide,
    }),
    stadiumLampGlow: new THREE.MeshStandardMaterial({
      color: '#fffdf2',
      emissive: '#fff4cf',
      emissiveIntensity: 0.85,
      roughness: 0.2,
    }),
    lampGlobe: new THREE.MeshStandardMaterial({ color: '#fff8e8', emissive: '#ffd58a', emissiveIntensity: 0.12, roughness: 0.22 }),
    // Deeply recessed window glass with subtle evening interior glow + shadowed masonry reveal & Georgian wooden shutters
    windowGlassWarm: new THREE.MeshPhysicalMaterial({
      color: '#192832',
      emissive: '#ffcf86',
      emissiveIntensity: 0,
      roughness: 0.08,
      metalness: 0.12,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      reflectivity: 0.95,
      envMapIntensity: 1.82,
    }),
    windowRevealDark: new THREE.MeshStandardMaterial({ color: '#1b1f22', roughness: 0.94, metalness: 0.02 }),
    shutterSage: new THREE.MeshStandardMaterial({ color: '#4d6c58', roughness: 0.78, metalness: 0.04 }),
    shutterTeal: new THREE.MeshStandardMaterial({ color: '#2b5d5e', roughness: 0.76, metalness: 0.05 }),
    shutterWood: new THREE.MeshStandardMaterial({ color: '#6b4931', roughness: 0.80, metalness: 0.04 }),
    shutterCream: new THREE.MeshStandardMaterial({ color: '#ded5c0', roughness: 0.78, metalness: 0.03 }),
    shutterBurgundy: new THREE.MeshStandardMaterial({ color: '#6e2d32', roughness: 0.78, metalness: 0.04 }),
  };

  const litMaterials = [
    mats.hotelModern,
    mats.georgianHouse,
    mats.georgianHouseCream,
    mats.georgianHouseOchre,
    mats.georgianHousePeach,
    mats.georgianHouseMint,
    mats.georgianHouseBalcony,
    mats.heroParkHotel,
    mats.heroParkHotelRear,
    mats.heroPrometheus,
    mats.heroCentralHotel,
    mats.heroHotelArgo,
    mats.heroTskaltuboPlaza,
    mats.windowGlassWarm,
  ];

  // Batched geometry buckets for non-hero context OSM buildings + varied roof trim
  const wallBuckets = {};
  for (const key of [
    'stalinistGrand',
    'sanatoriumRuinedOchre',
    'sanatoriumRuinedBlue',
    'sovietModernist',
    'hotelModern',
    'georgianHouse',
    'georgianStone',
    'georgianHouseCream',
    'georgianHouseOchre',
    'georgianHousePeach',
    'georgianHouseMint',
    'georgianHouseBalcony',
    'georgianBrickStucco',
    'georgianStoneClean',
    'bazaarShopStall',
    'stonePlinth',
    'warmCream',
    'ochreStucco',
    'peachStucco',
    'mintStucco',
    'sandstoneStucco',
    'terracottaStucco',
    'paleYellowStucco',
    'magnoliaStucco',
    'limestoneAshlar',
    'weatheredConcrete',
    'concreteGrey',
    'crispWhite',
    'redBrick',
  ]) {
    wallBuckets[key] = { pos: [], norm: [], uv: [], idx: [] };
  }
  const roofBuckets = {
    terracotta: { pos: [], norm: [], uv: [], idx: [] },
    minerRust: { pos: [], norm: [], uv: [], idx: [] },
    charcoal: { pos: [], norm: [], uv: [], idx: [] },
    lightMetal: { pos: [], norm: [], uv: [], idx: [] },
    emerald: { pos: [], norm: [], uv: [], idx: [] },
    flat: { pos: [], norm: [], uv: [], idx: [] },
    eaveTrim: { pos: [], norm: [], uv: [], idx: [] },
    eaveTrimDark: { pos: [], norm: [], uv: [], idx: [] },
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

      // Sloped gable rake bargeboard trim & recessed attic vent/oculus on clean gable ends
      if (!isJerkinhead) {
        const rakeLen = Math.hypot(halfW, gh + eaveDrop);
        for (const s of [-1, 1]) {
          const barge = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.20, rakeLen), trimMat);
          barge.position.set(endSide * (halfL - 0.04), (gh - eaveDrop) * 0.5 - 0.04, s * halfW * 0.5);
          barge.rotation.x = s * slopeAng;
          roofGroup.add(barge);
        }
        if (gableH >= 1.2 && spanW >= 5.2) {
          const vx = endSide * (spanL * 0.5 + 0.02);
          const vy = gableH * 0.44;
          const vRing = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.065, 6, 12), trimMat);
          vRing.rotation.y = Math.PI / 2;
          vRing.position.set(vx + endSide * 0.04, vy, 0);
          const vBack = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.06, 10), mats.windowRevealDark);
          vBack.rotation.z = Math.PI / 2;
          vBack.position.set(vx, vy, 0);
          roofGroup.add(vRing, vBack);
        }
      } else {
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

  // Clean PBR plaster/stucco/stone/concrete wall skins for context buildings so 3D recessed windows,
  // shutters, sills, lintels & balconies provide real architectural depth instead of flat 2D window wallpaper!
  const CONTEXT_HOUSE_STYLES = [
    'warmCream',
    'ochreStucco',
    'peachStucco',
    'mintStucco',
    'sandstoneStucco',
    'paleYellowStucco',
    'magnoliaStucco',
    'terracottaStucco',
    'limestoneAshlar',
  ];
  const CONTEXT_SHOP_STYLES = [
    'warmCream',
    'sandstoneStucco',
    'limestoneAshlar',
    'ochreStucco',
    'crispWhite',
    'peachStucco',
  ];
  const CONTEXT_MODERN_STYLES = [
    'weatheredConcrete',
    'concreteGrey',
    'sandstoneStucco',
    'warmCream',
    'limestoneAshlar',
  ];
  const CONTEXT_ROOF_KEYS = [
    'terracotta',
    'terracotta',
    'terracotta',
    'minerRust',
    'minerRust',
    'lightMetal',
    'lightMetal',
    'charcoal',
    'emerald',
  ];
  const CONTEXT_ROOF_MATS = {
    terracotta: mats.roofTerracotta,
    minerRust: mats.roofMinerRust,
    lightMetal: mats.roofLightMetal,
    charcoal: mats.roofCharcoalSeam,
    emerald: mats.roofEmeraldGreen,
    flat: mats.roofFlat,
  };

  function hashBuildingId(id) {
    const n = Math.abs(Math.imul((id || 1) | 0, 2654435761));
    return (n ^ (n >>> 15)) >>> 0;
  }

  function pickContextStyle(b) {
    const h = hashBuildingId(b.id);
    if (b.kind === 'church' || b.style === 'church') return 'limestoneAshlar';
    if (b.kind === 'hotel' || b.style === 'hotel') return 'warmCream';
    if (b.style === 'stalinist' || b.style === 'bathhouse') {
      return b.ab ? 'ochreStucco' : 'warmCream';
    }
    if (b.kind === 'commercial' && (b.heightM || 0) <= 6.8) {
      return CONTEXT_SHOP_STYLES[h % CONTEXT_SHOP_STYLES.length];
    }
    if (b.style === 'modernist' || b.kind === 'apartment' || b.kind === 'commercial' || b.kind === 'civic') {
      if (b.ab) return 'weatheredConcrete';
      return CONTEXT_MODERN_STYLES[h % CONTEXT_MODERN_STYLES.length];
    }
    return CONTEXT_HOUSE_STYLES[h % CONTEXT_HOUSE_STYLES.length];
  }

  function pickContextRoofKey(b) {
    const h = hashBuildingId((b.id || 1) ^ 0x9e3779b9);
    return CONTEXT_ROOF_KEYS[h % CONTEXT_ROOF_KEYS.length];
  }

  // Deterministic ID overrides for unnamed P0 buildings so ZERO arterial or landmark buildings fall back to generic boxes
  const BY_ID_FACADE_OVERRIDE = {
    1474267982: 'apart_hotel_tskaltubo',
    801354941: 'credo_bank_tsereteli',
    810171162: 'tone_bakery_26maisi',
    798872217: 'sanatorium_metallurg',
    798872243: 'rustaveli_4_block',
    798872225: 'baratashvili_south_civic',
    1473815068: 'east_modernist_block',
    1474694411: 'stadium_sw_kiosk',
    1474694412: 'stadium_sw_kiosk',
  };

  // Hero building material, multi-face sideFront & roof configuration lookup (95+ Street-View-matched landmarks & street facades!)
  const HERO_CFG = {
    magnolia: { sideMat: mats.warmCream, frontMat: mats.heroMagnolia, roofMat: mats.roofCharcoalSeam, roofMode: 'flat', singleFront: true, frontMode: 'allFront', plinthMat: mats.stonePlinth },
    park_hotel: { sideMat: mats.heroParkHotel, frontMat: mats.heroParkHotel, roofMat: mats.roofCharcoalSeam, roofMode: 'hipped', uTile: 12, vTile: 8.8 },
    brutalist_breeze: { sideMat: mats.concreteGrey, frontMat: mats.concreteGrey, roofMat: mats.roofFlat, roofMode: 'flat', skipDefaultShell: true },
    brick_neoclassical: { sideMat: mats.heroBrickNeoSide, frontMat: mats.heroBrickNeo, roofMat: mats.roofTerracotta, roofMode: 'hipped', singleFront: true, frontMode: 'allFront', uTile: 12, vTile: 8.6 },
    orion_basrelief: { sideMat: mats.warmCream, frontMat: mats.heroOrionRelief, roofMat: mats.roofFlat, roofMode: 'flat', singleFront: true, frontMode: 'streetEdgeOnly' },
    hotel_prometheus: { sideMat: mats.heroPrometheus, frontMat: mats.heroPrometheus, roofMat: mats.roofFlat, roofMode: 'flat', uTile: 13, vTile: 14.5 },
    terracotta_fin_hall: { skipDefaultShell: true },
    old_univermag: { sideMat: mats.heroUnivermag, frontMat: mats.heroUnivermag, roofMat: mats.roofFlat, roofMode: 'flat', skipDefaultShell: true },
    sanatorium_miner: { sideMat: mats.heroMiner, frontMat: mats.heroMiner, roofMat: mats.roofMinerRust, roofMode: 'hipped', uTile: 22, vTile: 17.5, overhang: 0.72, hipInset: 3.4 },
    hotel_tbilisi: { sideMat: mats.warmCream, frontMat: mats.warmCream, roofMat: mats.roofTerracotta, roofMode: 'flat' },

    // --- AKAKI TSERETELI ST NEIGHBORS & MERTSKHALI CORRIDOR ---
    tsereteli_1_retail: { sideMat: mats.crispWhite, frontMat: mats.heroTsereteli1WhiteHall, roofMat: mats.roofLightMetal, roofMode: 'hipped', singleFront: true, overhang: 0.56 },
    chveni_qalaqi: { sideMat: mats.warmCream, frontMat: mats.heroChveniQalaqi, roofMat: mats.roofBurgundyMetal, roofMode: 'hipped', singleFront: true, overhang: 0.62 },
    tsereteli_5_block: { sideMat: mats.warmCream, frontMat: mats.heroRoko2Hardware, roofMat: mats.roofCharcoalSeam, roofMode: 'gabled', singleFront: true, heightOverride: 9.4 },
    apart_hotel_tskaltubo: { sideMat: mats.heroApartHotel, frontMat: mats.heroApartHotel, roofMat: mats.roofFlat, roofMode: 'flat', skipDefaultShell: true, heightOverride: 13.2 },
    credo_bank_tsereteli: {
      sideMat: mats.crispWhite,
      frontMat: mats.crispWhite,
      sideFront: { bearingDeg: 266, mat: mats.heroCredoBank, minDot: 0.72 },
      roofMat: mats.roofFlat,
      roofMode: 'flat',
      singleFront: true,
      heightOverride: 4.8,
    },
    tone_bakery_26maisi: {
      sideMat: mats.warmCream,
      frontMat: mats.warmCream,
      sideFront: { bearingDeg: 339, mat: mats.bazaarShopStall, minDot: 0.72 },
      roofMat: mats.roofTerracotta,
      roofMode: 'hipped',
      heightOverride: 4.8,
    },

    // --- ALL 44+ LADO AVALIANI STREET & IMERETI SQUARE BUILDINGS (11 Generic Leaks FIXED!) ---
    avaliani_miner_corner_wall: { sideMat: mats.ochreStucco, frontMat: mats.ochreStucco, roofMat: mats.roofLightMetal, roofMode: 'hipped' },
    avaliani_house_ochre_stairs: {
      sideMat: mats.ochreStucco,
      frontMat: mats.heroHouseOchreStairs,
      roofMat: mats.roofLightMetal,
      roofMode: 'hipped',
      singleFront: true,
      frontMode: 'streetEdgeOnly',
    },
    avaliani_house_cream_jerkinhead: { sideMat: mats.warmCream, frontMat: mats.heroHouseCreamJerkinhead, roofMat: mats.roofLightMetal, roofMode: 'jerkinhead', gableAxis: 'v', singleFront: true },
    avaliani_house_terracotta_gable: { sideMat: mats.terracottaStucco, frontMat: mats.heroHouseTerracottaGable, roofMat: mats.roofCharcoalSeam, roofMode: 'gabled', singleFront: true, frontMode: 'streetEdgeOnly' },
    avaliani_house_terracotta_hip: { sideMat: mats.warmCream, frontMat: mats.heroHouseTerracottaHip, roofMat: mats.roofTerracotta, roofMode: 'hipped', singleFront: true },
    avaliani_house_mint_bay: { sideMat: mats.mintStucco, frontMat: mats.heroHouseMintBay, roofMat: mats.roofLightMetal, roofMode: 'hipped', singleFront: true, frontMode: 'allFront' },
    avaliani_charcoal_gable: { sideMat: mats.peachStucco, frontMat: mats.peachStucco, roofMat: mats.roofDarkCharcoal, roofMode: 'gabled' },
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
    avaliani_rear_outbuilding: { sideMat: mats.warmCream, frontMat: mats.warmCream, roofMat: mats.roofTerracotta, roofMode: 'hipped', heightOverride: 4.6 },
    avaliani_concrete_block: { sideMat: mats.weatheredConcrete, frontMat: mats.weatheredConcrete, roofMat: mats.roofFlat, roofMode: 'flat' },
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
      sideMat: mats.heroCreamShoppingGallery,
      frontMat: mats.heroCleanHouse,
      sideFront: { bearingDeg: 88, mat: mats.heroCreamShoppingGallery, minDot: 0.72, tileMeters: 18.0 },
      roofMat: mats.roofFlat,
      roofMode: 'flat',
      singleFront: true,
      uTile: 14,
      vTile: 4.6,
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
    magniti_rear_wing: { sideMat: mats.sandstoneStucco, frontMat: mats.sandstoneStucco, roofMat: mats.roofBurgundyMetal, roofMode: 'hipped' },
    public_school_avaliani: { sideMat: mats.limestoneAshlar, frontMat: mats.heroPublicSchool, roofMat: mats.roofFlat, roofMode: 'flat', singleFront: true, frontMode: 'streetEdgeOnly' },
    bank_of_georgia_sesili: { sideMat: mats.warmCream, frontMat: mats.heroBankOfGeorgiaSesili, roofMat: mats.roofBurgundyMetal, roofMode: 'hipped', overhang: 0.65, singleFront: true },
    market_sesili: { sideMat: mats.sesiliWeatheredPlaster, frontMat: mats.heroSesili, roofMat: mats.roofFlat, roofMode: 'flat', singleFront: true, uTile: 5.5, vTile: 4.5 },
    avaliani_courtyard_block: { sideMat: mats.warmCream, frontMat: mats.warmCream, roofMat: mats.roofTerracotta, roofMode: 'hipped' },
    credo_bank_imereti: { sideMat: mats.warmCream, frontMat: mats.heroLukaMagiguga, roofMat: mats.roofMinerRust, roofMode: 'hipped', overhang: 0.72, singleFront: true, heightOverride: 8.6 },
    nikala_hotel: { sideMat: mats.heroNikalaHotel, frontMat: mats.heroNikalaHotel, roofMat: mats.roofEmeraldGreen, roofMode: 'hipped', skipDefaultShell: true },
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
    bazaar_hall_west: { sideMat: mats.warmCream, frontMat: mats.heroBazaarHallWest, roofMat: mats.roofTerracotta, roofMode: 'hipped', singleFront: true, frontMode: 'streetEdgeOnly', hipInset: 2.2 },
    market_west_annex_2f: { sideMat: mats.limestoneAshlar, frontMat: mats.heroWestStoneHall, roofMat: mats.roofAsbestos, roofMode: 'flat' },
    busstation_annex: { sideMat: mats.weatheredConcrete, frontMat: mats.weatheredConcrete, roofMat: mats.roofFlat, roofMode: 'flat' },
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
    avaliani_south_hedge_house: { sideMat: mats.terracottaStucco, frontMat: mats.heroHouseRedTerracotta, roofMat: mats.roofAsbestos, roofMode: 'gabled', singleFront: true },
    avaliani_west_peach_house: { sideMat: mats.peachStucco, frontMat: mats.heroWestPeachHouse, roofMat: mats.roofAsbestos, roofMode: 'gabled', gableAxis: 'v', singleFront: true },

    // --- ALL NAMED P0 PERIMETER LANDMARKS & HISTORIC SANATORIUMS / BATHHOUSES ---
    church_transfiguration: { skipDefaultShell: true },
    sports_centre: { skipDefaultShell: true },
    community_centre: { sideMat: mats.warmCream, frontMat: mats.warmCream, roofMat: mats.roofMinerRust, roofMode: 'hipped', overhang: 0.65, hipInset: 2.8 },
    hotel_argo: { sideMat: mats.heroHotelArgo, frontMat: mats.heroHotelArgo, roofMat: mats.roofEmeraldGreen, roofMode: 'mansard', uTile: 14, vTile: 11.2 },
    tskaltubo_plaza: { sideMat: mats.warmCream, frontMat: mats.warmCream, roofMat: mats.roofBurgundyMetal, roofMode: 'mansard' },
    sanatorium_iveria: { sideMat: mats.warmCream, frontMat: mats.warmCream, roofMat: mats.roofMinerRust, roofMode: 'hipped', overhang: 0.68, hipInset: 3.2 },
    sanatorium_geolog: { sideMat: mats.ochreStucco, frontMat: mats.ochreStucco, roofMat: mats.roofMinerRust, roofMode: 'hipped', overhang: 0.68, hipInset: 3.2 },
    sanatorium_gelati: { sideMat: mats.warmCream, frontMat: mats.warmCream, roofMat: mats.roofMinerRust, roofMode: 'hipped', overhang: 0.72, hipInset: 3.4 },
    sanatorium_sinatle: { sideMat: mats.sandstoneStucco, frontMat: mats.sandstoneStucco, roofMat: mats.roofMinerRust, roofMode: 'hipped', overhang: 0.65, hipInset: 2.8 },
    sanatorium_imereti: { sideMat: mats.ochreStucco, frontMat: mats.ochreStucco, roofMat: mats.roofMinerRust, roofMode: 'hipped', overhang: 0.65, hipInset: 3.0 },
    sanatorium_metallurg: { sideMat: mats.warmCream, frontMat: mats.warmCream, roofMat: mats.roofMinerRust, roofMode: 'hipped', overhang: 0.68, hipInset: 3.0 },
    cafe_retro_nk: { sideMat: mats.warmCream, frontMat: mats.heroCafeRetroNk, roofMat: mats.roofCharcoalSeam, roofMode: 'hipped', singleFront: true, overhang: 0.62 },
    rustaveli_4_block: { sideMat: mats.warmCream, frontMat: mats.warmCream, roofMat: mats.roofCharcoalSeam, roofMode: 'hipped', overhang: 0.58 },
    baratashvili_south_civic: { sideMat: mats.limestoneAshlar, frontMat: mats.limestoneAshlar, roofMat: mats.roofFlat, roofMode: 'flat' },
    east_modernist_block: { sideMat: mats.weatheredConcrete, frontMat: mats.weatheredConcrete, roofMat: mats.roofFlat, roofMode: 'flat' },
    bathhouse_5: { sideMat: mats.warmCream, frontMat: mats.warmCream, roofMat: mats.roofCopperScallop, roofMode: 'hipped', overhang: 0.68, hipInset: 3.2 },
    bathhouse_2: { sideMat: mats.ochreStucco, frontMat: mats.ochreStucco, roofMat: mats.roofMinerRust, roofMode: 'hipped', overhang: 0.62, hipInset: 2.8 },
    bathhouse_1: { sideMat: mats.warmCream, frontMat: mats.warmCream, roofMat: mats.roofTerracotta, roofMode: 'hipped', overhang: 0.58, hipInset: 2.4 },
    sami_datvi: { sideMat: mats.sandstoneStucco, frontMat: mats.sandstoneStucco, roofMat: mats.roofTerracotta, roofMode: 'hipped', overhang: 0.56 },

    // --- 26 MAY STADIUM STRUCTURES ---
    stadium_north_grandstand: { skipDefaultShell: true },
    stadium_west_grandstand: { skipDefaultShell: true },
    stadium_vip_pavilion: { skipDefaultShell: true },
    stadium_west_pavilion: { skipDefaultShell: true },
    stadium_clubhouse: { sideMat: mats.crispWhite, frontMat: mats.crispWhite, roofMat: mats.roofCharcoalSeam, roofMode: 'hipped', overhang: 0.64, hipInset: 2.6 },
    stadium_south_gatehouse: { sideMat: mats.warmCream, frontMat: mats.warmCream, roofMat: mats.roofCharcoalSeam, roofMode: 'hipped', overhang: 0.54 },
    stadium_sw_kiosk: { sideMat: mats.crispWhite, frontMat: mats.crispWhite, roofMat: mats.roofCharcoalSeam, roofMode: 'hipped', overhang: 0.48 },
    stadium_sw_pavilion: { sideMat: mats.warmCream, frontMat: mats.warmCream, roofMat: mats.roofTerracotta, roofMode: 'hipped', overhang: 0.65, hipInset: 2.8 },

    // --- COLD LAKE / TSIVI TBA STRUCTURES ---
    lakeside_restaurant: { skipDefaultShell: true },
    chef_cafe_kiosk: { sideMat: mats.darkTimber, frontMat: mats.heroChefCafeKiosk, roofMat: mats.roofDarkCharcoal, roofMode: 'flat', singleFront: true },
    lakeside_pavilion_north: { sideMat: mats.crispWhite, frontMat: mats.crispWhite, roofMat: mats.roofTerracotta, roofMode: 'hipped', overhang: 0.65 },
    lakeside_pavilion_east: { sideMat: mats.warmCream, frontMat: mats.warmCream, roofMat: mats.roofCharcoalSeam, roofMode: 'hipped', overhang: 0.65 },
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
  // 2. EXTRUDE ALL 227 REAL OSM BUILDINGS WITH EXACT 1:1 ALTITUDES & HOLES
  // =========================================================================
  const heroShellGroup = new THREE.Group();
  heroShellGroup.name = 'hero-footprint-shells';
  const heroBuildings = [];
  const contextRoofSpecs = [];

  // Precompute lightweight 2D AABBs for all buildings so 3D windows/balconies/porches
  // skip hidden shared party walls and never clip into adjacent structures!
  const buildingAABBs = [];
  for (const b of worldData.buildings || []) {
    if (!b.pts || b.pts.length < 6) continue;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < b.pts.length; i += 2) {
      const px = b.pts[i], pz = b.pts[i + 1];
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (pz < minZ) minZ = pz;
      if (pz > maxZ) maxZ = pz;
    }
    buildingAABBs.push({ b, minX, maxX, minZ, maxZ });
  }

  function isPointBlockedByOtherBuilding(selfB, px, pz, pad = 0.35) {
    for (let i = 0; i < buildingAABBs.length; i++) {
      const entry = buildingAABBs[i];
      if (entry.b === selfB) continue;
      if (px < entry.minX - pad || px > entry.maxX + pad || pz < entry.minZ - pad || pz > entry.maxZ + pad) continue;
      if (pointInFlatPoly(px, pz, entry.b.pts)) return true;
      if (pad > 0.1) {
        if (
          pointInFlatPoly(px + pad, pz, entry.b.pts) ||
          pointInFlatPoly(px - pad, pz, entry.b.pts) ||
          pointInFlatPoly(px, pz + pad, entry.b.pts) ||
          pointInFlatPoly(px, pz - pad, entry.b.pts)
        ) {
          return true;
        }
      }
    }
    return false;
  }

  function isEdgeExposed(b, x0, z0, x1, z1, nx, nz, probeDist = 1.25) {
    let blockedCount = 0;
    for (const t of [0.25, 0.5, 0.75]) {
      const px = x0 + (x1 - x0) * t + nx * probeDist;
      const pz = z0 + (z1 - z0) * t + nz * probeDist;
      if (isPointBlockedByOtherBuilding(b, px, pz, 0.25)) blockedCount++;
    }
    return blockedCount < 2;
  }

  function isEdgeClearForProjection(b, mx, mz, nx, nz, dist = 2.2) {
    return !isPointBlockedByOtherBuilding(b, mx + nx * dist, mz + nz * dist, 0.45);
  }

  for (const b of worldData.buildings || []) {
    if (!b.pts || b.pts.length < 6) continue;
    const holes = (b.holes || []).filter((h) => h.length >= 6);
    const effFacadeId = b.facadeId || BY_ID_FACADE_OVERRIDE[b.id] || '';
    const cfg = effFacadeId ? HERO_CFG[effFacadeId] : null;

    const groundMinY = (b.groundMin ?? b.groundAvg ?? baseElev) - baseElev;
    const groundAvgY = (b.groundAvg ?? baseElev) - baseElev;
    const groundMaxY = (b.groundMax ?? b.groundAvg ?? baseElev) - baseElev;
    const heightM = Math.max(3.4, cfg?.heightOverride ?? b.heightM ?? 8.0);
    const roofTopY = cfg?.heightOverride !== undefined
      ? groundAvgY + heightM
      : (b.roofTopElev !== undefined ? b.roofTopElev : (b.groundAvg ?? baseElev) + heightM) - baseElev;
    const foundationBottomY = groundMinY - 2.8;
    const plinthTopY = Math.min(roofTopY - 1.8, groundAvgY + 0.14);

    const isHippedHero = cfg && cfg.roofMode === 'hipped';
    const isMansardHero = cfg && cfg.roofMode === 'mansard';

    const nVerts = b.pts.length / 2;
    const isContextHip =
      !cfg && !holes.length && (b.roofStyle === 'hipped' || b.roofStyle === 'gabled') && nVerts <= 14 && (b.areaM2 ?? 999) < 720;

    // Give 4-vertex residential context houses authentic Georgian roof diversity (hipped, gabled & jerkinhead!)
    const ctxHash = hashBuildingId(b.id);
    let ctxRoofMode = 'flat';
    if (!cfg && isContextHip) {
      if (nVerts === 4 && b.frontEdge && (b.areaM2 ?? 0) >= 38 && (b.areaM2 ?? 999) <= 280) {
        const rm = ctxHash % 5;
        ctxRoofMode = rm === 1 ? 'gabled' : rm === 3 ? 'jerkinhead' : 'hipped';
      } else {
        ctxRoofMode = 'hipped';
      }
    }

    const roofRise = isHippedHero
      ? Math.min(2.6, Math.max(1.3, (b.r || 10) * 0.13))
      : isMansardHero
        ? Math.min(2.4, heightM * 0.23)
        : ctxRoofMode === 'hipped'
          ? Math.min(2.2, Math.max(1.0, (b.r || 8) * 0.18))
          : (ctxRoofMode === 'gabled' || ctxRoofMode === 'jerkinhead')
            ? Math.min(2.1, Math.max(1.1, (b.r || 8) * 0.17))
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
      heroBuildings.push({ b, heights, cfg, effFacadeId });
    } else {
      const styleKey = pickContextStyle(b);
      const allRings = [b.pts, ...holes];
      for (const ring of allRings) {
        extrudeWallRing(wallBuckets.stonePlinth, ring, foundationBottomY, plinthTopY, 6.0, 4.0);
        extrudeWallRing(wallBuckets[styleKey], ring, plinthTopY - 0.06, wallTopY, 12.0, 12.0);
      }
      const usePitched =
        isContextHip || b.roofStyle === 'hipped' || b.roofStyle === 'gabled' || b.kind === 'hotel' || b.kind === 'house';
      const roofKey = usePitched ? pickContextRoofKey(b) : 'flat';
      const rb = roofBuckets[roofKey] || roofBuckets.terracotta;
      const trimBkt = (roofKey === 'charcoal' || roofKey === 'emerald' || roofKey === 'minerRust')
        ? roofBuckets.eaveTrimDark
        : roofBuckets.eaveTrim;
      if (ctxRoofMode === 'gabled' || ctxRoofMode === 'jerkinhead') {
        pushFlatRoof(rb, b, wallTopY - 0.04, 0.08);
        const ctxGable = buildGabledOrJerkinheadRoof(
          b,
          {
            roofMode: ctxRoofMode,
            roofMat: CONTEXT_ROOF_MATS[roofKey] || mats.roofTerracotta,
            sideMat: mats[styleKey] || mats.warmCream,
          },
          heights
        );
        if (ctxGable) heroShellGroup.add(ctxGable);
      } else if (ctxRoofMode === 'hipped') {
        const ctxOverhang = 0.44 + (ctxHash % 5) * 0.04;
        pushOverhangingHippedRoof(rb, trimBkt, b, wallTopY, roofTopY, ctxOverhang, 0.13);
      } else {
        pushFlatRoof(rb, b, wallTopY, 0.08);
        if (!holes.length && nVerts <= 14) {
          const outerCoping = offsetPolygonFlat(b.pts, 0.13);
          extrudeWallRing(trimBkt, outerCoping, wallTopY - 0.14, wallTopY + 0.18, 10, 1.0);
        }
      }
      // Subtle 3D stone plinth water-table cap + stepped cornice / mid-floor stringcourses
      if (!holes.length && nVerts <= 14) {
        const plinthCapRing = offsetPolygonFlat(b.pts, 0.09);
        extrudeWallRing(wallBuckets.stonePlinth, plinthCapRing, plinthTopY - 0.14, plinthTopY + 0.06, 8, 1.0);
        if (heightM >= 6.4) {
          const corniceRing = offsetPolygonFlat(b.pts, 0.15);
          extrudeWallRing(roofBuckets.eaveTrim, corniceRing, wallTopY - 0.32, wallTopY - 0.12, 10, 1.0);
        }
        if (heightM >= 8.2) {
          const midY = plinthTopY + (wallTopY - plinthTopY) * (heightM >= 11.5 ? 0.36 : 0.48);
          const stringRing = offsetPolygonFlat(b.pts, 0.11);
          extrudeWallRing(roofBuckets.eaveTrim, stringRing, midY - 0.10, midY + 0.08, 10, 1.0);
        }
      }
      contextRoofSpecs.push({ b, heights, isContextHip, styleKey, roofKey, ctxRoofMode });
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
    const wMat = mats[key];
    const m = makeBucketMesh(bucket, wMat, true, !(wMat && wMat.userData && wMat.userData.worldTileMeters));
    if (m) root.add(m);
  }
  const roofBucketMatMap = [
    ['terracotta', mats.roofTerracotta, true, true],
    ['minerRust', mats.roofMinerRust, true, true],
    ['charcoal', mats.roofCharcoalSeam, true, true],
    ['lightMetal', mats.roofLightMetal, true, true],
    ['emerald', mats.roofEmeraldGreen, true, true],
    ['flat', mats.roofFlat, false, false],
    ['eaveTrim', mats.eaveTrimLight, true, false],
    ['eaveTrimDark', mats.eaveTrimDark, true, false],
  ];
  for (const [rk, rMat, castS, presUv] of roofBucketMatMap) {
    const rm = makeBucketMesh(roofBuckets[rk], rMat, castS, presUv);
    if (rm) heroShellGroup.add(rm);
  }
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

  // Shared 2048x2048 dynamic sign atlas collapsing ~35+ individual procedural sign draw calls & GL textures into ONE draw call!
  const SIGN_ATLAS_SIZE = 2048;
  const signAtlasCanvas = document.createElement('canvas');
  signAtlasCanvas.width = SIGN_ATLAS_SIZE;
  signAtlasCanvas.height = SIGN_ATLAS_SIZE;
  const signAtlasCtx = signAtlasCanvas.getContext('2d');
  if (signAtlasCtx) {
    signAtlasCtx.fillStyle = '#1b2024';
    signAtlasCtx.fillRect(0, 0, SIGN_ATLAS_SIZE, SIGN_ATLAS_SIZE);
  }
  const signAtlasTex = new THREE.CanvasTexture(signAtlasCanvas);
  signAtlasTex.colorSpace = THREE.SRGBColorSpace;
  signAtlasTex.anisotropy = 8;
  signAtlasTex.minFilter = THREE.LinearMipmapLinearFilter;
  signAtlasTex.magFilter = THREE.LinearFilter;
  const signAtlasMat = new THREE.MeshStandardMaterial({ map: signAtlasTex, roughness: 0.42, metalness: 0.08 });
  const signAtlasRects = new Map();
  let signAtlasX = 4;
  let signAtlasY = 4;
  let signAtlasRowH = 0;

  function packSignIntoAtlas(tex) {
    const img = tex && tex.image;
    if (!signAtlasCtx || !img || !img.width || !img.height) return null;
    if (signAtlasRects.has(tex.uuid)) return signAtlasRects.get(tex.uuid);
    // Clamp ultra-wide banners cleanly to max 768px width so 40+ signs fit effortlessly inside 2048x2048
    const scale = img.width > 768 ? 768 / img.width : 1;
    const sw = Math.max(16, Math.round(img.width * scale));
    const sh = Math.max(16, Math.round(img.height * scale));
    const pad = 4;
    if (signAtlasX + sw + pad > SIGN_ATLAS_SIZE - 4) {
      signAtlasX = 4;
      signAtlasY += signAtlasRowH + pad;
      signAtlasRowH = 0;
    }
    if (signAtlasY + sh + pad > SIGN_ATLAS_SIZE - 4) return null;
    const rx = signAtlasX;
    const ry = signAtlasY;
    // Draw 2px edge-clamped gutter around sign so mipmaps never bleed neighbor pixels
    signAtlasCtx.drawImage(img, 0, 0, img.width, 1, rx - 2, ry - 2, sw + 4, 2);
    signAtlasCtx.drawImage(img, 0, img.height - 1, img.width, 1, rx - 2, ry + sh, sw + 4, 2);
    signAtlasCtx.drawImage(img, 0, 0, 1, img.height, rx - 2, ry, 2, sh);
    signAtlasCtx.drawImage(img, img.width - 1, 0, 1, img.height, rx + sw, ry, 2, sh);
    signAtlasCtx.drawImage(img, 0, 0, img.width, img.height, rx, ry, sw, sh);
    signAtlasTex.needsUpdate = true;

    const rect = {
      u0: (rx + 0.5) / SIGN_ATLAS_SIZE,
      u1: (rx + sw - 0.5) / SIGN_ATLAS_SIZE,
      v0: 1 - (ry + sh - 0.5) / SIGN_ATLAS_SIZE,
      v1: 1 - (ry + 0.5) / SIGN_ATLAS_SIZE,
    };
    signAtlasRects.set(tex.uuid, rect);
    signAtlasX += sw + pad;
    if (sh > signAtlasRowH) signAtlasRowH = sh;
    return rect;
  }

  function addSignMesh(parent, tex, w, h, d, x, y, z, rotY = 0) {
    const geo = new THREE.BoxGeometry(w, h, d);
    const rect = packSignIntoAtlas(tex);
    let mat;
    if (rect) {
      const uv = geo.attributes.uv;
      const du = rect.u1 - rect.u0;
      const dv = rect.v1 - rect.v0;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, rect.u0 + uv.getX(i) * du, rect.v0 + uv.getY(i) * dv);
      }
      uv.needsUpdate = true;
      mat = signAtlasMat;
    } else {
      mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.42, metalness: 0.08 });
    }
    const m = new THREE.Mesh(geo, mat);
    m.userData.preserveUV = true;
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

  // 5-face open-back unit box (omits invisible -Z face against building wall -> 10 tris instead of 12)
  const unitFrontBoxGeo = (() => {
    const g = new THREE.BoxGeometry(1, 1, 1);
    const idx = g.index.array;
    // BoxGeometry face order: +X (0..5), -X (6..11), +Y (12..17), -Y (18..23), +Z (24..29), -Z (30..35)
    g.setIndex(Array.from(idx.slice(0, 30)));
    return g;
  })();
  // 3-face vertical bar (+X, -X, +Z -> 6 tris) for slim spindles, vertical mullions & capped jambs
  const unitSlimBarGeo = (() => {
    const g = new THREE.BoxGeometry(1, 1, 1);
    const idx = g.index.array;
    g.setIndex([...idx.slice(0, 12), ...idx.slice(24, 30)]);
    return g;
  })();
  // 3-face horizontal bar (+Y, -Y, +Z -> 6 tris) for transoms, recessed heads & front balcony rails
  const unitHorizBarGeo = (() => {
    const g = new THREE.BoxGeometry(1, 1, 1);
    const idx = g.index.array;
    g.setIndex(Array.from(idx.slice(12, 30)));
    return g;
  })();
  // 4-face side rail (+X, -X, +Y, -Y -> 8 tris) for balcony return rails
  const unitSideBarGeo = (() => {
    const g = new THREE.BoxGeometry(1, 1, 1);
    const idx = g.index.array;
    g.setIndex(Array.from(idx.slice(0, 24)));
    return g;
  })();
  const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
  const unitQuadGeo = new THREE.PlaneGeometry(1, 1);
  const unitArchGeo = new THREE.TorusGeometry(0.5, 0.072, 3, 6, Math.PI);
  const unitLunetteGeo = new THREE.CircleGeometry(0.5, 6, 0, Math.PI);
  const SHUTTER_PALETTE = [mats.shutterSage, mats.shutterTeal, mats.shutterWood, mats.shutterCream, mats.shutterBurgundy];
  const AWNING_PALETTE = [mats.burgundyAwning, mats.canopyDarkGreen, mats.canopyCharcoal, mats.terracottaFin];

  function addScaledBox(parent, w, h, d, x, y, z, mat, castShadow = false, openBack = true) {
    const m = new THREE.Mesh(openBack ? unitFrontBoxGeo : unitBoxGeo, mat);
    m.scale.set(w, h, d);
    m.position.set(x, y, z);
    if (castShadow) m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  function addSlimBar(parent, w, h, d, x, y, z, mat, castShadow = false) {
    const m = new THREE.Mesh(unitSlimBarGeo, mat);
    m.scale.set(w, h, d);
    m.position.set(x, y, z);
    if (castShadow) m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  function addHorizBar(parent, w, h, d, x, y, z, mat, castShadow = false) {
    const m = new THREE.Mesh(unitHorizBarGeo, mat);
    m.scale.set(w, h, d);
    m.position.set(x, y, z);
    if (castShadow) m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  function addSideBar(parent, w, h, d, x, y, z, mat) {
    const m = new THREE.Mesh(unitSideBarGeo, mat);
    m.scale.set(w, h, d);
    m.position.set(x, y, z);
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  function addScaledQuad(parent, w, h, x, y, z, mat) {
    const m = new THREE.Mesh(unitQuadGeo, mat);
    m.scale.set(w, h, 1);
    m.position.set(x, y, z);
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  function addBalconyRailingLean(parent, bw, bd, wx, botY, railH, mat) {
    // Front top & bottom rails (6 tris each) + rhythmic vertical iron spindles (0.55m spacing)
    addHorizBar(parent, bw, 0.055, 0.055, wx, botY + railH, bd - 0.05, mat);
    addHorizBar(parent, bw, 0.045, 0.045, wx, botY + 0.08, bd - 0.05, mat);
    const count = Math.max(3, Math.round(bw / 0.55));
    const spH = railH - 0.08;
    for (let i = 0; i <= count; i++) {
      const sx = wx - bw * 0.5 + (i / count) * bw;
      addSlimBar(parent, 0.032, spH, 0.032, sx, botY + 0.08 + spH * 0.5, bd - 0.05, mat);
    }
    // Left & right return side top/bottom rails (8 tris each)
    for (const sd of [-1, 1]) {
      const rx = wx + sd * (bw * 0.5 - 0.03);
      addSideBar(parent, 0.05, 0.055, bd - 0.06, rx, botY + railH, bd * 0.5, mat);
      addSideBar(parent, 0.04, 0.045, bd - 0.06, rx, botY + 0.08, bd * 0.5, mat);
    }
  }

  /**
   * Deeply recessed 3D architectural window assembly (wall face at z = 0, streetward +Z):
   * - Projecting perimeter masonry/timber jambs & head casting genuine shadows onto recessed glass
   * - Physical sky-reflecting glass seated 0.14m back inside the reveal (optional dusk warm glow)
   * - Crisp recessed vertical mullion(s) & upper horizontal transom bar
   * - Projecting sloped stone/concrete drip sill (+ underside corbel brackets on prominent front floors)
   * - Molded header cornice / lintel hood (or cached semicircular archivolt + lunette)
   * - Optional 3D louvered wooden shutters & cantilevered balcony / Soviet concrete loggia
   */
  function addRealisticWindow(parent, wx, wy, w, h, opts = {}) {
    const frameMat = opts.frameMat || mats.crispWhite;
    const sashMat = opts.sashMat || frameMat;
    const sillMat = opts.sillMat || mats.concreteGrey;
    const glassMat = opts.glassMat || mats.darkGlass;
    const depth = opts.depth ?? 0.20;
    const jambW = opts.jambW ?? 0.105;
    const arched = Boolean(opts.arched);
    const modernist = Boolean(opts.modernist);
    const detailed = opts.detailed !== false;
    const zMid = depth * 0.5 - 0.02;

    // 1. Deeply recessed physical reflective glass seated inside the shadow reveal (2 tris at z = 0.045!)
    addScaledQuad(parent, w, h, wx, wy, 0.045, glassMat);

    // 2. Outer projecting reveal jambs (top/bottom buried in head & sill -> 6 tris each!) + deep lintel/head
    addSlimBar(parent, jambW, h + jambW * 2, depth, wx - w * 0.5 - jambW * 0.5, wy, zMid, frameMat, detailed);
    addSlimBar(parent, jambW, h + jambW * 2, depth, wx + w * 0.5 + jambW * 0.5, wy, zMid, frameMat, detailed);
    if (!arched) {
      if (detailed && !modernist) {
        addHorizBar(parent, w + jambW * 2, jambW, depth, wx, wy + h * 0.5 + jambW * 0.5, zMid, frameMat, detailed);
      } else {
        const headD = detailed ? depth : depth + 0.06;
        const headW = detailed ? w + jambW * 2 : w + jambW * 2 + 0.16;
        addScaledBox(parent, headW, jambW + (detailed ? 0 : 0.04), headD, wx, wy + h * 0.5 + jambW * 0.5, headD * 0.5 - 0.02, frameMat, detailed);
      }
    }

    // 3. Recessed vertical mullion(s) + upper horizontal transom bar (z = 0.072, inside the 0.18m reveal!)
    const sashZ = 0.072;
    if (w >= 1.72) {
      addSlimBar(parent, 0.052, h, 0.045, wx - w / 6, wy, sashZ, sashMat);
      addSlimBar(parent, 0.052, h, 0.045, wx + w / 6, wy, sashZ, sashMat);
    } else {
      addSlimBar(parent, 0.055, h, 0.045, wx, wy, sashZ, sashMat);
    }
    if (h >= 1.15) {
      addHorizBar(parent, w, 0.05, 0.045, wx, wy + h * 0.19, sashZ, sashMat);
    }

    // 4. Projecting sloped drip sill (+ underside stone corbel brackets on prominent front lower floors)
    const sillD = depth + 0.11;
    addScaledBox(parent, w + jambW * 2 + 0.20, 0.095, sillD, wx, wy - h * 0.5 - 0.05, sillD * 0.5 - 0.02, sillMat, false);
    if (opts.corbels && !opts.balcony && !opts.loggia) {
      addScaledBox(parent, 0.10, 0.12, 0.18, wx - w * 0.36, wy - h * 0.5 - 0.15, 0.09, sillMat, false);
      addScaledBox(parent, 0.10, 0.12, 0.18, wx + w * 0.36, wy - h * 0.5 - 0.15, 0.09, sillMat, false);
    }

    // 5. Molded header cornice / lintel hood OR cached semicircular classical archivolt + recessed lunette
    if (arched) {
      const archY = wy + h * 0.46;
      const lunette = new THREE.Mesh(unitLunetteGeo, glassMat);
      lunette.scale.set(w, w, 1);
      lunette.position.set(wx, archY, 0.048);
      parent.add(lunette);
      const arch = new THREE.Mesh(unitArchGeo, frameMat);
      arch.scale.set(w + 0.11, w + 0.11, 1.15);
      arch.position.set(wx, archY, depth * 0.68);
      parent.add(arch);
      if (detailed) {
        addScaledBox(parent, 0.17, 0.23, depth + 0.05, wx, archY + w * 0.5 + 0.07, (depth + 0.05) * 0.5 - 0.02, frameMat, false);
      }
    } else if (detailed && !modernist) {
      const hoodD = depth + 0.085;
      addScaledBox(parent, w + jambW * 2 + 0.22, 0.11, hoodD, wx, wy + h * 0.5 + jambW + 0.045, hoodD * 0.5 - 0.02, frameMat, true);
    }

    // 6. Optional 3D louvered Georgian wooden shutters hinged open beside jambs
    if (opts.shutterMat && opts.shutterW > 0.24 && !arched && !opts.balcony && !opts.loggia) {
      const sw = opts.shutterW;
      for (const sd of [-1, 1]) {
        const sg = new THREE.Group();
        sg.position.set(wx + sd * (w * 0.5 + jambW + sw * 0.5 + 0.02), wy, 0.055);
        sg.rotation.y = -sd * 0.11;
        addScaledBox(sg, sw, h, 0.05, 0, 0, 0, opts.shutterMat, false);
        addScaledQuad(sg, sw * 0.72, h * 0.80, 0, 0, 0.028, mats.windowRevealDark);
        parent.add(sg);
      }
    }

    // 7. Optional cantilevered balcony OR Soviet modernist concrete loggia
    if (opts.loggia) {
      const bw = w + 0.78;
      const bd = 0.96;
      const slabY = wy - h * 0.5 - 0.14;
      addScaledBox(parent, bw, 0.18, bd, wx, slabY, bd * 0.5, sillMat, true, false);
      addScaledBox(parent, bw, 0.84, 0.13, wx, slabY + 0.50, bd - 0.06, opts.wallMat || sillMat, true, false);
      addHorizBar(parent, bw + 0.06, 0.055, 0.18, wx, slabY + 0.94, bd - 0.06, mats.darkIron);
      const wingH = Math.min(2.55, h + 0.52);
      for (const sd of [-1, 1]) {
        addScaledBox(parent, 0.14, wingH, bd, wx + sd * (bw * 0.5 - 0.07), slabY + wingH * 0.5, bd * 0.5, opts.wallMat || sillMat, true, false);
      }
    } else if (opts.balcony) {
      const bw = w + 0.76;
      const bd = 0.88;
      const slabY = wy - h * 0.5 - 0.14;
      const railMat = opts.railMat || mats.darkIron;
      addScaledBox(parent, bw, 0.17, bd, wx, slabY, bd * 0.5, sillMat, true, false);
      if (detailed) {
        addHorizBar(parent, bw - 0.08, 0.05, 0.08, wx, slabY - 0.11, bd - 0.10, mats.eaveTrimDark);
      }
      for (const sd of [-1, 1]) {
        addScaledBox(parent, 0.13, 0.18, 0.55, wx + sd * (bw * 0.36), slabY - 0.16, 0.30, sillMat, false);
      }
      addBalconyRailingLean(parent, bw - 0.06, bd, wx, slabY + 0.085, 0.88, railMat);
    }
  }

  /**
   * Real 3D recessed residential/civic ground-floor entry doorway with paneled door,
   * upper glazed transom fanlight, stone entry steps & bracketed sloped porch canopy.
   */
  function addRealisticDoorway(parent, dx, yBase, doorW, doorH, opts = {}) {
    const frameMat = opts.frameMat || mats.crispWhite;
    const doorMat = opts.doorMat || mats.darkTimber;
    const canopyMat = opts.canopyMat || mats.roofCharcoalSeam;
    const depth = 0.22;
    const jambW = 0.13;
    const panelH = Math.min(2.15, doorH * 0.76);
    const transH = Math.max(0.32, doorH - panelH - 0.08);
    const zMid = depth * 0.5 - 0.02;

    addScaledBox(parent, jambW, doorH + jambW, depth, dx - doorW * 0.5 - jambW * 0.5, yBase + (doorH + jambW) * 0.5, zMid, frameMat, true);
    addScaledBox(parent, jambW, doorH + jambW, depth, dx + doorW * 0.5 + jambW * 0.5, yBase + (doorH + jambW) * 0.5, zMid, frameMat, true);
    addScaledBox(parent, doorW + jambW * 2 + 0.16, 0.14, depth + 0.08, dx, yBase + doorH + 0.07, (depth + 0.08) * 0.5 - 0.02, frameMat, true);

    addScaledQuad(parent, doorW, panelH, dx, yBase + panelH * 0.5, 0.045, doorMat);
    addScaledQuad(parent, doorW * 0.72, panelH * 0.34, dx, yBase + panelH * 0.28, 0.055, mats.windowRevealDark);
    addScaledQuad(parent, doorW * 0.72, panelH * 0.34, dx, yBase + panelH * 0.72, 0.055, mats.windowRevealDark);
    addScaledBox(parent, 0.04, 0.16, 0.05, dx + doorW * 0.34, yBase + 1.02, 0.075, mats.goldLetter, false);

    addScaledBox(parent, doorW + 0.04, 0.07, 0.10, dx, yBase + panelH + 0.035, 0.08, frameMat, false);
    addScaledQuad(parent, doorW, transH, dx, yBase + panelH + 0.07 + transH * 0.5, 0.045, mats.windowGlassWarm);
    addSlimBar(parent, 0.045, transH, 0.045, dx, yBase + panelH + 0.07 + transH * 0.5, 0.07, frameMat);

    addScaledBox(parent, doorW + 0.44, 0.22, 0.50, dx, yBase - 0.06, 0.25, mats.graniteStep, false);
    addScaledBox(parent, doorW + 0.62, 0.16, 0.30, dx, yBase - 0.16, 0.44, mats.graniteStep, false);

    if (opts.canopy !== false) {
      const canY = Math.max(yBase + 2.72, yBase + doorH + 0.20);
      const canW = doorW + 0.96;
      const canD = 0.96;
      const can = new THREE.Mesh(unitBoxGeo, canopyMat);
      can.scale.set(canW, 0.11, canD);
      can.position.set(dx, canY, canD * 0.5);
      can.rotation.x = 0.22;
      can.castShadow = true;
      can.receiveShadow = true;
      parent.add(can);
      for (const sd of [-1, 1]) {
        const brk = new THREE.Mesh(unitBoxGeo, mats.darkIron);
        brk.scale.set(0.055, 0.06, 0.78);
        brk.position.set(dx + sd * (canW * 0.42), canY - 0.34, 0.34);
        brk.rotation.x = -0.68;
        parent.add(brk);
      }
    }
  }

  /**
   * Real 3D ground-floor commercial storefront bay with bulkhead stall-riser, recessed multi-pane
   * display glass, dark iron mullions, recessed shop door, fascia trim & sloped shop awning.
   */
  function addCommercialStorefrontBay(parent, wx, yBase, bayW, floorH, opts = {}) {
    const shopW = Math.max(1.6, bayW - 0.46);
    const topY = Math.min(yBase + floorH - 0.28, yBase + 2.95);
    const bulkH = 0.48;
    const glassH = Math.max(1.35, topY - yBase - bulkH - 0.36);
    const glassY = yBase + bulkH + glassH * 0.5;
    const frameMat = opts.frameMat || mats.darkIron;
    const awningMat = opts.awningMat || mats.burgundyAwning;
    const isEntry = Boolean(opts.isEntry);

    addScaledBox(parent, 0.11, topY - yBase, 0.20, wx - shopW * 0.5 - 0.055, (yBase + topY) * 0.5, 0.08, frameMat, false);
    addScaledBox(parent, 0.11, topY - yBase, 0.20, wx + shopW * 0.5 + 0.055, (yBase + topY) * 0.5, 0.08, frameMat, false);
    addScaledBox(parent, shopW + 0.24, 0.26, 0.22, wx, topY - 0.10, 0.09, opts.fasciaMat || mats.crispWhite, true);

    if (isEntry) {
      addScaledQuad(parent, shopW, topY - yBase - 0.24, wx, yBase + (topY - yBase - 0.24) * 0.5, 0.045, mats.windowGlassWarm);
      addSlimBar(parent, 0.065, topY - yBase - 0.24, 0.06, wx - shopW * 0.18, yBase + (topY - yBase - 0.24) * 0.5, 0.075, frameMat);
      addSlimBar(parent, 0.065, topY - yBase - 0.24, 0.06, wx + shopW * 0.18, yBase + (topY - yBase - 0.24) * 0.5, 0.075, frameMat);
      addScaledBox(parent, shopW, 0.06, 0.06, wx, yBase + 2.12, 0.075, frameMat, false);
      addScaledBox(parent, shopW * 0.30, 0.05, 0.07, wx, yBase + 1.05, 0.095, mats.galvanizedSteel, false);
      addScaledBox(parent, shopW + 0.20, 0.14, 0.36, wx, yBase - 0.04, 0.18, mats.graniteStep, false);
    } else {
      addScaledBox(parent, shopW + 0.04, bulkH, 0.16, wx, yBase + bulkH * 0.5, 0.06, mats.stonePlinth, false);
      addScaledBox(parent, shopW + 0.14, 0.08, 0.24, wx, yBase + bulkH + 0.04, 0.10, mats.concreteGrey, false);
      addScaledQuad(parent, shopW, glassH, wx, glassY, 0.045, opts.glassMat || mats.darkGlass);
      const panes = shopW >= 2.6 ? 3 : 2;
      for (let p = 1; p < panes; p++) {
        const mx = wx - shopW * 0.5 + (p / panes) * shopW;
        addSlimBar(parent, 0.055, glassH, 0.05, mx, glassY, 0.072, frameMat);
      }
      addScaledBox(parent, shopW, 0.055, 0.05, wx, glassY + glassH * 0.28, 0.072, frameMat, false);
    }

    if (opts.awning !== false) {
      const awnW = shopW + 0.16;
      const awnD = 0.86;
      const awn = new THREE.Mesh(unitBoxGeo, awningMat);
      awn.scale.set(awnW, 0.08, awnD);
      awn.position.set(wx, topY - 0.22, awnD * 0.5);
      awn.rotation.x = 0.36;
      awn.castShadow = true;
      parent.add(awn);
      addScaledBox(parent, awnW, 0.18, 0.04, wx, topY - 0.44, awnD * 0.94, awningMat, false);
    }
  }

  /**
   * Real 3D pitched-roof gable dormer window seated safely on a hipped roof's street-facing slope.
   */
  function addRoofDormer(parent, b, heights, roofMat, wallMat, trimMat) {
    const fe = b.frontEdge;
    const lb = computeLocalBox(b);
    if (!fe || !lb) return;
    if (lb.spanU < 7.0 || lb.spanV < 6.5) return;
    const rise = heights.topY - heights.wallTopY;
    if (rise < 1.15) return;
    const dg = makeLocalRoot(b, heights.wallTopY);
    const dv = lb.maxV - Math.min(2.4, lb.spanV * 0.26);
    const dw = 1.65;
    const dh = Math.min(1.42, rise * 0.78);
    const dd = 1.85;
    const dCount = lb.spanU >= 14.5 ? 2 : 1;
    const offsets = dCount === 2 ? [lb.midU - lb.spanU * 0.22, lb.midU + lb.spanU * 0.22] : [lb.midU];
    const tx = fe.nz;
    const tz = -fe.nx;
    for (const du of offsets) {
      const wx = fe.x + tx * du + fe.nx * dv;
      const wz = fe.z + tz * du + fe.nz * dv;
      if (!isBoxSafeOnRoof(wx, wz, 1.1, 1.1, b)) continue;
      const dy = rise * 0.24;
      addScaledBox(dg, dw, dh, dd, du, dy + dh * 0.5, dv - dd * 0.5, wallMat, true, false);
      addRealisticWindow(dg, du, dy + dh * 0.52, dw * 0.60, dh * 0.68, {
        frameMat: trimMat,
        sillMat: trimMat,
        glassMat: mats.windowGlassWarm,
        depth: 0.14,
        jambW: 0.08,
        detailed: false,
      });
      const rH = 0.52;
      const sLen = Math.hypot(dw * 0.5 + 0.24, rH);
      const sAng = Math.atan2(rH, dw * 0.5 + 0.24);
      for (const sd of [-1, 1]) {
        const slope = new THREE.Mesh(unitBoxGeo, roofMat);
        slope.scale.set(sLen, 0.10, dd + 0.42);
        slope.position.set(du + sd * (dw * 0.28 + 0.05), dy + dh + rH * 0.48, dv - dd * 0.44);
        slope.rotation.z = -sd * sAng;
        slope.castShadow = true;
        dg.add(slope);
      }
    }
    parent.add(dg);
  }

  // Helper: adds deeply recessed framed/arched windows, shutters, balconies, doorways, storefronts,
  // pilasters, cornices, belt courses & rain gutters along any selected exposed OSM wall edges!
  function addEdgeArchitecturalDetail(parent, b, heights, filterFn, opts = {}) {
    const pts = b.pts;
    const n = pts.length / 2;
    const h = Math.max(2.6, heights.wallTopY - heights.plinthTopY);
    const floors = opts.floors ?? Math.max(1, Math.min(4, Math.round(h / 3.35)));
    const bayStep = opts.bayStep ?? 3.5;
    const winW = opts.winW ?? 1.38;
    const winH = opts.winH ?? Math.min(1.85, (h / floors) * 0.56);
    const frameMat = opts.frameMat || mats.crispWhite;
    const sashMat = opts.sashMat || frameMat;
    const pilasterMat = opts.pilasterMat || frameMat;
    const glassMat = opts.glassMat || mats.darkGlass;
    const sillMat = opts.sillMat || mats.concreteGrey;
    const arched = Boolean(opts.arched);
    const modernist = Boolean(opts.modernist);
    const addCornice = opts.cornice !== false;
    const addBelt = opts.belt !== false && floors >= 2;
    const addPilasters = opts.pilasters !== false;
    const minLen = opts.minLen ?? 4.0;
    const startFloor = opts.startFloor ?? 0;
    const bSeed = hashBuildingId(b.id || 17);
    const fe = b.frontEdge;
    let placedEntryDoor = false;

    for (let i = 0; i < n; i++) {
      const x0 = pts[i * 2], z0 = pts[i * 2 + 1];
      const x1 = pts[((i + 1) % n) * 2], z1 = pts[((i + 1) % n) * 2 + 1];
      const dx = x1 - x0, dz = z1 - z0;
      const segLen = Math.hypot(dx, dz);
      if (segLen < minLen) continue;
      const nx = dz / segLen, nz = -dx / segLen;
      const mx = 0.5 * (x0 + x1), mz = 0.5 * (z0 + z1);
      if (filterFn && !filterFn(nx, nz, segLen, mx, mz, x0, z0, x1, z1)) continue;
      if (!opts.skipExposeCheck && !isEdgeExposed(b, x0, z0, x1, z1, nx, nz)) continue;

      const dotFront = fe ? (nx * fe.nx + nz * fe.nz) : (i === 0 ? 1 : 0);
      const isFrontSide = dotFront > 0.72;
      const isProminent = isFrontSide || (segLen >= 8.5 && dotFront > -0.35);
      const canProject = isEdgeClearForProjection(b, mx, mz, nx, nz, 2.0);

      const eg = new THREE.Group();
      eg.position.set(mx, heights.plinthTopY, mz);
      eg.rotation.y = Math.atan2(nx, nz);

      if (addCornice) {
        addScaledBox(eg, segLen + 0.26, 0.30, 0.42, 0, h - 0.14, 0.18, frameMat, true);
      }
      if (addBelt) {
        const floorH0 = h / floors;
        for (let bf = 1; bf < floors; bf++) {
          const beltY = bf * floorH0;
          addScaledBox(eg, segLen + 0.14, 0.19, 0.24, 0, beltY, 0.10, frameMat, false);
        }
      }

      const bayCount = Math.max(1, Math.floor((segLen - 1.2) / bayStep));
      const actualStep = (segLen - 1.1) / bayCount;
      if (addPilasters) {
        const endOnly = Boolean(opts.cornerPilastersOnly);
        for (let p = 0; p <= bayCount; p++) {
          if (endOnly && p > 0 && p < bayCount) continue;
          const px = -(segLen - 1.1) * 0.5 + p * actualStep;
          const pW = (p === 0 || p === bayCount) ? 0.36 : 0.28;
          addScaledBox(eg, pW, h - 0.18, 0.20, px, h * 0.5, 0.08, pilasterMat, isFrontSide);
          if (isFrontSide) {
            addScaledBox(eg, pW + 0.12, 0.20, 0.27, px, h - 0.24, 0.11, pilasterMat, false);
          }
        }
      }

      // Eave rain gutter + corner downspout along prominent front walls
      if (opts.gutters && isFrontSide && segLen >= 6.0) {
        addGutterRun(eg, segLen + 0.2, 0, h - 0.14, 0.42, false);
        addDownspout(eg, -segLen * 0.5 + 0.22, 0.08, h - 0.14, 0.16, 0);
      }

      const floorH = h / floors;
      const centerBay = Math.floor(bayCount / 2);
      const useShopGround = Boolean(opts.commercialGround) && (isFrontSide || opts.commercialAllSides) && floorH >= 2.75;
      const useEntryDoor =
        Boolean(opts.entryDoor) &&
        !placedEntryDoor &&
        isFrontSide &&
        !useShopGround &&
        floorH >= 2.65 &&
        segLen >= 4.2 &&
        canProject;

      for (let f = startFloor; f < floors; f++) {
        const wy = f * floorH + floorH * 0.52;
        if (wy + winH * 0.5 > h - 0.30) continue;

        for (let k = 0; k < bayCount; k++) {
          const wx = -(segLen - 1.1) * 0.5 + (k + 0.5) * actualStep;
          const wActual = Math.min(winW, actualStep * 0.58);

          // Sample local terrain grade outside ground-floor bays so sloped hills never clip into glass/doors
          let bayGroundOffset = 0;
          if (f === 0) {
            const bwx = mx + nz * wx + nx * 0.45;
            const bwz = mz - nx * wx + nz * 0.45;
            bayGroundOffset = Math.max(0, terrain.getHeight(bwx, bwz) - heights.plinthTopY);
          }

          if (f === 0 && useShopGround) {
            const availShopH = floorH - bayGroundOffset;
            if (availShopH >= 2.15) {
              addCommercialStorefrontBay(eg, wx, bayGroundOffset, actualStep, availShopH, {
                frameMat: mats.darkIron,
                fasciaMat: frameMat,
                glassMat: (bSeed + k) % 3 === 0 ? mats.windowGlassWarm : glassMat,
                awningMat: opts.awningMat || AWNING_PALETTE[bSeed % AWNING_PALETTE.length],
                awning: canProject && opts.awnings !== false,
                isEntry: k === centerBay && bayGroundOffset <= 0.45,
              });
              continue;
            }
            if (availShopH < 1.05) continue;
            // Partially banked hillside shop bay: fall through to an elevated transom window cleanly above grade
          }

          if (f === 0 && useEntryDoor && k === centerBay && bayGroundOffset <= 0.45) {
            placedEntryDoor = true;
            addRealisticDoorway(eg, wx, bayGroundOffset, Math.min(1.22, actualStep * 0.44), Math.min(2.58, floorH - bayGroundOffset - 0.32), {
              frameMat,
              doorMat: opts.doorMat || mats.darkTimber,
              canopyMat: opts.canopyMat || mats.roofCharcoalSeam,
              canopy: canProject,
            });
            continue;
          }

          const hasBalcony =
            Boolean(opts.balconies) &&
            !opts.loggia &&
            isProminent &&
            canProject &&
            f >= 1 &&
            (opts.balconyAllBays ? true : (bayCount <= 2 ? k === centerBay : k % 3 === 1));
          const hasLoggia = Boolean(opts.loggia) && isProminent && canProject && f >= 1 && (bayCount <= 2 ? k === centerBay : k % 2 === 0);

          let effWinH = (hasBalcony || hasLoggia)
            ? Math.min(floorH * 0.74, winH * 1.24)
            : winH;
          let effWy = (hasBalcony || hasLoggia)
            ? f * floorH + effWinH * 0.5 + 0.16
            : wy;
          if (effWy + effWinH * 0.5 > h - 0.28) continue;

          if (f === 0 && bayGroundOffset > 0.05) {
            const winTop = effWy + effWinH * 0.5;
            const minBot = bayGroundOffset + 0.28;
            if (effWy - effWinH * 0.5 < minBot) {
              const clippedH = winTop - minBot;
              if (clippedH < 0.62) continue;
              effWinH = clippedH;
              effWy = minBot + clippedH * 0.5;
            }
          }

          const warmPick = ((bSeed + i * 7 + f * 13 + k * 5) % 5) < 2;
          const useGlass = opts.forceGlassMat ? glassMat : (warmPick ? mats.windowGlassWarm : glassMat);
          const availShutter = actualStep - wActual - 0.42;
          const shutterW = (opts.shutterMat && isProminent && availShutter >= 0.56) ? Math.min(wActual * 0.44, availShutter * 0.46) : 0;

          addRealisticWindow(eg, wx, effWy, wActual, effWinH, {
            frameMat,
            sashMat,
            sillMat,
            glassMat: useGlass,
            arched: arched && isProminent && !hasLoggia && effWinH >= 0.95,
            modernist,
            detailed: isFrontSide,
            corbels: isFrontSide && f <= 1 && bayGroundOffset <= 0.25,
            shutterMat: shutterW > 0 ? opts.shutterMat : null,
            shutterW,
            balcony: hasBalcony,
            loggia: hasLoggia,
            wallMat: opts.wallMat,
            railMat: opts.railMat || mats.darkIron,
          });

          if (opts.acUnits && isFrontSide && canProject && f === 1 && k === 0 && (bSeed + i) % 3 === 0 && actualStep >= wActual + 1.2) {
            addSplitAC(eg, wx + wActual * 0.5 + 0.56, effWy - effWinH * 0.22, 0.18, 0);
          }
        }
      }
      parent.add(eg);
    }
  }

  // Helper: monumental Stalinist / Neoclassical multi-column portico with entablature, pediment & ceremonial stairs
  function addClassicalPortico(parent, {
    w = 18.0,
    h = 9.0,
    d = 4.2,
    x = 0,
    y = 0,
    z = 0,
    colCount = 6,
    mat = mats.crispWhite,
    pedMat = mats.warmCream,
    roofMat = mats.roofMinerRust,
    steps = 5,
    pedimentH = 2.6,
    rotY = 0,
  } = {}) {
    const pg = new THREE.Group();
    pg.position.set(x, y, z);
    pg.rotation.y = rotY;
    const basePlinth = new THREE.Mesh(new THREE.BoxGeometry(w + 1.6, 2.4, d + 1.4), mats.stonePlinth);
    basePlinth.position.set(0, -1.15, d * 0.5);
    basePlinth.receiveShadow = true;
    pg.add(basePlinth);

    for (let s = 0; s < steps; s++) {
      const st = new THREE.Mesh(new THREE.BoxGeometry(w * 0.78 + s * 0.35, 0.18, 1.8 + s * 0.32), mats.graniteStep);
      st.position.set(0, 0.08 - s * 0.18, d + 0.4 + s * 0.24);
      st.receiveShadow = true;
      pg.add(st);
    }

    const colR = Math.min(0.42, Math.max(0.24, w / (colCount * 8.5)));
    for (let i = 0; i < colCount; i++) {
      const cx = colCount === 1 ? 0 : (-w * 0.46 + (i / (colCount - 1)) * (w * 0.92));
      const ped = new THREE.Mesh(new THREE.BoxGeometry(colR * 2.8, 0.65, colR * 2.8), mat);
      ped.position.set(cx, 0.34, d - 0.45);
      const col = new THREE.Mesh(new THREE.CylinderGeometry(colR * 0.88, colR, h - 1.35, 10), mat);
      col.position.set(cx, 0.65 + (h - 1.35) * 0.5, d - 0.45);
      col.castShadow = true;
      const cap = new THREE.Mesh(new THREE.BoxGeometry(colR * 2.9, 0.36, colR * 2.9), mat);
      cap.position.set(cx, h - 0.62, d - 0.45);
      pg.add(ped, col, cap);
    }

    const entab = new THREE.Mesh(new THREE.BoxGeometry(w + 1.2, 0.92, d + 0.7), mat);
    entab.position.set(0, h - 0.12, d * 0.5);
    entab.castShadow = true;
    pg.add(entab);
    addBalconyDripLip(pg, w + 1.2, d + 0.7, 0, h - 0.58, d * 0.5, { mat: mats.eaveTrimDark });

    if (pedimentH > 0.3) {
      const pShape = new THREE.Shape();
      pShape.moveTo(-w * 0.52, 0);
      pShape.lineTo(w * 0.52, 0);
      pShape.lineTo(0, pedimentH);
      pShape.closePath();
      const pGeo = new THREE.ExtrudeGeometry(pShape, { depth: d + 0.5, bevelEnabled: false });
      const pMesh = new THREE.Mesh(pGeo, pedMat);
      pMesh.position.set(0, h + 0.32, -0.1);
      pMesh.castShadow = true;
      pg.add(pMesh);
      const slopeL = Math.hypot(w * 0.56, pedimentH + 0.2);
      const slopeA = Math.atan2(pedimentH, w * 0.52);
      for (const sd of [-1, 1]) {
        const rake = new THREE.Mesh(new THREE.BoxGeometry(slopeL, 0.22, d + 0.95), roofMat);
        rake.position.set(sd * w * 0.27, h + 0.36 + pedimentH * 0.5, d * 0.42);
        rake.rotation.z = -sd * slopeA;
        rake.castShadow = true;
        pg.add(rake);
      }
    }
    parent.add(pg);
    return pg;
  }

  // -------------------------------------------------------------------------
  // HERO BUILDERS BY facadeId (95+ BESPOKE STREET-VIEW BUILDINGS & LANDMARKS)
  // -------------------------------------------------------------------------
  for (const { b, heights, effFacadeId } of heroBuildings) {
    const fe = b.frontEdge;
    if (!fe) continue;
    const lb = computeLocalBox(b);
    if (!lb) continue;
    const fId = effFacadeId || b.facadeId || '';

    // 1. RESTAURANT MAGNOLIA (`magnolia`, way/1446739343 — Park_gates_in_Tskaltubo_2023-08-22.jpg!)
    if (fId === 'magnolia') {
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

      // Classical arched windows, pilasters & cornice bands on exposed West facade facing Roundabout approach!
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, (nx, nz, len) => nx < -0.65 && len >= 5.5, {
        floors: 2,
        bayStep: 3.4,
        winW: 1.45,
        winH: 2.05,
        arched: true,
        frameMat: mats.crispWhite,
        pilasterMat: mats.crispWhite,
      });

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

    // 4. RED-BRICK & LIMESTONE NEOCLASSICAL ROW (`brick_neoclassical` — ALL 3 buildings: 652976819, 798872242 Magti & 1474267983!)
    else if (fId === 'brick_neoclassical') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;

      if (b.lm === 'brick_neoclassical') {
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
        // Crisp white architectural cornice, pilasters & windows on rear West wall (zero gen_georgianHouse leak!)
        addEdgeArchitecturalDetail(bespokeGroup, b, heights, (nx, nz) => nx * fe.nx + nz * fe.nz < 0.5, {
          floors: 2,
          bayStep: 4.2,
          winW: 1.45,
          winH: 1.85,
          frameMat: mats.crispWhite,
          pilasterMat: mats.crispWhite,
        });
      } else {
        // Neoclassical Corner Block (Magti, 798872242) & Cafe Nektari (1474267983): full white limestone cornice, stringcourse, pilasters & windows on ALL sides!
        addEdgeArchitecturalDetail(bespokeGroup, b, heights, (nx, nz, len) => len >= 4.5, {
          floors: 2,
          bayStep: 3.8,
          winW: 1.42,
          winH: 1.85,
          arched: b.id === 798872242,
          frameMat: mats.crispWhite,
          pilasterMat: mats.crispWhite,
          balconies: b.id === 798872242,
        });
      }

      bespokeGroup.add(g);
    }

    // 5. ORION BAS-RELIEF HALL (`orion_basrelief`, way/652976826 — step_18.png!)
    else if (fId === 'orion_basrelief') {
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
      // Soviet modernist windows, horizontal belt courses & pilasters on exposed West & South walls!
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, (nx, nz) => nx < -0.5 || nz > 0.5, {
        floors: 3,
        bayStep: 3.6,
        winW: 1.85,
        winH: 1.65,
        frameMat: mats.concreteGrey,
        pilasterMat: mats.warmCream,
      });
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

    // 8. SHOPPING MALL MERTSKHALI #1 / OLD UNIVERMAG (`old_univermag`, rel/3999286 — 4 Akaki Tsereteli St, June 2026 SV!)
    else if (fId === 'old_univermag') {
      const streetY = terrain.getHeight(fe.x + fe.nx * 1.5, fe.z + fe.nz * 1.5);
      const holes = (b.holes || []).filter((h) => h.length >= 6);
      const upperBotY = streetY + 4.45;
      const topY = Math.max(upperBotY + 6.4, heights.wallTopY);
      const upperH = topY - upperBotY;
      const g = makeLocalRoot(b, streetY);
      const localUpperBot = upperBotY - streetY; // 4.45m
      const localTop = topY - streetY;           // ~10.9m
      const W = lb.spanU;                        // 86.7m
      const D = lb.spanV;                        // 44.5m

      // 1) Upper ring volume (upperBotY .. topY) clad in clean neutral cream/grey tuff stone + flat roof parapet
      const upperWallBkt = { pos: [], norm: [], uv: [], idx: [] };
      const retainBkt = { pos: [], norm: [], uv: [], idx: [] };
      const roofBkt = { pos: [], norm: [], uv: [], idx: [] };
      const parapetBkt = { pos: [], norm: [], uv: [], idx: [] };
      const flashBkt = { pos: [], norm: [], uv: [], idx: [] };

      extrudeWallRing(upperWallBkt, b.pts, upperBotY, topY, 15.0, upperH);
      for (const hRing of holes) {
        extrudeWallRing(upperWallBkt, hRing, upperBotY, topY, 13.0, upperH);
      }
      // Neutral limestone slope retaining walls on North, South & East rear sides (leaving front WSW Tsereteli colonnade 100% OPEN!)
      extrudeWallRing(
        retainBkt,
        b.pts,
        heights.baseY,
        upperBotY + 0.08,
        10.0,
        6.0,
        (nx, nz) => nx * fe.nx + nz * fe.nz < 0.7
      );
      // Courtyard lower walls on East, North & South sides (leaving West portal opening into dual staircases 100% OPEN!)
      for (const hRing of holes) {
        extrudeWallRing(
          retainBkt,
          hRing,
          heights.baseY,
          upperBotY + 0.08,
          10.0,
          6.0,
          (nx, nz) => nx * fe.nx + nz * fe.nz > -0.7
        );
      }
      pushFlatRoof(roofBkt, b, topY - 0.08, 0.08);
      extrudeWallRing(parapetBkt, offsetPolygonFlat(b.pts, 0.14), topY - 0.22, topY + 0.28, 10, 1.0);
      extrudeWallRing(flashBkt, offsetPolygonFlat(b.pts, 0.18), topY + 0.26, topY + 0.36, 8, 0.5);

      const mUpper = makeBucketMesh(upperWallBkt, mats.heroUnivermag, true, true);
      const mRetain = makeBucketMesh(retainBkt, mats.creamTuff, true, false);
      const mRoof = makeBucketMesh(roofBkt, mats.roofFlat, false, false);
      const mParapet = makeBucketMesh(parapetBkt, mats.creamTuff, true, false);
      const mFlash = makeBucketMesh(flashBkt, mats.galvanizedSteel, false, true);
      if (mUpper) bespokeGroup.add(mUpper);
      if (mRetain) bespokeGroup.add(mRetain);
      if (mRoof) bespokeGroup.add(mRoof);
      if (mParapet) bespokeGroup.add(mParapet);
      if (mFlash) bespokeGroup.add(mFlash);

      // 2) Ceiling soffit (tiled cleanly so zero UV stretch from courtyard!) & lower horizontal stone cornice beam
      const soffitSlab = new THREE.Mesh(makeTiledBox(W - 0.2, 0.34, 20.1, 4.0, 4.0), mats.weatheredConcrete);
      soffitSlab.position.set(lb.midU, localUpperBot + 0.06, -10.05);
      soffitSlab.receiveShadow = true;
      const frontLintel = new THREE.Mesh(makeTiledBox(W + 0.28, 0.44, 0.48, 3.0, 1.0), mats.creamTuff);
      frontLintel.position.set(lb.midU, localUpperBot + 0.12, 0.12);
      frontLintel.castShadow = true;
      g.add(soffitSlab, frontLintel);

      // 3) Recessed vertical dark slit-window bays along the upper WSW Tsereteli facade (step_125_shot_1!)
      const slitCount = 16;
      for (let i = 0; i < slitCount; i++) {
        const su = lb.minU + 3.2 + (i / (slitCount - 1)) * (W - 6.4);
        // Leave clean architectural wall bay for integrated Argonauts bas-relief at u = [+18..+35]
        if (su > 17.5 && su < 35.5) continue;
        // Twin vertical narrow dark slit windows with cream-tuff vertical pier mullions between them
        for (const off of [-0.62, 0.62]) {
          const slitFrame = new THREE.Mesh(new THREE.BoxGeometry(0.76, upperH * 0.56, 0.22), mats.darkIron);
          slitFrame.position.set(su + off, localUpperBot + upperH * 0.54, 0.04);
          const slitGlass = new THREE.Mesh(new THREE.BoxGeometry(0.58, upperH * 0.52, 0.25), mats.darkGlass);
          slitGlass.position.set(su + off, localUpperBot + upperH * 0.54, 0.06);
          g.add(slitFrame, slitGlass);
        }
        const centerFin = new THREE.Mesh(new THREE.BoxGeometry(0.42, upperH - 0.5, 0.24), mats.creamTuff);
        centerFin.position.set(su, localUpperBot + upperH * 0.5, 0.09);
        centerFin.castShadow = true;
        g.add(centerFin);
      }

      // 4) GENUINE OPEN-AIR RECESSED GROUND-FLOOR PILOTI COLONNADE (18 front piers + 16 inner piers + slope-grounded shopfronts!)
      const pierCount = 18;
      const pierStep = (W - 1.4) / (pierCount - 1);
      const uTx = fe.nz;
      const uTz = -fe.nx;
      for (let i = 0; i < pierCount; i++) {
        const pu = lb.minU + 0.7 + i * pierStep;
        const pwx = fe.x + uTx * pu - fe.nx * 0.52;
        const pwz = fe.z + uTz * pu - fe.nz * 0.52;
        const pGroundLocal = terrain.getHeight(pwx, pwz) - streetY;
        const pBot = Math.min(-7.5, pGroundLocal - 2.0);
        const pH = localUpperBot - pBot;
        const pier = new THREE.Mesh(makeTiledBox(0.82, pH, 0.82, 1.8, 2.2), mats.creamTuff);
        pier.position.set(pu, pBot + pH * 0.5, -0.52);
        pier.castShadow = true;
        pier.receiveShadow = true;
        const pBase = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.52, 0.98), mats.weatheredConcrete);
        pBase.position.set(pu, pGroundLocal + 0.20, -0.52);
        g.add(pier, pBase);

        // Second interior colonnade row at v = -7.2 grounded cleanly to inner terrain (skipping center stair aisle u = +2..+10)
        if (i > 0 && i < pierCount - 1 && (pu < 2.0 || pu > 10.0)) {
          const iwx = fe.x + uTx * pu - fe.nx * 7.2;
          const iwz = fe.z + uTz * pu - fe.nz * 7.2;
          const iGroundLocal = terrain.getHeight(iwx, iwz) - streetY;
          const iBot = Math.min(-7.5, iGroundLocal - 2.0);
          const iH = localUpperBot - iBot;
          const innerPier = new THREE.Mesh(makeTiledBox(0.76, iH, 0.76, 1.8, 2.2), mats.creamTuff);
          innerPier.position.set(pu, iBot + iH * 0.5, -7.2);
          innerPier.castShadow = true;
          const iBase = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.48, 0.92), mats.weatheredConcrete);
          iBase.position.set(pu, iGroundLocal + 0.18, -7.2);
          g.add(innerPier, iBase);
        }
      }

      // Recessed dark interior commercial bays on North wing (u = -43..-3.8) & South wing (u = +15.8..+43)
      // Grounded deeply below the 6m Tsereteli hillside drop so ZERO green terrain or gap ever appears in the south arcade!
      const recessedWings = [
        { u0: lb.minU + 0.4, u1: -3.8 },
        { u0: 15.8, u1: lb.maxU - 0.4 },
      ];
      for (const rw of recessedWings) {
        const rwW = rw.u1 - rw.u0;
        const rwMid = (rw.u0 + rw.u1) * 0.5;
        const wallH = localUpperBot + 8.0;
        const backWall = new THREE.Mesh(makeTiledBox(rwW, wallH, 0.52, 4.0, 4.0), mats.weatheredConcrete);
        backWall.position.set(rwMid, localUpperBot - wallH * 0.5, -10.4);
        backWall.receiveShadow = true;
        g.add(backWall);

        const shopBays = Math.max(4, Math.floor(rwW / 4.8));
        const bayW = rwW / shopBays;
        for (let sb = 0; sb < shopBays; sb++) {
          const su = rw.u0 + (sb + 0.5) * bayW;
          const bwx = fe.x + uTx * su - fe.nx * 10.2;
          const bwz = fe.z + uTz * su - fe.nz * 10.2;
          const bayGround = terrain.getHeight(bwx, bwz) - streetY;
          const dadoTop = Math.min(localUpperBot - 2.6, Math.max(-5.2, bayGround + 0.95));
          const dadoH = Math.max(2.2, dadoTop - (bayGround - 2.4));
          const darkDado = new THREE.Mesh(new THREE.BoxGeometry(bayW + 0.08, dadoH, 0.58), mats.darkBasalt);
          darkDado.position.set(su, dadoTop - dadoH * 0.5, -10.34);
          const winBot = dadoTop + 0.08;
          const winTop = Math.max(winBot + 1.4, localUpperBot - 0.35);
          const winH = winTop - winBot;
          const winY = (winBot + winTop) * 0.5;
          const sFrame = new THREE.Mesh(new THREE.BoxGeometry(Math.min(3.5, bayW - 0.8), winH + 0.16, 0.18), mats.darkIron);
          sFrame.position.set(su, winY, -10.12);
          const sGlass = new THREE.Mesh(new THREE.BoxGeometry(Math.min(3.25, bayW - 1.05), winH, 0.22), mats.darkGlass);
          sGlass.position.set(su, winY, -10.08);
          g.add(darkDado, sFrame, sGlass);
        }
      }

      // 5) WIDE DUAL CENTRAL CONCRETE STAIRCASES ASCENDING CLEANLY INTO RAISED INNER COURTYARD (P0-2 FIX!)
      const courtU0 = -5.1;
      const courtU1 = 17.2;
      const courtV0 = -38.5;
      const courtV1 = -20.1;
      const courtMidU = (courtU0 + courtU1) * 0.5; // +6.05
      const courtMidV = (courtV0 + courtV1) * 0.5; // -29.3
      const courtW = courtU1 - courtU0;            // 22.3m
      const courtD = courtV1 - courtV0;            // 18.4m

      // Sample true maximum DEM elevation over ALL holes[0] vertices + midpoints + center so ZERO green DEM grass pokes through!
      let courtMaxWorldY = streetY;
      const h0 = holes[0];
      if (h0 && h0.length >= 6) {
        const hn = h0.length / 2;
        let hcx = 0, hcz = 0;
        for (let i = 0; i < hn; i++) {
          const hx0 = h0[i * 2], hz0 = h0[i * 2 + 1];
          const hx1 = h0[((i + 1) % hn) * 2], hz1 = h0[((i + 1) % hn) * 2 + 1];
          hcx += hx0; hcz += hz0;
          courtMaxWorldY = Math.max(
            courtMaxWorldY,
            terrain.getHeight(hx0, hz0),
            terrain.getHeight(0.5 * (hx0 + hx1), 0.5 * (hz0 + hz1))
          );
        }
        courtMaxWorldY = Math.max(courtMaxWorldY, terrain.getHeight(hcx / hn, hcz / hn));
      }
      // Also sample interior grid across the courtyard bounding rect
      for (const fu of [0.25, 0.5, 0.75]) {
        for (const fv of [0.25, 0.5, 0.75]) {
          const su = courtU0 + fu * courtW;
          const sv = courtV0 + fv * courtD;
          const wx = fe.x + uTx * su + fe.nx * sv;
          const wz = fe.z + uTz * su + fe.nz * sv;
          courtMaxWorldY = Math.max(courtMaxWorldY, terrain.getHeight(wx, wz));
        }
      }
      const courtFloorLocalY = Math.max(-0.35, courtMaxWorldY + 0.26 - streetY);

      // Central staircase divider spine + twin 7.2m wide concrete flights ascending smoothly from arcade level up to courtFloorLocalY!
      const stairBotLocal = terrain.getHeight(fe.x + uTx * courtMidU - fe.nx * 7.2, fe.z + uTz * courtMidU - fe.nz * 7.2) - streetY + 0.12;
      const stairSteps = 12;
      const stairRise = Math.max(0.4, courtFloorLocalY - stairBotLocal);
      const stairDivider = new THREE.Mesh(new THREE.BoxGeometry(1.1, stairRise + 1.4, 13.0), mats.creamTuff);
      stairDivider.position.set(courtMidU, stairBotLocal + stairRise * 0.5, -13.6);
      g.add(stairDivider);
      for (const side of [-1, 1]) {
        const flightU = courtMidU + side * 4.4;
        for (let s = 0; s < stairSteps; s++) {
          const t = (s + 1) / stairSteps;
          const stepTopY = stairBotLocal + t * stairRise;
          const stH = Math.max(1.8, stepTopY + 3.5);
          const st = new THREE.Mesh(new THREE.BoxGeometry(7.2, stH, 1.15), mats.graniteStep);
          st.position.set(flightU, stepTopY - stH * 0.5, -7.6 - s * 1.02);
          st.receiveShadow = true;
          g.add(st);
        }
        // Sloped dark-iron side handrail following ascending stair flights cleanly up to courtyard deck
        const railSlope = Math.atan2(stairRise, 11.4);
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.92, Math.hypot(11.4, stairRise)), mats.darkIron);
        rail.position.set(flightU + side * 3.55, stairBotLocal + stairRise * 0.5 + 0.52, -13.3);
        rail.rotation.x = railSlope;
        g.add(rail);
      }

      // 6) INNER COURTYARD (`holes[0]`): RAISED PAVED PLAZA, CIRCULAR SOVIET MODERNIST FOUNTAIN & TIERED OPEN GALLERIES!
      const plazaH = 7.2;
      const courtPlaza = new THREE.Mesh(makeTiledBox(courtW + 3.0, plazaH, courtD + 3.0, 3.2, 3.2), mats.graniteDeck);
      courtPlaza.position.set(courtMidU, courtFloorLocalY - plazaH * 0.5, courtMidV);
      courtPlaza.receiveShadow = true;
      g.add(courtPlaza);

      // Iconic Central Circular Soviet Modernist Stone Fountain seated cleanly on top of paved courtyard plaza!
      const ftnGrp = new THREE.Group();
      ftnGrp.position.set(courtMidU, courtFloorLocalY, courtMidV);
      const outerRim = new THREE.Mesh(new THREE.CylinderGeometry(4.05, 4.25, 0.72, 24), mats.creamTuff);
      outerRim.position.y = 0.36;
      outerRim.castShadow = true;
      outerRim.receiveShadow = true;
      const outerWater = new THREE.Mesh(new THREE.CylinderGeometry(3.65, 3.65, 0.08, 24), mats.waterBasin);
      outerWater.position.y = 0.66;
      const midPed = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 1.05, 1.35, 16), mats.creamTuff);
      midPed.position.y = 1.02;
      const upperBowl = new THREE.Mesh(new THREE.CylinderGeometry(1.85, 0.68, 0.48, 20), mats.creamTuff);
      upperBowl.position.y = 1.65;
      upperBowl.castShadow = true;
      const upperWater = new THREE.Mesh(new THREE.CylinderGeometry(1.62, 1.62, 0.06, 20), mats.waterBasin);
      upperWater.position.y = 1.88;
      const jetFinial = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.24, 0.95, 10), mats.bronze);
      jetFinial.position.y = 2.32;
      ftnGrp.add(outerRim, outerWater, midPed, upperBowl, upperWater, jetFinial);
      g.add(ftnGrp);

      // Cantilevered Open Courtyard Gallery Walkways (crisp tiled creamTuff slabs so zero stretched underside soffit!), Railings & Columns!
      const galleryDepth = 1.85;
      const galleryLevels = [
        courtFloorLocalY + 3.45,
        courtFloorLocalY + 6.55,
        localTop - 0.12,
      ];
      for (const gy of galleryLevels) {
        if (gy > localTop + 0.05) continue;
        const isRoofRailing = gy > localTop - 0.4;
        // North & South gallery runs (along U)
        for (const [vz, rOff] of [[courtV1 - galleryDepth * 0.5, -galleryDepth * 0.48], [courtV0 + galleryDepth * 0.5, galleryDepth * 0.48]]) {
          if (!isRoofRailing) {
            const slab = new THREE.Mesh(makeTiledBox(courtW, 0.26, galleryDepth, 2.6, 2.6), mats.creamTuff);
            slab.position.set(courtMidU, gy, vz);
            slab.castShadow = true;
            slab.receiveShadow = true;
            g.add(slab);
          }
          addOpenRailing(g, courtW - (isRoofRailing ? 0.6 : galleryDepth * 2), 0.96, courtMidU, gy + 0.12, isRoofRailing ? (vz > courtMidV ? courtV1 - 0.25 : courtV0 + 0.25) : (vz + rOff), mats.darkIron, false);
        }
        // West & East gallery runs (along V)
        for (const [ux, rOff] of [[courtU0 + galleryDepth * 0.5, galleryDepth * 0.48], [courtU1 - galleryDepth * 0.5, -galleryDepth * 0.48]]) {
          if (!isRoofRailing) {
            const slab = new THREE.Mesh(makeTiledBox(galleryDepth, 0.26, courtD - galleryDepth * 2, 2.6, 2.6), mats.creamTuff);
            slab.position.set(ux, gy, courtMidV);
            slab.castShadow = true;
            slab.receiveShadow = true;
            g.add(slab);
          }
          addOpenRailing(g, courtD - (isRoofRailing ? 0.6 : galleryDepth * 2), 0.96, isRoofRailing ? (ux < courtMidU ? courtU0 + 0.25 : courtU1 - 0.25) : (ux + rOff), gy + 0.12, courtMidV, mats.darkIron, true);
        }
      }
      // Slender cream-stone courtyard gallery columns tying all gallery decks cleanly down to the raised paved courtyard plaza!
      const gColH = Math.max(3.5, localTop - courtFloorLocalY - 0.35);
      for (const cx of [courtU0 + galleryDepth - 0.2, courtMidU, courtU1 - galleryDepth + 0.2]) {
        for (const cz of [courtV0 + galleryDepth - 0.2, courtMidV, courtV1 - galleryDepth + 0.2]) {
          if (cx === courtMidU && cz === courtMidV) continue;
          const col = new THREE.Mesh(makeTiledBox(0.36, gColH, 0.36, 1.5, 2.2), mats.creamTuff);
          col.position.set(cx, courtFloorLocalY + gColH * 0.5, cz);
          col.castShadow = true;
          g.add(col);
        }
      }

      // 7) Cleanly Integrated Argonauts Bas-Relief framed inside limestone masonry on the South-front upper tuff wall (NO floating slab!)
      const muralW = 16.4;
      const muralH = Math.min(4.4, upperH * 0.68);
      const muralU = 26.5;
      const muralY = localUpperBot + upperH * 0.52;
      const muralFrame = new THREE.Mesh(new THREE.BoxGeometry(muralW + 0.85, muralH + 0.72, 0.26), mats.creamTuff);
      muralFrame.position.set(muralU, muralY, 0.08);
      const muralPanel = new THREE.Mesh(new THREE.BoxGeometry(muralW, muralH, 0.16), mats.heroUnivermagRelief);
      muralPanel.position.set(muralU, muralY, 0.16);
      muralPanel.castShadow = true;
      g.add(muralFrame, muralPanel);

      // 8) Crisp Bilingual Signage right above the central colonnade entrance: სავაჭრო ცენტრი მერცხალი • MERTSKHALI
      const mertSignTex = makeSignTex({
        w: 1024,
        h: 128,
        bg: '#1c2426',
        fg: '#f6edd8',
        accent: '#e4be64',
        borderColor: '#b59d6b',
        topText: 'სავაჭრო ცენტრი მერცხალი',
        bottomText: 'SHOPPING MALL MERTSKHALI  •  4 TSERETELI ST',
        topSize: 44,
        bottomSize: 24,
      });
      addSignMesh(g, mertSignTex, 15.2, 1.38, 0.22, courtMidU, localUpperBot + 1.15, 0.24);

      // Rear/side lower slope windows so East/North/South walls never read as blank stone blocks
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, (nx, nz) => nx * fe.nx + nz * fe.nz < 0.7, {
        floors: 2,
        bayStep: 5.5,
        winW: 1.9,
        winH: 1.75,
        frameMat: mats.creamTuff,
        pilasterMat: mats.creamTuff,
        cornice: false,
      });

      // 9) Authentic Soviet department-store rooftop penthouses, HVAC skids & exhaust vents (strictly outside inner courtyard hole!)
      const roofLocalY = topY - 0.08 - streetY;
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

      // NORTH WALL facing North Akaki Tsereteli St & Gorgasali (u = u0 = -19.2, brg = 1.1°, SV step_182_shot_1!):
      // Add framed 2F windows + exact `G&T FAST FOOD DRIVE` dark-timber/glass kiosk w/ red-and-black fascia & blue MTIS umbrella!
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, (nx, nz) => nz < -0.7, {
        floors: 2,
        startFloor: 1,
        bayStep: 4.0,
        winW: 1.4,
        winH: 1.55,
        frameMat: mats.crispWhite,
        pilasterMat: mats.crispWhite,
        pilasters: false,
      });
      const gtKiosk = new THREE.Group();
      gtKiosk.position.set(u0 - 1.45, 0, -3.4);
      const gtBody = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.95, 5.2), mats.darkTimber);
      gtBody.position.set(0, 1.48, 0);
      gtBody.castShadow = true;
      const gtGlass = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.65, 3.8), mats.darkGlass);
      gtGlass.position.set(-1.26, 1.55, 0);
      const gtAwning = new THREE.Mesh(new THREE.BoxGeometry(3.15, 0.72, 5.55), mats.darkIron);
      gtAwning.position.set(-0.2, 3.05, 0);
      const gtSignTex = makeSignTex({
        w: 512,
        h: 96,
        bg: '#b82026',
        fg: '#ffffff',
        accent: '#f8e6a8',
        borderColor: '#181a1c',
        topText: 'G&T   FAST FOOD DRIVE',
        bottomText: 'სწრაფი კვება  •  დრაივი',
        topSize: 34,
        bottomSize: 20,
      });
      addSignMesh(gtKiosk, gtSignTex, 0.14, 0.68, 5.45, -1.78, 3.06, 0, 0);
      // Bright blue MTIS cafe umbrella & counter outside G&T Drive
      const mtisTop = new THREE.Mesh(new THREE.ConeGeometry(2.35, 0.68, 4), mats.seatBlue);
      mtisTop.rotation.y = Math.PI / 4;
      mtisTop.position.set(-2.2, 2.55, 3.2);
      const mtisPole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.5, 6), mats.darkIron);
      mtisPole.position.set(-2.2, 1.25, 3.2);
      gtKiosk.add(gtBody, gtGlass, gtAwning, mtisTop, mtisPole);
      g.add(gtKiosk);

      bespokeGroup.add(g);
    }

    // 14. CLEAN HOUSE + CREAM STONE NEOCLASSICAL SHOPPING GALLERY (`clean_house`, way/1299964566 — step_8 & step_184_shot_1!)
    else if (fId === 'clean_house') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const W = lb.spanU;
      const D = lb.spanV;

      // 3D molded neoclassical dentil cornice wrapping ALL 4 elevations (North, East Tsereteli & South Tsereteli!)
      const frontCornice = new THREE.Mesh(new THREE.BoxGeometry(W + 0.6, 0.44, 0.65), mats.warmCream);
      frontCornice.position.set(lb.midU, h - 0.12, 0.25);
      const eastCornice = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.44, D + 0.6), mats.warmCream);
      eastCornice.position.set(lb.minU - 0.12, h - 0.12, lb.midV);
      const southCornice = new THREE.Mesh(new THREE.BoxGeometry(W + 0.6, 0.44, 0.65), mats.warmCream);
      southCornice.position.set(lb.midU, h - 0.12, lb.minV - 0.15);
      g.add(frontCornice, eastCornice, southCornice);

      // Commercial rooftop HVAC skids & exhaust vents set back behind Clean House front cornice
      addRooftopHVAC(g, lb.midU - 1.2, h - 0.08, -11.5, 0, 1.0);
      addRooftopHVAC(g, lb.midU + 1.0, h - 0.08, -26.0, Math.PI, 1.05);
      addRooftopVent(g, lb.midU - 2.4, h - 0.08, -18.5, 0.95);
      addRooftopVent(g, lb.midU + 1.8, h - 0.08, -38.0, 1.0);

      // Projecting bright yellow fascia box over Clean House right 54% (when facing South from Avaliani street)
      const chW = W * 0.54;
      const yellowFascia = new THREE.Mesh(
        new THREE.BoxGeometry(chW, 0.82, 0.34),
        new THREE.MeshStandardMaterial({ color: '#f4be22', roughness: 0.46 })
      );
      yellowFascia.position.set(lb.maxU - chW * 0.5, h - 0.88, 0.22);
      const roundSign = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.14, 16), mats.crispWhite);
      roundSign.rotation.x = Math.PI / 2;
      roundSign.position.set(lb.minU + 0.2, 3.1, 0.65);

      // Northern 11m of East flank stays Fast-Food corner (step_8.png!)
      const ffPanel = new THREE.Mesh(new THREE.PlaneGeometry(10.8, h), mats.heroCleanHouseFastFood);
      ffPanel.rotation.y = -Math.PI / 2;
      ffPanel.position.set(lb.minU - 0.06, h * 0.5, -5.5);
      const ffFascia = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.72, 6.2), mats.darkIron);
      ffFascia.position.set(lb.minU - 0.16, 3.15, -3.8);
      g.add(yellowFascia, roundSign, ffPanel, ffFascia);

      // Iconic orange-and-white Bank of Georgia PayBox kiosk on the NE corner + blue cafe umbrella
      const payBody = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.85, 0.52), mats.crispWhite);
      payBody.position.set(lb.minU - 0.75, 0.92, 0.95);
      const payTop = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.32, 0.68), mats.bogOrange);
      payTop.position.set(lb.minU - 0.75, 1.85, 1.02);
      const umbTop = new THREE.Mesh(new THREE.ConeGeometry(2.2, 0.68, 4), mats.seatBlue);
      umbTop.rotation.y = Math.PI / 4;
      umbTop.position.set(lb.minU - 2.6, 2.55, -3.4);
      const umbPole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.5, 6), mats.darkIron);
      umbPole.position.set(lb.minU - 2.6, 1.25, -3.4);
      const cafeTable = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 0.06, 10), mats.darkIron);
      cafeTable.position.set(lb.minU - 2.6, 0.76, -3.4);
      g.add(payBody, payTop, umbTop, umbPole, cafeTable);

      // CREAM STONE NEOCLASSICAL SHOPPING GALLERY (`CHARM` / `TOY STORE`, step_184_shot_1!) along East Tsereteli (v = -12..-53) & South end!
      const galV0 = -12.5;
      const galV1 = -52.5;
      const galLen = galV0 - galV1; // 40m continuous neoclassical gallery!
      const galMidV = (galV0 + galV1) * 0.5;
      const eastX = lb.minU - 0.32;

      // 5-step continuous stone entrance staircase running the full length of the Shopping Gallery along Akaki Tsereteli St!
      for (let s = 0; s < 5; s++) {
        const st = new THREE.Mesh(new THREE.BoxGeometry(2.3 - s * 0.36, 0.16, galLen + 1.2), mats.graniteStep);
        st.position.set(eastX - 1.15 + s * 0.18, -0.35 + s * 0.16, galMidV);
        st.receiveShadow = true;
        g.add(st);
      }

      // Stepped attic parapet & central classical pedimented portal (v = galMidV, matching step_184_shot_1!)
      const attParapet = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.85, 13.5), mats.creamTuff);
      attParapet.position.set(eastX + 0.16, h + 0.38, galMidV);
      attParapet.castShadow = true;
      const portalFrame = new THREE.Mesh(new THREE.BoxGeometry(0.46, h + 0.35, 11.4), mats.creamTuff);
      portalFrame.position.set(eastX + 0.08, (h + 0.35) * 0.5, galMidV);
      g.add(attParapet, portalFrame);

      // Paired Corinthian pilasters dividing 8 rhythmic cream-limestone shopfront bays along East Tsereteli!
      const galBays = 8;
      const bayStep = galLen / galBays;
      for (let i = 0; i <= galBays; i++) {
        const pz = galV0 - i * bayStep;
        const pil = new THREE.Mesh(new THREE.BoxGeometry(0.34, h - 0.12, 0.42), mats.crispWhite);
        pil.position.set(eastX - 0.04, h * 0.5, pz);
        pil.castShadow = true;
        const cap = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.28, 0.56), mats.crispWhite);
        cap.position.set(eastX - 0.06, h - 0.42, pz);
        g.add(pil, cap);
        if (i < galBays) {
          const bz = pz - bayStep * 0.5;
          const shopFrame = new THREE.Mesh(new THREE.BoxGeometry(0.14, 3.05, 2.35), mats.darkIron);
          shopFrame.position.set(eastX + 0.12, 1.85, bz);
          const shopGlass = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.82, 2.12), mats.darkGlass);
          shopGlass.position.set(eastX + 0.10, 1.85, bz);
          const archRim = new THREE.Mesh(new THREE.TorusGeometry(1.08, 0.11, 6, 12, Math.PI), mats.crispWhite);
          archRim.rotation.y = Math.PI / 2;
          archRim.position.set(eastX + 0.02, 3.25, bz);
          g.add(shopFrame, shopGlass, archRim);
        }
      }
      // Crisp boutique fascia plaques (`CHARM` & `TOY STORE`) integrated neatly into the neoclassical gallery!
      const charmTex = makeSignTex({ w: 256, h: 72, bg: '#1e2224', fg: '#f6f0e2', topText: 'CHARM • შარმი', singleLine: true, topSize: 28 });
      const toyTex = makeSignTex({ w: 256, h: 72, bg: '#f6f2e8', fg: '#26292c', borderColor: '#26292c', topText: 'TOY STORE', singleLine: true, topSize: 32 });
      addSignMesh(g, charmTex, 0.14, 0.56, 2.4, eastX - 0.12, 3.65, galMidV + 2.8);
      addSignMesh(g, toyTex, 0.14, 0.56, 2.2, eastX - 0.12, 3.65, galMidV - 2.6);

      // Replace blank South wall facing northbound Tsereteli riders with neoclassical cream pilasters & arched shop windows!
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, (nx, nz) => nz > 0.7, {
        floors: 1,
        bayStep: 3.4,
        winW: 1.75,
        winH: 2.35,
        arched: true,
        frameMat: mats.crispWhite,
        pilasterMat: mats.crispWhite,
      });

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
    else if (fId === 'public_school_avaliani') {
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

      // Curved East & NE limestone facade facing Imereti Square & Akaki Tsereteli St: rhythmic 2F tall classroom windows & pilasters!
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, (nx, nz, len) => (nx > 0.35 || nz < -0.5) && len >= 3.2, {
        floors: 2,
        bayStep: 3.1,
        winW: 1.48,
        winH: 2.05,
        frameMat: mats.crispWhite,
        pilasterMat: mats.creamTuff,
        minLen: 3.2,
      });

      bespokeGroup.add(g);
    }

    // 16. BANK OF GEORGIA & MARKET "SESILI" UNIFIED 3-STORY BUILDING (`bank_of_georgia_sesili`, way/652975673 — SV-45!)
    else if (fId === 'bank_of_georgia_sesili') {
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

      // Architectural windows, pilasters & Juliette balconies on exposed South rear & East/West walls!
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, (nx, nz) => nx * fe.nx + nz * fe.nz < 0.6, {
        floors: 3,
        bayStep: 3.8,
        winW: 1.4,
        winH: 1.72,
        frameMat: mats.crispWhite,
        pilasterMat: mats.ochreStucco,
        balconies: true,
      });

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

    // 16c. SUPER MARKET LUKA & MAGIGUGA COMMERCIAL CENTER (`credo_bank_imereti`, way/810171161 — step_182_shot_1!)
    else if (fId === 'credo_bank_imereti') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const W = Math.min(fe.len, lb.spanU);
      const D = lb.spanV;

      // Full-width 2nd-floor continuous glass commercial curtain wall wrapping front W edge + returning along South & North flanks!
      const midBeam = new THREE.Mesh(new THREE.BoxGeometry(W + 0.35, 0.28, 0.42), mats.crispWhite);
      midBeam.position.set(0, h * 0.5, 0.16);
      const glass2fFront = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.3, h * 0.44), mats.darkGlass);
      glass2fFront.position.set(0, h * 0.74, 0.08);
      g.add(midBeam, glass2fFront);
      for (let i = 0; i <= 14; i++) {
        const mx = -W * 0.48 + (i / 14) * (W * 0.96);
        const mull = new THREE.Mesh(new THREE.BoxGeometry(0.09, h * 0.46, 0.14), mats.warmCream);
        mull.position.set(mx, h * 0.74, 0.12);
        g.add(mull);
      }
      // Crisp signage: სუპერ მარკეტი ლუკა / SUPER MARKET LUKA + ახალი სავაჭრო ცენტრი MAGIGUGA
      const lukaTex = makeSignTex({
        w: 1024,
        h: 112,
        bg: '#a82224',
        fg: '#ffffff',
        accent: '#f8df7a',
        topText: 'სუპერ მარკეტი ლუკა  •  SUPER MARKET LUKA',
        bottomText: 'ახალი სავაჭრო ცენტრი  MAGIGUGA',
        topSize: 36,
        bottomSize: 26,
      });
      addSignMesh(g, lukaTex, W * 0.86, 1.05, 0.22, 0, h * 0.52, 0.26);

      // Wrap 2nd-floor glazing & ground-floor framed shopfront windows onto visible South (brg=181.5°) & North (brg=1.5°) flanks!
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, (nx, nz) => Math.abs(nz) > 0.7, {
        floors: 2,
        bayStep: 3.4,
        winW: 2.1,
        winH: 1.85,
        frameMat: mats.warmCream,
        pilasterMat: mats.warmCream,
      });
      // Wide concrete entrance apron along West Tsereteli front
      const apron = new THREE.Mesh(new THREE.BoxGeometry(W + 0.6, 0.26, 2.2), mats.graniteStep);
      apron.position.set(0, -0.05, 1.1);
      apron.receiveShadow = true;
      g.add(apron);
      bespokeGroup.add(g);
    }

    // 16d. MERTSKHALI COMPLEX #2: HOTEL NIKALA (#13) + BANQUET HALL MERTSKHALI + DAILY + KHVAMLI (`nikala_hotel`, way/938206078 — step_178_shot_2 & step_180_shot_1!)
    else if (fId === 'nikala_hotel') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const fw = fe.len; // 15.8m South-facing Imereti Square Hotel Nikala front
      const tx = fe.nz;
      const tz = -fe.nx;
      const midFloorY = heights.plinthTopY + 3.95;

      // 1) Split the real 27-vertex polygon footprint cleanly by architectural wing (ZERO uniform blob!):
      //    - West/South Wing (u <= 8.1, v >= -30.5): Hotel Nikala (#13) rusticated cream stone (`heroNikalaHotel`)
      //    - East/SE Corner Wing (u > 7.6, v > -26.5): Ground = `heroMertskhaliDailyGround`, Upper = `heroMertskhaliGlassTower`
      //    - North Stone Wing (`ხვამლი`, v <= -26.5): `heroMertskhaliNorthStone`
      const plinthBkt = { pos: [], norm: [], uv: [], idx: [] };
      const nikalaBkt = { pos: [], norm: [], uv: [], idx: [] };
      const dailyBkt = { pos: [], norm: [], uv: [], idx: [] };
      const glassBkt = { pos: [], norm: [], uv: [], idx: [] };
      const northStoneBkt = { pos: [], norm: [], uv: [], idx: [] };
      const roofBkt = { pos: [], norm: [], uv: [], idx: [] };
      const trimBkt = { pos: [], norm: [], uv: [], idx: [] };

      const localMidUV = (x0, z0, x1, z1) => {
        const mx = 0.5 * (x0 + x1) - fe.x;
        const mz = 0.5 * (z0 + z1) - fe.z;
        return [mx * tx + mz * tz, mx * fe.nx + mz * fe.nz];
      };
      const isNorthStone = (_nx, _nz, x0, z0, x1, z1) => {
        const [, mv] = localMidUV(x0, z0, x1, z1);
        return mv <= -26.5;
      };
      const isMertskhaliWing = (_nx, _nz, x0, z0, x1, z1) => {
        const [mu, mv] = localMidUV(x0, z0, x1, z1);
        return mv > -26.5 && mu > 7.95;
      };

      extrudeWallRing(plinthBkt, b.pts, heights.baseY, heights.plinthTopY, 6.0, 4.0);
      extrudeWallRing(nikalaBkt, b.pts, heights.plinthTopY - 0.05, heights.wallTopY, 12.0, h, (nx, nz, x0, z0, x1, z1) => !isNorthStone(nx, nz, x0, z0, x1, z1) && !isMertskhaliWing(nx, nz, x0, z0, x1, z1));
      extrudeWallRing(dailyBkt, b.pts, heights.plinthTopY - 0.05, midFloorY, 14.0, 4.0, isMertskhaliWing);
      extrudeWallRing(glassBkt, b.pts, midFloorY - 0.05, heights.wallTopY, 12.0, heights.wallTopY - midFloorY, isMertskhaliWing);
      extrudeWallRing(northStoneBkt, b.pts, heights.plinthTopY - 0.05, heights.wallTopY, 12.0, h, isNorthStone);
      pushOverhangingHippedRoof(roofBkt, trimBkt, b, heights.wallTopY, heights.topY, 0.58, 0.14, 2.5);

      const mPl = makeBucketMesh(plinthBkt, mats.stonePlinth, true, true);
      const mNk = makeBucketMesh(nikalaBkt, mats.heroNikalaHotel, true, true);
      const mDl = makeBucketMesh(dailyBkt, mats.heroMertskhaliDailyGround, true, true);
      const mGl = makeBucketMesh(glassBkt, mats.heroMertskhaliGlassTower, true, true);
      const mNs = makeBucketMesh(northStoneBkt, mats.heroMertskhaliNorthStone, true, true);
      const mRf = makeBucketMesh(roofBkt, mats.roofEmeraldGreen, true, true);
      const mTr = makeBucketMesh(trimBkt, mats.eaveTrimLight, true, false);
      for (const mm of [mPl, mNk, mDl, mGl, mNs, mRf, mTr]) {
        if (mm) bespokeGroup.add(mm);
      }

      // 2) WEST/SOUTH WING: HOTEL NIKALA (#13) — rusticated cream stone, green-tinted stair strips, balconies, Pharmadepot & rooftop sign!
      for (const by of [3.65, 6.85]) {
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

      // 4-story Hotel Nikala vertical green-tinted glass stair-tower strip wing along East flank e14 (u = +7.9, v = -9.4..0, step_178_shot_2!)
      const stairH = h + 1.55;
      const stairBlock = new THREE.Mesh(new THREE.BoxGeometry(1.15, stairH, 9.4), mats.creamTuff);
      stairBlock.position.set(7.65, stairH * 0.5, -4.7);
      stairBlock.castShadow = true;
      const stairCap = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.36, 9.8), mats.creamTuff);
      stairCap.position.set(7.65, stairH + 0.12, -4.7);
      g.add(stairBlock, stairCap);
      for (let i = 0; i < 3; i++) {
        const vz = -1.75 - i * 2.95;
        const gStrip = new THREE.Mesh(new THREE.BoxGeometry(0.16, stairH - 1.35, 1.15), mats.emeraldGlass);
        gStrip.position.set(8.22, stairH * 0.5 + 0.15, vz);
        g.add(gStrip);
      }
      // Vertical black/gold "HOTEL" letters along the Hotel Nikala corner
      const vertNikalaTex = makeSignTex({ w: 96, h: 384, bg: '#1b2024', fg: '#e8c45e', topText: 'HOTEL', bottomText: 'NIKALA', topSize: 24, bottomSize: 20 });
      addSignMesh(g, vertNikalaTex, 0.36, 2.8, 0.18, 8.28, 6.2, -0.35, 0.35);

      // 4th-floor emerald mansard penthouse + crisp high-contrast framed rooftop sign "სასტუმრო ნიკალა • HOTEL NIKALA" (P3-3 fix!)
      const attic = new THREE.Mesh(new THREE.BoxGeometry(fw * 0.58, 2.05, 6.2), mats.roofEmeraldGreen);
      attic.position.set(fw * 0.08, h + 0.95, -2.8);
      attic.castShadow = true;
      const nikalaSignTex = makeSignTex({
        w: 512,
        h: 128,
        bg: '#14241e',
        fg: '#ff5256',
        accent: '#f4f8fc',
        borderColor: '#e4c26a',
        topText: 'სასტუმრო      HOTEL',
        bottomText: 'ნიკალა        NIKALA',
        topSize: 34,
        bottomSize: 38,
      });
      addSignMesh(g, nikalaSignTex, fw * 0.58, 1.54, 0.24, fw * 0.08, h + 2.55, 0.25, 0);
      g.add(attic);

      // 3) EAST/SE WING: BANQUET HALL / MALL MERTSKHALI (`საბანკეტო დარბაზი მერცხალი`) + `დეილი / DAILY` (step_178_shot_2 & step_180_shot_1!)
      // Iconic 3-story cylindrical emerald-green curtain-wall glass corner tower centered on curved corner arc (u = 15.8, v = -12.6, R = 4.3m!)
      const cylU = 15.8;
      const cylV = -12.6;
      const cylR = 4.25;
      const cylBotY = 4.0;
      const cylH = h + 2.15 - cylBotY;
      const cylGlass = new THREE.Mesh(new THREE.CylinderGeometry(cylR, cylR, cylH, 24), mats.heroMertskhaliGlassTower);
      cylGlass.position.set(cylU, cylBotY + cylH * 0.5, cylV);
      cylGlass.castShadow = true;
      const cylCrown = new THREE.Mesh(new THREE.CylinderGeometry(cylR + 0.42, cylR + 0.36, 0.46, 24), mats.roofEmeraldGreen);
      cylCrown.position.set(cylU, cylBotY + cylH + 0.18, cylV);
      cylCrown.castShadow = true;
      g.add(cylGlass, cylCrown);

      // Dark charcoal vertical & horizontal steel mullions wrapping the 3-story cylindrical emerald-green glass corner tower!
      const mullCount = 14;
      for (let m = 0; m < mullCount; m++) {
        const ang = (m / mullCount) * Math.PI * 2;
        const mv = new THREE.Mesh(new THREE.BoxGeometry(0.09, cylH, 0.12), mats.darkIron);
        mv.position.set(cylU + Math.cos(ang) * (cylR + 0.04), cylBotY + cylH * 0.5, cylV + Math.sin(ang) * (cylR + 0.04));
        mv.rotation.y = -ang;
        g.add(mv);
      }
      for (const ry of [cylBotY + 0.15, cylBotY + cylH * 0.34, cylBotY + cylH * 0.67, cylBotY + cylH - 0.12]) {
        const hRing = new THREE.Mesh(new THREE.TorusGeometry(cylR + 0.05, 0.075, 6, 24), mats.darkIron);
        hRing.rotation.x = Math.PI / 2;
        hRing.position.set(cylU, ry, cylV);
        g.add(hRing);
      }

      // Sweeping curved 2nd-floor balcony deck + ornate black wrought-iron railings wrapping around the SE corner & East Tsereteli front!
      const balY = 4.02;
      // Curved corner balcony arc slab + railing (R = 5.3m centered on cylU, cylV)
      const curveBalDeck = new THREE.Mesh(new THREE.CylinderGeometry(cylR + 1.15, cylR + 1.05, 0.28, 22, 1, false, -0.25, Math.PI * 0.85), mats.creamTuff);
      curveBalDeck.position.set(cylU, balY, cylV);
      curveBalDeck.castShadow = true;
      g.add(curveBalDeck);
      const curveRailTop = new THREE.Mesh(new THREE.TorusGeometry(cylR + 1.08, 0.05, 6, 20, Math.PI * 0.85), mats.darkIron);
      curveRailTop.rotation.x = Math.PI / 2;
      curveRailTop.rotation.z = -0.25;
      curveRailTop.position.set(cylU, balY + 1.04, cylV);
      const curveRailMid = curveRailTop.clone();
      curveRailMid.position.y = balY + 0.56;
      g.add(curveRailTop, curveRailMid);
      for (let i = 0; i <= 16; i++) {
        const a = -0.25 + (i / 16) * (Math.PI * 0.85);
        const sp = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.96, 0.04), mats.darkIron);
        sp.position.set(cylU + Math.sin(a) * (cylR + 1.08), balY + 0.56, cylV + Math.cos(a) * (cylR + 1.08));
        g.add(sp);
      }
      // Straight South balcony run (u = 8.1..15.8, v = -8.2) & East balcony run (u = 20.4, v = -12.6..-26.0)
      const sBalSlab = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.28, 1.35), mats.creamTuff);
      sBalSlab.position.set(12.0, balY, -8.5);
      sBalSlab.castShadow = true;
      const eBalSlab = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.28, 14.0), mats.creamTuff);
      eBalSlab.position.set(20.45, balY, -19.4);
      eBalSlab.castShadow = true;
      g.add(sBalSlab, eBalSlab);
      addOpenRailing(g, 8.0, 0.98, 12.0, balY + 0.14, -7.88, mats.darkIron, false);
      addOpenRailing(g, 13.8, 0.98, 21.08, balY + 0.14, -19.4, mats.darkIron, true);

      // 3rd-floor setback terrace wrought-iron railing above the glass wings (step_178_shot_2!)
      addOpenRailing(g, 7.6, 0.95, 11.8, h + 0.06, -8.85, mats.darkIron, false);
      addOpenRailing(g, 12.5, 0.95, 20.0, h + 0.06, -19.6, mats.darkIron, true);

      // Ground-floor cream-stone piers supporting the sweeping Mertskhali balcony + unobstructed `დეილი / DAILY` fascia mounted PROUD of pier line (P1-2 fix!)
      const pierCoords = [
        [8.4, -8.1],
        [11.8, -8.1],
        [15.2, -8.1],
        [18.8, -9.2],
        [20.6, -12.4],
        [20.6, -16.4],
        [20.6, -20.4],
        [20.6, -24.4],
      ];
      for (const [pu, pv] of pierCoords) {
        const p = new THREE.Mesh(new THREE.BoxGeometry(0.68, balY + 0.4, 0.68), mats.creamTuff);
        p.position.set(pu, balY * 0.5 - 0.2, pv);
        p.castShadow = true;
        const pCap = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.24, 0.84), mats.crispWhite);
        pCap.position.set(pu, balY - 0.22, pv);
        g.add(p, pCap);
      }
      const dailySignTex = makeSignTex({
        w: 512,
        h: 96,
        bg: '#1c7c3e',
        fg: '#ffffff',
        accent: '#f5d442',
        topText: 'დეილი   •   DAILY',
        singleLine: true,
        topSize: 44,
      });
      // Mount cleanly on the outer face of the 2F balcony beam AHEAD of the colonnade piers (u=21.18 & v=-7.78 -> ZERO pier slicing!)
      addSignMesh(g, dailySignTex, 6.8, 0.86, 0.18, 12.0, balY - 0.08, -7.76, 0);
      addSignMesh(g, dailySignTex, 0.18, 0.86, 7.6, 21.18, balY - 0.08, -18.5, 0);

      // Bold white-on-black `საბანკეტო დარბაზი მერცხალი` parapet sign + vertical `დარბაზი` blade sign!
      const banquetSignTex = makeSignTex({
        w: 1024,
        h: 112,
        bg: '#141719',
        fg: '#ffffff',
        accent: '#d8e4dc',
        borderColor: '#3a4246',
        topText: 'საბანკეტო დარბაზი მერცხალი',
        bottomText: 'BANQUET HALL & MALL MERTSKHALI',
        topSize: 40,
        bottomSize: 22,
      });
      addSignMesh(g, banquetSignTex, 7.8, 1.05, 0.2, 11.8, h + 0.65, -8.68, 0);
      addSignMesh(g, banquetSignTex, 0.2, 1.05, 8.8, 20.15, h + 0.65, -19.8, 0);
      const bladeSignTex = makeSignTex({ w: 128, h: 384, bg: '#15191c', fg: '#ffffff', topText: 'დარბაზი', bottomText: 'მერცხალი', topSize: 24, bottomSize: 20 });
      addSignMesh(g, bladeSignTex, 0.42, 3.2, 0.22, 21.1, 7.6, -15.0, 0.4);

      // 4) NORTH STONE WING (`ხვამლი` cream-stone masonry raised cleanly above the uphill 26 Maisi St sidewalk — P1-2 fix!)
      const nwx = fe.x + tx * 20.0 + fe.nx * (-27.4);
      const nwz = fe.z + tz * 20.0 + fe.nz * (-27.4);
      const northGroundLocal = terrain.getHeight(nwx, nwz) - heights.plinthTopY;
      const khBaseY = Math.max(0.2, northGroundLocal + 0.08);
      const khPlinth = new THREE.Mesh(makeTiledBox(0.85, Math.max(1.2, khBaseY + 1.2), 6.8, 2.2, 1.8), mats.creamTuff);
      khPlinth.position.set(20.12, khBaseY - Math.max(1.2, khBaseY + 1.2) * 0.5, -27.6);
      const khWinFrame = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.35, 3.8), mats.darkIron);
      khWinFrame.position.set(20.02, khBaseY + 1.38, -27.4);
      const khWinGlass = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.15, 3.55), mats.darkGlass);
      khWinGlass.position.set(20.04, khBaseY + 1.38, -27.4);
      const khStep = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.24, 4.4), mats.graniteStep);
      khStep.position.set(20.52, khBaseY + 0.06, -27.4);
      g.add(khPlinth, khWinFrame, khWinGlass, khStep);
      const khvamliTex = makeSignTex({
        w: 512,
        h: 96,
        bg: '#2c2924',
        fg: '#f2e6cc',
        borderColor: '#b59d6b',
        topText: 'ხვამლი  •  KHVAMLI',
        singleLine: true,
        topSize: 38,
      });
      addSignMesh(g, khvamliTex, 0.22, 0.92, 5.6, 20.22, Math.max(4.4, khBaseY + 3.15), -27.4, 0);

      bespokeGroup.add(g);
    }

    // 17. TSKALTUBO MARKET ARCHED GLASS HALL (`tskaltubo_market_hall`, way/798924292 — SV-50, SV-53, SV-54!)
    else if (fId === 'tskaltubo_market_hall') {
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
      extrudeWallRing(mhGlassBucket, b.pts, heights.plinthTopY - 0.05, heights.plinthTopY + baseH, 8.0, baseH, (nx, nz) => !isSwFlank(nx, nz));
      pushFlatPolyCap(mhCapBucket, b.pts, [], heights.plinthTopY + baseH, 0.08);
      const mPlinth = makeBucketMesh(mhPlinthBucket, mats.stonePlinth, true);
      const mFlank = makeBucketMesh(mhFlankBucket, mats.heroMarketHallFlank, true);
      const mGlass = makeBucketMesh(mhGlassBucket, mats.heroMarketGlass, true);
      const mCap = makeBucketMesh(mhCapBucket, mats.roofFlat, false);
      if (mPlinth) root.add(mPlinth);
      if (mFlank) root.add(mFlank);
      if (mGlass) root.add(mGlass);
      if (mCap) root.add(mCap);

      // Flanking clerestory glass wings tiled cleanly (5.5m repeat instead of stretched 30.5m single UV!) + vertical pilasters along NE/North alley (P1-4 fix!)
      const sideW = W * 0.2;
      const sideH = 3.4;
      for (const side of [-1, 1]) {
        const wing = new THREE.Mesh(makeTiledBox(sideW, sideH, Dfront - 0.5, 5.5, sideH), [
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
      // Rhythmic concrete pilasters & horizontal belt beam articulating the full 51m North/NE Market Hall rear alley elevation (6G fix!)
      const neWallU = midU + W * 0.5 + 0.06;
      const neBelt = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.34, Dfront + 0.2), mats.crispWhite);
      neBelt.position.set(neWallU, baseH, -Dfront * 0.5);
      g.add(neBelt);
      for (let i = 0; i <= 7; i++) {
        const pz = -0.4 - (i / 7) * (Dfront - 0.8);
        const pil = new THREE.Mesh(new THREE.BoxGeometry(0.32, baseH + sideH, 0.36), mats.crispWhite);
        pil.position.set(neWallU, (baseH + sideH) * 0.5, pz);
        pil.castShadow = true;
        g.add(pil);
      }
      for (let i = 0; i <= 4; i++) {
        const pz = -Dfront - 0.5 - (i / 4) * 19.4;
        const pil = new THREE.Mesh(new THREE.BoxGeometry(0.32, baseH + 0.1, 0.36), mats.crispWhite);
        pil.position.set(10.85, baseH * 0.5, pz);
        g.add(pil);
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
    else if (fId === 'market_plaza_strip') {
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
      // Eliminate blank 53.6m North rear wall facing Akaki Tsereteli 1st Lane w/ pilasters, high windows & service doors!
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, (nx, nz) => nx * fe.nx + nz * fe.nz < 0.5, {
        floors: 1,
        bayStep: 4.4,
        winW: 1.65,
        winH: 1.45,
        frameMat: mats.crispWhite,
        pilasterMat: mats.warmCream,
      });
      bespokeGroup.add(g);
    }

    // 19. SOUTH BAZAAR SHOPS: Pastry House "Aphrodite" & Beer Shop (`bazaar_beer_gallery`), Merlin (`bazaar_merlin_salon`), 2F Gifts (`bazaar_gifts_magenta`) — SV-46 & SV-47!
    else if (fId === 'bazaar_beer_gallery') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const W = lb.spanU;
      // Aphrodite + Beer Gallery composite signage now lives cleanly on hero.bazaarBeerGallery (NO floating blue box — G9 fix!)
      addSplitAC(g, lb.minU + 0.85, 3.15, 0.18, 0);
      addBalustrade(g, lb.maxU - W * 0.34, lb.maxU - 0.2, 0.05, 0.95, 0.85, mats.crispWhite);
      // Open-spindle curved grey iron double courtyard gate immediately east of Aphrodite
      addOpenSpindleGate(g, 3.6, 2.05, lb.minU - 2.3, 0.0, 0.35, mats.galvanizedSteel, 0);
      bespokeGroup.add(g);
    }
    else if (fId === 'bazaar_merlin_salon' || fId === 'bazaar_gifts_magenta') {
      const g = makeLocalRoot(b, heights.plinthTopY);
      const overhang = new THREE.Mesh(new THREE.BoxGeometry(lb.spanU + 0.4, 0.16, 1.45), mats.darkIron);
      overhang.position.set(lb.midU, 3.25, 0.72);
      g.add(overhang);
      if (fId === 'bazaar_merlin_salon') {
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
    else if (fId === 'bazaar_dental_pepsi_produce') {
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
    else if (fId === 'bazaar_hall_west') {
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
    else if (fId === 'market_west_annex_2f') {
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

      // Recessed industrial steel windows along exposed 49.8m side/rear flanks!
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, () => true, {
        floors: 1,
        bayStep: 4.8,
        winW: 1.8,
        winH: 1.2,
        frameMat: mats.darkIron,
        pilasterMat: mats.concreteGrey,
        cornice: false,
      });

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

    // =========================================================================
    // 23. AKAKI TSERETELI ST NEIGHBORS (Deliverable 3 — Zero Generic Defaults!)
    // =========================================================================
    else if (fId === 'tsereteli_1_retail') {
      // 1 Akaki Tsereteli St (way/798872241): Basalt-plinth 4-bay white glass hall + white arched pavilion (`ფეიელი-საო`)!
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const W = lb.spanU; // 30.9m
      // Continuous dark basalt stone plinth + wide entry steps along Tsereteli frontage
      const bPlinth = new THREE.Mesh(new THREE.BoxGeometry(W + 0.4, 1.4, 0.72), mats.darkBasalt);
      bPlinth.position.set(lb.midU, 0.25, 0.28);
      const cornice = new THREE.Mesh(new THREE.BoxGeometry(W + 0.6, 0.42, 0.68), mats.crispWhite);
      cornice.position.set(lb.midU, h - 0.14, 0.24);
      g.add(bPlinth, cornice);
      // Left 4-bay white glass hall (u = -15.2..+5.2)
      const hallW = 20.4;
      for (let i = 0; i <= 4; i++) {
        const px = lb.minU + 0.4 + (i / 4) * hallW;
        const pil = new THREE.Mesh(new THREE.BoxGeometry(0.46, h - 0.3, 0.36), mats.crispWhite);
        pil.position.set(px, h * 0.5, 0.16);
        pil.castShadow = true;
        g.add(pil);
        if (i < 4) {
          const bx = px + (hallW / 4) * 0.5;
          const glass = new THREE.Mesh(new THREE.BoxGeometry(hallW / 4 - 0.75, h - 1.5, 0.14), mats.darkGlass);
          glass.position.set(bx, 1.0 + (h - 1.5) * 0.5, 0.08);
          addRecessedWindowFrame(g, hallW / 4 - 0.7, h - 1.45, bx, 1.0 + (h - 1.5) * 0.5, 0.12, { frameMat: mats.darkIron, sillMat: mats.crispWhite, depth: 0.14, sill: true });
          g.add(glass);
        }
      }
      // Right white arched pavilion (`ფეიელი-საო`, u = +5.4..+15.2)
      const pavU0 = lb.minU + hallW + 0.6;
      const pavW = Math.max(4.5, lb.maxU - pavU0 - 0.3);
      for (let a = 0; a < 3; a++) {
        const ax = pavU0 + (a + 0.5) * (pavW / 3);
        const arch = new THREE.Mesh(new THREE.TorusGeometry((pavW / 3) * 0.42, 0.16, 6, 14, Math.PI), mats.crispWhite);
        arch.position.set(ax, h * 0.58, 0.22);
        const aGlass = new THREE.Mesh(new THREE.BoxGeometry((pavW / 3) * 0.76, h * 0.52, 0.14), mats.darkGlass);
        aGlass.position.set(ax, h * 0.32, 0.12);
        g.add(arch, aGlass);
      }
      const pSignTex = makeSignTex({ w: 512, h: 88, bg: '#1e3552', fg: '#ffffff', topText: 'ფეიელი-საო  •  აფთიაქი', singleLine: true, topSize: 34 });
      addSignMesh(g, pSignTex, pavW * 0.9, 0.78, 0.2, pavU0 + pavW * 0.5, h - 0.72, 0.24);
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, (nx, nz) => nx * fe.nx + nz * fe.nz < 0.6, { floors: 2, bayStep: 3.8, frameMat: mats.crispWhite });
      bespokeGroup.add(g);
    }

    else if (fId === 'chveni_qalaqi') {
      // Cafe Chveni Qalaqi (`way/801354936`, step_165_shot_1_sv_42_3285_W_our_city.png!):
      // Red brick ground floor over cobblestone plinth + cantilevered 2F green-glass curtain wall + gold `ჩვენი ქალაქი` fascia & burgundy roof trim!
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const fw = fe.len; // 26.6m front facing East onto Tsereteli
      const gFloorH = Math.min(3.45, h * 0.48);

      // Cobblestone base plinth + red brick ground-floor wall with wooden doors & framed tavern windows
      const cobble = new THREE.Mesh(new THREE.BoxGeometry(fw + 0.3, 1.35, 0.55), mats.stonePlinth);
      cobble.position.set(0, 0.15, -0.15);
      const brickWall = new THREE.Mesh(makeTiledBox(fw, gFloorH - 0.5, 0.45, 2.4, 2.0), mats.redBrick);
      brickWall.position.set(0, 0.6 + (gFloorH - 0.5) * 0.5, -0.2);
      g.add(cobble, brickWall);
      for (let i = 0; i < 6; i++) {
        const wx = -fw * 0.42 + (i / 5) * (fw * 0.84);
        const wFrame = new THREE.Mesh(new THREE.BoxGeometry(1.85, 1.75, 0.18), mats.darkTimber);
        wFrame.position.set(wx, 1.85, 0.05);
        const wGlass = new THREE.Mesh(new THREE.BoxGeometry(1.55, 1.48, 0.22), mats.darkGlass);
        wGlass.position.set(wx, 1.85, 0.07);
        g.add(wFrame, wGlass);
      }

      // Cantilevered 2nd-floor emerald-green curtain-wall glass gallery projecting cleanly forward!
      const glassH = Math.max(2.6, h - gFloorH + 0.15);
      const cantDeck = new THREE.Mesh(new THREE.BoxGeometry(fw + 0.55, 0.28, 1.25), mats.warmCream);
      cantDeck.position.set(0, gFloorH, 0.35);
      cantDeck.castShadow = true;
      const glass2F = new THREE.Mesh(new THREE.BoxGeometry(fw + 0.35, glassH, 1.1), mats.emeraldGlass);
      glass2F.position.set(0, gFloorH + glassH * 0.5 + 0.08, 0.35);
      glass2F.castShadow = true;
      const burgTrim = new THREE.Mesh(new THREE.BoxGeometry(fw + 0.85, 0.32, 1.45), mats.roofBurgundyMetal);
      burgTrim.position.set(0, gFloorH + glassH + 0.18, 0.42);
      g.add(cantDeck, glass2F, burgTrim);
      addBalconyDripLip(g, fw + 0.55, 1.25, 0, gFloorH - 0.14, 0.35, { mat: mats.eaveTrimDark });
      const mullCount = 14;
      for (let m = 0; m <= mullCount; m++) {
        const mx = -fw * 0.5 + (m / mullCount) * fw;
        const mull = new THREE.Mesh(new THREE.BoxGeometry(0.06, glassH, 0.08), mats.galvanizedSteel);
        mull.position.set(mx, gFloorH + glassH * 0.5 + 0.08, 0.92);
        g.add(mull);
      }
      // Raised gold Georgian lettering: ჩვენი ქალაქი
      const cqSignTex = makeSignTex({
        w: 768,
        h: 112,
        bg: '#1c2b24',
        fg: '#f2c144',
        topText: 'ჩვენი ქალაქი',
        singleLine: true,
        topSize: 64,
        transparentBg: true,
      });
      const cqSign = new THREE.Mesh(
        new THREE.PlaneGeometry(8.8, 1.45),
        new THREE.MeshStandardMaterial({ map: cqSignTex, transparent: true, alphaTest: 0.15, roughness: 0.25, metalness: 0.82 })
      );
      cqSign.position.set(-2.2, gFloorH + glassH * 0.56, 0.96);
      g.add(cqSign);

      addEdgeArchitecturalDetail(bespokeGroup, b, heights, (nx, nz) => nx * fe.nx + nz * fe.nz < 0.6, { floors: 2, bayStep: 4.0, frameMat: mats.warmCream });
      bespokeGroup.add(g);
    }

    else if (fId === 'tsereteli_5_block') {
      // 5 Akaki Tsereteli St (`way/801354937`): 3F `შპს როკო 2` Hardware Store w/ cantilevered 2F glass bay & open 3F recessed terrace!
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const W = lb.spanU; // 17.6m
      // Cantilevered 2nd-floor glass display bay (y = 3.1..6.1)
      const bayDeck = new THREE.Mesh(new THREE.BoxGeometry(W - 0.6, 0.24, 1.15), mats.crispWhite);
      bayDeck.position.set(0, 3.15, 0.52);
      const bayGlass = new THREE.Mesh(new THREE.BoxGeometry(W - 0.9, 2.85, 0.98), mats.darkGlass);
      bayGlass.position.set(0, 4.65, 0.48);
      bayGlass.castShadow = true;
      const bayTop = new THREE.Mesh(new THREE.BoxGeometry(W - 0.4, 0.26, 1.25), mats.crispWhite);
      bayTop.position.set(0, 6.18, 0.55);
      g.add(bayDeck, bayGlass, bayTop);
      addBalconyDripLip(g, W - 0.6, 1.15, 0, 3.03, 0.52, { mat: mats.eaveTrimDark });
      for (let i = 0; i <= 8; i++) {
        const mx = -(W - 0.9) * 0.5 + (i / 8) * (W - 0.9);
        const mull = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.85, 0.1), mats.crispWhite);
        mull.position.set(mx, 4.65, 0.98);
        g.add(mull);
      }
      // Open 3rd-floor recessed terrace w/ dark-iron railing & steel roof columns!
      addOpenRailing(g, W - 0.8, 0.98, 0, 6.32, 1.08, mats.darkIron, false);
      for (const px of [-W * 0.44, -W * 0.15, W * 0.15, W * 0.44]) {
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, Math.max(2.2, h - 6.2), 8), mats.darkIron);
        col.position.set(px, 6.25 + Math.max(2.2, h - 6.2) * 0.5, 0.98);
        g.add(col);
      }
      // Crisp hardware store sign: შპს როკო 2
      const rokoTex = makeSignTex({
        w: 768,
        h: 96,
        bg: '#1c4d8c',
        fg: '#ffffff',
        accent: '#f7d548',
        topText: 'შპს როკო 2  •  სამშენებლო მასალები',
        singleLine: true,
        topSize: 34,
      });
      addSignMesh(g, rokoTex, W * 0.86, 0.88, 0.22, 0, 3.15, 1.16);
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, (nx, nz) => nx * fe.nx + nz * fe.nz < 0.6, { floors: 3, bayStep: 3.6, frameMat: mats.crispWhite });
      bespokeGroup.add(g);
    }

    else if (fId === 'apart_hotel_tskaltubo') {
      // 4F Apart Hotel Tskaltubo City (`way/1474267982`, step_161_shot_1_sv_42_3271_E_apart_hotel.png!):
      // Open 4-story reinforced concrete column-and-slab structural shell + raw cinderblock infill + dark-green perimeter construction fence!
      const g = makeLocalRoot(b, heights.plinthTopY);
      const W = lb.spanU; // 24.4m
      const D = lb.spanV; // 13.2m
      const floors = 4;
      const floorH = 3.15;
      const totalH = floors * floorH;

      // Grounded stone/concrete foundation pad
      const pad = new THREE.Mesh(new THREE.BoxGeometry(W + 0.4, 3.2, D + 0.4), mats.weatheredConcrete);
      pad.position.set(lb.midU, -1.5, lb.midV);
      g.add(pad);

      // 5 reinforced concrete floor & roof slabs + interior darkened structural core
      for (let f = 0; f <= floors; f++) {
        const slab = new THREE.Mesh(new THREE.BoxGeometry(W, 0.28, D), mats.concreteGrey);
        slab.position.set(lb.midU, f * floorH, lb.midV);
        slab.castShadow = true;
        slab.receiveShadow = true;
        g.add(slab);
      }
      const core = new THREE.Mesh(new THREE.BoxGeometry(W - 3.2, totalH - 0.4, D - 3.2), mats.heroApartHotel);
      core.position.set(lb.midU, totalH * 0.5, lb.midV);
      g.add(core);

      // Structural perimeter concrete columns & partial raw grey cinderblock infill bays
      const colsU = 6;
      const colsV = 3;
      for (let iu = 0; iu < colsU; iu++) {
        const ux = lb.minU + 0.35 + (iu / (colsU - 1)) * (W - 0.7);
        for (let iv = 0; iv < colsV; iv++) {
          const vz = lb.minV + 0.35 + (iv / (colsV - 1)) * (D - 0.7);
          if (iu > 0 && iu < colsU - 1 && iv > 0 && iv < colsV - 1) continue;
          const col = new THREE.Mesh(new THREE.BoxGeometry(0.46, totalH, 0.46), mats.concreteGrey);
          col.position.set(ux, totalH * 0.5, vz);
          col.castShadow = true;
          g.add(col);
        }
      }
      // Partial cinderblock spandrel walls & side infill bays matching June 2026 SV!
      for (let f = 1; f < floors; f++) {
        for (let bIdx = 0; bIdx < colsU - 1; bIdx++) {
          if ((f + bIdx) % 2 === 0) {
            const bx = lb.minU + 0.35 + ((bIdx + 0.5) / (colsU - 1)) * (W - 0.7);
            const bw = (W - 0.7) / (colsU - 1) - 0.48;
            const parapet = new THREE.Mesh(new THREE.BoxGeometry(bw, 1.05, 0.24), mats.weatheredConcrete);
            parapet.position.set(bx, f * floorH + 0.55, -0.2);
            g.add(parapet);
          }
        }
      }
      // Terrain-grounded 2.65m dark-green corrugated perimeter construction fence & prominent project banners
      // wrapping BOTH WSW Akaki Tsereteli frontage (v = +2.8) AND SSE South frontage (u = lb.maxU + 2.4, visible in 1H!) — P2-4 fix!
      const ahTx = fe.nz;
      const ahTz = -fe.nx;
      const ahLocalGround = (uVal, vVal) => terrain.getHeight(
        fe.x + ahTx * uVal + fe.nx * vVal,
        fe.z + ahTz * uVal + fe.nz * vVal
      ) - heights.plinthTopY;
      const fenceH = 2.65;
      const bannerTex = makeSignTex({
        w: 768,
        h: 256,
        bg: '#161b20',
        fg: '#f6f0e4',
        accent: '#f0782c',
        borderColor: '#66747e',
        topText: 'APART HOTEL TSKALTUBO CITY',
        bottomText: 'ფართები  •  27 კვ.მ-დან',
        topSize: 42,
        bottomSize: 34,
      });
      // WSW Tsereteli fence run (6 stepped bays grounded cleanly to street slope)
      const wswLen = W + 4.8;
      const wswBays = 6;
      const wswBayW = wswLen / wswBays;
      for (let i = 0; i < wswBays; i++) {
        const fu = lb.minU - 2.4 + (i + 0.5) * wswBayW;
        const fy = ahLocalGround(fu, 2.8);
        const fPanel = new THREE.Mesh(new THREE.BoxGeometry(wswBayW + 0.06, fenceH, 0.14), mats.fenceDarkGreen);
        fPanel.position.set(fu, fy + fenceH * 0.5 - 0.12, 2.8);
        fPanel.castShadow = true;
        const fRail = new THREE.Mesh(new THREE.BoxGeometry(wswBayW + 0.06, 0.12, 0.18), mats.galvanizedSteel);
        fRail.position.set(fu, fy + fenceH - 0.1, 2.8);
        const fPost = new THREE.Mesh(new THREE.BoxGeometry(0.14, fenceH + 0.25, 0.16), mats.darkIron);
        fPost.position.set(fu - wswBayW * 0.5, fy + fenceH * 0.5, 2.8);
        g.add(fPanel, fRail, fPost);
      }
      const wswBanY = ahLocalGround(lb.midU + 2.0, 2.92);
      addSignMesh(g, bannerTex, 6.8, 2.25, 0.16, lb.midU + 2.0, wswBanY + 1.38, 2.94, 0);

      // SSE South return fence run facing 1H approach (u = lb.maxU + 2.4, v = -D-1.5 .. +2.8)
      const sseLen = D + 4.3;
      const sseBays = 4;
      const sseBayW = sseLen / sseBays;
      const sseU = lb.maxU + 2.4;
      for (let i = 0; i < sseBays; i++) {
        const fv = lb.minV - 1.5 + (i + 0.5) * sseBayW;
        const fy = ahLocalGround(sseU, fv);
        const fPanel = new THREE.Mesh(new THREE.BoxGeometry(0.14, fenceH, sseBayW + 0.06), mats.fenceDarkGreen);
        fPanel.position.set(sseU, fy + fenceH * 0.5 - 0.12, fv);
        fPanel.castShadow = true;
        const fRail = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, sseBayW + 0.06), mats.galvanizedSteel);
        fRail.position.set(sseU, fy + fenceH - 0.1, fv);
        const fPost = new THREE.Mesh(new THREE.BoxGeometry(0.16, fenceH + 0.25, 0.14), mats.darkIron);
        fPost.position.set(sseU, fy + fenceH * 0.5, fv - sseBayW * 0.5);
        g.add(fPanel, fRail, fPost);
      }
      const sseBanY = ahLocalGround(sseU + 0.16, lb.midV + 1.2);
      addSignMesh(g, bannerTex, 0.16, 2.25, 6.4, sseU + 0.14, sseBanY + 1.38, lb.midV + 1.2, 0);

      bespokeGroup.add(g);
    }

    else if (fId === 'credo_bank_tsereteli') {
      // 1F Modern White Glass-Fronted Credo Bank Pavilion (`way/801354941`, step_182_shot_1_recap_06_luka_magiguga.png!)
      // NOTE: fe faces North (brg=356.2°); WEST face at u = lb.maxU (+11.8) faces directly onto Akaki Tsereteli St!
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const westX = lb.maxU;
      const W = lb.spanU; // 23.6m North side wall facing Luka in 2E!
      const D = lb.spanV; // 13.6m West Tsereteli storefront!

      // Crisp overhanging white cornice + orange-and-grey `კრედო ბანკი • CREDO BANK` fascia wrapping West front & North side wall (P2-6 fix!)
      const fasciaBand = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.95, D + 0.45), mats.crispWhite);
      fasciaBand.position.set(westX + 0.12, h - 0.52, lb.midV);
      const orangeBar = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.14, D + 0.5), mats.orangeAccent);
      orangeBar.position.set(westX + 0.14, h - 0.98, lb.midV);

      const northFascia = new THREE.Mesh(new THREE.BoxGeometry(W + 0.45, 0.95, 0.32), mats.crispWhite);
      northFascia.position.set(lb.midU, h - 0.52, 0.12);
      const northOrange = new THREE.Mesh(new THREE.BoxGeometry(W + 0.5, 0.14, 0.36), mats.orangeAccent);
      northOrange.position.set(lb.midU, h - 0.98, 0.14);
      const northPlinth = new THREE.Mesh(new THREE.BoxGeometry(W + 0.3, 0.65, 0.24), mats.concreteGrey);
      northPlinth.position.set(lb.midU, 0.25, 0.08);
      g.add(northFascia, northOrange, northPlinth);

      const credoSignTex = makeSignTex({
        w: 768,
        h: 96,
        bg: '#eceee9',
        fg: '#e26a28',
        accent: '#2c548a',
        topText: 'კრედო ბანკი   •   CREDO BANK',
        singleLine: true,
        topSize: 42,
      });
      addSignMesh(g, credoSignTex, 0.16, 0.78, D * 0.86, westX + 0.28, h - 0.52, lb.midV, 0);
      addSignMesh(g, credoSignTex, 8.2, 0.72, 0.16, westX - 4.8, h - 0.52, 0.28, 0);
      // Tall white aluminum storefront mullions & 2 blue/orange ATMs flanking glass entrance!
      for (let i = 0; i <= 6; i++) {
        const pz = lb.minV + 0.5 + (i / 6) * (D - 1.0);
        const mull = new THREE.Mesh(new THREE.BoxGeometry(0.14, h - 1.1, 0.14), mats.crispWhite);
        mull.position.set(westX + 0.08, (h - 1.1) * 0.5, pz);
        g.add(mull);
      }
      // Articulated North office wall bays facing Luka/MAGIGUGA (2E fix: crisp aluminum pilasters, horizontal transoms & framed glass windows!)
      const nBays = 6;
      const nStep = (W - 1.6) / nBays;
      for (let i = 0; i <= nBays; i++) {
        const px = lb.minU + 0.8 + i * nStep;
        const pil = new THREE.Mesh(new THREE.BoxGeometry(0.28, h - 1.1, 0.22), mats.crispWhite);
        pil.position.set(px, (h - 1.1) * 0.5, 0.08);
        g.add(pil);
        if (i < nBays) {
          const wx = px + nStep * 0.5;
          const wFrame = new THREE.Mesh(new THREE.BoxGeometry(nStep * 0.72, 2.25, 0.14), mats.darkIron);
          wFrame.position.set(wx, 2.15, 0.06);
          const wGlass = new THREE.Mesh(new THREE.BoxGeometry(nStep * 0.66, 2.05, 0.18), mats.darkGlass);
          wGlass.position.set(wx, 2.15, 0.08);
          const wMullV = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.08, 0.2), mats.crispWhite);
          wMullV.position.set(wx, 2.15, 0.09);
          const wMullH = new THREE.Mesh(new THREE.BoxGeometry(nStep * 0.68, 0.06, 0.2), mats.crispWhite);
          wMullH.position.set(wx, 2.48, 0.09);
          const wSill = new THREE.Mesh(new THREE.BoxGeometry(nStep * 0.76, 0.12, 0.24), mats.concreteGrey);
          wSill.position.set(wx, 1.0, 0.12);
          g.add(wFrame, wGlass, wMullV, wMullH, wSill);
        }
      }
      for (const az of [lb.midV - 2.6, lb.midV + 2.6]) {
        const atmBody = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.75, 0.72), mats.seatBlue);
        atmBody.position.set(westX + 0.34, 0.88, az);
        const atmTrim = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.32, 0.76), mats.orangeAccent);
        atmTrim.position.set(westX + 0.35, 1.62, az);
        g.add(atmBody, atmTrim);
      }
      const stepApron = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.22, D + 0.4), mats.graniteStep);
      stepApron.position.set(westX + 0.8, 0.05, lb.midV);
      stepApron.receiveShadow = true;
      g.add(fasciaBand, orangeBar, stepApron);
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, (nx, nz) => nx > 0.5 || nz > 0.5, { floors: 1, bayStep: 4.0, frameMat: mats.crispWhite });
      bespokeGroup.add(g);
    }

    else if (fId === 'tone_bakery_26maisi') {
      // 1F Georgian `თონე` Bakery (`way/810171162` on 26 Maisi St — P1-3 FIX!)
      // NOTE: fe faces ENE (68°); local +X (u = lb.maxU = +7.15) is exact NNW (339°) directly facing 26 Maisi St!
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const nnwX = lb.maxU;
      const midV = lb.midV;
      const nnwWx = fe.x + fe.nz * (nnwX + 1.0) + fe.nx * midV;
      const nnwWz = fe.z - fe.nx * (nnwX + 1.0) + fe.nz * midV;
      const nnwGround = terrain.getHeight(nnwWx, nnwWz) - heights.plinthTopY;

      // 4 raised granite entrance steps descending cleanly from bakery threshold onto 26 Maisi St sidewalk!
      for (let s = 0; s < 4; s++) {
        const st = new THREE.Mesh(new THREE.BoxGeometry(2.0 - s * 0.34, 0.18, 5.2), mats.graniteStep);
        st.position.set(nnwX + 1.0 - s * 0.17, nnwGround + 0.06 + s * 0.17, midV);
        st.receiveShadow = true;
        g.add(st);
      }
      // Framed Georgian bakery counter window, warm interior wood door & crisp white pilasters on NNW 26 Maisi St front
      const shopBaseY = Math.max(0.05, nnwGround + 0.55);
      const shopBack = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.75, 5.4), mats.darkTimber);
      shopBack.position.set(nnwX + 0.04, shopBaseY + 1.38, midV);
      const serveGlass = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.55, 2.4), mats.darkGlass);
      serveGlass.position.set(nnwX + 0.07, shopBaseY + 1.72, midV - 1.05);
      const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.32, 1.35), mats.crispWhite);
      doorFrame.position.set(nnwX + 0.07, shopBaseY + 1.18, midV + 1.35);
      const doorGlass = new THREE.Mesh(new THREE.BoxGeometry(0.26, 1.45, 0.92), mats.darkGlass);
      doorGlass.position.set(nnwX + 0.08, shopBaseY + 1.45, midV + 1.35);
      // Sloped burgundy corrugated metal awning canopy projecting onto 26 Maisi St
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.16, 6.4), mats.roofBurgundyMetal);
      canopy.position.set(nnwX + 0.85, shopBaseY + 2.88, midV);
      canopy.rotation.z = -0.2;
      canopy.castShadow = true;
      // Bold red Georgian `თონე • TONE` signboard facing directly onto 26 Maisi St!
      const toneTex = makeSignTex({
        w: 512,
        h: 112,
        bg: '#b82026',
        fg: '#ffffff',
        accent: '#f9dc6e',
        borderColor: '#f6ede0',
        topText: 'თონე   •   TONE',
        bottomText: 'ცხელი შოთის პური  •  HOT BREAD',
        topSize: 42,
        bottomSize: 22,
      });
      addSignMesh(g, toneTex, 0.22, 0.96, 5.2, nnwX + 0.24, Math.min(h - 0.45, shopBaseY + 3.45), midV, 0);
      addChimneyStack(g, nnwX - 3.2, h - 0.3, h + 2.8, midV - 1.5, mats.redBrick, 0);
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, (nx, nz) => nz > -0.7, { floors: 1, bayStep: 3.8, frameMat: mats.crispWhite });
      g.add(shopBack, serveGlass, doorFrame, doorGlass, canopy);
      bespokeGroup.add(g);
    }

    // =========================================================================
    // 24. NAMED P0 PERIMETER LANDMARKS (Deliverable 4 — Museum-Grade 3D Builds!)
    // =========================================================================
    else if (fId === 'church_transfiguration') {
      // TRANSFIGURATION CHURCH (`way/798872226`) — TRUE GEORGIAN CROSS-IN-SQUARE CREAM-LIMESTONE BASILICA!
      // NEVER a flat box! Cruciform pitched roofs, octagonal drum, dark-charcoal conical spire, gilded cross & adjacent bell tower!
      const g = makeLocalRoot(b, heights.plinthTopY);
      const naveW = 18.8;
      const naveD = 10.6;
      const naveH = 7.8;
      const transW = 9.4;
      const transD = 13.8;
      const transH = 8.4;
      const centerV = -6.5;

      // Grounded stone base podium + West & South entrance steps
      const podium = new THREE.Mesh(new THREE.BoxGeometry(naveW + 4.4, 4.4, transD + 3.6), mats.creamTuff);
      podium.position.set(0, -1.65, centerV);
      podium.receiveShadow = true;
      g.add(podium);
      for (let s = 0; s < 5; s++) {
        const st = new THREE.Mesh(new THREE.BoxGeometry(4.4 + s * 0.28, 0.18, 2.2 - s * 0.32), mats.graniteStep);
        st.position.set(0, -0.3 + s * 0.18, centerV + transD * 0.5 + 1.1 - s * 0.16);
        st.receiveShadow = true;
        g.add(st);
      }

      // Main East-West Nave & North-South Transept Arms in warm cream Georgian limestone (`heroChurchLimestone`)
      const nave = new THREE.Mesh(makeTiledBox(naveW, naveH, naveD, 5.2, 4.4), mats.heroChurchLimestone);
      nave.position.set(0, 0.5 + naveH * 0.5, centerV);
      nave.castShadow = true;
      nave.receiveShadow = true;
      const transept = new THREE.Mesh(makeTiledBox(transW, transH, transD, 5.2, 4.4), mats.heroChurchLimestone);
      transept.position.set(0, 0.5 + transH * 0.5, centerV);
      transept.castShadow = true;
      transept.receiveShadow = true;

      // Semicircular projecting Eastern Apse + half-cone dark-charcoal roof (East = +u!)
      const apseR = 3.65;
      const apseCyl = new THREE.Mesh(new THREE.CylinderGeometry(apseR, apseR, naveH - 0.6, 16, 1, false, 0, Math.PI), mats.heroChurchLimestone);
      apseCyl.position.set(naveW * 0.5 - 0.2, 0.5 + (naveH - 0.6) * 0.5, centerV);
      apseCyl.castShadow = true;
      const apseRoof = new THREE.Mesh(new THREE.ConeGeometry(apseR + 0.35, 2.1, 16, 1, false, 0, Math.PI), mats.roofCharcoalSeam);
      apseRoof.position.set(naveW * 0.5 - 0.2, 0.5 + naveH - 0.6 + 1.05, centerV);
      apseRoof.castShadow = true;
      g.add(nave, transept, apseCyl, apseRoof);

      // Cruciform pitched gable roofs (East-West nave + North-South transept) + cream limestone gable pediments!
      const makeGableArm = (len, span, baseY, rise, rotY) => {
        const ag = new THREE.Group();
        ag.position.set(0, baseY, centerV);
        ag.rotation.y = rotY;
        const halfW = span * 0.5 + 0.45;
        const slopeL = Math.hypot(halfW, rise);
        const slopeA = Math.atan2(rise, halfW);
        for (const sd of [-1, 1]) {
          const sl = new THREE.Mesh(new THREE.BoxGeometry(len + 0.9, 0.22, slopeL + 0.14), mats.roofCharcoalSeam);
          sl.position.set(0, rise * 0.5, sd * halfW * 0.5);
          sl.rotation.x = sd * slopeA;
          sl.castShadow = true;
          ag.add(sl);
        }
        const gShape = new THREE.Shape();
        gShape.moveTo(-span * 0.5, 0);
        gShape.lineTo(span * 0.5, 0);
        gShape.lineTo(0, rise);
        gShape.closePath();
        const gGeo = new THREE.ExtrudeGeometry(gShape, { depth: 0.36, bevelEnabled: false });
        gGeo.rotateY(Math.PI / 2);
        for (const endSd of [-1, 1]) {
          const gEnd = new THREE.Mesh(gGeo, mats.heroChurchLimestone);
          gEnd.position.set(endSd * (len * 0.5) - (endSd > 0 ? 0.36 : 0), -0.04, 0);
          ag.add(gEnd);
        }
        g.add(ag);
      };
      makeGableArm(naveW, naveD, 0.5 + naveH, 2.35, 0);
      makeGableArm(transD, transW, 0.5 + transH, 2.45, Math.PI / 2);

      // Carved stone recessed entrance portals + narrow arched Georgian lancet windows on South, North & West elevations!
      for (const [px, pz, ry] of [
        [0, centerV + transD * 0.5 + 0.18, 0],
        [0, centerV - transD * 0.5 - 0.18, Math.PI],
        [-naveW * 0.5 - 0.18, centerV, -Math.PI / 2],
      ]) {
        const pg = new THREE.Group();
        pg.position.set(px, 0.5, pz);
        pg.rotation.y = ry;
        const pFrame = new THREE.Mesh(new THREE.BoxGeometry(3.2, 4.4, 0.42), mats.crispWhite);
        pFrame.position.y = 2.2;
        const pDoor = new THREE.Mesh(new THREE.BoxGeometry(2.1, 3.4, 0.48), mats.darkTimber);
        pDoor.position.y = 1.7;
        const pArch = new THREE.Mesh(new THREE.TorusGeometry(1.15, 0.18, 6, 14, Math.PI), mats.crispWhite);
        pArch.position.set(0, 3.45, 0.22);
        // Upper cruciform-framed arched lancet window above portal
        const winFrame = new THREE.Mesh(new THREE.BoxGeometry(1.15, 2.65, 0.26), mats.crispWhite);
        winFrame.position.set(0, 6.2, 0.08);
        const winGlass = new THREE.Mesh(new THREE.BoxGeometry(0.75, 2.3, 0.3), mats.darkGlass);
        winGlass.position.set(0, 6.2, 0.1);
        pg.add(pFrame, pDoor, pArch, winFrame, winGlass);
        g.add(pg);
      }
      // Flanking narrow lancet windows on nave walls
      for (const sx of [-6.6, 6.6]) {
        for (const sd of [-1, 1]) {
          const wF = new THREE.Mesh(new THREE.BoxGeometry(1.05, 2.8, 0.24), mats.crispWhite);
          wF.position.set(sx, 4.6, centerV + sd * (naveD * 0.5 + 0.06));
          const wG = new THREE.Mesh(new THREE.BoxGeometry(0.68, 2.45, 0.28), mats.darkGlass);
          wG.position.set(sx, 4.6, centerV + sd * (naveD * 0.5 + 0.08));
          g.add(wF, wG);
        }
      }

      // TALL CENTRAL OCTAGONAL DRUM (R = 3.1m, h = 6.2m) w/ 8 carved corner colonnettes & 8 narrow arched lancet windows!
      const drumBaseY = 0.5 + transH + 0.6; // ~9.5m
      const drumH = 6.2;
      const drumR = 3.15;
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(drumR, drumR * 1.04, drumH, 8), mats.heroChurchLimestone);
      drum.position.set(0, drumBaseY + drumH * 0.5, centerV);
      drum.castShadow = true;
      const drumCornice = new THREE.Mesh(new THREE.CylinderGeometry(drumR + 0.32, drumR + 0.14, 0.42, 8), mats.crispWhite);
      drumCornice.position.set(0, drumBaseY + drumH + 0.14, centerV);
      g.add(drum, drumCornice);
      for (let i = 0; i < 8; i++) {
        const aEdge = (i / 8) * Math.PI * 2 + Math.PI / 8;
        const aFace = (i / 8) * Math.PI * 2;
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.14, drumH - 0.4, 6), mats.crispWhite);
        col.position.set(Math.sin(aEdge) * (drumR + 0.06), drumBaseY + drumH * 0.5, centerV + Math.cos(aEdge) * (drumR + 0.06));
        const lancet = new THREE.Mesh(new THREE.BoxGeometry(0.54, 2.65, 0.16), mats.darkGlass);
        lancet.position.set(Math.sin(aFace) * (drumR * 0.96), drumBaseY + drumH * 0.55, centerV + Math.cos(aFace) * (drumR * 0.96));
        lancet.rotation.y = aFace;
        g.add(col, lancet);
      }

      // DARK-CHARCOAL CONICAL SPIRE + GILDED GEORGIAN ORTHODOX CROSS!
      const spireH = 5.4;
      const spire = new THREE.Mesh(new THREE.ConeGeometry(drumR + 0.48, spireH, 8), mats.roofDarkCharcoal);
      spire.position.set(0, drumBaseY + drumH + 0.35 + spireH * 0.5, centerV);
      spire.castShadow = true;
      const crossBaseY = drumBaseY + drumH + 0.35 + spireH;
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8), mats.goldLetter);
      orb.position.set(0, crossBaseY + 0.15, centerV);
      const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.35, 0.18), mats.goldLetter);
      crossV.position.set(0, crossBaseY + 1.35, centerV);
      const crossH = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.18, 0.18), mats.goldLetter);
      crossH.position.set(0, crossBaseY + 1.65, centerV);
      g.add(spire, orb, crossV, crossH);

      // ADJACENT GEORGIAN STONE & TIMBER BELL TOWER WITH TERRACOTTA HIP ROOF!
      const btU = -14.8;
      const btV = centerV + 5.2;
      const btWx = fe.x + fe.nz * btU + fe.nx * btV;
      const btWz = fe.z - fe.nx * btU + fe.nz * btV;
      const btY = terrain.getHeight(btWx, btWz) - heights.plinthTopY;
      const btGrp = new THREE.Group();
      btGrp.position.set(btU, btY, btV);
      const btBase = new THREE.Mesh(new THREE.BoxGeometry(3.8, 3.6, 3.8), mats.heroChurchLimestone);
      btBase.position.y = 1.4;
      btBase.castShadow = true;
      btGrp.add(btBase);
      for (const [bx, bz] of [[-1.4, -1.4], [1.4, -1.4], [1.4, 1.4], [-1.4, 1.4]]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.36, 3.4, 0.36), mats.darkTimber);
        post.position.set(bx, 4.9, bz);
        post.castShadow = true;
        btGrp.add(post);
      }
      const bell = new THREE.Mesh(new THREE.ConeGeometry(0.46, 0.72, 10), mats.bronze);
      bell.position.set(0, 5.2, 0);
      const btRoof = new THREE.Mesh(new THREE.ConeGeometry(3.2, 2.1, 4), mats.roofTerracotta);
      btRoof.rotation.y = Math.PI / 4;
      btRoof.position.y = 7.65;
      btRoof.castShadow = true;
      const btCrossV = new THREE.Mesh(new THREE.BoxGeometry(0.09, 1.05, 0.09), mats.goldLetter);
      btCrossV.position.y = 9.15;
      const btCrossH = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.09, 0.09), mats.goldLetter);
      btCrossH.position.y = 9.32;
      btGrp.add(bell, btRoof, btCrossV, btCrossH);
      g.add(btGrp);

      bespokeGroup.add(g);
    }

    else if (fId === 'sports_centre') {
      // TSKALTUBO SPORTS CENTRE (`way/798872245`, step_31_shot_1 & step_36_shot_1!):
      // Iconic Soviet modernist silver-ribbed scalloped barrel-vault arena flanked by 8 angled exterior white concrete buttresses
      // per side + cantilevered emerald-green curtain-wall glass entrance atrium + cream-stone rear admin block!
      const g = makeLocalRoot(b, heights.plinthTopY);
      const vaultLen = 38.0; // along U (North-South facing Rustaveli St!)
      const vaultSpan = 23.5; // along V (East-West depth!)
      const vaultCenterU = 1.5;
      const vaultCenterV = -14.8;
      const wallBaseH = 4.6;
      const vaultR = vaultSpan * 0.5;

      // Grounded stone base podium spanning full arena & admin wing
      const basePad = new THREE.Mesh(new THREE.BoxGeometry(52.0, 3.6, 62.0), mats.stonePlinth);
      basePad.position.set(4.5, -1.75, -31.5);
      basePad.receiveShadow = true;
      g.add(basePad);

      // 1) Sloped dark-grey concrete lower arena walls + SCALLOPED SILVER RIBBED BARREL VAULT!
      const arenaCore = new THREE.Mesh(new THREE.BoxGeometry(vaultLen, wallBaseH, vaultSpan - 2.2), mats.weatheredConcrete);
      arenaCore.position.set(vaultCenterU, wallBaseH * 0.5, vaultCenterV);
      arenaCore.castShadow = true;
      arenaCore.receiveShadow = true;
      const vaultGeo = new THREE.CylinderGeometry(vaultR, vaultR, vaultLen + 0.6, 24, 1, false, 0, Math.PI);
      vaultGeo.rotateZ(Math.PI / 2);
      const vaultMesh = new THREE.Mesh(vaultGeo, mats.heroSportsCentreVault);
      vaultMesh.scale.set(1, 0.52, 1);
      vaultMesh.position.set(vaultCenterU, wallBaseH - 0.1, vaultCenterV);
      vaultMesh.castShadow = true;
      vaultMesh.receiveShadow = true;
      g.add(arenaCore, vaultMesh);

      // Raised silver-white curved structural barrel ribs + 8 ANGLED EXTERIOR WHITE CONCRETE BUTTRESSES on BOTH long sides!
      const buttressCount = 8;
      for (let i = 0; i < buttressCount; i++) {
        const bu = vaultCenterU - vaultLen * 0.46 + (i / (buttressCount - 1)) * (vaultLen * 0.92);
        const rib = new THREE.Mesh(new THREE.TorusGeometry(vaultR + 0.12, 0.16, 6, 20, Math.PI), mats.crispWhite);
        rib.rotation.y = Math.PI / 2;
        rib.scale.set(1, 0.52, 1);
        rib.position.set(bu, wallBaseH - 0.1, vaultCenterV);
        g.add(rib);

        for (const side of [-1, 1]) {
          // Bold outward-angled concrete buttress pier rising cleanly from sidewalk footing into vault eaves (step_31_shot_1!)
          const bPier = new THREE.Mesh(new THREE.BoxGeometry(0.58, 6.2, 0.72), mats.crispWhite);
          bPier.position.set(bu, 2.55, vaultCenterV + side * (vaultR + 0.95));
          bPier.rotation.x = -side * 0.42;
          bPier.castShadow = true;
          const bFoot = new THREE.Mesh(new THREE.BoxGeometry(0.86, 1.5, 0.96), mats.concreteGrey);
          bFoot.position.set(bu, 0.62, vaultCenterV + side * (vaultR + 2.15));
          g.add(bPier, bFoot);
        }
      }

      // 2) CANTILEVERED EMERALD-GREEN CURTAIN-WALL GLASS ENTRANCE ATRIUMS flanking the barrel vault (step_36_shot_1!)
      for (const [au, aw] of [[vaultCenterU - vaultLen * 0.5 - 2.4, 5.2], [vaultCenterU + vaultLen * 0.5 + 3.2, 6.8]]) {
        const atriumH = 8.4;
        const atrGlass = new THREE.Mesh(new THREE.BoxGeometry(aw, atriumH, vaultSpan - 3.6), mats.heroSportsCentreGlass);
        atrGlass.position.set(au, atriumH * 0.5, vaultCenterV);
        atrGlass.castShadow = true;
        const atrRoof = new THREE.Mesh(new THREE.BoxGeometry(aw + 0.9, 0.42, vaultSpan - 2.2), mats.crispWhite);
        atrRoof.position.set(au, atriumH + 0.18, vaultCenterV);
        atrRoof.castShadow = true;
        const canopy = new THREE.Mesh(new THREE.BoxGeometry(aw + 1.2, 0.24, 3.2), mats.crispWhite);
        canopy.position.set(au, 3.55, vaultCenterV + (vaultSpan - 3.6) * 0.5 + 1.4);
        g.add(atrGlass, atrRoof, canopy);
        for (let m = 0; m < 4; m++) {
          const mull = new THREE.Mesh(new THREE.BoxGeometry(0.1, atriumH, 0.14), mats.crispWhite);
          mull.position.set(au - aw * 0.4 + (m / 3) * (aw * 0.8), atriumH * 0.5, vaultCenterV + (vaultSpan - 3.6) * 0.5 + 0.08);
          g.add(mull);
        }
      }

      // 3) Rear 3-story cream-limestone administrative & sports hall wing (`v = -62..-28`)
      const adminW = 34.0;
      const adminD = 32.0;
      const adminH = 11.4;
      const adminBox = new THREE.Mesh(makeTiledBox(adminW, adminH, adminD, 6.0, 5.0), mats.creamTuff);
      adminBox.position.set(5.2, adminH * 0.5, -45.5);
      adminBox.castShadow = true;
      adminBox.receiveShadow = true;
      const adminCap = new THREE.Mesh(new THREE.BoxGeometry(adminW + 0.6, 0.36, adminD + 0.6), mats.crispWhite);
      adminCap.position.set(5.2, adminH + 0.12, -45.5);
      g.add(adminBox, adminCap);
      // Rhythmic windows on rear admin block East & North faces
      for (let f = 0; f < 2; f++) {
        for (let k = 0; k < 6; k++) {
          const wz = -32.5 - k * 4.8;
          const wg = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.85, 2.2), mats.darkGlass);
          wg.position.set(5.2 + adminW * 0.5 + 0.04, 3.2 + f * 3.8, wz);
          const wf = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.05, 2.4), mats.crispWhite);
          wf.position.set(5.2 + adminW * 0.5 + 0.02, 3.2 + f * 3.8, wz);
          g.add(wf, wg);
        }
      }
      const spSignTex = makeSignTex({ w: 768, h: 96, bg: '#16382b', fg: '#f4f8f5', accent: '#7cd8a8', topText: 'წყალტუბოს სპორტის სასახლე  •  SPORTS PALACE', singleLine: true, topSize: 30 });
      addSignMesh(g, spSignTex, 12.5, 1.05, 0.2, vaultCenterU, wallBaseH + 0.45, vaultCenterV + vaultR + 0.15);
      bespokeGroup.add(g);
    }

    else if (fId === 'community_centre') {
      // TSKALTUBO CULTURE & COMMUNITY CENTRE (`way/501233631`): Monumental Stalinist civic palace!
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      addClassicalPortico(g, { w: 24.0, h: h - 0.2, d: 5.2, x: 0, y: 0, z: 0.2, colCount: 8, mat: mats.crispWhite, pedMat: mats.warmCream, roofMat: mats.roofMinerRust, steps: 6, pedimentH: 3.1 });
      addBalustrade(g, lb.minU + 1.0, -13.5, h + 0.04, 5.4, 1.1, mats.crispWhite);
      addBalustrade(g, 13.5, lb.maxU - 1.0, h + 0.04, 0.8, 1.1, mats.crispWhite);
      const ccCornice = new THREE.Mesh(new THREE.BoxGeometry(lb.spanU + 0.8, 0.52, 0.72), mats.crispWhite);
      ccCornice.position.set(lb.midU, h - 0.18, 0.28);
      g.add(ccCornice);
      bespokeGroup.add(g);
    }

    else if (fId === 'hotel_argo') {
      // HOTEL ARGO (`way/1446547031`): 4+1 story hotel w/ curved blue-glass corner curtain wall, wrought-iron balconies, green mansard & red/orange signage!
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const fw = fe.len; // 17.7m
      // Curved blue-glass corner curtain wall at SW corner
      const cGlass = new THREE.Mesh(new THREE.CylinderGeometry(3.25, 3.25, h + 0.3, 18), mats.blueGlass);
      cGlass.position.set(-fw * 0.48, (h + 0.3) * 0.5, -0.4);
      cGlass.castShadow = true;
      g.add(cGlass);
      for (const ry of [3.2, 6.4, 9.6]) {
        if (ry > h - 0.4) continue;
        const band = new THREE.Mesh(new THREE.TorusGeometry(3.3, 0.1, 6, 18), mats.crispWhite);
        band.rotation.x = Math.PI / 2;
        band.position.set(-fw * 0.48, ry, -0.4);
        const balSlab = new THREE.Mesh(new THREE.BoxGeometry(fw * 0.72, 0.2, 1.15), mats.crispWhite);
        balSlab.position.set(fw * 0.1, ry, 0.56);
        g.add(band, balSlab);
        addBalconyDripLip(g, fw * 0.72, 1.15, fw * 0.1, ry - 0.1, 0.56, { mat: mats.eaveTrimDark });
        addOpenRailing(g, fw * 0.7, 0.92, fw * 0.1, ry + 0.1, 1.08, mats.darkIron, false);
      }
      // Mansard dormers
      for (const dx of [-3.5, 2.5]) {
        const dBox = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.4, 1.6), mats.roofEmeraldGreen);
        dBox.position.set(dx, h + 1.0, -0.8);
        const dWin = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 0.95), mats.blueGlass);
        dWin.position.set(dx, h + 1.0, 0.04);
        g.add(dBox, dWin);
      }
      const argoTex = makeSignTex({ w: 768, h: 112, bg: '#c83422', fg: '#ffffff', accent: '#ffcf5c', topText: 'HOTEL ARGO  •  სასტუმრო არგო', singleLine: true, topSize: 40 });
      const mktTex = makeSignTex({ w: 384, h: 72, bg: '#e86a24', fg: '#ffffff', topText: 'MARKET  •  მარკეტი', singleLine: true, topSize: 32 });
      addSignMesh(g, argoTex, 9.6, 1.15, 0.24, 0, h + 2.4, 0.22);
      addSignMesh(g, mktTex, 5.2, 0.68, 0.2, fw * 0.16, 3.1, 0.24);
      bespokeGroup.add(g);
    }

    else if (fId === 'tskaltubo_plaza') {
      // TSKALTUBO PLAZA HOTEL (`way/1473808638`): Grand 4-column classical ivory-cream portico, dark maroon mansard & Liberty Bank!
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      addClassicalPortico(g, { w: 14.5, h: Math.min(9.8, h * 0.78), d: 4.2, x: 0, y: 0, z: 0.1, colCount: 4, mat: mats.crispWhite, pedMat: mats.warmCream, roofMat: mats.roofBurgundyMetal, steps: 5, pedimentH: 2.3 });
      for (const dx of [-9.5, 0, 9.5]) {
        const dBox = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.5, 1.7), mats.roofBurgundyMetal);
        dBox.position.set(dx, h + 1.05, -0.9);
        const dWin = new THREE.Mesh(new THREE.PlaneGeometry(1.35, 0.95), mats.darkGlass);
        dWin.position.set(dx, h + 1.05, -0.02);
        g.add(dBox, dWin);
      }
      const plazaTex = makeSignTex({ w: 768, h: 112, bg: '#5a1a22', fg: '#f4d068', borderColor: '#d9a44e', topText: 'TSKALTUBO PLAZA HOTEL', bottomText: 'სასტუმრო წყალტუბო პლაზა', topSize: 38, bottomSize: 24 });
      const libTex = makeSignTex({ w: 384, h: 72, bg: '#c62828', fg: '#ffffff', topText: 'LIBERTY BANK', singleLine: true, topSize: 34 });
      addSignMesh(g, plazaTex, 11.2, 1.32, 0.24, 0, h + 0.65, 0.32);
      addSignMesh(g, libTex, 4.8, 0.68, 0.2, -10.2, 3.4, 0.26);
      bespokeGroup.add(g);
    }

    else if (fId === 'sanatorium_iveria') {
      // SANATORIUM IVERIA (`way/683056374`, step_60_shot_2 & step_67_shot_1!):
      // Iconic 1962 Stalinist Empire sanatorium w/ semi-circular 2-story arched rotunda colonnade + 3F arched loggia + rooftop belvedere cupola!
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;

      // 1) Iconic SEMI-CIRCULAR 2-STORY ARCHED ROTUNDA COLONNADE at exact OSM East curved end (u = 70.0, v = -10.4, R = 6.2m!)
      const rotU = 70.0;
      const rotV = -10.4;
      const rotR = 6.2;
      const rotH = Math.min(9.6, h * 0.72);
      const rotCols = 9;
      for (const tierY of [0, rotH * 0.5]) {
        const tierH = rotH * 0.5;
        const deck = new THREE.Mesh(new THREE.CylinderGeometry(rotR + 0.4, rotR + 0.4, 0.34, 18, 1, false, -Math.PI * 0.5, Math.PI), mats.warmCream);
        deck.position.set(rotU, tierY + tierH, rotV);
        deck.castShadow = true;
        g.add(deck);
        for (let c = 0; c < rotCols; c++) {
          const a = -Math.PI * 0.45 + (c / (rotCols - 1)) * (Math.PI * 0.9);
          const cx = rotU + Math.cos(a) * rotR;
          const cz = rotV + Math.sin(a) * rotR;
          const col = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, tierH - 0.3, 8), mats.crispWhite);
          col.position.set(cx, tierY + tierH * 0.5, cz);
          col.castShadow = true;
          g.add(col);
          if (c < rotCols - 1) {
            const aMid = a + (Math.PI * 0.9) / (rotCols - 1) * 0.5;
            const arch = new THREE.Mesh(new THREE.TorusGeometry(0.88, 0.14, 6, 10, Math.PI), mats.crispWhite);
            arch.position.set(rotU + Math.cos(aMid) * rotR, tierY + tierH - 0.95, rotV + Math.sin(aMid) * rotR);
            arch.rotation.y = -aMid + Math.PI / 2;
            g.add(arch);
          }
        }
      }
      const rotRoof = new THREE.Mesh(new THREE.ConeGeometry(rotR + 0.85, 2.3, 18, 1, false, -Math.PI * 0.5, Math.PI), mats.roofMinerRust);
      rotRoof.position.set(rotU, rotH + 1.2, rotV);
      rotRoof.castShadow = true;
      g.add(rotRoof);

      // 2) 3-story classical arched central loggia along SE main facade (u = -18..+18, step_60_shot_2!)
      const loggiaW = Math.min(36.0, fe.len);
      const logBays = 9;
      const bw = loggiaW / logBays;
      for (const floorIdx of [0, 1, 2]) {
        const fy = floorIdx * (h / 3);
        const fh = h / 3;
        const ledge = new THREE.Mesh(new THREE.BoxGeometry(loggiaW + 0.5, 0.28, 0.72), mats.crispWhite);
        ledge.position.set(0, fy + fh - 0.12, 0.34);
        g.add(ledge);
        for (let k = 0; k <= logBays; k++) {
          const px = -loggiaW * 0.5 + k * bw;
          const col = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, fh - 0.25, 8), mats.crispWhite);
          col.position.set(px, fy + fh * 0.5, 0.42);
          g.add(col);
          if (k < logBays) {
            const arch = new THREE.Mesh(new THREE.TorusGeometry(bw * 0.42, 0.14, 6, 10, Math.PI), mats.crispWhite);
            arch.position.set(px + bw * 0.5, fy + fh - bw * 0.46, 0.42);
            g.add(arch);
          }
        }
      }

      // 3) ICONIC ROOFTOP ARCHED BELVEDERE CUPOLA proudly crowning the pitched roof ridge above the central loggia (P1-5 fix!)
      const iveriaRoofRise = Math.max(2.6, heights.topY - heights.wallTopY);
      const cupGrp = new THREE.Group();
      cupGrp.position.set(0, h + iveriaRoofRise - 0.65, -7.2);
      const cupBase = new THREE.Mesh(new THREE.BoxGeometry(8.2, 1.85, 8.2), mats.warmCream);
      cupBase.position.y = 0.65;
      cupGrp.add(cupBase);
      for (const cx of [-3.3, 0, 3.3]) {
        for (const cz of [-3.3, 0, 3.3]) {
          if (cx === 0 && cz === 0) continue;
          const p = new THREE.Mesh(new THREE.BoxGeometry(0.62, 4.6, 0.62), mats.crispWhite);
          p.position.set(cx, 3.75, cz);
          p.castShadow = true;
          cupGrp.add(p);
        }
      }
      const cupCornice = new THREE.Mesh(new THREE.BoxGeometry(8.8, 0.52, 8.8), mats.crispWhite);
      cupCornice.position.y = 6.22;
      const cupRoof = new THREE.Mesh(new THREE.ConeGeometry(6.6, 2.75, 4), mats.roofMinerRust);
      cupRoof.rotation.y = Math.PI / 4;
      cupRoof.position.y = 7.82;
      cupRoof.castShadow = true;
      const cupSpire = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.14, 2.4, 6), mats.goldLetter);
      cupSpire.position.y = 10.1;
      cupGrp.add(cupCornice, cupRoof, cupSpire);
      g.add(cupGrp);
      bespokeGroup.add(g);
    }

    else if (
      fId === 'sanatorium_geolog' ||
      fId === 'sanatorium_gelati' ||
      fId === 'sanatorium_sinatle' ||
      fId === 'sanatorium_imereti' ||
      fId === 'sanatorium_metallurg'
    ) {
      // GRAND STALINIST SANATORIUMS: Geolog, Gelati (w/ central belvedere tower!), Sinatle, Imereti & Metallurg!
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const portW = Math.min(22.0, fe.len * 0.34);
      const colN = portW >= 18 ? 8 : 6;
      addClassicalPortico(g, {
        w: portW,
        h: Math.min(h - 0.3, 11.2),
        d: 4.6,
        x: 0,
        y: 0,
        z: 0.15,
        colCount: colN,
        mat: mats.crispWhite,
        pedMat: mats.warmCream,
        roofMat: mats.roofMinerRust,
        steps: 6,
        pedimentH: 2.8,
      });
      // Classical cornice & roofline balustrade flanking the portico
      const frontCorn = new THREE.Mesh(new THREE.BoxGeometry(fe.len + 0.6, 0.55, 0.72), mats.crispWhite);
      frontCorn.position.set(0, h - 0.18, 0.32);
      g.add(frontCorn);
      if (fe.len > portW + 8) {
        addBalustrade(g, -fe.len * 0.48, -portW * 0.56, h + 0.1, 0.38, 1.05, mats.crispWhite);
        addBalustrade(g, portW * 0.56, fe.len * 0.48, h + 0.1, 0.38, 1.05, mats.crispWhite);
      }

      // Iconic Central Colonnaded Belvedere Tower proudly crowning the pitched roof ridge on Gelati, Metallurg & Imereti (P1-5 fix!)
      if (fId === 'sanatorium_gelati' || fId === 'sanatorium_metallurg' || fId === 'sanatorium_imereti') {
        const roofRise = Math.max(2.6, heights.topY - heights.wallTopY);
        const belv = new THREE.Group();
        const belvV = fId === 'sanatorium_imereti' ? -6.4 : -6.8;
        belv.position.set(0, h + roofRise - 0.65, belvV);
        const bW = fId === 'sanatorium_gelati' ? 10.6 : 7.8;
        const bColH = fId === 'sanatorium_gelati' ? 5.2 : 4.4;
        const bBase = new THREE.Mesh(new THREE.BoxGeometry(bW, 2.0, bW), mats.warmCream);
        bBase.position.y = 0.75;
        belv.add(bBase);
        const rOff = bW * 0.39;
        for (const cx of [-rOff, 0, rOff]) {
          for (const cz of [-rOff, 0, rOff]) {
            if (cx === 0 && cz === 0) continue;
            const col = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, bColH, 8), mats.crispWhite);
            col.position.set(cx, 1.75 + bColH * 0.5, cz);
            col.castShadow = true;
            belv.add(col);
          }
        }
        const bCornY = 1.75 + bColH + 0.24;
        const bCorn = new THREE.Mesh(new THREE.BoxGeometry(bW + 0.9, 0.54, bW + 0.9), mats.crispWhite);
        bCorn.position.y = bCornY;
        const bRoofH = fId === 'sanatorium_gelati' ? 3.2 : 2.6;
        const bRoof = new THREE.Mesh(new THREE.ConeGeometry(bW * 0.78, bRoofH, 4), mats.roofMinerRust);
        bRoof.rotation.y = Math.PI / 4;
        bRoof.position.y = bCornY + 0.25 + bRoofH * 0.5;
        bRoof.castShadow = true;
        const bSpire = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.14, 3.0, 6), mats.goldLetter);
        bSpire.position.y = bCornY + 0.25 + bRoofH + 1.25;
        belv.add(bCorn, bRoof, bSpire);
        g.add(belv);
      }
      bespokeGroup.add(g);
    }

    else if (fId === 'cafe_retro_nk') {
      // Cafe Retro & Restaurant NK (`way/798872244` on Rustaveli St): dark-timber pergola patio, stone piers & warm signage!
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const fw = fe.len; // 45.4m
      const pergW = Math.min(22.0, fw * 0.55);
      const pergRoof = new THREE.Mesh(new THREE.BoxGeometry(pergW, 0.18, 3.8), mats.darkTimber);
      pergRoof.position.set(0, 3.4, 1.9);
      pergRoof.castShadow = true;
      g.add(pergRoof);
      for (let i = 0; i <= 5; i++) {
        const px = -pergW * 0.48 + (i / 5) * (pergW * 0.96);
        const col = new THREE.Mesh(new THREE.BoxGeometry(0.32, 3.4, 0.32), mats.creamTuff);
        col.position.set(px, 1.7, 3.6);
        g.add(col);
      }
      const nkTex = makeSignTex({ w: 512, h: 96, bg: '#261e18', fg: '#f4d068', accent: '#f0eae0', topText: 'NK  •  RETRO RESTAURANT', singleLine: true, topSize: 36 });
      addSignMesh(g, nkTex, 7.6, 0.92, 0.2, 0, 3.95, 3.72);
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, (nx, nz) => nx * fe.nx + nz * fe.nz < 0.6, { floors: 2, bayStep: 4.2, frameMat: mats.crispWhite });
      bespokeGroup.add(g);
    }

    else if (fId === 'rustaveli_4_block') {
      // 4 Rustaveli St behind Park Hotel (`way/798872243`): 4F cream neoclassical balconies & cornices!
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, () => true, {
        floors: 4,
        bayStep: 4.0,
        winW: 1.45,
        winH: 1.75,
        frameMat: mats.crispWhite,
        pilasterMat: mats.warmCream,
        balconies: true,
      });
    }

    else if (fId === 'baratashvili_south_civic') {
      // Baratashvili South White/Orange Modernist Civic Building (`way/798872225`)
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const fw = fe.len;
      // Crisp white-and-warm-orange horizontal banding + entrance portico canopy
      for (const bandY of [3.5, 6.8, 10.1]) {
        if (bandY > h - 0.5) continue;
        const band = new THREE.Mesh(new THREE.BoxGeometry(fw + 0.4, 0.42, 0.46), mats.orangeAccent);
        band.position.set(0, bandY, 0.22);
        g.add(band);
      }
      const entCanopy = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.36, 3.2), mats.crispWhite);
      entCanopy.position.set(0, 3.6, 1.6);
      entCanopy.castShadow = true;
      g.add(entCanopy);
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, () => true, {
        floors: 4,
        bayStep: 4.2,
        winW: 1.75,
        winH: 1.65,
        frameMat: mats.crispWhite,
        pilasterMat: mats.crispWhite,
      });
      bespokeGroup.add(g);
    }

    else if (fId === 'east_modernist_block') {
      // East Modernist Apartment Block (`way/1473815068`): Soviet concrete balcony grids & stairwell vertical glazing
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, () => true, {
        floors: 4,
        bayStep: 4.2,
        winW: 1.8,
        winH: 1.65,
        frameMat: mats.concreteGrey,
        pilasterMat: mats.weatheredConcrete,
        balconies: true,
      });
    }

    else if (fId === 'bathhouse_5' || fId === 'bathhouse_2' || fId === 'bathhouse_1' || fId === 'sami_datvi') {
      // HISTORIC CENTRAL PARK THERMAL BATHHOUSES (#5, #2, #1) & HOTEL SAMI DATVI: Classical arches & thermal domes!
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const isBath = fId !== 'sami_datvi';
      const portW = Math.min(isBath ? 22.0 : 14.0, fe.len * 0.65);
      addClassicalPortico(g, {
        w: portW,
        h: Math.min(h - 0.2, 8.6),
        d: 3.8,
        x: 0,
        y: 0,
        z: 0.1,
        colCount: portW >= 18 ? 8 : 6,
        mat: mats.crispWhite,
        pedMat: mats.warmCream,
        roofMat: fId === 'bathhouse_5' ? mats.roofCopperScallop : mats.roofTerracotta,
        steps: 4,
        pedimentH: 2.1,
      });
      if (isBath) {
        // Iconic classical thermal bathhouse dome + skylight lantern rising above central rotunda!
        const domeR = fId === 'bathhouse_5' ? 9.2 : fId === 'bathhouse_2' ? 7.0 : 5.8;
        const domeDrum = new THREE.Mesh(new THREE.CylinderGeometry(domeR, domeR * 1.04, 2.2, 20), mats.warmCream);
        domeDrum.position.set(lb.midU, h + 1.4, lb.midV);
        const domeCap = new THREE.Mesh(
          new THREE.SphereGeometry(domeR * 1.02, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.48),
          fId === 'bathhouse_2' ? mats.roofMinerRust : mats.roofCopperScallop
        );
        domeCap.scale.set(1, 0.56, 1);
        domeCap.position.set(lb.midU, h + 2.4, lb.midV);
        domeCap.castShadow = true;
        const lantern = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.5, 1.6, 12), mats.crispWhite);
        lantern.position.set(lb.midU, h + 2.4 + domeR * 0.54, lb.midV);
        const lanternCap = new THREE.Mesh(new THREE.ConeGeometry(1.7, 1.1, 12), mats.roofCopperScallop);
        lanternCap.position.set(lb.midU, h + 3.65 + domeR * 0.54, lb.midV);
        g.add(domeDrum, domeCap, lantern, lanternCap);
        // Rhythmic arched thermal hall windows along outer elevations
        addEdgeArchitecturalDetail(bespokeGroup, b, heights, () => true, {
          floors: 2,
          bayStep: 4.4,
          winW: 1.65,
          winH: 2.2,
          arched: true,
          frameMat: mats.crispWhite,
          pilasterMat: mats.warmCream,
        });
      } else {
        // Hotel Sami Datvi: 2F wrought-iron balconies
        addEdgeArchitecturalDetail(bespokeGroup, b, heights, () => true, {
          floors: 2,
          bayStep: 3.6,
          frameMat: mats.crispWhite,
          balconies: true,
        });
      }
      bespokeGroup.add(g);
    }

    // =========================================================================
    // 25. 26 MAY STADIUM BUILDINGS (Deliverable 5 — Clubhouse, Gatehouse, SW Curved Pavilion)
    // =========================================================================
    else if (fId === 'stadium_clubhouse') {
      // East white hexagonal clubhouse (`way/1474694414`) w/ charcoal hipped roof & arched glass bays!
      const g = makeLocalRoot(b, heights.plinthTopY);
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, () => true, {
        floors: 2,
        bayStep: 3.6,
        winW: 1.55,
        winH: 1.9,
        arched: true,
        frameMat: mats.crispWhite,
        pilasterMat: mats.crispWhite,
      });
      const clubTex = makeSignTex({ w: 512, h: 96, bg: '#16382b', fg: '#ffffff', accent: '#f4d068', topText: 'FC SAMGURALI  •  სამგურალი', singleLine: true, topSize: 32 });
      addSignMesh(g, clubTex, 7.2, 0.92, 0.2, 0, 3.6, 0.22);
      bespokeGroup.add(g);
    }

    else if (fId === 'stadium_south_gatehouse' || fId === 'stadium_sw_kiosk') {
      // South Entrance Gatehouse (`1474694413`) & SW Ticket Kiosks (`1474694411`, `1474694412`)
      const g = makeLocalRoot(b, heights.plinthTopY);
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(Math.min(7.5, fe.len + 0.6), 0.16, 1.55), mats.roofCharcoalSeam);
      canopy.position.set(0, 2.85, 0.78);
      g.add(canopy);
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, () => true, {
        floors: 1,
        bayStep: 3.2,
        winW: 1.4,
        winH: 1.45,
        frameMat: mats.crispWhite,
        pilasterMat: mats.warmCream,
      });
      bespokeGroup.add(g);
    }

    else if (fId === 'stadium_sw_pavilion') {
      // Iconic SW Curved 2-Story Neoclassical Stadium Pavilion (`way/798872247`, step_100_shot_3 & step_104_shot_2!)
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      // Rhythmic 2-story classical arched loggias, pilasters & crisp white cornice wrapping ALL curved crescent faces!
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, () => true, {
        floors: 2,
        bayStep: 3.8,
        winW: 1.62,
        winH: 2.15,
        arched: true,
        frameMat: mats.crispWhite,
        pilasterMat: mats.crispWhite,
        balconies: true,
      });
      // Monumental central classical cornice overhang facing SW cobblestone plaza
      const centerCorn = new THREE.Mesh(new THREE.BoxGeometry(fe.len + 0.8, 0.48, 0.72), mats.crispWhite);
      centerCorn.position.set(0, h - 0.16, 0.34);
      g.add(centerCorn);
      bespokeGroup.add(g);
    }

    // =========================================================================
    // 26. COLD LAKE / TSIVI TBA BUILDINGS (Deliverable 6 — Restaurant Lakeside, Chef Cafe & Pool Pavilions!)
    // =========================================================================
    else if (fId === 'lakeside_restaurant') {
      // RESTAURANT LAKESIDE (`way/652975812`, step_72_shot_1_lakeside_photo_4 & step_78_shot_1_pier_facing_lakeside!):
      // Iconic asymmetric M-shaped twin-peaked folded white-fascia modernist roof over full emerald-green glass curtain wall
      // w/ dark steel diagonal cross-bracing + attached West white stone service wing!
      const g = makeLocalRoot(b, heights.plinthTopY);
      const uMin = -5.4;
      const uMid = 0.8;
      const uMax = 10.8;
      const hLeft = 6.7;
      const hMid = 3.85;
      const hRight = 9.1;
      const hallDepth = 15.6;

      // Deep grounded stone foundation terrace skirt anchoring smoothly into Cold Lake's north shoreline slope
      const baseSkirt = new THREE.Mesh(new THREE.BoxGeometry(26.2, 5.6, hallDepth + 3.2), mats.creamTuff);
      baseSkirt.position.set(-1.0, -2.75, -hallDepth * 0.5 + 0.6);
      baseSkirt.receiveShadow = true;
      g.add(baseSkirt);

      // 1) Attached West White Flat-Roofed Stone/Plaster Service Wing (`u = -13.2..-5.4`, matching left side of lakeside_photo_4!)
      const servW = 7.8;
      const servH = 4.45;
      const servD = 12.2;
      const servWing = new THREE.Mesh(makeTiledBox(servW, servH, servD, 3.6, 3.6), mats.crispWhite);
      servWing.position.set(-5.4 - servW * 0.5, servH * 0.5, -hallDepth * 0.5 - 0.8);
      servWing.castShadow = true;
      servWing.receiveShadow = true;
      const servParapet = new THREE.Mesh(new THREE.BoxGeometry(servW + 0.36, 0.24, servD + 0.36), mats.concreteGrey);
      servParapet.position.set(-5.4 - servW * 0.5, servH + 0.12, -hallDepth * 0.5 - 0.8);
      g.add(servWing, servParapet);
      for (const swu of [-11.4, -8.8, -6.8]) {
        const wF = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.95, 0.16), mats.darkIron);
        wF.position.set(swu, 1.75, -hallDepth * 0.5 - 0.8 + servD * 0.5 + 0.04);
        const wG = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.75, 0.2), mats.darkGlass);
        wG.position.set(swu, 1.75, -hallDepth * 0.5 - 0.8 + servD * 0.5 + 0.06);
        g.add(wF, wG);
      }

      // 2) ICONIC M-SHAPED TWIN-PEAKED EMERALD-GREEN CURTAIN-WALL GLASS HALL!
      const mShape = new THREE.Shape();
      mShape.moveTo(uMin, 0);
      mShape.lineTo(uMax, 0);
      mShape.lineTo(uMax, hRight);
      mShape.lineTo(uMid, hMid);
      mShape.lineTo(uMin, hLeft);
      mShape.closePath();
      const mGeo = new THREE.ExtrudeGeometry(mShape, { depth: hallDepth, bevelEnabled: false });
      mGeo.translate(0, 0, -hallDepth);
      const mGlassMesh = new THREE.Mesh(mGeo, [mats.heroLakesideRestaurant, mats.emeraldGlass]);
      mGlassMesh.castShadow = true;
      mGlassMesh.receiveShadow = true;
      g.add(mGlassMesh);

      // Crisp bright-white overhanging folded M-roof slabs & front/rear fascia frames tracing BOTH butterfly slopes!
      const addFoldedSlope = (x0, y0, x1, y1) => {
        const dx = x1 - x0;
        const dy = y1 - y0;
        const slopeLen = Math.hypot(dx, dy) + 0.55;
        const ang = Math.atan2(dy, dx);
        const slab = new THREE.Mesh(new THREE.BoxGeometry(slopeLen, 0.44, hallDepth + 2.2), mats.crispWhite);
        slab.position.set((x0 + x1) * 0.5, (y0 + y1) * 0.5 + 0.22, -hallDepth * 0.5 + 0.55);
        slab.rotation.z = ang;
        slab.castShadow = true;
        slab.receiveShadow = true;
        g.add(slab);
      };
      addFoldedSlope(uMin - 0.25, hLeft + 0.1, uMid, hMid);
      addFoldedSlope(uMid, hMid, uMax + 0.3, hRight + 0.12);
      // Bold crisp white vertical outer corner columns framing left & right peaks of the M-roof
      const leftPeakCol = new THREE.Mesh(new THREE.BoxGeometry(0.46, hLeft + 0.35, hallDepth + 1.4), mats.crispWhite);
      leftPeakCol.position.set(uMin - 0.12, (hLeft + 0.35) * 0.5, -hallDepth * 0.5 + 0.35);
      const rightPeakCol = new THREE.Mesh(new THREE.BoxGeometry(0.46, hRight + 0.35, hallDepth + 1.4), mats.crispWhite);
      rightPeakCol.position.set(uMax + 0.12, (hRight + 0.35) * 0.5, -hallDepth * 0.5 + 0.35);
      g.add(leftPeakCol, rightPeakCol);

      // Dark-steel architectural curtain-wall mullions & dramatic diagonal X/V structural cross-bracing across South lake facade!
      const roofYAtU = (u) => (u <= uMid
        ? THREE.MathUtils.lerp(hLeft, hMid, (u - uMin) / (uMid - uMin))
        : THREE.MathUtils.lerp(hMid, hRight, (u - uMid) / (uMax - uMid)));
      const mullN = 10;
      for (let i = 1; i < mullN; i++) {
        const mu = uMin + (i / mullN) * (uMax - uMin);
        const mh = roofYAtU(mu);
        const mBar = new THREE.Mesh(new THREE.BoxGeometry(0.09, mh, 0.14), mats.darkIron);
        mBar.position.set(mu, mh * 0.5, 0.06);
        g.add(mBar);
      }
      // Horizontal transoms + diagonal structural steel X-braces inside left & right glass bays (matching lakeside_photo_4!)
      for (const ty of [2.4, 4.4]) {
        const tBar = new THREE.Mesh(new THREE.BoxGeometry(uMax - uMin, 0.09, 0.14), mats.darkIron);
        tBar.position.set((uMin + uMax) * 0.5, ty, 0.06);
        g.add(tBar);
      }
      for (const [bx0, by0, bx1, by1] of [
        [uMin + 0.4, 0.2, uMid - 0.3, hMid - 0.2],
        [uMin + 0.4, hLeft - 0.4, uMid - 0.3, 0.2],
        [uMid + 0.3, 0.2, uMax - 0.4, hRight - 0.4],
        [uMid + 0.3, hMid - 0.2, uMax - 0.4, 0.2],
      ]) {
        const bLen = Math.hypot(bx1 - bx0, by1 - by0);
        const bAng = Math.atan2(by1 - by0, bx1 - bx0);
        const brace = new THREE.Mesh(new THREE.BoxGeometry(bLen, 0.16, 0.18), mats.darkIron);
        brace.position.set((bx0 + bx1) * 0.5, (by0 + by1) * 0.5, 0.09);
        brace.rotation.z = bAng;
        g.add(brace);
      }
      // Crisp entrance doors + illuminated `LAKE SIDE • ლეიქ საიდი` signage facing Cold Lake!
      const lsTex = makeSignTex({ w: 512, h: 96, bg: '#10241d', fg: '#f4f8f5', accent: '#6ce4a8', topText: 'LAKE SIDE  •  ლეიქ საიდი', singleLine: true, topSize: 36 });
      addSignMesh(g, lsTex, 6.4, 0.78, 0.16, uMid + 1.8, 3.1, 0.22);

      bespokeGroup.add(g);
    }

    else if (fId === 'chef_cafe_kiosk') {
      // CHEF CAFE KIOSK (`way/1473815062`, Cold Lake SW / Stadium NE Gate): Dark-timber & glass `ცივი ტბა / CHEF CAFE` pavilion!
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const W = lb.spanU;
      const D = lb.spanV;
      // Wide sleek dark-charcoal flat overhanging roof canopy projecting over front terrace deck
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(W + 3.0, 0.34, D + 3.4), mats.roofDarkCharcoal);
      canopy.position.set(lb.midU, h + 0.14, lb.midV + 0.9);
      canopy.castShadow = true;
      const deck = new THREE.Mesh(new THREE.BoxGeometry(W + 2.6, 0.28, D + 2.8), mats.darkTimber);
      deck.position.set(lb.midU, 0.08, lb.midV + 0.7);
      deck.receiveShadow = true;
      // Recessed full-height glass frontage & dark-timber corner posts
      const frontGlass = new THREE.Mesh(new THREE.BoxGeometry(W - 0.8, h - 0.7, 0.16), mats.darkGlass);
      frontGlass.position.set(lb.midU, h * 0.48, 0.08);
      for (const px of [lb.minU - 1.1, lb.maxU + 1.1]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, h + 0.1, 0.18), mats.darkIron);
        post.position.set(px, h * 0.5, 2.2);
        g.add(post);
      }
      const chefTex = makeSignTex({
        w: 512,
        h: 96,
        bg: '#1c1814',
        fg: '#f6d468',
        accent: '#ffffff',
        topText: 'ცივი ტბა  •  CHEF CAFE',
        singleLine: true,
        topSize: 38,
      });
      addSignMesh(g, chefTex, W + 1.2, 0.74, 0.2, lb.midU, h + 0.16, 2.65);
      g.add(canopy, deck, frontGlass);
      bespokeGroup.add(g);
    }

    else if (fId === 'lakeside_pavilion_north' || fId === 'lakeside_pavilion_east') {
      // Cold Lake North & East Poolside Resort Pavilions (`1474734874`, `1181017894`): clean white & timber verandas!
      const g = makeLocalRoot(b, heights.plinthTopY);
      const h = heights.wallTopY - heights.plinthTopY;
      const perg = new THREE.Mesh(new THREE.BoxGeometry(Math.min(11.0, lb.spanU), 0.18, 2.8), mats.darkTimber);
      perg.position.set(0, h - 0.4, 1.4);
      perg.castShadow = true;
      g.add(perg);
      for (let i = 0; i <= 3; i++) {
        const px = -Math.min(5.0, lb.spanU * 0.42) + (i / 3) * Math.min(10.0, lb.spanU * 0.84);
        const col = new THREE.Mesh(new THREE.BoxGeometry(0.24, h - 0.4, 0.24), mats.darkTimber);
        col.position.set(px, (h - 0.4) * 0.5, 2.65);
        g.add(col);
      }
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, () => true, { floors: 1, bayStep: 3.4, winW: 1.5, winH: 1.9, frameMat: mats.darkTimber, pilasterMat: mats.crispWhite });
      bespokeGroup.add(g);
    }
  }

  // =========================================================================
  // 3A-2. HERO 3D ARCHITECTURAL RELIEF PASS (Eliminates flat rectangles on ALL
  //       remaining Avaliani houses, shops, bus station annexes & grand landmarks!)
  // =========================================================================
  const FULL_3D_HERO_RESIDENTIAL = new Set([
    'avaliani_miner_corner_wall',
    'avaliani_charcoal_gable',
    'avaliani_rear_outbuilding',
    'avaliani_courtyard_block',
    'magniti_rear_wing',
  ]);
  const FULL_3D_HERO_MODERNIST = new Set(['avaliani_concrete_block']);
  const FULL_3D_HERO_COMMERCIAL = new Set(['busstation_annex']);
  const GRAND_CLASSICAL_HEROES = new Set([
    'hotel_tbilisi',
    'community_centre',
    'tskaltubo_plaza',
    'sanatorium_geolog',
    'sanatorium_gelati',
    'sanatorium_sinatle',
    'sanatorium_imereti',
    'sanatorium_metallurg',
    'sanatorium_iveria',
    'sanatorium_miner',
    'hotel_argo',
    'park_hotel',
  ]);
  const SIDE_RELIEF_SINGLE_FRONT_RESIDENTIAL = new Set([
    'avaliani_house_ochre_stairs',
    'avaliani_house_cream_jerkinhead',
    'avaliani_house_terracotta_gable',
    'avaliani_house_terracotta_hip',
    'avaliani_house_mint_bay',
    'avaliani_house_beige_long',
    'avaliani_south_maroon_fence',
    'avaliani_south_hedge_house',
    'avaliani_west_peach_house',
  ]);
  const SIDE_RELIEF_SINGLE_FRONT_COMMERCIAL = new Set([
    'khinkali_house',
    'central_hotel_migel',
    'nikora',
    'silknet_white',
    'magniti_hotel',
    'market_sesili',
    'bazaar_gifts_magenta',
    'bazaar_merlin_salon',
    'bazaar_beer_gallery',
    'bazaar_dental_pepsi_produce',
    'bazaar_hall_west',
    'busstation_butano',
    'avaliani_west_stone_hall',
  ]);

  const makeNonPhotoEdgeFilter = (b, cfg) => {
    const fe = b.frontEdge;
    let snx = 0, snz = 0, sDot = 2.0;
    if (cfg && cfg.sideFront && cfg.sideFront.mat) {
      const sRad = (cfg.sideFront.bearingDeg * Math.PI) / 180;
      snx = Math.sin(sRad);
      snz = -Math.cos(sRad);
      sDot = cfg.sideFront.minDot ?? 0.68;
    }
    return (nx, nz) => {
      if (fe && nx * fe.nx + nz * fe.nz > 0.62) return false;
      if (sDot < 1.5 && nx * snx + nz * snz > sDot - 0.05) return false;
      return true;
    };
  };

  for (const { b, heights, cfg, effFacadeId } of heroBuildings) {
    const fId = effFacadeId || b.facadeId || '';
    if (!fId || cfg?.skipDefaultShell) continue;
    const fe = b.frontEdge;
    const wallH = Math.max(2.6, heights.wallTopY - heights.plinthTopY);
    const floors = Math.max(1, Math.min(5, Math.round(wallH / 3.3)));
    const seed = hashBuildingId(b.id || 29);

    if (FULL_3D_HERO_RESIDENTIAL.has(fId)) {
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, () => true, {
        floors,
        bayStep: 3.3,
        winW: 1.28,
        winH: Math.min(1.82, (wallH / floors) * 0.56),
        frameMat: mats.crispWhite,
        sashMat: seed % 2 === 0 ? mats.crispWhite : mats.darkTimber,
        pilasterMat: mats.crispWhite,
        sillMat: mats.concreteGrey,
        shutterMat: fId === 'magniti_rear_wing' ? null : SHUTTER_PALETTE[seed % SHUTTER_PALETTE.length],
        balconies: floors >= 2,
        railMat: fId === 'magniti_rear_wing' ? mats.crispWhite : mats.darkIron,
        entryDoor: true,
        canopyMat: cfg.roofMat || mats.roofTerracotta,
        cornice: false,
        belt: floors >= 2,
        pilasters: true,
        cornerPilastersOnly: fId !== 'magniti_rear_wing',
        gutters: true,
        acUnits: floors >= 2,
        minLen: 3.5,
      });
    } else if (FULL_3D_HERO_MODERNIST.has(fId)) {
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, () => true, {
        floors,
        bayStep: 3.4,
        winW: 1.58,
        winH: Math.min(1.75, (wallH / floors) * 0.56),
        frameMat: mats.concreteGrey,
        sashMat: mats.crispWhite,
        pilasterMat: mats.concreteGrey,
        sillMat: mats.weatheredConcrete,
        wallMat: mats.weatheredConcrete,
        modernist: true,
        loggia: floors >= 2,
        entryDoor: true,
        canopyMat: mats.concreteGrey,
        cornice: true,
        belt: floors >= 2,
        pilasters: true,
        acUnits: true,
        minLen: 3.6,
      });
    } else if (FULL_3D_HERO_COMMERCIAL.has(fId)) {
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, () => true, {
        floors: 1,
        bayStep: 3.4,
        winW: 1.4,
        winH: Math.min(1.7, wallH * 0.56),
        frameMat: mats.concreteGrey,
        sashMat: mats.darkIron,
        pilasterMat: mats.concreteGrey,
        sillMat: mats.weatheredConcrete,
        modernist: true,
        commercialGround: true,
        awnings: true,
        awningMat: AWNING_PALETTE[seed % AWNING_PALETTE.length],
        cornice: false,
        pilasters: true,
        cornerPilastersOnly: true,
        minLen: 3.4,
      });
    } else if (GRAND_CLASSICAL_HEROES.has(fId)) {
      const isTbilisi = fId === 'hotel_tbilisi';
      const isMiner = fId === 'sanatorium_miner';
      const isIveria = fId === 'sanatorium_iveria';
      const isArgo = fId === 'hotel_argo';
      const isPark = fId === 'park_hotel';
      const filterFn = (nx, nz, segLen, mx, mz) => {
        if (isTbilisi) return true;
        if (!fe) return true;
        const dotF = nx * fe.nx + nz * fe.nz;
        if (isMiner || isIveria) {
          // Bespoke curved colonnades/rotunda cover the main south/east front; dress ALL remaining wings & rear!
          return dotF < 0.70;
        }
        if (isArgo) {
          // Front has curved glass & balconies; dress exposed sides & rear!
          return dotF < 0.65;
        }
        if (isPark) {
          // Keep central pediment face clear; dress side wings & rear!
          if (dotF > 0.68 && Math.hypot(mx - fe.x, mz - fe.z) < 9.5) return false;
          return true;
        }
        // Grand porticoed sanatoriums / Community Centre / Tskaltubo Plaza: keep central portico edge clear, dress ALL wings/sides/rear!
        if (dotF > 0.72 && Math.hypot(mx - fe.x, mz - fe.z) < 11.5) return false;
        return true;
      };

      addEdgeArchitecturalDetail(bespokeGroup, b, heights, filterFn, {
        floors: Math.max(2, Math.min(4, floors)),
        bayStep: isPark || isArgo ? 3.8 : 4.4,
        winW: 1.56,
        winH: Math.min(2.15, (wallH / Math.max(2, floors)) * 0.58),
        frameMat: mats.crispWhite,
        sashMat: mats.crispWhite,
        pilasterMat: mats.crispWhite,
        sillMat: mats.warmCream,
        arched: !isArgo && !isPark,
        balconies: true,
        railMat: mats.darkIron,
        cornice: true,
        belt: true,
        pilasters: true,
        minLen: 4.5,
      });
    } else if (SIDE_RELIEF_SINGLE_FRONT_RESIDENTIAL.has(fId)) {
      // Preserve real Street-View front photo; dress blank stucco side & rear walls with deep-reveal 3D windows & shutters!
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, makeNonPhotoEdgeFilter(b, cfg), {
        floors,
        bayStep: 3.3,
        winW: 1.24,
        winH: Math.min(1.78, (wallH / floors) * 0.56),
        frameMat: mats.crispWhite,
        sashMat: mats.crispWhite,
        pilasterMat: mats.crispWhite,
        sillMat: mats.concreteGrey,
        shutterMat: SHUTTER_PALETTE[seed % SHUTTER_PALETTE.length],
        balconies: floors >= 2 && seed % 2 === 0,
        cornice: false,
        belt: floors >= 2,
        pilasters: true,
        cornerPilastersOnly: true,
        gutters: true,
        minLen: 3.8,
      });
    } else if (SIDE_RELIEF_SINGLE_FRONT_COMMERCIAL.has(fId)) {
      // Preserve real Street-View front & corner photos; dress blank side & rear walls with recessed 3D windows & pilasters!
      const isHotel = fId === 'central_hotel_migel' || fId === 'magniti_hotel';
      addEdgeArchitecturalDetail(bespokeGroup, b, heights, makeNonPhotoEdgeFilter(b, cfg), {
        floors,
        bayStep: 3.5,
        winW: 1.36,
        winH: Math.min(1.85, (wallH / floors) * 0.56),
        frameMat: mats.crispWhite,
        sashMat: isHotel ? mats.crispWhite : mats.darkIron,
        pilasterMat: mats.crispWhite,
        sillMat: mats.concreteGrey,
        balconies: isHotel && floors >= 2,
        cornice: cfg.roofMode === 'flat',
        belt: floors >= 2,
        pilasters: true,
        cornerPilastersOnly: !isHotel,
        acUnits: floors >= 2,
        minLen: 4.0,
      });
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

  // Context buildings: full 3D architectural facades (deep-reveal windows, shutters, balconies, loggias,
  // doorways, commercial storefronts, gutters, dormers) + chimneys & flat-roof mechanical details!
  for (const { b, heights, isContextHip, styleKey, roofKey, ctxRoofMode } of contextRoofSpecs) {
    const seed = hashBuildingId(b.id || 31);
    const wallH = Math.max(2.6, heights.wallTopY - heights.plinthTopY);
    const floors = Math.max(1, Math.min(5, Math.round(wallH / 3.25)));
    const area = b.areaM2 ?? 80;
    const isCommercial = b.kind === 'commercial';
    const isModernist = b.kind === 'apartment' || b.style === 'modernist' || styleKey === 'weatheredConcrete' || styleKey === 'concreteGrey';
    const isHotelOrCivic = b.kind === 'hotel' || b.kind === 'civic' || b.style === 'stalinist';
    const wallMat = mats[styleKey] || mats.warmCream;
    const roofMat = CONTEXT_ROOF_MATS[roofKey] || mats.roofTerracotta;

    if (area >= 22 && wallH >= 2.5) {
      const frameMat = isModernist
        ? mats.concreteGrey
        : (seed % 3 === 0 ? mats.warmCream : mats.crispWhite);
      const sashMat = (!isModernist && seed % 4 === 1) ? mats.darkTimber : mats.crispWhite;
      const pilasterMat = isModernist ? mats.concreteGrey : frameMat;
      const sillMat = isModernist ? mats.weatheredConcrete : mats.concreteGrey;
      const useShutters = !isCommercial && !isModernist && !isHotelOrCivic && (seed % 5) < 3;
      const shutterMat = useShutters ? SHUTTER_PALETTE[seed % SHUTTER_PALETTE.length] : null;
      const useArched = isHotelOrCivic || (!isModernist && !isCommercial && seed % 7 === 0);
      const useBalconies = !isModernist && floors >= 2 && (isHotelOrCivic || (seed % 5) < 3);
      const useLoggia = isModernist && floors >= 2;

      addEdgeArchitecturalDetail(bespokeGroup, b, heights, () => true, {
        floors,
        bayStep: isCommercial ? 3.5 : (isModernist ? 3.3 : 3.25),
        winW: isModernist ? 1.56 : (isHotelOrCivic ? 1.44 : 1.24),
        winH: Math.min(isModernist ? 1.72 : 1.78, (wallH / floors) * 0.56),
        frameMat,
        sashMat,
        pilasterMat,
        sillMat,
        wallMat,
        arched: useArched,
        modernist: isModernist,
        shutterMat,
        balconies: useBalconies,
        loggia: useLoggia,
        railMat: (seed % 3 === 0) ? mats.crispWhite : mats.darkIron,
        entryDoor: !isCommercial,
        commercialGround: isCommercial,
        awnings: isCommercial && (seed % 4 !== 3),
        awningMat: AWNING_PALETTE[seed % AWNING_PALETTE.length],
        canopyMat: roofMat,
        doorMat: (seed % 2 === 0) ? mats.darkTimber : mats.darkIron,
        cornice: !isContextHip,
        belt: floors >= 2,
        pilasters: area >= 45,
        cornerPilastersOnly: !isHotelOrCivic && !isModernist,
        gutters: isContextHip && area >= 55 && (seed % 2 === 0),
        acUnits: floors >= 2 || isCommercial,
        minLen: 3.4,
      });

      // Add real 3D pitched-roof gable dormers on larger hipped Georgian houses
      if (ctxRoofMode === 'hipped' && area >= 95 && (seed % 5 === 0 || seed % 5 === 2)) {
        addRoofDormer(bespokeGroup, b, heights, roofMat, wallMat, frameMat);
      }
    }

    if (isContextHip) {
      // ~60% of hipped/gabled residential context roofs get a brick/stucco chimney stack with rain cap
      if (seed % 5 !== 0 && seed % 5 !== 3) {
        const ang = ((seed * 97) % 360) * (Math.PI / 180);
        const dist = 0.8 + ((seed * 23) % 12) * 0.14;
        let cx = b.cx + Math.cos(ang) * dist;
        let cz = b.cz + Math.sin(ang) * dist;
        if (!isBoxSafeOnRoof(cx, cz, 0.65, 0.65, b)) {
          cx = b.cx;
          cz = b.cz;
        }
        if (isBoxSafeOnRoof(cx, cz, 0.45, 0.45, b)) {
          const chTopY = heights.topY + 0.85 + ((seed * 7) % 5) * 0.12;
          addChimneyStack(bespokeGroup, cx, heights.wallTopY - 0.55, chTopY, cz, chimneyMats[seed % chimneyMats.length], (seed % 4) * 0.4);
        }
      }
    } else if (area >= 150) {
      // Flat-roofed context apartments / Soviet blocks: elevator hatch or HVAC skid + exhaust vents
      const yaw = b.frontEdge?.angle || ((seed % 8) * 0.39);
      if (area >= 340 && isBoxSafeOnRoof(b.cx, b.cz, 2.2, 2.0, b)) {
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
  // 4E. 26 MAY STADIUM (FC SAMGURALI) FULL 3D COMPLEX (`microFeatures.stadium26May`)
  // =========================================================================
  if (mf.stadium26May && mf.stadium26May.mainPitch && mf.stadium26May.mainPitch.pts?.length >= 8) {
    const st = mf.stadium26May;
    const mp = st.mainPitch;
    const pts = mp.pts;
    const p0x = pts[0], p0z = pts[1];
    const p1x = pts[2], p1z = pts[3];
    const p2x = pts[4], p2z = pts[5];
    const d01 = Math.hypot(p1x - p0x, p1z - p0z);
    const d12 = Math.hypot(p2x - p1x, p2z - p1z);
    // Exact right-handed stadium frame: +X = L (SW->NE long axis), +Z = W (NW->SE short axis), +Y = UP!
    const lx = (p1x - p0x) / d01, lz = (p1z - p0z) / d01;
    const wx = (p2x - p1x) / d12, wz = (p2z - p1z) / d12;
    const scx = mp.x, scz = mp.z;
    const pitchY = (mp.elev ?? 98.2) - baseElev;
    const pitchYaw = Math.atan2(-lz, lx);

    const stadiumGrp = new THREE.Group();
    stadiumGrp.name = 'stadium-26-may-complex';
    stadiumGrp.position.set(scx, pitchY, scz);
    stadiumGrp.rotation.y = pitchYaw;

    const toWorldXZ = (lVal, wVal) => [scx + lx * lVal + wx * wVal, scz + lz * lVal + wz * wVal];

    // Helper: FIFA regulation football goal (7.32m x 2.44m white tubular frame + rear stanchions + semi-transparent white net)
    const buildFootballGoal = (parent, gx, gy, gz, rotY) => {
      const gg = new THREE.Group();
      gg.position.set(gx, gy, gz);
      gg.rotation.y = rotY;
      const gw = 7.32, gh = 2.44, gd = 2.1;
      const postGeo = new THREE.CylinderGeometry(0.065, 0.065, gh, 8);
      for (const sd of [-1, 1]) {
        const post = new THREE.Mesh(postGeo, mats.crispWhite);
        post.position.set(sd * gw * 0.5, gh * 0.5, 0);
        post.castShadow = true;
        const backBot = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, gd, 6), mats.crispWhite);
        backBot.rotation.x = Math.PI / 2;
        backBot.position.set(sd * gw * 0.5, 0.05, -gd * 0.5);
        const backDiag = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, Math.hypot(gh, gd * 0.72), 6), mats.crispWhite);
        backDiag.position.set(sd * gw * 0.5, gh * 0.5, -gd * 0.58);
        backDiag.rotation.x = 0.56;
        gg.add(post, backBot, backDiag);
      }
      const crossbar = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, gw + 0.14, 8), mats.crispWhite);
      crossbar.rotation.z = Math.PI / 2;
      crossbar.position.set(0, gh, 0);
      crossbar.castShadow = true;
      // Semi-transparent white goal mesh nets (top, back & left/right sides)
      const netBack = new THREE.Mesh(new THREE.PlaneGeometry(gw, Math.hypot(gh, gd * 0.65)), mats.goalNetWhite);
      netBack.position.set(0, gh * 0.5, -gd * 0.66);
      netBack.rotation.x = 0.52;
      const netTop = new THREE.Mesh(new THREE.PlaneGeometry(gw, gd * 0.55), mats.goalNetWhite);
      netTop.rotation.x = Math.PI / 2;
      netTop.position.set(0, gh - 0.04, -gd * 0.28);
      for (const sd of [-1, 1]) {
        const netSide = new THREE.Mesh(new THREE.PlaneGeometry(gd, gh), mats.goalNetWhite);
        netSide.rotation.y = Math.PI / 2;
        netSide.position.set(sd * gw * 0.5, gh * 0.5, -gd * 0.5);
        gg.add(netSide);
      }
      gg.add(crossbar, netBack, netTop);
      parent.add(gg);
    };

    // 1) TWIN OPEN-FRONT COVERED NW GRANDSTANDS (`North Stand` L=[+14..+48], `West Stand` L=[-50..-16], W=[-60.5..-46.8])!
    // Concrete support frames, 7 tiered risers, 6 rows of alternating vibrant blue & red seats, pitched brick-red corrugated roof on steel trusses!
    const standDefs = [
      { lMin: 14.0, lMax: 48.0, hasVip: true },
      { lMin: -50.0, lMax: -16.0, hasVip: false },
    ];
    for (const sd of standDefs) {
      const sLen = sd.lMax - sd.lMin; // 34m
      const sMid = (sd.lMin + sd.lMax) * 0.5;
      const wFront = -46.8;
      const wBack = -60.4;
      const sDepth = wFront - wBack; // 13.6m
      const standGrp = new THREE.Group();
      standGrp.position.set(sMid, 0, (wFront + wBack) * 0.5);

      // Grounded concrete foundation skirt & rear structural wall facing Otia Ioseliani St (W = -60.4)
      const baseSkirt = new THREE.Mesh(new THREE.BoxGeometry(sLen, 3.8, sDepth), mats.weatheredConcrete);
      baseSkirt.position.set(0, -1.65, 0);
      baseSkirt.receiveShadow = true;
      const rearWall = new THREE.Mesh(new THREE.BoxGeometry(sLen + 0.4, 8.6, 0.55), mats.weatheredConcrete);
      rearWall.position.set(0, 4.3, -sDepth * 0.5 + 0.25);
      rearWall.castShadow = true;
      rearWall.receiveShadow = true;
      standGrp.add(baseSkirt, rearWall);

      // Side concrete cheek walls framing the tiered bowl
      for (const endSd of [-1, 1]) {
        const cheekShape = new THREE.Shape();
        cheekShape.moveTo(-sDepth * 0.5, 0);
        cheekShape.lineTo(sDepth * 0.5, 0);
        cheekShape.lineTo(sDepth * 0.5, 1.3);
        cheekShape.lineTo(-sDepth * 0.5, 6.2);
        cheekShape.closePath();
        const cheekGeo = new THREE.ExtrudeGeometry(cheekShape, { depth: 0.45, bevelEnabled: false });
        cheekGeo.rotateY(-Math.PI / 2);
        const cheek = new THREE.Mesh(cheekGeo, mats.concreteGrey);
        cheek.position.set(endSd * (sLen * 0.5) + (endSd < 0 ? 0.45 : 0), 0, 0);
        cheek.castShadow = true;
        standGrp.add(cheek);
      }

      // 7 Concrete tiered seating steps + 6 rows of alternating vibrant BLUE & RED bucket-seat rows!
      const tierCount = 7;
      for (let t = 0; t < tierCount; t++) {
        const frac = t / (tierCount - 1);
        const tz = sDepth * 0.46 - frac * (sDepth * 0.82);
        const ty = 0.85 + frac * 4.75;
        const riser = new THREE.Mesh(new THREE.BoxGeometry(sLen - 0.6, ty + 0.3, 1.72), mats.concreteGrey);
        riser.position.set(0, (ty - 0.3) * 0.5, tz);
        riser.receiveShadow = true;
        standGrp.add(riser);

        if (t < 6) {
          // Split seating into 3 clean sections with 2 concrete stair aisles between them!
          const seatMat = t % 2 === 0 ? mats.seatBlue : mats.seatRed;
          for (const secX of [-sLen * 0.33, 0, sLen * 0.33]) {
            const secW = sLen * 0.28;
            const seatBase = new THREE.Mesh(new THREE.BoxGeometry(secW, 0.22, 0.42), seatMat);
            seatBase.position.set(secX, ty + 0.26, tz + 0.2);
            const seatBack = new THREE.Mesh(new THREE.BoxGeometry(secW, 0.48, 0.12), seatMat);
            seatBack.position.set(secX, ty + 0.52, tz - 0.02);
            seatBack.castShadow = true;
            standGrp.add(seatBase, seatBack);
          }
        }
      }
      // Front safety pitch-side parapet & handrail
      addOpenRailing(standGrp, sLen - 0.6, 0.95, 0, 1.05, sDepth * 0.5 - 0.12, mats.crispWhite, false);

      // Pitched brick-red corrugated steel roof canopy (`mats.roofMinerRust`) carried on 8 exposed white/grey steel trusses & rear/mid H-columns!
      const roofLen = sLen + 2.2;
      const roofDepth = sDepth + 2.6;
      const roofTilt = -0.17; // slopes upward toward the pitch (+Z local) for grand unobstructed sightlines!
      const roofSlab = new THREE.Mesh(new THREE.BoxGeometry(roofLen, 0.26, roofDepth), mats.roofMinerRust);
      roofSlab.position.set(0, 9.85, 0.55);
      roofSlab.rotation.x = roofTilt;
      roofSlab.castShadow = true;
      roofSlab.receiveShadow = true;
      const roofFasciaF = new THREE.Mesh(new THREE.BoxGeometry(roofLen + 0.1, 0.48, 0.16), mats.crispWhite);
      roofFasciaF.position.set(0, 11.15, roofDepth * 0.5 + 0.45);
      standGrp.add(roofSlab, roofFasciaF);

      const trussCount = 8;
      for (let i = 0; i < trussCount; i++) {
        const txPos = -sLen * 0.47 + (i / (trussCount - 1)) * (sLen * 0.94);
        const trussBeam = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.42, roofDepth - 0.3), mats.galvanizedSteel);
        trussBeam.position.set(txPos, 9.52, 0.52);
        trussBeam.rotation.x = roofTilt;
        const rearCol = new THREE.Mesh(new THREE.BoxGeometry(0.32, 9.1, 0.32), mats.galvanizedSteel);
        rearCol.position.set(txPos, 4.55, -sDepth * 0.5 + 0.65);
        rearCol.castShadow = true;
        // Angled structural knee-brace supporting cantilevered pitch-side roof overhang!
        const brace = new THREE.Mesh(new THREE.BoxGeometry(0.18, 4.2, 0.18), mats.galvanizedSteel);
        brace.position.set(txPos, 7.6, -sDepth * 0.5 + 2.2);
        brace.rotation.x = 0.68;
        standGrp.add(trussBeam, rearCol, brace);
      }

      // VIP & Press Glass Booth perched cleanly at top center of the North Stand!
      if (sd.hasVip) {
        const vipBox = new THREE.Mesh(new THREE.BoxGeometry(10.5, 2.55, 2.8), mats.crispWhite);
        vipBox.position.set(0, 6.95, -sDepth * 0.5 + 2.0);
        vipBox.castShadow = true;
        const vipGlass = new THREE.Mesh(new THREE.BoxGeometry(9.6, 1.55, 0.16), mats.darkGlass);
        vipGlass.position.set(0, 7.05, -sDepth * 0.5 + 3.42);
        standGrp.add(vipBox, vipGlass);
      }
      stadiumGrp.add(standGrp);
    }

    // 2) NE & SW CURVED CONCRETE STEPPED TERRACES sweeping cleanly around BOTH running track bends!
    const buildCurvedTerrace = (centerL, startAng, endAng, segs) => {
      const rInner = 40.6;
      const rOuter = 49.4;
      for (let i = 0; i < segs; i++) {
        const a0 = THREE.MathUtils.lerp(startAng, endAng, i / segs);
        const a1 = THREE.MathUtils.lerp(startAng, endAng, (i + 1) / segs);
        const aMid = (a0 + a1) * 0.5;
        const segW = 2 * ((rInner + rOuter) * 0.5) * Math.sin(Math.abs(a1 - a0) * 0.5) + 0.45;
        const segG = new THREE.Group();
        segG.position.set(centerL + Math.cos(aMid) * ((rInner + rOuter) * 0.5), 0, Math.sin(aMid) * ((rInner + rOuter) * 0.5));
        // Local +Z faces inward toward track center (centerL, 0)!
        segG.rotation.y = Math.atan2(-Math.cos(aMid), -Math.sin(aMid));
        const depth = rOuter - rInner;
        for (let t = 0; t < 6; t++) {
          const frac = t / 5;
          const stepH = 0.55 + frac * 3.45;
          const stepZ = depth * 0.44 - frac * (depth * 0.84);
          const step = new THREE.Mesh(new THREE.BoxGeometry(segW, stepH + 1.8, depth / 5.4), mats.concreteGrey);
          step.position.set(0, (stepH - 1.8) * 0.5, stepZ);
          step.receiveShadow = true;
          segG.add(step);
        }
        const backWall = new THREE.Mesh(new THREE.BoxGeometry(segW + 0.2, 4.9, 0.42), mats.weatheredConcrete);
        backWall.position.set(0, 2.35, -depth * 0.5);
        backWall.castShadow = true;
        segG.add(backWall);
        addOpenRailing(segG, segW, 0.92, 0, 4.75, -depth * 0.5, mats.crispWhite, false);
        stadiumGrp.add(segG);
      }
    };
    buildCurvedTerrace(48.0, -Math.PI * 0.5, 0.06, 7);   // NE bend (way/1474694409)
    buildCurvedTerrace(-48.0, Math.PI - 0.08, Math.PI * 1.5, 7); // SW bend (way/1474694410)

    // 3) 4-PILLAR ILLUMINATED LED SCOREBOARD (`26 მაისის სახელობის სტადიონი`) behind the NE curved terrace (P2-1 fix: larger & brighter!)
    const sbGrp = new THREE.Group();
    sbGrp.position.set(94.5, 0, -21.0);
    sbGrp.rotation.y = -Math.PI * 0.36;
    for (const sx of [-5.8, -1.9, 1.9, 5.8]) {
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.28, 12.6, 8), mats.galvanizedSteel);
      pillar.position.set(sx, 5.8, 0);
      pillar.castShadow = true;
      sbGrp.add(pillar);
    }
    const sbCabinet = new THREE.Mesh(new THREE.BoxGeometry(14.6, 5.8, 0.92), mats.darkIron);
    sbCabinet.position.set(0, 9.8, 0.1);
    sbCabinet.castShadow = true;
    const sbCanvas = document.createElement('canvas');
    sbCanvas.width = 1024;
    sbCanvas.height = 416;
    const sctx = sbCanvas.getContext('2d');
    if (sctx) {
      sctx.fillStyle = '#091118';
      sctx.fillRect(0, 0, 1024, 416);
      sctx.strokeStyle = '#3cc8f4';
      sctx.lineWidth = 8;
      sctx.strokeRect(10, 10, 1004, 396);
      sctx.fillStyle = '#12283d';
      sctx.fillRect(16, 16, 992, 92);
      sctx.textAlign = 'center';
      sctx.textBaseline = 'middle';
      sctx.fillStyle = '#ffffff';
      sctx.font = '700 44px "Noto Sans Georgian", "DejaVu Sans", sans-serif';
      sctx.fillText('26 მაისის სახელობის სტადიონი', 512, 64);
      sctx.fillStyle = '#7de8ff';
      sctx.font = '700 48px "DejaVu Sans", sans-serif';
      sctx.fillText('FC SAMGURALI', 235, 185);
      sctx.fillStyle = '#f8f8fa';
      sctx.fillText('GUESTS', 790, 185);
      sctx.fillStyle = '#ffd54a';
      sctx.font = '800 132px "DejaVu Sans", monospace';
      sctx.fillText('2  :  0', 512, 232);
      sctx.fillStyle = '#56f098';
      sctx.font = '700 44px "DejaVu Sans", monospace';
      sctx.fillText('78:45   •   TSKALTUBO', 512, 355);
    }
    const sbLedTex = new THREE.CanvasTexture(sbCanvas);
    sbLedTex.colorSpace = THREE.SRGBColorSpace;
    sbLedTex.anisotropy = 8;
    const sbFaceMat = new THREE.MeshStandardMaterial({
      map: sbLedTex,
      emissive: new THREE.Color('#ffffff'),
      emissiveMap: sbLedTex,
      emissiveIntensity: 0.78,
      roughness: 0.35,
      metalness: 0.08,
    });
    mats.heroStadiumScoreboard = sbFaceMat;
    const sbFace = new THREE.Mesh(new THREE.PlaneGeometry(13.8, 5.2), sbFaceMat);
    sbFace.userData.preserveUV = true;
    sbFace.position.set(0, 9.8, 0.58);
    sbGrp.add(sbCabinet, sbFace);
    stadiumGrp.add(sbGrp);

    // 4) SE LOW BRICK-RED CONCRETE BLEACHERS + 2 SKY-BLUE COMMENTARY BOOTHS along the SE pitch sideline!
    const seBleachW = 64.0;
    const seBleachGrp = new THREE.Group();
    seBleachGrp.position.set(0, 0, 45.4);
    for (let t = 0; t < 4; t++) {
      const bh = 0.45 + t * 0.52;
      const bz = -2.2 + t * 1.45;
      const step = new THREE.Mesh(new THREE.BoxGeometry(seBleachW, bh + 1.2, 1.5), t % 2 === 0 ? mats.terracottaFin : mats.concreteGrey);
      step.position.set(0, (bh - 1.2) * 0.5, bz);
      step.receiveShadow = true;
      seBleachGrp.add(step);
    }
    // 2 crisp sky-blue glazed commentary / TV camera booths perched behind SE bleachers
    for (const bx of [-10.5, 10.5]) {
      const bBody = new THREE.Mesh(new THREE.BoxGeometry(4.8, 2.75, 2.65), mats.skyBlueBooth);
      bBody.position.set(bx, 3.1, 3.8);
      bBody.castShadow = true;
      const bGlass = new THREE.Mesh(new THREE.BoxGeometry(4.0, 1.35, 0.14), mats.darkGlass);
      bGlass.position.set(bx, 3.25, 2.46);
      const bRoof = new THREE.Mesh(new THREE.BoxGeometry(5.3, 0.2, 3.2), mats.crispWhite);
      bRoof.position.set(bx, 4.55, 3.7);
      seBleachGrp.add(bBody, bGlass, bRoof);
    }
    stadiumGrp.add(seBleachGrp);

    // 5) 4 TALL SLENDER PALE-GREY FLOODLIGHT TOWERS (26m tall w/ glowing lamp banks aimed cleanly at pitch center!)
    const towerCoords = [
      [-72.0, -56.0],
      [72.0, -56.0],
      [72.0, 52.0],
      [-72.0, 52.0],
    ];
    for (const [tl, tw] of towerCoords) {
      const [twx, twz] = toWorldXZ(tl, tw);
      const tLocalY = terrain.getHeight(twx, twz) - pitchY;
      const tg = new THREE.Group();
      tg.position.set(tl, tLocalY, tw);
      const aimYaw = Math.atan2(-tl, -tw);
      tg.rotation.y = aimYaw;
      const mastH = 26.5;
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(2.1, 2.6, 2.1), mats.concreteGrey);
      plinth.position.y = 0.6;
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.56, mastH, 10), mats.galvanizedSteel);
      mast.position.y = mastH * 0.5;
      mast.castShadow = true;
      const plat = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.18, 1.8), mats.galvanizedSteel);
      plat.position.y = mastH - 3.6;
      // Angled floodlight headframe carrying 12 bright stadium lamps
      const headFrame = new THREE.Group();
      headFrame.position.set(0, mastH + 0.6, 0.35);
      headFrame.rotation.x = 0.34;
      const backPlate = new THREE.Mesh(new THREE.BoxGeometry(4.6, 2.8, 0.24), mats.galvanizedSteel);
      headFrame.add(backPlate);
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 4; c++) {
          const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.58, 0.18), mats.stadiumLampGlow);
          lamp.position.set(-1.55 + c * 1.04, -0.82 + r * 0.82, 0.18);
          headFrame.add(lamp);
        }
      }
      tg.add(plinth, mast, plat, headFrame);
      stadiumGrp.add(tg);
    }

    // 6) MAIN PITCH FOOTBALL GOALS (2), 2 SKY-BLUE PLAYER DUGOUTS & PERIMETER SPONSOR AD BOARDS!
    buildFootballGoal(stadiumGrp, -d01 * 0.5 + 0.9, 0, 0, Math.PI / 2);
    buildFootballGoal(stadiumGrp, d01 * 0.5 - 0.9, 0, 0, -Math.PI / 2);

    for (const dl of [-13.5, 13.5]) {
      const dg = new THREE.Group();
      dg.position.set(dl, 0, -40.8);
      const dBase = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.16, 1.65), mats.concreteGrey);
      dBase.position.y = 0.08;
      const dBack = new THREE.Mesh(new THREE.BoxGeometry(6.6, 1.95, 0.12), mats.translucentGlass);
      dBack.position.set(0, 1.05, -0.78);
      const dRoof = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 6.9, 10, 1, false, -Math.PI * 0.1, Math.PI * 0.65), mats.skyBlueBooth);
      dRoof.rotation.z = Math.PI / 2;
      dRoof.position.set(0, 1.65, -0.15);
      const dBench = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.48, 0.45), mats.seatBlue);
      dBench.position.set(0, 0.42, -0.35);
      dg.add(dBase, dBack, dRoof, dBench);
      stadiumGrp.add(dg);
    }

    // Perimeter sponsor ad boards along NW & SE touchlines
    const adPalette = [mats.seatBlue, mats.crispWhite, mats.seatRed, mats.bogOrange];
    for (const aw of [-38.2, 38.2]) {
      for (let i = 0; i < 12; i++) {
        const al = -46.0 + i * 8.4;
        if (aw < 0 && Math.abs(Math.abs(al) - 13.5) < 4.5) continue;
        const board = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.95, 0.14), adPalette[i % adPalette.length]);
        board.position.set(al, 0.48, aw);
        stadiumGrp.add(board);
      }
    }

    bespokeGroup.add(stadiumGrp);

    // 7) SE ARTIFICIAL-TURF TRAINING PITCH (`st.eastPitch`): 2 FIFA GOALS + TALL 7.5m GREEN BALL-STOP NETTING!
    if (st.eastPitch && st.eastPitch.pts?.length >= 8) {
      const ep = st.eastPitch;
      const epts = ep.pts;
      // EP1->EP2 is long axis (106.04m); EP0->EP1 is short width axis (67.18m)
      const eLdx = epts[4] - epts[2], eLdz = epts[5] - epts[3];
      const eLen = Math.hypot(eLdx, eLdz);
      const elx = eLdx / eLen, elz = eLdz / eLen;
      const epY = (ep.elev ?? 98.6) - baseElev;
      const epGrp = new THREE.Group();
      epGrp.position.set(ep.x, epY, ep.z);
      epGrp.rotation.y = Math.atan2(-elz, elx);
      buildFootballGoal(epGrp, -eLen * 0.5 + 1.2, 0, 0, Math.PI / 2);
      buildFootballGoal(epGrp, eLen * 0.5 - 1.2, 0, 0, -Math.PI / 2);

      // Tall 7.5m green ball-stop netting behind BOTH ends of SE training pitch!
      const netW = 58.0;
      const netH = 7.4;
      for (const endSd of [-1, 1]) {
        const nx = endSd * (eLen * 0.5 + 2.2);
        const netPanel = new THREE.Mesh(new THREE.PlaneGeometry(netW, netH), mats.ballStopGreen);
        netPanel.rotation.y = Math.PI / 2;
        netPanel.position.set(nx, netH * 0.5, 0);
        epGrp.add(netPanel);
        for (let p = 0; p <= 8; p++) {
          const pz = -netW * 0.5 + (p / 8) * netW;
          const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.08, netH + 0.3, 6), mats.fenceDarkGreen);
          pole.position.set(nx, netH * 0.5, pz);
          epGrp.add(pole);
        }
      }
      bespokeGroup.add(epGrp);
    }

    // 8) ICONIC SCALLOPED U-CUTOUT GREY CONCRETE NW PERIMETER WALL ALONG OTIA IOSELIANI ST (`st.perimeterPts`, step_50 & step_60!)
    if (st.perimeterPts && st.perimeterPts.length >= 16) {
      const ppts = st.perimeterPts;
      const pn = ppts.length / 2;
      // Reusable 3D extruded U-scalloped concrete panel (bay width = 2.95m, tall piers = 1.95m, deep semicircular U-cutout = 0.92m!)
      const scallopShape = new THREE.Shape();
      scallopShape.moveTo(-1.48, 0);
      scallopShape.lineTo(1.48, 0);
      scallopShape.lineTo(1.48, 1.85);
      scallopShape.lineTo(1.06, 1.85);
      scallopShape.absarc(0, 1.85, 1.06, 0, Math.PI, true);
      scallopShape.lineTo(-1.48, 1.85);
      scallopShape.closePath();
      const scallopGeo = new THREE.ExtrudeGeometry(scallopShape, { depth: 0.28, bevelEnabled: false });
      scallopGeo.translate(0, 0, -0.14);

      const wallGrp = new THREE.Group();
      wallGrp.name = 'stadium-scalloped-perimeter-wall';
      for (let i = 0; i < pn; i++) {
        const j = (i + 1) % pn;
        const x0 = ppts[i * 2], z0 = ppts[i * 2 + 1];
        const x1 = ppts[j * 2], z1 = ppts[j * 2 + 1];
        const mx = 0.5 * (x0 + x1), mz = 0.5 * (z0 + z1);
        const mL = (mx - scx) * lx + (mz - scz) * lz;
        const mW = (mx - scx) * wx + (mz - scz) * wz;
        // Strictly the NW Otia Ioseliani St perimeter edge (mW < -56)
        if (mW > -56.0 || mL < -102.0 || mL > 96.0) continue;
        const segLen = Math.hypot(x1 - x0, z1 - z0);
        if (segLen < 2.2) continue;
        const segYaw = Math.atan2(-(z1 - z0), x1 - x0);
        const bays = Math.max(1, Math.round(segLen / 3.4));
        const bayStep = segLen / bays;
        for (let k = 0; k < bays; k++) {
          const tMid = (k + 0.5) / bays;
          const bx = x0 + (x1 - x0) * tMid;
          const bz = z0 + (z1 - z0) * tMid;
          const bL = (bx - scx) * lx + (bz - scz) * lz;
          // Leave wide central entrance drive opening clear between West & North grandstands (bL = -10..+7)!
          if (bL > -10.5 && bL < 7.5) continue;
          const by = terrain.getHeight(bx, bz);
          const panel = new THREE.Mesh(scallopGeo, mats.heroStadiumWallScallop);
          panel.scale.set(bayStep / 3.4, 1, 1);
          panel.position.set(bx, by - 0.15, bz);
          panel.rotation.y = segYaw;
          panel.castShadow = true;
          panel.receiveShadow = true;
          wallGrp.add(panel);

          // Square grey concrete pier flanking every scalloped bay
          const px = x0 + (x1 - x0) * (k / bays);
          const pz = z0 + (z1 - z0) * (k / bays);
          const py = terrain.getHeight(px, pz);
          const pier = new THREE.Mesh(new THREE.BoxGeometry(0.46, 2.25, 0.46), mats.weatheredConcrete);
          pier.position.set(px, py + 0.92, pz);
          pier.rotation.y = segYaw;
          pier.castShadow = true;
          wallGrp.add(pier);
        }
      }
      bespokeGroup.add(wallGrp);
    }
  }

  // =========================================================================
  // 4F. COLD LAKE / TSIVI TBA 3D PAVILION & POOL BAMBOO FENCE (`microFeatures.coldLake`)
  // =========================================================================
  if (mf.coldLake) {
    const cl = mf.coldLake;
    // 1) Triangular Over-Water Dining Pavilion at the exact end of Restaurant Lakeside pier (`way/1172522384`!)
    const lsPier = (cl.bridges || []).find((br) => br.osmId === 'way/1172522384');
    if (lsPier && lsPier.pts && lsPier.pts.length >= 6) {
      // Exact triangular over-water deck vertices: V0=(736.62,-256.99), V1=(724.96,-262.56), V2=(735.53,-271.65)
      const pA = lsPier.pts[3];
      const pB = lsPier.pts[5];
      const pC = lsPier.pts[1];
      const deckY = Math.max(2.32, (lsPier.elev ?? 100.09) - baseElev);
      const bedY = (cl.bedElevM ?? 97.6) - baseElev;
      const triVerts = [
        [pA[0], pA[1]],
        [pB[0], pB[1]],
        [pC[0], pC[1]],
      ];
      const pcx = (pA[0] + pB[0] + pC[0]) / 3;
      const pcz = (pA[1] + pB[1] + pC[1]) / 3;
      const pavGrp = new THREE.Group();
      pavGrp.name = 'cold-lake-overwater-dining-pavilion';
      const pergH = 3.15;

      // Dark-steel corner & mid-edge columns + wooden lakebed support pilings + perimeter overhead steel beams
      for (let i = 0; i < 3; i++) {
        const [vx, vz] = triVerts[i];
        const [nx, nz] = triVerts[(i + 1) % 3];
        // Support piling down into Cold Lake bed
        const pileH = Math.max(1.2, deckY - bedY + 0.6);
        const pile = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, pileH, 8), mats.darkTimber);
        pile.position.set(vx, bedY - 0.3 + pileH * 0.5, vz);
        // Dark-steel vertical pergola corner post
        const col = new THREE.Mesh(new THREE.BoxGeometry(0.16, pergH, 0.16), mats.darkIron);
        col.position.set(vx, deckY + pergH * 0.5, vz);
        col.castShadow = true;
        pavGrp.add(pile, col);

        // Edge mid-column & top perimeter steel beam (deck glass balustrades live cleanly in roadsAndWater.js -> zero Z-fighting!)
        const edgeLen = Math.hypot(nx - vx, nz - vz);
        const emx = (vx + nx) * 0.5, emz = (vz + nz) * 0.5;
        const eYaw = Math.atan2(-(nz - vz), nx - vx);
        const beam = new THREE.Mesh(new THREE.BoxGeometry(edgeLen + 0.18, 0.18, 0.14), mats.darkIron);
        beam.position.set(emx, deckY + pergH, emz);
        beam.rotation.y = eYaw;
        beam.castShadow = true;
        pavGrp.add(beam);

        const midPost = new THREE.Mesh(new THREE.BoxGeometry(0.12, pergH, 0.12), mats.darkIron);
        midPost.position.set(emx, deckY + pergH * 0.5, emz);
        pavGrp.add(midPost);

        // Diagonal steel rafter from corner to taut central peak
        const rDx = pcx - vx, rDz = pcz - vz;
        const rLen = Math.hypot(rDx, rDz);
        const rafter = new THREE.Mesh(new THREE.BoxGeometry(rLen, 0.12, 0.1), mats.darkIron);
        rafter.position.set((vx + pcx) * 0.5, deckY + pergH + 0.38, (vz + pcz) * 0.5);
        rafter.rotation.order = 'YXZ';
        rafter.rotation.y = Math.atan2(-rDz, rDx);
        rafter.rotation.z = 0.11;
        pavGrp.add(rafter);
      }

      // Taut cream/white triangular pitched canvas sunshade roof crowning the over-water dining pavilion!
      const shadeBkt = { pos: [], norm: [], uv: [], idx: [] };
      const apexY = deckY + pergH + 0.78;
      for (let i = 0; i < 3; i++) {
        const [x0, z0] = triVerts[i];
        const [x1, z1] = triVerts[(i + 1) % 3];
        pushRoofTri(shadeBkt, x0, deckY + pergH + 0.06, z0, x1, deckY + pergH + 0.06, z1, pcx, apexY, pcz, 0, 0, 1, 0, 0.5, 1);
      }
      const shadeMesh = makeBucketMesh(shadeBkt, mats.canvasWhite, true, true);
      if (shadeMesh) {
        shadeMesh.material = mats.canvasWhite;
        pavGrp.add(shadeMesh);
      }
      bespokeGroup.add(pavGrp);
    }

    // 2) NE SWIMMING POOLS BAMBOO PRIVACY FENCE (`cl.pools` `1172522388` & `1172522389`, synced to deckY & cleared off footpath 1172522387 — P0-1 FIX!)
    if (cl.pools && cl.pools.length > 0) {
      const fenceGrp = new THREE.Group();
      fenceGrp.name = 'cold-lake-pools-bamboo-fence';

      // Collect nearby Cold Lake footpath segments (specifically way/1172522387 & adjacent walkways) for strict path clearance
      const nearPathSegs = [];
      for (const r of worldData.roads || []) {
        if (!r.pts || r.pts.length < 2) continue;
        const isTargetPath = String(r.id) === '1172522387' || String(r.osmId) === 'way/1172522387' || r.kind === 'footway' || r.kind === 'path';
        if (!isTargetPath) continue;
        for (let k = 0; k < r.pts.length - 1; k++) {
          const a = r.pts[k];
          const bPt = r.pts[k + 1];
          const ax = Array.isArray(a) ? a[0] : a.x;
          const az = Array.isArray(a) ? a[1] : a.z;
          const bx = Array.isArray(bPt) ? bPt[0] : bPt.x;
          const bz = Array.isArray(bPt) ? bPt[1] : bPt.z;
          if (Math.max(ax, bx) < 790 || Math.min(ax, bx) > 920 || Math.max(az, bz) < -330 || Math.min(az, bz) > -200) continue;
          nearPathSegs.push([ax, az, bx, bz]);
        }
      }
      const distToFootpath = (px, pz) => {
        let best = Infinity;
        for (let s = 0; s < nearPathSegs.length; s++) {
          const [ax, az, bx, bz] = nearPathSegs[s];
          const dx = bx - ax, dz = bz - az;
          const len2 = dx * dx + dz * dz || 1e-6;
          const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2));
          const d = Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
          if (d < best) best = d;
        }
        return best;
      };

      for (const pl of cl.pools) {
        if (!pl.pts || pl.pts.length < 6) continue;
        // Exact deckY formula matching roadsAndWater.js (`Math.min(maxH, minH + 1.35) + 0.32` -> 7.24m & 8.53m)!
        let minH = Infinity, maxH = -Infinity;
        for (let i = 0; i < pl.pts.length; i += 2) {
          const hy = terrain.getHeight(pl.pts[i], pl.pts[i + 1]);
          if (hy < minH) minH = hy;
          if (hy > maxH) maxH = hy;
        }
        const deckY = Math.min(maxH, minH + 1.35) + 0.32;

        // Seat bamboo fence cleanly on outer coping edge of 1.95m pool deck (pulling to 1.15m where footpath passes closely)
        const outerRing = offsetPolygonFlat(pl.pts, 1.90);
        const tightRing = offsetPolygonFlat(pl.pts, 1.15);
        const fn = outerRing.length / 2;
        const safeRing = new Array(fn * 2);
        for (let i = 0; i < fn; i++) {
          const ox = outerRing[i * 2], oz = outerRing[i * 2 + 1];
          if (distToFootpath(ox, oz) < 2.25) {
            safeRing[i * 2] = tightRing[i * 2];
            safeRing[i * 2 + 1] = tightRing[i * 2 + 1];
          } else {
            safeRing[i * 2] = ox;
            safeRing[i * 2 + 1] = oz;
          }
        }

        for (let i = 0; i < fn; i++) {
          const j = (i + 1) % fn;
          const x0 = safeRing[i * 2], z0 = safeRing[i * 2 + 1];
          const x1 = safeRing[j * 2], z1 = safeRing[j * 2 + 1];
          const segLen = Math.hypot(x1 - x0, z1 - z0);
          if (segLen < 0.8) continue;
          // Leave clean entry gateway on the north-west edge facing lakeside_pavilion_north
          if (i === 0 && segLen >= 2.2) continue;
          const mx = 0.5 * (x0 + x1), mz = 0.5 * (z0 + z1);
          // Strictly omit any panel that would still clip inside footpath way/1172522387 clearance!
          if (distToFootpath(mx, mz) < 1.55) continue;

          const gy0 = terrain.getHeight(x0, z0);
          const gy1 = terrain.getHeight(x1, z1);
          const gyMid = terrain.getHeight(mx, mz);
          const panelBot = Math.min(deckY - 0.22, Math.min(gy0, gy1, gyMid) - 0.15);
          const panelTop = Math.max(deckY + 2.02, gyMid + 1.85);
          const panelH = Math.max(1.85, Math.min(3.4, panelTop - panelBot));
          const yaw = Math.atan2(-(z1 - z0), x1 - x0);

          const panel = new THREE.Mesh(makeTiledBox(segLen + 0.04, panelH, 0.14, 2.2, 2.1), mats.bambooFence);
          panel.position.set(mx, panelTop - panelH * 0.5, mz);
          panel.rotation.y = yaw;
          panel.castShadow = true;
          panel.receiveShadow = true;
          const postH = panelH + 0.22;
          const post = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, postH, 6), mats.darkTimber);
          post.position.set(x0, panelTop + 0.08 - postH * 0.5, z0);
          fenceGrp.add(panel, post);
        }
      }
      bespokeGroup.add(fenceGrp);
    }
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
      mats.stadiumLampGlow.emissiveIntensity = 0.85 + nightFactor * 2.6;
      if (mats.heroStadiumScoreboard && 'emissiveIntensity' in mats.heroStadiumScoreboard) {
        mats.heroStadiumScoreboard.emissiveIntensity = 0.35 + nightFactor * 0.95;
      }
    },
  };
}
