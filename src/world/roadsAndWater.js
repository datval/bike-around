import * as THREE from 'three';

function extractXYPts(rawPts) {
  if (!rawPts || rawPts.length === 0) return [];
  if (Array.isArray(rawPts[0])) {
    return rawPts.map((p) => [p[0], p[1], p.length > 2 ? p[2] : null]);
  }
  const out = [];
  for (let i = 0; i < rawPts.length; i += 2) {
    out.push([rawPts[i], rawPts[i + 1], null]);
  }
  return out;
}

function flatToVec2(flat) {
  const arr = [];
  for (let i = 0; i < flat.length; i += 2) {
    arr.push(new THREE.Vector2(flat[i], flat[i + 1]));
  }
  return arr;
}

function pts2DToFlat(pts) {
  const flat = [];
  for (let i = 0; i < pts.length; i++) {
    flat.push(pts[i][0], pts[i][1]);
  }
  return flat;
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

function distSqToFlatPolyEdges(px, pz, flat) {
  let minSq = Infinity;
  const n = flat.length / 2;
  for (let i = 0; i < n; i++) {
    const x0 = flat[i * 2];
    const z0 = flat[i * 2 + 1];
    const x1 = flat[((i + 1) % n) * 2];
    const z1 = flat[((i + 1) % n) * 2 + 1];
    const dx = x1 - x0;
    const dz = z1 - z0;
    const lenSq = dx * dx + dz * dz;
    let t = 0;
    if (lenSq > 1e-8) {
      t = THREE.MathUtils.clamp(((px - x0) * dx + (pz - z0) * dz) / lenSq, 0, 1);
    }
    const qx = x0 + dx * t;
    const qz = z0 + dz * t;
    const dSq = (px - qx) * (px - qx) + (pz - qz) * (pz - qz);
    if (dSq < minSq) minSq = dSq;
  }
  return minSq;
}

function isInsideOrNearPoly(px, pz, flat, pad = 0) {
  if (!flat || flat.length < 6) return false;
  if (pointInFlatPoly(px, pz, flat)) return true;
  if (pad > 0 && distSqToFlatPolyEdges(px, pz, flat) < pad * pad) return true;
  return false;
}

/**
 * 100% Conforming (T-junction-free) 2-pass red-green subdivision of 2D triangles.
 * Every edge exceeding `maxEdgeLen` is split consistently across BOTH adjacent triangles
 * sharing that edge (0, 1, 2, or 3 split edges per triangle), guaranteeing ZERO interior
 * T-junction cracks when draped onto curved 1:1 DEM terrain!
 */
function subdivideTriangles2D(vertices2D, triangles, maxEdgeLen = 18, maxIters = 6) {
  let tris = triangles;
  const verts = vertices2D.slice();
  const maxLenSq = maxEdgeLen * maxEdgeLen;

  for (let iter = 0; iter < maxIters; iter++) {
    const edgeMid = new Map();
    let splitAny = false;

    function markEdge(a, b) {
      const i = a < b ? a : b;
      const j = a < b ? b : a;
      const key = i * 1000003 + j;
      if (edgeMid.has(key)) return;
      const va = verts[i];
      const vb = verts[j];
      const dSq = (vb[0] - va[0]) ** 2 + (vb[1] - va[1]) ** 2;
      if (dSq > maxLenSq) {
        const mid = verts.length;
        verts.push([(va[0] + vb[0]) * 0.5, (va[1] + vb[1]) * 0.5]);
        edgeMid.set(key, mid);
        splitAny = true;
      }
    }

    function getMid(a, b) {
      const i = a < b ? a : b;
      const j = a < b ? b : a;
      return edgeMid.get(i * 1000003 + j);
    }

    // Pass 1: mark every edge longer than maxEdgeLen globally across all triangles
    for (let t = 0; t < tris.length; t++) {
      const [i0, i1, i2] = tris[t];
      markEdge(i0, i1);
      markEdge(i1, i2);
      markEdge(i2, i0);
    }
    if (!splitAny) break;

    // Pass 2: split every triangle conformingly according to its marked edges (0/1/2/3)
    const next = [];
    for (let t = 0; t < tris.length; t++) {
      const [i0, i1, i2] = tris[t];
      const m01 = getMid(i0, i1);
      const m12 = getMid(i1, i2);
      const m20 = getMid(i2, i0);
      const c01 = m01 !== undefined ? 1 : 0;
      const c12 = m12 !== undefined ? 1 : 0;
      const c20 = m20 !== undefined ? 1 : 0;
      const count = c01 + c12 + c20;

      if (count === 0) {
        next.push([i0, i1, i2]);
      } else if (count === 3) {
        // 1-to-4 conforming Loop/red split
        next.push([i0, m01, m20], [m01, i1, m12], [m20, m12, i2], [m01, m12, m20]);
      } else if (count === 1) {
        if (c01) next.push([i0, m01, i2], [m01, i1, i2]);
        else if (c12) next.push([i0, i1, m12], [i0, m12, i2]);
        else next.push([i0, i1, m20], [m20, i1, i2]);
      } else {
        // 2 split edges -> 1 corner tri + quad split along shorter diagonal
        let a, b, c, mab, mbc;
        if (c01 && c12) {
          a = i0; b = i1; c = i2; mab = m01; mbc = m12;
        } else if (c12 && c20) {
          a = i1; b = i2; c = i0; mab = m12; mbc = m20;
        } else {
          a = i2; b = i0; c = i1; mab = m20; mbc = m01;
        }
        next.push([mab, b, mbc]);
        const dA = (verts[a][0] - verts[mbc][0]) ** 2 + (verts[a][1] - verts[mbc][1]) ** 2;
        const dC = (verts[c][0] - verts[mab][0]) ** 2 + (verts[c][1] - verts[mab][1]) ** 2;
        if (dA <= dC) {
          next.push([a, mab, mbc], [a, mbc, c]);
        } else {
          next.push([a, mab, c], [mab, mbc, c]);
        }
      }
    }
    tris = next;
  }

  return { verts, tris };
}

// ============================================================================
// PHOTOREALISTIC WORLD-SPACE SURFACE SHADERS & MICRO-PROP TEXTURES
// ============================================================================

const NOISE_GLSL_HELPERS = /* glsl */ `
float rwHash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float rwNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(rwHash21(i + vec2(0.0, 0.0)), rwHash21(i + vec2(1.0, 0.0)), u.x),
    mix(rwHash21(i + vec2(0.0, 1.0)), rwHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
vec2 rwRot(vec2 p, float c, float s) {
  return vec2(p.x * c - p.y * s, p.x * s + p.y * c);
}
`;

function makeProceduralCanvas(w, h) {
  if (typeof document !== 'undefined' && document.createElement) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return [c, c.getContext('2d')];
  }
  return [null, null];
}

function makeManholeCoverTexture() {
  const [c, ctx] = makeProceduralCanvas(128, 128);
  if (!ctx) {
    const data = new Uint8Array([210, 214, 218, 255]);
    const dt = new THREE.DataTexture(data, 1, 1);
    dt.colorSpace = THREE.SRGBColorSpace;
    dt.needsUpdate = true;
    return dt;
  }
  ctx.fillStyle = '#c8ced4';
  ctx.fillRect(0, 0, 128, 128);

  // Subtle weathered cast-iron radial rings & waffle lugs (modulated by material color #2e3236)
  const cx = 64;
  const cy = 64;
  ctx.strokeStyle = '#5c6268';
  ctx.lineWidth = 4;
  for (const r of [58, 49, 36, 22]) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Radial ribs
  ctx.strokeStyle = '#eef2f6';
  ctx.lineWidth = 2;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * 23, cy + Math.sin(a) * 23);
    ctx.lineTo(cx + Math.cos(a) * 48, cy + Math.sin(a) * 48);
    ctx.stroke();
  }
  // Recessed waffle dimples & center pick-slots
  ctx.fillStyle = '#484e54';
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * 42, cy + Math.sin(a) * 42, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillRect(cx - 10, cy - 3, 20, 6);
  ctx.strokeStyle = '#f2f5f8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 55, 0, Math.PI * 2);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function makeStormDrainGrateTexture() {
  const [c, ctx] = makeProceduralCanvas(128, 128);
  if (!ctx) {
    const data = new Uint8Array([36, 40, 44, 255]);
    const dt = new THREE.DataTexture(data, 1, 1);
    dt.colorSpace = THREE.SRGBColorSpace;
    dt.needsUpdate = true;
    return dt;
  }
  // Weathered heavy cast-iron perimeter frame
  ctx.fillStyle = '#33383d';
  ctx.fillRect(0, 0, 128, 128);

  // Subtle gutter silt edge border
  ctx.strokeStyle = '#4c4940';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, 122, 122);

  // Inner cast-iron bezel
  ctx.strokeStyle = '#202327';
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 10, 108, 108);

  // Deep recessed drainage void
  ctx.fillStyle = '#090b0d';
  ctx.fillRect(14, 14, 100, 100);

  // Crisp cast-iron grate bars across the dark drainage channel
  const slots = 8;
  const barStep = 100 / slots;
  for (let i = 0; i < slots; i++) {
    const y = 14 + i * barStep + 2;
    ctx.fillStyle = '#383e44';
    ctx.fillRect(14, y, 100, 5.2);
    ctx.fillStyle = '#4e555c';
    ctx.fillRect(14, y, 100, 1.5);
  }
  // Central longitudinal stiffening spine
  ctx.fillStyle = '#343a40';
  ctx.fillRect(59, 12, 10, 104);
  ctx.fillStyle = '#4a5058';
  ctx.fillRect(60, 12, 3, 104);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Patches road/plaza asphalt MeshStandardMaterials via onBeforeCompile with:
 * - Explicit world-space position (works regardless of USE_ENVMAP)
 * - 3-scale rotated macro tonal variation (+/-11%) killing tile repetition
 * - Optional dual-scale rotated texture breakup for plain/plaza asphalt
 * - Ribbon-UV worn glossy wheel tracks, warmer gritty shoulders & darkened curb contact seam
 * - Subtle ridge-noise tar repair crack veins
 */
