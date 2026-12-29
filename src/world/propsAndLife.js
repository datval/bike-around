import * as THREE from 'three';

function seededRand(seed) {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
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

function computeFlatBBox(flat) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < flat.length; i += 2) {
    const x = flat[i];
    const z = flat[i + 1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { minX, maxX, minZ, maxZ };
}

function pointInAreaWithHoles(px, pz, area) {
  if (!pointInFlatPoly(px, pz, area.pts)) return false;
  for (const h of area.holes || []) {
    if (h.length >= 6 && pointInFlatPoly(px, pz, h)) return false;
  }
  return true;
}

function makeCanvasTex(w, h, drawFn) {
  if (typeof document === 'undefined' || !document.createElement) {
    const data = new Uint8Array([190, 185, 175, 255]);
    const dt = new THREE.DataTexture(data, 1, 1);
    dt.needsUpdate = true;
    return dt;
  }
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (ctx) drawFn(ctx, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Merges an array of catenary 3D point chains into a single lightweight 3-sided
 * tubular mesh BufferGeometry (1 draw call for all overhead wires in Tskaltubo!).
 */
function buildMergedCableMesh(chains, material) {
  const pos = [];
  const norm = [];
  const idx = [];
  const sides = 3;
  const up = new THREE.Vector3(0, 1, 0);
  const alt = new THREE.Vector3(1, 0, 0);
  const tang = new THREE.Vector3();
  const right = new THREE.Vector3();
  const binorm = new THREE.Vector3();

  for (const chain of chains) {
    const { pts, radius = 0.018 } = chain;
    if (!pts || pts.length < 2) continue;
    const baseV = pos.length / 3;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (i === 0) tang.subVectors(pts[1], p).normalize();
      else if (i === pts.length - 1) tang.subVectors(p, pts[i - 1]).normalize();
      else tang.subVectors(pts[i + 1], pts[i - 1]).normalize();

      const ref = Math.abs(tang.y) > 0.92 ? alt : up;
      right.crossVectors(tang, ref).normalize();
      binorm.crossVectors(right, tang).normalize();

      for (let s = 0; s < sides; s++) {
        const a = (s / sides) * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const nx = right.x * ca + binorm.x * sa;
        const ny = right.y * ca + binorm.y * sa;
        const nz = right.z * ca + binorm.z * sa;
        pos.push(p.x + nx * radius, p.y + ny * radius, p.z + nz * radius);
        norm.push(nx, ny, nz);
      }

      if (i > 0) {
        const r0 = baseV + (i - 1) * sides;
        const r1 = baseV + i * sides;
        for (let s = 0; s < sides; s++) {
          const sn = (s + 1) % sides;
          idx.push(r0 + s, r1 + s, r0 + sn, r0 + sn, r1 + s, r1 + sn);
        }
      }
    }
  }
  if (idx.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'overhead-power-telecom-cables';
  return mesh;
}

/**
 * Merges static non-instanced child meshes of a group by shared Material instance
 * so richly detailed multi-part vehicles & roadside walls cost only ~15 draw calls
 * instead of 1,500+ individual draw calls. Preserves vertex color, aSphereNormal,
 * customDepthMaterial, and renderOrder (e.g., vehicle contact-shadow decals!).
 */
function mergeStaticGroupByMaterial(group) {
  group.updateMatrixWorld(true);
  const byMat = new Map();
  let meshCount = 0;

  group.traverse((obj) => {
    if (!obj.isMesh || obj.isInstancedMesh || Array.isArray(obj.material)) return;
    if (!obj.geometry || !obj.geometry.attributes.position) return;
    let bucket = byMat.get(obj.material);
    if (!bucket) {
      bucket = {
        meshes: [],
        hasUv: true,
        hasColor: false,
        hasSphereNormal: false,
        castShadow: false,
        receiveShadow: false,
        customDepthMaterial: null,
        renderOrder: 0,
      };
      byMat.set(obj.material, bucket);
    }
    const geo = obj.geometry;
    if (!geo.attributes.uv) bucket.hasUv = false;
    if (geo.attributes.color) bucket.hasColor = true;
    if (geo.attributes.aSphereNormal) bucket.hasSphereNormal = true;
    if (obj.castShadow) bucket.castShadow = true;
    if (obj.receiveShadow) bucket.receiveShadow = true;
    if (obj.customDepthMaterial && !bucket.customDepthMaterial) {
      bucket.customDepthMaterial = obj.customDepthMaterial;
    }
    if ((obj.renderOrder || 0) > bucket.renderOrder) {
      bucket.renderOrder = obj.renderOrder;
    }
    bucket.meshes.push(obj);
    meshCount++;
  });

  if (meshCount === 0) return;

  // Keep any InstancedMesh children intact while removing merged sub-groups/meshes
  const keep = group.children.filter((c) => c.isInstancedMesh);
  group.clear();
  for (const k of keep) group.add(k);

  const tmpPos = new THREE.Vector3();
  const tmpNorm = new THREE.Vector3();
  const tmpSphere = new THREE.Vector3();
  const normMat = new THREE.Matrix3();

  for (const [mat, b] of byMat.entries()) {
    const pos = [];
    const norm = [];
    const uv = [];
    const col = [];
    const sphereNorm = [];

    for (let mi = 0; mi < b.meshes.length; mi++) {
      const obj = b.meshes[mi];
      const geo = obj.geometry;
      const pAttr = geo.attributes.position;
      const nAttr = geo.attributes.normal;
      const uvAttr = geo.attributes.uv;
      const cAttr = geo.attributes.color;
      const snAttr = geo.attributes.aSphereNormal;
      const wm = obj.matrixWorld;
      normMat.getNormalMatrix(wm);
      const idx = geo.index;
      const count = idx ? idx.count : pAttr.count;

      for (let k = 0; k < count; k++) {
        const vi = idx ? idx.getX(k) : k;
        tmpPos.fromBufferAttribute(pAttr, vi).applyMatrix4(wm);
        pos.push(tmpPos.x, tmpPos.y, tmpPos.z);

        if (nAttr) {
          tmpNorm.fromBufferAttribute(nAttr, vi).applyMatrix3(normMat);
          if (tmpNorm.lengthSq() > 1e-10) tmpNorm.normalize();
          else tmpNorm.set(0, 1, 0);
          norm.push(tmpNorm.x, tmpNorm.y, tmpNorm.z);
        } else {
          tmpNorm.set(0, 1, 0);
          norm.push(0, 1, 0);
        }

        if (b.hasUv) {
          if (uvAttr) uv.push(uvAttr.getX(vi), uvAttr.getY(vi));
          else uv.push(0, 0);
        }

        if (b.hasColor) {
          if (cAttr) col.push(cAttr.getX(vi), cAttr.getY(vi), cAttr.getZ(vi));
          else col.push(1, 1, 1);
        }

        if (b.hasSphereNormal) {
          if (snAttr) {
            tmpSphere.fromBufferAttribute(snAttr, vi).applyMatrix3(normMat);
            if (tmpSphere.lengthSq() > 1e-10) tmpSphere.normalize();
            else tmpSphere.copy(tmpNorm);
            sphereNorm.push(tmpSphere.x, tmpSphere.y, tmpSphere.z);
          } else {
            sphereNorm.push(tmpNorm.x, tmpNorm.y, tmpNorm.z);
          }
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    if (b.hasUv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    if (b.hasColor) geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    if (b.hasSphereNormal) geo.setAttribute('aSphereNormal', new THREE.Float32BufferAttribute(sphereNorm, 3));
    geo.computeBoundingSphere();

    const m = new THREE.Mesh(geo, mat);
    m.castShadow = b.castShadow;
    m.receiveShadow = b.receiveShadow;
    if (b.customDepthMaterial) m.customDepthMaterial = b.customDepthMaterial;
    if (b.renderOrder) m.renderOrder = b.renderOrder;
    group.add(m);
  }
}

// ============================================================================
// PHOTOREALISTIC BOTANICAL FOLIAGE, BARK & CONTACT-SHADOW TEXTURE FALLBACKS
// Automatically consumes roadsApi.textures.foliage.* when available and builds
// crisp procedural RGBA CanvasTexture fallbacks for any absent key.
// ============================================================================

function makeAlphaCanvasTex(w, h, drawFn, { repeat = false, isColor = true } = {}) {
  if (typeof document === 'undefined' || !document.createElement) {
    const data = isColor
      ? new Uint8Array([92, 138, 64, 255])
      : new Uint8Array([128, 128, 255, 255]);
    const dt = new THREE.DataTexture(data, 1, 1);
    dt.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    dt.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    dt.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    dt.needsUpdate = true;
    return dt;
  }
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, w, h);
    drawFn(ctx, w, h);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function drawProceduralLeafCluster(ctx, w, h, kind) {
  const cx = w * 0.5;
  const cy = h * 0.5;

  if (kind === 'broadleaf' || kind === 'ivy') {
    // Woody branching twigs radiating from center
    ctx.strokeStyle = '#3b2c1e';
    ctx.lineCap = 'round';
    for (let t = 0; t < 7; t++) {
      const a = (t / 7) * Math.PI * 2 + 0.3;
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.moveTo(cx, cy + (kind === 'ivy' ? -h * 0.1 : h * 0.06));
      ctx.quadraticCurveTo(
        cx + Math.cos(a + 0.2) * w * 0.16,
        cy + Math.sin(a + 0.2) * h * 0.16,
        cx + Math.cos(a) * w * 0.34,
        cy + Math.sin(a) * h * 0.34
      );
      ctx.stroke();
    }
    const count = kind === 'ivy' ? 28 : 36;
    const cols = kind === 'ivy'
      ? ['#2a5722', '#376f2c', '#458335', '#559540', '#3f7931']
      : ['#2c5823', '#396f2d', '#488437', '#5a9940', '#67a446'];
    for (let i = 0; i < count; i++) {
      const rFrac = Math.sqrt((i + 0.5) / count);
      const ang = i * 2.399963 + (kind === 'ivy' ? 0.5 : 0.0);
      const dist = rFrac * w * 0.37;
      const lx = cx + Math.cos(ang) * dist;
      const ly = cy + Math.sin(ang) * dist;
      const lLen = (kind === 'ivy' ? 0.14 : 0.155) * w * (0.78 + seededRand(i * 11.3) * 0.45);
      const lWid = lLen * (kind === 'ivy' ? 0.82 : 0.66);
      const rot = ang + (seededRand(i * 7.1) - 0.5) * 0.9;

      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(rot);
      const cIdx = Math.min(cols.length - 1, Math.floor(rFrac * cols.length * 0.95 + seededRand(i * 3.7) * 1.4));
      ctx.fillStyle = cols[cIdx];
      ctx.beginPath();
      ctx.moveTo(-lLen * 0.48, 0);
      ctx.bezierCurveTo(-lLen * 0.12, -lWid * 0.65, lLen * 0.25, -lWid * 0.45, lLen * 0.52, 0);
      ctx.bezierCurveTo(lLen * 0.25, lWid * 0.45, -lLen * 0.12, lWid * 0.65, -lLen * 0.48, 0);
      ctx.closePath();
      ctx.fill();
      if (kind === 'ivy') {
        // Classic 3-lobed Colchis ivy side lobes
        for (const s of [-1, 1]) {
          ctx.beginPath();
          ctx.ellipse(-lLen * 0.12, s * lWid * 0.36, lLen * 0.24, lWid * 0.24, s * 0.55, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // Crisp sunlit midrib vein
      ctx.strokeStyle = 'rgba(165, 212, 118, 0.32)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(-lLen * 0.42, 0);
      ctx.lineTo(lLen * 0.42, 0);
      ctx.stroke();
      ctx.restore();
    }
    return;
  }

  if (kind === 'cedar' || kind === 'pine' || kind === 'cypress') {
    const isCypress = kind === 'cypress';
    const isCedar = kind === 'cedar';
    const cols = isCedar
      ? ['#234c2c', '#2d5d36', '#386e3f', '#468249', '#539053']
      : isCypress
        ? ['#224b24', '#2c5e2c', '#376f34', '#447f3d']
        : ['#2c5924', '#386e2d', '#498236', '#5b9640'];
    const sprays = isCypress ? 26 : 32;
    ctx.strokeStyle = kind === 'pine' ? '#6b422d' : '#4a3a2b';
    ctx.lineCap = 'round';
    // Branchlet skeleton
    for (let s = 0; s < 5; s++) {
      const a = isCypress ? -Math.PI * 0.5 + (s - 2) * 0.28 : (s / 5) * Math.PI * 2;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(cx, isCypress ? h * 0.85 : cy);
      ctx.lineTo(cx + Math.cos(a) * w * 0.34, (isCypress ? h * 0.85 : cy) + Math.sin(a) * h * 0.42);
      ctx.stroke();
    }
    for (let i = 0; i < sprays; i++) {
      const rFrac = Math.sqrt((i + 0.5) / sprays);
      const ang = i * 2.399963;
      const sx = cx + Math.cos(ang) * rFrac * w * (isCypress ? 0.25 : 0.37);
      const sy = cy + Math.sin(ang) * rFrac * h * (isCypress ? 0.38 : 0.34);
      const needles = isCedar ? 14 : 11;
      const baseLen = (isCedar ? 0.14 : isCypress ? 0.11 : 0.15) * w;
      for (let n = 0; n < needles; n++) {
        const na = isCypress
          ? -Math.PI * 0.5 + ((n / (needles - 1)) - 0.5) * 1.45
          : (n / needles) * Math.PI * 2 + seededRand(i * 17 + n) * 0.4;
        const nLen = baseLen * (0.68 + seededRand(i * 23 + n) * 0.52);
        ctx.strokeStyle = cols[(i + n) % cols.length];
        ctx.lineWidth = isCypress ? 4.2 : isCedar ? 3.2 : 2.8;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + Math.cos(na) * nLen, sy + Math.sin(na) * nLen);
        ctx.stroke();
      }
    }
    return;
  }

  if (kind === 'palm') {
    // Chinese Windmill Fan Palm frond: petiole base at bottom-center (v=0), radiating fan leaflets upward (v=1)
    const baseX = w * 0.5;
    const baseY = h * 0.96;
    const fanCx = w * 0.5;
    const fanCy = h * 0.62;
    // Fibrous central petiole stalk
    ctx.strokeStyle = '#5c6b36';
    ctx.lineWidth = w * 0.042;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(baseX, baseY);
    ctx.lineTo(fanCx, fanCy);
    ctx.stroke();

    const leaflets = 23;
    for (let i = 0; i < leaflets; i++) {
      const f = i / (leaflets - 1); // 0..1 across fan arc
      const ang = -Math.PI * 0.94 + f * (Math.PI * 0.88); // sweeps from left-up through straight-up to right-up
      const centerBoost = 1.0 - Math.abs(f - 0.5) * 0.58;
      const len = h * (0.44 + centerBoost * 0.15);
      const midW = w * 0.036;
      const tipX = fanCx + Math.cos(ang) * len;
      const tipY = fanCy + Math.sin(ang) * len;
      const perpX = -Math.sin(ang) * midW;
      const perpY = Math.cos(ang) * midW;
      const midX = fanCx + Math.cos(ang) * len * 0.46;
      const midY = fanCy + Math.sin(ang) * len * 0.46;

      ctx.fillStyle = i % 3 === 0 ? '#386f2c' : i % 3 === 1 ? '#4a8536' : '#58943f';
      ctx.beginPath();
      ctx.moveTo(fanCx, fanCy);
      ctx.quadraticCurveTo(midX + perpX, midY + perpY, tipX, tipY);
      ctx.quadraticCurveTo(midX - perpX, midY - perpY, fanCx, fanCy);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = 'rgba(182, 214, 118, 0.35)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(fanCx, fanCy);
      ctx.lineTo(tipX, tipY);
      ctx.stroke();
    }
    return;
  }

  if (kind === 'wisteria') {
    // Cascading lavender-violet wisteria blossom racemes (top stem at y=0 -> tapered tip at y=h)
    ctx.strokeStyle = '#3c662c';
    ctx.lineWidth = 3.2;
    for (let s = 0; s < 3; s++) {
      const sx = w * (0.30 + s * 0.20);
      ctx.beginPath();
      ctx.moveTo(sx, h * 0.04);
      ctx.lineTo(sx + (s - 1) * 10, h * 0.84);
      ctx.stroke();
    }
    // Small green leaflets near top crown
    for (let l = 0; l < 8; l++) {
      ctx.fillStyle = l % 2 === 0 ? '#3f762f' : '#55913e';
      ctx.beginPath();
      ctx.ellipse(w * (0.2 + (l / 7) * 0.6), h * (0.09 + (l % 2) * 0.05), w * 0.075, h * 0.032, (l - 3.5) * 0.25, 0, Math.PI * 2);
      ctx.fill();
    }
    const wCols = ['#7d5ec9', '#9476de', '#ad92ef', '#c3aef7', '#8a6cd6'];
    for (let i = 0; i < 64; i++) {
      const t = i / 63; // top to bottom
      const spread = (1.0 - t * 0.68) * w * 0.34;
      const bx = cx + (seededRand(i * 13.7) - 0.5) * 2.0 * spread;
      const by = h * (0.10 + t * 0.84);
      const br = w * (0.048 - t * 0.018) * (0.8 + seededRand(i * 5.1) * 0.45);
      ctx.fillStyle = wCols[Math.min(wCols.length - 1, Math.floor((1 - t * 0.5) * seededRand(i * 9.3) * wCols.length))];
      ctx.beginPath();
      ctx.ellipse(bx, by, br * 0.85, br * 1.15, (seededRand(i * 3.1) - 0.5) * 0.6, 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }

  if (kind === 'grassTuft') {
    // Organic cluster of tapered green/dry-ochre curb-edge grass & weed blades rooted at bottom (y=h -> v=0)
    const cols = ['#4a7833', '#5c8a3d', '#3b6428', '#788943', '#948b52'];
    for (let i = 0; i < 34; i++) {
      const f = i / 33;
      const bx = w * (0.14 + f * 0.72 + (seededRand(i * 7.3) - 0.5) * 0.08);
      const bladeH = h * (0.42 + seededRand(i * 13.1) * 0.50);
      const lean = (f - 0.5) * w * 0.42 + (seededRand(i * 19.7) - 0.5) * w * 0.16;
      const bw = w * (0.018 + seededRand(i * 3.9) * 0.014);
      ctx.fillStyle = cols[i % cols.length];
      ctx.beginPath();
      ctx.moveTo(bx - bw, h);
      ctx.quadraticCurveTo(bx + lean * 0.45 - bw * 0.4, h - bladeH * 0.55, bx + lean, h - bladeH);
      ctx.quadraticCurveTo(bx + lean * 0.45 + bw * 0.4, h - bladeH * 0.55, bx + bw, h);
      ctx.closePath();
      ctx.fill();
    }
    return;
  }

  if (kind === 'contactShadow') {
    // Ultra-smooth quartic radial elliptical dark contact shadow (zero hard box cutoff!)
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, w * 0.48);
    grad.addColorStop(0.0, 'rgba(10, 14, 18, 0.76)');
    grad.addColorStop(0.32, 'rgba(10, 14, 18, 0.58)');
    grad.addColorStop(0.62, 'rgba(10, 14, 18, 0.26)');
    grad.addColorStop(0.84, 'rgba(10, 14, 18, 0.06)');
    grad.addColorStop(1.0, 'rgba(10, 14, 18, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }
}

function makeProceduralBarkTex(kind) {
  return makeAlphaCanvasTex(256, 256, (ctx, w, h) => {
    const base = kind === 'pine' ? '#634430' : kind === 'palm' ? '#594635' : '#5e5245';
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    if (kind === 'palm') {
      // Horizontal fibrous leaf-scar rings
      for (let y = 0; y < h; y += 14) {
        ctx.fillStyle = 'rgba(28, 20, 14, 0.42)';
        ctx.fillRect(0, y, w, 4);
        ctx.fillStyle = 'rgba(165, 138, 108, 0.18)';
        ctx.fillRect(0, y + 4, w, 3);
      }
      for (let i = 0; i < 320; i++) {
        const fx = seededRand(i * 11.3) * w;
        const fy = seededRand(i * 19.7) * h;
        ctx.fillStyle = i % 2 === 0 ? 'rgba(30,22,15,0.28)' : 'rgba(150,124,96,0.22)';
        ctx.fillRect(fx, fy, 2, 10 + (i % 8));
      }
    } else {
      // Deep vertical bark fissures & warm/mossy streaks
      for (let i = 0; i < 95; i++) {
        const rx = seededRand(i * 17.1) * w;
        const rw = 2 + seededRand(i * 5.3) * 8;
        ctx.fillStyle = i % 3 === 0 ? 'rgba(24,18,12,0.36)' : i % 3 === 1 ? 'rgba(155,134,110,0.18)' : 'rgba(62,74,48,0.16)';
        ctx.fillRect(rx, 0, rw, h);
      }
      for (let i = 0; i < 160; i++) {
        const rx = seededRand(i * 23.7) * w;
        const ry = seededRand(i * 31.1) * h;
        ctx.fillStyle = i % 2 === 0 ? 'rgba(20,14,10,0.32)' : 'rgba(175,148,118,0.16)';
        ctx.fillRect(rx, ry, 3, 18 + (i % 30));
      }
    }
  }, { repeat: true, isColor: true });
}

function makeProceduralBarkNormal(kind) {
  return makeAlphaCanvasTex(128, 128, (ctx, w, h) => {
    ctx.fillStyle = 'rgb(128, 128, 255)';
    ctx.fillRect(0, 0, w, h);
    if (kind === 'palm') {
      for (let y = 0; y < h; y += 8) {
        ctx.fillStyle = 'rgb(128, 168, 240)';
        ctx.fillRect(0, y, w, 2);
        ctx.fillStyle = 'rgb(128, 88, 240)';
        ctx.fillRect(0, y + 2, w, 2);
      }
    } else {
      for (let i = 0; i < 64; i++) {
        const rx = Math.floor(seededRand(i * 17.1) * w);
        ctx.fillStyle = 'rgb(168, 128, 240)';
        ctx.fillRect(rx, 0, 2, h);
        ctx.fillStyle = 'rgb(88, 128, 240)';
        ctx.fillRect((rx + 2) % w, 0, 2, h);
      }
    }
  }, { repeat: true, isColor: false });
}

function resolveFoliageTextures(textures) {
  const f = textures?.foliage || {};
  return {
    broadleaf: f.broadleaf || makeAlphaCanvasTex(256, 256, (c, w, h) => drawProceduralLeafCluster(c, w, h, 'broadleaf')),
    cedar: f.cedar || makeAlphaCanvasTex(256, 256, (c, w, h) => drawProceduralLeafCluster(c, w, h, 'cedar')),
    pine: f.pine || makeAlphaCanvasTex(256, 256, (c, w, h) => drawProceduralLeafCluster(c, w, h, 'pine')),
    cypress: f.cypress || makeAlphaCanvasTex(256, 256, (c, w, h) => drawProceduralLeafCluster(c, w, h, 'cypress')),
    palm: f.palm || makeAlphaCanvasTex(256, 256, (c, w, h) => drawProceduralLeafCluster(c, w, h, 'palm')),
    ivy: f.ivy || makeAlphaCanvasTex(256, 256, (c, w, h) => drawProceduralLeafCluster(c, w, h, 'ivy')),
    wisteria: f.wisteria || makeAlphaCanvasTex(256, 256, (c, w, h) => drawProceduralLeafCluster(c, w, h, 'wisteria')),
    grassTuft: f.grassTuft || makeAlphaCanvasTex(256, 256, (c, w, h) => drawProceduralLeafCluster(c, w, h, 'grassTuft')),
    barkDeciduous: f.barkDeciduous || makeProceduralBarkTex('deciduous'),
    barkDeciduousNormal: f.barkDeciduousNormal || makeProceduralBarkNormal('deciduous'),
    barkPine: f.barkPine || makeProceduralBarkTex('pine'),
    barkPineNormal: f.barkPineNormal || makeProceduralBarkNormal('pine'),
    barkPalm: f.barkPalm || makeProceduralBarkTex('palm'),
    barkPalmNormal: f.barkPalmNormal || makeProceduralBarkNormal('palm'),
    contactShadow: f.contactShadow || makeAlphaCanvasTex(256, 256, (c, w, h) => drawProceduralLeafCluster(c, w, h, 'contactShadow')),
  };
}

function buildFoliageWindGlsl(opts = {}) {
  const heightMin = opts.heightMin ?? 1.5;
  const heightMax = opts.heightMax ?? 6.0;
  const windAmp = opts.windAmp ?? 0.11;
  const flutterAmp = opts.flutterAmp ?? 0.045;
  return `
    #include <begin_vertex>
    {
      vec4 fWp = vec4( transformed, 1.0 );
      #ifdef USE_INSTANCING
        fWp = instanceMatrix * fWp;
      #endif
      fWp = modelMatrix * fWp;
      float wFactor = smoothstep( ${heightMin.toFixed(3)}, ${heightMax.toFixed(3)}, position.y );
      float swayX = sin( uTime * 1.15 + fWp.x * 0.15 + fWp.z * 0.11 ) * ${windAmp.toFixed(4)};
      float swayZ = cos( uTime * 0.92 + fWp.z * 0.16 - fWp.x * 0.09 ) * ${(windAmp * 0.72).toFixed(4)};
      float flutter = sin( uTime * 3.85 + fWp.x * 1.45 + fWp.z * 1.15 + fWp.y * 1.7 ) * ${flutterAmp.toFixed(4)};
      transformed.x += ( swayX + flutter ) * wFactor;
      transformed.z += ( swayZ + flutter * 0.75 ) * wFactor;
      transformed.y += sin( uTime * 2.65 + fWp.x * 0.95 + fWp.z * 0.85 ) * ${(flutterAmp * 0.35).toFixed(4)} * wFactor;
    }
  `;
}

/**
 * Patches a Three.js r188 MeshStandardMaterial for AAA botanical alpha-cutout foliage:
 * - 2-frequency world-space GPU wind sway (trunk/bough sway + fine leaf flutter)
 * - Spherical/radial normal blend (aSphereNormal) after <normal_fragment_maps> -> soft fluffy crowns with ZERO dark backfaces
 * - Sun-synced backlit subsurface scattering translucency (chlorophyll warm glow when sun shines through leaves)
 * - Deterministic customProgramCacheKey to avoid shader recompiles
 */
function patchFoliageShader(material, windUniforms, opts = {}) {
  const cacheKey = opts.cacheKey || 'foliage-std-v1';
  const sphereBlend = opts.sphereBlend ?? 0.72;
  const translucency = opts.translucency ?? 0.34;
  const sssR = opts.sssColor ? opts.sssColor[0] : 0.72;
  const sssG = opts.sssColor ? opts.sssColor[1] : 0.90;
  const sssB = opts.sssColor ? opts.sssColor[2] : 0.26;
  const windGlsl = buildFoliageWindGlsl(opts);

  material.customProgramCacheKey = () => cacheKey;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uSunDir = windUniforms.uSunDir;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform vec3 uSunDir;
        attribute vec3 aSphereNormal;
        varying vec3 vSphereNormalView;
        varying vec3 vSunDirView;
        varying float vSunUp;`
      )
      .replace(
        '#include <normal_vertex>',
        `#include <normal_vertex>
        {
          vec3 snObj = aSphereNormal;
          #ifdef USE_INSTANCING
            mat3 snIm = mat3( instanceMatrix );
            snObj /= max( vec3( dot( snIm[ 0 ], snIm[ 0 ] ), dot( snIm[ 1 ], snIm[ 1 ] ), dot( snIm[ 2 ], snIm[ 2 ] ) ), vec3( 1e-6 ) );
            snObj = snIm * snObj;
          #endif
          vec3 snView = normalMatrix * snObj;
          vSphereNormalView = length( snView ) > 1e-4 ? normalize( snView ) : vec3( 0.0, 1.0, 0.0 );
          vec3 sDirV = ( viewMatrix * vec4( uSunDir, 0.0 ) ).xyz;
          vSunDirView = length( sDirV ) > 1e-4 ? normalize( sDirV ) : vec3( 0.0, 1.0, 0.0 );
          vSunUp = smoothstep( -0.04, 0.22, uSunDir.y );
        }`
      )
      .replace('#include <begin_vertex>', windGlsl);

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vSphereNormalView;
        varying vec3 vSunDirView;
        varying float vSunUp;`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec3 sNorm = length( vSphereNormalView ) > 1e-4 ? normalize( vSphereNormalView ) : vec3( 0.0, 1.0, 0.0 );
          vec3 blendedN = mix( normal, sNorm, ${sphereBlend.toFixed(3)} );
          normal = length( blendedN ) > 1e-4 ? normalize( blendedN ) : sNorm;
        }`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        {
          vec3 sunV = length( vSunDirView ) > 1e-4 ? normalize( vSunDirView ) : vec3( 0.0, 1.0, 0.0 );
          float backDot = clamp( dot( -geometryViewDir, sunV ), 0.0, 1.0 );
          float back = backDot * backDot * backDot;
          float wrap = clamp( dot( geometryNormal, sunV ) * 0.45 + 0.55, 0.0, 1.0 );
          float sssAmt = ( back * ${translucency.toFixed(3)} + wrap * ${(translucency * 0.22).toFixed(3)} ) * vSunUp;
          reflectedLight.directDiffuse += diffuseColor.rgb * vec3( ${sssR.toFixed(3)}, ${sssG.toFixed(3)}, ${sssB.toFixed(3)} ) * sssAmt;
        }`
      );
  };
  return material;
}

/**
 * Creates a synced MeshDepthMaterial (RGBADepthPacking + alphaTest + identical GPU wind)
 * so alpha-cutout trees and shrubs cast crisp, dappled leafy shadows!
 */
function createSyncedFoliageDepthMaterial(leafTex, windUniforms, opts = {}) {
  const depthMat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map: leafTex,
    alphaTest: opts.alphaTest ?? 0.45,
    side: THREE.DoubleSide,
  });
  const cacheKey = `${opts.cacheKey || 'foliage-std-v1'}-depth`;
  const windGlsl = buildFoliageWindGlsl(opts);
  depthMat.customProgramCacheKey = () => cacheKey;
  depthMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', windGlsl);
  };
  return depthMat;
}

/**
 * Generates ONE merged BufferGeometry of slightly arched/cupped (2x2 curved) alpha-cutout
 * botanical leaf cards distributed across canopy lobes, featuring:
 * - Spherical/radial blended normals (78% radial + 22% card) + custom `aSphereNormal` attribute
 * - Baked interior canopy AO vertex colors (0.50 deep inner/bottom -> 1.08 outer sunlit tips)
 *   multiplied by subtle natural per-card ±8% warm/olive leaf hue variation.
 */
function buildLeafCardCanopyGeo(lobeSpecs, cardsPerLobe, cardW, cardH, seed = 1.0, opts = {}) {
  const pos = [];
  const norm = [];
  const sphereNorm = [];
  const uv = [];
  const col = [];
  const idx = [];

  const minYClamp = opts.minYClamp ?? -Infinity;
  const archRatio = opts.archRatio ?? 0.14;
  const tiltBias = opts.tiltBias || 'natural';

  // Compute aggregate crown center and vertical span for smooth whole-canopy AO + dome normals
  let cxSum = 0, cySum = 0, czSum = 0;
  let minCanopyY = Infinity, maxCanopyY = -Infinity;
  for (let l = 0; l < lobeSpecs.length; l++) {
    const lb = lobeSpecs[l];
    cxSum += lb.ox;
    cySum += lb.oy;
    czSum += lb.oz;
    if (lb.oy - lb.ry < minCanopyY) minCanopyY = lb.oy - lb.ry;
    if (lb.oy + lb.ry > maxCanopyY) maxCanopyY = lb.oy + lb.ry;
  }
  const crownCx = cxSum / Math.max(1, lobeSpecs.length);
  const crownCy = cySum / Math.max(1, lobeSpecs.length) - (maxCanopyY - minCanopyY) * 0.12;
  const crownCz = czSum / Math.max(1, lobeSpecs.length);
  const canopySpanY = Math.max(0.5, maxCanopyY - minCanopyY);

  const upRef = new THREE.Vector3(0, 1, 0);
  const altRef = new THREE.Vector3(1, 0, 0);
  const outDir = new THREE.Vector3();
  const cRight = new THREE.Vector3();
  const cUp = new THREE.Vector3();
  const cFwd = new THREE.Vector3();
  const euler = new THREE.Euler();
  const quat = new THREE.Quaternion();
  const basisMat = new THREE.Matrix4();
  const cardMat = new THREE.Matrix4();
  const localP = new THREE.Vector3();
  const worldP = new THREE.Vector3();
  const localN = new THREE.Vector3();
  const cardN = new THREE.Vector3();
  const rLobe = new THREE.Vector3();
  const rCrown = new THREE.Vector3();
  const sNorm = new THREE.Vector3();
  const bNorm = new THREE.Vector3();

  let cardCounter = 0;

  for (let li = 0; li < lobeSpecs.length; li++) {
    const lb = lobeSpecs[li];
    const nCards = lb.count ?? cardsPerLobe;
    const wBase = cardW * (lb.wScale ?? 1.0);
    const hBase = cardH * (lb.hScale ?? 1.0);
    const lobeBias = lb.tiltBias || tiltBias;

    for (let ci = 0; ci < nCards; ci++) {
      cardCounter++;
      const s0 = seed * 131.7 + li * 37.3 + ci * 17.9 + cardCounter * 5.1;

      // Fibonacci sphere distribution + deterministic organic jitter
      const uFib = (ci + 0.5) / nCards;
      const phi = Math.acos(1 - 2 * uFib);
      const theta = ci * 2.3999632 + seededRand(s0 * 1.3) * 0.7 + li * 1.1;

      let dirX = Math.sin(phi) * Math.cos(theta);
      let dirY = Math.cos(phi);
      let dirZ = Math.sin(phi) * Math.sin(theta);

      // Keep outer canopy cards rich while tucking ~35% slightly interior for solid lush volume
      const radFrac = ci % 3 === 0
        ? 0.42 + seededRand(s0 * 2.9) * 0.34
        : 0.72 + seededRand(s0 * 3.7) * 0.30;

      const cardCx = lb.ox + dirX * lb.rx * radFrac;
      const cardCy = lb.oy + dirY * lb.ry * radFrac;
      const cardCz = lb.oz + dirZ * lb.rz * radFrac;

      outDir.set(dirX / Math.max(0.2, lb.rx), dirY / Math.max(0.2, lb.ry) + 0.18, dirZ / Math.max(0.2, lb.rz));
      if (outDir.lengthSq() < 1e-6) outDir.set(0, 1, 0);
      outDir.normalize();

      // Build tangent frame aligned to outward lobe normal, then jitter organically
      const ref = Math.abs(outDir.y) > 0.92 ? altRef : upRef;
      cRight.crossVectors(ref, outDir).normalize();
      cUp.crossVectors(outDir, cRight).normalize();
      cFwd.copy(outDir);
      basisMat.makeBasis(cRight, cUp, cFwd);

      let pitchJ, yawJ, rollJ;
      if (lobeBias === 'droop') {
        // Layered weeping Himalayan Deodar Cedar boughs: alternate outward-draping & fuller angled boughs
        // so eye-level Street View AND aerial views see rich feathery conifer foliage with zero flat edge-on gaps!
        const horiz = Math.atan2(dirX, dirZ);
        const droopPitch = ci % 2 === 0
          ? -0.48 + (seededRand(s0 * 4.3) - 0.5) * 0.46
          : 0.18 + (seededRand(s0 * 4.3) - 0.5) * 0.52;
        euler.set(droopPitch, horiz + (seededRand(s0 * 5.7) - 0.5) * 0.78, (seededRand(s0 * 6.1) - 0.5) * 0.42, 'YXZ');
        cardMat.makeRotationFromEuler(euler);
      } else if (lobeBias === 'vertical') {
        // Steep flame-tufted columnar Italian Cypress sprigs
        const horiz = Math.atan2(dirX, dirZ);
        euler.set(-0.18 + (seededRand(s0 * 4.7) - 0.5) * 0.54, horiz + (seededRand(s0 * 5.3) - 0.5) * 0.95, (seededRand(s0 * 6.7) - 0.5) * 0.35, 'YXZ');
        cardMat.makeRotationFromEuler(euler);
      } else if (lobeBias === 'pergola') {
        // Broad overhanging grapevine canopy draping horizontally over beams
        euler.set(-Math.PI * 0.5 + (seededRand(s0 * 4.1) - 0.5) * 0.65, seededRand(s0 * 5.9) * Math.PI * 2, (seededRand(s0 * 6.3) - 0.5) * 0.45, 'YXZ');
        cardMat.makeRotationFromEuler(euler);
      } else {
        pitchJ = (seededRand(s0 * 4.3) - 0.5) * 1.15;
        yawJ = (seededRand(s0 * 5.9) - 0.5) * 1.25;
        rollJ = (seededRand(s0 * 7.1) - 0.5) * Math.PI * 2;
        euler.set(pitchJ, yawJ, rollJ, 'YXZ');
        quat.setFromEuler(euler);
        cardMat.copy(basisMat).multiply(new THREE.Matrix4().makeRotationFromQuaternion(quat));
      }

      const cw = wBase * (0.82 + seededRand(s0 * 8.3) * 0.36);
      const ch = hBase * (0.82 + seededRand(s0 * 9.7) * 0.36);
      const archD = Math.min(cw, ch) * archRatio;

      // Subtle ±8% natural botanical leaf hue shift per card
      const hueR = 1.0 + (seededRand(s0 * 11.1) - 0.46) * 0.15;
      const hueG = 1.0 + (seededRand(s0 * 13.7) - 0.50) * 0.10;
      const hueB = 1.0 + (seededRand(s0 * 17.3) - 0.54) * 0.15;

      const baseV = pos.length / 3;
      // 5-vertex 3D cupped leaf card (4 corners arched back + 1 raised center -> 4 tris/card, 50% fewer tris with identical 3D fullness!)
      const cardVerts = [
        [-1, -1, 0.0, 0.0],
        [1, -1, 1.0, 0.0],
        [1, 1, 1.0, 1.0],
        [-1, 1, 0.0, 1.0],
        [0, 0, 0.5, 0.5],
      ];
      for (let vi = 0; vi < 5; vi++) {
        const [nx, ny, uu, vv] = cardVerts[vi];
        const lx = nx * cw * 0.5;
        const ly = ny * ch * 0.5;
        const lz = -archD * (nx * nx + ny * ny) * 0.5;

        localP.set(lx, ly, lz).applyMatrix4(cardMat);
        worldP.set(cardCx + localP.x, cardCy + localP.y, cardCz + localP.z);
        if (worldP.y < minYClamp) worldP.y = minYClamp;

        const dzdx = -archD * nx / Math.max(0.05, cw * 0.5);
        const dzdy = -archD * ny / Math.max(0.05, ch * 0.5);
        localN.set(-dzdx, -dzdy, 1.0).normalize();
        cardN.copy(localN).transformDirection(cardMat);

        rLobe.set(
          (worldP.x - lb.ox) / Math.max(0.25, lb.rx),
          (worldP.y - lb.oy) / Math.max(0.25, lb.ry) + 0.25,
          (worldP.z - lb.oz) / Math.max(0.25, lb.rz)
        );
        if (rLobe.lengthSq() > 1e-6) rLobe.normalize();
        else rLobe.set(0, 1, 0);

        rCrown.set(
          worldP.x - crownCx,
          (worldP.y - crownCy) * 0.9 + 0.35,
          worldP.z - crownCz
        );
        if (rCrown.lengthSq() > 1e-6) rCrown.normalize();
        else rCrown.set(0, 1, 0);

        sNorm.copy(rLobe).multiplyScalar(0.65).addScaledVector(rCrown, 0.35).normalize();
        if (cardN.dot(sNorm) < 0) cardN.negate();
        bNorm.copy(sNorm).multiplyScalar(0.78).addScaledVector(cardN, 0.22).normalize();

        // Baked interior canopy AO: 0.45 (deep inner/bottom) -> 1.08 (outer sunlit crown tips)
        const dEllip = Math.hypot(
          (worldP.x - lb.ox) / Math.max(0.25, lb.rx),
          (worldP.y - lb.oy) / Math.max(0.25, lb.ry),
          (worldP.z - lb.oz) / Math.max(0.25, lb.rz)
        );
        const yFrac = THREE.MathUtils.clamp((worldP.y - minCanopyY) / canopySpanY, 0, 1);
        const ao = THREE.MathUtils.clamp((lb.aoBase ?? 0.48) + Math.min(1.15, dEllip) * 0.34 + yFrac * 0.26, 0.45, 1.08);

        pos.push(worldP.x, worldP.y, worldP.z);
        norm.push(bNorm.x, bNorm.y, bNorm.z);
        sphereNorm.push(sNorm.x, sNorm.y, sNorm.z);
        uv.push(uu, vv);
        col.push(ao * hueR, ao * hueG, ao * hueB);
      }

      // 4 outward-facing triangles radiating from raised card center
      idx.push(
        baseV + 0, baseV + 1, baseV + 4,
        baseV + 1, baseV + 2, baseV + 4,
        baseV + 2, baseV + 3, baseV + 4,
        baseV + 3, baseV + 0, baseV + 4
      );
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('aSphereNormal', new THREE.Float32BufferAttribute(sphereNorm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds a drooping crossed-card wisteria raceme geometry (with soft radial normals & AO).
 */
function buildHangingRacemeGeo(width = 0.28, height = 0.44, seed = 1.0) {
  const pos = [];
  const norm = [];
  const sphereNorm = [];
  const uv = [];
  const col = [];
  const idx = [];

  for (let p = 0; p < 2; p++) {
    const yaw = p * Math.PI * 0.5 + seed * 0.35;
    const ca = Math.cos(yaw), sa = Math.sin(yaw);
    const baseV = pos.length / 3;
    for (let iy = 0; iy <= 2; iy++) {
      const vv = iy * 0.5; // 0 bottom tip -> 1 top stem
      const y = (vv - 0.5) * height;
      const bow = Math.sin(vv * Math.PI) * 0.045;
      for (let ix = 0; ix <= 2; ix++) {
        const uu = ix * 0.5;
        const xLocal = (uu - 0.5) * width;
        const zLocal = bow - Math.abs(uu - 0.5) * 0.03;
        const wx = xLocal * ca + zLocal * sa;
        const wz = -xLocal * sa + zLocal * ca;
        const sLen = Math.hypot(wx, 0.18 + vv * 0.25, wz) || 1;
        const snx = wx / sLen, sny = (0.18 + vv * 0.25) / sLen, snz = wz / sLen;
        const ao = THREE.MathUtils.lerp(0.84, 1.05, vv);
        pos.push(wx, y, wz);
        norm.push(snx, sny, snz);
        sphereNorm.push(snx, sny, snz);
        uv.push(uu, vv);
        col.push(ao, ao, ao);
      }
    }
    for (let qy = 0; qy < 2; qy++) {
      for (let qx = 0; qx < 2; qx++) {
        const i00 = baseV + qy * 3 + qx;
        const i10 = i00 + 1;
        const i01 = i00 + 3;
        const i11 = i01 + 1;
        idx.push(i00, i10, i11, i00, i11, i01);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('aSphereNormal', new THREE.Float32BufferAttribute(sphereNorm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds a single merged branching tree trunk + flared root base + angled forked limbs
 * with clean cylindrical UVs ready for bark diffuse + normal maps.
 */
function buildBranchingTrunkGeo(trunkH, rBot, rTop, branches = [], radialSegs = 8, opts = {}) {
  const pos = [];
  const norm = [];
  const uv = [];
  const idx = [];

  const yStart = opts.yStart ?? -0.42;
  const hSegs = opts.heightSegs ?? 5;
  const tileH = opts.tileH ?? 2.2;
  const rootFlare = opts.rootFlare ?? 0.34;
  const bendX = opts.bendX ?? 0.08;
  const bendZ = opts.bendZ ?? -0.05;

  function appendTube(pts, radii, sides, uvScaleV = tileH, flareBot = false) {
    const baseV = pos.length / 3;
    const up = new THREE.Vector3(0, 1, 0);
    const alt = new THREE.Vector3(1, 0, 0);
    const tang = new THREE.Vector3();
    const right = new THREE.Vector3();
    const binorm = new THREE.Vector3();
    let distAcc = 0;

    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (i > 0) distAcc += p.distanceTo(pts[i - 1]);
      if (i === 0) tang.subVectors(pts[1], p).normalize();
      else if (i === pts.length - 1) tang.subVectors(p, pts[i - 1]).normalize();
      else tang.subVectors(pts[i + 1], pts[i - 1]).normalize();

      const ref = Math.abs(tang.y) > 0.92 ? alt : up;
      right.crossVectors(ref, tang).normalize();
      binorm.crossVectors(tang, right).normalize();

      const t = i / (pts.length - 1);
      const rBase = radii[i];
      const vCoord = distAcc / Math.max(0.3, uvScaleV);

      for (let s = 0; s <= sides; s++) {
        const frac = s / sides;
        const a = frac * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        const buttress = flareBot && t < 0.25
          ? 1.0 + rootFlare * Math.pow(1.0 - t / 0.25, 2.0) * (1.0 + 0.16 * Math.sin(a * 4.0 + 0.5))
          : 1.0;
        const r = rBase * buttress;
        const nx = right.x * ca + binorm.x * sa;
        const ny = right.y * ca + binorm.y * sa;
        const nz = right.z * ca + binorm.z * sa;
        pos.push(p.x + nx * r, p.y + ny * r, p.z + nz * r);
        norm.push(nx, ny, nz);
        uv.push(frac * 2.0, vCoord);
      }

      if (i > 0) {
        const ring = sides + 1;
        const r0 = baseV + (i - 1) * ring;
        const r1 = baseV + i * ring;
        for (let s = 0; s < sides; s++) {
          idx.push(r0 + s, r0 + s + 1, r1 + s, r0 + s + 1, r1 + s + 1, r1 + s);
        }
      }
    }
  }

  // Main trunk centerline
  const trunkPts = [];
  const trunkRadii = [];
  for (let i = 0; i <= hSegs; i++) {
    const t = i / hSegs;
    const y = THREE.MathUtils.lerp(yStart, trunkH, t);
    const curve = Math.sin(t * Math.PI);
    trunkPts.push(new THREE.Vector3(curve * bendX, y, curve * bendZ));
    trunkRadii.push(THREE.MathUtils.lerp(rBot, rTop, Math.pow(t, 0.85)));
  }
  appendTube(trunkPts, trunkRadii, radialSegs, tileH, rootFlare > 0);

  // Forked primary limbs extending into the canopy lobes
  for (let bi = 0; bi < branches.length; bi++) {
    const br = branches[bi];
    const bYaw = br.yaw ?? (bi * 2.1);
    const bPitch = br.pitch ?? 0.65; // radians above horizontal (negative = drooping cedar bough!)
    const bLen = br.len ?? 2.4;
    const droop = br.droop ?? 0.0;
    const cy = Math.cos(bYaw), sy = Math.sin(bYaw);
    const cp = Math.cos(bPitch), sp = Math.sin(bPitch);
    const startT = THREE.MathUtils.clamp((br.startY - yStart) / Math.max(0.5, trunkH - yStart), 0, 1);
    const originX = Math.sin(startT * Math.PI) * bendX;
    const originZ = Math.sin(startT * Math.PI) * bendZ;

    const bPts = [];
    const bRadii = [];
    const bSegs = 2;
    for (let s = 0; s <= bSegs; s++) {
      const f = s / bSegs;
      const dist = f * bLen;
      const bx = originX + cy * cp * dist;
      const bz = originZ + sy * cp * dist;
      const by = br.startY + sp * dist - droop * f * f * bLen;
      bPts.push(new THREE.Vector3(bx, by, bz));
      bRadii.push(THREE.MathUtils.lerp(br.rStart ?? rTop * 0.65, br.rEnd ?? 0.032, f));
    }
    appendTube(bPts, bRadii, 5, tileH * 0.85, false);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds a tapered fibrous Chinese Windmill Fan Palm trunk with flared base and shaggy crown collar.
 */
function buildPalmTrunkAndCollarGeo(trunkH = 6.25, rBot = 0.34, rTop = 0.21) {
  const pos = [];
  const norm = [];
  const uv = [];
  const idx = [];

  const yStart = -0.35;
  const segsY = 10;
  const sides = 9;
  for (let i = 0; i <= segsY; i++) {
    const t = i / segsY;
    const y = THREE.MathUtils.lerp(yStart, trunkH, t);
    // Subtle organic S-lean + flared root + shaggy crown bulge near top
    const leanX = Math.sin(t * Math.PI * 0.9) * 0.16;
    const leanZ = Math.cos(t * Math.PI * 0.7) * 0.08 - 0.08;
    const rootBoost = t < 0.18 ? 1.0 + 0.30 * Math.pow(1.0 - t / 0.18, 2.0) : 1.0;
    const collarBoost = t > 0.86 ? 1.0 + Math.sin(((t - 0.86) / 0.14) * Math.PI) * 0.38 : 1.0;
    const ringStep = 1.0 + (i % 2 === 0 ? 0.035 : -0.025);
    const r = THREE.MathUtils.lerp(rBot, rTop, t) * rootBoost * collarBoost * ringStep;

    for (let s = 0; s <= sides; s++) {
      const f = s / sides;
      const a = f * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      pos.push(leanX + ca * r, y, leanZ + sa * r);
      norm.push(ca, 0.08, sa);
      uv.push(f * 2.0, (y - yStart) / 1.45);
    }
    if (i > 0) {
      const ring = sides + 1;
      const r0 = (i - 1) * ring;
      const r1 = i * ring;
      for (let s = 0; s < sides; s++) {
        idx.push(r0 + s, r0 + s + 1, r1 + s, r0 + s + 1, r1 + s + 1, r1 + s);
      }
    }
  }

  // Shaggy dead-petiole collar stubs right under the green frond crown
  const stubCount = 12;
  for (let k = 0; k < stubCount; k++) {
    const a = (k / stubCount) * Math.PI * 2 + 0.2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const px = -sa, pz = ca;
    const topX = 0.05 + ca * (rTop * 1.12);
    const topZ = -0.04 + sa * (rTop * 1.12);
    const topY = trunkH - 0.25 - (k % 2) * 0.16;
    const botX = topX + ca * 0.22;
    const botZ = topZ + sa * 0.22;
    const botY = topY - 0.42;
    const hw = 0.075;
    const bv = pos.length / 3;
    pos.push(
      topX - px * hw, topY, topZ - pz * hw,
      topX + px * hw, topY, topZ + pz * hw,
      botX + px * hw * 0.45, botY, botZ + pz * hw * 0.45,
      botX - px * hw * 0.45, botY, botZ - pz * hw * 0.45
    );
    for (let j = 0; j < 4; j++) norm.push(ca, -0.25, sa);
    uv.push(0, 1, 1, 1, 1, 0, 0, 0);
    idx.push(bv, bv + 1, bv + 2, bv, bv + 2, bv + 3);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds 18 curved 4-segment V-folded arched fan palm fronds mapped cleanly to `foliage.palm`
 * (petiole at v=0 -> radiating serrated fan blade tips at v=1), with radial normals & AO.
 */
function buildPalmFrondsGeo() {
  const pos = [];
  const norm = [];
  const sphereNorm = [];
  const uv = [];
  const col = [];
  const idx = [];

  const tiers = [
    { count: 7, rad: 3.05, baseY: 5.98, midLift: 0.54, tipDrop: 1.42, maxW: 2.30, aOff: 0.0, aoBase: 0.64 },
    { count: 6, rad: 2.68, baseY: 6.18, midLift: 0.94, tipDrop: 0.68, maxW: 2.08, aOff: 0.44, aoBase: 0.76 },
    { count: 5, rad: 2.15, baseY: 6.32, midLift: 1.24, tipDrop: 0.14, maxW: 1.72, aOff: 0.88, aoBase: 0.88 },
  ];

  const segs = 4;
  const sNorm = new THREE.Vector3();

  for (let ti = 0; ti < tiers.length; ti++) {
    const tr = tiers[ti];
    for (let f = 0; f < tr.count; f++) {
      const seed = ti * 31.7 + f * 13.3;
      const a = (f / tr.count) * Math.PI * 2 + tr.aOff + (seededRand(seed) - 0.5) * 0.22;
      const ca = Math.cos(a), sa = Math.sin(a);
      const px = -sa, pz = ca;
      const rad = tr.rad * (0.90 + seededRand(seed * 2.1) * 0.20);
      const maxW = tr.maxW * (0.92 + seededRand(seed * 3.7) * 0.16);
      const hueR = 1.0 + (seededRand(seed * 5.1) - 0.5) * 0.12;
      const hueG = 1.0 + (seededRand(seed * 7.3) - 0.5) * 0.08;
      const hueB = 1.0 + (seededRand(seed * 9.7) - 0.5) * 0.12;

      const baseV = pos.length / 3;
      for (let s = 0; s <= segs; s++) {
        const t = s / segs; // 0 = trunk crown petiole, 1 = arched fan tip
        const dist = t * rad;
        const cy = tr.baseY + Math.sin(t * Math.PI * 0.82) * tr.midLift - Math.pow(t, 2.2) * tr.tipDrop;
        // Full 1:1 width matching palm_frond.png alpha-cutout thorny petiole (v=0..0.32) & wide 240° fan blade!
        const halfW = maxW * 0.5 * (0.94 + Math.sin(t * Math.PI) * 0.08);
        const vFoldDrop = halfW * 0.15; // gentle 3D V-rib arch across frond width
        const ao = THREE.MathUtils.clamp(tr.aoBase + t * 0.32, 0.56, 1.08);

        // 3 vertices across width: left (u=0), center spine (u=0.5), right (u=1)
        const offsets = [
          [-halfW, -vFoldDrop, 0.0],
          [0.0, 0.04, 0.5],
          [halfW, -vFoldDrop, 1.0],
        ];
        for (let k = 0; k < 3; k++) {
          const [lat, dy, u] = offsets[k];
          const vx = 0.05 + ca * dist + px * lat;
          const vy = cy + dy;
          const vz = -0.04 + sa * dist + pz * lat;
          sNorm.set(ca * 0.55 + (px * (u - 0.5)) * 0.35, 0.82 + (1 - t) * 0.25, sa * 0.55 + (pz * (u - 0.5)) * 0.35).normalize();
          pos.push(vx, vy, vz);
          norm.push(sNorm.x, sNorm.y, sNorm.z);
          sphereNorm.push(sNorm.x, sNorm.y, sNorm.z);
          uv.push(u, t);
          col.push(ao * hueR, ao * hueG, ao * hueB);
        }

        if (s > 0) {
          const r0 = baseV + (s - 1) * 3;
          const r1 = baseV + s * 3;
          idx.push(
            r0, r0 + 1, r1 + 1, r0, r1 + 1, r1,
            r0 + 1, r0 + 2, r1 + 2, r0 + 1, r1 + 2, r1 + 1
          );
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('aSphereNormal', new THREE.Float32BufferAttribute(sphereNorm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds a 3-crossed slightly curved grass/weed tuft geometry for curb & retaining wall bases.
 */
function buildGrassTuftGeo(width = 0.56, height = 0.34) {
  const pos = [];
  const norm = [];
  const sphereNorm = [];
  const uv = [];
  const col = [];
  const idx = [];

  for (let p = 0; p < 3; p++) {
    const yaw = (p / 3) * Math.PI + 0.25;
    const ca = Math.cos(yaw), sa = Math.sin(yaw);
    const baseV = pos.length / 3;
    for (let iy = 0; iy <= 2; iy++) {
      const vv = iy * 0.5; // 0 ground -> 1 tip
      const y = vv * height;
      const bow = vv * vv * 0.08;
      const ao = THREE.MathUtils.lerp(0.60, 1.06, vv);
      for (let ix = 0; ix <= 1; ix++) {
        const uu = ix;
        const lx = (uu - 0.5) * width * (1.0 + vv * 0.18);
        const lz = bow;
        const wx = lx * ca + lz * sa;
        const wz = -lx * sa + lz * ca;
        pos.push(wx, y, wz);
        norm.push(0, 1, 0);
        sphereNorm.push(wx * 0.3, 0.95, wz * 0.3);
        uv.push(uu, vv);
        col.push(ao, ao, ao);
      }
    }
    for (let qy = 0; qy < 2; qy++) {
      const r0 = baseV + qy * 2;
      const r1 = r0 + 2;
      idx.push(r0, r0 + 1, r1 + 1, r0, r1 + 1, r1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('aSphereNormal', new THREE.Float32BufferAttribute(sphereNorm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds a multi-petal radial bouquet geometry for flower kiosk buckets (zero icosahedrons!).
 */
function makeFlowerBouquetGeo(radius = 0.20, seed = 1.0) {
  const pos = [];
  const norm = [];
  const uv = [];
  const idx = [];
  const blooms = 11;
  for (let b = 0; b < blooms; b++) {
    const phi = Math.acos(1 - 0.72 * ((b + 0.5) / blooms));
    const theta = b * 2.39996 + seed;
    const cx = Math.sin(phi) * Math.cos(theta) * radius * 0.72;
    const cy = Math.cos(phi) * radius * 0.65;
    const cz = Math.sin(phi) * Math.sin(theta) * radius * 0.72;
    const petals = 5;
    const pr = radius * (0.34 + seededRand(seed * 7 + b) * 0.12);
    const centerIdx = pos.length / 3;
    const nl = Math.hypot(cx, cy + 0.1, cz) || 1;
    const nx = cx / nl, ny = (cy + 0.1) / nl, nz = cz / nl;
    const tx = -nz, tz = nx;
    const tLen = Math.hypot(tx, tz) || 1;
    const ux = tx / tLen, uz = tz / tLen;
    const vx = -ny * uz, vy = ux * nz - uz * nx, vz = ny * ux;

    pos.push(cx + nx * 0.02, cy + ny * 0.02, cz + nz * 0.02);
    norm.push(nx, ny, nz);
    uv.push(0.5, 0.5);

    for (let p = 0; p < petals; p++) {
      const a = (p / petals) * Math.PI * 2 + b * 0.4;
      const ca = Math.cos(a) * pr, sa = Math.sin(a) * pr;
      pos.push(cx + ux * ca + vx * sa, cy + vy * sa, cz + uz * ca + vz * sa);
      norm.push(nx, ny, nz);
      uv.push(0.5 + Math.cos(a) * 0.45, 0.5 + Math.sin(a) * 0.45);
    }
    for (let p = 0; p < petals; p++) {
      idx.push(centerIdx, centerIdx + 1 + p, centerIdx + 1 + ((p + 1) % petals));
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

// ============================================================================
// SCULPTED BEVELED AUTOMOTIVE PROFILE BUILDERS (ExtrudeGeometry + Wheel Wells)
// Local +Z = Front, Local -Z = Rear, Local +Y = Up, Local ±X = Width
// ============================================================================

function extrudeCarProfile(shape, totalWidth, bevelT = 0.085, bevelS = 0.065, bevelSegs = 2, curveSegs = 5) {
  const depth = Math.max(0.12, totalWidth - 2 * bevelT);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevelT,
    bevelSize: bevelS,
    bevelSegments: bevelSegs,
    curveSegments: curveSegs,
  });
  // Center along Z extrusion depth, then rotate -PI/2 around Y so 2D +X -> local +Z (front)
  geo.translate(0, 0, -depth * 0.5);
  geo.rotateY(-Math.PI / 2);
  geo.computeBoundingSphere();
  return geo;
}

function buildRoundedTireGeo(outerR = 0.33, rimR = 0.21, width = 0.23, segs = 12) {
  const hw = width * 0.5;
  const ch = 0.032; // rounded tread shoulder bevel
  const pts = [
    new THREE.Vector2(rimR, -hw + 0.01),
    new THREE.Vector2(outerR - ch, -hw),
    new THREE.Vector2(outerR, -hw + ch),
    new THREE.Vector2(outerR, hw - ch),
    new THREE.Vector2(outerR - ch, hw),
    new THREE.Vector2(rimR, hw - 0.01),
  ];
  const geo = new THREE.LatheGeometry(pts, segs);
  geo.rotateZ(Math.PI / 2); // align axle along local X
  return geo;
}

function buildFiveSpokeAlloyGeo(rimR = 0.215, width = 0.235) {
  const tmpGroup = new THREE.Group();
  const dummyMat = new THREE.MeshBasicMaterial();
  // Outer rim barrel lip
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(rimR, rimR, width, 12, 1, true), dummyMat);
  barrel.rotation.z = Math.PI / 2;
  tmpGroup.add(barrel);
  // Recessed inner center hub cap on both faces
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(rimR * 0.28, rimR * 0.30, width * 0.96, 8), dummyMat);
  hub.rotation.z = Math.PI / 2;
  tmpGroup.add(hub);
  // 5 sculpted alloy spokes on both wheel faces
  for (let s = 0; s < 5; s++) {
    const a = (s / 5) * Math.PI * 2;
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(width * 0.94, rimR * 0.88, rimR * 0.19), dummyMat);
    spoke.position.set(0, Math.cos(a) * rimR * 0.45, Math.sin(a) * rimR * 0.45);
    spoke.rotation.x = a;
    tmpGroup.add(spoke);
  }
  mergeStaticGroupByMaterial(tmpGroup);
  const merged = tmpGroup.children[0].geometry;
  dummyMat.dispose();
  return merged;
}

function makeGeorgianPlateTexture() {
  return makeCanvasTex(256, 64, (ctx, w, h) => {
    ctx.fillStyle = '#f2f3ee';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#1f2328';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, w - 4, h - 4);
    // EU-style Georgian blue left strip with flag micro-bar & "GE"
    ctx.fillStyle = '#164ca8';
    ctx.fillRect(4, 4, 34, h - 8);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(9, 10, 24, 15);
    ctx.fillStyle = '#d42222';
    ctx.fillRect(19, 10, 4, 15);
    ctx.fillRect(9, 16, 24, 3);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 17px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('GE', 21, 44);
    // Crisp Georgian plate letters & digits
    ctx.fillStyle = '#15181c';
    ctx.font = 'bold 34px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('TK-418-GE', 146, h * 0.54);
  });
}

function makeMarshrutkaRouteTexture() {
  return makeCanvasTex(256, 96, (ctx, w, h) => {
    ctx.fillStyle = '#f5d44c';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#202224';
    ctx.lineWidth = 5;
    ctx.strokeRect(3, 3, w - 6, h - 6);
    ctx.fillStyle = '#14171a';
    ctx.font = 'bold 42px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('30', 16, h * 0.52);
    ctx.font = 'bold 24px "Noto Sans Georgian", sans-serif';
    ctx.fillText('ქუთაისი', 86, h * 0.36);
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText('KUTAISI', 86, h * 0.72);
  });
}

function makeTaxiSignTexture() {
  return makeCanvasTex(128, 48, (ctx, w, h) => {
    ctx.fillStyle = '#f4c72e';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#1d1f21';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, w - 4, h - 4);
    ctx.fillStyle = '#16181a';
    ctx.font = 'bold 28px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('TAXI', w * 0.5, h * 0.54);
  });
}

function buildVehicleProfileGeos() {
  function makeLowerBodyWithArches(ptsFrontToRear, sillY, rearZ, frontZ, archR, archCy, totalW, bevelT = 0.085, bevelS = 0.055) {
    // Bottom edge walks rear -> front with semicircular wheel-well arch cutouts,
    // then ptsFrontToRear walks front nose -> hood -> beltline -> rear deck cleanly!
    const sh = new THREE.Shape();
    const frontX = ptsFrontToRear[0][0];
    const backX = ptsFrontToRear[ptsFrontToRear.length - 1][0];
    sh.moveTo(backX, sillY + 0.06);
    sh.quadraticCurveTo(backX + 0.04, sillY, backX + 0.14, sillY);
    sh.lineTo(rearZ - archR, sillY);
    sh.absarc(rearZ, archCy, archR, Math.PI, 0, true);
    sh.lineTo(frontZ - archR, sillY);
    sh.absarc(frontZ, archCy, archR, Math.PI, 0, true);
    sh.lineTo(frontX - 0.14, sillY);
    sh.quadraticCurveTo(frontX - 0.04, sillY, frontX, sillY + 0.06);
    for (let i = 0; i < ptsFrontToRear.length; i++) {
      const [px, py, cx, cy] = ptsFrontToRear[i];
      if (cx !== undefined && cy !== undefined) {
        sh.quadraticCurveTo(cx, cy, px, py);
      } else {
        sh.lineTo(px, py);
      }
    }
    sh.closePath();
    return extrudeCarProfile(sh, totalW, bevelT, bevelS);
  }

  function makeCabinExtrude(pts, totalW, bevelT = 0.075, bevelS = 0.05, bevelSegs = 2, curveSegs = 5) {
    const sh = new THREE.Shape();
    sh.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      const [px, py, cx, cy] = pts[i];
      if (cx !== undefined && cy !== undefined) sh.quadraticCurveTo(cx, cy, px, py);
      else sh.lineTo(px, py);
    }
    sh.closePath();
    return extrudeCarProfile(sh, totalW, bevelT, bevelS, bevelSegs, curveSegs);
  }

  function makeContourGlassPair(cabinPts, cabinW, sideInsetEnds = 0.14) {
    // cabinPts = [[rearBotX, botY], [rearTopX, topY, rCx, rCy], [frontTopX, topY, fCx, fCy], [frontBotX, botY, aCx, aCy]]
    const [p0, p1, p2, p3] = cabinPts;
    const botY = p0[1] + 0.10;
    const topY = Math.min(p1[1], p2[1]) - 0.065;
    // Side window contour follows exact curved roof & pillar rakes, inset from ends so A/C pillars stay painted!
    const sPts = [
      [p0[0] + sideInsetEnds, botY],
      [p1[0] + sideInsetEnds * 0.55, topY, (p1[2] ?? p1[0]) + sideInsetEnds * 0.72, (p1[3] ?? topY) - 0.05],
      [p2[0] - sideInsetEnds * 0.55, topY, (p2[2] ?? p2[0]), Math.min(topY + 0.03, (p2[3] ?? topY) - 0.055)],
      [p3[0] - sideInsetEnds, botY, (p3[2] ?? p3[0]) - sideInsetEnds * 0.72, (p3[3] ?? botY) - 0.04],
    ];
    const sideGlass = makeCabinExtrude(sPts, cabinW + 0.026, 0.016, 0.01, 1, 4);

    // Front + rear wrap-around windshield contour clearing cabin bevelSize (0.05m) cleanly flush on ALL 5 profiles!
    const wPts = [
      [p0[0] - 0.068, botY],
      [p1[0] - 0.060, topY - 0.01, (p1[2] ?? p1[0]) - 0.066, (p1[3] ?? topY) - 0.04],
      [p2[0] + 0.060, topY - 0.01, (p2[2] ?? p2[0]), topY + 0.012],
      [p3[0] + 0.068, botY, (p3[2] ?? p3[0]) + 0.066, (p3[3] ?? botY) - 0.04],
    ];
    const windGlass = makeCabinExtrude(wPts, cabinW - 0.16, 0.016, 0.01, 1, 4);
    return { sideGlass, windGlass };
  }

  // 1. European Sedan (L=4.52, W=1.80, beltY=0.84, roofY=1.43)
  const sedanLower = makeLowerBodyWithArches(
    [
      [2.18, 0.54],
      [2.02, 0.72, 2.18, 0.68],
      [0.92, 0.84, 1.54, 0.82],
      [-1.44, 0.85],
      [-2.14, 0.80, -1.92, 0.84],
      [-2.18, 0.56, -2.18, 0.72],
    ],
    0.29, -1.36, 1.38, 0.37, 0.31, 1.80, 0.085, 0.055
  );
  const sedanCabPts = [
    [-1.46, 0.78],
    [-0.86, 1.36, -1.18, 1.24],
    [0.34, 1.38, -0.24, 1.42],
    [1.00, 0.78, 0.68, 1.14],
  ];
  const sedanCabin = makeCabinExtrude(sedanCabPts, 1.52, 0.075, 0.05);
  const sedanGlass = makeContourGlassPair(sedanCabPts, 1.52, 0.15);

  // 2. Compact Hatchback (L=3.94, W=1.73, beltY=0.83, roofY=1.49)
  const hatchLower = makeLowerBodyWithArches(
    [
      [1.90, 0.52],
      [1.76, 0.70, 1.90, 0.66],
      [0.86, 0.82, 1.38, 0.80],
      [-1.82, 0.82],
      [-1.88, 0.58, -1.88, 0.74],
    ],
    0.28, -1.20, 1.22, 0.35, 0.30, 1.73, 0.08, 0.05
  );
  const hatchCabPts = [
    [-1.78, 0.76],
    [-1.48, 1.41, -1.72, 1.22],
    [0.24, 1.43, -0.62, 1.48],
    [0.92, 0.76, 0.60, 1.15],
  ];
  const hatchCabin = makeCabinExtrude(hatchCabPts, 1.46, 0.075, 0.05);
  const hatchGlass = makeContourGlassPair(hatchCabPts, 1.46, 0.14);

  // 3. Crossover SUV (L=4.48, W=1.90, beltY=0.96, roofY=1.68)
  const suvLower = makeLowerBodyWithArches(
    [
      [2.16, 0.64],
      [2.02, 0.88, 2.16, 0.82],
      [0.95, 0.96, 1.58, 0.95],
      [-2.08, 0.94],
      [-2.14, 0.68, -2.14, 0.86],
    ],
    0.34, -1.34, 1.38, 0.41, 0.35, 1.90, 0.09, 0.055
  );
  const suvCabPts = [
    [-2.02, 0.90],
    [-1.82, 1.60, -1.98, 1.40],
    [0.36, 1.62, -0.70, 1.66],
    [1.02, 0.90, 0.70, 1.30],
  ];
  const suvCabin = makeCabinExtrude(suvCabPts, 1.62, 0.08, 0.05);
  const suvGlass = makeContourGlassPair(suvCabPts, 1.62, 0.14);

  // 4. Mercedes Sprinter / Ford Transit Marshrutka Van (L=5.45, W=2.06, roofY=2.30)
  const marshLower = makeLowerBodyWithArches(
    [
      [2.64, 0.66],
      [2.52, 0.94, 2.64, 0.86],
      [1.76, 1.12, 2.24, 1.08],
      [-2.58, 1.12],
      [-2.62, 0.78, -2.62, 1.02],
    ],
    0.35, -1.72, 1.68, 0.41, 0.36, 2.06, 0.09, 0.055
  );
  const marshCabPts = [
    [-2.58, 1.06],
    [-2.50, 2.18, -2.58, 2.06],
    [1.14, 2.22, -0.68, 2.27],
    [1.82, 1.06, 1.54, 1.84],
  ];
  const marshCabin = makeCabinExtrude(marshCabPts, 1.90, 0.085, 0.055);
  const marshGlass = makeContourGlassPair(marshCabPts, 1.90, 0.16);

  // 5. Delivery / Passenger Van (Vito / Caddy style, L=4.42, W=1.86, roofY=1.92)
  const vanLower = makeLowerBodyWithArches(
    [
      [2.14, 0.60],
      [2.00, 0.84, 2.14, 0.78],
      [1.30, 1.00, 1.74, 0.96],
      [-2.08, 1.00],
      [-2.12, 0.72, -2.12, 0.92],
    ],
    0.32, -1.36, 1.36, 0.38, 0.33, 1.86, 0.085, 0.055
  );
  const vanCabPts = [
    [-2.06, 0.94],
    [-1.96, 1.82, -2.06, 1.68],
    [0.72, 1.85, -0.62, 1.90],
    [1.38, 0.94, 1.10, 1.50],
  ];
  const vanCabin = makeCabinExtrude(vanCabPts, 1.68, 0.08, 0.05);
  const vanGlass = makeContourGlassPair(vanCabPts, 1.68, 0.15);

  return {
    sedan: { lower: sedanLower, cabin: sedanCabin, ...sedanGlass },
    hatchback: { lower: hatchLower, cabin: hatchCabin, ...hatchGlass },
    suv: { lower: suvLower, cabin: suvCabin, ...suvGlass },
    marshrutka: { lower: marshLower, cabin: marshCabin, ...marshGlass },
    van: { lower: vanLower, cabin: vanCabin, ...vanGlass },
  };
}

/**
 * Builds STRICT "NOTHING EXTRA" real Street-View streetscape for the Tskaltubo micro-zone:
 * - ZERO invented bike-share docks (docks: []), ZERO invented fountains, ZERO fake NYC props
 * - Continuous roadside retaining walls & fences aligned to real Lado Avaliani St curbs:
 *     * East Avaliani stepped cut-limestone retaining walls + curved U-shaped wrought-iron grilles + ivy & purple wisteria
 *     * Sanatorium Miner tall tan stone-block compound wall + vertical concrete pilasters + rusted arched gate
 *     * West Avaliani weathered maroon corrugated metal fence on curb, turquoise panel fence under grapevine pergola, dense trimmed privet hedge
 * - Weathered concrete & wooden utility poles + ceramic insulators + meter boxes + continuous multi-strand sagging overhead cables + Georgian yellow overhead gas pipe arches
 * - Curved galvanized LED streetlamps, twin-head Bazaar lamps, overhead traffic signal gantries with digital green countdown, authentic Georgian traffic signs
 * - Real Tskaltubo sidewalk props: red flower/press kiosk umbrella, PayBoxes, black municipal info kiosk, wooden/cast-iron benches, blue/black wheeled dumpsters & wire cage, bazaar umbrellas/crates
 * - Realistic multi-part sculpted Georgian sedans, hatchbacks, SUVs, yellow-topped taxis & white/burgundy marshrutka minibuses
 * - Multi-layered Colchis subtropical flora: columnar Italian cypresses, Himalayan deodar cedars, whitewashed-trunk Rustaveli pines, shaggy Chinese windmill fan palms, multi-cluster plane/fig trees & dense backyard shrubs
 * - Strolling Georgian locals on sidewalks & park paths
 */
export function buildPropsAndLife(worldData, terrain, roadsApi, landmarksApi, quality = 'standard') {
  const root = new THREE.Group();
  root.name = 'tskaltubo-props-and-life';

  const density = quality === 'low' ? 0.65 : quality === 'high' ? 1.2 : 1.0;
  const textures = roadsApi?.textures || {};
  const bump = textures.bump || {};
  const normTex = textures.normals || {};
  const ormTex = textures.orm || {};
  const folTex = resolveFoliageTextures(textures);
  const foliageUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.32, 0.78, 0.54).normalize() },
  };
  const bounds = worldData.bounds || {
    xMin: terrain.xMin,
    xMax: terrain.xMax,
    zNorth: terrain.zNorth,
    zSouth: terrain.zSouth,
  };
  const mf = worldData.microFeatures || {};
  const lmByKey = landmarksApi.landmarksByKey || {};
  const roadsById = new Map();
  for (const r of worldData.roads || []) roadsById.set(Number(r.id), r);

  // Polyline sampler returning points every `stepM` meters along an OSM road
  function sampleRoadWay(roadId, stepM = 2.4) {
    const r = roadsById.get(Number(roadId));
    if (!r || !r.pts || r.pts.length < 2) return [];
    const pts = r.pts.map((p) => (Array.isArray(p) ? [p[0], p[1]] : [p.x, p.z]));
    const widthM = r.widthM || 7.0;
    const cumDist = [0];
    for (let i = 1; i < pts.length; i++) {
      cumDist.push(cumDist[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    }
    const totalLen = cumDist[cumDist.length - 1];
    if (totalLen < 1) return [];

    const samples = [];
    let segIdx = 0;
    for (let d = 0; d <= totalLen; d += stepM) {
      while (segIdx < pts.length - 2 && cumDist[segIdx + 1] < d) segIdx++;
      const segLen = Math.max(1e-4, cumDist[segIdx + 1] - cumDist[segIdx]);
      const t = THREE.MathUtils.clamp((d - cumDist[segIdx]) / segLen, 0, 1);
      const x = pts[segIdx][0] + (pts[segIdx + 1][0] - pts[segIdx][0]) * t;
      const z = pts[segIdx][1] + (pts[segIdx + 1][1] - pts[segIdx][1]) * t;
      const dx = (pts[segIdx + 1][0] - pts[segIdx][0]) / segLen;
      const dz = (pts[segIdx + 1][1] - pts[segIdx][1]) / segLen;
      // Left normal (-dz, dx)
      samples.push({ x, z, dx, dz, nx: -dz, nz: dx, dist: d, widthM, angle: Math.atan2(dx, dz) });
    }
    return samples;
  }

  function pointOnRoad(roadId, targetDist, side = 1, sideOffset = 6.0) {
    const r = roadsById.get(Number(roadId));
    if (!r || !r.pts || r.pts.length < 2) return null;
    let accum = 0;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const [x0, z0] = r.pts[i];
      const [x1, z1] = r.pts[i + 1];
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 0.05) continue;
      if (accum + len >= targetDist || i === r.pts.length - 2) {
        const t = THREE.MathUtils.clamp((targetDist - accum) / len, 0, 1);
        const dx = (x1 - x0) / len;
        const dz = (z1 - z0) / len;
        const nx = -dz;
        const nz = dx;
        const cx = x0 + dx * len * t;
        const cz = z0 + dz * len * t;
        const x = cx + nx * side * sideOffset;
        const z = cz + nz * side * sideOffset;
        return {
          x,
          z,
          y: terrain.getHeight(x, z),
          cx,
          cz,
          dx,
          dz,
          nx: nx * side,
          nz: nz * side,
          angle: Math.atan2(dx, dz),
        };
      }
      accum += len;
    }
    return null;
  }

  // Exact building & area clearance checks
  const colliders = landmarksApi.colliders || [];
  function isClearOfBuildings(x, z, pad = 2.8) {
    const padSq = pad * pad;
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      const dx = x - c.cx;
      const dz = z - c.cz;
      const maxR = c.r + pad + 1.5;
      if (dx * dx + dz * dz > maxR * maxR) continue;
      if (pointInFlatPoly(x, z, c.pts)) {
        let inHole = false;
        for (const h of c.holes || []) {
          if (h.length >= 6 && pointInFlatPoly(x, z, h) && distSqToFlatPolyEdges(x, z, h) > padSq) {
            inHole = true;
            break;
          }
        }
        if (!inHole) return false;
      }
      if (distSqToFlatPolyEdges(x, z, c.pts) < padSq) return false;
    }
    return true;
  }

  const exclusionAreas = [];
  const woodedAreas = [];
  const parkAreas = [];
  for (const a of worldData.areas || []) {
    if (!a.pts || a.pts.length < 6) continue;
    const entry = { ...a, bbox: computeFlatBBox(a.pts) };
    if (
      a.kind === 'water' ||
      a.kind === 'pool' ||
      a.kind === 'fountain_basin' ||
      a.kind === 'pitch' ||
      a.kind === 'plaza'
    ) {
      exclusionAreas.push(entry);
    } else if (a.kind === 'park' || a.kind === 'forest' || a.kind === 'wood' || a.kind === 'garden') {
      woodedAreas.push(entry);
      if (a.kind === 'park') parkAreas.push(entry);
    }
  }

  function isClearOfExclusionAreas(x, z, pad = 2.2) {
    const padSq = pad * pad;
    for (let i = 0; i < exclusionAreas.length; i++) {
      const a = exclusionAreas[i];
      const bb = a.bbox;
      if (x < bb.minX - pad || x > bb.maxX + pad || z < bb.minZ - pad || z > bb.maxZ + pad) continue;
      if (pointInFlatPoly(x, z, a.pts)) return false;
      if (distSqToFlatPolyEdges(x, z, a.pts) < padSq) return false;
    }
    if (mf.roundabout && Math.hypot(x - mf.roundabout.x, z - mf.roundabout.z) < (mf.roundabout.outerRadius || 22) + 1.5) {
      return false;
    }
    if (mf.parkGates && Math.hypot(x - mf.parkGates.x, z - mf.parkGates.z) < 13.5) {
      return false;
    }
    if (mf.minerFountain && Math.hypot(x - mf.minerFountain.x, z - mf.minerFountain.z) < 17.5) {
      return false;
    }
    return true;
  }

  const waterSegs = [];
  for (const w of worldData.waterways || []) {
    if (w.culvert || !w.pts || w.pts.length < 2) continue;
    const halfW = (w.widthM || 2.6) * 0.5;
    for (let i = 0; i < w.pts.length - 1; i++) {
      const x0 = w.pts[i][0], z0 = w.pts[i][1];
      const x1 = w.pts[i + 1][0], z1 = w.pts[i + 1][1];
      const dx = x1 - x0, dz = z1 - z0;
      const lenSq = dx * dx + dz * dz;
      if (lenSq < 0.04) continue;
      waterSegs.push({ x0, z0, dx, dz, lenSq, halfW });
    }
  }

  function isClearOfWaterways(x, z, pad = 2.0) {
    for (let i = 0; i < waterSegs.length; i++) {
      const s = waterSegs[i];
      const t = THREE.MathUtils.clamp(((x - s.x0) * s.dx + (z - s.z0) * s.dz) / s.lenSq, 0, 1);
      const qx = s.x0 + s.dx * t;
      const qz = s.z0 + s.dz * t;
      const clearR = s.halfW + pad;
      if ((x - qx) * (x - qx) + (z - qz) * (z - qz) < clearR * clearR) return false;
    }
    return true;
  }

  // Precompute all drivable (non-parkPath) road segments with fast bounding boxes
  const MINER_PLAZA_WAY_IDS = new Set([
    635509668, 635509669, 1214048917, 1214048918, 1281840816,
    1281840818, 1281840819, 1264111189, 1264111190, 1264111191, 1281840817,
  ]);
  const drivableRoadSegs = [];
  for (const s of roadsApi.roadSegments || []) {
    if (s.bucketKey === 'parkPath') continue;
    const roadIdNum = Number(s.roadId);
    const w = roadIdNum === 127168682 ? Math.max(s.widthM || 8.2, 8.2) : (s.widthM || 6.0);
    const halfW = w * 0.5;
    drivableRoadSegs.push({
      roadId: roadIdNum,
      hw: s.hw,
      x0: s.x0,
      z0: s.z0,
      dx: s.dx,
      dz: s.dz,
      len: s.len,
      halfW,
      minX: Math.min(s.x0, s.x1) - halfW,
      maxX: Math.max(s.x0, s.x1) + halfW,
      minZ: Math.min(s.z0, s.z1) - halfW,
      maxZ: Math.max(s.z0, s.z1) + halfW,
    });
  }

  // Canonical Miner Junction Plaza asphalt envelope (locked with @road-pavement-eng & @miner-arch-eng #51)
  const MINER_PLAZA_CURB_POLY = [
    126.8, 16.0,
    149.4, 17.8,
    152.6, 26.4,
    159.2, 44.0,
    162.2, 60.0,
    164.5, 74.0,
    166.5, 83.5,
    174.0, 87.5,
    205.0, 86.5,
    205.0, 95.5,
    160.0, 98.5,
    126.8, 98.5,
  ];
  const minerPlazaBBox = computeFlatBBox(MINER_PLAZA_CURB_POLY);

  function isInsideMinerPlazaArea(x, z, pad = 0.0) {
    if (roadsApi.isInsideMinerPlaza && roadsApi.isInsideMinerPlaza(x, z)) return true;
    if (x >= 127 - pad && x <= 160 + pad && z >= 16 - pad && z <= 98 + pad) return true;
    if (
      x >= minerPlazaBBox.minX - pad &&
      x <= minerPlazaBBox.maxX + pad &&
      z >= minerPlazaBBox.minZ - pad &&
      z <= minerPlazaBBox.maxZ + pad
    ) {
      if (pointInFlatPoly(x, z, MINER_PLAZA_CURB_POLY)) return true;
      if (pad > 0 && distSqToFlatPolyEdges(x, z, MINER_PLAZA_CURB_POLY) < pad * pad) return true;
    }
    return false;
  }

  // Exact Sanatorium Miner entrance driveway corridor through Miner Gatehouse into courtyard
  function isClearOfMinerDrive(x, z, pad = 4.2) {
    const mg = mf.minerGate || { x: 154.8, z: 25.6, nx: -0.937, nz: 0.35 };
    const ix = -mg.nx;
    const iz = -mg.nz;
    const ax = mg.x - ix * 3.0;
    const az = mg.z - iz * 3.0;
    const bx = mg.x + ix * 44.0;
    const bz = mg.z + iz * 44.0;
    const dx = bx - ax;
    const dz = bz - az;
    const lenSq = dx * dx + dz * dz;
    const t = THREE.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / lenSq, 0, 1);
    const qx = ax + dx * t;
    const qz = az + dz * t;
    return (x - qx) * (x - qx) + (z - qz) * (z - qz) >= pad * pad;
  }

  function isClearOfAllDrivableRoads(x, z, pad = 1.0, opts = {}) {
    const ignoreIds = opts.ignoreIds || null;
    const checkMinerPlazaBox = opts.checkMinerPlazaBox !== false;
    const plazaPad = Math.max(0, Math.min(0.8, pad * 0.5));

    if (checkMinerPlazaBox) {
      if (isInsideMinerPlazaArea(x, z, plazaPad)) return false;
    } else if (roadsApi.isInsideMinerPlaza && roadsApi.isInsideMinerPlaza(x, z, 0.25)) {
      return false;
    }

    if (roadsApi.isInsideRoundaboutPlaza && roadsApi.isInsideRoundaboutPlaza(x, z, plazaPad)) return false;
    if (roadsApi.isInsideTsereteliPad && roadsApi.isInsideTsereteliPad(x, z, plazaPad)) return false;
    if (roadsApi.isOnRoadway && !ignoreIds && roadsApi.isOnRoadway(x, z, Math.max(0.5, pad * 0.75))) return false;

    if (mf.roundabout) {
      const rbR = (mf.roundabout.outerRadius || 22.2) + Math.max(0.8, pad);
      const rdx = x - mf.roundabout.x;
      const rdz = z - mf.roundabout.z;
      if (rdx * rdx + rdz * rdz < rbR * rbR) return false;
    }

    // Avaliani x Tsereteli 4-way intersection clearance
    const tdx = x - (-45.5);
    const tdz = z - (-114.1);
    if (tdx * tdx + tdz * tdz < 11.5 * 11.5) return false;

    for (let i = 0; i < drivableRoadSegs.length; i++) {
      const s = drivableRoadSegs[i];
      if (ignoreIds && ignoreIds.has(s.roadId)) continue;
      if (x < s.minX - pad || x > s.maxX + pad || z < s.minZ - pad || z > s.maxZ + pad) continue;
      const proj = THREE.MathUtils.clamp((x - s.x0) * s.dx + (z - s.z0) * s.dz, 0, s.len);
      const px = s.x0 + s.dx * proj;
      const pz = s.z0 + s.dz * proj;
      const clearR = s.halfW + pad;
      if ((x - px) * (x - px) + (z - pz) * (z - pz) < clearR * clearR) return false;
    }
    return true;
  }

  function isClearOfRoads(x, z, extraPad = 1.6) {
    return isClearOfAllDrivableRoads(x, z, extraPad);
  }

  function isClearOfMainRoads(x, z, extraPad = 1.05, opts = {}) {
    return isClearOfAllDrivableRoads(x, z, extraPad, opts);
  }

  function isClearOfForecourts(x, z) {
    return !(roadsApi.isOnPavedForecourt && roadsApi.isOnPavedForecourt(x, z));
  }

  // Spatial spacing grid for trees
  const TREE_CELL = 10;
  const treeGrid = new Map();
  function canPlaceTreeAt(x, z, minSpacing = 7.5) {
    const cx = Math.floor(x / TREE_CELL);
    const cz = Math.floor(z / TREE_CELL);
    const minSq = minSpacing * minSpacing;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = treeGrid.get(`${cx + dx},${cz + dz}`);
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          const [tx, tz] = list[k];
          if ((x - tx) * (x - tx) + (z - tz) * (z - tz) < minSq) return false;
        }
      }
    }
    return true;
  }

  function registerTree(x, z) {
    const key = `${Math.floor(x / TREE_CELL)},${Math.floor(z / TREE_CELL)}`;
    let list = treeGrid.get(key);
    if (!list) { list = []; treeGrid.set(key, list); }
    list.push([x, z]);
  }

  // Shared PBR streetscape materials (wiring textures.normals + textures.orm safely!)
  const stoneWallTex = textures.stoneWallAvaliani || textures.materials?.stoneWallAvaliani || textures.stonePlinth || null;
  const limestoneTex = textures.limestoneAshlar || textures.materials?.limestoneAshlar || textures.stonePlinth || null;
  const sidewalkTex = textures.sidewalkConcrete || textures.materials?.sidewalkConcrete || null;
  const stuccoTex = textures.stucco || textures.materials?.stucco || sidewalkTex;

  const limestoneNorm = normTex.limestone || normTex.stone || null;
  const limestoneOrm = ormTex.limestone || ormTex.stone || null;
  const stoneNorm = normTex.stone || null;
  const stoneOrm = ormTex.stone || null;
  const concreteNorm = normTex.sidewalk || normTex.stucco || null;
  const concreteOrm = ormTex.sidewalk || null;

  const limestoneWallMat = new THREE.MeshStandardMaterial({
    map: limestoneTex,
    normalMap: limestoneNorm,
    normalScale: limestoneNorm ? new THREE.Vector2(0.85, 0.85) : undefined,
    bumpMap: !limestoneNorm ? (bump.limestone || bump.stone || null) : null,
    bumpScale: !limestoneNorm && (bump.limestone || bump.stone) ? 0.06 : 0,
    aoMap: limestoneOrm,
    aoMapIntensity: limestoneOrm ? 0.65 : 0,
    roughnessMap: limestoneOrm,
    roughness: limestoneOrm ? 1.0 : 0.92,
    color: '#c9c3b4',
  });
  const minerStoneWallMat = new THREE.MeshStandardMaterial({
    map: stoneWallTex,
    normalMap: stoneNorm,
    normalScale: stoneNorm ? new THREE.Vector2(0.95, 0.95) : undefined,
    bumpMap: !stoneNorm ? (bump.stone || null) : null,
    bumpScale: !stoneNorm && bump.stone ? 0.08 : 0,
    aoMap: stoneOrm,
    aoMapIntensity: stoneOrm ? 0.72 : 0,
    roughnessMap: stoneOrm,
    roughness: stoneOrm ? 1.0 : 0.94,
    color: '#b8a88d',
  });
  const plasterWallMat = new THREE.MeshStandardMaterial({
    map: stuccoTex,
    normalMap: normTex.stucco || concreteNorm,
    normalScale: (normTex.stucco || concreteNorm) ? new THREE.Vector2(0.45, 0.45) : undefined,
    color: '#d4cab6',
    roughness: 0.90,
  });
  const concreteMat = new THREE.MeshStandardMaterial({
    map: sidewalkTex,
    normalMap: concreteNorm,
    normalScale: concreteNorm ? new THREE.Vector2(0.65, 0.65) : undefined,
    aoMap: concreteOrm,
    aoMapIntensity: concreteOrm ? 0.55 : 0,
    roughnessMap: concreteOrm,
    roughness: concreteOrm ? 1.0 : 0.92,
    color: '#aba89f',
  });
  const darkIronMat = new THREE.MeshStandardMaterial({
    color: '#24272a',
    normalMap: concreteNorm,
    normalScale: concreteNorm ? new THREE.Vector2(0.18, 0.18) : undefined,
    roughness: 0.48,
    metalness: 0.68,
    envMapIntensity: 1.15,
  });
  const galvMat = new THREE.MeshStandardMaterial({
    color: '#9ea5a8',
    normalMap: concreteNorm,
    normalScale: concreteNorm ? new THREE.Vector2(0.15, 0.15) : undefined,
    roughness: 0.44,
    metalness: 0.66,
    envMapIntensity: 1.15,
  });
  const rustGateMat = new THREE.MeshStandardMaterial({
    color: '#6b4232',
    normalMap: stoneNorm || concreteNorm,
    normalScale: (stoneNorm || concreteNorm) ? new THREE.Vector2(0.42, 0.42) : undefined,
    roughness: 0.85,
    metalness: 0.32,
  });
  const greenGateMat = new THREE.MeshStandardMaterial({ color: '#2d6134', roughness: 0.66, metalness: 0.36 });
  const redOrangeGateMat = new THREE.MeshStandardMaterial({ color: '#a83c2c', roughness: 0.64, metalness: 0.32 });
  const silverGateMat = new THREE.MeshStandardMaterial({ color: '#adb6bc', roughness: 0.46, metalness: 0.60 });
  const woodPoleMat = new THREE.MeshStandardMaterial({
    map: folTex.barkDeciduous,
    normalMap: folTex.barkDeciduousNormal,
    normalScale: new THREE.Vector2(0.75, 0.75),
    color: '#8f7d6a',
    roughness: 0.94,
  });
  const whiteBandMat = new THREE.MeshStandardMaterial({
    map: stuccoTex,
    normalMap: normTex.stucco || concreteNorm,
    normalScale: (normTex.stucco || concreteNorm) ? new THREE.Vector2(0.35, 0.35) : undefined,
    color: '#e5e3da',
    roughness: 0.88,
  });
  const yellowGasMat = new THREE.MeshStandardMaterial({ color: '#dfb124', roughness: 0.42, metalness: 0.38 });

  // Shared AAA Bark & Alpha-Cutout Botanical Foliage Materials + Synced Shadow Depth Materials
  const barkDeciduousMat = new THREE.MeshStandardMaterial({
    map: folTex.barkDeciduous,
    normalMap: folTex.barkDeciduousNormal,
    normalScale: new THREE.Vector2(0.95, 0.95),
    color: '#e8e2d8',
    roughness: 0.94,
  });
  const barkPineMat = new THREE.MeshStandardMaterial({
    map: folTex.barkPine,
    normalMap: folTex.barkPineNormal,
    normalScale: new THREE.Vector2(1.0, 1.0),
    color: '#e8ded4',
    roughness: 0.94,
  });
  const barkPalmMat = new THREE.MeshStandardMaterial({
    map: folTex.barkPalm,
    normalMap: folTex.barkPalmNormal,
    normalScale: new THREE.Vector2(1.15, 1.15),
    color: '#e6ddd2',
    roughness: 0.96,
  });
  const whitewashedBarkMat = new THREE.MeshStandardMaterial({
    map: stuccoTex,
    normalMap: folTex.barkDeciduousNormal || normTex.stucco || null,
    normalScale: new THREE.Vector2(0.65, 0.65),
    color: '#eae8df',
    roughness: 0.90,
  });

  function makeFoliageMatPair(tex, opts) {
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      color: '#ffffff',
      alphaTest: opts.alphaTest ?? 0.45,
      side: THREE.DoubleSide,
      vertexColors: true,
      roughness: opts.roughness ?? 0.72,
      metalness: 0.0,
      envMapIntensity: 0.85,
    });
    patchFoliageShader(mat, foliageUniforms, opts);
    const depthMat = createSyncedFoliageDepthMaterial(tex, foliageUniforms, opts);
    return { mat, depthMat };
  }

  const broadleafFoliage = makeFoliageMatPair(folTex.broadleaf, {
    cacheKey: 'foliage-broadleaf-v1',
    windAmp: 0.11,
    flutterAmp: 0.048,
    heightMin: 1.5,
    heightMax: 6.2,
    sphereBlend: 0.74,
    translucency: 0.36,
  });
  const cedarFoliage = makeFoliageMatPair(folTex.cedar, {
    cacheKey: 'foliage-cedar-v1',
    windAmp: 0.10,
    flutterAmp: 0.042,
    heightMin: 1.8,
    heightMax: 7.5,
    sphereBlend: 0.72,
    translucency: 0.32,
  });
  const pineFoliage = makeFoliageMatPair(folTex.pine, {
    cacheKey: 'foliage-pine-v1',
    windAmp: 0.11,
    flutterAmp: 0.045,
    heightMin: 1.8,
    heightMax: 6.5,
    sphereBlend: 0.74,
    translucency: 0.34,
  });
  const cypressFoliage = makeFoliageMatPair(folTex.cypress, {
    cacheKey: 'foliage-cypress-v1',
    windAmp: 0.09,
    flutterAmp: 0.032,
    heightMin: 1.2,
    heightMax: 7.5,
    sphereBlend: 0.74,
    translucency: 0.28,
  });
  const palmFoliage = makeFoliageMatPair(folTex.palm, {
    cacheKey: 'foliage-palm-v1',
    alphaTest: 0.42,
    windAmp: 0.16,
    flutterAmp: 0.060,
    heightMin: 4.8,
    heightMax: 7.6,
    sphereBlend: 0.56,
    translucency: 0.38,
    roughness: 0.66,
  });
  const ivyFoliage = makeFoliageMatPair(folTex.ivy, {
    cacheKey: 'foliage-ivy-v1',
    alphaTest: 0.44,
    windAmp: 0.022,
    flutterAmp: 0.018,
    heightMin: 0.05,
    heightMax: 1.4,
    sphereBlend: 0.74,
    translucency: 0.30,
    roughness: 0.68,
  });
  const wisteriaFoliage = makeFoliageMatPair(folTex.wisteria, {
    cacheKey: 'foliage-wisteria-v1',
    alphaTest: 0.42,
    windAmp: 0.028,
    flutterAmp: 0.024,
    heightMin: 0.0,
    heightMax: 0.8,
    sphereBlend: 0.76,
    translucency: 0.34,
    sssColor: [0.82, 0.68, 0.98],
    roughness: 0.74,
  });
  const shrubFoliage = makeFoliageMatPair(folTex.broadleaf, {
    cacheKey: 'foliage-shrub-v1',
    alphaTest: 0.45,
    windAmp: 0.038,
    flutterAmp: 0.024,
    heightMin: 0.15,
    heightMax: 1.45,
    sphereBlend: 0.75,
    translucency: 0.34,
  });
  const grassTuftFoliage = makeFoliageMatPair(folTex.grassTuft, {
    cacheKey: 'foliage-grass-v1',
    alphaTest: 0.40,
    windAmp: 0.042,
    flutterAmp: 0.032,
    heightMin: 0.02,
    heightMax: 0.32,
    sphereBlend: 0.65,
    translucency: 0.32,
    roughness: 0.80,
  });
  // Lush mid-emerald opaque interior hedge core (avoids transparent PNG black edges behind privet cards in SV-61/62!)
  const hedgeCoreMat = new THREE.MeshStandardMaterial({
    map: textures.grass || null,
    color: '#7da455',
    roughness: 0.92,
  });

  // Shared vertex-colored materials for furniture/kiosk/bin/produce batching (collapses ~28 draw calls into 2!)
  const sharedFurnitureMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.78,
  });
  const sharedFurnitureDoubleMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.80,
    side: THREE.DoubleSide,
  });
  const tmpTintCol = new THREE.Color();
  function makeTintedMesh(baseGeo, hexColor, mat = sharedFurnitureMat) {
    const geo = baseGeo.clone();
    tmpTintCol.set(hexColor);
    const count = geo.attributes.position.count;
    const cols = new Float32Array(count * 3);
    const r = tmpTintCol.r, gr = tmpTintCol.g, b = tmpTintCol.b;
    for (let i = 0; i < count; i++) {
      cols[i * 3] = r;
      cols[i * 3 + 1] = gr;
      cols[i * 3 + 2] = b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    return new THREE.Mesh(geo, mat);
  }

  // Ground Contact-Shadow Decal Materials (trees, vehicles, pedestrians)
  const treeShadowMat = new THREE.MeshBasicMaterial({
    map: folTex.contactShadow,
    transparent: true,
    opacity: 0.54,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const vehicleShadowMat = new THREE.MeshBasicMaterial({
    map: folTex.contactShadow,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const pedShadowMat = new THREE.MeshBasicMaterial({
    map: folTex.contactShadow,
    transparent: true,
    opacity: 0.50,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });

  // Procedural corrugated maroon fence & turquoise concrete-panel fence textures
  const maroonCorrTex = makeCanvasTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#6f2e2b';
    ctx.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 8) {
      ctx.fillStyle = x % 16 === 0 ? 'rgba(30,10,8,0.34)' : 'rgba(185,112,96,0.16)';
      ctx.fillRect(x, 0, 4, h);
    }
    // Weathered vertical rust/dust streaks matching 05abb980/step_10.png
    for (let i = 0; i < 40; i++) {
      const sx = (i * 37) % w;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(135,98,74,0.22)' : 'rgba(54,28,22,0.24)';
      ctx.fillRect(sx, 0, 5 + (i % 8), h);
    }
  });
  maroonCorrTex.wrapS = THREE.RepeatWrapping;
  maroonCorrTex.wrapT = THREE.RepeatWrapping;
  maroonCorrTex.repeat.set(3, 1);
  const maroonFenceMat = new THREE.MeshStandardMaterial({ map: maroonCorrTex, roughness: 0.82, metalness: 0.25 });

  const turquoisePanelTex = makeCanvasTex(256, 256, (ctx, w, h) => {
    // Alternating weathered turquoise metal & rough grey concrete horizontal slats (05abb980/step_18.png!)
    ctx.fillStyle = '#53a38d';
    ctx.fillRect(0, 0, w, h);
    const bands = [
      [0, 32, '#9a9e96'],
      [32, 64, '#4c9c87'],
      [96, 28, '#959890'],
      [124, 68, '#58a892'],
      [192, 26, '#8e928a'],
      [218, 38, '#468e7a'],
    ];
    for (const [y, bh, col] of bands) {
      ctx.fillStyle = col;
      ctx.fillRect(0, y, w, bh);
      ctx.fillStyle = 'rgba(24,36,32,0.25)';
      ctx.fillRect(0, y + bh - 3, w, 3);
    }
    for (let i = 0; i < 450; i++) {
      const rx = (Math.sin(i * 17.3) * 0.5 + 0.5) * w;
      const ry = (Math.cos(i * 29.1) * 0.5 + 0.5) * h;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(30,45,38,0.16)' : 'rgba(220,230,222,0.14)';
      ctx.fillRect(rx, ry, 4, 4);
    }
  });
  turquoisePanelTex.wrapS = THREE.RepeatWrapping;
  turquoisePanelTex.wrapT = THREE.RepeatWrapping;
  turquoisePanelTex.repeat.set(2, 1);
  const turquoiseFenceMat = new THREE.MeshStandardMaterial({ map: turquoisePanelTex, roughness: 0.86, metalness: 0.15 });

  // =========================================================================
  // 1. CONTINUOUS ROADSIDE RETAINING WALLS, FENCES, GATES & PERGOLAS
  //    (Aligned cleanly along real OSM road curbs — ZERO duplication with landmarks.js!)
  // =========================================================================
  const wallsGroup = new THREE.Group();
  wallsGroup.name = 'avaliani-walls-fences';
  const wallGrassCandidates = [];

  // Shared compact arched ivy-cluster geometry for vine arches & stone-wall tops
  const vineArchClusterGeo = buildLeafCardCanopyGeo(
    [{ ox: 0, oy: 0, oz: 0, rx: 0.34, ry: 0.28, rz: 0.30, aoBase: 0.62, count: 6 }],
    6,
    0.58,
    0.58,
    6.4
  );

  const sharedFenceMetalMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.60,
    metalness: 0.44,
    envMapIntensity: 1.1,
  });

  // Helper: build an arched double metal driveway gate at a road sample
  function addDrivewayGate(sample, side, offset, widthM, heightM, mat, arched = true, withVineArch = false) {
    const gx = sample.x + sample.nx * side * offset;
    const gz = sample.z + sample.nz * side * offset;
    const gy = terrain.getHeight(gx, gz);
    const g = new THREE.Group();
    g.position.set(gx, gy, gz);
    // Align local +X along road tangent (dx, dz), local +Z facing toward road (-nx*side)
    g.rotation.y = Math.atan2(-sample.nx * side, -sample.nz * side);

    const makeGatePart = (geo) => (
      mat === darkIronMat
        ? new THREE.Mesh(geo, darkIronMat)
        : makeTintedMesh(geo, '#' + (mat.color ? mat.color.getHexString() : '555555'), sharedFenceMetalMat)
    );

    // Side concrete gateposts
    for (const end of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.46, heightM + 0.35, 0.46), concreteMat);
      post.position.set(end * (widthM * 0.5 + 0.22), (heightM + 0.35) * 0.5, 0);
      post.castShadow = true;
      g.add(post);
    }
    // Lower solid kick-plate panels (2 leaves)
    const leafW = widthM * 0.48;
    for (const end of [-1, 1]) {
      const panel = makeGatePart(new THREE.BoxGeometry(leafW, heightM * 0.44, 0.08));
      panel.position.set(end * (leafW * 0.5 + 0.03), heightM * 0.24, 0);
      panel.castShadow = true;
      g.add(panel);
      // Top & mid rails
      const topRail = makeGatePart(new THREE.BoxGeometry(leafW, 0.07, 0.09));
      topRail.position.set(end * (leafW * 0.5 + 0.03), heightM * 0.92, 0);
      const midRail = makeGatePart(new THREE.BoxGeometry(leafW, 0.06, 0.08));
      midRail.position.set(end * (leafW * 0.5 + 0.03), heightM * 0.62, 0);
      g.add(topRail, midRail);
      // Vertical iron pickets
      const pickets = 5;
      for (let p = 0; p < pickets; p++) {
        const px = end * (0.14 + (p / (pickets - 1)) * (leafW - 0.22));
        const bar = makeGatePart(new THREE.BoxGeometry(0.04, heightM * 0.55, 0.04));
        bar.position.set(px, heightM * 0.66, 0);
        g.add(bar);
      }
      if (arched) {
        const arc = makeGatePart(new THREE.TorusGeometry(leafW * 0.38, 0.035, 5, 10, Math.PI));
        arc.position.set(end * (leafW * 0.5 + 0.03), heightM * 0.92, 0);
        g.add(arc);
      }
    }
    if (withVineArch) {
      const archPipe = new THREE.Mesh(new THREE.TorusGeometry(widthM * 0.52, 0.055, 6, 14, Math.PI), darkIronMat);
      archPipe.position.set(0, heightM + 0.15, 0);
      g.add(archPipe);
      for (let k = 0; k < 13; k++) {
        const a = (k / 12) * Math.PI;
        const leaf = new THREE.Mesh(vineArchClusterGeo, ivyFoliage.mat);
        leaf.customDepthMaterial = ivyFoliage.depthMat;
        leaf.castShadow = true;
        leaf.receiveShadow = true;
        leaf.position.set(Math.cos(a) * (widthM * 0.52), heightM + 0.18 + Math.sin(a) * (widthM * 0.44), (k % 2 - 0.5) * 0.12);
        leaf.rotation.set(k * 0.45, a, k * 0.3);
        g.add(leaf);
      }
    }
    wallsGroup.add(g);
  }

  // 1A. Sanatorium Miner Outer Perimeter along East Avaliani NE (`372721671`, side = +1 = NE/RIGHT heading NW)
  //     AND wrapping SE of Miner Gatehouse around the curved outer sidewalk onto East Shota Rustaveli St!
  //     - d = 4..44.5m + NW/SE Gatehouse curve (sv_16, sv_19, sv_21, sv_22, final_step_20.png):
  //       Stalinist fluted cream concrete piers with urn caps + low stone plinth + dark-green/teal wrought-iron spear fencing!
  //     - d = 44.5..53.6m (sv_23 right): Tall rough-hewn tan stone-block compound wall + vertical grey concrete pilasters + draping ivy!
  //     - d = 55.6m (sv_23 center): Rusted arched double metal driveway gate directly across the Miner side-alley entrance!
  //     - d = 57.8..68.0m (sv_23 left): Extended weathered stone-block wall stepping smoothly down into Ochre Stairs retaining wall + ivy!
  const eastSamples = sampleRoadWay(372721671, 2.35);
  const shrubPositions = [];
  const wisteriaPositions = [];
  const urnCreamMat = plasterWallMat;
  const globeLanternMat = new THREE.MeshStandardMaterial({
    color: '#f5efe0',
    emissive: '#ffdf9e',
    emissiveIntensity: 0.14,
    roughness: 0.25,
  });
  const MINER_ALLEY_IGNORE = new Set([100744777]);

  function addMinerFlutedPier(px, pz, ang) {
    const py = terrain.getHeight(px, pz);
    const pGrp = new THREE.Group();
    pGrp.position.set(px, py, pz);
    pGrp.rotation.y = ang;
    // Grounded plinth base extending below terrain so sloped piers never float
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.9, 1.0), urnCreamMat);
    base.position.y = 0.05;
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.86, 2.35, 0.86), urnCreamMat);
    shaft.position.y = 1.2;
    shaft.castShadow = true;
    const cornice = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.18, 1.06), urnCreamMat);
    cornice.position.y = 2.42;
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.54, 0.36, 4), urnCreamMat);
    cap.rotation.y = Math.PI / 4;
    cap.position.y = 2.68;
    const urn = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 7), urnCreamMat);
    urn.scale.set(1, 1.28, 1);
    urn.position.y = 3.08;
    pGrp.add(base, shaft, cornice, cap, urn);
    wallsGroup.add(pGrp);
  }

  function addMinerSpearBay(x0, z0, x1, z1, ang) {
    const segLen = Math.hypot(x1 - x0, z1 - z0);
    if (segLen < 0.3) return;
    const mx = (x0 + x1) * 0.5;
    const mz = (z0 + z1) * 0.5;
    const my = terrain.getHeight(mx, mz);

    const plinth = new THREE.Mesh(new THREE.BoxGeometry(segLen + 0.12, 0.72, 0.42), urnCreamMat);
    plinth.position.set(mx, my + 0.06, mz);
    plinth.rotation.y = ang;
    wallsGroup.add(plinth);

    const gBay = new THREE.Group();
    gBay.position.set(mx, my + 0.4, mz);
    gBay.rotation.y = ang;
    for (const ry of [0.22, 1.48]) {
      const rail = makeTintedMesh(new THREE.BoxGeometry(segLen, 0.05, 0.05), '#2a6252', sharedFenceMetalMat);
      rail.position.y = ry;
      gBay.add(rail);
    }
    const pickets = Math.max(4, Math.round(segLen * 3.0));
    const spearGeo = new THREE.BoxGeometry(0.035, 1.65, 0.035);
    for (let p = 0; p < pickets; p++) {
      const px = -segLen * 0.46 + (p / Math.max(1, pickets - 1)) * segLen * 0.92;
      const bar = makeTintedMesh(spearGeo, '#2a6252', sharedFenceMetalMat);
      bar.position.set(px, 0.85, 0);
      gBay.add(bar);
    }
    wallsGroup.add(gBay);
  }

  function addMinerFlutedFencePolyline(pts, pierEveryM = 5.0, includeStartPier = true, includeEndPier = true) {
    // Subdivide polyline into ~2.5m bays with fluted cream urn piers every ~5m
    let accPier = 0;
    for (let s = 0; s < pts.length - 1; s++) {
      const [ax, az] = pts[s];
      const [bx, bz] = pts[s + 1];
      const span = Math.hypot(bx - ax, bz - az);
      if (span < 0.4) continue;
      const dx = (bx - ax) / span;
      const dz = (bz - az) / span;
      // Local +X along (dx, dz), local +Z facing WSW/road (-dz, dx) -> ang = atan2(-dz, dx)
      const ang = Math.atan2(-dz, dx);
      const subN = Math.max(1, Math.round(span / 2.5));
      for (let k = 0; k < subN; k++) {
        const t0 = k / subN;
        const t1 = (k + 1) / subN;
        const x0 = ax + dx * span * t0;
        const z0 = az + dz * span * t0;
        const x1 = ax + dx * span * t1;
        const z1 = az + dz * span * t1;
        const mx = (x0 + x1) * 0.5;
        const mz = (z0 + z1) * 0.5;
        if (!isClearOfBuildings(mx, mz, 0.9)) continue;
        addMinerSpearBay(x0, z0, x1, z1, ang);
        if ((s === 0 && k === 0 && includeStartPier) || accPier >= pierEveryM - 0.35) {
          addMinerFlutedPier(x0, z0, ang);
          accPier = 0;
        }
        accPier += span / subN;
      }
      if (s === pts.length - 2 && includeEndPier) {
        addMinerFlutedPier(bx, bz, ang);
      }
    }
  }

  function addRustaveliBalustradePolyline(pts) {
    // Low decorative weathered stone/concrete balustrade railing fence wrapping East along North side of East Shota Rustaveli St (final_step_20.png!)
    for (let s = 0; s < pts.length - 1; s++) {
      const [ax, az] = pts[s];
      const [bx, bz] = pts[s + 1];
      const span = Math.hypot(bx - ax, bz - az);
      if (span < 0.4) continue;
      const dx = (bx - ax) / span;
      const dz = (bz - az) / span;
      const ang = Math.atan2(-dz, dx);
      const subN = Math.max(1, Math.round(span / 4.2));
      for (let k = 0; k < subN; k++) {
        const t0 = k / subN;
        const t1 = (k + 1) / subN;
        const x0 = ax + dx * span * t0;
        const z0 = az + dz * span * t0;
        const x1 = ax + dx * span * t1;
        const z1 = az + dz * span * t1;
        const bayLen = Math.hypot(x1 - x0, z1 - z0);
        const mx = (x0 + x1) * 0.5;
        const mz = (z0 + z1) * 0.5;
        if (!isClearOfBuildings(mx, mz, 0.9)) continue;
        const my = terrain.getHeight(mx, mz);

        const bg = new THREE.Group();
        bg.position.set(mx, my, mz);
        bg.rotation.y = ang;
        // Grounded low stone/concrete plinth curb + crisp top handrail
        const bot = new THREE.Mesh(new THREE.BoxGeometry(bayLen + 0.08, 0.48, 0.28), concreteMat);
        bot.position.y = 0.08;
        const top = new THREE.Mesh(new THREE.BoxGeometry(bayLen + 0.06, 0.11, 0.24), urnCreamMat);
        top.position.y = 0.96;
        const midRail = new THREE.Mesh(new THREE.BoxGeometry(bayLen, 0.04, 0.05), darkIronMat);
        midRail.position.y = 0.84;
        const lowRail = new THREE.Mesh(new THREE.BoxGeometry(bayLen, 0.04, 0.05), darkIronMat);
        lowRail.position.y = 0.36;
        bg.add(bot, top, midRail, lowRail);

        const bCount = Math.max(4, Math.round(bayLen * 2.4));
        for (let b = 0; b < bCount; b++) {
          const lx = -bayLen * 0.45 + (b / Math.max(1, bCount - 1)) * bayLen * 0.9;
          const bal = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.54, 0.045), darkIronMat);
          bal.position.set(lx, 0.6, 0);
          bg.add(bal);
        }
        wallsGroup.add(bg);

        // Low square stone/concrete balustrade post every ~4.2m
        const py = terrain.getHeight(x0, z0);
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.38, 1.18, 0.38), urnCreamMat);
        post.position.set(x0, py + 0.46, z0);
        post.rotation.y = ang;
        post.castShadow = true;
        const pCap = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.1, 0.46), concreteMat);
        pCap.position.set(x0, py + 1.08, z0);
        pCap.rotation.y = ang;
        wallsGroup.add(post, pCap);
      }
      if (s === pts.length - 2) {
        const py = terrain.getHeight(bx, bz);
        const endPost = new THREE.Mesh(new THREE.BoxGeometry(0.38, 1.18, 0.38), urnCreamMat);
        endPost.position.set(bx, py + 0.46, bz);
        endPost.rotation.y = ang;
        wallsGroup.add(endPost);
      }
    }
  }

  // 1A-1a. East Avaliani NE Miner perimeter (d = 12..44.5m fluted piers, d = 44.5..53.6m tall stone wall, d = 57.8..68.0m stepped stone wall)
  for (let i = 0; i < eastSamples.length - 1; i++) {
    const s0 = eastSamples[i];
    const s1 = eastSamples[i + 1];
    const dMid = (s0.dist + s1.dist) * 0.5;

    if (dMid >= 11.8 && dMid < 44.5) {
      // Stalinist fluted cream concrete piers with urn caps + teal wrought-iron spear fencing cleanly behind 2.2m pavement (`off = 6.55m`)
      const off = 6.55;
      const x0 = s0.x + s0.nx * off, z0 = s0.z + s0.nz * off;
      const x1 = s1.x + s1.nx * off, z1 = s1.z + s1.nz * off;
      const mx = (x0 + x1) * 0.5, mz = (z0 + z1) * 0.5;
      if (isClearOfAllDrivableRoads(mx, mz, 1.05, { ignoreIds: MINER_PLAZA_WAY_IDS, checkMinerPlazaBox: false }) && isClearOfBuildings(mx, mz, 1.0)) {
        const ang = Math.atan2(-(s0.nx + s1.nx), -(s0.nz + s1.nz));
        addMinerSpearBay(x0, z0, x1, z1, ang);
        if (i % 2 === 0) addMinerFlutedPier(x0, z0, ang);
      }
    } else if ((dMid >= 44.5 && dMid <= 53.6) || (dMid >= 57.8 && dMid <= 68.0)) {
      // SV-23 right (`d=44.5..53.6m`: tall 2.5m rough-hewn tan stone wall) + SV-23 left extension (`d=57.8..68.0m`: stepping down 2.15m -> 1.38m into Ochre Stairs retaining wall!)
      const off = 6.55;
      const x0 = s0.x + s0.nx * off, z0 = s0.z + s0.nz * off;
      const x1 = s1.x + s1.nx * off, z1 = s1.z + s1.nz * off;
      const mx = (x0 + x1) * 0.5, mz = (z0 + z1) * 0.5;
      if (isClearOfAllDrivableRoads(mx, mz, 1.05, { ignoreIds: MINER_ALLEY_IGNORE }) && isClearOfBuildings(mx, mz, 1.0)) {
        const segLen = Math.hypot(x1 - x0, z1 - z0);
        const my = terrain.getHeight(mx, mz);
        const ang = Math.atan2(-(s0.nx + s1.nx), -(s0.nz + s1.nz));
        const isLeftStep = dMid >= 57.8;
        const stepT = isLeftStep ? THREE.MathUtils.clamp((dMid - 57.8) / 10.2, 0, 1) : 0;
        const wallH = isLeftStep ? THREE.MathUtils.lerp(2.15, 1.38, stepT) : 2.5;
        const block = new THREE.Mesh(new THREE.BoxGeometry(segLen + 0.14, wallH + 0.65, 0.46), minerStoneWallMat);
        block.position.set(mx, my + wallH * 0.5 - 0.32, mz);
        block.rotation.y = ang;
        block.castShadow = true;
        block.receiveShadow = true;
        wallsGroup.add(block);

        if (i % 2 === 0) {
          const pil = new THREE.Mesh(new THREE.BoxGeometry(0.48, wallH + 0.78, 0.6), concreteMat);
          pil.position.set(x0, terrain.getHeight(x0, z0) + wallH * 0.5 - 0.22, z0);
          pil.rotation.y = ang;
          pil.castShadow = true;
          wallsGroup.add(pil);
        }
        // Compact alpha-cutout trailing ivy hugging top of Miner stone wall (never floating into sidewalk!)
        const ivy = new THREE.Mesh(vineArchClusterGeo, ivyFoliage.mat);
        ivy.customDepthMaterial = ivyFoliage.depthMat;
        ivy.position.set(mx - s0.nx * 0.08, my + wallH - 0.08, mz - s0.nz * 0.08);
        ivy.rotation.y = ang;
        ivy.scale.set(1.45, 0.95, 0.72);
        ivy.receiveShadow = true;
        wallsGroup.add(ivy);
        if (i % 2 === 0) wallGrassCandidates.push([mx - s0.nx * 0.28, mz - s0.nz * 0.28, 0.85]);
      }
    }
  }

  // 1A-1b. Seamless Miner Fluted-Pier Perimeter Connector NW & SE of Miner Gatehouse + East Rustaveli Balustrade (locked #51 + final_step_20.png!)
  {
    const mg = mf.minerGate || { x: 154.8, z: 25.6, angle: -1.2165, nx: -0.9379, nz: 0.3469 };
    const tx = Math.cos(mg.angle);
    const tz = -Math.sin(mg.angle);
    const mgNorth = [mg.x - tx * 6.05, mg.z - tz * 6.05];
    const mgSouth = [mg.x + tx * 6.05, mg.z + tz * 6.05];

    // Bridge seamlessly from East Avaliani d=12 NE (`off=6.55m`, `(143.1, 5.9)`) -> `(151.6, 17.0)` -> Miner Gatehouse NW edge cleanly behind the curved 2.25m sidewalk!
    const d12Pt = pointOnRoad(372721671, 12.0, 1, 6.55);
    if (d12Pt) {
      const nwPts =
        mgNorth[1] > 17.5
          ? [[d12Pt.x, d12Pt.z], [151.6, 17.0], mgNorth]
          : [[d12Pt.x, d12Pt.z], mgNorth];
      addMinerFlutedFencePolyline(nwPts, 4.8, true, false);
    }

    // Continuous SE Miner fluted-pier & teal spear fence following locked outer sidewalk back (#51)
    addMinerFlutedFencePolyline(
      [
        mgSouth,
        [161.4, 43.2],
        [164.5, 59.5],
        [166.8, 73.5],
      ],
      5.2,
      false,
      true
    );

    // Low decorative stone/concrete balustrade railing wrapping East along North side of East Shota Rustaveli St (final_step_20.png!)
    addRustaveliBalustradePolyline([
      [166.8, 73.5],
      [168.5, 82.0],
      [174.0, 85.2],
      [190.0, 84.7],
      [215.0, 84.0],
    ]);
  }

  // Rusted arched double gate directly at SV-23 center (`d = 55.6m`, aligned flush at `off = 6.55m`!)
  const minerGateSample = pointOnRoad(372721671, 55.6, 1, 0);
  if (minerGateSample) {
    addDrivewayGate(
      { x: minerGateSample.cx, z: minerGateSample.cz, nx: minerGateSample.nx, nz: minerGateSample.nz },
      1,
      6.55,
      3.9,
      2.15,
      rustGateMat,
      true,
      false
    );
  }

  // 1A-2. Park Hotel Street-Edge Classical White Balustrade alternating with Ornate Black Wrought-Iron & Globe-Lantern Piers (sv_02!)
  {
    const phZ = 235.2;
    const pierXs = [176, 184, 192, 200, 208, 216, 224];
    for (let i = 0; i < pierXs.length; i++) {
      const px = pierXs[i];
      const py = terrain.getHeight(px, phZ) + 0.2;
      const pShaft = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.35, 0.62), whiteBandMat);
      pShaft.position.set(px, py + 0.68, phZ);
      pShaft.castShadow = true;
      const pCap = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.12, 0.74), darkIronMat);
      pCap.position.set(px, py + 1.38, phZ);
      const globe = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), globeLanternMat);
      globe.position.set(px, py + 1.66, phZ);
      wallsGroup.add(pShaft, pCap, globe);

      if (i < pierXs.length - 1) {
        const xMid = (px + pierXs[i + 1]) * 0.5;
        const span = pierXs[i + 1] - px - 0.65;
        const ym = terrain.getHeight(xMid, phZ) + 0.2;
        if (i === 2 || i === 3) {
          const bot = new THREE.Mesh(new THREE.BoxGeometry(span, 0.16, 0.28), whiteBandMat);
          bot.position.set(xMid, ym + 0.12, phZ);
          const top = new THREE.Mesh(new THREE.BoxGeometry(span, 0.14, 0.30), whiteBandMat);
          top.position.set(xMid, ym + 1.08, phZ);
          wallsGroup.add(bot, top);
          const bCount = 14;
          for (let b = 0; b < bCount; b++) {
            const bx = px + 0.55 + (b / (bCount - 1)) * (span - 0.45);
            const bal = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.085, 0.86, 6), whiteBandMat);
            bal.position.set(bx, ym + 0.6, phZ);
            wallsGroup.add(bal);
          }
        } else {
          const topR = new THREE.Mesh(new THREE.BoxGeometry(span, 0.06, 0.07), darkIronMat);
          topR.position.set(xMid, ym + 1.08, phZ);
          const botR = new THREE.Mesh(new THREE.BoxGeometry(span, 0.06, 0.07), darkIronMat);
          botR.position.set(xMid, ym + 0.22, phZ);
          const ring = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.04, 6, 12), darkIronMat);
          ring.position.set(xMid, ym + 0.65, phZ);
          wallsGroup.add(topR, botR, ring);
          for (let k = 0; k < 10; k++) {
            const kx = px + 0.5 + (k / 9) * (span - 0.35);
            const bar = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.86, 0.03), darkIronMat);
            bar.position.set(kx, ym + 0.65, phZ);
            wallsGroup.add(bar);
          }
        }
      }
    }
  }

  // 1B. East Avaliani Iconic Low Cut-Limestone Retaining Wall with Stepped Piers & Curved U-Shaped Black Wrought-Iron Grilles!
  //     Cleanly pushed BEHIND the full 2.2m raised concrete pavement: NE (`side = +1`) `off = 6.55m`, SW (`side = -1`) `off = 6.65m`!
  const wallBays = [];
  const wallIvySpots = [];

  for (let i = 0; i < eastSamples.length - 1; i++) {
    const s0 = eastSamples[i];
    const s1 = eastSamples[i + 1];
    const dMid = (s0.dist + s1.dist) * 0.5;

    // NE side (`side = +1`, RIGHT when heading NW): Ochre Stairs & Cream Jerkinhead (d=68..110, gate at 98) + Central Hotel Wisteria Wall (d=144..168)
    const inNeWall = (dMid >= 68.0 && dMid <= 110 && Math.abs(dMid - 98) > 2.6) || (dMid >= 144 && dMid <= 168);
    if (inNeWall) {
      const off = 6.55;
      const mx = (s0.x + s1.x) * 0.5 + (s0.nx + s1.nx) * 0.5 * off;
      const mz = (s0.z + s1.z) * 0.5 + (s0.nz + s1.nz) * 0.5 * off;
      if (isClearOfAllDrivableRoads(mx, mz, 1.05) && isClearOfBuildings(mx, mz, 1.0)) {
        const segLen = Math.hypot((s1.x + s1.nx * off) - (s0.x + s0.nx * off), (s1.z + s1.nz * off) - (s0.z + s0.nz * off));
        const ang = Math.atan2(-(s0.nx + s1.nx), -(s0.nz + s1.nz));
        const isWisteriaZone = dMid >= 144 && dMid <= 168;
        wallBays.push({
          x: mx,
          z: mz,
          y: terrain.getHeight(mx, mz),
          len: segLen,
          ang,
          nx: -(s0.nx + s1.nx) * 0.5,
          nz: -(s0.nz + s1.nz) * 0.5,
          plastered: false,
          wisteria: isWisteriaZone,
          ivyDensity: isWisteriaZone ? 1.0 : 0.55,
        });
        if (isWisteriaZone || seededRand(i * 19.7) < 0.52) {
          wallIvySpots.push({ x: mx, z: mz, y: terrain.getHeight(mx, mz), ang, wisteria: isWisteriaZone });
        }
        // Low garden greenery tucked back cleanly behind wall so houses stay visible
        if (i % 3 === 0) {
          shrubPositions.push([mx + s0.nx * 4.4, mz + s0.nz * 4.4, 0.65 + seededRand(i * 3.7) * 0.35]);
        }
      }
    }

    // SW side (`side = -1`, LEFT when heading NW): Avaliani #3, Mint Bay, Beige Long & South Grove toward Tsereteli (d=14..222, sv_25 & sv_35!)
    const inSwWall =
      dMid >= 14 &&
      dMid <= 222 &&
      Math.abs(dMid - 45) > 2.6 &&
      Math.abs(dMid - 76) > 2.6 &&
      Math.abs(dMid - 152) > 2.8 &&
      Math.abs(dMid - 169) > 2.5;
    if (inSwWall) {
      const off = 6.65;
      const mx = (s0.x + s1.x) * 0.5 - (s0.nx + s1.nx) * 0.5 * off;
      const mz = (s0.z + s1.z) * 0.5 - (s0.nz + s1.nz) * 0.5 * off;
      if (isClearOfAllDrivableRoads(mx, mz, 1.05) && isClearOfBuildings(mx, mz, 1.0)) {
        const segLen = Math.hypot((s1.x - s1.nx * off) - (s0.x - s0.nx * off), (s1.z - s1.nz * off) - (s0.z - s0.nz * off));
        const ang = Math.atan2(s0.nx + s1.nx, s0.nz + s1.nz);
        const plastered = dMid >= 134 && dMid <= 174;
        wallBays.push({
          x: mx,
          z: mz,
          y: terrain.getHeight(mx, mz),
          len: segLen,
          ang,
          nx: (s0.nx + s1.nx) * 0.5,
          nz: (s0.nz + s1.nz) * 0.5,
          plastered,
          wisteria: false,
          ivyDensity: plastered ? 0.3 : 0.65,
        });
        if (!plastered && (dMid > 175 || seededRand(i * 23.1) < 0.52)) {
          wallIvySpots.push({ x: mx, z: mz, y: terrain.getHeight(mx, mz), ang, wisteria: false });
        }
        if (i % 3 === 0) {
          shrubPositions.push([mx - s0.nx * 4.6, mz - s0.nz * 4.6, 0.68 + seededRand(i * 9.3) * 0.38]);
        }
      }
    }
  }

  // Render stepped cut-limestone retaining walls + curved U-shaped black wrought-iron grille inserts (merged into 3 InstancedMeshes!)
  const dummy = new THREE.Object3D();
  if (wallBays.length > 0) {
    const tmpWallGrp = new THREE.Group();
    const mDummy = new THREE.MeshBasicMaterial();
    const basePart = new THREE.Mesh(new THREE.BoxGeometry(2.48, 1.15, 0.36), mDummy);
    basePart.position.set(0, 0.36, 0);
    const pierPart = new THREE.Mesh(new THREE.BoxGeometry(0.76, 1.72, 0.44), mDummy);
    pierPart.position.set(-1.18, 0.72, 0);
    tmpWallGrp.add(basePart, pierPart);
    mergeStaticGroupByMaterial(tmpWallGrp);
    const mergedWallBayGeo = tmpWallGrp.children[0].geometry;

    const pierCapGeo = new THREE.BoxGeometry(0.84, 0.12, 0.5);
    pierCapGeo.translate(-1.18, 1.62, 0);

    const tmpGrilleGrp = new THREE.Group();
    const uArcMesh = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.028, 5, 10, Math.PI), mDummy);
    uArcMesh.rotation.z = Math.PI;
    uArcMesh.position.set(0.06, 1.24, 0);
    const uTopMesh = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.045, 0.045), mDummy);
    uTopMesh.position.set(0.06, 1.56, 0);
    tmpGrilleGrp.add(uArcMesh, uTopMesh);
    for (let p = 0; p < 5; p++) {
      const localX = -0.44 + p * 0.25;
      const barH = p === 0 || p === 4 ? 0.56 : p === 2 ? 0.86 : 0.76;
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.032, barH, 0.032), mDummy);
      bar.position.set(localX, 1.56 - barH * 0.5, 0);
      tmpGrilleGrp.add(bar);
    }
    mergeStaticGroupByMaterial(tmpGrilleGrp);
    const mergedGrilleGeo = tmpGrilleGrp.children[0].geometry;
    mDummy.dispose();

    const wallBayIm = new THREE.InstancedMesh(mergedWallBayGeo, limestoneWallMat, wallBays.length);
    const capIm = new THREE.InstancedMesh(pierCapGeo, concreteMat, wallBays.length);
    const grilleIm = new THREE.InstancedMesh(mergedGrilleGeo, darkIronMat, wallBays.length);

    const cLimestone = new THREE.Color('#cfc9ba');
    const cPlastered = new THREE.Color('#ded3be');

    wallBays.forEach((b, idx) => {
      const sx = Math.max(0.75, b.len / 2.38);
      dummy.position.set(b.x, b.y, b.z);
      dummy.rotation.set(0, b.ang, 0);
      dummy.scale.set(sx, 1, 1);
      dummy.updateMatrix();
      wallBayIm.setMatrixAt(idx, dummy.matrix);
      wallBayIm.setColorAt(idx, b.plastered ? cPlastered : cLimestone);
      capIm.setMatrixAt(idx, dummy.matrix);
      grilleIm.setMatrixAt(idx, dummy.matrix);
    });
    wallBayIm.castShadow = true;
    wallBayIm.receiveShadow = true;
    capIm.receiveShadow = true;
    wallsGroup.add(wallBayIm, capIm, grilleIm);
  }

  // Collect East Avaliani retaining wall base grass/weed tuft positions (matching real SV-25 left!)
  wallBays.forEach((b, idx) => {
    if (idx % 2 === 0 || seededRand(idx * 17.3) < 0.55) {
      const sideJitter = (seededRand(idx * 9.1) - 0.5) * 1.4;
      const cA = Math.cos(b.ang);
      const sA = Math.sin(b.ang);
      // Tucked snugly against the front concrete seam of the limestone retaining wall
      const gx = b.x + cA * sideJitter + b.nx * 0.24;
      const gz = b.z - sA * sideJitter + b.nz * 0.24;
      wallGrassCandidates.push([gx, gz, 0.72 + seededRand(idx * 13.7) * 0.55]);
    }
  });

  // Alpha-cutout trailing Colchis ivy & cascading lavender wisteria hugging top of East Avaliani walls (never protruding into sidewalk!)
  if (wallIvySpots.length > 0) {
    const ivyClumpGeo = buildLeafCardCanopyGeo(
      [{ ox: 0, oy: 0, oz: 0, rx: 0.42, ry: 0.30, rz: 0.28, aoBase: 0.60, count: 7 }],
      7,
      0.66,
      0.64,
      4.2
    );
    const totalPuffs = wallIvySpots.reduce((acc, sp) => acc + (sp.wisteria ? 10 : 3), 0);
    const ivyIm = new THREE.InstancedMesh(ivyClumpGeo, ivyFoliage.mat, totalPuffs);
    ivyIm.customDepthMaterial = ivyFoliage.depthMat;
    ivyIm.castShadow = true;
    ivyIm.receiveShadow = true;
    const ivyCols = [
      new THREE.Color('#f4fae8'),
      new THREE.Color('#e8f4dc'),
      new THREE.Color('#faf8e4'),
      new THREE.Color('#dfecd4'),
    ];
    let iIdx = 0;

    wallIvySpots.forEach((sp, idx) => {
      const puffs = sp.wisteria ? 10 : 3;
      const cA = Math.cos(sp.ang);
      const sA = Math.sin(sp.ang);
      for (let k = 0; k < puffs; k++) {
        const ox = ((k + 0.5) / puffs - 0.5) * 2.25;
        const sc = sp.wisteria
          ? 0.88 + seededRand(idx * 17 + k) * 0.34
          : 0.62 + seededRand(idx * 11 + k) * 0.24;
        const oy = sp.wisteria
          ? 1.12 + (k % 3) * 0.34 + seededRand(idx * 5 + k) * 0.16
          : 1.42 + (k % 2) * 0.16;
        // Hug wall top & rear cleanly (ZERO overhang onto concrete pavement!)
        const oz = sp.wisteria ? -0.14 + (k % 3) * 0.11 : -0.06;
        dummy.position.set(sp.x + cA * ox + sA * oz, sp.y + oy, sp.z - sA * ox + cA * oz);
        dummy.rotation.set(seededRand(idx + k) * 0.45, sp.ang + k * 0.5, seededRand(idx * 3 + k) * 0.35);
        dummy.scale.set(sc * 1.08, sc * (sp.wisteria ? 1.0 : 0.80), sc * 0.82);
        dummy.updateMatrix();
        ivyIm.setMatrixAt(iIdx, dummy.matrix);
        ivyIm.setColorAt(iIdx, ivyCols[(idx + k) % ivyCols.length]);
        iIdx++;
      }
      if (sp.wisteria) {
        // Lush drooping lavender wisteria racemes cascading across the outer ivy wall face (`SV-32`, oz = 0.24..0.34m)
        for (let w = 0; w < 9; w++) {
          const ox = ((w + 0.5) / 9 - 0.5) * 2.2;
          const oz = 0.24 + (w % 2) * 0.09;
          const wy = sp.y + 1.24 + seededRand(idx * 7 + w) * 0.56;
          wisteriaPositions.push([sp.x + cA * ox + sA * oz, wy, sp.z - sA * ox + cA * oz, 0.92 + seededRand(idx * 13 + w) * 0.34]);
          wisteriaPositions.push([sp.x + cA * ox + sA * (oz + 0.03), wy - 0.28, sp.z - sA * ox + cA * (oz + 0.03), 0.78 + seededRand(idx * 19 + w) * 0.28]);
        }
      }
    });
    wallsGroup.add(ivyIm);
  }

  if (wisteriaPositions.length > 0) {
    const wistGeo = buildHangingRacemeGeo(0.56, 0.62, 9.1);
    const wistIm = new THREE.InstancedMesh(wistGeo, wisteriaFoliage.mat, wisteriaPositions.length);
    wistIm.customDepthMaterial = wisteriaFoliage.depthMat;
    wistIm.receiveShadow = true;
    const wCols = [new THREE.Color('#ffffff'), new THREE.Color('#f4ecff'), new THREE.Color('#eae0ff')];
    wisteriaPositions.forEach(([x, y, z, s], idx) => {
      dummy.position.set(x, y, z);
      dummy.rotation.set(0, idx * 0.9, (seededRand(idx * 5) - 0.5) * 0.18);
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      wistIm.setMatrixAt(idx, dummy.matrix);
      wistIm.setColorAt(idx, wCols[idx % wCols.length]);
    });
    wallsGroup.add(wistIm);
  }

  // East Avaliani Street Real Residential Driveway Gates (flush with new NE 6.55m / SW 6.65m retaining walls!)
  const eastGateSpecs = [
    { d: 45.0, side: -1, off: 6.65, w: 3.8, h: 1.9, mat: greenGateMat, arched: false, vine: false }, // Avaliani #3 green double gate
    { d: 76.0, side: -1, off: 6.65, w: 3.5, h: 2.0, mat: darkIronMat, arched: true, vine: false },   // Mint Bay charcoal arched gate
    { d: 98.0, side: 1, off: 6.55, w: 3.6, h: 2.1, mat: rustGateMat, arched: true, vine: false },    // Cream Jerkinhead dark ornate gate
    { d: 152.0, side: -1, off: 6.65, w: 3.8, h: 1.95, mat: silverGateMat, arched: true, vine: false }, // Beige Long silver scrolled gate
    { d: 169.0, side: -1, off: 6.65, w: 3.4, h: 1.95, mat: redOrangeGateMat, arched: false, vine: true }, // Beige Long west red gate + vine pergola
  ];
  for (const gs of eastGateSpecs) {
    const pt = pointOnRoad(372721671, gs.d, gs.side, 0);
    if (pt) {
      addDrivewayGate(
        { x: pt.cx, z: pt.cz, nx: pt.nx * gs.side, nz: pt.nz * gs.side },
        gs.side,
        gs.off,
        gs.w,
        gs.h,
        gs.mat,
        gs.arched,
        gs.vine
      );
    }
  }

  // 1C. West Avaliani Street South Side: Maroon Corrugated Fence on Concrete Curb + Turquoise Panel Fence under Grapevine Pergola + Dense Trimmed Privet Hedge!
  //     (Road `100741351`, South/LEFT-heading-W side = +1, offset = 5.05m cleanly behind the new 1.8m raised concrete sidewalk!)
  const westSamples = sampleRoadWay(100741351, 2.8);
  const hedgePuffs = [];
  const pergolaVineGeo = buildLeafCardCanopyGeo(
    [{ ox: 0, oy: 0, oz: 0, rx: 1.15, ry: 0.36, rz: 0.92, aoBase: 0.62, count: 9 }],
    9,
    1.12,
    0.96,
    2.7,
    { tiltBias: 'pergola' }
  );

  for (let i = 0; i < westSamples.length - 1; i++) {
    const s0 = westSamples[i];
    const s1 = westSamples[i + 1];
    const dMid = (s0.dist + s1.dist) * 0.5;
    if (dMid < 246 || dMid > 380) continue;

    const off = 5.05;
    const x0 = s0.x + s0.nx * off, z0 = s0.z + s0.nz * off;
    const x1 = s1.x + s1.nx * off, z1 = s1.z + s1.nz * off;
    const mx = (x0 + x1) * 0.5, mz = (z0 + z1) * 0.5;
    if (!isClearOfAllDrivableRoads(mx, mz, 1.05) || !isClearOfBuildings(mx, mz, 0.8)) continue;

    const segLen = Math.hypot(x1 - x0, z1 - z0);
    const my = terrain.getHeight(mx, mz);
    const ang = Math.atan2(-(s0.nx + s1.nx), -(s0.nz + s1.nz));

    // Curb/fence-base grass & weed tufts along West Avaliani fences & hedges
    wallGrassCandidates.push([mx - s0.nx * 0.22, mz - s0.nz * 0.22, 0.82 + seededRand(i * 19.3) * 0.58]);

    if (dMid >= 326 && dMid <= 378) {
      // Tall weathered maroon corrugated metal fence sitting on concrete curb (SV-56!)
      const curb = new THREE.Mesh(new THREE.BoxGeometry(segLen + 0.12, 0.58, 0.34), concreteMat);
      curb.position.set(mx, my + 0.08, mz);
      curb.rotation.y = ang;
      const sheet = new THREE.Mesh(new THREE.BoxGeometry(segLen + 0.12, 2.08, 0.12), maroonFenceMat);
      sheet.position.set(mx, my + 1.32, mz);
      sheet.rotation.y = ang;
      sheet.castShadow = true;
      sheet.receiveShadow = true;
      wallsGroup.add(curb, sheet);
      // Dense lush green garden shrubs rising right behind maroon fence (SV-56!)
      shrubPositions.push([mx + s0.nx * 2.4, mz + s0.nz * 2.4, 1.35 + seededRand(i * 11.7) * 0.7]);
      if (i % 2 === 0) shrubPositions.push([mx + s0.nx * 5.2, mz + s0.nz * 5.2, 1.6 + seededRand(i * 5.9) * 0.8]);
    } else if (dMid >= 290 && dMid < 326) {
      // Weathered turquoise metal-and-concrete panel fence + overarching green grapevine pergola (SV-61 left!)
      const panel = new THREE.Mesh(new THREE.BoxGeometry(segLen + 0.1, 1.78, 0.16), turquoiseFenceMat);
      panel.position.set(mx, my + 0.84, mz);
      panel.rotation.y = ang;
      panel.castShadow = true;
      panel.receiveShadow = true;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 2.55, 6), turquoiseFenceMat);
      post.position.set(x0, terrain.getHeight(x0, z0) + 1.25, z0);
      wallsGroup.add(panel, post);

      // Grapevine pergola trellis beam & lush alpha-cutout overarching grape leaves tucked cleanly behind sidewalk
      const beam = new THREE.Mesh(new THREE.BoxGeometry(segLen + 0.2, 0.09, 2.2), woodPoleMat);
      beam.position.set(mx + s0.nx * 1.05, my + 2.48, mz + s0.nz * 1.05);
      beam.rotation.y = ang;
      wallsGroup.add(beam);
      for (let v = 0; v < 2; v++) {
        const vine = new THREE.Mesh(pergolaVineGeo, ivyFoliage.mat);
        vine.customDepthMaterial = ivyFoliage.depthMat;
        vine.castShadow = true;
        vine.receiveShadow = true;
        vine.position.set(
          mx + s0.nx * (0.6 + v * 0.9),
          my + 2.66 + seededRand(i * 7 + v) * 0.22,
          mz + s0.nz * (0.6 + v * 0.9)
        );
        vine.rotation.y = ang + v * 1.4;
        wallsGroup.add(vine);
      }
      shrubPositions.push([mx + s0.nx * 3.8, mz + s0.nz * 3.8, 1.1 + seededRand(i * 19.1) * 0.55]);
    } else if (dMid >= 248 && dMid < 290) {
      // Dense trimmed green privet hedge (~2.0m tall, sv_61/62!): recessed sunlit-emerald core + dense overlapping alpha-cutout privet blanket!
      const hx = mx + s0.nx * 0.38;
      const hz = mz + s0.nz * 0.38;
      const core = new THREE.Mesh(new THREE.BoxGeometry(segLen + 0.12, 1.66, 0.48), hedgeCoreMat);
      core.position.set(hx, my + 0.85, hz);
      core.rotation.y = ang;
      core.castShadow = true;
      core.receiveShadow = true;
      wallsGroup.add(core);
      // 10 lush overlapping privet clusters blanketing lower-front, mid-front, and rounded top crest!
      for (let k = 0; k < 10; k++) {
        const colIdx = k % 5;
        const rowIdx = Math.floor(k / 5);
        const frac = (colIdx + 0.3 + seededRand(i * 31 + k) * 0.4) / 5;
        const depthOff = rowIdx === 0 ? 0.14 : 0.30;
        const px = x0 + (x1 - x0) * frac + s0.nx * depthOff + (seededRand(i * 41 + k) - 0.5) * 0.18;
        const pz = z0 + (z1 - z0) * frac + s0.nz * depthOff + (seededRand(i * 47 + k) - 0.5) * 0.18;
        const py = terrain.getHeight(px, pz) + (rowIdx === 0 ? 0.62 + (colIdx % 2) * 0.54 : 1.56 + (colIdx % 2) * 0.24);
        hedgePuffs.push([px, py, pz, 0.72 + seededRand(i * 17 + k) * 0.26]);
      }
      if (i % 2 === 0) shrubPositions.push([mx + s0.nx * 3.8, mz + s0.nz * 3.8, 1.2 + seededRand(i * 23.3) * 0.55]);
    }
  }

  if (hedgePuffs.length > 0) {
    const hpGeo = buildLeafCardCanopyGeo(
      [{ ox: 0, oy: 0, oz: 0, rx: 0.74, ry: 0.64, rz: 0.62, aoBase: 0.60, count: 11 }],
      11,
      1.04,
      0.96,
      8.1
    );
    const hpIm = new THREE.InstancedMesh(hpGeo, shrubFoliage.mat, hedgePuffs.length);
    hpIm.customDepthMaterial = shrubFoliage.depthMat;
    hpIm.castShadow = true;
    hpIm.receiveShadow = true;
    const hCols = [
      new THREE.Color('#f4fae8'),
      new THREE.Color('#eaf4dc'),
      new THREE.Color('#faf8e2'),
      new THREE.Color('#e2eed6'),
    ];
    hedgePuffs.forEach(([x, y, z, s], idx) => {
      dummy.position.set(x, y, z);
      dummy.rotation.set(idx * 0.35, idx * 0.7, 0);
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      hpIm.setMatrixAt(idx, dummy.matrix);
      hpIm.setColorAt(idx, hCols[idx % hCols.length]);
    });
    wallsGroup.add(hpIm);
  }
  root.add(wallsGroup);

  // =========================================================================
  // 2. MULTI-LAYERED SUBTROPICAL COLCHIS FLORA
  //    (Alpha-cutout Botanical Canopies + Forked Bark Trunks + Arched Fan Palms
  //     + GPU Wind Sway + Dappled Leafy Shadows + Ground Contact Shadows + Grass Tufts)
  // =========================================================================
  const cypressPositions = [];
  const cedarPositions = [];
  const pinePositions = [];
  const palmPositions = [];
  const broadleafPositions = [];
  let silknetPineSpot = null;

  // 2a. EXACT Street-View Hero Trees (Cypresses, High-Canopy Silknet Pine, Palms, Plane Trees, Cedars!)
  // Tall cypress framing SW sidewalk outside Avaliani #3 (cleanly behind 2.2m SW pavement at off = 6.85m!)
  const av3Cypress = pointOnRoad(372721671, 47.2, -1, 6.85);
  if (av3Cypress && isClearOfAllDrivableRoads(av3Cypress.x, av3Cypress.z, 1.05) && isClearOfBuildings(av3Cypress.x, av3Cypress.z, 1.2)) {
    cypressPositions.push([av3Cypress.x, av3Cypress.z, 1.05]);
    registerTree(av3Cypress.x, av3Cypress.z);
  }
  // Tall columnar Italian cypress right beside Nikora Supermarket SW corner (clear of service alley 960644345!)
  if (isClearOfAllDrivableRoads(-14.5, -119.8, 1.05) && isClearOfBuildings(-14.5, -119.8, 1.2)) {
    cypressPositions.push([-14.5, -119.8, 1.18]);
    registerTree(-14.5, -119.8);
  }

  // S1 FIX (`SV-37` & `SV-40`): Dedicated tall high-canopy Silknet corner pine at (-34.2, -120.5)
  // with slim bark trunk & ZERO branches/leaves below y=7.8m so SV-37 storefront is 100% unobstructed,
  // plus a delicate low 1.15m spiky yucca rosette on Silknet's grass corner island (-35.0, -121.0)!
  {
    const px = -34.2, pz = -120.5;
    if (isClearOfAllDrivableRoads(px, pz, 1.05) && isClearOfBuildings(px, pz, 1.2)) {
      const py = terrain.getHeight(px, pz);
      const sPine = new THREE.Group();
      sPine.position.set(px, py - 0.1, pz);
      const sPineTrunkGeo = buildBranchingTrunkGeo(
        9.4,
        0.23,
        0.13,
        [
          { startY: 8.35, len: 1.35, rStart: 0.085, rEnd: 0.025, yaw: 0.5, pitch: 0.88 },
          { startY: 8.55, len: 1.25, rStart: 0.080, rEnd: 0.025, yaw: 2.6, pitch: 0.92 },
          { startY: 8.80, len: 1.15, rStart: 0.075, rEnd: 0.024, yaw: 4.5, pitch: 0.96 },
          { startY: 9.05, len: 0.95, rStart: 0.068, rEnd: 0.022, yaw: 1.4, pitch: 1.05 },
        ],
        7,
        { yStart: -0.35, rootFlare: 0.25, bendX: 0.05, bendZ: -0.04 }
      );
      const trunkMesh = new THREE.Mesh(sPineTrunkGeo, barkPineMat);
      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      sPine.add(trunkMesh);

      // Airy high alpha-cutout pine crown strictly clamped y >= 7.95m (completely above SV-37 doorway & sign!)
      const sPineCanopyGeo = buildLeafCardCanopyGeo(
        [
          { ox: 0.0, oy: 9.2, oz: 0.0, rx: 2.2, ry: 0.85, rz: 2.1, aoBase: 0.54, count: 10 },
          { ox: 1.2, oy: 9.7, oz: 0.7, rx: 1.85, ry: 0.80, rz: 1.8, aoBase: 0.58, count: 8 },
          { ox: -1.1, oy: 10.1, oz: -0.6, rx: 1.80, ry: 0.80, rz: 1.75, aoBase: 0.60, count: 8 },
          { ox: 0.2, oy: 11.2, oz: 0.1, rx: 1.70, ry: 0.85, rz: 1.65, aoBase: 0.66, count: 7 },
          { ox: -0.25, oy: 12.2, oz: -0.1, rx: 1.15, ry: 0.72, rz: 1.15, aoBase: 0.72, count: 5 },
        ],
        8,
        2.15,
        1.65,
        37.2,
        { minYClamp: 7.95 }
      );
      const sPineCanopy = new THREE.Mesh(sPineCanopyGeo, pineFoliage.mat);
      sPineCanopy.customDepthMaterial = pineFoliage.depthMat;
      sPineCanopy.castShadow = true;
      sPineCanopy.receiveShadow = true;
      sPine.add(sPineCanopy);

      root.add(sPine);
      registerTree(px, pz);
      silknetPineSpot = [px, pz, 2.9];
    }

    // Compact 1.15m yucca rosette on Silknet SW grass island (strictly clear of Tsereteli junction & SV-40!)
    const yx = -35.0, yz = -121.0;
    if (isClearOfAllDrivableRoads(yx, yz, 1.05) && isClearOfBuildings(yx, yz, 0.8)) {
      const yy = terrain.getHeight(yx, yz) + 0.22;
      const yucca = new THREE.Group();
      yucca.position.set(yx, yy, yz);
      const yStem = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.085, 0.44, 7), barkPalmMat);
      yStem.position.y = 0.22;
      yucca.add(yStem);
      const yLeafMat = new THREE.MeshStandardMaterial({ color: '#457c34', roughness: 0.68, side: THREE.DoubleSide });
      const bladeGeo = new THREE.ConeGeometry(0.065, 0.84, 4);
      bladeGeo.scale(1.0, 1.0, 0.16);
      bladeGeo.translate(0, 0.42, 0);
      for (let tier = 0; tier < 3; tier++) {
        const count = tier === 0 ? 10 : tier === 1 ? 8 : 5;
        const tilt = tier === 0 ? 1.05 : tier === 1 ? 0.62 : 0.24;
        const sc = tier === 0 ? 1.02 : tier === 1 ? 0.88 : 0.70;
        for (let f = 0; f < count; f++) {
          const a = (f / count) * Math.PI * 2 + tier * 0.42;
          const blade = new THREE.Mesh(bladeGeo, yLeafMat);
          blade.scale.setScalar(sc);
          blade.position.set(0, 0.36 + tier * 0.05, 0);
          blade.rotation.order = 'YXZ';
          blade.rotation.y = a;
          blade.rotation.x = tilt;
          yucca.add(blade);
        }
      }
      mergeStaticGroupByMaterial(yucca);
      root.add(yucca);
    }
  }

  // Majestic single plane tree centered in Park Hotel's front courtyard lawn + lush flanking trees (sv_02!)
  if (isClearOfAllDrivableRoads(200.0, 229.6, 1.05) && isClearOfBuildings(200.0, 229.6, 1.0)) {
    broadleafPositions.push([200.0, 229.6, 1.28, false]);
    registerTree(200.0, 229.6);
  }
  for (const [bx, bz, s] of [
    [224.0, 226.5, 1.32],
    [232.0, 222.0, 1.38],
    [228.5, 212.0, 1.28],
    [172.0, 214.0, 1.18],
  ]) {
    if (isClearOfBuildings(bx, bz, 2.0) && isClearOfAllDrivableRoads(bx, bz, 1.2)) {
      broadleafPositions.push([bx, bz, s, false]);
      registerTree(bx, bz);
    }
  }

  // Lush June-green Rustaveli St & Central Park backdrop trees (SV-02, SV-03, SV-04, SV-05!)
  // Positioned cleanly BEHIND the newly rebuilt South sidewalk (`z = 261..265`) of widened 8.2m way/127168682!
  for (const [px, pz, s, kind] of [
    // Right-curb (South verge) whitewashed Rustaveli pines seen in SV-03 & SV-04
    [168.0, 263.8, 1.08, 'pine'],
    [180.0, 263.2, 1.15, 'pine'],
    [198.0, 262.8, 1.18, 'pine'],
    [214.0, 262.5, 1.15, 'broadleaf'],
    [232.0, 261.8, 1.25, 'broadleaf'],
    [248.0, 261.0, 1.3, 'cedar'],
    [136.0, 267.0, 1.25, 'cedar'],
    [152.0, 268.5, 1.22, 'broadleaf'],
    [118.0, 272.5, 1.28, 'broadleaf'],
    // Lush woodland right behind Central Park Gates (SV-05!)
    [60.0, 294.0, 1.32, 'broadleaf'],
    [74.0, 298.0, 1.28, 'cedar'],
    [88.0, 294.0, 1.32, 'broadleaf'],
    [48.0, 286.0, 1.24, 'cedar'],
    [104.0, 286.0, 1.26, 'broadleaf'],
  ]) {
    if (isClearOfBuildings(px, pz, 2.2) && isClearOfAllDrivableRoads(px, pz, 1.2)) {
      if (kind === 'pine') pinePositions.push([px, pz, s]);
      else if (kind === 'cedar') cedarPositions.push([px, pz, s]);
      else broadleafPositions.push([px, pz, s, false]);
      registerTree(px, pz);
    }
  }

  // EAST (Central Park) Border of Shota Rustaveli St (`240137991`, `x=135..160, z=110..210`, SV-11 left!):
  // Dense mature June deciduous / cedar / whitewashed-pine park-edge treeline directly behind the East sidewalk!
  for (let d = 8; d <= 104; d += 8.5) {
    const ptEdge = pointOnRoad(240137991, d, 1, 12.2 + (d % 3) * 1.1);
    if (
      ptEdge &&
      canPlaceTreeAt(ptEdge.x, ptEdge.z, 6.8) &&
      isClearOfBuildings(ptEdge.x, ptEdge.z, 2.6) &&
      isClearOfAllDrivableRoads(ptEdge.x, ptEdge.z, 1.5) &&
      isClearOfExclusionAreas(ptEdge.x, ptEdge.z, 1.8)
    ) {
      const r = seededRand(d * 17.3);
      if (r < 0.25) pinePositions.push([ptEdge.x, ptEdge.z, 1.12 + r * 0.25]);
      else if (r < 0.5) cedarPositions.push([ptEdge.x, ptEdge.z, 1.18 + r * 0.25]);
      else broadleafPositions.push([ptEdge.x, ptEdge.z, 1.2 + (r - 0.5) * 0.3, r > 0.72]);
      registerTree(ptEdge.x, ptEdge.z);
    }
    if (d % 17 < 8.5) {
      const shPt = pointOnRoad(240137991, d + 4.0, 1, 11.4);
      if (shPt && isClearOfAllDrivableRoads(shPt.x, shPt.z, 1.3) && isClearOfBuildings(shPt.x, shPt.z, 1.8)) {
        shrubPositions.push([shPt.x, shPt.z, 0.95 + seededRand(d * 5.1) * 0.45]);
      }
    }
    const ptDeep = pointOnRoad(240137991, d + 3.5, 1, 20.5 + (d % 4) * 1.8);
    if (
      ptDeep &&
      canPlaceTreeAt(ptDeep.x, ptDeep.z, 7.5) &&
      isClearOfBuildings(ptDeep.x, ptDeep.z, 2.8) &&
      isClearOfAllDrivableRoads(ptDeep.x, ptDeep.z, 1.8) &&
      isClearOfExclusionAreas(ptDeep.x, ptDeep.z, 2.0)
    ) {
      if (seededRand(d * 29.1) < 0.42) cedarPositions.push([ptDeep.x, ptDeep.z, 1.24 + seededRand(d * 7) * 0.28]);
      else broadleafPositions.push([ptDeep.x, ptDeep.z, 1.26 + seededRand(d * 11) * 0.3, false]);
      registerTree(ptDeep.x, ptDeep.z);
    }
  }

  // Lush overhanging broadleaf grove along East Avaliani SW behind limestone wall opposite Central Hotel & Nikora (sv_35 left!)
  for (let d = 178; d <= 220; d += 12) {
    const pt = pointOnRoad(372721671, d, -1, 10.2);
    if (pt && isClearOfBuildings(pt.x, pt.z, 2.2) && isClearOfAllDrivableRoads(pt.x, pt.z, 2.0)) {
      broadleafPositions.push([pt.x, pt.z, 1.18 + seededRand(d * 5) * 0.32, false]);
      registerTree(pt.x, pt.z);
    }
  }

  // Columnar thuja/cypress clusters flanking Bank of Georgia front yard (sv_45!)
  for (const [cx, cz, s] of [
    [-99.2, -118.2, 0.58],
    [-101.6, -119.0, 0.68],
    [-108.8, -120.4, 0.76],
    [-111.5, -121.4, 0.82],
    [-113.8, -122.2, 0.7],
  ]) {
    if (isClearOfBuildings(cx, cz, 1.2) && isClearOfAllDrivableRoads(cx, cz, 1.05)) {
      cypressPositions.push([cx, cz, s]);
      registerTree(cx, cz);
    }
  }

  // Tall conical spruce/cypress right between Orion Bas-Relief & Hotel Prometheus (sv_12!)
  if (isClearOfAllDrivableRoads(70.5, 98.5, 1.05) && isClearOfBuildings(70.5, 98.5, 1.0)) {
    cypressPositions.push([70.5, 98.5, 1.22]);
    registerTree(70.5, 98.5);
  }
  for (let pz = 64; pz <= 122; pz += 5.5) {
    shrubPositions.push([73.5, pz, 0.72 + seededRand(pz * 3.1) * 0.32]);
  }

  // Neat manicured emerald arborvitae shrubs hugging Park Hotel's façade (sv_02 — compact 2.8m height!)
  for (const [cx, cz, s] of [
    [176.5, 226.8, 0.28],
    [182.5, 226.8, 0.31],
    [188.5, 226.8, 0.29],
    [194.0, 226.8, 0.27],
  ]) {
    if (isClearOfAllDrivableRoads(cx, cz, 1.05)) {
      cypressPositions.push([cx, cz, s]);
      registerTree(cx, cz);
    }
  }

  // Iconic tall lush broadleaf tree & background woodland right of Nikala Hotel (SV-48!)
  for (const [bx, bz, s] of [
    [-55.5, -228.5, 1.32],
    [-46.5, -234.0, 1.18],
    [-36.0, -238.0, 1.22],
    [-25.0, -234.0, 1.15],
  ]) {
    if (isClearOfBuildings(bx, bz, 2.0) && isClearOfAllDrivableRoads(bx, bz, 1.6)) {
      broadleafPositions.push([bx, bz, s, false]);
      registerTree(bx, bz);
    }
  }

  // Huge shady broadleaf/plane trees towering over Clean House East flower kiosk & walkway (sv_41!)
  for (const [bx, bz, s] of [
    [-55.2, -100.5, 1.36],
    [-58.5, -93.0, 1.3],
    [-51.5, -88.0, 1.22],
  ]) {
    if (isClearOfBuildings(bx, bz, 1.8) && isClearOfAllDrivableRoads(bx, bz, 1.2)) {
      broadleafPositions.push([bx, bz, s, false]);
      registerTree(bx, bz);
    }
  }

  // Iconic Chinese Windmill Fan Palms along East Avaliani St (beside Khinkali House+ & Ochre Stairs & Avaliani #3!)
  const eastPalmAnchors = [
    { d: 112.0, side: 1, off: 8.8, s: 1.05 },
    { d: 115.5, side: 1, off: 12.2, s: 1.18 },
    { d: 74.0, side: 1, off: 8.8, s: 0.95 },
    { d: 44.0, side: -1, off: 9.8, s: 0.92 },
    { d: 158.0, side: 1, off: 10.5, s: 1.02 },
  ];
  for (const pa of eastPalmAnchors) {
    const pt = pointOnRoad(372721671, pa.d, pa.side, pa.off);
    if (pt && isClearOfBuildings(pt.x, pt.z, 1.6) && isClearOfAllDrivableRoads(pt.x, pt.z, 1.2)) {
      palmPositions.push([pt.x, pt.z, pa.s]);
      registerTree(pt.x, pt.z);
    }
  }

  // Dense lush woodland canopy directly behind Sanatorium Miner Gatehouse & East Avaliani perimeter wall (SV-16, SV-17, SV-19, SV-21, SV-23!)
  for (let d = 6; d <= 66; d += 6.5) {
    const pt1 = pointOnRoad(372721671, d, 1, 10.2 + (d % 4) * 1.4);
    if (pt1 && isClearOfBuildings(pt1.x, pt1.z, 2.2) && isClearOfAllDrivableRoads(pt1.x, pt1.z, 1.4) && isClearOfMinerDrive(pt1.x, pt1.z, 4.4)) {
      if (d < 54 && d % 13 < 6.5) cedarPositions.push([pt1.x, pt1.z, 1.28 + seededRand(d) * 0.25]);
      else broadleafPositions.push([pt1.x, pt1.z, 1.26 + seededRand(d * 3) * 0.28, false]);
      registerTree(pt1.x, pt1.z);
    }
    const pt2 = pointOnRoad(372721671, d, 1, 19.5 + (d % 3) * 2.4);
    if (
      pt2 &&
      isClearOfBuildings(pt2.x, pt2.z, 2.6) &&
      isClearOfAllDrivableRoads(pt2.x, pt2.z, 1.5) &&
      isClearOfMinerDrive(pt2.x, pt2.z, 4.4) &&
      canPlaceTreeAt(pt2.x, pt2.z, 7.0)
    ) {
      if (d < 40 && seededRand(d * 11) < 0.5) cedarPositions.push([pt2.x, pt2.z, 1.32 + seededRand(d * 7) * 0.26]);
      else broadleafPositions.push([pt2.x, pt2.z, 1.3 + seededRand(d * 7) * 0.28, false]);
      registerTree(pt2.x, pt2.z);
    }
  }

  // Dense towering June canopy directly behind Miner Gatehouse & SE curved fluted-pier perimeter (`x=160..195, z=-10..80`, sv_16, sv_19, final_step_20.png!)
  // Strictly clear of Miner entrance drive & Miner building — ZERO bare golf lawn behind Gatehouse!
  for (let gx = 161.5; gx <= 196.0; gx += 7.8) {
    for (let gz = -10.0; gz <= 76.0; gz += 7.8) {
      const jx = gx + (seededRand(gx * 7.1 + gz * 3.7) - 0.5) * 3.2;
      const jz = gz + (seededRand(gx * 5.3 + gz * 9.1) - 0.5) * 3.2;
      if (!canPlaceTreeAt(jx, jz, 6.4)) continue;
      if (!isClearOfBuildings(jx, jz, 2.8)) continue;
      if (!isClearOfAllDrivableRoads(jx, jz, 1.4)) continue;
      if (!isClearOfMinerDrive(jx, jz, 4.6)) continue;
      if (!isClearOfExclusionAreas(jx, jz, 1.8)) continue;
      const r = seededRand(gx * 13.7 + gz * 19.3);
      // Towering Deodar Cedars NW/behind Gatehouse (sv_16 left) + giant leafy June broadleaf trees SE of Gatehouse (sv_16 right & final_step_20.png!)
      if (jz < 24 && r < 0.62) {
        cedarPositions.push([jx, jz, 1.28 + r * 0.32]);
      } else if (r < 0.24) {
        cedarPositions.push([jx, jz, 1.22 + r * 0.3]);
      } else {
        broadleafPositions.push([jx, jz, 1.26 + r * 0.3, false]);
      }
      registerTree(jx, jz);
    }
  }
  // Understory foliage shrubs tucked right behind the SE Miner fluted-pier fence so zero lawn peeks through iron spears
  for (const [sx, sz, sc] of [
    [160.2, 34.5, 1.25],
    [162.8, 41.0, 1.3],
    [164.5, 48.0, 1.2],
    [166.0, 55.5, 1.32],
    [167.2, 62.5, 1.25],
    [168.4, 69.5, 1.22],
  ]) {
    if (isClearOfAllDrivableRoads(sx, sz, 1.2) && isClearOfMinerDrive(sx, sz, 3.8)) {
      shrubPositions.push([sx, sz, sc]);
    }
  }

  // Iconic whitewashed-trunk mature deciduous trees behind East Shota Rustaveli North balustrade (`final_step_20.png` & `sv_16` far right!)
  for (const [wx, wz, s] of [
    [174.0, 73.0, 1.32],
    [185.0, 80.5, 1.28],
    [196.0, 81.5, 1.32],
    [207.0, 81.5, 1.28],
    [218.0, 81.5, 1.3],
  ]) {
    if (isClearOfBuildings(wx, wz, 2.2) && isClearOfAllDrivableRoads(wx, wz, 1.2)) {
      broadleafPositions.push([wx, wz, s, true]);
      registerTree(wx, wz);
    }
  }

  // Lush residential garden trees behind East & West Avaliani fences (so yards feel genuinely inhabited!)
  for (let d = 22; d <= 165; d += 15) {
    for (const side of [1, -1]) {
      const pt = pointOnRoad(372721671, d, side, 12.5 + seededRand(d * 5 + side) * 6.0);
      if (!pt || !canPlaceTreeAt(pt.x, pt.z, 8.0)) continue;
      if (!isClearOfBuildings(pt.x, pt.z, 2.8) || !isClearOfAllDrivableRoads(pt.x, pt.z, 2.0) || !isClearOfForecourts(pt.x, pt.z)) continue;
      const r = seededRand(d * 13 + side * 7);
      if (r < 0.18) cypressPositions.push([pt.x, pt.z, 0.92 + r * 0.5]);
      else if (r < 0.36) palmPositions.push([pt.x, pt.z, 0.85 + r * 0.35]);
      else broadleafPositions.push([pt.x, pt.z, 0.98 + r * 0.38, false]);
      registerTree(pt.x, pt.z);
    }
  }
  // West Avaliani south residential yards behind maroon/turquoise/hedge + hillside treeline STRICTLY behind West Stone Hall (d<=332, clear of SV-55!)
  for (let d = 240; d <= 380; d += 12) {
    const ptS = pointOnRoad(100741351, d, 1, 9.5 + seededRand(d * 7) * 7.0);
    if (ptS && canPlaceTreeAt(ptS.x, ptS.z, 7.5) && isClearOfBuildings(ptS.x, ptS.z, 2.4) && isClearOfAllDrivableRoads(ptS.x, ptS.z, 2.0)) {
      if (seededRand(d * 3) < 0.2) cypressPositions.push([ptS.x, ptS.z, 0.9 + seededRand(d) * 0.3]);
      else broadleafPositions.push([ptS.x, ptS.z, 1.0 + seededRand(d * 11) * 0.38, false]);
      registerTree(ptS.x, ptS.z);
    }
    // Hillside treeline strictly West of Market West Annex (d <= 332 so ZERO stray pines appear behind SV-55!)
    if (d <= 332) {
      const ptN = pointOnRoad(100741351, d, -1, 24.0 + seededRand(d * 13) * 12.0);
      if (ptN && canPlaceTreeAt(ptN.x, ptN.z, 8.5) && isClearOfBuildings(ptN.x, ptN.z, 3.0) && isClearOfAllDrivableRoads(ptN.x, ptN.z, 2.5) && isClearOfForecourts(ptN.x, ptN.z)) {
        if (seededRand(d * 5) < 0.45) cedarPositions.push([ptN.x, ptN.z, 1.15 + seededRand(d * 5) * 0.3]);
        else broadleafPositions.push([ptN.x, ptN.z, 1.15 + seededRand(d * 7) * 0.3, false]);
        registerTree(ptN.x, ptN.z);
      }
    }
  }

  // Tall Deodar Cedar framing Market Plaza right horizon (sv_51!)
  for (const [cx, cz, s] of [
    [-116.5, -172.0, 1.24],
    [-124.0, -168.0, 1.05],
  ]) {
    if (isClearOfBuildings(cx, cz, 2.0) && isClearOfAllDrivableRoads(cx, cz, 1.8)) {
      cedarPositions.push([cx, cz, s]);
      registerTree(cx, cz);
    }
  }

  // 2b. Iconic Himalayan Deodar Cedars framing Central Park Monumental Gates & Sanatorium Miner courtyard
  if (mf.parkGates) {
    const pg = mf.parkGates;
    const tx = pg.nz;
    const tz = -pg.nx;
    const gateOffsets = [
      [-15, -6, 1.25], [-9, -11, 1.35], [-19, -10, 1.15],
      [9, -10, 1.3], [16, -6, 1.35], [22, -9, 1.2],
    ];
    for (const [u, v, s] of gateOffsets) {
      const cx = pg.x + tx * u + pg.nx * v;
      const cz = pg.z + tz * u + pg.nz * v;
      if (isClearOfBuildings(cx, cz, 2.5) && isClearOfAllDrivableRoads(cx, cz, 1.2)) {
        cedarPositions.push([cx, cz, s]);
        registerTree(cx, cz);
      }
    }
  }
  if (mf.minerFountain) {
    const f = mf.minerFountain;
    const tx = f.nz;
    const tz = -f.nx;
    const minerCedars = [
      [-21, -4, 1.35], [-26, 6, 1.25], [-19, 14, 1.15],
      [21, -4, 1.35], [26, 6, 1.3], [22, 15, 1.2],
    ];
    for (const [u, v, s] of minerCedars) {
      const cx = f.x + tx * u + f.nx * v;
      const cz = f.z + tz * u + f.nz * v;
      if (isClearOfBuildings(cx, cz, 3.0) && isClearOfAllDrivableRoads(cx, cz, 1.4)) {
        cedarPositions.push([cx, cz, s]);
        registerTree(cx, cz);
      }
    }
  }

  // 2c. Shota Rustaveli St whitewashed-trunk pines & fan palms
  const segs = roadsApi.roadSegments || [];
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (s.bridge || s.len < 3.5) continue;
    const nameLow = (s.nameEn || '').toLowerCase();
    const isRustaveli = nameLow.includes('rustaveli');
    const midX = (s.x0 + s.x1) * 0.5;
    const midZ = (s.z0 + s.z1) * 0.5;
    const isParkPromenade =
      s.bucketKey === 'parkPath' && parkAreas.some((p) => pointInAreaWithHoles(midX, midZ, p));

    if (!isRustaveli && !isParkPromenade) continue;

    const nx = -s.dz;
    const nz = s.dx;
    const sideOffset = (s.widthM || 7.0) * 0.5 + (isRustaveli ? 3.4 : 2.3);
    const spacing = (isRustaveli ? 15.5 : 19) / Math.sqrt(density);
    const steps = Math.max(1, Math.floor(s.len / spacing));

    for (let k = 0; k < steps; k++) {
      const t = (k + 0.5) / steps;
      const side = (i + k) % 2 === 0 ? 1 : -1;
      const px = s.x0 + s.dx * (s.len * t) + nx * sideOffset * side;
      const pz = s.z0 + s.dz * (s.len * t) + nz * sideOffset * side;
      if (px < bounds.xMin || px > bounds.xMax || pz < bounds.zNorth || pz > bounds.zSouth) continue;
      if (!canPlaceTreeAt(px, pz, 9.5)) continue;
      if (!isClearOfAllDrivableRoads(px, pz, 1.8)) continue;
      if (!isClearOfForecourts(px, pz)) continue;
      if (!isClearOfBuildings(px, pz, 3.2)) continue;
      if (!isClearOfExclusionAreas(px, pz, 2.2)) continue;
      if (!isClearOfWaterways(px, pz, 1.8)) continue;

      const r = seededRand(i * 31 + k * 17 + side * 7);
      if (isRustaveli && r < 0.52) {
        pinePositions.push([px, pz, 0.95 + r * 0.35]);
      } else if (r < 0.72) {
        broadleafPositions.push([px, pz, 1.0 + r * 0.35, isRustaveli]);
      } else if (r < 0.88) {
        cedarPositions.push([px, pz, 0.95 + r * 0.3]);
      } else {
        palmPositions.push([px, pz, 0.88 + r * 0.25]);
      }
      registerTree(px, pz);
    }
  }

  // 2d. Trees strictly inside real OSM park & forest polygons (respecting holes & paved areas!)
  let polySeed = 101;
  for (const area of woodedAreas) {
    const isForest = area.kind === 'forest' || area.kind === 'wood';
    const step = (isForest ? 16.5 : 18.5) / Math.sqrt(density);
    const bb = area.bbox;
    const startX = Math.max(bounds.xMin + 4, bb.minX);
    const endX = Math.min(bounds.xMax - 4, bb.maxX);
    const startZ = Math.max(bounds.zNorth + 4, bb.minZ);
    const endZ = Math.min(bounds.zSouth - 4, bb.maxZ);

    for (let gx = startX; gx <= endX; gx += step) {
      for (let gz = startZ; gz <= endZ; gz += step) {
        polySeed++;
        const x = gx + (seededRand(polySeed * 13.7) - 0.5) * step * 0.76;
        const z = gz + (seededRand(polySeed * 29.3) - 0.5) * step * 0.76;

        if (!pointInAreaWithHoles(x, z, area)) continue;
        if (!canPlaceTreeAt(x, z, isForest ? 8.5 : 9.5)) continue;
        if (!isClearOfAllDrivableRoads(x, z, 2.2)) continue;
        if (!isClearOfForecourts(x, z)) continue;
        if (!isClearOfBuildings(x, z, 3.8)) continue;
        if (!isClearOfExclusionAreas(x, z, 2.4)) continue;
        if (!isClearOfWaterways(x, z, 2.2)) continue;

        const pick = seededRand(polySeed * 53.1);
        const scale = 0.9 + seededRand(polySeed * 71.9) * 0.55;
        if (pick < 0.34) {
          cedarPositions.push([x, z, scale * 1.1]);
        } else if (!isForest && pick < 0.46) {
          palmPositions.push([x, z, scale * 0.92]);
        } else if (pick < 0.54) {
          cypressPositions.push([x, z, scale * 0.95]);
        } else {
          broadleafPositions.push([x, z, scale * 1.12, false]);
        }
        registerTree(x, z);
      }
    }
  }

  // Final bulletproof clearance guard on every single tree list (ZERO trees inside any drivable road, Miner Plaza, Roundabout, or Tsereteli Junction!)
  const safeCypress = cypressPositions.filter(([x, z]) => isClearOfAllDrivableRoads(x, z, 1.05));
  const safeCedar = cedarPositions.filter(([x, z]) => isClearOfAllDrivableRoads(x, z, 1.05));
  const safePine = pinePositions.filter(([x, z]) => isClearOfAllDrivableRoads(x, z, 1.05));
  const safePalm = palmPositions.filter(([x, z]) => isClearOfAllDrivableRoads(x, z, 1.05));
  const safeBroadleaf = broadleafPositions.filter(([x, z]) => isClearOfAllDrivableRoads(x, z, 1.05));

  // --- Photorealistic Instanced Botanical Mesh Builders (ZERO Icosahedron Blobs!) ---
  // Each species renders in just 1 leaf InstancedMesh + 1 bark/branch InstancedMesh!
  const treeShadowSpots = [];

  // A. Slender Feathery Columnar Italian Cypresses & Arborvitae (~28 stacked cypress sprig cards)
  if (safeCypress.length > 0) {
    const cTrunkGeo = buildBranchingTrunkGeo(9.4, 0.23, 0.06, [], 7, {
      yStart: -0.35,
      rootFlare: 0.28,
      bendX: 0.03,
      bendZ: 0.02,
      tileH: 1.8,
    });
    const cTrunks = new THREE.InstancedMesh(cTrunkGeo, barkPineMat, safeCypress.length);
    cTrunks.castShadow = true;
    cTrunks.receiveShadow = true;

    const cCanopyGeo = buildLeafCardCanopyGeo(
      [
        { ox: 0.04, oy: 2.9, oz: -0.04, rx: 1.05, ry: 1.35, rz: 1.02, aoBase: 0.45, count: 9, wScale: 1.08, hScale: 1.08 },
        { ox: -0.05, oy: 4.6, oz: 0.04, rx: 1.02, ry: 1.40, rz: 1.00, aoBase: 0.50, count: 9, wScale: 1.05, hScale: 1.08 },
        { ox: 0.04, oy: 6.3, oz: 0.04, rx: 0.90, ry: 1.35, rz: 0.88, aoBase: 0.54, count: 8, wScale: 0.96, hScale: 1.02 },
        { ox: -0.04, oy: 8.0, oz: -0.04, rx: 0.72, ry: 1.25, rz: 0.72, aoBase: 0.60, count: 8, wScale: 0.86, hScale: 0.96 },
        { ox: 0.02, oy: 9.5, oz: 0.02, rx: 0.52, ry: 1.15, rz: 0.52, aoBase: 0.66, count: 6, wScale: 0.74, hScale: 0.88 },
        { ox: 0.0, oy: 11.0, oz: 0.0, rx: 0.30, ry: 1.00, rz: 0.30, aoBase: 0.72, count: 4, wScale: 0.60, hScale: 0.78 },
      ],
      7,
      1.78,
      2.35,
      11.5,
      { tiltBias: 'vertical' }
    );
    const cCanopy = new THREE.InstancedMesh(cCanopyGeo, cypressFoliage.mat, safeCypress.length);
    cCanopy.customDepthMaterial = cypressFoliage.depthMat;
    cCanopy.castShadow = true;
    cCanopy.receiveShadow = true;

    const cPal = [new THREE.Color('#f0f8ec'), new THREE.Color('#e4f2de'), new THREE.Color('#f6faf0'), new THREE.Color('#dcebd6')];
    safeCypress.forEach(([x, z, s], idx) => {
      const y = terrain.getHeight(x, z);
      dummy.position.set(x, y - 0.15, z);
      dummy.rotation.set(0, seededRand(idx * 13) * Math.PI * 2, 0);
      dummy.scale.set(s * 0.94, s * (0.95 + seededRand(idx * 7) * 0.18), s * 0.94);
      dummy.updateMatrix();
      cTrunks.setMatrixAt(idx, dummy.matrix);
      cCanopy.setMatrixAt(idx, dummy.matrix);
      cCanopy.setColorAt(idx, cPal[idx % cPal.length]);
      treeShadowSpots.push([x, z, Math.max(1.2, 2.05 * s)]);
    });
    root.add(cTrunks, cCanopy);
  }

  // B. Himalayan Deodar Cedars (Tall trunk + nested drooping bough limbs + ~90 lush layered feathery cedar needle-bough cards!)
  const trunkSides = quality === 'low' ? 6 : 8;
  if (safeCedar.length > 0) {
    const cedarBranches = [];
    const branchTiers = [
      { y: 4.3, count: 3, len: 1.35, pitch: 0.04, droop: 0.14, r0: 0.10, aOff: 0.1 },
      { y: 5.9, count: 3, len: 1.18, pitch: 0.06, droop: 0.12, r0: 0.09, aOff: 1.15 },
      { y: 7.6, count: 3, len: 0.96, pitch: 0.08, droop: 0.10, r0: 0.075, aOff: 2.2 },
      { y: 9.4, count: 2, len: 0.72, pitch: 0.12, droop: 0.08, r0: 0.06, aOff: 0.65 },
      { y: 11.0, count: 2, len: 0.45, pitch: 0.16, droop: 0.05, r0: 0.048, aOff: 2.1 },
    ];
    for (const bt of branchTiers) {
      for (let b = 0; b < bt.count; b++) {
        cedarBranches.push({
          startY: bt.y + b * 0.16,
          len: bt.len,
          rStart: bt.r0,
          rEnd: 0.022,
          yaw: (b / bt.count) * Math.PI * 2 + bt.aOff,
          pitch: bt.pitch,
          droop: bt.droop,
        });
      }
    }
    const trunkGeo = buildBranchingTrunkGeo(12.6, 0.44, 0.09, cedarBranches, trunkSides, {
      yStart: -0.45,
      rootFlare: 0.36,
      bendX: 0.07,
      bendZ: -0.05,
      tileH: 2.2,
    });
    const trunks = new THREE.InstancedMesh(trunkGeo, barkPineMat, safeCedar.length);
    trunks.castShadow = true;
    trunks.receiveShadow = true;

    const cedarCanopyGeo = buildLeafCardCanopyGeo(
      [
        { ox: 0.15, oy: 3.7, oz: -0.15, rx: 3.45, ry: 0.95, rz: 3.35, aoBase: 0.44, count: 14, wScale: 1.15, hScale: 1.12 },
        { ox: -0.35, oy: 4.9, oz: 0.25, rx: 3.25, ry: 0.92, rz: 3.20, aoBase: 0.48, count: 13, wScale: 1.10, hScale: 1.06 },
        { ox: 0.30, oy: 6.1, oz: 0.20, rx: 2.95, ry: 0.90, rz: 2.90, aoBase: 0.52, count: 12, wScale: 1.04, hScale: 1.02 },
        { ox: -0.25, oy: 7.3, oz: -0.25, rx: 2.65, ry: 0.88, rz: 2.60, aoBase: 0.56, count: 11, wScale: 0.98, hScale: 0.96 },
        { ox: 0.20, oy: 8.5, oz: -0.15, rx: 2.35, ry: 0.86, rz: 2.30, aoBase: 0.60, count: 10, wScale: 0.92, hScale: 0.92 },
        { ox: -0.18, oy: 9.7, oz: 0.15, rx: 1.95, ry: 0.84, rz: 1.90, aoBase: 0.64, count: 9, wScale: 0.84, hScale: 0.86 },
        { ox: 0.12, oy: 10.9, oz: -0.10, rx: 1.55, ry: 0.80, rz: 1.50, aoBase: 0.68, count: 8, wScale: 0.76, hScale: 0.80 },
        { ox: -0.06, oy: 12.1, oz: 0.08, rx: 1.10, ry: 0.78, rz: 1.08, aoBase: 0.72, count: 7, wScale: 0.66, hScale: 0.74 },
        { ox: 0.0, oy: 13.2, oz: 0.0, rx: 0.68, ry: 0.72, rz: 0.68, aoBase: 0.78, count: 6, wScale: 0.55, hScale: 0.66 },
      ],
      10,
      3.15,
      2.42,
      21.4,
      { tiltBias: 'droop' }
    );
    const cedarCanopy = new THREE.InstancedMesh(cedarCanopyGeo, cedarFoliage.mat, safeCedar.length);
    cedarCanopy.customDepthMaterial = cedarFoliage.depthMat;
    cedarCanopy.castShadow = true;
    cedarCanopy.receiveShadow = true;

    const cPal = [new THREE.Color('#f4faf2'), new THREE.Color('#e8f5ec'), new THREE.Color('#fafaf0'), new THREE.Color('#e0efe5')];
    safeCedar.forEach(([x, z, s], idx) => {
      const y = terrain.getHeight(x, z);
      dummy.position.set(x, y - 0.2, z);
      dummy.rotation.set(0, seededRand(idx * 11) * Math.PI * 2, 0);
      dummy.scale.set(s, s * (0.95 + seededRand(idx * 7) * 0.22), s);
      dummy.updateMatrix();
      trunks.setMatrixAt(idx, dummy.matrix);
      cedarCanopy.setMatrixAt(idx, dummy.matrix);
      cedarCanopy.setColorAt(idx, cPal[idx % cPal.length]);
      treeShadowSpots.push([x, z, 4.35 * s]);
    });
    root.add(trunks, cedarCanopy);
  }

  // C. Shota Rustaveli Whitewashed Pines (Flared whitewashed base + nested reddish-brown barkPine limbs + ~52 pine needle cards!)
  if (safePine.length > 0) {
    const whiteLowerGeo = buildBranchingTrunkGeo(1.55, 0.34, 0.24, [], trunkSides, {
      yStart: -0.45,
      heightSegs: 3,
      rootFlare: 0.32,
      bendX: 0.02,
      bendZ: -0.02,
      tileH: 1.5,
    });
    const upperTrunkGeo = buildBranchingTrunkGeo(
      6.0,
      0.24,
      0.14,
      [
        { startY: 4.95, len: 1.40, rStart: 0.10, rEnd: 0.028, yaw: 0.45, pitch: 0.85 },
        { startY: 5.15, len: 1.32, rStart: 0.095, rEnd: 0.026, yaw: 2.25, pitch: 0.88 },
        { startY: 5.35, len: 1.25, rStart: 0.090, rEnd: 0.025, yaw: 3.95, pitch: 0.92 },
        { startY: 5.60, len: 1.12, rStart: 0.082, rEnd: 0.024, yaw: 5.35, pitch: 1.00 },
      ],
      trunkSides,
      { yStart: 1.48, heightSegs: 4, rootFlare: 0.0, bendX: 0.07, bendZ: -0.05, tileH: 2.0 }
    );

    const lowerIm = new THREE.InstancedMesh(whiteLowerGeo, whitewashedBarkMat, safePine.length);
    lowerIm.castShadow = true;
    lowerIm.receiveShadow = true;
    const upperIm = new THREE.InstancedMesh(upperTrunkGeo, barkPineMat, safePine.length);
    upperIm.castShadow = true;
    upperIm.receiveShadow = true;

    const pineCanopyGeo = buildLeafCardCanopyGeo(
      [
        { ox: 0.0, oy: 6.3, oz: 0.0, rx: 2.55, ry: 1.25, rz: 2.45, aoBase: 0.48, count: 16 },
        { ox: 1.35, oy: 5.8, oz: 0.85, rx: 2.05, ry: 1.05, rz: 1.95, aoBase: 0.52, count: 13 },
        { ox: -1.15, oy: 6.8, oz: -0.75, rx: 2.00, ry: 1.10, rz: 2.00, aoBase: 0.56, count: 13 },
        { ox: 0.35, oy: 7.7, oz: -0.45, rx: 1.65, ry: 1.05, rz: 1.60, aoBase: 0.64, count: 10 },
      ],
      13,
      2.55,
      2.25,
      5.2
    );
    const pineCanopy = new THREE.InstancedMesh(pineCanopyGeo, pineFoliage.mat, safePine.length);
    pineCanopy.customDepthMaterial = pineFoliage.depthMat;
    pineCanopy.castShadow = true;
    pineCanopy.receiveShadow = true;

    const pPal = [new THREE.Color('#f8faf0'), new THREE.Color('#eef5e2'), new THREE.Color('#faf4e4'), new THREE.Color('#e6f0da')];
    safePine.forEach(([x, z, s], idx) => {
      const y = terrain.getHeight(x, z);
      dummy.position.set(x, y - 0.15, z);
      dummy.rotation.set(0, seededRand(idx * 17) * Math.PI * 2, 0);
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      lowerIm.setMatrixAt(idx, dummy.matrix);
      upperIm.setMatrixAt(idx, dummy.matrix);
      pineCanopy.setMatrixAt(idx, dummy.matrix);
      pineCanopy.setColorAt(idx, pPal[idx % pPal.length]);
      treeShadowSpots.push([x, z, 3.55 * s]);
    });
    root.add(lowerIm, upperIm, pineCanopy);
  }

  // D. Deciduous Broadleaf / Plane & Fig Trees (Nested forked 5-limb bark trunk + ~66 arched broadleaf cards + whitewash collars!)
  if (safeBroadleaf.length > 0) {
    const bTrunkGeo = buildBranchingTrunkGeo(
      5.0,
      0.40,
      0.21,
      [
        { startY: 3.85, len: 1.55, rStart: 0.14, rEnd: 0.036, yaw: 0.50, pitch: 0.94 },
        { startY: 4.00, len: 1.50, rStart: 0.135, rEnd: 0.034, yaw: 2.55, pitch: 0.96 },
        { startY: 4.20, len: 1.45, rStart: 0.125, rEnd: 0.032, yaw: 4.15, pitch: 1.00 },
        { startY: 4.40, len: 1.38, rStart: 0.12, rEnd: 0.030, yaw: 5.45, pitch: 1.04 },
        { startY: 4.65, len: 1.25, rStart: 0.105, rEnd: 0.028, yaw: 1.45, pitch: 1.18 },
      ],
      trunkSides,
      { yStart: -0.45, rootFlare: 0.36, bendX: 0.09, bendZ: -0.06, tileH: 2.0 }
    );
    const trunks = new THREE.InstancedMesh(bTrunkGeo, barkDeciduousMat, safeBroadleaf.length);
    trunks.castShadow = true;
    trunks.receiveShadow = true;

    const bCanopyGeo = buildLeafCardCanopyGeo(
      [
        { ox: 0.0, oy: 6.2, oz: 0.0, rx: 2.55, ry: 1.95, rz: 2.48, aoBase: 0.45, count: 14 },
        { ox: 1.85, oy: 5.6, oz: 0.95, rx: 2.15, ry: 1.55, rz: 2.05, aoBase: 0.50, count: 11 },
        { ox: -1.75, oy: 5.8, oz: 0.90, rx: 2.05, ry: 1.55, rz: 2.10, aoBase: 0.50, count: 11 },
        { ox: 0.85, oy: 6.9, oz: -1.45, rx: 2.00, ry: 1.55, rz: 1.95, aoBase: 0.56, count: 11 },
        { ox: -1.10, oy: 7.2, oz: -1.10, rx: 1.95, ry: 1.55, rz: 1.95, aoBase: 0.58, count: 10 },
        { ox: 0.10, oy: 8.1, oz: 0.15, rx: 1.75, ry: 1.48, rz: 1.75, aoBase: 0.66, count: 9 },
      ],
      11,
      2.62,
      2.48,
      1.1
    );
    const bCanopy = new THREE.InstancedMesh(bCanopyGeo, broadleafFoliage.mat, safeBroadleaf.length);
    bCanopy.customDepthMaterial = broadleafFoliage.depthMat;
    bCanopy.castShadow = true;
    bCanopy.receiveShadow = true;

    const whitewashedList = [];
    const cPalette = [
      new THREE.Color('#ffffff'),
      new THREE.Color('#f4f9e6'),
      new THREE.Color('#eaf5dc'),
      new THREE.Color('#faf6e2'),
      new THREE.Color('#e2f0da'),
    ];
    safeBroadleaf.forEach(([x, z, s, isWhitewashed], idx) => {
      const y = terrain.getHeight(x, z);
      const rotY = seededRand(idx * 9) * Math.PI * 2;
      const sy = s * (0.92 + seededRand(idx * 5) * 0.26);
      dummy.position.set(x, y - 0.15, z);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(s, sy, s);
      dummy.updateMatrix();
      trunks.setMatrixAt(idx, dummy.matrix);
      bCanopy.setMatrixAt(idx, dummy.matrix);
      bCanopy.setColorAt(idx, cPalette[idx % cPalette.length]);
      if (isWhitewashed) whitewashedList.push([x, y - 0.15, z, rotY, s, sy]);
      treeShadowSpots.push([x, z, 4.15 * s]);
    });
    root.add(trunks, bCanopy);

    if (whitewashedList.length > 0) {
      const wwGeo = buildBranchingTrunkGeo(1.58, 0.45, 0.36, [], 8, {
        yStart: -0.45,
        heightSegs: 3,
        rootFlare: 0.36,
        bendX: 0.04,
        bendZ: -0.02,
        tileH: 1.5,
      });
      const wwIm = new THREE.InstancedMesh(wwGeo, whitewashedBarkMat, whitewashedList.length);
      wwIm.castShadow = true;
      wwIm.receiveShadow = true;
      whitewashedList.forEach(([x, y, z, rotY, s, sy], idx) => {
        dummy.position.set(x, y, z);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(s, sy, s);
        dummy.updateMatrix();
        wwIm.setMatrixAt(idx, dummy.matrix);
      });
      root.add(wwIm);
    }
  }

  // E. Chinese Windmill Fan Palms (Fibrous ringed barkPalm trunk + shaggy collar + 18 curved 4-seg arched serrated fronds!)
  if (safePalm.length > 0) {
    const pTrunkGeo = buildPalmTrunkAndCollarGeo(6.25, 0.34, 0.21);
    const frondGeo = buildPalmFrondsGeo();

    const pTrunks = new THREE.InstancedMesh(pTrunkGeo, barkPalmMat, safePalm.length);
    pTrunks.castShadow = true;
    pTrunks.receiveShadow = true;

    const pFronds = new THREE.InstancedMesh(frondGeo, palmFoliage.mat, safePalm.length);
    pFronds.customDepthMaterial = palmFoliage.depthMat;
    pFronds.castShadow = true;
    pFronds.receiveShadow = true;

    const palmPal = [new THREE.Color('#f6fae8'), new THREE.Color('#edf5dc'), new THREE.Color('#faf7e2')];
    safePalm.forEach(([x, z, s], idx) => {
      const y = terrain.getHeight(x, z);
      dummy.position.set(x, y - 0.15, z);
      dummy.rotation.set(
        (seededRand(idx * 3) - 0.5) * 0.07,
        seededRand(idx * 17) * Math.PI * 2,
        (seededRand(idx * 5) - 0.5) * 0.07
      );
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      pTrunks.setMatrixAt(idx, dummy.matrix);
      pFronds.setMatrixAt(idx, dummy.matrix);
      pFronds.setColorAt(idx, palmPal[idx % palmPal.length]);
      treeShadowSpots.push([x, z, 2.85 * s]);
    });
    root.add(pTrunks, pFronds);
  }

  // F. Alpha-Cutout Backyard Garden Shrubs & Bushes (16 arched broadleaf cards per bush!)
  const validShrubs = shrubPositions.filter(
    ([x, z]) => isClearOfBuildings(x, z, 1.4) && isClearOfAllDrivableRoads(x, z, 1.2) && isClearOfForecourts(x, z)
  );
  if (validShrubs.length > 0) {
    const shGeo = buildLeafCardCanopyGeo(
      [
        { ox: 0.0, oy: 0.72, oz: 0.0, rx: 1.05, ry: 0.68, rz: 1.00, aoBase: 0.52, count: 8 },
        { ox: 0.52, oy: 0.62, oz: 0.35, rx: 0.72, ry: 0.52, rz: 0.68, aoBase: 0.55, count: 4 },
        { ox: -0.48, oy: 0.68, oz: -0.32, rx: 0.70, ry: 0.54, rz: 0.70, aoBase: 0.58, count: 4 },
      ],
      6,
      0.98,
      0.90,
      7.3,
      { minYClamp: 0.05 }
    );
    const shIm = new THREE.InstancedMesh(shGeo, shrubFoliage.mat, validShrubs.length);
    shIm.customDepthMaterial = shrubFoliage.depthMat;
    shIm.castShadow = true;
    shIm.receiveShadow = true;
    const sPal = [
      new THREE.Color('#f4fae8'),
      new THREE.Color('#eaf4dc'),
      new THREE.Color('#faf8e2'),
      new THREE.Color('#e2eed6'),
    ];
    validShrubs.forEach(([x, z, s], idx) => {
      const y = terrain.getHeight(x, z);
      dummy.position.set(x, y - 0.08, z);
      dummy.rotation.set(0, seededRand(idx * 19) * Math.PI * 2, 0);
      dummy.scale.set(s, s * (0.85 + seededRand(idx * 7) * 0.3), s);
      dummy.updateMatrix();
      shIm.setMatrixAt(idx, dummy.matrix);
      shIm.setColorAt(idx, sPal[idx % sPal.length]);
    });
    root.add(shIm);
  }

  // G. Instanced Elliptical Ground Contact-Shadow Decals Under Every Street & Park Tree (1 draw call!)
  if (silknetPineSpot) treeShadowSpots.push(silknetPineSpot);
  if (treeShadowSpots.length > 0) {
    const shPlaneGeo = new THREE.PlaneGeometry(2, 2);
    shPlaneGeo.rotateX(-Math.PI / 2);
    const treeShadowIm = new THREE.InstancedMesh(shPlaneGeo, treeShadowMat, treeShadowSpots.length);
    treeShadowIm.renderOrder = 7;
    treeShadowIm.castShadow = false;
    treeShadowIm.receiveShadow = false;
    const upVec = new THREE.Vector3(0, 1, 0);
    const slopeNorm = new THREE.Vector3();
    const slopeQuat = new THREE.Quaternion();
    const yawQuat = new THREE.Quaternion();

    treeShadowSpots.forEach(([x, z, rad], idx) => {
      const y = terrain.getHeight(x, z);
      const hx = (terrain.getHeight(x + 1.0, z) - terrain.getHeight(x - 1.0, z)) * 0.5;
      const hz = (terrain.getHeight(x, z + 1.0) - terrain.getHeight(x, z - 1.0)) * 0.5;
      slopeNorm.set(-hx, 1.0, -hz).normalize();
      slopeQuat.setFromUnitVectors(upVec, slopeNorm);
      yawQuat.setFromAxisAngle(upVec, seededRand(idx * 23.1) * Math.PI * 2);
      dummy.position.set(x, y + 0.045, z);
      dummy.quaternion.copy(slopeQuat).multiply(yawQuat);
      dummy.scale.set(rad, 1, rad * (0.88 + seededRand(idx * 11.7) * 0.24));
      dummy.updateMatrix();
      treeShadowIm.setMatrixAt(idx, dummy.matrix);
    });
    root.add(treeShadowIm);
  }

  // H. ~180 Curb & Retaining-Wall-Edge Alpha-Cutout Weed/Grass Tufts (1 InstancedMesh!)
  {
    // Supplement wall-base tufts with subtle tufts tucked around Rustaveli pines & park-verge borders
    for (let i = 0; i < safePine.length; i++) {
      const [px, pz] = safePine[i];
      for (let k = 0; k < 2; k++) {
        const a = seededRand(i * 19.3 + k * 7.1) * Math.PI * 2;
        const r = 0.45 + seededRand(i * 11.7 + k * 5.3) * 0.65;
        wallGrassCandidates.push([px + Math.cos(a) * r, pz + Math.sin(a) * r, 0.85 + seededRand(i * 3 + k) * 0.45]);
      }
    }
    for (let i = 0; i < safeCypress.length; i++) {
      const [cx, cz] = safeCypress[i];
      wallGrassCandidates.push([cx + 0.35, cz + 0.25, 0.78 + seededRand(i * 13.3) * 0.4]);
    }
    // Add a few natural verge tufts along unpaved park borders behind East Avaliani & Rustaveli
    for (let i = 0; i < validShrubs.length && wallGrassCandidates.length < 240; i += 2) {
      const [sx, sz] = validShrubs[i];
      const a = seededRand(i * 29.7) * Math.PI * 2;
      wallGrassCandidates.push([sx + Math.cos(a) * 0.85, sz + Math.sin(a) * 0.85, 0.82 + seededRand(i * 7.7) * 0.45]);
    }

    const maxTufts = quality === 'low' ? 115 : 185;
    const validGrassTufts = [];
    for (let i = 0; i < wallGrassCandidates.length && validGrassTufts.length < maxTufts; i++) {
      const [gx, gz, gs] = wallGrassCandidates[i];
      if (!isClearOfAllDrivableRoads(gx, gz, 0.90)) continue;
      if (!isClearOfBuildings(gx, gz, 0.45)) continue;
      if (!isClearOfForecourts(gx, gz)) continue;
      validGrassTufts.push([gx, gz, gs]);
    }

    if (validGrassTufts.length > 0) {
      const tuftGeo = buildGrassTuftGeo(0.56, 0.34);
      const tuftIm = new THREE.InstancedMesh(tuftGeo, grassTuftFoliage.mat, validGrassTufts.length);
      tuftIm.castShadow = false;
      tuftIm.receiveShadow = true;
      const gPal = [
        new THREE.Color('#f4f8e4'),
        new THREE.Color('#ececd2'),
        new THREE.Color('#f0f5dc'),
        new THREE.Color('#e2e8cc'),
      ];
      validGrassTufts.forEach(([gx, gz, gs], idx) => {
        const gy = terrain.getHeight(gx, gz);
        dummy.position.set(gx, gy - 0.02, gz);
        dummy.rotation.set(0, seededRand(idx * 31.7) * Math.PI * 2, 0);
        dummy.scale.set(gs, gs * (0.85 + seededRand(idx * 17.3) * 0.35), gs);
        dummy.updateMatrix();
        tuftIm.setMatrixAt(idx, dummy.matrix);
        tuftIm.setColorAt(idx, gPal[idx % gPal.length]);
      });
      root.add(tuftIm);
    }
  }

  // =========================================================================
  // 3. UTILITY POLES, CONTINUOUS MULTI-STRAND OVERHEAD CABLES, YELLOW GAS ARCHES,
  //    CURVED LED STREETLAMPS, TRAFFIC SIGNALS & AUTHENTIC GEORGIAN SIGNS
  // =========================================================================
  const lampHeadMat = new THREE.MeshStandardMaterial({
    color: '#eef4f8',
    emissive: '#ffdca0',
    emissiveIntensity: 0.1,
    roughness: 0.25,
  });
  const cableSolidMat = new THREE.MeshBasicMaterial({ color: '#15171a' });
  const meterBoxMat = new THREE.MeshStandardMaterial({ color: '#c48652', roughness: 0.72, metalness: 0.2 });
  const greyBoxMat = new THREE.MeshStandardMaterial({ color: '#b4b8b5', roughness: 0.75, metalness: 0.25 });
  const insulatorMat = new THREE.MeshStandardMaterial({ color: '#e8e4da', roughness: 0.35 });

  // Build ordered utility pole runs along FULL Lado Avaliani St + Akaki Tsereteli St + Bazaar!
  // Every pole is strictly enforced clear of ALL drivable roads, Miner Plaza, Roundabout, and Tsereteli Junction,
  // tucked cleanly on the OUTER edge of the 2.2m raised concrete pavement (`extraOff = 2.05m` -> beside the retaining walls)!
  const poleRuns = [];
  const allPoles = [];
  const cableChains = [];

  function addPoleRun(roadId, side, dStart, dEnd, spacingM, extraOff, style = 'concrete', dAdjustFn = null) {
    const run = [];
    for (let d = dStart; d <= dEnd; d += spacingM) {
      const dPos = dAdjustFn ? dAdjustFn(d) : d;
      const pt = pointOnRoad(roadId, dPos, side, 0);
      if (!pt) continue;
      const r = roadsById.get(Number(roadId));
      const off = (r?.widthM || 7.0) * 0.5 + extraOff;
      const px = pt.cx + pt.nx * off;
      const pz = pt.cz + pt.nz * off;
      if (!isClearOfAllDrivableRoads(px, pz, 1.05)) continue;
      if (!isClearOfBuildings(px, pz, 0.9) || !isClearOfExclusionAreas(px, pz, 0.8)) continue;
      const py = terrain.getHeight(px, pz);
      const pole = {
        x: px,
        y: py,
        z: pz,
        ang: pt.angle,
        nx: pt.nx,
        nz: pt.nz,
        style,
        hasWhiteBand: style === 'concrete' && seededRand(dPos * 7.1 + side) > 0.45,
        hasMeterBox: seededRand(dPos * 13.7 + side * 3) > 0.42,
      };
      run.push(pole);
      allPoles.push(pole);
    }
    if (run.length >= 2) poleRuns.push(run);
    return run;
  }

  // East Avaliani St (372721671): BOTH sides tucked on OUTER edge of 2.2m raised pavement (`extraOff = 2.05m`), breaking cleanly before Tsereteli junction (`d <= 222`)!
  // Shift the single pole near Khinkali House+ doorway (`d=126`) 8.5m NW to Khinkali's left edge (`d=134.5`, matching real SV-29!)
  const runEastNE = addPoleRun(372721671, 1, 22, 222, 26.0, 2.05, 'concrete', (d) => (d >= 120 && d <= 131 ? 134.5 : d));
  const runEastSW = addPoleRun(372721671, -1, 24, 222, 28.0, 2.05, 'concrete');

  // Weathered wooden utility pole right at Terracotta-Fin Hall's north concrete verge (`sv_20` right!), bridged into `runEastSW`!
  let terracottaWoodPole = null;
  if (isClearOfAllDrivableRoads(128.4, 9.2, 1.05) && isClearOfBuildings(128.4, 9.2, 0.9)) {
    terracottaWoodPole = {
      x: 128.4,
      y: terrain.getHeight(128.4, 9.2),
      z: 9.2,
      ang: -2.6,
      nx: -0.86,
      nz: 0.51,
      style: 'wood',
      hasWhiteBand: false,
      hasMeterBox: true,
    };
    allPoles.push(terracottaWoodPole);
  }

  // Mid Avaliani St (263463993, d=0 WEST Bazaar -> d=100.7 EAST Tsereteli):
  // Cleanly tucked on outer pavement edge (`extraOff = 2.05m`), breaking cleanly at BOTH Bazaar (`d >= 14`) & Tsereteli (`d <= 84`)!
  const runMidNorth = addPoleRun(263463993, -1, 14, 84, 23.0, 2.05, 'concrete'); // North side (Magniti / Public School)
  const runMidSouth = addPoleRun(263463993, 1, 16, 84, 23.0, 2.05, 'concrete');  // South side (Clean House / Bank of Georgia / South Bazaar)

  // West Avaliani St (100741351, w=5.8m + 1.8m sidewalk -> outer edge 4.7m, fence 5.05m):
  const runWestS = addPoleRun(100741351, 1, 248, 456, 26.0, 1.90, 'wood');
  const runWestN = addPoleRun(100741351, -1, 254, 444, 62.0, 2.35, 'concrete');

  // Akaki Tsereteli St (100739452) starting strictly past the 11.5m Tsereteli junction clearance (`d >= 16`)!
  const runTsereteli = addPoleRun(100739452, 1, 16, 66, 24.0, 2.05, 'concrete');

  // Helper to push a catenary wire chain between two 3D points
  function addCatenaryWire(ax, ay, az, bx, by, bz, sagM = 0.55, radius = 0.018, steps = 8) {
    const pts = [];
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const sag = 4 * t * (1 - t) * sagM;
      pts.push(new THREE.Vector3(ax + (bx - ax) * t, ay + (by - ay) * t - sag, az + (bz - az) * t));
    }
    cableChains.push({ pts, radius });
  }

  // Span 5 continuous sagging black overhead cables pole-to-pole along every run (spanning cleanly across skipped side alleys up to 58m!)
  const wireHeights = [
    { h: 8.15, lat: -0.52, sag: 0.42, r: 0.014 },
    { h: 8.15, lat: 0.52, sag: 0.45, r: 0.014 },
    { h: 7.62, lat: -0.25, sag: 0.54, r: 0.016 },
    { h: 7.25, lat: 0.15, sag: 0.62, r: 0.022 }, // thicker bundled telecom trunk cable!
    { h: 6.85, lat: 0.0, sag: 0.72, r: 0.024 },  // heavy lower insulated service bundle!
  ];
  for (const run of poleRuns) {
    for (let i = 0; i < run.length - 1; i++) {
      const a = run[i];
      const b = run[i + 1];
      const dist = Math.hypot(b.x - a.x, b.z - a.z);
      if (dist > 58 || dist < 5) continue;
      for (const wh of wireHeights) {
        addCatenaryWire(
          a.x + a.nx * wh.lat, a.y + wh.h, a.z + a.nz * wh.lat,
          b.x + b.nx * wh.lat, b.y + wh.h, b.z + b.nz * wh.lat,
          wh.sag * (dist / 24),
          wh.r,
          8
        );
      }
    }
  }
  if (terracottaWoodPole && runEastSW.length > 0) {
    const b = runEastSW[0];
    const dist = Math.hypot(b.x - terracottaWoodPole.x, b.z - terracottaWoodPole.z);
    if (dist > 5 && dist < 35) {
      for (const wh of wireHeights.slice(0, 3)) {
        addCatenaryWire(
          terracottaWoodPole.x, terracottaWoodPole.y + wh.h, terracottaWoodPole.z,
          b.x, b.y + wh.h, b.z,
          wh.sag * (dist / 24),
          wh.r,
          8
        );
      }
    }
  }

  // Cross-street diagonal overhead cables at key junctions (Khinkali, Central Hotel, Nikora/Silknet, Clean House/Magniti, Bank of Georgia, Bus Station!)
  function bridgePoleRuns(runA, runB, maxSpan = 30) {
    for (let i = 0; i < runA.length; i += 2) {
      const a = runA[i];
      let best = null, bestD = maxSpan;
      for (const b of runB) {
        const d = Math.hypot(b.x - a.x, b.z - a.z);
        if (d > 8 && d < bestD) { bestD = d; best = b; }
      }
      if (best) {
        addCatenaryWire(a.x, a.y + 7.5, a.z, best.x, best.y + 7.5, best.z, 0.48, 0.02, 7);
        addCatenaryWire(a.x, a.y + 7.05, a.z, best.x, best.y + 7.05, best.z, 0.58, 0.022, 7);
      }
    }
  }
  bridgePoleRuns(runEastNE, runEastSW, 30);
  bridgePoleRuns(runMidSouth, runMidNorth, 28);
  bridgePoleRuns(runWestS, runWestN, 28);

  // Cleanly bridge overhead wires ACROSS the Avaliani x Tsereteli intersection from sidewalk poles on either side (zero poles inside intersection!)
  if (runEastNE.length > 0 && runMidNorth.length > 0) {
    const a = runEastNE[runEastNE.length - 1];
    const b = runMidNorth[runMidNorth.length - 1];
    if (Math.hypot(b.x - a.x, b.z - a.z) < 52) {
      for (const wh of wireHeights.slice(0, 4)) {
        addCatenaryWire(a.x, a.y + wh.h, a.z, b.x, b.y + wh.h, b.z, 0.68, wh.r, 8);
      }
    }
  }
  if (runEastSW.length > 0 && runMidSouth.length > 0) {
    const a = runEastSW[runEastSW.length - 1];
    const b = runMidSouth[runMidSouth.length - 1];
    if (Math.hypot(b.x - a.x, b.z - a.z) < 52) {
      for (const wh of wireHeights.slice(0, 3)) {
        addCatenaryWire(a.x, a.y + wh.h, a.z, b.x, b.y + wh.h, b.z, 0.68, wh.r, 8);
      }
    }
  }
  if (runMidNorth.length > 0 && runTsereteli.length > 0) {
    const a = runMidNorth[runMidNorth.length - 1];
    const b = runTsereteli[0];
    if (Math.hypot(b.x - a.x, b.z - a.z) < 48) {
      addCatenaryWire(a.x, a.y + 7.6, a.z, b.x, b.y + 7.6, b.z, 0.65, 0.022, 8);
      addCatenaryWire(a.x, a.y + 7.1, a.z, b.x, b.y + 7.1, b.z, 0.72, 0.024, 8);
    }
  }

  // Render all utility poles with crossbars, ceramic insulators, whitewashed bands & electrical meter boxes
  if (allPoles.length > 0) {
    const concretePoles = allPoles.filter((p) => p.style !== 'wood');
    const woodPoles = allPoles.filter((p) => p.style === 'wood');

    const cPoleGeo = new THREE.CylinderGeometry(0.11, 0.17, 8.6, 8);
    cPoleGeo.translate(0, 4.3, 0);
    const wPoleGeo = new THREE.CylinderGeometry(0.11, 0.16, 8.4, 7);
    wPoleGeo.translate(0, 4.2, 0);
    const crossGeo = new THREE.BoxGeometry(1.55, 0.09, 0.09);
    crossGeo.translate(0, 8.05, 0);
    const cross2Geo = new THREE.BoxGeometry(1.2, 0.08, 0.08);
    cross2Geo.translate(0, 7.55, 0);

    if (concretePoles.length > 0) {
      const cIm = new THREE.InstancedMesh(cPoleGeo, concreteMat, concretePoles.length);
      cIm.castShadow = true;
      concretePoles.forEach((p, idx) => {
        dummy.position.set(p.x, p.y - 0.15, p.z);
        dummy.rotation.set(0, p.ang, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        cIm.setMatrixAt(idx, dummy.matrix);
      });
      root.add(cIm);
    }
    if (woodPoles.length > 0) {
      const wIm = new THREE.InstancedMesh(wPoleGeo, woodPoleMat, woodPoles.length);
      wIm.castShadow = true;
      woodPoles.forEach((p, idx) => {
        dummy.position.set(p.x, p.y - 0.15, p.z);
        dummy.rotation.set(0, p.ang, (seededRand(idx * 9) - 0.5) * 0.05);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        wIm.setMatrixAt(idx, dummy.matrix);
      });
      root.add(wIm);
    }

    const cr1Im = new THREE.InstancedMesh(crossGeo, galvMat, allPoles.length);
    const cr2Im = new THREE.InstancedMesh(cross2Geo, galvMat, allPoles.length);
    const insGeo = new THREE.CylinderGeometry(0.045, 0.055, 0.14, 6);
    const insIm = new THREE.InstancedMesh(insGeo, insulatorMat, allPoles.length * 4);

    let insIdx = 0;
    const whiteBandPoles = [];
    const meterPoles = [];

    allPoles.forEach((p, idx) => {
      dummy.position.set(p.x, p.y - 0.15, p.z);
      dummy.rotation.set(0, p.ang, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      cr1Im.setMatrixAt(idx, dummy.matrix);
      cr2Im.setMatrixAt(idx, dummy.matrix);

      for (const lat of [-0.62, -0.22, 0.22, 0.62]) {
        dummy.position.set(p.x + p.nx * lat, p.y + 8.02, p.z + p.nz * lat);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        insIm.setMatrixAt(insIdx++, dummy.matrix);
      }
      if (p.hasWhiteBand) whiteBandPoles.push(p);
      if (p.hasMeterBox) meterPoles.push(p);
    });
    root.add(cr1Im, cr2Im, insIm);

    if (whiteBandPoles.length > 0) {
      const wbGeo = new THREE.CylinderGeometry(0.165, 0.175, 0.72, 8);
      wbGeo.translate(0, 0.72, 0);
      const wbIm = new THREE.InstancedMesh(wbGeo, whiteBandMat, whiteBandPoles.length);
      whiteBandPoles.forEach((p, idx) => {
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        wbIm.setMatrixAt(idx, dummy.matrix);
      });
      root.add(wbIm);
    }

    if (meterPoles.length > 0) {
      const mbGeo = new THREE.BoxGeometry(0.32, 0.48, 0.24);
      const mbIm = new THREE.InstancedMesh(mbGeo, greyBoxMat, meterPoles.length);
      meterPoles.forEach((p, idx) => {
        dummy.position.set(p.x - p.nx * 0.22, p.y + 1.85, p.z - p.nz * 0.22);
        dummy.rotation.set(0, p.ang, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        mbIm.setMatrixAt(idx, dummy.matrix);
        mbIm.setColorAt(idx, idx % 3 === 0 ? new THREE.Color('#c98650') : new THREE.Color('#babcb8'));
      });
      root.add(mbIm);
    }
  }

  const mergedCables = buildMergedCableMesh(cableChains, cableSolidMat);
  if (mergedCables) root.add(mergedCables);

  // 3B. Iconic Georgian Yellow Overhead Gas Pipe Arches (flush behind the new walls/sidewalks!)
  const gasGroup = new THREE.Group();
  gasGroup.name = 'georgian-yellow-gas-arches';
  function addYellowGasArch(x, z, ang, spanW = 4.2, archH = 3.15) {
    const y = terrain.getHeight(x, z);
    const gg = new THREE.Group();
    gg.position.set(x, y, z);
    gg.rotation.y = ang;
    for (const end of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, archH, 7), yellowGasMat);
      post.position.set(end * spanW * 0.5, archH * 0.5, 0);
      const elbow = new THREE.Mesh(new THREE.SphereGeometry(0.068, 6, 6), yellowGasMat);
      elbow.position.set(end * spanW * 0.5, archH, 0);
      gg.add(post, elbow);
    }
    const topPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, spanW, 7), yellowGasMat);
    topPipe.rotation.z = Math.PI / 2;
    topPipe.position.set(0, archH, 0);
    // Small yellow gas regulator box on right post
    const regBox = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.36, 0.22), yellowGasMat);
    regBox.position.set(spanW * 0.5 + 0.16, 1.35, 0);
    gg.add(topPipe, regBox);
    gasGroup.add(gg);
  }

  const gasArchSpecs = [
    { roadId: 372721671, d: 113.0, side: 1, off: 6.75, span: 4.4, h: 3.15 }, // Right beside Khinkali House+ (step_20!)
    { roadId: 372721671, d: 64.0, side: 1, off: 6.75, span: 3.8, h: 3.05 },  // East Avaliani NE driveway
    { roadId: 372721671, d: 90.0, side: -1, off: 6.95, span: 4.0, h: 3.1 },  // East Avaliani SW driveway
    { roadId: 100741351, d: 288.0, side: 1, off: 5.25, span: 3.9, h: 3.05 }, // West Avaliani turquoise fence entrance
  ];
  for (const ga of gasArchSpecs) {
    const pt = pointOnRoad(ga.roadId, ga.d, ga.side, ga.off);
    if (pt && isClearOfAllDrivableRoads(pt.x, pt.z, 1.05) && isClearOfBuildings(pt.x, pt.z, 0.9)) {
      addYellowGasArch(pt.x, pt.z, Math.atan2(-pt.nx, -pt.nz), ga.span, ga.h);
    }
  }
  root.add(gasGroup);

  // 3C. Galvanized Curved-Arm LED Streetlamps & Twin-Head Y-Arm Bazaar Lamps (strictly clear of ALL drivable roads & tucked at outer sidewalk edge!)
  function isClearOfPoles(x, z, minD = 4.2) {
    const mSq = minD * minD;
    for (let i = 0; i < allPoles.length; i++) {
      const dx = x - allPoles[i].x;
      const dz = z - allPoles[i].z;
      if (dx * dx + dz * dz < mSq) return false;
    }
    return true;
  }

  const lampSpots = [];
  function isClearOfLamps(x, z, minD = 18.0) {
    const mSq = minD * minD;
    for (let i = 0; i < lampSpots.length; i++) {
      const dx = x - lampSpots[i].x;
      const dz = z - lampSpots[i].z;
      if (dx * dx + dz * dz < mSq) return false;
    }
    return true;
  }

  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (s.bridge || s.len < 3.5) continue;
    if (s.bucketKey !== 'primary' && s.bucketKey !== 'secondary' && s.bucketKey !== 'plainAsphalt') continue;
    if (s.hw === 'service' && Number(s.roadId) !== 127168682) continue;
    if (MINER_PLAZA_WAY_IDS.has(Number(s.roadId))) continue;
    const midX = (s.x0 + s.x1) * 0.5;
    const midZ = (s.z0 + s.z1) * 0.5;
    if (midX < bounds.xMin + 8 || midX > bounds.xMax - 8 || midZ < bounds.zNorth + 8 || midZ > bounds.zSouth - 8) continue;

    const nx = -s.dz;
    const nz = s.dx;
    const roadW = Number(s.roadId) === 127168682 ? Math.max(s.widthM || 8.2, 8.2) : (s.widthM || 7.5);
    const off = roadW * 0.5 + 1.95;
    const side = i % 2 === 0 ? 1 : -1;
    const lx = midX + nx * off * side;
    const lz = midZ + nz * off * side;
    if (!isClearOfAllDrivableRoads(lx, lz, 1.05)) continue;
    if (!isClearOfBuildings(lx, lz, 1.1) || !isClearOfExclusionAreas(lx, lz, 0.9)) continue;
    if (!isClearOfPoles(lx, lz, 4.2) || !isClearOfLamps(lx, lz, 22.0)) continue;
    // Keep Khinkali House+ entrance (SV-29) completely unobstructed
    if (Math.hypot(lx - 63.0, lz - (-77.2)) < 7.0) continue;
    if (lampSpots.length < 110) {
      const ang = Math.atan2(-nx * side, -nz * side);
      lampSpots.push({ x: lx, z: lz, y: terrain.getHeight(lx, lz), ang });
    }
  }

  // Add Street-View-exact hero curved streetlamps (Nikora cypress lamp, Khinkali far-right lamp, Central Hotel ivy-wrapped lamp!)
  const khLampPt = pointOnRoad(372721671, 109.0, 1, 6.05);
  const chLampPt = pointOnRoad(372721671, 170.0, 1, 6.05);
  const heroLampSpots = [
    { x: -14.2, z: -116.8, ang: 0.0 }, // Right next to Nikora columnar cypress (clear of 960644345!)
    ...(khLampPt ? [{ x: khLampPt.x, z: khLampPt.z, ang: Math.atan2(-khLampPt.nx, -khLampPt.nz) }] : []),
    ...(chLampPt ? [{ x: chLampPt.x, z: chLampPt.z, ang: Math.atan2(-chLampPt.nx, -chLampPt.nz), ivy: true }] : []),
  ];
  for (const hl of heroLampSpots) {
    if (!isClearOfAllDrivableRoads(hl.x, hl.z, 1.05) || !isClearOfBuildings(hl.x, hl.z, 0.8)) continue;
    const y = terrain.getHeight(hl.x, hl.z);
    lampSpots.push({ x: hl.x, z: hl.z, y, ang: hl.ang });
    if (hl.ivy) {
      // Dense, continuous alpha-cutout clinging Colchis ivy sheath & drooping wisteria hugging Central Hotel's streetlamp (SV-32!)
      const ivWrapGeo = buildLeafCardCanopyGeo(
        [{ ox: 0, oy: 0, oz: 0, rx: 0.16, ry: 0.22, rz: 0.16, aoBase: 0.58, count: 4 }],
        4,
        0.34,
        0.38,
        3.3
      );
      const ivWistGeo = buildHangingRacemeGeo(0.34, 0.38, 7.7);
      const ivGrp = new THREE.Group();
      const totalClusters = 54;
      for (let k = 0; k < totalClusters; k++) {
        const t = k / (totalClusters - 1);
        const a = k * 2.39996; // golden angle for seamless 360° organic coverage
        const taper = t < 0.14 ? 0.85 + t * 1.1 : t > 0.78 ? Math.max(0.45, 1.0 - (t - 0.78) * 2.4) : 1.0 + Math.sin(t * Math.PI) * 0.18;
        const rad = (0.055 + seededRand(k * 5.3) * 0.055) * taper;
        const sc = (0.82 + seededRand(k * 7.1) * 0.34) * taper;
        const iv = new THREE.Mesh(ivWrapGeo, ivyFoliage.mat);
        iv.customDepthMaterial = ivyFoliage.depthMat;
        iv.castShadow = true;
        iv.receiveShadow = true;
        iv.position.set(hl.x + Math.cos(a) * rad, y + 0.55 + t * 4.25, hl.z + Math.sin(a) * rad);
        iv.scale.set(sc * 1.05, sc * 1.15, sc * 1.05);
        iv.rotation.set(seededRand(k * 3.1) * 0.6, a, seededRand(k * 9.7) * 0.5);
        ivGrp.add(iv);

        // Drooping lavender wisteria blooms nestled along mid-height of the ivy column (`SV-32`!)
        if (t > 0.22 && t < 0.76 && k % 4 === 0) {
          const wRad = rad + 0.14;
          const bloom = new THREE.Mesh(ivWistGeo, wisteriaFoliage.mat);
          bloom.customDepthMaterial = wisteriaFoliage.depthMat;
          bloom.receiveShadow = true;
          bloom.position.set(hl.x + Math.cos(a) * wRad, y + 0.48 + t * 4.25, hl.z + Math.sin(a) * wRad);
          bloom.scale.setScalar(0.76 + seededRand(k * 13.1) * 0.32);
          bloom.rotation.set(0.12, a, 0);
          ivGrp.add(bloom);
        }
      }
      mergeStaticGroupByMaterial(ivGrp);
      root.add(ivGrp);
    }
  }

  if (lampSpots.length > 0) {
    const tmpLamp = new THREE.Group();
    const lDummy = new THREE.MeshBasicMaterial();
    const mPole = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.12, 6.4, 7), lDummy);
    mPole.position.y = 3.2;
    const mBend = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 1.35, 6), lDummy);
    mBend.rotation.x = 0.65;
    mBend.position.set(0, 6.72, 0.42);
    const mArm = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.055, 1.25, 6), lDummy);
    mArm.rotation.x = 1.32;
    mArm.position.set(0, 7.25, 1.32);
    tmpLamp.add(mPole, mBend, mArm);
    mergeStaticGroupByMaterial(tmpLamp);
    const mergedLampPostGeo = tmpLamp.children[0].geometry;
    lDummy.dispose();

    const headGeo = new THREE.BoxGeometry(0.26, 0.09, 0.62);
    headGeo.translate(0, 7.32, 1.92);

    const lampPosts = new THREE.InstancedMesh(mergedLampPostGeo, galvMat, lampSpots.length);
    lampPosts.castShadow = true;
    const heads = new THREE.InstancedMesh(headGeo, lampHeadMat, lampSpots.length);

    lampSpots.forEach((p, idx) => {
      dummy.position.set(p.x, p.y - 0.1, p.z);
      dummy.rotation.set(0, p.ang, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      lampPosts.setMatrixAt(idx, dummy.matrix);
      heads.setMatrixAt(idx, dummy.matrix);
    });
    root.add(lampPosts, heads);
  }

  const signalsSignsGroup = new THREE.Group();
  signalsSignsGroup.name = 'signals-signs-and-bazaar-lamps';

  // Twin-head Y-arm Bazaar lamps cleanly on outer sidewalks along South Bazaar (NEVER on asphalt edge!)
  const bzLampPt1 = pointOnRoad(263463993, 12.0, 1, 5.55);
  const bzLampPt2 = pointOnRoad(963872830, 12.0, -1, 4.45);
  for (const pt of [bzLampPt1, bzLampPt2]) {
    if (!pt || !isClearOfAllDrivableRoads(pt.x, pt.z, 1.05) || !isClearOfBuildings(pt.x, pt.z, 0.8)) continue;
    const lx = pt.x, lz = pt.z;
    const ly = terrain.getHeight(lx, lz);
    const yg = new THREE.Group();
    yg.position.set(lx, ly, lz);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.1, 6.8, 7), galvMat);
    mast.position.y = 3.4;
    mast.castShadow = true;
    yg.add(mast);
    for (const s of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 1.6, 6), galvMat);
      arm.position.set(s * 0.58, 7.1, 0);
      arm.rotation.z = -s * 0.78;
      const hd = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.24), lampHeadMat);
      hd.position.set(s * 1.15, 7.62, 0);
      yg.add(arm, hd);
    }
    signalsSignsGroup.add(yg);
  }

  // 3D. Overhead Traffic Signal Gantries with Crisp Green Digital Countdown Timer (`24`)
  //     Masts strictly verified clear of ALL drivable roads & intersections — arms cantilever over the lanes!
  const greenSignalMat = new THREE.MeshStandardMaterial({
    color: '#2be06c',
    emissive: '#1fd660',
    emissiveIntensity: 1.5,
    roughness: 0.2,
  });
  const countdownTex = makeCanvasTex(128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#0e1410';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#2a362e';
    ctx.lineWidth = 6;
    ctx.strokeRect(4, 4, w - 8, h - 8);
    ctx.fillStyle = '#29ff74';
    ctx.font = 'bold 78px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('24', w * 0.5, h * 0.54);
  });
  const countdownMat = new THREE.MeshStandardMaterial({
    map: countdownTex,
    emissiveMap: countdownTex,
    emissive: '#29ff74',
    emissiveIntensity: 1.2,
    roughness: 0.25,
  });

  const sigLensGeo = new THREE.SphereGeometry(0.11, 8, 8);
  const sigBoxGeo = new THREE.BoxGeometry(0.46, 1.18, 0.34);
  const sigTimerGeo = new THREE.BoxGeometry(0.46, 0.46, 0.26);

  function buildTrafficSignalAt(poleX, poleZ, roadAng) {
    if (!isClearOfAllDrivableRoads(poleX, poleZ, 1.05) || !isClearOfBuildings(poleX, poleZ, 0.8)) return;
    const py = terrain.getHeight(poleX, poleZ);

    const tg = new THREE.Group();
    tg.position.set(poleX, py, poleZ);
    tg.rotation.y = roadAng;

    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 6.4, 8), galvMat);
    mast.position.y = 3.2;
    mast.castShadow = true;
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 5.2, 8), galvMat);
    arm.rotation.z = Math.PI / 2;
    arm.position.set(-2.5, 6.0, 0);
    const brace = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 2.2, 6), galvMat);
    brace.rotation.z = 0.85;
    brace.position.set(-0.9, 5.35, 0);

    const box = makeTintedMesh(sigBoxGeo, '#1d2022');
    box.position.set(-3.6, 5.45, 0);
    for (const face of [-1, 1]) {
      const zOff = face * 0.175;
      const redOff = makeTintedMesh(sigLensGeo, '#4a1818');
      redOff.position.set(-3.6, 5.79, zOff);
      const yelOff = makeTintedMesh(sigLensGeo, '#524416');
      yelOff.position.set(-3.6, 5.45, zOff);
      const grnOn = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 8), greenSignalMat);
      grnOn.position.set(-3.6, 5.11, zOff);
      tg.add(redOff, yelOff, grnOn);
    }

    // Glowing green digital countdown timer beside signal head (double-sided!)
    const timerBox = makeTintedMesh(sigTimerGeo, '#1d2022');
    timerBox.position.set(-2.98, 5.45, 0);
    const tFront = new THREE.Mesh(new THREE.PlaneGeometry(0.38, 0.38), countdownMat);
    tFront.position.set(-2.98, 5.45, 0.14);
    const tBack = new THREE.Mesh(new THREE.PlaneGeometry(0.38, 0.38), countdownMat);
    tBack.rotation.y = Math.PI;
    tBack.position.set(-2.98, 5.45, -0.14);
    tg.add(mast, arm, brace, box, timerBox, tFront, tBack);
    signalsSignsGroup.add(tg);
  }

  if (mf.avalianiTrafficLight) {
    // Mid Avaliani crosswalk signal cleanly on South sidewalk clear of service alley `963872829`
    const avSigPt = pointOnRoad(263463993, 69.0, 1, 5.45);
    if (avSigPt) buildTrafficSignalAt(avSigPt.x, avSigPt.z, avSigPt.angle);
    // Avaliani x Tsereteli signal cleanly on Magniti NW corner sidewalk (strictly OUTSIDE all 4 roads & 11.5m intersection zone!)
    if (mf.avalianiTrafficLight.tsereteliSignal) {
      buildTrafficSignalAt(-53.8, -123.6, 0.62);
    }
  }

  // 3E. Authentic Georgian Traffic Signs (Blue Pedestrian Crosswalk, Yield Triangle, Red No-Entry, Blue Circular Roundabout-Ahead `↻`)
  const crosswalkSignTex = makeCanvasTex(128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#195eb5';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 6;
    ctx.strokeRect(5, 5, w - 10, h - 10);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(w * 0.5, 18);
    ctx.lineTo(w - 18, h - 18);
    ctx.lineTo(18, h - 18);
    ctx.closePath();
    ctx.fill();
    // Walking figure + zebra stripes inside triangle
    ctx.fillStyle = '#181b1e';
    ctx.beginPath(); ctx.arc(w * 0.52, 54, 7, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#181b1e';
    ctx.beginPath();
    ctx.moveTo(w * 0.52, 62); ctx.lineTo(w * 0.48, 84);
    ctx.moveTo(w * 0.48, 84); ctx.lineTo(w * 0.40, 100);
    ctx.moveTo(w * 0.48, 84); ctx.lineTo(w * 0.58, 100);
    ctx.moveTo(w * 0.42, 74); ctx.lineTo(w * 0.60, 70);
    ctx.stroke();
    for (let sx = 32; sx <= 90; sx += 16) ctx.fillRect(sx, 102, 9, 5);
  });
  const yieldSignTex = makeCanvasTex(128, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#cf2626';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.moveTo(14, 18);
    ctx.lineTo(w - 14, 18);
    ctx.lineTo(w * 0.5, h - 14);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  });
  const noEntrySignTex = makeCanvasTex(128, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#cf2828';
    ctx.beginPath(); ctx.arc(w * 0.5, h * 0.5, 58, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(22, h * 0.5 - 11, w - 44, 22);
  });
  const roundaboutSignTex = makeCanvasTex(128, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#155bb3';
    ctx.beginPath(); ctx.arc(w * 0.5, h * 0.5, 58, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 5;
    ctx.stroke();
    // Three crisp white counterclockwise roundabout arrows (`↻`)
    ctx.strokeStyle = '#ffffff';
    ctx.fillStyle = '#ffffff';
    ctx.lineWidth = 9;
    ctx.lineCap = 'round';
    const r = 31;
    for (let k = 0; k < 3; k++) {
      const a0 = k * ((Math.PI * 2) / 3) - Math.PI / 2;
      const a1 = a0 + 1.25;
      ctx.beginPath();
      ctx.arc(w * 0.5, h * 0.5, r, a0, a1);
      ctx.stroke();
      const tipX = w * 0.5 + Math.cos(a1 + 0.14) * r;
      const tipY = h * 0.5 + Math.sin(a1 + 0.14) * r;
      const backA = a1 - 0.32;
      const b1x = w * 0.5 + Math.cos(backA) * (r + 11);
      const b1y = h * 0.5 + Math.sin(backA) * (r + 11);
      const b2x = w * 0.5 + Math.cos(backA) * (r - 11);
      const b2y = h * 0.5 + Math.sin(backA) * (r - 11);
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(b1x, b1y);
      ctx.lineTo(b2x, b2y);
      ctx.closePath();
      ctx.fill();
    }
  });

  const crosswalkSignMat = new THREE.MeshStandardMaterial({ map: crosswalkSignTex, roughness: 0.45 });
  const yieldSignMat = new THREE.MeshStandardMaterial({ map: yieldSignTex, transparent: true, alphaTest: 0.3, roughness: 0.45 });
  const noEntrySignMat = new THREE.MeshStandardMaterial({ map: noEntrySignTex, transparent: true, alphaTest: 0.3, roughness: 0.45 });
  const roundaboutSignMat = new THREE.MeshStandardMaterial({ map: roundaboutSignTex, transparent: true, alphaTest: 0.3, roughness: 0.45 });

  function addRoadSign(x, z, ang, kind = 'crosswalk', withYieldAbove = false) {
    if (!isClearOfAllDrivableRoads(x, z, 1.05) || !isClearOfBuildings(x, z, 0.7)) return;
    const y = terrain.getHeight(x, z);
    const sg = new THREE.Group();
    sg.position.set(x, y, z);
    sg.rotation.y = ang;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.04, withYieldAbove ? 3.35 : 2.75, 6), galvMat);
    post.position.y = withYieldAbove ? 1.68 : 1.38;
    post.castShadow = true;
    sg.add(post);

    const mat =
      kind === 'noentry'
        ? noEntrySignMat
        : kind === 'yield'
          ? yieldSignMat
          : kind === 'roundabout'
            ? roundaboutSignMat
            : crosswalkSignMat;
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.64, 0.64), mat);
    plate.position.set(0, 2.48, 0.045);
    const back = new THREE.Mesh(new THREE.PlaneGeometry(0.64, 0.64), galvMat);
    back.rotation.y = Math.PI;
    back.position.set(0, 2.48, 0.035);
    sg.add(plate, back);

    if (withYieldAbove) {
      const yPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 0.62), yieldSignMat);
      yPlate.position.set(0, 3.16, 0.048);
      sg.add(yPlate);
    }
    signalsSignsGroup.add(sg);
  }

  // Exact Street-View traffic sign placements (100% clear of ALL drivable roads & intersections!)
  addRoadSign(128.6, 11.4, -0.52, 'roundabout');        // Blue circular roundabout-ahead sign at Terracotta-Fin north verge (`sv_19`/`sv_20`!)
  addRoadSign(-56.8, -123.8, 0.35, 'crosswalk');        // Magniti corner sidewalk (sv_39/sv_40!)
  addRoadSign(-56.8, -111.0, 2.8, 'crosswalk', true);   // Clean House East corner Yield + Crosswalk (sv_41!)
  addRoadSign(-36.0, -121.4, 1.95, 'crosswalk');        // Silknet corner crosswalk (blue face visible, clear of SV-40 & Tsereteli junc!)
  addRoadSign(-88.2, -125.6, 0.3, 'crosswalk');         // Avaliani / Bank of Georgia crosswalk
  addRoadSign(-167.8, -167.6, 1.15, 'noentry');         // Market Hall SW flank red No-Entry sign (sv_53!)
  addRoadSign(193.5, 261.5, -1.55, 'noentry');          // Rustaveli St South verge past Park Hotel dumpsters (sv_03!)

  mergeStaticGroupByMaterial(signalsSignsGroup);
  root.add(signalsSignsGroup);

  // =========================================================================
  // 4. AUTHENTIC TSKALTUBO SIDEWALK PROPS & STREET FURNITURE
  //    (Batched via shared vertex-colored materials for lean draw-call budget!)
  // =========================================================================
  const furnitureGroup = new THREE.Group();
  furnitureGroup.name = 'tskaltubo-street-furniture';

  // 4A. Red Flower & Press Kiosk Umbrella beside Clean House East walkway (SV-41 left — facing NNW toward Avaliani St!)
  {
    const fx = -56.4, fz = -107.8;
    if (isClearOfAllDrivableRoads(fx, fz, 1.05) && isClearOfBuildings(fx, fz, 1.2)) {
      const fy = terrain.getHeight(fx, fz) + 0.22;
      const fg = new THREE.Group();
      fg.position.set(fx, fy, fz);
      // Local +Z points NNW directly toward SV-41 (-61.3, -119.8)!
      fg.rotation.y = Math.PI + 0.36;

      // Small grey press kiosk booth ("პრესა · PRESS") set neatly behind the flower stall
      const kiosk = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.35, 1.5), concreteMat);
      kiosk.position.set(0.0, 1.18, -1.65);
      kiosk.castShadow = true;
      const kGlass = new THREE.Mesh(
        new THREE.PlaneGeometry(1.5, 0.96),
        new THREE.MeshPhysicalMaterial({
          color: '#112028',
          roughness: 0.08,
          metalness: 0.1,
          clearcoat: 1.0,
          clearcoatRoughness: 0.05,
          envMapIntensity: 1.65,
        })
      );
      kGlass.position.set(0.0, 1.4, -0.89);
      const pressTex = textures.makeCustomSignTexture
        ? textures.makeCustomSignTexture({ w: 256, h: 64, bg: '#5a6368', fg: '#f2f0ea', topText: 'პრესა · PRESS', topSize: 28 })
        : null;
      if (pressTex) {
        const kSign = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 0.36), new THREE.MeshStandardMaterial({ map: pressTex, roughness: 0.6 }));
        kSign.position.set(0.0, 2.15, -0.88);
        fg.add(kSign);
      }

      // Large slanted red flower-vendor umbrella IN FRONT of Press Kiosk (facing SV-41!)
      const umbPole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.55, 6), galvMat);
      umbPole.position.set(0.0, 1.28, 0.65);
      const umbCanopy = makeTintedMesh(new THREE.ConeGeometry(2.35, 0.72, 6), '#c8423c', sharedFurnitureDoubleMat);
      umbCanopy.position.set(0.0, 2.58, 0.65);
      umbCanopy.castShadow = true;

      // Flower display table + colorful cut-flower buckets (batched via sharedFurnitureDoubleMat!)
      const table = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.78, 1.15), plasterWallMat);
      table.position.set(0.0, 0.39, 0.75);
      const flowerCols = ['#f0c62b', '#e65578', '#f2efe6', '#de463a', '#d87ce0', '#f0942b'];
      for (let b = 0; b < 6; b++) {
        const bx = -1.05 + b * 0.42;
        const bz = 0.78 + (b % 2) * 0.22;
        const bucket = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.11, 0.32, 7), darkIronMat);
        bucket.position.set(bx, 0.92, bz);
        const blooms = makeTintedMesh(makeFlowerBouquetGeo(0.21, b * 2.1 + 1.0), flowerCols[b], sharedFurnitureDoubleMat);
        blooms.position.set(bx, 1.14, bz);
        fg.add(bucket, blooms);
      }
      fg.add(kiosk, kGlass, umbPole, umbCanopy, table);
      furnitureGroup.add(fg);
    }
  }

  // 4B. Black-Framed Municipal Info / Ad Kiosk on Magniti Corner Sidewalk (f9909899/step_6.png!)
  {
    const kx = -57.8, kz = -124.2;
    if (isClearOfAllDrivableRoads(kx, kz, 1.05) && isClearOfBuildings(kx, kz, 1.0)) {
      const ky = terrain.getHeight(kx, kz) + 0.35;
      const kg = new THREE.Group();
      kg.position.set(kx, ky, kz);
      kg.rotation.y = 0.42;
      const frame = new THREE.Mesh(new THREE.BoxGeometry(1.18, 2.05, 0.22), darkIronMat);
      frame.position.y = 1.12;
      frame.castShadow = true;
      const posterGeo = new THREE.PlaneGeometry(0.98, 1.55);
      const poster = makeTintedMesh(posterGeo, '#c8d2d8');
      poster.position.set(0, 1.18, 0.12);
      const posterB = makeTintedMesh(posterGeo, '#c8d2d8');
      posterB.rotation.y = Math.PI;
      posterB.position.z = -0.12;
      kg.add(frame, poster, posterB);
      furnitureGroup.add(kg);
    }
  }

  // 4C. Authentic Orange-and-White Bank of Georgia PayBoxes & Blue TBC PayBoxes
  const payBodyGeo = new THREE.BoxGeometry(0.56, 1.78, 0.48);
  const payHoodGeo = new THREE.BoxGeometry(0.62, 0.28, 0.62);
  const payScrGeo = new THREE.PlaneGeometry(0.38, 0.34);

  function addPayBox(x, z, ang, kind = 'orange') {
    if (!isClearOfAllDrivableRoads(x, z, 1.05) || !isClearOfBuildings(x, z, 0.6)) return;
    const y = terrain.getHeight(x, z) + 0.22;
    const pg = new THREE.Group();
    pg.position.set(x, y, z);
    pg.rotation.y = ang;
    const body = kind === 'orange'
      ? new THREE.Mesh(payBodyGeo, whiteBandMat)
      : makeTintedMesh(payBodyGeo, '#1b5bb2');
    body.position.y = 0.89;
    body.castShadow = true;
    const hood = makeTintedMesh(payHoodGeo, kind === 'orange' ? '#ec661c' : '#dfb124');
    hood.position.set(0, 1.78, 0.06);
    const scr = makeTintedMesh(payScrGeo, '#1a3240');
    scr.position.set(0, 1.32, 0.25);
    pg.add(body, hood, scr);
    furnitureGroup.add(pg);
  }
  addPayBox(-134.8, -198.2, 2.7, 'orange'); // Market Plaza Strip / PSP Pharmacy (364ef394/step_15_shot_1!)
  addPayBox(-133.4, -197.4, 2.7, 'blue');   // Adjacent blue PayBox outside PSP
  addPayBox(-9.5, -120.2, 0.05, 'orange');  // Nikora Supermarket sidewalk corner
  addPayBox(-284.2, -242.5, -2.1, 'blue');  // Bus Station LLC "BUTANO" platform

  // 4D. Classic Ornate Wooden & Cast-Iron Sidewalk Benches (East Avaliani retaining wall + Rustaveli Park edge)
  const benchWoodMat = new THREE.MeshStandardMaterial({
    map: folTex.barkDeciduous,
    normalMap: folTex.barkDeciduousNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    color: '#b4875e',
    roughness: 0.82,
  });
  function addSidewalkBench(x, z, ang) {
    if (!isClearOfAllDrivableRoads(x, z, 1.05) || !isClearOfBuildings(x, z, 0.8)) return;
    const y = terrain.getHeight(x, z) + 0.34;
    const bg = new THREE.Group();
    bg.position.set(x, y, z);
    bg.rotation.y = ang;
    for (const sx of [-0.75, 0.75]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.52, 0.54), darkIronMat);
      leg.position.set(sx, 0.26, 0);
      bg.add(leg);
    }
    const seat = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.08, 0.5), benchWoodMat);
    seat.position.set(0, 0.48, 0.04);
    seat.castShadow = true;
    const back = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.42, 0.07), benchWoodMat);
    back.position.set(0, 0.78, -0.2);
    back.rotation.x = -0.18;
    bg.add(seat, back);
    furnitureGroup.add(bg);
  }
  // Exact bench tucked cleanly against East Avaliani SW retaining wall (off = 6.05m leaving pavement clear!)
  const avBenchPt = pointOnRoad(372721671, 141.0, -1, 6.05);
  if (avBenchPt) addSidewalkBench(avBenchPt.x, avBenchPt.z, Math.atan2(avBenchPt.nx, avBenchPt.nz));
  // Rustaveli St Central Park edge benches cleanly behind the newly rebuilt South sidewalk of widened 127168682!
  for (const [bx, bz, ang] of [
    [98.0, 266.0, -0.45],
    [132.0, 263.2, Math.PI - 0.08],
    [164.0, 262.5, Math.PI + 0.04],
  ]) {
    addSidewalkBench(bx, bz, ang);
  }

  // 4E. Blue & Black Wheeled Municipal Dumpsters + Wire Recycling Cage (batched via sharedFurnitureMat!)
  const wireCageMat = new THREE.MeshStandardMaterial({ color: '#8d969a', roughness: 0.55, metalness: 0.55, wireframe: true });
  const binTubGeo = new THREE.BoxGeometry(1.28, 1.05, 0.96);
  const binLidGeo = new THREE.BoxGeometry(1.34, 0.16, 1.02);

  function addDumpster(x, z, ang, color = 'black', roadOpts = {}) {
    if (!isClearOfAllDrivableRoads(x, z, 1.05, roadOpts) || !isClearOfBuildings(x, z, 0.7)) return;
    const y = terrain.getHeight(x, z) + 0.34;
    const dg = new THREE.Group();
    dg.position.set(x, y, z);
    dg.rotation.y = ang;
    const hex = color === 'blue' ? '#24609c' : '#26292c';
    const tub = makeTintedMesh(binTubGeo, hex);
    tub.position.y = 0.68;
    tub.castShadow = true;
    const lid = makeTintedMesh(binLidGeo, hex);
    lid.position.y = 1.24;
    dg.add(tub, lid);
    for (const wx of [-0.45, 0.45]) {
      for (const wz of [-0.34, 0.34]) {
        const wh = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.06, 6), darkIronMat);
        wh.rotation.z = Math.PI / 2;
        wh.position.set(wx, 0.11, wz);
        dg.add(wh);
      }
    }
    furnitureGroup.add(dg);
  }

  // SE Miner Sidewalk Corner black wheeled municipal bin (exact match to final_step_20.png & locked #51 behind curb `(164.5, 74.0)`!)
  addDumpster(165.6, 74.0, 0.25, 'black', { ignoreIds: MINER_PLAZA_WAY_IDS, checkMinerPlazaBox: false });

  // Bus Station Butano / West Stone Hall corner: blue dumpster + black dumpster + wire bottle cage (clear of way/667018844!)
  addDumpster(-298.8, -244.0, 0.52, 'blue');
  addDumpster(-297.2, -243.0, 0.52, 'black');
  if (isClearOfAllDrivableRoads(-298.0, -243.5, 1.05) && isClearOfBuildings(-298.0, -243.5, 0.7)) {
    const cx = -298.0, cz = -243.5;
    const cage = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.45, 0.95), wireCageMat);
    cage.position.set(cx, terrain.getHeight(cx, cz) + 0.94, cz);
    cage.rotation.y = 0.52;
    furnitureGroup.add(cage);
  }
  // Bus Station LLC "BUTANO" white precast concrete lane-divider Jersey blocks down yard center (sv_59!)
  for (let b = 0; b < 6; b++) {
    const t = b / 5;
    const bx = -297.5 + t * 18.0;
    const bz = -244.5 - t * 25.5;
    if (!isClearOfBuildings(bx, bz, 1.4) || !isClearOfAllDrivableRoads(bx, bz, 1.05)) continue;
    const by = terrain.getHeight(bx, bz) + 0.22;
    const jGrp = new THREE.Group();
    jGrp.position.set(bx, by, bz);
    jGrp.rotation.y = 0.95;
    const jBase = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.34, 0.62), whiteBandMat);
    jBase.position.y = 0.17;
    const jTop = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.44, 0.28), whiteBandMat);
    jTop.position.y = 0.54;
    jGrp.add(jBase, jTop);
    furnitureGroup.add(jGrp);
  }
  // Nikora Supermarket SW apron corner dumpsters (cleanly west of service alley 960644345!)
  addDumpster(-21.8, -116.2, 0.18, 'black');
  addDumpster(-23.4, -116.5, 0.18, 'black');
  // Market Plaza back edge dumpsters (cleanly clear of Imereti Square way/127168688!)
  addDumpster(-129.0, -187.5, 2.2, 'black');
  addDumpster(-127.5, -188.6, 2.2, 'black');
  addDumpster(-126.0, -189.7, 2.2, 'blue');
  // East Shota Rustaveli St past Park Hotel (`127168682`, SV-03!): 3 black wheeled dumpsters cleanly BEHIND South sidewalk (`z = 261.8`)!
  addDumpster(185.0, 261.8, 0.05, 'black');
  addDumpster(187.0, 261.8, 0.05, 'black');
  addDumpster(189.0, 261.8, 0.05, 'black');

  // 4F. Market Plaza Strip Vendor Umbrellas & Produce Crates (batched via benchWoodMat + sharedFurnitureMat!)
  const producePalette = ['#cf3d2e', '#e5ab2d', '#499139', '#d45828', '#8d4396'];
  const bazaarStalls = [
    [-152.5, -198.5, '#d6453c'],
    [-146.5, -200.5, '#2b73b2'],
    [-125.0, -193.0, '#e07d34'],
  ];
  const stallUmbGeo = new THREE.ConeGeometry(1.75, 0.58, 8);
  const stallProdGeo = new THREE.BoxGeometry(0.54, 0.16, 0.4);
  bazaarStalls.forEach(([sx, sz, col], idx) => {
    if (!isClearOfBuildings(sx, sz, 1.4) || !isClearOfAllDrivableRoads(sx, sz, 1.4)) return;
    const sy = terrain.getHeight(sx, sz) + 0.22;
    const sg = new THREE.Group();
    sg.position.set(sx, sy, sz);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.45, 6), galvMat);
    pole.position.y = 1.22;
    const top = makeTintedMesh(stallUmbGeo, col, sharedFurnitureDoubleMat);
    top.position.y = 2.45;
    top.castShadow = true;
    sg.add(pole, top);
    for (let c = 0; c < 3; c++) {
      const cr = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.42, 0.48), benchWoodMat);
      cr.position.set(-0.68 + c * 0.68, 0.21, 0.25);
      const pr = makeTintedMesh(stallProdGeo, producePalette[(idx + c) % producePalette.length]);
      pr.position.set(-0.68 + c * 0.68, 0.48, 0.25);
      sg.add(cr, pr);
    }
    furnitureGroup.add(sg);
  });

  root.add(furnitureGroup);

  // =========================================================================
  // 5. SCULPTED CLEARCOAT PARKED GEORGIAN VEHICLES + GROUND CONTACT SHADOWS
  //    (Beveled ExtrudeGeometry sedans, hatchbacks, SUVs, yellow-topped taxis &
  //     Mercedes Sprinter / Ford Transit marshrutka vans — ZERO box-brick cars!)
  // =========================================================================
  const carsGroup = new THREE.Group();
  carsGroup.name = 'parked-georgian-vehicles';

  const vehicleProfiles = buildVehicleProfileGeos();
  const tireGeo = buildRoundedTireGeo(0.33, 0.21, 0.23, 12);
  const alloyRimGeo = buildFiveSpokeAlloyGeo(0.215, 0.232);
  const rotorBackingGeo = new THREE.CylinderGeometry(0.195, 0.195, 0.16, 8);
  rotorBackingGeo.rotateZ(Math.PI / 2);
  const wheelWellGeo = new THREE.CylinderGeometry(0.37, 0.37, 0.22, 8, 1, false, 0, Math.PI);
  wheelWellGeo.rotateZ(Math.PI / 2);

  const tireMat = new THREE.MeshStandardMaterial({ color: '#1b1d20', roughness: 0.88, metalness: 0.04 });
  const rimMat = new THREE.MeshStandardMaterial({ color: '#d0d5da', roughness: 0.25, metalness: 0.86, envMapIntensity: 1.45 });
  const wheelWellMat = new THREE.MeshStandardMaterial({ color: '#141618', roughness: 0.94, metalness: 0.05 });
  const bumperMat = new THREE.MeshStandardMaterial({ color: '#212428', roughness: 0.68, metalness: 0.15 });
  const chromeMat = new THREE.MeshPhysicalMaterial({
    color: '#e0e4e8',
    roughness: 0.14,
    metalness: 0.94,
    clearcoat: 0.7,
    envMapIntensity: 1.70,
  });
  const glassCarMat = new THREE.MeshPhysicalMaterial({
    color: '#0d1720',
    roughness: 0.06,
    metalness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    reflectivity: 0.96,
    envMapIntensity: 1.85,
  });
  const headlightMat = new THREE.MeshPhysicalMaterial({
    color: '#f4f7f2',
    emissive: '#e8ecd8',
    emissiveIntensity: 0.22,
    roughness: 0.08,
    metalness: 0.12,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    envMapIntensity: 1.6,
  });
  const amberLightMat = new THREE.MeshPhysicalMaterial({
    color: '#e68c1c',
    emissive: '#944a06',
    emissiveIntensity: 0.22,
    roughness: 0.14,
    clearcoat: 1.0,
  });
  const taillightMat = new THREE.MeshPhysicalMaterial({
    color: '#b81d1c',
    emissive: '#6e0e0e',
    emissiveIntensity: 0.28,
    roughness: 0.12,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
  });

  const georgianPlateTex = makeGeorgianPlateTexture();
  const plateMat = new THREE.MeshStandardMaterial({ map: georgianPlateTex, roughness: 0.42, metalness: 0.18 });
  const taxiSignTex = makeTaxiSignTexture();
  const taxiSignMat = new THREE.MeshStandardMaterial({
    map: taxiSignTex,
    emissive: '#a88412',
    emissiveIntensity: 0.35,
    roughness: 0.32,
  });
  const marshRouteTex = makeMarshrutkaRouteTexture();
  const routeBoardMat = new THREE.MeshStandardMaterial({ map: marshRouteTex, roughness: 0.55 });

  function addFourWheels(g, halfTrack, frontZ, rearZ, wheelScale = 1.0) {
    for (const side of [-1, 1]) {
      for (const wz of [rearZ, frontZ]) {
        const cy = 0.33 * wheelScale;
        const t = new THREE.Mesh(tireGeo, tireMat);
        t.scale.setScalar(wheelScale);
        t.position.set(side * halfTrack, cy, wz);
        t.castShadow = true;

        const r = new THREE.Mesh(alloyRimGeo, rimMat);
        r.scale.setScalar(wheelScale);
        r.position.set(side * halfTrack, cy, wz);

        const rotor = new THREE.Mesh(rotorBackingGeo, wheelWellMat);
        rotor.scale.setScalar(wheelScale);
        rotor.position.set(side * (halfTrack - 0.02), cy, wz);

        const well = new THREE.Mesh(wheelWellGeo, wheelWellMat);
        well.scale.setScalar(wheelScale);
        well.position.set(side * (halfTrack - 0.06), cy + 0.02, wz);

        g.add(t, r, rotor, well);
      }
    }
  }

  function addContactShadow(g, shadowW, shadowL) {
    const shGeo = new THREE.PlaneGeometry(shadowW, shadowL);
    shGeo.rotateX(-Math.PI / 2);
    const sh = new THREE.Mesh(shGeo, vehicleShadowMat);
    sh.position.set(0, 0.035, 0);
    sh.renderOrder = 8;
    sh.castShadow = false;
    sh.receiveShadow = false;
    g.add(sh);
  }

  // Single shared clearcoat MeshPhysicalMaterial (vertex-colored per vehicle -> ALL 50+ cars merge into 1 clearcoat draw call!)
  const sharedCarPaintMat = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.21,
    metalness: 0.52,
    clearcoat: 1.0,
    clearcoatRoughness: 0.055,
    envMapIntensity: 1.75,
  });
  const tmpPaintCol = new THREE.Color();
  function makePaintedMesh(baseGeo, hexColor) {
    const geo = baseGeo.clone();
    tmpPaintCol.set(hexColor);
    const count = geo.attributes.position.count;
    const cols = new Float32Array(count * 3);
    const r = tmpPaintCol.r, gr = tmpPaintCol.g, b = tmpPaintCol.b;
    for (let i = 0; i < count; i++) {
      cols[i * 3] = r;
      cols[i * 3 + 1] = gr;
      cols[i * 3 + 2] = b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    return new THREE.Mesh(geo, sharedCarPaintMat);
  }
  const mirrorCapGeo = new THREE.BoxGeometry(0.15, 0.095, 0.11);

  function makeVehicle(color, type = 'sedan') {
    const g = new THREE.Group();

    if (type === 'marshrutka' || type === 'van') {
      const isShort = type === 'van';
      const prof = isShort ? vehicleProfiles.van : vehicleProfiles.marshrutka;
      const L = isShort ? 4.42 : 5.45;
      const W = isShort ? 1.86 : 2.06;
      const frontZ = isShort ? 1.36 : 1.68;
      const rearZ = isShort ? -1.36 : -1.72;
      const frontFaceZ = isShort ? 2.18 : 2.68;
      const rearFaceZ = isShort ? -2.16 : -2.66;

      // Sculpted beveled lower van hull + curved upper greenhouse + contour-matched flush glass + dark underbody
      const lower = makePaintedMesh(prof.lower, color);
      lower.castShadow = true;
      lower.receiveShadow = true;
      const cabin = makePaintedMesh(prof.cabin, color);
      cabin.castShadow = true;
      cabin.receiveShadow = true;
      const sideGlass = new THREE.Mesh(prof.sideGlass, glassCarMat);
      const windGlass = new THREE.Mesh(prof.windGlass, glassCarMat);
      const chassis = new THREE.Mesh(new THREE.BoxGeometry(W * 0.72, 0.32, L * 0.86), wheelWellMat);
      chassis.position.set(0, 0.44, 0);

      for (const wx of [-0.36, 0.34]) {
        const wiper = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.025, 0.025), bumperMat);
        wiper.position.set(wx, isShort ? 1.09 : 1.24, isShort ? 1.35 : 1.80);
        wiper.rotation.z = 0.12;
        g.add(wiper);
      }

      const mullionZs = isShort ? [0.18, -0.82] : [0.55, -0.45, -1.45];
      for (const mz of mullionZs) {
        const mul = new THREE.Mesh(new THREE.BoxGeometry(isShort ? 1.72 : 1.94, isShort ? 0.70 : 0.94, 0.09), bumperMat);
        mul.position.set(0, isShort ? 1.40 : 1.64, mz);
        g.add(mul);
      }

      const rearSeam = new THREE.Mesh(new THREE.BoxGeometry(0.05, isShort ? 1.24 : 1.48, 0.06), bumperMat);
      rearSeam.position.set(0, isShort ? 1.18 : 1.36, rearFaceZ + 0.01);

      // Sculpted matte bumpers, chrome-slat radiator grille, glass headlights + amber turn corners, tall vertical taillights, wing mirrors
      const fBump = new THREE.Mesh(new THREE.BoxGeometry(W * 0.98, 0.24, 0.16), bumperMat);
      fBump.position.set(0, 0.44, frontFaceZ - 0.02);
      const rBump = new THREE.Mesh(new THREE.BoxGeometry(W * 0.99, 0.24, 0.18), bumperMat);
      rBump.position.set(0, 0.44, rearFaceZ + 0.02);

      const grille = new THREE.Mesh(new THREE.BoxGeometry(W * 0.52, 0.24, 0.06), bumperMat);
      grille.position.set(0, isShort ? 0.72 : 0.80, frontFaceZ - 0.01);
      for (const dy of [-0.05, 0.05]) {
        const slat = new THREE.Mesh(new THREE.BoxGeometry(W * 0.48, 0.026, 0.075), chromeMat);
        slat.position.set(0, (isShort ? 0.72 : 0.80) + dy, frontFaceZ);
        g.add(slat);
      }
      const badge = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.02, 10), chromeMat);
      badge.rotation.x = Math.PI / 2;
      badge.position.set(0, isShort ? 0.72 : 0.80, frontFaceZ + 0.032);

      for (const s of [-1, 1]) {
        const hl = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.18, 0.07), headlightMat);
        hl.position.set(s * (W * 0.34), isShort ? 0.75 : 0.83, frontFaceZ - 0.01);
        const turnF = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.17, 0.08), amberLightMat);
        turnF.position.set(s * (W * 0.44), isShort ? 0.75 : 0.83, frontFaceZ - 0.04);

        const tl = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.44, 0.07), taillightMat);
        tl.position.set(s * (W * 0.42), isShort ? 0.98 : 1.12, rearFaceZ + 0.01);
        const turnR = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.075), amberLightMat);
        turnR.position.set(s * (W * 0.42), isShort ? 1.24 : 1.38, rearFaceZ + 0.01);

        const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.04, 0.05), bumperMat);
        stalk.position.set(s * (W * 0.49), isShort ? 1.22 : 1.36, isShort ? 1.05 : 1.48);
        const mir = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.24, 0.10), bumperMat);
        mir.position.set(s * (W * 0.56), isShort ? 1.28 : 1.44, isShort ? 1.08 : 1.50);
        g.add(hl, turnF, tl, turnR, stalk, mir);
      }

      if (type === 'marshrutka') {
        const routeCard = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.26, 0.03), routeBoardMat);
        routeCard.position.set(0.42, 1.38, 1.72);
        routeCard.rotation.x = -0.54;
        g.add(routeCard);
      }

      const fPlate = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.125, 0.025), plateMat);
      fPlate.position.set(0, 0.46, frontFaceZ + 0.068);
      const rPlate = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.125, 0.025), plateMat);
      rPlate.rotation.y = Math.PI;
      rPlate.position.set(0, 0.56, rearFaceZ - 0.068);

      g.add(lower, cabin, sideGlass, windGlass, chassis, rearSeam, fBump, rBump, grille, badge, fPlate, rPlate);
      addFourWheels(g, W * 0.445, frontZ, rearZ, isShort ? 0.98 : 1.08);
      addContactShadow(g, W * 1.24, L * 1.12);
    } else {
      const isHatch = type === 'hatchback';
      const isSuv = type === 'suv';
      const prof = isSuv ? vehicleProfiles.suv : isHatch ? vehicleProfiles.hatchback : vehicleProfiles.sedan;
      const W = isSuv ? 1.90 : isHatch ? 1.73 : 1.80;
      const L = isSuv ? 4.48 : isHatch ? 3.94 : 4.52;
      const frontZ = isSuv ? 1.38 : isHatch ? 1.22 : 1.38;
      const rearZ = isSuv ? -1.34 : isHatch ? -1.20 : -1.36;
      const frontFaceZ = isSuv ? 2.20 : isHatch ? 1.94 : 2.22;
      const rearFaceZ = isSuv ? -2.18 : isHatch ? -1.92 : -2.22;
      const beltY = isSuv ? 0.96 : isHatch ? 0.83 : 0.84;
      const roofY = isSuv ? 1.66 : isHatch ? 1.48 : 1.43;

      // Sculpted beveled lower hull + tapered greenhouse cabin + contour-matched flush glass + recessed dark underbody
      const lower = makePaintedMesh(prof.lower, color);
      lower.castShadow = true;
      lower.receiveShadow = true;
      const cabin = makePaintedMesh(prof.cabin, color);
      cabin.castShadow = true;
      cabin.receiveShadow = true;
      const sideGlass = new THREE.Mesh(prof.sideGlass, glassCarMat);
      const windGlass = new THREE.Mesh(prof.windGlass, glassCarMat);
      const chassis = new THREE.Mesh(new THREE.BoxGeometry(W * 0.70, 0.28, L * 0.84), wheelWellMat);
      chassis.position.set(0, isSuv ? 0.44 : 0.39, 0);

      // Crisp dark B/C pillar dividers strictly tucked inside the greenhouse height
      const pillarW = isSuv ? 1.66 : isHatch ? 1.50 : 1.56;
      const pillarH = isSuv ? 0.52 : isHatch ? 0.48 : 0.42;
      const pillarY = isSuv ? 1.28 : isHatch ? 1.12 : 1.10;
      const bPillar = new THREE.Mesh(new THREE.BoxGeometry(pillarW, pillarH, 0.10), bumperMat);
      bPillar.position.set(0, pillarY, isSuv ? -0.22 : isHatch ? -0.24 : -0.18);
      g.add(bPillar);
      if (isSuv || isHatch) {
        const cPillar = new THREE.Mesh(new THREE.BoxGeometry(pillarW, pillarH, 0.10), bumperMat);
        cPillar.position.set(0, pillarY, isSuv ? -1.16 : -1.04);
        g.add(cPillar);
      }

      for (const wx of [-0.30, 0.28]) {
        const wiper = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.022, 0.022), bumperMat);
        wiper.position.set(wx, beltY + 0.08, (isSuv ? 0.98 : isHatch ? 0.88 : 0.96));
        wiper.rotation.z = 0.10;
        g.add(wiper);
      }

      // Sculpted lower bumper lips, chrome-trimmed radiator grille + emblem
      const fBump = new THREE.Mesh(new THREE.BoxGeometry(W * 0.94, 0.18, 0.14), bumperMat);
      fBump.position.set(0, isSuv ? 0.38 : 0.33, frontFaceZ - 0.03);
      const rBump = new THREE.Mesh(new THREE.BoxGeometry(W * 0.94, 0.18, 0.14), bumperMat);
      rBump.position.set(0, isSuv ? 0.39 : 0.34, rearFaceZ + 0.03);

      const grilleY = isSuv ? 0.72 : 0.60;
      const grilleIn = new THREE.Mesh(new THREE.BoxGeometry(W * 0.44, 0.19, 0.06), bumperMat);
      grilleIn.position.set(0, grilleY, frontFaceZ - 0.01);
      const grilleFrame = new THREE.Mesh(new THREE.BoxGeometry(W * 0.48, 0.23, 0.045), chromeMat);
      grilleFrame.position.set(0, grilleY, frontFaceZ - 0.02);
      const grilleBar = new THREE.Mesh(new THREE.BoxGeometry(W * 0.44, 0.024, 0.075), chromeMat);
      grilleBar.position.set(0, grilleY, frontFaceZ);
      const emblem = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.046, 0.02, 10), chromeMat);
      emblem.rotation.x = Math.PI / 2;
      emblem.position.set(0, grilleY, frontFaceZ + 0.032);

      // Multi-part glass headlights + amber turn corners, wrap-around red+amber taillights, sculpted wing mirrors
      for (const s of [-1, 1]) {
        const hl = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.07), headlightMat);
        hl.position.set(s * (W * 0.33), grilleY + 0.04, frontFaceZ - 0.02);
        const turnF = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.13, 0.08), amberLightMat);
        turnF.position.set(s * (W * 0.44), grilleY + 0.04, frontFaceZ - 0.06);

        const tl = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.14, 0.07), taillightMat);
        tl.position.set(s * (W * 0.34), grilleY + 0.08, rearFaceZ + 0.01);
        const turnR = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.13, 0.075), amberLightMat);
        turnR.position.set(s * (W * 0.44), grilleY + 0.08, rearFaceZ + 0.03);

        const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.035, 0.045), bumperMat);
        stalk.position.set(s * (W * 0.44), beltY + 0.10, isSuv ? 0.56 : isHatch ? 0.46 : 0.54);
        const mir = makePaintedMesh(mirrorCapGeo, color);
        mir.position.set(s * (W * 0.51), beltY + 0.12, isSuv ? 0.55 : isHatch ? 0.45 : 0.53);
        g.add(hl, turnF, tl, turnR, stalk, mir);
      }

      // Crisp EU-style Georgian front & rear license plates (`GE | TK-418-GE`)
      const fPlate = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.115, 0.025), plateMat);
      fPlate.position.set(0, isSuv ? 0.46 : 0.41, frontFaceZ + 0.045);
      const rPlate = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.115, 0.025), plateMat);
      rPlate.rotation.y = Math.PI;
      rPlate.position.set(0, isSuv ? 0.62 : 0.56, rearFaceZ - 0.045);

      if (isSuv) {
        for (const s of [-1, 1]) {
          const rail = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.065, 1.95), chromeMat);
          rail.position.set(s * (W * 0.35), roofY + 0.03, -0.68);
          g.add(rail);
        }
      }
      if (type === 'taxi') {
        const topper = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.18, 0.20), taxiSignMat);
        topper.position.set(0, roofY + 0.08, -0.04);
        g.add(topper);
      }

      g.add(lower, cabin, sideGlass, windGlass, chassis, fBump, rBump, grilleIn, grilleFrame, grilleBar, emblem, fPlate, rPlate);
      addFourWheels(g, W * 0.445, frontZ, rearZ, isSuv ? 1.08 : isHatch ? 0.92 : 0.98);
      addContactShadow(g, W * 1.24, L * 1.12);
    }
    return g;
  }

  function placeVehicleAt(x, z, rotY, color, type = 'sedan', opts = {}) {
    const onCurb = typeof opts === 'object' && opts !== null ? !!opts.onCurb : false;
    const checkRoadClear = typeof opts === 'boolean' ? opts : !!(opts && opts.checkRoadClear);
    if (!isClearOfBuildings(x, z, 1.5)) return null;

    // Strictly forbid parked vehicles inside major junction plazas or the Avaliani x Tsereteli 4-way intersection
    if (roadsApi.isInsideMinerPlaza && roadsApi.isInsideMinerPlaza(x, z, 0.2)) return null;
    if (roadsApi.isInsideRoundaboutPlaza && roadsApi.isInsideRoundaboutPlaza(x, z, 0.2)) return null;
    if (roadsApi.isInsideTsereteliPad && roadsApi.isInsideTsereteliPad(x, z, 0.2)) return null;
    if (roadsApi.isInsideImeretiPad && roadsApi.isInsideImeretiPad(x, z, 0.2)) return null;
    if (Math.hypot(x - (-45.5), z - (-114.1)) < 11.5) return null;

    if (checkRoadClear && !isClearOfAllDrivableRoads(x, z, -0.4)) return null;

    // Prevent non-curb apron vehicles from sitting on top of raised concrete sidewalks of primary/secondary/residential streets
    if (!onCurb) {
      const nr = roadsApi.getNearestRoad(x, z);
      if (nr && nr.bucketKey !== 'parkPath' && nr.hw !== 'service') {
        const hw = (nr.widthM || 7.0) * 0.5;
        if (nr.dist >= hw - 0.15 && nr.dist <= hw + 2.15) return null;
      }
    }

    // Never place parked vehicles near bike hero spawn on Rustaveli St (old 102.7,239.7 & new 120.24,203.67)
    if (Math.hypot(x - 102.7, z - 239.7) < 12) return null;
    if (Math.hypot(x - 120.24, z - 203.67) < 14) return null;

    const veh = makeVehicle(color, type);
    const yOff = onCurb ? 0.24 : 0.23;
    const sR = Math.sin(rotY);
    const cR = Math.cos(rotY);
    const yCenter = terrain.getHeight(x, z);
    const yFront = terrain.getHeight(x + sR * 1.4, z + cR * 1.4);
    const yRear = terrain.getHeight(x - sR * 1.4, z - cR * 1.4);
    const yRight = terrain.getHeight(x + cR * 0.85, z - sR * 0.85);
    const yLeft = terrain.getHeight(x - cR * 0.85, z + sR * 0.85);
    const ySeat = Math.max(yCenter, 0.5 * (yFront + yRear), 0.5 * (yRight + yLeft)) + yOff;
    veh.position.set(x, ySeat, z);
    veh.rotation.order = 'YXZ';
    veh.rotation.y = rotY;
    veh.rotation.x = THREE.MathUtils.clamp(-Math.atan2(yFront - yRear, 2.8), -0.14, 0.14);
    veh.rotation.z = THREE.MathUtils.clamp(Math.atan2(yRight - yLeft, 1.7), -0.10, 0.10);
    carsGroup.add(veh);
    return { x, z };
  }

  let marshrutkaPos = null;

  // 5a. Bus Station LLC "BUTANO" — burgundy Ford Transit & white Mercedes Sprinter marshrutkas tucked cleanly into boarding bays!
  if (lmByKey.busstation_butano && lmByKey.busstation_butano.frontEdge) {
    const bu = lmByKey.busstation_butano;
    const fe = bu.frontEdge;
    const tx = fe.nz, tz = -fe.nx;
    const bays = [
      [-6.0, 4.7, '#782226', 'marshrutka'], // Burgundy Ford Transit minibus
      [-0.5, 4.9, '#f2f1ec', 'marshrutka'], // White Mercedes Sprinter marshrutka
      [5.0, 4.8, '#e9e9e3', 'marshrutka'],
    ];
    for (const [u, v, col, kind] of bays) {
      const pos = placeVehicleAt(fe.x + tx * u + fe.nx * v, fe.z + tz * u + fe.nz * v, fe.angle + 0.22, col, kind);
      if (pos && !marshrutkaPos) marshrutkaPos = pos;
    }
  }

  // 5b. Tskaltubo Market Plaza — white/blue marshrutkas, yellow-topped taxis, silver SUV & sedans (364ef394/step_15_shot_1!)
  if (mf.marketPlaza) {
    const mp = mf.marketPlaza;
    const plazaCars = [
      [-9.5, -6.5, 0.55, '#f4f3ee', 'marshrutka'],
      [-2.5, -9.0, 0.55, '#c4c8cc', 'suv'],
      [5.0, -4.5, 0.55, '#3b73b5', 'marshrutka'],
      [11.0, 1.5, -0.45, '#2b3036', 'taxi'],
      [16.0, -2.5, -0.45, '#d7dbde', 'taxi'],
      [-13.0, 2.0, 0.65, '#ecebe5', 'hatchback'],
    ];
    for (const [dx, dz, rot, col, kind] of plazaCars) {
      const pos = placeVehicleAt(mp.x + dx, mp.z + dz, rot, col, kind);
      if (pos && kind === 'marshrutka' && !marshrutkaPos) marshrutkaPos = pos;
    }
  }

  // 5c. Restaurant Magnolia & Park Hotel parking aprons (dca3040f/step_10.png & step_12.png!)
  if (lmByKey.magnolia && lmByKey.magnolia.frontEdge) {
    const mag = lmByKey.magnolia;
    const fe = mag.frontEdge;
    const tx = fe.nz, tz = -fe.nx;
    const magCars = [
      [-10.5, 10.6, '#9c4276', 'hatchback'], // Magenta compact hatchback
      [-6.5, 10.6, '#8ea4c6', 'hatchback'],  // Sky-blue Nissan March
      [-2.4, 10.6, '#585e62', 'sedan'],      // Grey VW Passat
      [1.8, 10.6, '#eeede8', 'sedan'],       // White VW Passat
      [6.0, 10.6, '#8c9394', 'hatchback'],   // Silver Honda Fit
    ];
    for (const [u, v, col, kind] of magCars) {
      placeVehicleAt(fe.x + tx * u + fe.nx * v, fe.z + tz * u + fe.nz * v, fe.angle, col, kind);
    }
  }
  // Park Hotel apron (silver Honda CR-V SUV + white Mercedes sedan + dark sedan — step_12.png!)
  placeVehicleAt(184.5, 232.8, 0.65, '#c6cacd', 'suv');
  placeVehicleAt(188.5, 232.8, 0.65, '#f0efea', 'sedan');
  placeVehicleAt(180.5, 233.2, 0.65, '#2e3338', 'sedan');

  // 5c-2. East (Central Park) curb of Shota Rustaveli St (`240137991`, SV-11 left!): parallel-parked row along the wide boulevard shoulder
  for (const [d, col, kind] of [
    [46.0, '#1e355e', 'suv'],       // Dark navy crossover SUV (SV-11 foreground left)
    [53.0, '#5a6167', 'sedan'],     // Dark grey sedan
    [60.0, '#eef0ec', 'suv'],       // White SUV/crossover
  ]) {
    const pt = pointOnRoad(240137991, d, 1, 6.45);
    if (pt) placeVehicleAt(pt.x, pt.z, pt.angle, col, kind, { onCurb: true });
  }

  // 5d. Hotel Prometheus & Orion Bas-Relief parallel-parked curb row (dca3040f/step_18.png!)
  placeVehicleAt(84.5, 102.0, 0.14, '#c8ccd0', 'sedan');
  placeVehicleAt(85.2, 95.5, 0.14, '#d6dade', 'hatchback');
  const prVan = placeVehicleAt(86.2, 87.5, 0.14, '#f2f2ee', 'marshrutka');
  if (prVan && !marshrutkaPos) marshrutkaPos = prVan;

  // 5d-2. Terracotta-Fin Hall north concrete wall parking pull-in (`sv_20` center-right: white delivery van + silver hatchback, clear of road!)
  placeVehicleAt(124.0, 16.0, 1.48, '#f0f0ea', 'van');
  placeVehicleAt(118.6, 15.5, 1.48, '#b8bec2', 'hatchback');

  // 5e. Khinkali House+ paved parking bay cleanly BEHIND the raised NE concrete sidewalk (`fe.nx * 3.0..3.4`, SV-29 & OH-03!)
  if (lmByKey.khinkali_house && lmByKey.khinkali_house.frontEdge) {
    const kh = lmByKey.khinkali_house;
    const fe = kh.frontEdge;
    const tx = fe.nz, tz = -fe.nx;
    placeVehicleAt(fe.x + tx * -2.0 + fe.nx * 3.0, fe.z + tz * -2.0 + fe.nz * 3.0, fe.angle, '#f0efea', 'van');
    placeVehicleAt(fe.x + tx * 1.8 + fe.nx * 3.2, fe.z + tz * 1.8 + fe.nz * 3.2, fe.angle, '#224ea8', 'hatchback');
    placeVehicleAt(fe.x + tx * 6.0 + fe.nx * 3.4, fe.z + tz * 6.0 + fe.nz * 3.4, fe.angle - 0.25, '#ecece6', 'van');
  }
  // White Mercedes tucked cleanly inside Beige Long's driveway yard BEHIND the SW retaining wall (`off = 8.9m`, ZERO sidewalk overlap!)
  const swMercPt = pointOnRoad(372721671, 152.0, -1, 8.9);
  if (swMercPt) placeVehicleAt(swMercPt.x, swMercPt.z, Math.atan2(swMercPt.nx, swMercPt.nz) + 0.15, '#ecece7', 'sedan');

  // 5f. Nikora Supermarket concrete forecourt (f9909899/step_2.png!)
  placeVehicleAt(-12.5, -118.2, 0.45, '#9ea3a6', 'hatchback');
  placeVehicleAt(-9.2, -118.4, 0.45, '#b8bcb9', 'hatchback');
  placeVehicleAt(-1.8, -116.5, -1.25, '#f0f0ec', 'hatchback');

  // 5g. Silknet / Impex / Kido-Kido / Hotel Imereti WEST parking apron facing Akaki Tsereteli St
  //     Centered squarely on flat forecourtAsphalt (`x = -38.2`, clear of both Tsereteli St AND Silknet's `x = -36.5` raised sidewalk step -> zero sunk rear wheel in SV-37!)
  for (const [vx, vz, rot, col, kind] of [
    [-38.2, -128.0, -1.05, '#256c6a', 'van'],       // Teal Mercedes Vito passenger van (all 4 wheels flush on flat asphalt!)
    [-38.2, -132.4, -1.05, '#25292e', 'sedan'],     // Black BMW sedan
    [-38.2, -136.8, -1.05, '#3b4248', 'sedan'],     // Dark grey sedan
    [-38.2, -141.4, -1.05, '#c2c6ca', 'hatchback'], // Silver hatchback
    [-38.2, -146.0, -1.05, '#2a3748', 'sedan'],     // Navy sedan
  ]) {
    placeVehicleAt(vx, vz, rot, col, kind);
  }

  // 5h. Clean House angled parking strip (strictly on Clean House apron — ZERO cars inside Akaki Tsereteli x Avaliani intersection!)
  for (const [vx, vz, rot, col, kind] of [
    [-64.5, -113.8, -2.55, '#1d2024', 'suv'],
    [-68.2, -114.6, -2.55, '#eef0ec', 'hatchback'],
    [-72.0, -115.4, -2.55, '#595f64', 'hatchback'],
  ]) {
    placeVehicleAt(vx, vz, rot, col, kind);
  }

  // 5i. Public & Art School curbside parallel-parked sedans (`263463993` NE asphalt curb edge `off=2.35m`, `y=+0.24`, strictly clear of raised NE sidewalk — SV-44!)
  for (const [d, col, kind] of [
    [48.0, '#284a7c', 'sedan'],     // Navy VW Jetta
    [55.0, '#76272c', 'hatchback'], // Burgundy Opel Astra
    [62.0, '#c6cacd', 'sedan'],     // Silver Mercedes
  ]) {
    const pt = pointOnRoad(263463993, d, -1, 2.35);
    if (pt) placeVehicleAt(pt.x, pt.z, pt.angle + Math.PI, col, kind, { onCurb: true });
  }

  // 5j. Bank of Georgia & Market "Sesili" asphalt parking apron (cleanly off sidewalks & service lane!)
  for (const [vx, vz, rot, col, kind] of [
    [-94.2, -119.5, -2.95, '#23262a', 'suv'],
    [-98.5, -121.0, -2.95, '#8c9296', 'sedan'],
    [-95.8, -124.2, -2.85, '#6e2a2e', 'sedan'],
  ]) {
    placeVehicleAt(vx, vz, rot, col, kind);
  }

  // 5k. West Bazaar / Market Hall SW flank curbside parallel-parked cars (`100741351` South asphalt curb `off=1.95m`, `y=+0.24`, zero sidewalk overlap!)
  for (const [d, col, kind] of [
    [426.0, '#e4e8ec', 'van'],    // White/blue box van
    [434.0, '#e8e7e0', 'sedan'],  // White classic Lada
    [442.0, '#294c36', 'sedan'],  // Dark green Opel outside Bazaar West
  ]) {
    const pt = pointOnRoad(100741351, d, 1, 1.95);
    if (pt) placeVehicleAt(pt.x, pt.z, pt.angle + Math.PI, col, kind, { onCurb: true });
  }

  mergeStaticGroupByMaterial(wallsGroup);
  mergeStaticGroupByMaterial(gasGroup);
  mergeStaticGroupByMaterial(furnitureGroup);
  mergeStaticGroupByMaterial(carsGroup);
  root.add(carsGroup);

  // =========================================================================
  // 6. STROLLING GEORGIAN LOCALS & MARKET SHOPPERS (Strictly on sidewalks & park paths!)
  // =========================================================================
  const chatterLines = [
    '“Gamarjoba! Fine day for a ride past Magnolia and the Central Park Gates!”',
    '“Have you ridden up to Sanatorium Miner’s basalt fountain yet?”',
    '“The fresh khinkali at Khinkali House+ smells incredible today.”',
    '“Ring that bell again, friend!”',
    '“Fresh Imeretian sulguni and peaches under the Market’s glass arch!”',
    '“Marshrutka to Kutaisi leaves from Bus Station Butano every 15 minutes!”',
    '“Look up at the Soviet Argonauts relief on the Old Univermag wall.”',
    '“Stop by Bakery Sesili on Lado Avaliani St for hot shotis puri!”',
    '“The golden colonnade of Shakhtiori glows at sunset.”',
    '“Watch the traffic light countdown at Avaliani junction!”',
  ];

  const shirtColors = ['#c95b48', '#3c6e78', '#d6b05c', '#5a7355', '#e3dbcc', '#465269', '#99576a', '#2e3842'];
  const trouserColors = ['#262c34', '#333a44', '#403c36', '#2a394e', '#22262a'];
  const hairColors = ['#1f1916', '#33261d', '#4a382a', '#272220', '#7e7872'];
  const pedestrians = [];
  const pedGroup = new THREE.Group();
  pedGroup.name = 'articulated-georgian-pedestrians';

  const candidateSegs = segs.filter((s) => {
    if (s.bridge || s.len < 3.5) return false;
    if (MINER_PLAZA_WAY_IDS.has(Number(s.roadId))) return false;
    const midX = (s.x0 + s.x1) * 0.5;
    const midZ = (s.z0 + s.z1) * 0.5;
    if (s.bucketKey === 'primary' || s.bucketKey === 'secondary' || s.bucketKey === 'plainAsphalt') {
      return s.hw !== 'service' || Number(s.roadId) === 127168682;
    }
    if (s.bucketKey === 'parkPath') return parkAreas.some((p) => pointInAreaWithHoles(midX, midZ, p));
    return false;
  });

  const pedCount = quality === 'low' ? 22 : 38;
  for (let i = 0; i < pedCount && candidateSegs.length > 0; i++) {
    const s = candidateSegs[Math.floor(seededRand(i * 41.3 + 7) * candidateSegs.length)];
    const sideSign = i % 2 === 0 ? 1 : -1;
    const sideOff =
      s.bucketKey === 'parkPath'
        ? sideSign * Math.min(0.9, (s.widthM || 2.4) * 0.35)
        : sideSign * ((s.widthM || 7.5) * 0.5 + 1.35);
    const nx = -s.dz, nz = s.dx;
    const midX = (s.x0 + s.x1) * 0.5 + nx * sideOff;
    const midZ = (s.z0 + s.z1) * 0.5 + nz * sideOff;
    if (!isClearOfBuildings(midX, midZ, 1.0)) continue;
    if (s.bucketKey !== 'parkPath' && !isClearOfAllDrivableRoads(midX, midZ, 0.85)) continue;

    pedestrians.push({
      seg: s,
      sideOff,
      t: 0.1 + seededRand(i * 19.1) * 0.8,
      dir: i % 2 === 0 ? 1 : -1,
      speed: (1.05 + seededRand(i * 7.7) * 0.45) / Math.max(8, s.len),
      phase: seededRand(i * 5.3) * Math.PI * 2,
      hScale: 0.94 + seededRand(i * 11.7) * 0.13,
      shirtColor: new THREE.Color(shirtColors[i % shirtColors.length]),
      trouserColor: new THREE.Color(trouserColors[i % trouserColors.length]),
      hairColor: new THREE.Color(hairColors[i % hairColors.length]),
      line: chatterLines[i % chatterLines.length],
      spokeAt: -99,
    });
  }

  // Ultra-lean 7-draw-call instanced articulated pedestrians (hair cap, tapered jacket/shirt, swinging arms, pants, shoes, contact shadow!)
  let pedTorsoIm = null;
  let pedHeadIm = null;
  let pedHairIm = null;
  let pedArmIm = null;
  let pedLegIm = null;
  let pedShoeIm = null;
  let pedShadowIm = null;

  if (pedestrians.length > 0) {
    const nP = pedestrians.length;

    const torsoGeo = new THREE.CylinderGeometry(0.185, 0.225, 0.68, 8);
    torsoGeo.scale(1.12, 1.0, 0.72);
    torsoGeo.translate(0, 1.14, 0);
    const headGeo = new THREE.SphereGeometry(0.145, 9, 8);
    headGeo.scale(0.92, 1.08, 0.96);
    headGeo.translate(0, 1.66, 0.01);
    const hairGeo = new THREE.SphereGeometry(0.154, 9, 7, 0, Math.PI * 2, 0, Math.PI * 0.62);
    hairGeo.scale(0.95, 1.05, 1.02);
    hairGeo.translate(0, 1.68, -0.015);

    const armGeo = new THREE.CylinderGeometry(0.056, 0.048, 0.56, 6);
    armGeo.translate(0, -0.26, 0);
    const legGeo = new THREE.CylinderGeometry(0.078, 0.062, 0.74, 6);
    legGeo.translate(0, -0.37, 0);
    const shoeGeo = new THREE.BoxGeometry(0.11, 0.08, 0.22);
    shoeGeo.translate(0, -0.76, 0.045);

    const pedShadowGeo = new THREE.PlaneGeometry(0.86, 0.86);
    pedShadowGeo.rotateX(-Math.PI / 2);

    const pedClothMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.86 });
    const pedSkinMat = new THREE.MeshStandardMaterial({ color: '#e2bfa2', roughness: 0.72 });
    const pedHairMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.88 });
    const pedTrouserMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.90 });
    const pedShoeMat = new THREE.MeshStandardMaterial({ color: '#1b1d20', roughness: 0.78 });

    pedTorsoIm = new THREE.InstancedMesh(torsoGeo, pedClothMat, nP);
    pedTorsoIm.castShadow = true;
    pedTorsoIm.receiveShadow = true;
    pedHeadIm = new THREE.InstancedMesh(headGeo, pedSkinMat, nP);
    pedHeadIm.castShadow = true;
    pedHairIm = new THREE.InstancedMesh(hairGeo, pedHairMat, nP);
    pedArmIm = new THREE.InstancedMesh(armGeo, pedClothMat, nP * 2);
    pedArmIm.castShadow = true;
    pedLegIm = new THREE.InstancedMesh(legGeo, pedTrouserMat, nP * 2);
    pedLegIm.castShadow = true;
    pedShoeIm = new THREE.InstancedMesh(shoeGeo, pedShoeMat, nP * 2);
    pedShadowIm = new THREE.InstancedMesh(pedShadowGeo, pedShadowMat, nP);
    pedShadowIm.renderOrder = 8;
    pedShadowIm.castShadow = false;
    pedShadowIm.receiveShadow = false;

    for (let i = 0; i < nP; i++) {
      const p = pedestrians[i];
      pedTorsoIm.setColorAt(i, p.shirtColor);
      pedHairIm.setColorAt(i, p.hairColor);
      pedArmIm.setColorAt(i * 2, p.shirtColor);
      pedArmIm.setColorAt(i * 2 + 1, p.shirtColor);
      pedLegIm.setColorAt(i * 2, p.trouserColor);
      pedLegIm.setColorAt(i * 2 + 1, p.trouserColor);
    }

    // Disable per-instance frustum culling on dynamic walkers since they roam across town segments
    for (const im of [pedTorsoIm, pedHeadIm, pedHairIm, pedArmIm, pedLegIm, pedShoeIm, pedShadowIm]) {
      im.frustumCulled = false;
      pedGroup.add(im);
    }
  }
  root.add(pedGroup);

  const pedDummy = new THREE.Object3D();
  pedDummy.rotation.order = 'YXZ';

  function update(dt, elapsed, bikePos, onChatter) {
    if (Number.isFinite(elapsed)) {
      foliageUniforms.uTime.value = elapsed;
    }

    const nP = pedestrians.length;
    if (nP === 0 || !pedTorsoIm) return;

    const safeDt = Number.isFinite(dt) ? dt : 0;
    const safeElapsed = Number.isFinite(elapsed) ? elapsed : 0;

    for (let i = 0; i < nP; i++) {
      const p = pedestrians[i];
      p.t += p.speed * p.dir * safeDt;
      if (p.t > 0.94) { p.t = 0.94; p.dir = -1; }
      else if (p.t < 0.06) { p.t = 0.06; p.dir = 1; }
      const s = p.seg;
      const nx = -s.dz, nz = s.dx;
      const px = s.x0 + s.dx * (s.len * p.t) + nx * p.sideOff;
      const pz = s.z0 + s.dz * (s.len * p.t) + nz * p.sideOff;
      const py = terrain.getHeight(px, pz) + (s.bucketKey === 'parkPath' ? 0.18 : 0.36);

      const yaw = Math.atan2(s.dx * p.dir, s.dz * p.dir);
      const cY = Math.cos(yaw);
      const sY = Math.sin(yaw);
      const stride = Math.sin(safeElapsed * 6.0 + p.phase) * 0.42;
      const bob = Math.abs(Math.sin(safeElapsed * 6.0 + p.phase)) * 0.028;
      const hs = p.hScale;

      // Body (torso, head, hair cap)
      pedDummy.position.set(px, py + bob, pz);
      pedDummy.rotation.set(0, yaw, 0);
      pedDummy.scale.set(1, hs, 1);
      pedDummy.updateMatrix();
      pedTorsoIm.setMatrixAt(i, pedDummy.matrix);
      pedHeadIm.setMatrixAt(i, pedDummy.matrix);
      pedHairIm.setMatrixAt(i, pedDummy.matrix);

      // Left & right hip-pivoted legs + locked shoes
      const hipY = py + 0.80 * hs + bob;
      for (let side = 0; side < 2; side++) {
        const sx = side === 0 ? -0.105 : 0.105;
        const swing = side === 0 ? stride : -stride;
        pedDummy.position.set(px + sx * cY, hipY, pz - sx * sY);
        pedDummy.rotation.set(swing, yaw, 0);
        pedDummy.scale.set(1, hs, 1);
        pedDummy.updateMatrix();
        pedLegIm.setMatrixAt(i * 2 + side, pedDummy.matrix);
        pedShoeIm.setMatrixAt(i * 2 + side, pedDummy.matrix);
      }

      // Left & right shoulder-pivoted arms swinging counter to legs
      const shY = py + 1.43 * hs + bob;
      for (let side = 0; side < 2; side++) {
        const sx = side === 0 ? -0.24 : 0.24;
        const swing = side === 0 ? -stride * 0.65 : stride * 0.65;
        pedDummy.position.set(px + sx * cY, shY, pz - sx * sY);
        pedDummy.rotation.set(swing, yaw, side === 0 ? 0.06 : -0.06);
        pedDummy.scale.set(1, hs, 1);
        pedDummy.updateMatrix();
        pedArmIm.setMatrixAt(i * 2 + side, pedDummy.matrix);
      }

      // Ground contact-shadow disc beneath walker
      pedDummy.position.set(px, py + 0.025, pz);
      pedDummy.rotation.set(0, yaw, 0);
      pedDummy.scale.set(1, 1, 1);
      pedDummy.updateMatrix();
      pedShadowIm.setMatrixAt(i, pedDummy.matrix);

      if (bikePos && safeElapsed - p.spokeAt > 24) {
        const dSq = (px - bikePos.x) * (px - bikePos.x) + (pz - bikePos.z) * (pz - bikePos.z);
        if (dSq < 64) {
          p.spokeAt = safeElapsed;
          if (onChatter) onChatter(p.line);
        }
      }
    }

    pedTorsoIm.instanceMatrix.needsUpdate = true;
    pedHeadIm.instanceMatrix.needsUpdate = true;
    pedHairIm.instanceMatrix.needsUpdate = true;
    pedArmIm.instanceMatrix.needsUpdate = true;
    pedLegIm.instanceMatrix.needsUpdate = true;
    pedShoeIm.instanceMatrix.needsUpdate = true;
    pedShadowIm.instanceMatrix.needsUpdate = true;
  }

  // Ensure every InstancedMesh has an accurate bounding sphere & wind-displaced foliage is never frustum-culled
  root.traverse((obj) => {
    if (obj.isInstancedMesh) {
      if (obj.instanceMatrix) obj.instanceMatrix.needsUpdate = true;
      if (obj.instanceColor) obj.instanceColor.needsUpdate = true;
      if (typeof obj.computeBoundingSphere === 'function') obj.computeBoundingSphere();
      if (obj.material && obj.material.alphaTest > 0) {
        obj.frustumCulled = false;
      }
    }
  });

  // Place all instanced pedestrians cleanly on frame 0 (important for static SV captures!)
  update(0, 0, null, null);

  function setSunDirection(dir) {
    if (!dir) return;
    if (dir.isVector3) {
      foliageUniforms.uSunDir.value.copy(dir).normalize();
    } else if (typeof dir.x === 'number' && typeof dir.y === 'number' && typeof dir.z === 'number') {
      foliageUniforms.uSunDir.value.set(dir.x, dir.y, dir.z).normalize();
    }
  }

  return {
    group: root,
    docks: [], // STRICT "NOTHING EXTRA" — zero invented bike share docks!
    marshrutkaPos,
    update,
    setSunDirection,
    setNightFactor(nightFactor) {
      lampHeadMat.emissiveIntensity = 0.1 + nightFactor * 2.5;
    },
  };
}