function patchRoadAsphaltShader(material, opts = {}) {
  const {
    useRibbonUV = false,
    dualMapBreakup = false,
    macroStrength = 0.11,
    wheelSheen = 0.14,
    curbDarken = 0.78,
    crackStrength = 0.34,
    tag = 'asph',
  } = opts;

  const cacheKey = `road-asphalt-v2-${tag}-${useRibbonUV ? 1 : 0}-${dualMapBreakup ? 1 : 0}-${Math.round(macroStrength * 100)}-${Math.round(wheelSheen * 100)}-${Math.round(curbDarken * 100)}-${Math.round(crackStrength * 100)}`;
  material.customProgramCacheKey = () => cacheKey;

  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWorldPos;
        ${useRibbonUV ? 'attribute float aRoadAcross;\nvarying float vRoadU;' : ''}`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 rwWp = vec4( transformed, 1.0 );
        #ifdef USE_BATCHING
          rwWp = batchingMatrix * rwWp;
        #endif
        #ifdef USE_INSTANCING
          rwWp = instanceMatrix * rwWp;
        #endif
        rwWp = modelMatrix * rwWp;
        vWorldPos = rwWp.xyz;
        ${useRibbonUV ? 'vRoadU = aRoadAcross;' : ''}`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWorldPos;
        ${useRibbonUV ? 'varying float vRoadU;' : ''}
        ${NOISE_GLSL_HELPERS}`
      )
      .replace(
        '#include <map_fragment>',
        `
        vec2 rwWpXZ = vWorldPos.xz;
        float rwN1 = rwNoise(rwRot(rwWpXZ * 0.045, 0.866, 0.500));
        float rwN2 = rwNoise(rwRot(rwWpXZ * 0.140 + vec2(17.3, -9.1), 0.540, -0.841));
        float rwN3 = rwNoise(rwRot(rwWpXZ * 0.420 + vec2(-31.7, 22.4), -0.654, 0.757));
        float rwFineGrit = rwNoise(rwRot(rwWpXZ * 2.600 + vec2(5.1, -13.7), 0.707, 0.707)) * 2.0 - 1.0;
        float rwMacro = (rwN1 * 0.50 + rwN2 * 0.32 + rwN3 * 0.18) * 2.0 - 1.0;

        #ifdef USE_MAP
          vec4 sampledDiffuseColor = texture2D( map, vMapUv );
          ${
            dualMapBreakup
              ? `vec2 rwMacroUv = rwRot(rwWpXZ * 0.039, 0.798, 0.602) + vec2(4.13, -2.71);
                 vec4 rwMacroSample = texture2D( map, rwMacroUv );
                 sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, rwMacroSample.rgb, mix(0.18, 0.38, rwN1));`
              : ''
          }
          #ifdef DECODE_VIDEO_TEXTURE
            sampledDiffuseColor = sRGBTransferEOTF( sampledDiffuseColor );
          #endif
          diffuseColor *= sampledDiffuseColor;
        #endif

        // 3-scale rotated world-space macro tonal variation (+/-11%) + subtle aggregate micro-grain
        diffuseColor.rgb *= (1.0 + rwMacro * ${macroStrength.toFixed(3)} + rwFineGrit * 0.032);
        diffuseColor.rgb *= mix(vec3(0.990, 0.993, 1.006), vec3(1.028, 1.012, 0.980), rwN1);

        // Short, localized, high-frequency hairline asphalt seams (zero swirling dark marble loops)
        vec2 rwCrackWarp = vec2(
          rwNoise(rwWpXZ * 0.72 + vec2(4.1, -6.3)),
          rwNoise(rwWpXZ * 0.72 + vec2(19.7, 11.4))
        ) * 0.48;
        float rwRidge1 = 1.0 - abs(rwNoise(rwRot(rwWpXZ * 0.55, 0.78, 0.625) + rwCrackWarp) * 2.0 - 1.0);
        float rwRidge2 = 1.0 - abs(rwNoise(rwRot(rwWpXZ * 0.92, -0.42, 0.907) + rwCrackWarp * 0.65 + vec2(11.2, 5.8)) * 2.0 - 1.0);
        float rwRidge = max(rwRidge1, rwRidge2 * 0.97);
        float rwCrackPatch = smoothstep(0.64, 0.86, rwN1) * smoothstep(0.55, 0.84, rwN3);
        float rwTarCrack = smoothstep(0.985, 0.997, rwRidge) * rwCrackPatch;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.74, rwTarCrack * ${crackStrength.toFixed(3)});

        float rwWheel = 0.0;
        float rwShoulder = 0.0;
        ${
          useRibbonUV
            ? `float rwDistC = abs(vRoadU - 0.5);
               float rwWheelDist = abs(rwDistC - (0.20 + (rwN2 - 0.5) * 0.024));
               rwWheel = exp(-rwWheelDist * rwWheelDist / (2.0 * 0.068 * 0.068));
               diffuseColor.rgb *= (1.0 - rwWheel * 0.055);
               rwShoulder = smoothstep(0.415, 0.485, rwDistC);
               diffuseColor.rgb = mix(
                 diffuseColor.rgb,
                 diffuseColor.rgb * vec3(1.06, 1.03, 0.95) * (0.94 + 0.10 * rwN3),
                 rwShoulder * 0.65
               );
               float rwCurbSeam = smoothstep(0.455, 0.498, rwDistC);
               diffuseColor.rgb *= mix(1.0, ${curbDarken.toFixed(3)}, rwCurbSeam);`
            : ''
        }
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
        roughnessFactor = clamp(
          roughnessFactor
            + rwMacro * 0.055
            - rwTarCrack * 0.14
            - rwWheel * ${wheelSheen.toFixed(3)}
            + rwShoulder * 0.08,
          0.34,
          0.98
        );
        `
      );
  };
}

/**
 * Merges static meshes sharing identical (material, renderOrder, castShadow, receiveShadow,
 * attribute layout) under `rootGroup` into single BufferGeometries to stay well inside the
 * draw-call budget while preserving 100% of world transforms, conforming topology, and InstancedMeshes.
 */
function mergeStaticMeshesByMaterial(rootGroup) {
  rootGroup.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(rootGroup.matrixWorld).invert();
  const buckets = new Map();

  rootGroup.traverse((obj) => {
    if (!obj.isMesh || obj.isInstancedMesh || !obj.geometry || !obj.material) return;
    const geo = obj.geometry;
    const posAttr = geo.attributes.position;
    if (!posAttr || posAttr.count === 0) return;

    const hasUv = !!geo.attributes.uv;
    const hasAcross = !!geo.attributes.aRoadAcross;
    const key = [
      obj.material.uuid,
      obj.renderOrder,
      obj.castShadow ? 1 : 0,
      obj.receiveShadow ? 1 : 0,
      hasUv ? 1 : 0,
      hasAcross ? 1 : 0,
    ].join('|');

    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(obj);
  });

  const relMat = new THREE.Matrix4();
  const normMat = new THREE.Matrix3();
  const tmpV = new THREE.Vector3();
  const tmpN = new THREE.Vector3();

  for (const list of buckets.values()) {
    if (list.length <= 1) continue;

    const template = list[0];
    const hasUv = !!template.geometry.attributes.uv;
    const hasAcross = !!template.geometry.attributes.aRoadAcross;

    let totalVerts = 0;
    let totalIdx = 0;
    for (let i = 0; i < list.length; i++) {
      const g = list[i].geometry;
      const vCount = g.attributes.position.count;
      totalVerts += vCount;
      totalIdx += g.index ? g.index.count : vCount;
    }

    const posOut = new Float32Array(totalVerts * 3);
    const normOut = new Float32Array(totalVerts * 3);
    const uvOut = hasUv ? new Float32Array(totalVerts * 2) : null;
    const acrossOut = hasAcross ? new Float32Array(totalVerts) : null;
    const idxOut = totalVerts > 65535 ? new Uint32Array(totalIdx) : new Uint16Array(totalIdx);

    let vCursor = 0;
    let iCursor = 0;

    for (let mIdx = 0; mIdx < list.length; mIdx++) {
      const mesh = list[mIdx];
      const geo = mesh.geometry;
      if (!geo.attributes.normal) geo.computeVertexNormals();
      const posA = geo.attributes.position;
      const normA = geo.attributes.normal;
      const uvA = geo.attributes.uv;
      const acrossA = geo.attributes.aRoadAcross;

      relMat.multiplyMatrices(invRoot, mesh.matrixWorld);
      normMat.getNormalMatrix(relMat);
      const vCount = posA.count;

      for (let v = 0; v < vCount; v++) {
        tmpV.fromBufferAttribute(posA, v).applyMatrix4(relMat);
        const o3 = (vCursor + v) * 3;
        posOut[o3] = tmpV.x;
        posOut[o3 + 1] = tmpV.y;
        posOut[o3 + 2] = tmpV.z;

        tmpN.fromBufferAttribute(normA, v).applyMatrix3(normMat);
        const nl = tmpN.length();
        if (nl > 1e-6) tmpN.divideScalar(nl);
        else tmpN.set(0, 1, 0);
        normOut[o3] = tmpN.x;
        normOut[o3 + 1] = tmpN.y;
        normOut[o3 + 2] = tmpN.z;

        if (uvOut && uvA) {
          const o2 = (vCursor + v) * 2;
          uvOut[o2] = uvA.getX(v);
          uvOut[o2 + 1] = uvA.getY(v);
        }
        if (acrossOut && acrossA) {
          acrossOut[vCursor + v] = acrossA.getX(v);
        }
      }

      if (geo.index) {
        const srcIdx = geo.index.array;
        for (let k = 0; k < srcIdx.length; k++) {
          idxOut[iCursor++] = srcIdx[k] + vCursor;
        }
      } else {
        for (let k = 0; k < vCount; k++) {
          idxOut[iCursor++] = vCursor + k;
        }
      }

      vCursor += vCount;
    }

    const mergedGeo = new THREE.BufferGeometry();
    mergedGeo.setAttribute('position', new THREE.BufferAttribute(posOut, 3));
    mergedGeo.setAttribute('normal', new THREE.BufferAttribute(normOut, 3));
    if (uvOut) mergedGeo.setAttribute('uv', new THREE.BufferAttribute(uvOut, 2));
    if (acrossOut) mergedGeo.setAttribute('aRoadAcross', new THREE.BufferAttribute(acrossOut, 1));
    mergedGeo.setIndex(new THREE.BufferAttribute(idxOut, 1));
    mergedGeo.computeBoundingSphere();

    const mergedMesh = new THREE.Mesh(mergedGeo, template.material);
    mergedMesh.name = template.name ? `${template.name}-merged` : 'roads-merged';
    mergedMesh.renderOrder = template.renderOrder;
    mergedMesh.castShadow = template.castShadow;
    mergedMesh.receiveShadow = template.receiveShadow;
    rootGroup.add(mergedMesh);

    for (let i = 0; i < list.length; i++) {
      const mesh = list[i];
      if (mesh.parent) mesh.parent.remove(mesh);
      mesh.geometry.dispose();
    }
  }
}

/**
 * Patches sidewalk, curb, forecourt concrete & paver materials with:
 * - World-space weathering/moss tonal modulation (+/-9%)
 * - fwidth-antialiased concrete slab expansion joints every 2.2m (or 1.0m kerbstone joints on curbs)
 * - Darkened curb-base splash strip & slab-to-curb contact grounding
 */
function patchSidewalkConcreteShader(material, opts = {}) {
  const {
    isCurb = false,
    isForecourt = false,
    isPaver = false,
    slabSpacingM = 2.2,
    uvAlongScale = 0.28,
    tag = 'sw',
  } = opts;

  const cacheKey = `sidewalk-concrete-v1-${tag}-${isCurb ? 1 : 0}-${isForecourt ? 1 : 0}-${isPaver ? 1 : 0}`;
  material.customProgramCacheKey = () => cacheKey;

  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWorldPos;
        varying vec2 vSurfUv;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 swWp = vec4( transformed, 1.0 );
        #ifdef USE_BATCHING
          swWp = batchingMatrix * swWp;
        #endif
        #ifdef USE_INSTANCING
          swWp = instanceMatrix * swWp;
        #endif
        swWp = modelMatrix * swWp;
        vWorldPos = swWp.xyz;
        vSurfUv = uv;`
      );

    let jointAndSplashGlsl = '';
    if (isCurb) {
      jointAndSplashGlsl = `
        // Darkened road-splash strip along lower vertical curb face (v in 0..0.38; top lip sits in 0.55..0.96)
        float swSplash = (1.0 - smoothstep(0.02, 0.38, vSurfUv.y)) * (0.78 + 0.22 * swN2);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.71, 0.69, 0.64), swSplash);
        // Precast concrete kerbstone vertical joints every 1.0m (vSurfUv.x = accumLen * 0.36)
        float swKerbCoord = vSurfUv.x / 0.36;
        float swKerbFw = max(fwidth(swKerbCoord), 0.0008);
        float swKerbDist = abs(fract(swKerbCoord + 0.5) - 0.5);
        swJointMask = (1.0 - smoothstep(0.012, 0.012 + swKerbFw * 1.4, swKerbDist)) * (1.0 - smoothstep(0.14, 0.36, swKerbFw));
        diffuseColor.rgb *= (1.0 - swJointMask * 0.24);
      `;
    } else if (isForecourt) {
      jointAndSplashGlsl = `
        // World-aligned 2.2m concrete forecourt slab expansion grid (uvScale = 0.22)
        vec2 swGridCoord = vSurfUv / ${(uvAlongScale * slabSpacingM).toFixed(4)};
        vec2 swGridFw = max(fwidth(swGridCoord), vec2(0.0008));
        vec2 swGridDist = abs(fract(swGridCoord + 0.5) - 0.5);
        vec2 swGridLines = (1.0 - smoothstep(vec2(0.005), vec2(0.005) + swGridFw * 1.35, swGridDist))
          * (1.0 - smoothstep(vec2(0.14), vec2(0.36), swGridFw));
        swJointMask = max(swGridLines.x, swGridLines.y);
        diffuseColor.rgb *= (1.0 - swJointMask * 0.20);
      `;
    } else if (!isPaver) {
      jointAndSplashGlsl = `
        // fwidth-antialiased concrete sidewalk expansion joints every 2.2m along slab (vSurfUv.y = accumLen * 0.28)
        float swSlabCoord = vSurfUv.y / ${(uvAlongScale * slabSpacingM).toFixed(4)};
        float swSlabFw = max(fwidth(swSlabCoord), 0.0008);
        float swSlabDist = abs(fract(swSlabCoord + 0.5) - 0.5);
        swJointMask = (1.0 - smoothstep(0.0055, 0.0055 + swSlabFw * 1.35, swSlabDist))
          * (1.0 - smoothstep(0.14, 0.36, swSlabFw));
        diffuseColor.rgb *= (1.0 - swJointMask * 0.24);
        // Darkened curb-lip inner contact seam & subtle damp gutter splash edge (vSurfUv.x = 0 at curb lip)
        float swCurbEdge = 1.0 - smoothstep(0.0, 0.085, vSurfUv.x);
        diffuseColor.rgb *= mix(1.0, 0.85, swCurbEdge);
      `;
    }

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWorldPos;
        varying vec2 vSurfUv;
        ${NOISE_GLSL_HELPERS}`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec2 swWpXZ = vWorldPos.xz;
        float swN1 = rwNoise(rwRot(swWpXZ * 0.075, 0.866, 0.500));
        float swN2 = rwNoise(rwRot(swWpXZ * 0.270 + vec2(12.4, -7.8), 0.540, -0.841));
        float swN3 = rwNoise(rwRot(swWpXZ * 0.920 + vec2(-5.2, 18.1), -0.654, 0.757));
        float swBlotch = (swN1 * 0.52 + swN2 * 0.33 + swN3 * 0.15) * 2.0 - 1.0;
        // +/-9% concrete weathering variation + subtle damp Colchis moss/olive dust mottling
        diffuseColor.rgb *= (1.0 + swBlotch * 0.09);
        float swMoss = smoothstep(0.58, 0.88, swN1 * 0.62 + swN2 * 0.38);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.91, 0.95, 0.85), swMoss * 0.42);
        float swJointMask = 0.0;
        ${jointAndSplashGlsl}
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
        roughnessFactor = clamp(roughnessFactor + swBlotch * 0.045 + swJointMask * 0.07, 0.52, 0.99);
        `
      );
  };
}

/**
 * Adds sun-baked tire-wear noise breakup to road paint markings & zebra crosswalks
 * so painted lines look authentically weathered into asphalt rather than neon chalk.
 */
function patchRoadPaintShader(material, tag = 'paint') {
  material.customProgramCacheKey = () => `road-paint-v1-${tag}`;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWorldPos;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 rpWp = modelMatrix * vec4( transformed, 1.0 );
        vWorldPos = rpWp.xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWorldPos;
        ${NOISE_GLSL_HELPERS}`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float rpN1 = rwNoise(vWorldPos.xz * 0.35);
        float rpN2 = rwNoise(rwRot(vWorldPos.xz * 1.45, 0.8, 0.6));
        float rpWear = rpN1 * 0.55 + rpN2 * 0.45;
        // Subtle sun-baked asphalt scuffing & wear breakup
        diffuseColor.rgb *= (0.86 + 0.17 * rpWear);
        float rpScuff = smoothstep(0.68, 0.92, rpN2) * smoothstep(0.45, 0.85, rpN1);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.58, rpScuff * 0.55);
        `
      );
  };
}

/**
 * Adds dual-scale rotated macro breakup to OSM park/forest/grass polygons so
 * Central Park lawns blend seamlessly with the Colchis terrain shader.
 */
function patchGrassAreaShader(material, tag = 'park') {
  material.customProgramCacheKey = () => `osm-grass-v1-${tag}`;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWorldPos;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 gaWp = modelMatrix * vec4( transformed, 1.0 );
        vWorldPos = gaWp.xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWorldPos;
        ${NOISE_GLSL_HELPERS}`
      )
      .replace(
        '#include <map_fragment>',
        `
        float gaN1 = rwNoise(vWorldPos.xz * 0.032);
        float gaN2 = rwNoise(rwRot(vWorldPos.xz * 0.13, 0.809, 0.588));
        #ifdef USE_MAP
          vec4 sampledDiffuseColor = texture2D( map, vMapUv );
          vec2 gaMacroUv = rwRot(vMapUv, 0.809, 0.588) * 0.21 + vec2(3.17, -1.93);
          vec4 gaMacroSample = texture2D( map, gaMacroUv );
          sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, gaMacroSample.rgb, mix(0.28, 0.52, gaN1));
          diffuseColor *= sampledDiffuseColor;
        #endif
        diffuseColor.rgb *= (0.90 + 0.20 * (gaN1 * 0.6 + gaN2 * 0.4));
        `
      );
  };
}

/**
 * Patches MeshPhysicalMaterial water with scrolling dual-layer wave ripples driven
 * by uWaterTime (with analytical wave fallback when water normal map is null) and
 * propagates perturbed ripples into clearcoatNormal for live shimmering Fresnel reflections!
 */
function patchWaterShader(material, waterUniforms, opts = {}) {
  const {
    tag = 'river',
    uvScale1 = 0.14,
    uvScale2 = 0.21,
    speed1X = 0.042,
    speed1Z = 0.026,
    speed2X = -0.031,
    speed2Z = 0.048,
    proceduralAmp = 0.14,
  } = opts;

  material.customProgramCacheKey = () => `fresnel-water-v1-${tag}`;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterTime = waterUniforms.uWaterTime;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWaterWorldPos;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 wtWp = modelMatrix * vec4( transformed, 1.0 );
        vWaterWorldPos = wtWp.xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWaterTime;
        varying vec3 vWaterWorldPos;
        ${NOISE_GLSL_HELPERS}`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float wtVar = rwNoise(vWaterWorldPos.xz * 0.08 + vec2(uWaterTime * 0.025, -uWaterTime * 0.018));
        diffuseColor.rgb *= (0.92 + 0.16 * wtVar);
        `
      )
      .replace(
        '#include <normal_fragment_maps>',
        `
        vec2 wtXZ = vWaterWorldPos.xz;
        #ifdef USE_NORMALMAP_TANGENTSPACE
          vec2 wtUv1 = wtXZ * ${uvScale1.toFixed(3)} + vec2(uWaterTime * ${speed1X.toFixed(4)}, uWaterTime * ${speed1Z.toFixed(4)});
          vec2 wtUv2 = rwRot(wtXZ * ${uvScale2.toFixed(3)}, 0.809, -0.588) + vec2(uWaterTime * ${speed2X.toFixed(4)}, uWaterTime * ${speed2Z.toFixed(4)});
          vec3 wtN1 = texture2D( normalMap, wtUv1 ).xyz * 2.0 - 1.0;
          vec3 wtN2 = texture2D( normalMap, wtUv2 ).xyz * 2.0 - 1.0;
          vec3 wtMapN = normalize(vec3((wtN1.xy + wtN2.xy) * normalScale, max(0.2, wtN1.z * wtN2.z)));
          normal = normalize( tbn * wtMapN );
        #else
          // Analytical dual-layer ripple fallback when textures.normals.water is absent
          float wA = wtXZ.x * 1.35 + wtXZ.y * 0.85 + uWaterTime * 1.45;
          float wB = wtXZ.x * -0.95 + wtXZ.y * 1.65 - uWaterTime * 1.15;
          float wC = wtXZ.x * 2.40 - wtXZ.y * 1.90 + uWaterTime * 2.10;
          vec3 wtWorldPerturb = vec3(
            (cos(wA) * 0.55 - cos(wB) * 0.45 + cos(wC) * 0.25) * ${proceduralAmp.toFixed(3)},
            0.0,
            (cos(wA) * 0.35 + cos(wB) * 0.65 - cos(wC) * 0.20) * ${proceduralAmp.toFixed(3)}
          );
          vec3 wtViewPerturb = mat3(viewMatrix) * wtWorldPerturb;
          normal = normalize( normal + wtViewPerturb );
        #endif
        `
      )
      .replace(
        '#include <clearcoat_normal_fragment_maps>',
        `#include <clearcoat_normal_fragment_maps>
        #ifdef USE_CLEARCOAT
          clearcoatNormal = normalize(mix(nonPerturbedNormal, normal, 0.85));
        #endif
        `
      );
  };
}

/**
 * Builds all real OpenStreetMap roads, unified seamless plain-asphalt junction plazas
 * (Miner Junction Plaza with exact June 2026 road markings, Shota Rustaveli Roundabout
 * + NE Approach Fan, Avaliani x Tsereteli Junction Pad), continuous raised concrete
 * pavements with crisp bevelled precast concrete curbs, paved commercial forecourts &
 * parking aprons, strictly-gated hillside stone embankments, exact OSM bridges
 * (including Small Suspension Bridge), Georgian red-and-white zebra crosswalks,
 * instanced cast-iron manholes & roadside storm-drain grates, animated Fresnel water
 * for Tskaltubostskali waterways, Cold Lake & ponds, pools, fountain basins, and
 * park/forest/pitch areas (with exact inner holes) draped 1:1 onto the real DEM terrain.
 */
export function buildRoadsAndWater(worldData, terrain, textures) {
  const root = new THREE.Group();
  root.name = 'roads-and-water';
  const baseElev = terrain.baseElev;
  const mf = worldData.microFeatures || {};

  // Elevation hierarchy (zero burial, zero z-fighting):
  //   park/forest: +0.05m | grass: +0.07m | stream: +0.09m | pitch: +0.14m
  //   parkPath: +0.17m | forecourts: +0.18..0.20m | local: +0.22m
  //   minerDriveway: +0.235m | plainAsphalt: +0.24m | primary: +0.25m
  //   junctionPlazas: +0.255m | paintedMarkings: +0.275m | crosswalks: +0.285m
  //   raised concrete sidewalks & curbs: max(edgeY + 0.16, terrain + 0.36) (~+0.40m)
  const buckets = {
    primary: { pos: [], uv: [], norm: [], idx: [], across: [], yOff: 0.25 },
    plainAsphalt: { pos: [], uv: [], norm: [], idx: [], across: [], yOff: 0.24 },
    local: { pos: [], uv: [], norm: [], idx: [], across: [], yOff: 0.22 },
    parkPath: { pos: [], uv: [], norm: [], idx: [], yOff: 0.17 },
    sidewalk: { pos: [], uv: [], norm: [], idx: [] },
    curb: { pos: [], uv: [], norm: [], idx: [] },
    embankment: { pos: [], uv: [], norm: [], idx: [] },
    plazaPaint: { pos: [], uv: [], norm: [], idx: [] },
    stream: { pos: [], uv: [], norm: [], idx: [], yOff: 0.09 },
    basinWall: { pos: [], uv: [], norm: [], idx: [] },
  };

  // Precompute building footprints for sidewalk clearance trimming
  const buildingPolys = [];
  const bldgByFacadeId = new Map();
  for (const b of worldData.buildings || []) {
    if (b.facadeId && !bldgByFacadeId.has(b.facadeId)) {
      bldgByFacadeId.set(b.facadeId, b);
    }
    if (!b.pts || b.pts.length < 6) continue;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < b.pts.length; i += 2) {
      const x = b.pts[i], z = b.pts[i + 1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    buildingPolys.push({ pts: b.pts, minX, maxX, minZ, maxZ });
  }

  function minDistToBuildings(x, z, searchR = 4.5) {
    let minD = searchR;
    for (let i = 0; i < buildingPolys.length; i++) {
      const bp = buildingPolys[i];
      if (x < bp.minX - minD || x > bp.maxX + minD || z < bp.minZ - minD || z > bp.maxZ + minD) continue;
      if (pointInFlatPoly(x, z, bp.pts)) return -1;
      const d = Math.sqrt(distSqToFlatPolyEdges(x, z, bp.pts));
      if (d < minD) minD = d;
    }
    return minD;
  }

  // =========================================================================
  // 0. CANONICAL SEAMLESS JUNCTION PLAZA POLYGONS (MINER, ROUNDABOUT, TSERETELI)
  // =========================================================================

  // A. Miner Hotel / Prometheus / Terracotta-Fin Unified Flat Asphalt Plaza
  //    Anchored to canonical OSM fence way/1181884134 + June 2026 SV-16/19/20.
  const minerNeCurbPts = [
    [205.0, 86.5],
    [189.0, 87.2],
    [174.0, 87.5],
    [166.5, 83.5],
    [164.5, 74.0],
    [162.2, 60.0],
    [159.2, 44.0],
    [155.9, 35.2],
    [152.6, 26.4], // exact curb 2.25m WSW in front of minerGate (154.8, 25.6)!
    [149.4, 17.8],
    [145.6, 12.6],
    [141.45, 8.18], // exact way/372721671 pts[2] NE curb edge
  ];

  const minerSouthCurbPts = [
    [205.8, 94.95], // exact way/205384986 South curb edge
    [195.0, 95.6],
    [183.0, 95.8],
    [173.0, 96.3],
    [164.0, 98.9],
    [156.2, 102.6],
    [149.2, 107.6],
    [142.8, 113.2],
    [138.01, 120.57], // exact way/240137991 pts[14] East curb edge
  ];

  // West boundary hugs Terracotta-Fin Hall's east stone plinth directly (no detached sidewalk!)
  // and wraps Terracotta-Fin's north parking pull-in apron cleanly to Avaliani SW curb.
  const minerWestEdgePts = [
    [134.23, 11.62], // exact way/372721671 pts[2] SW curb edge
    [135.2, 14.2],
    [132.8, 13.8],
    [127.0, 14.2],
    [124.0, 17.8], // Terracotta-Fin north parking apron (sv_20)
    [128.35, 19.1], // flush under Terracotta-Fin NE corner (128.51, 19.07)
    [127.35, 30.0],
    [126.3, 41.0],
    [125.25, 52.3], // flush under Terracotta-Fin SE corner (125.40, 52.31)
    [125.0, 56.0],
    [124.7, 72.0],
    [124.4, 88.0],
    [124.0, 102.0],
    [123.81, 114.37], // exact way/240137991 pts[14] West curb edge
  ];

  const minerPlazaPts = [
    ...minerNeCurbPts,
    ...minerWestEdgePts,
    ...minerSouthCurbPts.slice().reverse(),
  ];
  const minerPlazaFlat = pts2DToFlat(minerPlazaPts);

  // Dark-asphalt Sanatorium Miner Gatehouse entrance driveway connecting the Miner plaza
  // straight through the Twin-Arched Gatehouse (154.8, 25.6) into the Miner courtyard path!
  const minerDrivewayFlat = pts2DToFlat([
    [151.8, 29.8],
    [154.2, 23.0],
    [162.8, 19.3],
    [173.8, 14.0],
    [176.2, 18.8],
    [164.6, 25.2],
  ]);

  // B. Shota Rustaveli Roundabout + NE Approach Fan + SW Splitter Unified Plaza (with inner island hole)
  const rb = mf.roundabout || { x: 72.71, z: 252.01, innerRadius: 10.92, outerRadius: 22.19 };
  const rbCx = rb.x;
  const rbCz = rb.z;
  const rbInnerR = Math.max(6.5, (rb.innerRadius || 10.92) - 0.8);
  const rbOuterR = (rb.outerRadius || 22.19) + 1.2;

  const rbNorthPostCurbPts = [
    [56.92, 219.04], // exact way/100741293 NE edge
    [66.0, 221.2],
    [77.0, 221.5],
    [89.0, 218.8],
    [100.5, 213.5],
    [111.93, 207.95], // exact way/240137991 pts[0] West curb edge
  ];

  const rbSouthParkCurbPts = [
    [122.9, 260.52], // exact way/127168682 pts[0] South curb edge
    [112.0, 261.8],
    [101.0, 264.0],
    [91.5, 267.8],
  ];
  // Continue South-East curb cleanly around the South Park Gate arc (62 deg -> 104 deg, stops east of South Rustaveli)
  const rbSouthArcSteps = 12;
  for (let i = 0; i <= rbSouthArcSteps; i++) {
    const a = THREE.MathUtils.degToRad(62 + (104 - 62) * (i / rbSouthArcSteps));
    rbSouthParkCurbPts.push([rbCx + Math.cos(a) * rbOuterR, rbCz + Math.sin(a) * rbOuterR]);
  }

  // SE -> South circular arc (62 deg -> 108 deg), then sweep smoothly across the SW/West splitter
  // so zero trapped green triangles appear between 1109617850 / 1264780193 / 1241707584 / 1109617861 / 1109617858!
  const rbSeSouthArcPts = [];
  for (let i = 0; i <= 12; i++) {
    const a = THREE.MathUtils.degToRad(62 + (108 - 62) * (i / 12));
    rbSeSouthArcPts.push([rbCx + Math.cos(a) * rbOuterR, rbCz + Math.sin(a) * rbOuterR]);
  }

  const rbPlazaOuterPts = [
    ...rbSeSouthArcPts,
    [52.0, 281.5], // South Rustaveli 1109617850 south edge
    [38.5, 272.5], // Baratashvili / South Rustaveli splitter throat (42.42, 267.08)
    [40.5, 262.0], // West bypass 1109617861 / 1241707584
    [45.5, 248.0],
    [48.06, 223.66], // exact way/100741293 SW edge
    ...rbNorthPostCurbPts,
    [127.31, 209.77], // exact way/240137991 pts[0] East curb edge
    [127.6, 224.0], // Magnolia asphalt parking forecourt merge
    [127.6, 238.5],
    [127.2, 252.7], // exact way/127168682 North curb edge
    [126.5, 260.8], // exact way/127168682 South curb edge
    [122.9, 260.52],
    [112.0, 261.8],
    [101.0, 264.0],
    [91.5, 267.8],
  ];
  const rbPlazaFlat = pts2DToFlat(rbPlazaOuterPts);

  const rbInnerHolePts = [];
  const rbHoleSegs = 48;
  for (let i = 0; i < rbHoleSegs; i++) {
    const a = (i / rbHoleSegs) * Math.PI * 2;
    rbInnerHolePts.push([rbCx + Math.cos(a) * rbInnerR, rbCz + Math.sin(a) * rbInnerR]);
  }
  const rbInnerHoleFlat = pts2DToFlat(rbInnerHolePts);

  // C. Avaliani x Akaki Tsereteli 4-Way Junction Pad (-45.47, -114.13)
  const tsereteliPadFlat = pts2DToFlat([
    [-50.6, -123.5],
    [-40.5, -123.5],
    [-39.0, -118.5],
    [-34.0, -116.4],
    [-35.2, -108.4],
    [-39.5, -108.2],
    [-40.6, -103.5],
    [-50.6, -103.5],
    [-51.8, -111.5],
    [-56.5, -113.8],
    [-54.3, -120.5],
    [-51.2, -120.2],
  ]);

  // D. Imereti Square Y-Junction Pad (-137.85, -153.67) merging 263463993, 127168688, and 963872830 cleanly
  const imeretiJunctionPadFlat = pts2DToFlat([
    [-127.27, -153.1], // way/263463993 NE edge
    [-129.98, -160.76], // way/127168688 SE edge (bridges acute NE/SE corner cleanly)
    [-136.12, -164.12], // way/127168688 NW edge
    [-143.74, -158.61], // way/963872830 North edge
    [-145.52, -153.09], // way/963872830 South edge
    [-138.2, -150.1], // South junction shoulder
    [-129.93, -146.62], // way/263463993 SW edge
  ]);

  function isInsideMinerPlaza(x, z, pad = 0) {
    return isInsideOrNearPoly(x, z, minerPlazaFlat, pad);
  }

  function isInsideRoundaboutPlaza(x, z, pad = 0) {
    const dCenter = Math.hypot(x - rbCx, z - rbCz);
    if (dCenter < rbInnerR - pad) return false;
    return isInsideOrNearPoly(x, z, rbPlazaFlat, pad);
  }

  function isInsideTsereteliPad(x, z, pad = 0) {
    return isInsideOrNearPoly(x, z, tsereteliPadFlat, pad);
  }

  function isInsideImeretiPad(x, z, pad = 0) {
    return isInsideOrNearPoly(x, z, imeretiJunctionPadFlat, pad);
  }

  // Spatial segments + 2D grid hash for O(1) nearest-street lookup & intersection detection
  const roadSegments = [];
  const CELL_SIZE = 64;
  const gridMap = new Map();

  function addSegToGrid(segIdx, x0, z0, x1, z1) {
    const minCx = Math.floor(Math.min(x0, x1) / CELL_SIZE);
    const maxCx = Math.floor(Math.max(x0, x1) / CELL_SIZE);
    const minCz = Math.floor(Math.min(z0, z1) / CELL_SIZE);
    const maxCz = Math.floor(Math.max(z0, z1) / CELL_SIZE);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const key = `${cx},${cz}`;
        let list = gridMap.get(key);
        if (!list) {
          list = [];
          gridMap.set(key, list);
        }
        list.push(segIdx);
      }
    }
  }

  function densifyPolyline(pts, maxStep = 5.0) {
    const dense = [];
    let totalLen = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, z0] = pts[i];
      const [x1, z1] = pts[i + 1];
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 0.12) continue;
      const steps = Math.max(1, Math.ceil(len / maxStep));
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        dense.push([x0 + (x1 - x0) * t, z0 + (z1 - z0) * t]);
      }
      totalLen += len;
    }
    if (pts.length > 0) dense.push([pts[pts.length - 1][0], pts[pts.length - 1][1]]);
    return { dense, totalLen };
  }

  /**
   * Emits a single quad into a bucket with explicit vertices (a, b, c, d)
   * wound counter-clockwise when viewed from along `n`.
   */
  function pushQuad(bucket, a, b, c, d, n, uvA, uvB, uvC, uvD) {
    const v = bucket.pos.length / 3;
    bucket.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2]);
    bucket.norm.push(n[0], n[1], n[2], n[0], n[1], n[2], n[0], n[1], n[2], n[0], n[1], n[2]);
    bucket.uv.push(uvA[0], uvA[1], uvB[0], uvB[1], uvC[0], uvC[1], uvD[0], uvD[1]);
    bucket.idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
  }

  /**
   * Drapes a 3-vertex-wide (Left, Center, Right) road or stream ribbon smoothly onto
   * 1:1 terrain with <= 4.5m subdivision steps and optional world-space UVs so plain
   * unmarked asphalt ribbons match junction plazas pixel-for-pixel.
   */
  function pushRibbon(bucket, pts, halfWidth, yOff, vScale = 0.085, options = {}) {
    const { isBridge = false, maxStep = 4.5, worldSpaceUV = false, worldUVScale = 0.11 } = options;
    const { dense, totalLen } = densifyPolyline(pts, maxStep);
    if (dense.length < 2) return null;

    const baseVertex = bucket.pos.length / 3;
    let accumLen = 0;
    const leftEdgePts = [];
    const rightEdgePts = [];
    const leftNorms = [];
    const tangents = [];
    const tmpNormal = new THREE.Vector3();

    for (let i = 0; i < dense.length; i++) {
      const [x, z] = dense[i];
      if (i > 0) {
        accumLen += Math.hypot(x - dense[i - 1][0], z - dense[i - 1][1]);
      }

      let tx = 0;
      let tz = 0;
      if (i > 0) {
        const dx = x - dense[i - 1][0];
        const dz = z - dense[i - 1][1];
        const l = Math.hypot(dx, dz) || 1;
        tx += dx / l;
        tz += dz / l;
      }
      if (i < dense.length - 1) {
        const dx = dense[i + 1][0] - x;
        const dz = dense[i + 1][1] - z;
        const l = Math.hypot(dx, dz) || 1;
        tx += dx / l;
        tz += dz / l;
      }
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;

      const nx = -tz;
      const nz = tx;

      const lx = x + nx * halfWidth;
      const lz = z + nz * halfWidth;
      const rx = x - nx * halfWidth;
      const rz = z - nz * halfWidth;

      const hL = terrain.getHeight(lx, lz);
      const hC = terrain.getHeight(x, z);
      const hR = terrain.getHeight(rx, rz);

      const bridgeArch = isBridge && totalLen > 1 ? Math.sin(Math.min(1, accumLen / totalLen) * Math.PI) * 0.38 : 0;

      const baseC = hC + yOff + bridgeArch;
      const yL = Math.max(hL + yOff, baseC - 0.34) + bridgeArch;
      const yR = Math.max(hR + yOff, baseC - 0.34) + bridgeArch;
      const yC = Math.max(baseC, (yL + yR) * 0.5 + 0.015);

      terrain.getNormal(x, z, tmpNormal);

      bucket.pos.push(lx, yL, lz, x, yC, z, rx, yR, rz);
      bucket.norm.push(
        tmpNormal.x, tmpNormal.y, tmpNormal.z,
        tmpNormal.x, tmpNormal.y, tmpNormal.z,
        tmpNormal.x, tmpNormal.y, tmpNormal.z
      );

      if (worldSpaceUV) {
        bucket.uv.push(
          lx * worldUVScale, lz * worldUVScale,
          x * worldUVScale, z * worldUVScale,
          rx * worldUVScale, rz * worldUVScale
        );
      } else {
        const vCoord = accumLen * vScale;
        bucket.uv.push(0, vCoord, 0.5, vCoord, 1, vCoord);
      }
      if (bucket.across) {
        bucket.across.push(0, 0.5, 1);
      }

      leftEdgePts.push({ x: lx, y: yL, z: lz, groundY: hL, accumLen });
      rightEdgePts.push({ x: rx, y: yR, z: rz, groundY: hR, accumLen });
      leftNorms.push([nx, nz]);
      tangents.push([tx, tz]);

      if (i > 0) {
        const p = baseVertex + (i - 1) * 3;
        const c = baseVertex + i * 3;
        // Verified +Y upward winding: (c - p) x (p+1 - p) = (+T) x (-L) = +Y
        bucket.idx.push(
          p, c, p + 1,
          p + 1, c, c + 1,
          p + 1, c + 1, p + 2,
          p + 2, c + 1, c + 2
        );
      }
    }

    return { leftEdgePts, rightEdgePts, leftNorms, tangents };
  }

  /**
   * Emits a crisp thin flat painted road marking strip (+Y upward winding) onto buckets.plazaPaint.
   */
  function pushPaintedLine(pts, lineWidth = 0.22, closed = false, yOff = 0.275, maxStep = 2.0) {
    const raw = closed ? [...pts, pts[0]] : pts;
    const { dense } = densifyPolyline(raw, maxStep);
    if (dense.length < 2) return;

    const halfW = lineWidth * 0.5;
    const bucket = buckets.plazaPaint;
    const baseV = bucket.pos.length / 3;
    const nPts = dense.length;
    let accum = 0;

    for (let i = 0; i < nPts; i++) {
      const [x, z] = dense[i];
      if (i > 0) accum += Math.hypot(x - dense[i - 1][0], z - dense[i - 1][1]);

      let tx = 0;
      let tz = 0;
      const prevIdx = i > 0 ? i - 1 : closed ? nPts - 2 : -1;
      const nextIdx = i < nPts - 1 ? i + 1 : closed ? 1 : -1;
      if (prevIdx >= 0) {
        const dx = x - dense[prevIdx][0];
        const dz = z - dense[prevIdx][1];
        const l = Math.hypot(dx, dz) || 1;
        tx += dx / l;
        tz += dz / l;
      }
      if (nextIdx >= 0) {
        const dx = dense[nextIdx][0] - x;
        const dz = dense[nextIdx][1] - z;
        const l = Math.hypot(dx, dz) || 1;
        tx += dx / l;
        tz += dz / l;
      }
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      const nx = -tz;
      const nz = tx;

      const lx = x + nx * halfW;
      const lz = z + nz * halfW;
      const rx = x - nx * halfW;
      const rz = z - nz * halfW;

      const yL = terrain.getHeight(lx, lz) + yOff;
      const yR = terrain.getHeight(rx, rz) + yOff;

      bucket.pos.push(lx, yL, lz, rx, yR, rz);
      bucket.norm.push(0, 1, 0, 0, 1, 0);
      bucket.uv.push(0, accum * 0.5, 1, accum * 0.5);

      if (i > 0) {
        const p = baseV + (i - 1) * 2;
        const c = baseV + i * 2;
        // Verified +Y upward winding: (c - p) x (p+1 - p) = (+T) x (-L) = +Y
        bucket.idx.push(p, c, p + 1, p + 1, c, c + 1);
      }
    }
  }

  // =========================================================================
  // 1. PROCESS ALL REAL OSM ROADS & EXACT OSM BRIDGES (PASS 1)
  // =========================================================================
  const bridgesGroup = new THREE.Group();
  bridgesGroup.name = 'osm-bridges';
  const railingMat = new THREE.MeshStandardMaterial({ color: '#d8d0be', roughness: 0.72 });
  const abutmentMat = new THREE.MeshStandardMaterial({ color: '#787266', roughness: 0.88 });
  const suspTowerMat = new THREE.MeshStandardMaterial({ color: '#e8e4da', roughness: 0.5, metalness: 0.25 });
  const suspCableMat = new THREE.MeshStandardMaterial({ color: '#39434a', roughness: 0.4, metalness: 0.75 });
  const suspDeckMat = new THREE.MeshStandardMaterial({ color: '#826447', roughness: 0.88 });

  function buildSuspensionBridge(pts, widthM) {
    const p0 = pts[0];
    const p1 = pts[pts.length - 1];
    const dx = p1[0] - p0[0];
    const dz = p1[1] - p0[1];
    const span = Math.hypot(dx, dz);
    if (span < 3) return;

    const mx = (p0[0] + p1[0]) * 0.5;
    const mz = (p0[1] + p1[1]) * 0.5;
    const y0 = terrain.getHeight(p0[0], p0[1]) + 0.35;
    const y1 = terrain.getHeight(p1[0], p1[1]) + 0.35;
    const my = (y0 + y1) * 0.5;
    const ang = Math.atan2(dx, dz);
    const pitch = -Math.atan2(y1 - y0, span);

    const g = new THREE.Group();
    g.name = 'small-suspension-bridge';
    g.position.set(mx, my, mz);
    g.rotation.y = ang;

    const halfW = Math.max(1.5, Math.min(2.3, widthM * 0.45));
    const halfSpan = span * 0.5;
    const towerH = 4.6;

    const deck = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2, 0.26, span + 0.8), suspDeckMat);
    deck.position.y = 0.14;
    deck.rotation.x = pitch;
    deck.castShadow = true;
    deck.receiveShadow = true;
    g.add(deck);

    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, span), suspTowerMat);
      rail.position.set(side * halfW, 1.15, 0);
      rail.rotation.x = pitch;
      g.add(rail);
    }

    for (const end of [-1, 1]) {
      const tz = end * halfSpan * 0.92;
      const endY = (end === 1 ? y1 : y0) - my;
      for (const side of [-1, 1]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, towerH, 8), suspTowerMat);
        post.position.set(side * halfW, endY + towerH * 0.5, tz);
        post.castShadow = true;
        g.add(post);

        const pier = new THREE.Mesh(new THREE.BoxGeometry(0.7, 2.4, 0.9), abutmentMat);
        pier.position.set(side * halfW, endY - 1.1, tz);
        g.add(pier);
      }
      const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + 0.4, 0.24, 0.24), suspTowerMat);
      crossBeam.position.set(0, endY + towerH - 0.15, tz);
      crossBeam.castShadow = true;
      g.add(crossBeam);
    }

    const segs = 12;
    const zStart = -halfSpan * 0.92;
    const zEnd = halfSpan * 0.92;
    for (const side of [-1, 1]) {
      const xPos = side * halfW;
      const curvePts = [];
      for (let s = 0; s <= segs; s++) {
        const t = s / segs;
        const zLoc = zStart + (zEnd - zStart) * t;
        const deckY = THREE.MathUtils.lerp(y0 - my, y1 - my, t) + 0.25;
        const sag = 4 * t * (1 - t);
        const cableY = deckY + towerH - 0.2 - sag * (towerH - 1.45);
        curvePts.push(new THREE.Vector3(xPos, cableY, zLoc));

        if (s > 0 && s < segs) {
          const rodH = Math.max(0.4, cableY - deckY);
          const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, rodH, 5), suspCableMat);
          rod.position.set(xPos, deckY + rodH * 0.5, zLoc);
          g.add(rod);
        }
      }
      const curve = new THREE.CatmullRomCurve3(curvePts);
      const cableGeo = new THREE.TubeGeometry(curve, 16, 0.055, 6, false);
      const cableMesh = new THREE.Mesh(cableGeo, suspCableMat);
      g.add(cableMesh);
    }

    bridgesGroup.add(g);
  }

  // Overlapping OSM ways replaced by the single seamless Miner Junction Plaza (still kept in roadSegments!)
  const MINER_PLAZA_SKIP_IDS = new Set([
    635509668, 635509669, 1214048917, 1214048918, 1281840816, 1281840818,
    1281840819, 1264111189, 1264111190, 1264111191, 1281840817, 1281840820,
  ]);

  // Overlapping OSM ways replaced by the single seamless Rustaveli Roundabout + NE Fan + SW Splitter Plaza (still kept in roadSegments!)
  const RB_PLAZA_SKIP_IDS = new Set([
    240137995, 1109617856, 1109617860, 1109617853, 1109617855,
    100743491, 1241868775, 1241868776, 1241709652, 240137994,
    1109617857, 1109617858, 1109617861, 1241707584, 1264780193,
  ]);

  // ONLY true two-way major highways receive subtle faded center-dash asphaltPrimary!
  // All of Lado Avaliani, Rustaveli Magnolia->Miner, one-ways, links, and roundabouts use seamless unmarked asphaltPlain.
  const PRIMARY_HIGHWAY_IDS = new Set([
    100741293, // Akaki Tsereteli Street (South)
    100739452, // Akaki Tsereteli Street (North)
    100738185, // Akaki Tsereteli Street (North ext)
    635509671, // South Rustaveli St highway
    205384986, // East Shota Rustaveli St (east of x=205)
    263463996, // 26 Maisi St
    1279578993, // Niko Lortkipanidze St
  ]);

  const sidewalkCandidates = [];
  const embankmentCandidates = [];

  for (let rIdx = 0; rIdx < (worldData.roads || []).length; rIdx++) {
    const r = worldData.roads[rIdx];
    const numId = Number(r.id);
    const pts = extractXYPts(r.pts);
    if (pts.length < 2) continue;

    const isRustaveliEastMagnolia = numId === 127168682;
    const isSkipPlazaWay = MINER_PLAZA_SKIP_IDS.has(numId) || RB_PLAZA_SKIP_IDS.has(numId);
    const nameLow = (r.nameEn || '').toLowerCase();
    const isAvaliani = nameLow.includes('avaliani');
    const isParkPath =
      r.hw === 'footway' ||
      r.hw === 'path' ||
      r.hw === 'pedestrian' ||
      r.hw === 'steps' ||
      r.hw === 'cycleway';

    let bucketKey = 'plainAsphalt';
    if (isParkPath) {
      bucketKey = 'parkPath';
    } else if (isRustaveliEastMagnolia) {
      bucketKey = 'plainAsphalt';
    } else if (PRIMARY_HIGHWAY_IDS.has(numId) && !r.oneway) {
      bucketKey = 'primary';
    } else if (r.hw === 'service' || r.hw === 'track') {
      bucketKey = 'local';
    } else {
      bucketKey = 'plainAsphalt';
    }

    let widthM =
      r.widthM ||
      (bucketKey === 'primary' ? 10.0 : bucketKey === 'parkPath' ? 2.8 : bucketKey === 'local' ? 4.5 : 7.5);
    if (isRustaveliEastMagnolia) {
      widthM = 8.2;
    }

    // ALWAYS register EVERY real OSM road in roadSegments + gridMap for 100% OSM-accurate bike/HUD/minimap lookup!
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, z0] = pts[i];
      const [x1, z1] = pts[i + 1];
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 0.35) continue;
      const segIdx = roadSegments.length;
      roadSegments.push({
        roadId: numId,
        rIdx,
        x0,
        z0,
        x1,
        z1,
        dx: (x1 - x0) / len,
        dz: (z1 - z0) / len,
        len,
        hw: isRustaveliEastMagnolia ? 'secondary' : r.hw,
        oneway: !!r.oneway,
        widthM,
        bucketKey,
        isSkipPlazaWay,
        bridge: !!r.bridge,
        nameEn: isRustaveliEastMagnolia ? 'Shota Rustaveli Street' : r.nameEn || '',
        nameKa: isRustaveliEastMagnolia ? 'შოთა რუსთაველის ქუჩა' : r.nameKa || '',
      });
      addSegToGrid(segIdx, x0, z0, x1, z1);
    }

    // Skip emitting individual spaghetti ribbons/embankments/sidewalks for unified Miner & Roundabout plaza ways
    if (isSkipPlazaWay) continue;

    // Trim ONLY the visual ribbon overlap cleanly where incoming corridors meet the unified Miner Plaza
    let renderPts = pts;
    if (numId === 240137991 && pts.length > 16) {
      // End 1 segment past pts[14]=(130.91, 117.47) cleanly tucked under Miner Plaza South seam
      renderPts = pts.slice(0, 16);
    } else if (numId === 372721671 && pts.length > 3) {
      // Start at pts[1]=(139.80, 15.20) cleanly tucked under Miner Plaza North seam
      renderPts = pts.slice(1);
    } else if (numId === 100743629) {
      // Stop service lane cleanly at Miner Plaza West edge (x <= 125.5)
      const trimmed = pts.filter((p) => p[0] <= 125.5);
      if (trimmed.length < 2) continue;
      renderPts = trimmed;
    }

    const b = buckets[bucketKey];
    const ribbonInfo = pushRibbon(b, renderPts, widthM * 0.5, b.yOff, bucketKey === 'parkPath' ? 0.26 : 0.09, {
      isBridge: !!r.bridge,
      maxStep: 4.5,
      worldSpaceUV: bucketKey === 'plainAsphalt' || bucketKey === 'local',
      worldUVScale: 0.11,
    });

    if (ribbonInfo && (bucketKey !== 'parkPath' || !!r.bridge)) {
      embankmentCandidates.push({
        roadId: numId,
        rIdx,
        isBridge: !!r.bridge,
        ribbonInfo,
      });
    }

    // Continuous raised pavements on ALL major & collector two-way streets + Avaliani + Rustaveli + 127168682!
    const isSidewalkCorridor =
      !isParkPath &&
      !r.bridge &&
      !r.oneway &&
      (bucketKey === 'primary' ||
        isRustaveliEastMagnolia ||
        isAvaliani ||
        r.hw === 'secondary' ||
        r.hw === 'tertiary' ||
        nameLow.includes('rustaveli') ||
        nameLow.includes('imereti square'));

    if (ribbonInfo && isSidewalkCorridor) {
      let targetSwWidth = 2.25;
      if (numId === 100741351 || numId === 963872830) {
        targetSwWidth = 1.95; // West Avaliani residential flush to fences at off=5.05m
      } else if (isAvaliani && r.hw === 'service') {
        targetSwWidth = 1.75;
      } else if (isAvaliani) {
        targetSwWidth = 2.25; // halfW(4.0) + curbLip(0.18) + 2.17m = 6.35m, flush to walls at 6.55m!
      } else if (isRustaveliEastMagnolia) {
        targetSwWidth = 2.2;
      } else if (bucketKey === 'primary') {
        targetSwWidth = 2.3;
      }
      sidewalkCandidates.push({
        roadId: numId,
        rIdx,
        nameLow,
        bucketKey,
        widthM,
        targetSwWidth,
        ribbonInfo,
      });
    }

    if (r.bridge) {
      if (r.bridgeType === 'suspension') {
        buildSuspensionBridge(pts, widthM);
      } else {
        const halfW = widthM * 0.52;
        for (let i = 0; i < pts.length - 1; i++) {
          const [x0, z0] = pts[i];
          const [x1, z1] = pts[i + 1];
          const len = Math.hypot(x1 - x0, z1 - z0);
          if (len < 1.2) continue;
          const mx = (x0 + x1) * 0.5;
          const mz = (z0 + z1) * 0.5;
          const y0 = terrain.getHeight(x0, z0) + b.yOff + 0.25;
          const y1 = terrain.getHeight(x1, z1) + b.yOff + 0.25;
          const my = (y0 + y1) * 0.5;
          const ang = Math.atan2(x1 - x0, z1 - z0);
          const pitch = -Math.atan2(y1 - y0, len);
          const nx = -(z1 - z0) / len;
          const nz = (x1 - x0) / len;

          for (const side of [-1, 1]) {
            const wall = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.92, len + 0.35), railingMat);
            wall.position.set(mx + nx * halfW * side, my + 0.45, mz + nz * halfW * side);
            wall.rotation.order = 'YXZ';
            wall.rotation.y = ang;
            wall.rotation.x = pitch;
            wall.castShadow = true;
            wall.receiveShadow = true;
            bridgesGroup.add(wall);
          }
        }
      }
    }
  }
  root.add(bridgesGroup);

  // =========================================================================
  // 1b. MINER JUNCTION PLAZA JUNE-2026 PAINTED WHITE ROAD MARKINGS
  //     (Exact match to final_step_20.png, sv_16, sv_19, sv_20 — NO raised island!)
  // =========================================================================
  // 1. Thin painted white mini-roundabout circle (r = 5.6m, stroke 0.22m) flat on asphalt at (148.5, 78.0)
  const miniRbPts = [];
  const miniRbSegs = 48;
  for (let i = 0; i < miniRbSegs; i++) {
    const a = (i / miniRbSegs) * Math.PI * 2;
    miniRbPts.push([148.5 + Math.cos(a) * 5.6, 78.0 + Math.sin(a) * 5.6]);
  }
  pushPaintedLine(miniRbPts, 0.22, true, 0.295, 1.5);

  // 2. Thin painted white D-/wedge channelizing outline in the junction throat (exact final_step_20.png match!):
  //    Straight EAST diagonal (147.0, 49.0) -> (155.0, 68.0), straight SOUTH base (155.0, 68.0) -> (144.0, 68.0),
  //    and smooth convex WEST curved arc bowing gently west back to (147.0, 49.0), plain asphalt inside!
  const wedgePts = [
    [147.0, 49.0],
    [151.0, 58.5],
    [155.0, 68.0],
    [149.5, 68.0],
    [144.0, 68.0],
  ];
  const westArcSteps = 12;
  for (let i = 1; i < westArcSteps; i++) {
    const t = i / westArcSteps;
    const omt = 1 - t;
    // Smooth quadratic Bezier along WEST edge bowing slightly west through (143.0, 57.5)
    const x = omt * omt * 144.0 + 2 * omt * t * 143.0 + t * t * 147.0;
    const z = omt * omt * 68.0 + 2 * omt * t * 57.5 + t * t * 49.0;
    wedgePts.push([x, z]);
  }
  pushPaintedLine(wedgePts, 0.22, true, 0.295, 1.6);

  // 3. Thin painted white acute V-gore separating the Terracotta-Fin pull-off apron from the main lane:
  //    Two crisp straight legs meeting at razor-sharp apex (137.0, 25.5), opening SE to (134.5, 53.0) & (140.5, 52.0)!
  pushPaintedLine(
    [
      [137.0, 25.5],
      [134.5, 53.0],
    ],
    0.18,
    false,
    0.295,
    1.8
  );
  pushPaintedLine(
    [
      [137.0, 25.5],
      [140.5, 52.0],
    ],
    0.18,
    false,
    0.295,
    1.8
  );

  // =========================================================================
  // 1c. CONTINUOUS RAISED CONCRETE PAVEMENTS & CRISP PRECAST CURBS (PASS 2)
  //     (ZERO black gutters! Always proud above asphalt & forecourts!)
  // =========================================================================
  function isInsideCrossingRoad(x, z, selfRIdx, tx, tz) {
    // Explicit junction plazas draw their own continuous outer curbs & pavements
    if (isInsideMinerPlaza(x, z, 0.0)) return true;
    if (isInsideRoundaboutPlaza(x, z, 0.0)) return true;
    if (isInsideTsereteliPad(x, z, 0.0)) return true;
    if (isInsideImeretiPad(x, z, 0.0)) return true;

    const gcx = Math.floor(x / CELL_SIZE);
    const gcz = Math.floor(z / CELL_SIZE);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = gridMap.get(`${gcx + dx},${gcz + dz}`);
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          const s = roadSegments[list[k]];
          if (
            s.rIdx === selfRIdx ||
            s.isSkipPlazaWay ||
            s.hw === 'service' ||
            s.hw === 'track' ||
            s.bucketKey === 'parkPath'
          ) {
            continue;
          }
          // Ignore parallel lanes — only break sidewalks at genuinely CROSSING streets!
          if (Math.abs(tx * s.dx + tz * s.dz) >= 0.78) continue;

          const vx = x - s.x0;
          const vz = z - s.z0;
          const proj = THREE.MathUtils.clamp(vx * s.dx + vz * s.dz, 0, s.len);
          const px = s.x0 + s.dx * proj;
          const pz = s.z0 + s.dz * proj;
          const clear = (s.widthM || 6.0) * 0.48;
          if ((x - px) * (x - px) + (z - pz) * (z - pz) < clear * clear) return true;
        }
      }
    }
    return false;
  }

  function isPointInAnyDrivableRoad(x, z, selfRIdx = -1, pad = 0.0) {
    if (isInsideMinerPlaza(x, z, pad)) return true;
    if (isInsideRoundaboutPlaza(x, z, pad)) return true;
    if (isInsideTsereteliPad(x, z, pad)) return true;
    if (isInsideImeretiPad(x, z, pad)) return true;

    const gcx = Math.floor(x / CELL_SIZE);
    const gcz = Math.floor(z / CELL_SIZE);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = gridMap.get(`${gcx + dx},${gcz + dz}`);
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          const s = roadSegments[list[k]];
          if (s.rIdx === selfRIdx || s.bucketKey === 'parkPath' || s.isSkipPlazaWay) continue;
          const vx = x - s.x0;
          const vz = z - s.z0;
          const proj = THREE.MathUtils.clamp(vx * s.dx + vz * s.dz, 0, s.len);
          const px = s.x0 + s.dx * proj;
          const pz = s.z0 + s.dz * proj;
          const clear = (s.widthM || 6.0) * 0.5 + pad;
          if ((x - px) * (x - px) + (z - pz) * (z - pz) < clear * clear) return true;
        }
      }
    }
    return false;
  }

  const curbBaseInset = 0.04; // tucks 4cm into road edge so zero hairline grass crack
  const curbBatter = 0.04; // slight realistic 4cm curb batter from base to top inner edge
  const curbLipW = 0.18; // crisp 18cm precast concrete curb top lip
  const curbRise = 0.16; // unmistakable +16cm vertical concrete curb face

  /**
   * Emits ONE crisp segment of vertical concrete curb riser + 18cm bevelled curb top lip
   * + wide raised concrete sidewalk walking slab + clean concrete hillside drop edge.
   * All upward faces have strictly verified +Y > 0 triangle winding.
   */
  function emitCurbAndSidewalkSegment(
    p0,
    p1,
    n0x,
    n0z,
    n1x,
    n1z,
    side,
    totalSwWidth,
    selfRIdx = -1
  ) {
    const mnx = (n0x + n1x) * 0.5;
    const mnz = (n0z + n1z) * 0.5;
    const mLen = Math.hypot(mnx, mnz) || 1;
    const unx = mnx / mLen;
    const unz = mnz / mLen;

    const v0 = p0.accumLen * 0.36;
    const v1 = p1.accumLen * 0.36;

    // 1. Vertical concrete curb face (rises directly at road edge, ZERO black gutter!)
    const c0BotX = p0.x - n0x * curbBaseInset;
    const c0BotZ = p0.z - n0z * curbBaseInset;
    const c1BotX = p1.x - n1x * curbBaseInset;
    const c1BotZ = p1.z - n1z * curbBaseInset;

    const c0InX = p0.x + n0x * curbBatter;
    const c0InZ = p0.z + n0z * curbBatter;
    const c1InX = p1.x + n1x * curbBatter;
    const c1InZ = p1.z + n1z * curbBatter;

    const y0Top = Math.max(p0.y + curbRise, terrain.getHeight(c0InX, c0InZ) + 0.36);
    const y1Top = Math.max(p1.y + curbRise, terrain.getHeight(c1InX, c1InZ) + 0.36);

    const c0Bot = [c0BotX, p0.y - 0.05, c0BotZ];
    const c1Bot = [c1BotX, p1.y - 0.05, c1BotZ];
    const c0In = [c0InX, y0Top, c0InZ];
    const c1In = [c1InX, y1Top, c1InZ];

    const faceN = [-unx, 0.2, -unz];
    const fl = Math.hypot(faceN[0], faceN[1], faceN[2]) || 1;
    faceN[0] /= fl;
    faceN[1] /= fl;
    faceN[2] /= fl;

    if (side === 1) {
      pushQuad(buckets.curb, c0Bot, c0In, c1In, c1Bot, faceN, [v0, 0], [v0, 1], [v1, 1], [v1, 0]);
    } else {
      pushQuad(buckets.curb, c0In, c0Bot, c1Bot, c1In, faceN, [v0, 1], [v0, 0], [v1, 0], [v1, 1]);
    }

    // 2. Crisp 0.18m bevelled precast concrete curb top lip
    const lipOutOff = curbBatter + curbLipW;
    const c0LipX = p0.x + n0x * lipOutOff;
    const c0LipZ = p0.z + n0z * lipOutOff;
    const c1LipX = p1.x + n1x * lipOutOff;
    const c1LipZ = p1.z + n1z * lipOutOff;
    const y0Lip = Math.max(y0Top, terrain.getHeight(c0LipX, c0LipZ) + 0.36);
    const y1Lip = Math.max(y1Top, terrain.getHeight(c1LipX, c1LipZ) + 0.36);
    const c0Lip = [c0LipX, y0Lip, c0LipZ];
    const c1Lip = [c1LipX, y1Lip, c1LipZ];

    // Verified +Y upward winding (v in 0.55..0.96 keeps top lip cleanly above bottom 12% soil band)
    if (side === 1) {
      pushQuad(buckets.curb, c0Lip, c1Lip, c1In, c0In, [0, 1, 0], [v0, 0.96], [v1, 0.96], [v1, 0.55], [v0, 0.55]);
    } else {
      pushQuad(buckets.curb, c0In, c1In, c1Lip, c0Lip, [0, 1, 0], [v0, 0.55], [v1, 0.55], [v1, 0.96], [v0, 0.96]);
    }

    // 3. Wide raised weathered concrete sidewalk walking slab (unmistakably proud above road & forecourts!)
    const slabOuterOff = Math.max(lipOutOff + 0.72, totalSwWidth);
    const s0OutX = p0.x + n0x * slabOuterOff;
    const s0OutZ = p0.z + n0z * slabOuterOff;
    const s1OutX = p1.x + n1x * slabOuterOff;
    const s1OutZ = p1.z + n1z * slabOuterOff;
    const h0Out = terrain.getHeight(s0OutX, s0OutZ);
    const h1Out = terrain.getHeight(s1OutX, s1OutZ);
    const y0Out = Math.max(y0Lip - 0.02, h0Out + 0.34);
    const y1Out = Math.max(y1Lip - 0.02, h1Out + 0.34);

    const s0Out = [s0OutX, y0Out, s0OutZ];
    const s1Out = [s1OutX, y1Out, s1OutZ];
    const slabW = slabOuterOff - lipOutOff;
    const uvW = slabW * 0.36;
    const sv0 = p0.accumLen * 0.28;
    const sv1 = p1.accumLen * 0.28;

    // Verified +Y upward winding
    if (side === 1) {
      pushQuad(buckets.sidewalk, s0Out, s1Out, c1Lip, c0Lip, [0, 1, 0], [uvW, sv0], [uvW, sv1], [0, sv1], [0, sv0]);
    } else {
      pushQuad(buckets.sidewalk, c0Lip, c1Lip, s1Out, s0Out, [0, 1, 0], [0, sv0], [0, sv1], [uvW, sv1], [uvW, sv0]);
    }

    // 4. Clean concrete outer drop edge so hillside sidewalks never float (never brown stone walls!)
    const outMidX = (s0OutX + s1OutX) * 0.5;
    const outMidZ = (s0OutZ + s1OutZ) * 0.5;
    if (
      Math.max(y0Out - h0Out, y1Out - h1Out) > 0.1 &&
      !isPointInAnyDrivableRoad(outMidX + unx * 0.2, outMidZ + unz * 0.2, selfRIdx, 0.0)
    ) {
      const sk0Bot = [s0OutX + n0x * 0.06, Math.min(h0Out, y0Out) - 0.65, s0OutZ + n0z * 0.06];
      const sk1Bot = [s1OutX + n1x * 0.06, Math.min(h1Out, y1Out) - 0.65, s1OutZ + n1z * 0.06];
      const outN = [unx, 0.18, unz];
      const ol = Math.hypot(outN[0], outN[1], outN[2]) || 1;
      outN[0] /= ol;
      outN[1] /= ol;
      outN[2] /= ol;
      if (side === 1) {
        pushQuad(buckets.curb, s0Out, sk0Bot, sk1Bot, s1Out, outN, [v0, 1], [v0, 0], [v1, 0], [v1, 1]);
      } else {
        pushQuad(buckets.curb, s0Out, s1Out, sk1Bot, sk0Bot, outN, [v0, 1], [v1, 1], [v1, 0], [v0, 0]);
      }
    }
  }

  /**
   * Builds a smooth, continuous explicit curb & raised concrete pavement along an
   * exact 2D curb polyline (used for Miner Junction & Rustaveli Roundabout perimeters).
   */
  function pushExplicitCurbAndSidewalk(pts2D, outwardSign, totalSwWidth = 2.25, roadYOff = 0.255) {
    const { dense } = densifyPolyline(pts2D, 3.5);
    if (dense.length < 2) return 0;

    const edgePts = [];
    const outNorms = [];
    let accum = 0;

    for (let i = 0; i < dense.length; i++) {
      const [x, z] = dense[i];
      if (i > 0) accum += Math.hypot(x - dense[i - 1][0], z - dense[i - 1][1]);

      let tx = 0;
      let tz = 0;
      if (i > 0) {
        const dx = x - dense[i - 1][0];
        const dz = z - dense[i - 1][1];
        const l = Math.hypot(dx, dz) || 1;
        tx += dx / l;
        tz += dz / l;
      }
      if (i < dense.length - 1) {
        const dx = dense[i + 1][0] - x;
        const dz = dense[i + 1][1] - z;
        const l = Math.hypot(dx, dz) || 1;
        tx += dx / l;
        tz += dz / l;
      }
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;

      const nx = -tz * outwardSign;
      const nz = tx * outwardSign;
      const gY = terrain.getHeight(x, z);
      edgePts.push({ x, y: gY + roadYOff, z, groundY: gY, accumLen: accum });
      outNorms.push([nx, nz]);
    }

    let emitted = 0;
    for (let i = 0; i < edgePts.length - 1; i++) {
      const p0 = edgePts[i];
      const p1 = edgePts[i + 1];
      if (Math.hypot(p1.x - p0.x, p1.z - p0.z) < 0.2) continue;
      emitCurbAndSidewalkSegment(
        p0,
        p1,
        outNorms[i][0],
        outNorms[i][1],
        outNorms[i + 1][0],
        outNorms[i + 1][1],
        outwardSign,
        totalSwWidth,
        -1
      );
      emitted++;
    }
    return emitted;
  }

  // Track sidewalk coverage stats for diagnostics/verification
  const sidewalkStats = { byRoadId: {}, explicit: {} };

  // Emit continuous sidewalks along every street corridor in sidewalkCandidates
  for (const cand of sidewalkCandidates) {
    const { roadId, rIdx, targetSwWidth, ribbonInfo } = cand;
    const { leftEdgePts, rightEdgePts, leftNorms, tangents } = ribbonInfo;
    const nPts = leftEdgePts.length;
    if (nPts < 2) continue;

    const roadStat = { leftTotal: 0, leftEmitted: 0, rightTotal: 0, rightEmitted: 0 };

    for (const side of [1, -1]) {
      const edgePts = side === 1 ? leftEdgePts : rightEdgePts;
      for (let i = 0; i < nPts - 1; i++) {
        const p0 = edgePts[i];
        const p1 = edgePts[i + 1];
        const segLen = Math.hypot(p1.x - p0.x, p1.z - p0.z);
        if (segLen < 0.25) continue;

        const mx = (p0.x + p1.x) * 0.5;
        const mz = (p0.z + p1.z) * 0.5;

        // Clean handoffs to explicit Miner Junction outer pavements (zero overlap, zero gaps!)
        if (roadId === 372721671) {
          // NE (+1) joins Miner East/NE explicit sidewalk at z = 8.18; SW (-1) starts cleanly past Terracotta-Fin north corner at z <= 13.8!
          if (side === 1 && mz > 8.2) continue;
          if (side === -1 && mz > 13.8) continue;
        }
        if (roadId === 240137991 && mz < 115.5) {
          // Miner Plaza South seam takes over smoothly north of pts[14] (z=117.47)
          continue;
        }

        if (side === 1) roadStat.leftTotal++;
        else roadStat.rightTotal++;

        const n0x = leftNorms[i][0] * side;
        const n0z = leftNorms[i][1] * side;
        const n1x = leftNorms[i + 1][0] * side;
        const n1z = leftNorms[i + 1][1] * side;
        const mnx = (n0x + n1x) * 0.5;
        const mnz = (n0z + n1z) * 0.5;
        const mtx = (tangents[i][0] + tangents[i + 1][0]) * 0.5;
        const mtz = (tangents[i][1] + tangents[i + 1][1]) * 0.5;
        const mtl = Math.hypot(mtx, mtz) || 1;
        const tx = mtx / mtl;
        const tz = mtz / mtl;

        const probeX = mx + mnx * 0.75;
        const probeZ = mz + mnz * 0.75;

        // Break ONLY across real non-parallel crossing drivable streets or explicit junction plazas
        if (isInsideCrossingRoad(probeX, probeZ, rIdx, tx, tz)) continue;

        // Trim gracefully down to min 0.95m flush to building bases; on West Avaliani (100741351 / 963872830,
        // e.g. Market Hall SW flank), keep sidewalk continuous at 1.18m flush against building plinth rather than leaving a gap!
        const bDist = minDistToBuildings(mx + mnx * 0.15, mz + mnz * 0.15, targetSwWidth + 1.0);
        const keepFlushCommercial = roadId === 100741351 || roadId === 963872830;
        if (bDist < 0.15 && !keepFlushCommercial) continue;
        let swWidth =
          bDist < 0.15
            ? 1.18
            : Math.min(targetSwWidth, Math.max(keepFlushCommercial ? 1.15 : 0.95, bDist - 0.08));

        // Also check outer slab edge so acute Y-junctions (e.g., Imereti Square 127168688 x 263463993)
        // never jut out as floating overlapping concrete slabs into an adjacent road!
        if (isInsideCrossingRoad(mx + mnx * swWidth, mz + mnz * swWidth, rIdx, tx, tz)) {
          if (isInsideCrossingRoad(mx + mnx * 1.1, mz + mnz * 1.1, rIdx, tx, tz)) continue;
          swWidth = 1.0;
        }

        emitCurbAndSidewalkSegment(p0, p1, n0x, n0z, n1x, n1z, side, swWidth, rIdx);
        if (side === 1) roadStat.leftEmitted++;
        else roadStat.rightEmitted++;
      }
    }

    sidewalkStats.byRoadId[roadId] = roadStat;
  }

  // Emit ALL 4 explicit, smooth, uninterrupted junction outer pavements!
  // 1. Miner East/NE side (walking 205->141, left normal (+1) points ENE toward Miner!)
  sidewalkStats.explicit.minerNe = pushExplicitCurbAndSidewalk(minerNeCurbPts, +1, 2.25, 0.27);
  // 2. East Rustaveli / Central Park South side (walking 205->138, right normal (-1) points South toward Park!)
  sidewalkStats.explicit.minerSouth = pushExplicitCurbAndSidewalk(minerSouthCurbPts, -1, 2.25, 0.27);
  // 3. Roundabout North / Brutalist Post Office side (walking 57->112, right normal (-1) points North toward Post Office!)
  sidewalkStats.explicit.roundaboutNorth = pushExplicitCurbAndSidewalk(rbNorthPostCurbPts, -1, 2.2, 0.27);
  // 4. Roundabout South / Central Park Gate side (walking 123->67, right normal (-1) points South toward Central Park!)
  sidewalkStats.explicit.roundaboutSouth = pushExplicitCurbAndSidewalk(rbSouthParkCurbPts, -1, 2.2, 0.27);

  // =========================================================================
  // 2. OPEN WATERWAYS (Tskaltubostskali stream & canal, skipping culverts!)
  // =========================================================================
  for (const w of worldData.waterways || []) {
    if (w.culvert) continue;
    const pts = extractXYPts(w.pts);
    if (pts.length < 2) continue;
    const width = w.widthM || (w.kind === 'canal' || w.kind === 'river' ? 6.0 : 2.4);
    pushRibbon(buckets.stream, pts, width * 0.5, buckets.stream.yOff, 0.08, {
      isBridge: false,
      maxStep: 5.5,
      worldSpaceUV: false,
    });
  }

  function finalizeBucket(bucket, material, renderOrder = 0, castShadow = false) {
    if (bucket.idx.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(bucket.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(bucket.norm, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(bucket.uv, 2));
    if (bucket.across && bucket.across.length > 0) {
      geo.setAttribute('aRoadAcross', new THREE.Float32BufferAttribute(bucket.across, 1));
    }
    geo.setIndex(bucket.idx);
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    mesh.renderOrder = renderOrder;
    return mesh;
  }

  // Photographic PBR surface materials (safely consuming textures.normals + textures.orm with bump/scalar fallbacks)
  const safeTextures = textures || {};
  const bump = safeTextures.bump || {};
  const normals = safeTextures.normals || {};
  const orm = safeTextures.orm || {};

  const asphaltPlainTex =
    safeTextures.asphaltPlain || safeTextures.materials?.asphaltPlain || safeTextures.asphaltLocal || null;
  const sidewalkTex =
    safeTextures.sidewalkConcrete || safeTextures.materials?.sidewalkConcrete || safeTextures.parkPaver || null;
  const curbTex =
    safeTextures.curbConcrete || safeTextures.materials?.curbConcrete || sidewalkTex || safeTextures.stonePlinth || null;
  const paverForecourtTex =
    safeTextures.paverForecourt || safeTextures.materials?.paverForecourt || safeTextures.parkPaver || null;
  const stoneWallTex =
    safeTextures.stoneWallAvaliani || safeTextures.materials?.stoneWallAvaliani || safeTextures.stonePlinth || null;

  function makeSurfacePBRMat(baseParams, texKey, opts = {}) {
    const {
      fallbackKey = null,
      normalScale = 0.85,
      bumpScale = 0.04,
      aoIntensity = 0.76,
      fallbackRoughness = 0.89,
      ormRoughness = 1.0,
      envMapIntensity = 0.88,
    } = opts;
    const normTex = normals[texKey] || (fallbackKey ? normals[fallbackKey] : null) || null;
    const ormTex = orm[texKey] || (fallbackKey ? orm[fallbackKey] : null) || null;
    const bumpTex = bump[texKey] || (fallbackKey ? bump[fallbackKey] : null) || null;

    const params = {
      envMapIntensity,
      ...baseParams,
    };
    if (normTex) {
      params.normalMap = normTex;
      params.normalScale = new THREE.Vector2(normalScale, normalScale);
    } else if (bumpTex) {
      params.bumpMap = bumpTex;
      params.bumpScale = bumpScale;
    }
    if (ormTex) {
      params.aoMap = ormTex;
      params.aoMapIntensity = aoIntensity;
      params.roughnessMap = ormTex;
      params.roughness = ormRoughness;
    } else {
      params.roughness = fallbackRoughness;
    }
    return new THREE.MeshStandardMaterial(params);
  }

  const primaryMat = makeSurfacePBRMat(
    {
      map: safeTextures.asphaltPrimary || asphaltPlainTex,
      color: '#ffffff',
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: -3.0,
      polygonOffsetUnits: -3.0,
    },
    'asphalt',
    { normalScale: 0.85, bumpScale: 0.04, fallbackRoughness: 0.88, envMapIntensity: 0.96 }
  );
  patchRoadAsphaltShader(primaryMat, {
    useRibbonUV: true,
    dualMapBreakup: false, // preserve crisp painted center-line dash on primary highways
    macroStrength: 0.11,
    wheelSheen: 0.14,
    curbDarken: 0.78,
    crackStrength: 0.34,
    tag: 'primary',
  });

  const asphaltPlainMat = makeSurfacePBRMat(
    {
      map: asphaltPlainTex,
      color: '#ffffff',
      metalness: 0.03,
      polygonOffset: true,
      polygonOffsetFactor: -2.6,
      polygonOffsetUnits: -2.6,
    },
    'asphalt',
    { normalScale: 0.85, bumpScale: 0.04, fallbackRoughness: 0.89, envMapIntensity: 0.95 }
  );
  patchRoadAsphaltShader(asphaltPlainMat, {
    useRibbonUV: true,
    dualMapBreakup: true,
    macroStrength: 0.11,
    wheelSheen: 0.14,
    curbDarken: 0.78,
    crackStrength: 0.34,
    tag: 'plain',
  });

  const junctionPlazaMat = makeSurfacePBRMat(
    {
      map: asphaltPlainTex,
      color: '#ffffff',
      metalness: 0.03,
      polygonOffset: true,
      polygonOffsetFactor: -3.4,
      polygonOffsetUnits: -3.4,
    },
    'asphalt',
    { normalScale: 0.85, bumpScale: 0.04, fallbackRoughness: 0.89, envMapIntensity: 0.95 }
  );
  patchRoadAsphaltShader(junctionPlazaMat, {
    useRibbonUV: false,
    dualMapBreakup: true,
    macroStrength: 0.11,
    wheelSheen: 0.0,
    curbDarken: 1.0,
    crackStrength: 0.30,
    tag: 'plaza',
  });

  const minerDrivewayMat = makeSurfacePBRMat(
    {
      map: asphaltPlainTex,
      color: '#c8c8c4',
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -2.2,
      polygonOffsetUnits: -2.2,
    },
    'asphalt',
    { normalScale: 0.85, bumpScale: 0.045, fallbackRoughness: 0.9, envMapIntensity: 0.9 }
  );
  patchRoadAsphaltShader(minerDrivewayMat, {
    useRibbonUV: false,
    dualMapBreakup: true,
    macroStrength: 0.11,
    wheelSheen: 0.0,
    curbDarken: 1.0,
    crackStrength: 0.28,
    tag: 'driveway',
  });

  const localMat = makeSurfacePBRMat(
    {
      map: asphaltPlainTex,
      color: '#dcdad5',
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -2.0,
      polygonOffsetUnits: -2.0,
    },
    'asphalt',
    { normalScale: 0.85, bumpScale: 0.05, fallbackRoughness: 0.91, envMapIntensity: 0.88 }
  );
  patchRoadAsphaltShader(localMat, {
    useRibbonUV: true,
    dualMapBreakup: true,
    macroStrength: 0.11,
    wheelSheen: 0.09,
    curbDarken: 0.86,
    crackStrength: 0.30,
    tag: 'local',
  });

  const parkPathMat = makeSurfacePBRMat(
    {
      map: safeTextures.parkPaver || paverForecourtTex,
      color: '#d4cfc5',
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -1.2,
      polygonOffsetUnits: -1.2,
    },
    'paver',
    { normalScale: 0.85, bumpScale: 0.04, fallbackRoughness: 0.86, envMapIntensity: 0.82 }
  );
  patchSidewalkConcreteShader(parkPathMat, { isPaver: true, tag: 'parkpath' });

  // Calibrated weathered Georgian concrete (eliminates glowing white sidewalks/curbs)
  const sidewalkMat = makeSurfacePBRMat(
    {
      map: sidewalkTex,
      color: '#cbc6bc',
      metalness: 0.01,
      polygonOffset: true,
      polygonOffsetFactor: -3.8,
      polygonOffsetUnits: -3.8,
    },
    'sidewalk',
    { fallbackKey: 'paver', normalScale: 0.85, bumpScale: 0.04, fallbackRoughness: 0.9, envMapIntensity: 0.78 }
  );
  patchSidewalkConcreteShader(sidewalkMat, {
    isCurb: false,
    isForecourt: false,
    slabSpacingM: 2.2,
    uvAlongScale: 0.28,
    tag: 'sidewalk',
  });

  const curbMat = makeSurfacePBRMat(
    {
      map: curbTex,
      color: '#c4bfb4',
      metalness: 0.01,
      polygonOffset: true,
      polygonOffsetFactor: -3.8,
      polygonOffsetUnits: -3.8,
    },
    'curb',
    { fallbackKey: 'sidewalk', normalScale: 0.85, bumpScale: 0.04, fallbackRoughness: 0.91, envMapIntensity: 0.78 }
  );
  patchSidewalkConcreteShader(curbMat, {
    isCurb: true,
    tag: 'curb',
  });

  const plazaPaintMat = new THREE.MeshStandardMaterial({
    color: '#d8d5cc',
    normalMap: normals.asphalt || null,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.88,
    metalness: 0.01,
    envMapIntensity: 0.72,
    polygonOffset: true,
    polygonOffsetFactor: -4.6,
    polygonOffsetUnits: -4.6,
  });
  patchRoadPaintShader(plazaPaintMat, 'plazapaint');

  const embankmentMat = makeSurfacePBRMat(
    {
      map: stoneWallTex,
      color: stoneWallTex ? '#b5aea0' : '#736c60',
      metalness: 0.01,
    },
    'stone',
    { normalScale: 0.92, bumpScale: 0.06, aoIntensity: 0.82, fallbackRoughness: 0.92, envMapIntensity: 0.75 }
  );

  const basinStoneMat = makeSurfacePBRMat(
    {
      map: safeTextures.limestoneAshlar || safeTextures.stonePlinth || null,
      color: '#c9bfab',
      metalness: 0.01,
    },
    'limestone',
    { fallbackKey: 'stone', normalScale: 0.85, bumpScale: 0.05, aoIntensity: 0.8, fallbackRoughness: 0.84, envMapIntensity: 0.82 }
  );

  // Animated normal-mapped Fresnel MeshPhysicalMaterial water (Tskaltubostskali river, Cold Lake & basins)
  const waterUniforms = {
    uWaterTime: { value: 0 },
  };
  const waterNormalTex = normals.water || null;
  if (waterNormalTex) {
    waterNormalTex.wrapS = THREE.RepeatWrapping;
    waterNormalTex.wrapT = THREE.RepeatWrapping;
  }

  const waterMat = new THREE.MeshPhysicalMaterial({
    color: '#1b4b52',
    roughness: 0.08,
    metalness: 0.05,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    ior: 1.333,
    reflectivity: 0.95,
    envMapIntensity: 1.65,
    normalMap: waterNormalTex,
    normalScale: new THREE.Vector2(0.38, 0.38),
    transparent: true,
    opacity: 0.9,
  });
  patchWaterShader(waterMat, waterUniforms, {
    tag: 'river',
    uvScale1: 0.14,
    uvScale2: 0.21,
    speed1X: 0.042,
    speed1Z: 0.026,
    speed2X: -0.031,
    speed2Z: 0.048,
    proceduralAmp: 0.15,
  });

  const poolWaterMat = new THREE.MeshPhysicalMaterial({
    color: '#1f5a63',
    roughness: 0.07,
    metalness: 0.04,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    ior: 1.333,
    reflectivity: 0.95,
    envMapIntensity: 1.72,
    normalMap: waterNormalTex,
    normalScale: new THREE.Vector2(0.28, 0.28),
    transparent: true,
    opacity: 0.9,
  });
  patchWaterShader(poolWaterMat, waterUniforms, {
    tag: 'pool',
    uvScale1: 0.22,
    uvScale2: 0.31,
    speed1X: 0.024,
    speed1Z: 0.019,
    speed2X: -0.018,
    speed2Z: 0.028,
    proceduralAmp: 0.11,
  });

  // Forecourt & commercial apron materials (sits cleanly at +0.18..0.20m below roads & sidewalks)
  const forecourtConcreteMat = makeSurfacePBRMat(
    {
      map: sidewalkTex,
      color: '#c9c4ba',
      metalness: 0.01,
      polygonOffset: true,
      polygonOffsetFactor: -1.45,
      polygonOffsetUnits: -1.45,
    },
    'sidewalk',
    { normalScale: 0.85, bumpScale: 0.04, fallbackRoughness: 0.91, envMapIntensity: 0.78 }
  );
  patchSidewalkConcreteShader(forecourtConcreteMat, {
    isForecourt: true,
    slabSpacingM: 2.2,
    uvAlongScale: 0.22,
    tag: 'forecourt',
  });

  const forecourtPaverMat = makeSurfacePBRMat(
    {
      map: paverForecourtTex,
      color: '#cbc5ba',
      metalness: 0.01,
      polygonOffset: true,
      polygonOffsetFactor: -1.55,
      polygonOffsetUnits: -1.55,
    },
    'paver',
    { normalScale: 0.85, bumpScale: 0.05, fallbackRoughness: 0.9, envMapIntensity: 0.82 }
  );
  patchSidewalkConcreteShader(forecourtPaverMat, { isPaver: true, tag: 'fcpaver' });

  const forecourtAsphaltMat = makeSurfacePBRMat(
    {
      map: asphaltPlainTex,
      color: '#dedcd7',
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -1.4,
      polygonOffsetUnits: -1.4,
    },
    'asphalt',
    { normalScale: 0.85, bumpScale: 0.045, fallbackRoughness: 0.9, envMapIntensity: 0.92 }
  );
  patchRoadAsphaltShader(forecourtAsphaltMat, {
    useRibbonUV: false,
    dualMapBreakup: true,
    macroStrength: 0.11,
    wheelSheen: 0.0,
    curbDarken: 1.0,
    crackStrength: 0.28,
    tag: 'fcasph',
  });

  // =========================================================================
  // 3. REAL OSM AREAS WITH INNER HOLES (Central Park, Forests, Lakes, Pools, Basins)
  // =========================================================================
  const parkMat = makeSurfacePBRMat(
    {
      map: safeTextures.grass || null,
      color: '#7da569',
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -0.6,
      polygonOffsetUnits: -0.6,
    },
    'grass',
    { normalScale: 0.65, bumpScale: 0.08, aoIntensity: 0.55, fallbackRoughness: 0.95, envMapIntensity: 0.65 }
  );
  patchGrassAreaShader(parkMat, 'park');

  const forestMat = makeSurfacePBRMat(
    {
      map: safeTextures.grass || null,
      color: '#638854',
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -0.5,
      polygonOffsetUnits: -0.5,
    },
    'grass',
    { normalScale: 0.65, bumpScale: 0.08, aoIntensity: 0.6, fallbackRoughness: 0.96, envMapIntensity: 0.6 }
  );
  patchGrassAreaShader(forestMat, 'forest');

  const grassMat = makeSurfacePBRMat(
    {
      map: safeTextures.grass || null,
      color: '#88ad73',
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -0.6,
      polygonOffsetUnits: -0.6,
    },
    'grass',
    { normalScale: 0.65, bumpScale: 0.08, aoIntensity: 0.55, fallbackRoughness: 0.94, envMapIntensity: 0.65 }
  );
  patchGrassAreaShader(grassMat, 'grass');

  const pitchMat = new THREE.MeshStandardMaterial({
    color: '#4a8c47',
    roughness: 0.88,
    polygonOffset: true,
    polygonOffsetFactor: -1.1,
    polygonOffsetUnits: -1.1,
  });
  const plazaMat = forecourtAsphaltMat;

  function pushRingWall(bucket, flatPts, bottomY, topY) {
    const n = flatPts.length / 2;
    for (let i = 0; i < n; i++) {
      const x0 = flatPts[i * 2];
      const z0 = flatPts[i * 2 + 1];
      const x1 = flatPts[((i + 1) % n) * 2];
      const z1 = flatPts[((i + 1) % n) * 2 + 1];
      const dx = x1 - x0;
      const dz = z1 - z0;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.1) continue;
      const nx = dz / segLen;
      const nz = -dx / segLen;
      const vBase = bucket.pos.length / 3;
      bucket.pos.push(x0, bottomY, z0, x1, bottomY, z1, x1, topY, z1, x0, topY, z0);
      bucket.norm.push(nx, 0, nz, nx, 0, nz, nx, 0, nz, nx, 0, nz);
      bucket.uv.push(0, 0, segLen * 0.25, 0, segLen * 0.25, (topY - bottomY) * 0.3, 0, (topY - bottomY) * 0.3);
      bucket.idx.push(vBase, vBase + 2, vBase + 1, vBase, vBase + 3, vBase + 2);
    }
  }

  function addDrapedPolygon(
    flatPts,
    mat,
    yOff = 0.20,
    uvScale = 0.16,
    maxEdge = 6.5,
    renderOrder = 2,
    holeFlats = [],
    name = ''
  ) {
    if (!flatPts || flatPts.length < 6) return null;
    const contour = flatToVec2(flatPts);
    const holeContours = holeFlats.filter((h) => h && h.length >= 6).map(flatToVec2);
    const faces = THREE.ShapeUtils.triangulateShape(contour, holeContours);
    if (faces.length === 0) return null;

    const rawVerts = [];
    for (const v of contour) rawVerts.push([v.x, v.y]);
    for (const hole of holeContours) {
      for (const v of hole) rawVerts.push([v.x, v.y]);
    }
    const flippedTris = faces.map(([a, b, c]) => [a, c, b]);
    const { verts, tris } = subdivideTriangles2D(rawVerts, flippedTris, maxEdge, 7);

    const pos = [];
    const norm = [];
    const uv = [];
    const idx = [];
    const tmpN = new THREE.Vector3();
    for (const [x, z] of verts) {
      pos.push(x, terrain.getHeight(x, z) + yOff, z);
      terrain.getNormal(x, z, tmpN);
      norm.push(tmpN.x, tmpN.y, tmpN.z);
      uv.push(x * uvScale, z * uvScale);
    }
    for (const [a, b, c] of tris) idx.push(a, b, c);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, mat);
    if (name) m.name = name;
    m.receiveShadow = true;
    m.renderOrder = renderOrder;
    root.add(m);
    return m;
  }

  // Emit all 4 unified seamless plain-asphalt Junction Plazas + Miner Gatehouse driveway!
  // Conforming subdivision (maxEdge <= 2.6, 0 T-junction cracks) at yOff = 0.27 prevents any green terrain slivers!
  addDrapedPolygon(minerPlazaFlat, junctionPlazaMat, 0.27, 0.11, 2.6, 5, [], 'miner-junction-plaza');
  addDrapedPolygon(minerDrivewayFlat, minerDrivewayMat, 0.235, 0.12, 3.0, 3, [], 'miner-gatehouse-driveway');
  addDrapedPolygon(
    rbPlazaFlat,
    junctionPlazaMat,
    0.27,
    0.11,
    2.6,
    5,
    [rbInnerHoleFlat],
    'rustaveli-roundabout-plaza'
  );
  addDrapedPolygon(tsereteliPadFlat, junctionPlazaMat, 0.27, 0.11, 2.4, 5, [], 'avaliani-tsereteli-junction-pad');
  addDrapedPolygon(imeretiJunctionPadFlat, junctionPlazaMat, 0.27, 0.11, 2.4, 5, [], 'imereti-y-junction-pad');

  const minerFountainOsmNum = mf.minerFountain?.osmId
    ? Number(String(mf.minerFountain.osmId).replace(/\D/g, ''))
    : 960644338;

  for (const area of worldData.areas || []) {
    if (!area.pts || area.pts.length < 6) continue;
    if (area.kind === 'fountain_basin' && area.id === minerFountainOsmNum) continue;

    const contour = flatToVec2(area.pts);
    const holeContours = (area.holes || []).filter((h) => h.length >= 6).map(flatToVec2);

    const faces = THREE.ShapeUtils.triangulateShape(contour, holeContours);
    if (faces.length === 0) continue;

    const rawVerts = [];
    for (const v of contour) rawVerts.push([v.x, v.y]);
    for (const hole of holeContours) {
      for (const v of hole) rawVerts.push([v.x, v.y]);
    }

    const flippedTris = faces.map(([a, b, c]) => [a, c, b]);

    if (area.kind === 'water' || area.kind === 'pool' || area.kind === 'fountain_basin') {
      const elevMin = area.elevMin ?? area.elevAvg ?? baseElev;
      const elevAvg = area.elevAvg ?? elevMin;
      const elevMax = area.elevMax ?? elevAvg;
      const isEngineeredBasin = area.kind === 'fountain_basin' || area.kind === 'pool';

      let waterY;
      if (isEngineeredBasin) {
        const rimTopY = elevMax - baseElev + (area.kind === 'fountain_basin' ? 0.65 : 0.35);
        const rimBotY = elevMin - baseElev - 1.8;
        pushRingWall(buckets.basinWall, area.pts, rimBotY, rimTopY);
        for (const h of area.holes || []) {
          if (h.length >= 6) pushRingWall(buckets.basinWall, h, rimBotY, rimTopY);
        }
        waterY = rimTopY - 0.12;
      } else {
        waterY = elevMax - elevMin < 1.2 ? elevMax - baseElev + 0.14 : elevAvg - baseElev + 0.18;
      }

      const pos = [];
      const norm = [];
      const uv = [];
      const idx = [];
      for (const [x, z] of rawVerts) {
        pos.push(x, waterY, z);
        norm.push(0, 1, 0);
        uv.push(x * 0.05, z * 0.05);
      }
      for (const [a, b, c] of flippedTris) {
        idx.push(a, b, c);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex(idx);
      geo.computeBoundingSphere();

      const wm = new THREE.Mesh(geo, isEngineeredBasin ? poolWaterMat : waterMat);
      wm.receiveShadow = true;
      wm.renderOrder = isEngineeredBasin ? 3 : 2;
      root.add(wm);
    } else if (
      area.kind === 'park' ||
      area.kind === 'forest' ||
      area.kind === 'grass' ||
      area.kind === 'pitch' ||
      area.kind === 'plaza'
    ) {
      const yOff =
        area.kind === 'plaza' ? 0.19 : area.kind === 'pitch' ? 0.14 : area.kind === 'grass' ? 0.07 : 0.05;
      const maxEdge = area.kind === 'plaza' || area.kind === 'pitch' ? 8 : 16;
      const { verts, tris } = subdivideTriangles2D(rawVerts, flippedTris, maxEdge, 5);

      const pos = [];
      const uv = [];
      const idx = [];
      const uvScale = area.kind === 'plaza' ? 0.11 : 0.09;
      for (const [x, z] of verts) {
        pos.push(x, terrain.getHeight(x, z) + yOff, z);
        uv.push(x * uvScale, z * uvScale);
      }
      for (const [a, b, c] of tris) {
        idx.push(a, b, c);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex(idx);
      geo.computeVertexNormals();

      const mat =
        area.kind === 'plaza'
          ? plazaMat
          : area.kind === 'pitch'
            ? pitchMat
            : area.kind === 'forest'
              ? forestMat
              : area.kind === 'grass'
                ? grassMat
                : parkMat;
      const am = new THREE.Mesh(geo, mat);
      am.receiveShadow = true;
      am.renderOrder = area.kind === 'plaza' ? 2 : area.kind === 'pitch' ? 1 : 0;
      root.add(am);
    }
  }

  // =========================================================================
  // 3b. REAL STREET-VIEW PAVED FORECOURTS, PARKING APRONS & SQUARES
  //     (Elevation +0.18..0.20m — cleanly below roads +0.24m & sidewalks +0.40m!)
  // =========================================================================
  const pavedForecourtPolys = [];

  function registerForecourt(flatPts, mat, yOff = 0.19, uvScale = 0.18, maxEdge = 6.0, renderOrder = 2) {
    pavedForecourtPolys.push(flatPts);
    addDrapedPolygon(flatPts, mat, yOff, uvScale, maxEdge, renderOrder);
  }

  function makeFrontApronPoly(facadeId, extendOut, padLeft = 2.0, padRight = 2.0, tuckBack = 1.4) {
    const b = bldgByFacadeId.get(facadeId);
    if (!b || !b.frontEdge) return null;
    const fe = b.frontEdge;
    const tx = fe.nz;
    const tz = -fe.nx;
    const halfL = fe.len * 0.5;
    const u0 = -halfL - padLeft;
    const u1 = halfL + padRight;
    return [
      fe.x + tx * u0 - fe.nx * tuckBack, fe.z + tz * u0 - fe.nz * tuckBack,
      fe.x + tx * u1 - fe.nx * tuckBack, fe.z + tz * u1 - fe.nz * tuckBack,
      fe.x + tx * u1 + fe.nx * extendOut, fe.z + tz * u1 + fe.nz * extendOut,
      fe.x + tx * u0 + fe.nx * extendOut, fe.z + tz * u0 + fe.nz * extendOut,
    ];
  }

  // 1. Restaurant Magnolia & Park Hotel paved asphalt parking apron
  registerForecourt(
    [118, 224, 228, 221, 228, 249, 114, 253],
    forecourtAsphaltMat,
    0.185,
    0.11,
    6.5
  );
  // Magnolia concrete terrace sidewalk skirt
  registerForecourt(
    [144, 228, 174, 228, 174, 236, 144, 236],
    forecourtConcreteMat,
    0.20,
    0.22,
    5.5,
    2
  );

  // 2. Hotel Prometheus & Orion Bas-Relief wide Rustaveli asphalt forecourt (closes OH-02 gap x=125..132, z=53..65)
  registerForecourt(
    [63, 53, 132, 53.5, 130, 128, 63, 128],
    forecourtAsphaltMat,
    0.195,
    0.11,
    4.5
  );
  // Concrete sidewalk strip directly in front of Prometheus/Orion stone-pier fence
  registerForecourt(
    [76, 60, 84, 61, 82, 126, 74, 126],
    forecourtConcreteMat,
    0.205,
    0.22,
    5.0
  );
  // Terracotta-Fin north wall & van pull-in flat dark-asphalt apron (closes sv63_miner_se.png bottom-right grass strip!)
  registerForecourt(
    [114.0, 12.2, 136.5, 12.2, 136.5, 19.8, 114.0, 18.2],
    junctionPlazaMat,
    0.255,
    0.11,
    2.6,
    5
  );

  // 3. Abandoned Soviet Post Office (Breeze-Block) & Red-Brick Neoclassical Row concrete forecourt
  registerForecourt(
    [104, 146, 122, 148, 118, 210, 102, 210],
    forecourtConcreteMat,
    0.195,
    0.20,
    6.0
  );

  // 4. Khinkali House+ & Dental Clinic paved asphalt pull-off apron
  const khinkaliApron = makeFrontApronPoly('khinkali_house', 11.8, 5.5, 5.5);
  if (khinkaliApron) registerForecourt(khinkaliApron, forecourtAsphaltMat, 0.19, 0.11, 5.0);

  // 5. Central Hotel & Cafe Migel paved concrete driveway & entrance apron
  const centralHotelApron = makeFrontApronPoly('central_hotel_migel', 9.8, 4.0, 4.0);
  if (centralHotelApron) registerForecourt(centralHotelApron, forecourtConcreteMat, 0.195, 0.20, 5.0);

  // 6. Nikora Supermarket wide pale-concrete forecourt & parking apron
  registerForecourt(
    [-19.5, -130.5, 3.5, -125.0, 3.5, -104.5, -19.5, -109.5],
    forecourtConcreteMat,
    0.195,
    0.22,
    5.0
  );

  // 7. Silknet / Impex / Kido-Kido / Hotel Imereti forecourts
  registerForecourt(
    [-35.0, -126.0, -17.5, -125.0, -17.5, -110.0, -35.0, -112.0],
    forecourtPaverMat,
    0.20,
    0.28,
    4.5,
    2
  );
  registerForecourt(
    [-46.0, -162.5, -31.5, -162.5, -31.5, -112.0, -46.0, -112.0],
    forecourtAsphaltMat,
    0.185,
    0.11,
    5.0
  );
  registerForecourt(
    [-36.5, -162.0, -31.5, -162.0, -31.5, -121.0, -36.5, -121.0],
    forecourtConcreteMat,
    0.20,
    0.24,
    4.5,
    2
  );

  // 8. Clean House / Barbershop / Fast-Food Corner hexagonal interlocking-paver plaza
  registerForecourt(
    [-82.5, -121.0, -49.5, -114.5, -51.5, -94.0, -82.5, -103.5],
    forecourtPaverMat,
    0.20,
    0.28,
    4.5,
    2
  );

  // 9. Magniti Market & Hotel Terrace wide curved concrete corner forecourt
  registerForecourt(
    [-85.5, -139.0, -56.0, -158.0, -45.5, -155.0, -45.5, -115.5, -83.5, -127.0],
    forecourtConcreteMat,
    0.20,
    0.22,
    4.5,
    2
  );

  // 10. Public & Art School concrete yard apron
  const schoolApron = makeFrontApronPoly('public_school_avaliani', 7.8, 5.0, 4.0);
  if (schoolApron) registerForecourt(schoolApron, forecourtConcreteMat, 0.195, 0.22, 4.5);

  // 11. Bank of Georgia & Market "Sesili" asphalt parking apron
  registerForecourt(
    [-124.5, -148.5, -81.0, -128.5, -82.5, -108.5, -121.5, -113.5],
    forecourtAsphaltMat,
    0.19,
    0.11,
    5.0
  );

  // 12. Imereti Square FULL asphalt expanse
  registerForecourt(
    [-144.0, -153.5, -138.0, -172.0, -122.0, -206.0, -78.0, -226.0, -26.0, -220.0, -28.0, -184.0, -46.0, -160.0, -90.0, -146.0],
    forecourtAsphaltMat,
    0.195,
    0.11,
    4.5
  );
  const credoApron = makeFrontApronPoly('credo_bank_imereti', 6.5, 3.0, 3.0);
  if (credoApron) registerForecourt(credoApron, forecourtConcreteMat, 0.205, 0.22, 4.5);
  const nikalaApron = makeFrontApronPoly('nikala_hotel', 6.5, 4.0, 4.0);
  if (nikalaApron) registerForecourt(nikalaApron, forecourtConcreteMat, 0.205, 0.22, 4.5);

  // 13. Tskaltubo Market Hall SW flank & South Bazaar continuous asphalt connector (closes OH-05 (-135, -160) Bazaar corner!)
  registerForecourt(
    [-228.0, -190.0, -184.0, -168.0, -136.0, -167.0, -129.0, -154.0, -130.0, -139.0, -165.0, -132.0, -206.0, -150.0, -231.0, -173.0],
    forecourtAsphaltMat,
    0.195,
    0.11,
    4.5
  );

  // 14. Bus Station LLC "BUTANO" concrete boarding apron & full bus yard
  registerForecourt(
    [-306.0, -263.0, -274.0, -266.0, -251.0, -234.0, -276.0, -219.0, -304.0, -236.0],
    forecourtAsphaltMat,
    0.19,
    0.11,
    5.5
  );
  const butanoApron = makeFrontApronPoly('busstation_butano', 12.5, 4.0, 4.0);
  if (butanoApron) registerForecourt(butanoApron, forecourtConcreteMat, 0.20, 0.22, 4.5);

  // =========================================================================
  // 3c. STRICTLY-GATED HILLSIDE STONE EMBANKMENTS (PASS 3)
  //     NEVER emits inside or within 2.5m of ANY other road, junction plaza,
  //     roundabout, or paved forecourt! Only emits where y - groundY > 0.42m!
  // =========================================================================
  function isClearForEmbankment(px, pz, selfRIdx) {
    if (isPointInAnyDrivableRoad(px, pz, selfRIdx, 2.5)) return false;
    for (let i = 0; i < pavedForecourtPolys.length; i++) {
      if (isInsideOrNearPoly(px, pz, pavedForecourtPolys[i], 2.5)) return false;
    }
    return true;
  }

  const embFlare = 0.42;
  for (const cand of embankmentCandidates) {
    const { rIdx, isBridge, ribbonInfo } = cand;
    const { leftEdgePts, rightEdgePts, leftNorms } = ribbonInfo;
    const emb = buckets.embankment;

    for (const side of [1, -1]) {
      const edgePts = side === 1 ? leftEdgePts : rightEdgePts;
      for (let i = 0; i < edgePts.length - 1; i++) {
        const p0 = edgePts[i];
        const p1 = edgePts[i + 1];
        const segLen = Math.hypot(p1.x - p0.x, p1.z - p0.z);
        if (segLen < 0.15) continue;

        const lift = Math.max(p0.y - p0.groundY, p1.y - p1.groundY);
        if (!isBridge && lift <= 0.42) continue;

        const n0x = leftNorms[i][0] * side;
        const n0z = leftNorms[i][1] * side;
        const n1x = leftNorms[i + 1][0] * side;
        const n1z = leftNorms[i + 1][1] * side;
        const mnx = (n0x + n1x) * 0.5;
        const mnz = (n0z + n1z) * 0.5;
        const mx = (p0.x + p1.x) * 0.5;
        const mz = (p0.z + p1.z) * 0.5;

        // Strictly verify BOTH edge & flared toe are > 2.5m clear of all other roads/plazas/forecourts!
        if (!isClearForEmbankment(mx, mz, rIdx)) continue;
        if (!isClearForEmbankment(mx + mnx * embFlare, mz + mnz * embFlare, rIdx)) continue;

        const b0x = p0.x + n0x * embFlare;
        const b0z = p0.z + n0z * embFlare;
        const b1x = p1.x + n1x * embFlare;
        const b1z = p1.z + n1z * embFlare;
        const b0y = Math.min(p0.groundY, p0.y) - 1.3;
        const b1y = Math.min(p1.groundY, p1.y) - 1.3;

        const nl = Math.hypot(mnx, 0.35, mnz) || 1;
        const ux = mnx / nl;
        const uy = 0.35 / nl;
        const uz = mnz / nl;

        const vBase = emb.pos.length / 3;
        if (side === 1) {
          emb.pos.push(p0.x, p0.y, p0.z, b0x, b0y, b0z, p1.x, p1.y, p1.z, b1x, b1y, b1z);
          emb.norm.push(ux, uy, uz, ux, uy, uz, ux, uy, uz, ux, uy, uz);
          emb.uv.push(0, 1, 0, 0, segLen * 0.25, 1, segLen * 0.25, 0);
          emb.idx.push(vBase, vBase + 1, vBase + 2, vBase + 1, vBase + 3, vBase + 2);
        } else {
          emb.pos.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, b0x, b0y, b0z, b1x, b1y, b1z);
          emb.norm.push(ux, uy, uz, ux, uy, uz, ux, uy, uz, ux, uy, uz);
          emb.uv.push(0, 1, segLen * 0.25, 1, 0, 0, segLen * 0.25, 0);
          emb.idx.push(vBase, vBase + 1, vBase + 2, vBase + 1, vBase + 3, vBase + 2);
        }
      }
    }
  }

  // Finalize all road/sidewalk/water/curb/paint buckets (ZERO gutter bucket!)
  const mEmbank = finalizeBucket(buckets.embankment, embankmentMat, 1, false);
  const mBasinWall = finalizeBucket(buckets.basinWall, basinStoneMat, 2, true);
  const mStream = finalizeBucket(buckets.stream, waterMat, 2, false);
  const mPath = finalizeBucket(buckets.parkPath, parkPathMat, 2, false);
  const mLocal = finalizeBucket(buckets.local, localMat, 3, false);
  const mPlain = finalizeBucket(buckets.plainAsphalt, asphaltPlainMat, 4, false);
  const mPri = finalizeBucket(buckets.primary, primaryMat, 4, false);
  const mPaint = finalizeBucket(buckets.plazaPaint, plazaPaintMat, 6, false);
  const mCurb = finalizeBucket(buckets.curb, curbMat, 7, false);
  const mSidewalk = finalizeBucket(buckets.sidewalk, sidewalkMat, 7, false);

  if (mEmbank) mEmbank.name = 'road-embankments';
  if (mPlain) mPlain.name = 'roads-plain-asphalt';
  if (mPri) mPri.name = 'roads-primary';
  if (mPaint) mPaint.name = 'miner-plaza-markings';
  if (mCurb) mCurb.name = 'street-curbs';
  if (mSidewalk) mSidewalk.name = 'street-sidewalks';

  [mEmbank, mBasinWall, mStream, mPath, mLocal, mPlain, mPri, mPaint, mCurb, mSidewalk].forEach(
    (m) => m && root.add(m)
  );

  // =========================================================================
  // 3d. REAL GEORGIAN RED-AND-WHITE ZEBRA CROSSWALKS (Terrain-Draped!)
  // =========================================================================
  const zebraCenters = [];
  if (safeTextures.zebraCrosswalk) {
    const zebraMat = new THREE.MeshStandardMaterial({
      map: safeTextures.zebraCrosswalk,
      normalMap: normals.asphalt || null,
      normalScale: new THREE.Vector2(0.55, 0.55),
      color: '#e6e3da',
      roughness: 0.86,
      metalness: 0.01,
      envMapIntensity: 0.76,
      polygonOffset: true,
      polygonOffsetFactor: -5.2,
      polygonOffsetUnits: -5.2,
    });
    patchRoadPaintShader(zebraMat, 'zebra');

    const tl = mf.avalianiTrafficLight;
    const zebraTargets = [
      // Avaliani / Clean House / Magniti signal crossing
      ...(tl ? [{ x: tl.x, z: tl.z, shift: 3.5 }] : [{ x: -83.6, z: -121.7, shift: 3.5 }]),
      // Avaliani / Tsereteli junction (East approach by Silknet/Clean House)
      ...(tl?.tsereteliSignal
        ? [{ x: tl.tsereteliSignal.x + 8.5, z: tl.tsereteliSignal.z + 1.5, shift: 0 }]
        : [{ x: -37.0, z: -112.8, shift: 0 }]),
      // Avaliani / Tsereteli junction (West approach by Magniti)
      { x: -55.0, z: -117.2, shift: 0 },
      // Akaki Tsereteli St (North of Avaliani junction beside Magniti corner!)
      { x: -45.6, z: -125.0, shift: 0 },
      // Imereti Square / Market Plaza entrance crossing
      { x: -128.0, z: -166.0, shift: 0 },
    ];

    function buildDrapedCrosswalk(cx, cz, dirX, dirZ, roadW, stripLen = 3.2, yOff = 0.285) {
      const nx = -dirZ;
      const nz = dirX;
      const segsU = 6;
      const segsV = 2;
      const pos = [];
      const uv = [];
      const idx = [];
      for (let iv = 0; iv <= segsV; iv++) {
        const tv = iv / segsV - 0.5;
        for (let iu = 0; iu <= segsU; iu++) {
          const tu = iu / segsU - 0.5;
          const x = cx + nx * (tu * roadW) + dirX * (tv * stripLen);
          const z = cz + nz * (tu * roadW) + dirZ * (tv * stripLen);
          const y = terrain.getHeight(x, z) + yOff;
          pos.push(x, y, z);
          uv.push(iu / segsU, iv / segsV);
        }
      }
      for (let iv = 0; iv < segsV; iv++) {
        for (let iu = 0; iu < segsU; iu++) {
          const a = iv * (segsU + 1) + iu;
          const b = a + 1;
          const c = a + (segsU + 1);
          const d = c + 1;
          // Verified +Y upward winding
          idx.push(a, b, c, b, d, c);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, zebraMat);
      mesh.name = 'zebra-crosswalk';
      mesh.renderOrder = 6;
      mesh.receiveShadow = true;
      root.add(mesh);
    }

    for (const zp of zebraTargets) {
      let bestSeg = null;
      let bestD = Infinity;
      for (const s of roadSegments) {
        if (s.bucketKey !== 'primary' && s.bucketKey !== 'plainAsphalt') continue;
        if (s.hw === 'service' || s.isSkipPlazaWay) continue;
        const vx = zp.x - s.x0;
        const vz = zp.z - s.z0;
        const proj = THREE.MathUtils.clamp(vx * s.dx + vz * s.dz, 0, s.len);
        const px = s.x0 + s.dx * proj;
        const pz = s.z0 + s.dz * proj;
        const d = Math.hypot(zp.x - px, zp.z - pz);
        if (d < bestD) {
          bestD = d;
          bestSeg = { s, px, pz };
        }
      }
      if (bestSeg && bestD < 16) {
        const w = Math.max(6.2, (bestSeg.s.widthM || 8.0) * 0.92);
        const cx = bestSeg.px + bestSeg.s.dx * (zp.shift || 0);
        const cz = bestSeg.pz + bestSeg.s.dz * (zp.shift || 0);
        zebraCenters.push([cx, cz]);
        buildDrapedCrosswalk(cx, cz, bestSeg.s.dx, bestSeg.s.dz, w, 3.2, 0.30);
      }
    }
  }

  // =========================================================================
  // 3e. INSTANCED MICRO STREET-SURFACE DETAILS (MANHOLE COVERS & STORM DRAINS)
  // =========================================================================
  let propSeed = 20260619;
  function nextPropRand() {
    propSeed = (propSeed * 1664525 + 1013904223) >>> 0;
    return propSeed / 4294967296;
  }

  function isNearZebra(x, z, radius = 4.6) {
    const rSq = radius * radius;
    for (let i = 0; i < zebraCenters.length; i++) {
      const dx = x - zebraCenters[i][0];
      const dz = z - zebraCenters[i][1];
      if (dx * dx + dz * dz < rSq) return true;
    }
    return false;
  }

  const manholePlacements = [];
  const drainPlacements = [];

  function isTooCloseToList(list, x, z, minDist) {
    const minSq = minDist * minDist;
    for (let i = 0; i < list.length; i++) {
      const dx = x - list[i].x;
      const dz = z - list[i].z;
      if (dx * dx + dz * dz < minSq) return true;
    }
    return false;
  }

  // 1) Cast-iron circular manhole covers (~45 instances spaced ~32-48m along Rustaveli & Avaliani lanes)
  const MANHOLE_TARGET = 45;
  const manholeCorridors = sidewalkCandidates.filter(
    (c) =>
      c.nameLow.includes('rustaveli') ||
      c.nameLow.includes('avaliani') ||
      c.roadId === 127168682
  );

  for (const cand of manholeCorridors) {
    if (manholePlacements.length >= MANHOLE_TARGET) break;
    const { ribbonInfo, widthM, bucketKey } = cand;
    const { leftEdgePts, rightEdgePts, leftNorms, tangents } = ribbonInfo;
    const nPts = leftEdgePts.length;
    if (nPts < 2) continue;

    const halfW = widthM * 0.5;
    const yOff = buckets[bucketKey]?.yOff ?? 0.24;
    let nextDist = 14 + nextPropRand() * 14;
    let sideFlip = nextPropRand() < 0.5 ? 1 : -1;

    for (let i = 1; i < nPts; i++) {
      if (manholePlacements.length >= MANHOLE_TARGET) break;
      const l0 = leftEdgePts[i - 1];
      const l1 = leftEdgePts[i];
      const r0 = rightEdgePts[i - 1];
      const r1 = rightEdgePts[i];
      const s0 = l0.accumLen;
      const s1 = l1.accumLen;
      if (s1 < nextDist || s1 <= s0) continue;

      const t = THREE.MathUtils.clamp((nextDist - s0) / Math.max(1e-4, s1 - s0), 0, 1);
      const lx = l0.x + (l1.x - l0.x) * t;
      const lz = l0.z + (l1.z - l0.z) * t;
      const ly = l0.y + (l1.y - l0.y) * t;
      const rx = r0.x + (r1.x - r0.x) * t;
      const rz = r0.z + (r1.z - r0.z) * t;
      const ry = r0.y + (r1.y - r0.y) * t;

      const cx = (lx + rx) * 0.5;
      const cz = (lz + rz) * 0.5;
      const cy = Math.max(terrain.getHeight(cx, cz) + yOff, (ly + ry) * 0.5 + 0.015);

      const nx = leftNorms[i][0];
      const nz = leftNorms[i][1];
      const laneFrac = 0.28 + nextPropRand() * 0.16;
      const laneOff = sideFlip * Math.min(1.65, halfW * laneFrac);
      const mx = cx + nx * laneOff;
      const mz = cz + nz * laneOff;
      const edgeY = sideFlip > 0 ? ly : ry;
      const surfY = THREE.MathUtils.lerp(cy, edgeY, Math.min(0.85, Math.abs(laneOff) / Math.max(1.0, halfW)));

      nextDist = s1 + 32 + nextPropRand() * 16;
      sideFlip *= -1;

      if (isNearZebra(mx, mz, 4.8)) continue;
      if (isInsideMinerPlaza(mx, mz, -1.5)) continue;
      if (isInsideRoundaboutPlaza(mx, mz, -1.5)) continue;
      if (isTooCloseToList(manholePlacements, mx, mz, 22.0)) continue;

      const tx = tangents[i][0];
      const tz = tangents[i][1];
      manholePlacements.push({
        x: mx,
        y: Math.max(surfY, terrain.getHeight(mx, mz) + yOff) + 0.002,
        z: mz,
        tx,
        tz,
        spin: nextPropRand() * Math.PI * 2,
      });
    }
  }

  // 2) Roadside storm-drain cast-iron grates (~55 instances tucked cleanly at curb gutter edge halfW - 0.34m)
  const DRAIN_TARGET = 55;
  const drainCorridors = sidewalkCandidates.filter(
    (c) =>
      c.nameLow.includes('rustaveli') ||
      c.nameLow.includes('avaliani') ||
      c.nameLow.includes('tsereteli') ||
      c.roadId === 127168682
  );

  for (const cand of drainCorridors) {
    if (drainPlacements.length >= DRAIN_TARGET) break;
    const { roadId, rIdx, ribbonInfo, widthM, bucketKey } = cand;
    const { leftEdgePts, rightEdgePts, leftNorms, tangents } = ribbonInfo;
    const nPts = leftEdgePts.length;
    if (nPts < 2) continue;

    const halfW = widthM * 0.5;
    if (halfW < 1.8) continue;
    const yOff = buckets[bucketKey]?.yOff ?? 0.24;
    let nextDist = 18 + nextPropRand() * 14;
    let side = nextPropRand() < 0.5 ? 1 : -1;

    for (let i = 1; i < nPts; i++) {
      if (drainPlacements.length >= DRAIN_TARGET) break;
      const edgePts = side === 1 ? leftEdgePts : rightEdgePts;
      const oppPts = side === 1 ? rightEdgePts : leftEdgePts;
      const p0 = edgePts[i - 1];
      const p1 = edgePts[i];
      if (p1.accumLen < nextDist || p1.accumLen <= p0.accumLen) continue;

      const t = THREE.MathUtils.clamp((nextDist - p0.accumLen) / Math.max(1e-4, p1.accumLen - p0.accumLen), 0, 1);
      const ex = p0.x + (p1.x - p0.x) * t;
      const ez = p0.z + (p1.z - p0.z) * t;
      const ey = p0.y + (p1.y - p0.y) * t;
      const o0 = oppPts[i - 1];
      const o1 = oppPts[i];
      const oy = o0.y + (o1.y - o0.y) * t;

      const outNx = leftNorms[i][0] * side;
      const outNz = leftNorms[i][1] * side;
      const tx = tangents[i][0];
      const tz = tangents[i][1];

      // Inset 0.34m inward from curb edge (= halfW - 0.34m from road centerline)
      const insetM = 0.34;
      const gx = ex - outNx * insetM;
      const gz = ez - outNz * insetM;
      const cx = (ex + (o0.x + (o1.x - o0.x) * t)) * 0.5;
      const cz = (ez + (o0.z + (o1.z - o0.z) * t)) * 0.5;
      const cy = Math.max(terrain.getHeight(cx, cz) + yOff, (ey + oy) * 0.5 + 0.015);
      const surfY = THREE.MathUtils.lerp(ey, cy, Math.min(0.4, insetM / halfW));

      nextDist = p1.accumLen + 30 + nextPropRand() * 14;
      const curSide = side;
      side *= -1;

      // Mirror exact sidewalk curb handoff guards so drains sit ONLY against actual raised curbs
      if (roadId === 372721671 && ((curSide === 1 && gz > 8.2) || (curSide === -1 && gz > 13.8))) continue;
      if (roadId === 240137991 && gz < 115.5) continue;
      if (isInsideCrossingRoad(ex + outNx * 0.75, ez + outNz * 0.75, rIdx, tx, tz)) continue;
      if (isInsideMinerPlaza(gx, gz, 0.4) || isInsideRoundaboutPlaza(gx, gz, 0.4)) continue;
      if (isInsideTsereteliPad(gx, gz, 0.4) || isInsideImeretiPad(gx, gz, 0.4)) continue;
      if (isNearZebra(gx, gz, 4.5)) continue;
      if (isTooCloseToList(drainPlacements, gx, gz, 18.0)) continue;

      drainPlacements.push({
        x: gx,
        y: Math.max(surfY, terrain.getHeight(gx, gz) + yOff) + 0.004,
        z: gz,
        outNx,
        outNz,
        tx,
        tz,
      });
    }
  }

  const propUp = new THREE.Vector3(0, 1, 0);
  const propNorm = new THREE.Vector3();
  const propRight = new THREE.Vector3();
  const propFwd = new THREE.Vector3();
  const propBasis = new THREE.Matrix4();
  const propMat4 = new THREE.Matrix4();
  const propQuat = new THREE.Quaternion();
  const propSpinQ = new THREE.Quaternion();
  const propPos = new THREE.Vector3();
  const propScale = new THREE.Vector3(1, 1, 1);

  if (manholePlacements.length > 0) {
    const manholeGeo = new THREE.CylinderGeometry(0.36, 0.38, 0.025, 12);
    const manholeTex = makeManholeCoverTexture();
    const manholeMat = new THREE.MeshStandardMaterial({
      map: manholeTex,
      normalMap: normals.asphalt || null,
      normalScale: new THREE.Vector2(0.35, 0.35),
      color: '#2e3236',
      roughness: 0.55,
      metalness: 0.65,
      envMapIntensity: 1.15,
      polygonOffset: true,
      polygonOffsetFactor: -4.2,
      polygonOffsetUnits: -4.2,
    });
    const manholeInst = new THREE.InstancedMesh(manholeGeo, manholeMat, manholePlacements.length);
    manholeInst.name = 'street-manhole-covers';
    manholeInst.castShadow = false;
    manholeInst.receiveShadow = true;
    manholeInst.renderOrder = 5;
    manholeInst.frustumCulled = false;

    for (let i = 0; i < manholePlacements.length; i++) {
      const m = manholePlacements[i];
      terrain.getNormal(m.x, m.z, propNorm);
      propQuat.setFromUnitVectors(propUp, propNorm);
      propSpinQ.setFromAxisAngle(propUp, m.spin);
      propQuat.multiply(propSpinQ);
      propPos.set(m.x, m.y, m.z);
      propMat4.compose(propPos, propQuat, propScale);
      manholeInst.setMatrixAt(i, propMat4);
    }
    manholeInst.instanceMatrix.needsUpdate = true;
    root.add(manholeInst);
  }

  if (drainPlacements.length > 0) {
    const drainGeo = new THREE.BoxGeometry(0.45, 0.02, 0.72);
    const drainTex = makeStormDrainGrateTexture();
    const drainMat = new THREE.MeshStandardMaterial({
      map: drainTex,
      color: '#cfd4d8',
      roughness: 0.52,
      metalness: 0.62,
      envMapIntensity: 1.1,
      polygonOffset: true,
      polygonOffsetFactor: -4.2,
      polygonOffsetUnits: -4.2,
    });
    const drainInst = new THREE.InstancedMesh(drainGeo, drainMat, drainPlacements.length);
    drainInst.name = 'street-storm-drains';
    drainInst.castShadow = false;
    drainInst.receiveShadow = true;
    drainInst.renderOrder = 5;
    drainInst.frustumCulled = false;

    for (let i = 0; i < drainPlacements.length; i++) {
      const d = drainPlacements[i];
      terrain.getNormal(d.x, d.z, propNorm);
      propFwd.set(d.tx, 0, d.tz).normalize();
      propRight.crossVectors(propNorm, propFwd);
      if (propRight.lengthSq() < 1e-6) {
        propRight.set(d.outNx, 0, d.outNz).normalize();
      } else {
        propRight.normalize();
      }
      propFwd.crossVectors(propRight, propNorm).normalize();
      propBasis.makeBasis(propRight, propNorm, propFwd);
      propBasis.setPosition(d.x, d.y, d.z);
      drainInst.setMatrixAt(i, propBasis);
    }
    drainInst.instanceMatrix.needsUpdate = true;
    root.add(drainInst);
  }

  // =========================================================================
  // 4. FAST SPATIAL NEAREST-ROAD & PAVED-SURFACE LOOKUPS
  // =========================================================================
  function evalSegment(s, x, z, preferNamed) {
    const vx = x - s.x0;
    const vz = z - s.z0;
    const proj = THREE.MathUtils.clamp(vx * s.dx + vz * s.dz, 0, s.len);
    const px = s.x0 + s.dx * proj;
    const pz = s.z0 + s.dz * proj;
    const dSq = (x - px) * (x - px) + (z - pz) * (z - pz);
    const score = dSq + (preferNamed && !s.nameEn ? 900 : 0);
    return { score, dSq, px, pz };
  }

  function getNearestRoad(x, z, preferNamed = false) {
    const gcx = Math.floor(x / CELL_SIZE);
    const gcz = Math.floor(z / CELL_SIZE);

    let best = null;
    let bestScore = Infinity;
    let checked = 0;

    for (let ring = 0; ring <= 3; ring++) {
      for (let dx = -ring; dx <= ring; dx++) {
        for (let dz = -ring; dz <= ring; dz++) {
          if (ring > 0 && Math.abs(dx) !== ring && Math.abs(dz) !== ring) continue;
          const list = gridMap.get(`${gcx + dx},${gcz + dz}`);
          if (!list) continue;
          for (let k = 0; k < list.length; k++) {
            const s = roadSegments[list[k]];
            const res = evalSegment(s, x, z, preferNamed);
            checked++;
            if (res.score < bestScore) {
              bestScore = res.score;
              best = {
                dist: Math.sqrt(res.dSq),
                x: res.px,
                z: res.pz,
                dirX: s.dx,
                dirZ: s.dz,
                hw: s.hw,
                widthM: s.widthM,
                bucketKey: s.bucketKey,
                nameEn: s.nameEn,
                nameKa: s.nameKa,
              };
            }
          }
        }
      }
      const ringBound = ring * CELL_SIZE;
      if (best && (!preferNamed || best.nameEn) && bestScore < ringBound * ringBound) {
        return best;
      }
    }

    if (best) return best;

    if (checked === 0) {
      for (let i = 0; i < roadSegments.length; i++) {
        const s = roadSegments[i];
        const res = evalSegment(s, x, z, preferNamed);
        if (res.score < bestScore) {
          bestScore = res.score;
          best = {
            dist: Math.sqrt(res.dSq),
            x: res.px,
            z: res.pz,
            dirX: s.dx,
            dirZ: s.dz,
            hw: s.hw,
            widthM: s.widthM,
            bucketKey: s.bucketKey,
            nameEn: s.nameEn,
            nameKa: s.nameKa,
          };
        }
      }
    }
    return best;
  }

  function isOnPavedForecourt(x, z) {
    if (isInsideMinerPlaza(x, z, 0)) return true;
    if (isInsideRoundaboutPlaza(x, z, 0)) return true;
    if (isInsideTsereteliPad(x, z, 0)) return true;
    if (isInsideImeretiPad(x, z, 0)) return true;
    if (pointInFlatPoly(x, z, minerDrivewayFlat)) return true;
    for (let i = 0; i < pavedForecourtPolys.length; i++) {
      if (pointInFlatPoly(x, z, pavedForecourtPolys[i])) return true;
    }
    return false;
  }

  function isOnRoadway(x, z, pad = 0.5) {
    if (isInsideMinerPlaza(x, z, pad)) return true;
    if (isInsideRoundaboutPlaza(x, z, pad)) return true;
    if (isInsideTsereteliPad(x, z, pad)) return true;
    if (isInsideImeretiPad(x, z, pad)) return true;
    if (isInsideOrNearPoly(x, z, minerDrivewayFlat, pad)) return true;
    return isPointInAnyDrivableRoad(x, z, -1, pad);
  }

  function update(dt = 0, elapsed = null) {
    if (typeof elapsed === 'number' && Number.isFinite(elapsed)) {
      waterUniforms.uWaterTime.value = elapsed;
    } else if (typeof dt === 'number' && Number.isFinite(dt)) {
      waterUniforms.uWaterTime.value += dt;
    }
  }

  // Consolidate identical-material static road, bridge, forecourt, water & crosswalk meshes
  // into single BufferGeometries to slash draw calls from ~77 down to ~22 with zero visual changes!
  mergeStaticMeshesByMaterial(root);

  return {
    group: root,
    waterMat,
    poolWaterMat,
    update,
    roadSegments,
    getNearestRoad,
    isOnPavedForecourt,
    isInsideMinerPlaza,
    isInsideRoundaboutPlaza,
    isInsideTsereteliPad,
    isInsideImeretiPad,
    isOnRoadway,
    sidewalkStats,
    streetPropsStats: {
      manholes: manholePlacements.length,
      stormDrains: drainPlacements.length,
    },
    textures, // shared seamlessly with propsAndLife.js without modifying main.js
  };
}
