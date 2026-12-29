import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

function getShadowResolution(quality) {
  if (quality === 'low') return 1024;
  if (quality === 'high') return 4096;
  return 2048;
}

function getAOTapCount(quality, isSoftwareGL) {
  if (isSoftwareGL || quality === 'low') return 6;
  if (quality === 'high') return 16;
  return 12;
}

/**
 * Screen-Space Horizon / Contact Ambient Occlusion Pass for Three.js r188 WebGLOutput.
 * Runs FIRST in renderer.setEffects([contactAOPass, bloomPass]) so multisampled HDR
 * scene color + depth resolve cleanly before additive bloom and AgX tone mapping.
 */
export class ContactAOPass extends Pass {
  constructor(camera, { quality = 'standard', isSoftwareGL = false } = {}) {
    super();

    this.needsDepthTexture = true;
    this.needsSwap = true;
    this.clear = false;

    this._camera = camera || null;
    this._quality = quality;
    this._isSoftwareGL = Boolean(isSoftwareGL);

    this.uniforms = {
      tDiffuse: { value: null },
      tDepth: { value: null },
      uHasDepth: { value: 0.0 },
      uInvProj: { value: new THREE.Matrix4() },
      uProj: { value: new THREE.Matrix4() },
      uResolution: { value: new THREE.Vector2(1280, 720) },
      uSampleCount: { value: getAOTapCount(quality, isSoftwareGL) },
      uRadius: { value: 0.95 },
      uRangeFalloff: { value: 1.35 },
      uIntensity: { value: 1.42 },
    };

    if (camera) {
      this.setCamera(camera);
    }

    this.material = new THREE.ShaderMaterial({
      name: 'ContactAOShader',
      uniforms: this.uniforms,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform sampler2D tDepth;
        uniform float uHasDepth;
        uniform mat4 uInvProj;
        uniform mat4 uProj;
        uniform vec2 uResolution;
        uniform int uSampleCount;
        uniform float uRadius;
        uniform float uRangeFalloff;
        uniform float uIntensity;

        varying vec2 vUv;

        // Interleaved Gradient Noise (Jorge Jimenez) for clean high-frequency tap rotation
        float ign(vec2 fragCoord) {
          vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
          return fract(magic.z * fract(dot(fragCoord, magic.xy)));
        }

        vec3 viewPosFromDepth(vec2 uv, float rawDepth) {
          vec3 ndc = vec3(uv * 2.0 - 1.0, rawDepth * 2.0 - 1.0);
          vec4 viewH = uInvProj * vec4(ndc, 1.0);
          return viewH.xyz / max(viewH.w, 1e-6);
        }

        void main() {
          vec4 srcColor = texture2D(tDiffuse, vUv);

          if (uHasDepth < 0.5) {
            gl_FragColor = srcColor;
            return;
          }

          float rawDepth = texture2D(tDepth, vUv).r;
          // Skip sky dome & far-plane background
          if (rawDepth >= 0.9999) {
            gl_FragColor = srcColor;
            return;
          }

          vec3 viewPos = viewPosFromDepth(vUv, rawDepth);
          float dist = -viewPos.z;

          // Distance fade: strong close architectural contact, fades cleanly toward 130m
          float distFade = smoothstep(130.0, 22.0, dist);
          if (distFade <= 0.002) {
            gl_FragColor = srcColor;
            return;
          }

          // View-space geometric normal via screen-space derivatives
          vec3 dpdx = dFdx(viewPos);
          vec3 dpdy = dFdy(viewPos);
          vec3 crossN = cross(dpdx, dpdy);
          float nLen2 = dot(crossN, crossN);
          vec3 viewNormal = nLen2 > 1e-12 ? crossN * inversesqrt(nLen2) : vec3(0.0, 0.0, 1.0);
          if (dot(viewNormal, -viewPos) < 0.0) {
            viewNormal = -viewNormal;
          }

          // Attenuate 1px silhouette depth discontinuities so building/tree edges against sky stay halo-free
          float edgeJump = max(abs(dpdx.z), abs(dpdy.z)) / max(dist, 0.25);
          float edgeWeight = 1.0 - smoothstep(0.18, 0.55, edgeJump);

          // Project world-space AO radius (0.95m) into UV radius using current projection matrix
          vec2 uvRadius = vec2(uProj[0][0], uProj[1][1]) * (0.5 * uRadius / max(dist, 0.25));
          float maxUvR = 0.085;
          float maxComp = max(uvRadius.x, uvRadius.y);
          if (maxComp > maxUvR) {
            uvRadius *= (maxUvR / maxComp);
          }

          // Skip sub-pixel footprint at far distances
          vec2 pxRadius = uvRadius * uResolution;
          if (max(pxRadius.x, pxRadius.y) < 1.25) {
            gl_FragColor = srcColor;
            return;
          }

          float angle0 = ign(gl_FragCoord.xy) * 6.28318530718;
          float rJitter = ign(gl_FragCoord.xy + vec2(17.0, 31.0));
          float bias = 0.028 + dist * 0.0022;
          float occ = 0.0;
          float fCount = max(float(uSampleCount), 1.0);

          for (int i = 0; i < 16; i++) {
            if (i >= uSampleCount) break;

            float fi = (float(i) + 0.5 + (rJitter - 0.5) * 0.45) / fCount;
            // Slight near-center bias emphasizes tight curb, wheel, foundation, and eave contact seams
            float r = pow(clamp(fi, 0.02, 1.0), 0.72);
            float theta = angle0 + float(i) * 2.39996322973;

            vec2 sampleUv = vUv + vec2(cos(theta), sin(theta)) * (uvRadius * r);
            if (
              sampleUv.x < 0.001 || sampleUv.x > 0.999 ||
              sampleUv.y < 0.001 || sampleUv.y > 0.999
            ) {
              continue;
            }

            float sampleDepth = texture2D(tDepth, sampleUv).r;
            if (sampleDepth >= 0.9999) continue;

            vec3 samplePos = viewPosFromDepth(sampleUv, sampleDepth);
            vec3 v = samplePos - viewPos;
            float vLen2 = dot(v, v);
            float vLen = sqrt(max(vLen2, 1e-6));

            if (vLen > uRangeFalloff) continue;

            float ndotv = dot(viewNormal, v) / vLen;
            // Require horizon elevation above surface tangent plane to eliminate flat-surface self-AO
            float horiz = clamp((ndotv - 0.14) / 0.86, 0.0, 1.0);
            float nearMask = smoothstep(bias, bias * 2.6, vLen);
            float rangeMask = 1.0 - smoothstep(uRadius * 0.42, uRangeFalloff, vLen);

            occ += horiz * nearMask * rangeMask;
          }

          occ /= fCount;
          float ao = clamp(1.0 - occ * uIntensity * distFade * edgeWeight, 0.24, 1.0);

          // Luminance-aware protection so bright sunlit signage & HDR highlights never look dirty
          float lum = dot(srcColor.rgb, vec3(0.2126, 0.7152, 0.0722));
          float sunProtect = smoothstep(0.68, 2.25, lum);
          float effectiveAo = mix(ao, mix(ao, 1.0, 0.58), sunProtect);

          // Cool-tinted multi-bounce AO approximation (Jimenez GTAO cubic fit)
          // Blends cool sky-bounce shadow tone with subtle local surface bounce so crevices stay lifelike
          vec3 localBounce = clamp(srcColor.rgb, vec3(0.0), vec3(0.60)) * 0.35;
          vec3 bounceTint = clamp(vec3(0.26, 0.34, 0.48) + localBounce, vec3(0.18), vec3(0.72));
          vec3 a = 2.0404 * bounceTint - 0.3324;
          vec3 b = -4.7951 * bounceTint + 0.6417;
          vec3 c = 2.7552 * bounceTint + 0.6903;
          vec3 multiBounceAo = ((effectiveAo * a + b) * effectiveAo + c) * effectiveAo;
          multiBounceAo = clamp(mix(vec3(effectiveAo), multiBounceAo, 0.85), vec3(0.26), vec3(1.0));

          gl_FragColor = vec4(srcColor.rgb * multiBounceAo, srcColor.a);
        }
      `,
    });

    this._fsQuad = new FullScreenQuad(this.material);
  }

  setDepthTexture(depthTexture) {
    this.uniforms.tDepth.value = depthTexture || null;
  }

  setCamera(camera) {
    this._camera = camera || null;
    if (this._camera) {
      this.uniforms.uInvProj.value.copy(this._camera.projectionMatrixInverse);
      this.uniforms.uProj.value.copy(this._camera.projectionMatrix);
    }
  }

  setQuality(quality, isSoftwareGL = this._isSoftwareGL) {
    this._quality = quality;
    this._isSoftwareGL = Boolean(isSoftwareGL);
    this.uniforms.uSampleCount.value = getAOTapCount(this._quality, this._isSoftwareGL);
  }

  setSize(width, height) {
    this.uniforms.uResolution.value.set(Math.max(1, width), Math.max(1, height));
  }

  render(renderer, writeBuffer, readBuffer /*, deltaTime, maskActive */) {
    if (this._camera) {
      this.uniforms.uInvProj.value.copy(this._camera.projectionMatrixInverse);
      this.uniforms.uProj.value.copy(this._camera.projectionMatrix);
    }

    this.uniforms.tDiffuse.value = readBuffer.texture;
    this.uniforms.uHasDepth.value = this.uniforms.tDepth.value ? 1.0 : 0.0;

    if (this.renderToScreen) {
      renderer.setRenderTarget(null);
      this._fsQuad.render(renderer);
    } else {
      renderer.setRenderTarget(writeBuffer);
      if (this.clear) renderer.clear();
      this._fsQuad.render(renderer);
    }
  }

  dispose() {
    this.material.dispose();
  }
}

/**
 * Creates the native Three.js r188 HDR post-processing effect stack:
 * 1. ContactAOPass (FIRST: resolves multisampled HDR + depth into single-sampled targetA)
 * 2. UnrealBloomPass (SECOND: subtle HDR-only threshold > 1.12 sunlit/lamp glow)
 * Note: Do NOT include OutputPass — WebGLRenderer.setEffects() applies AgX & sRGB automatically.
 */
export function createPostEffects(camera, quality = 'standard', isSoftwareGL = false, resolution = null) {
  const width = resolution?.x || (typeof window !== 'undefined' ? window.innerWidth : 1280);
  const height = resolution?.y || (typeof window !== 'undefined' ? window.innerHeight : 720);

  const contactAOPass = new ContactAOPass(camera, { quality, isSoftwareGL });
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(Math.max(1, width), Math.max(1, height)),
    0.16, // subtle HDR-only bloom strength
    0.42, // bloom spread radius
    1.12  // threshold > 1.12 linear HDR so daytime buildings never go foggy/milky
  );
  bloomPass.enabled = !isSoftwareGL && quality !== 'low';

  return {
    effects: [contactAOPass, bloomPass],
    contactAOPass,
    bloomPass,
    setCamera(cam) {
      contactAOPass.setCamera(cam);
    },
    setQuality(q, swGL = isSoftwareGL) {
      contactAOPass.setQuality(q, swGL);
      bloomPass.enabled = !swGL && q !== 'low';
    },
    dispose() {
      contactAOPass.dispose();
      bloomPass.dispose();
    },
  };
}

/**
 * Deterministic seeded night starfield shell (~420 crisp upper-hemisphere stars).
 */
function createNightStarfield(count = 420, radius = 3400) {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);

  let seed = 133742;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const cCool = new THREE.Color('#cfe4ff');
  const cWarm = new THREE.Color('#ffe8c8');
  const cMid = new THREE.Color('#eef4ff');
  const tmpCol = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const phi = rand() * Math.PI * 2;
    // Uniformly distributed on upper cap above horizon (y in [0.08, 0.995])
    const sinElev = 0.08 + Math.pow(rand(), 0.78) * 0.915;
    const cosElev = Math.sqrt(Math.max(0, 1 - sinElev * sinElev));

    positions[i * 3] = Math.cos(phi) * cosElev * radius;
    positions[i * 3 + 1] = sinElev * radius;
    positions[i * 3 + 2] = Math.sin(phi) * cosElev * radius;

    const tint = rand();
    const brightness = 0.55 + Math.pow(rand(), 2.0) * 0.45;
    if (tint < 0.3) tmpCol.copy(cCool);
    else if (tint > 0.78) tmpCol.copy(cWarm);
    else tmpCol.copy(cMid);

    colors[i * 3] = tmpCol.r * brightness;
    colors[i * 3 + 1] = tmpCol.g * brightness;
    colors[i * 3 + 2] = tmpCol.b * brightness;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.PointsMaterial({
    size: 2.1,
    sizeAttenuation: false,
    vertexColors: true,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    fog: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geo, mat);
  points.name = 'night-starfield';
  points.frustumCulled = false;
  points.visible = false;
  return points;
}

/**
 * Physical Rayleigh/Mie Sky with r188 4-Step Volumetric Cumulus Clouds,
 * Dynamic PMREM Sky+Ground IBL, Photographic Outdoor Light Ratios,
 * and Texel-Snapped Shadows for Tskaltubo.
 * Supports 15-minute steps from 5:00 AM (300m) to 11:45 PM (1425m).
 */
export function createSkyAndLighting(scene, quality = 'standard', renderer = null) {
  let currentQuality = quality;
  let shadowRes = getShadowResolution(quality);
  let activeShadowHalfExtent = 78;
  let activeShadowFar = 260;

  // Balanced sky + ground hemisphere fill (PMREM scene.environment supplies physical directional sky IBL)
  const hemiLight = new THREE.HemisphereLight('#9acaff', '#6c6d62', 0.56);
  scene.add(hemiLight);

  // Subtle ambient lift so crevices have genuine photographic contrast while north-facing signage stays legible
  const ambientLight = new THREE.AmbientLight('#f4f7ff', 0.07);
  scene.add(ambientLight);

  // Primary Sun / Moon directional light with tight texel-snapped shadow frustum
  const sunLight = new THREE.DirectionalLight('#fff6e4', 3.95);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(shadowRes, shadowRes);
  sunLight.shadow.camera.near = 12;
  sunLight.shadow.camera.far = activeShadowFar;
  sunLight.shadow.camera.left = -activeShadowHalfExtent;
  sunLight.shadow.camera.right = activeShadowHalfExtent;
  sunLight.shadow.camera.top = activeShadowHalfExtent;
  sunLight.shadow.camera.bottom = -activeShadowHalfExtent;
  sunLight.shadow.bias = -0.00035;
  sunLight.shadow.normalBias = 0.025;
  sunLight.shadow.radius = quality === 'low' ? 1.8 : quality === 'high' ? 2.6 : 2.4;
  sunLight.shadow.camera.updateProjectionMatrix();
  scene.add(sunLight);
  scene.add(sunLight.target);

  // Shadow-free opposing cool sky-bounce fill preserves legibility on north-facing Georgian facades without flattening shadows
  const fillLight = new THREE.DirectionalLight('#c6e0ff', 0.34);
  fillLight.castShadow = false;
  scene.add(fillLight);
  scene.add(fillLight.target);

  // Atmospheric haze dynamically matched to the physical Sky horizon
  const fog = new THREE.FogExp2('#b8d7f4', 0.00028);
  scene.fog = fog;

  // Calibrate Three.js r188 Sky's physical HDR radiance using a LUMINANCE-PRESERVING shoulder curve:
  //  - Preserves vivid June cobalt-azure hue & saturation across all 8 compass azimuths (zero grey W/N/NW washout!)
  //  - Boosts sunlit cumulus direct scatter (uCloudBoost) so white puffs pop crisply against deep blue sky under AgX @ 0.90
  //  - Keeps PMREM bakeSky normalized around ~0.72 avg luminance for punchy sun-to-shadow contrast & crisp sky reflections
  //  - Keeps daytime sky/clouds strictly below adaptive daytime bloom threshold (2.45) while solar disc & night lamps glint cleanly
  function calibrateSkyMaterial(
    skyMesh,
    gain = 0.28,
    knee = 0.95,
    skyCap = 2.25,
    clarity = 0.55,
    cloudBoost = 1.55,
    sunDiscPeak = 4.2
  ) {
    skyMesh.material.uniforms.uSkyGain = { value: gain };
    skyMesh.material.uniforms.uSkyKnee = { value: knee };
    skyMesh.material.uniforms.uSkyCap = { value: skyCap };
    skyMesh.material.uniforms.uSkyClarity = { value: clarity };
    skyMesh.material.uniforms.uCloudBoost = { value: cloudBoost };
    skyMesh.material.uniforms.uSunDiscPeak = { value: sunDiscPeak };
    skyMesh.material.fragmentShader = skyMesh.material.fragmentShader
      .replace(
        'uniform float showSunDisc;',
        'uniform float showSunDisc;\n\t\tuniform float uSkyGain;\n\t\tuniform float uSkyKnee;\n\t\tuniform float uSkyCap;\n\t\tuniform float uSkyClarity;\n\t\tuniform float uCloudBoost;\n\t\tuniform float uSunDiscPeak;'
      )
      .replace(
        'vec3 sundiscColor = ( 760.0 * sundisc ) * min( vSunE * Fex, 80.0 );',
        'vec3 sundiscColor = vec3( 0.0 );\n\t\t\tvec3 calSunDisc = min( ( 18.0 * sundisc ) * min( vSunE * Fex * 0.02, 1.5 ), vec3( uSunDiscPeak ) );\n\t\t\tfloat calCloudOcc = 0.0;'
      )
      .replace(
        'vec3 cloudColor = ( skyAmbientTop * heightBounce + sunColor * scatter ) * dayFactor;',
        'vec3 cloudColor = ( skyAmbientTop * heightBounce + sunColor * scatter * uCloudBoost ) * dayFactor;'
      )
      .replace(
        'texColor = mix( texColor, aerialCloud, alpha );',
        'texColor = mix( texColor, aerialCloud, alpha );\n\t\t\t\t\t\t\t\t\tcalCloudOcc = alpha;'
      )
      .replace(
        'gl_FragColor = vec4( texColor, 1.0 );',
        `vec3 calSky = max( texColor, vec3( 0.0 ) ) * uSkyGain;
        float skyLum = dot( calSky, vec3( 0.2126, 0.7152, 0.0722 ) );
        float k = uSkyKnee;
        float span = max( uSkyCap - k, 0.15 );
        float over = max( skyLum - k, 0.0 );
        float targetLum = skyLum <= k ? skyLum : ( k + span * ( 1.0 - exp( -over / span ) ) );
        vec3 outSky = skyLum > 1e-5 ? calSky * ( targetLum / skyLum ) : calSky;
        // Preserve vivid Caucasian summer cobalt-azure in clear sky without tinting neutral white clouds or night sky
        float blueDom = clamp( ( outSky.b - outSky.r ) * 1.45, 0.0, 1.0 );
        outSky = mix( outSky, outSky * vec3( 0.78, 0.96, 1.24 ), blueDom * uSkyClarity );
        // Add crisp solar disc HDR boost when visible and not occluded by cumulus clouds
        outSky += calSunDisc * showSunDisc * ( 1.0 - calCloudOcc );
        gl_FragColor = vec4( outSky, 1.0 );`
      );
    skyMesh.material.needsUpdate = true;
  }

  // Deterministic cloud-field offset verified across all 8 compass azimuths (N/NE/E/SE/S/SW/W/NW)
  // so every heading shows 58%-93% vivid cobalt blue sky + scattered sculptural white cumulus at elapsed = 0.
  const SKY_TIME_OFFSET = 620.0;

  // Physical Rayleigh/Mie Sky with native Three.js r188 4-step volumetric cumulus clouds
  // NOTE: Never touch deprecated `uniforms.turbidity` in r188!
  const sky = new Sky();
  sky.name = 'sky-dome';
  sky.scale.setScalar(8000);
  sky.frustumCulled = false;
  calibrateSkyMaterial(sky, 0.28, 0.95, 2.25, 0.55, 1.55, 4.2);
  const skyUniforms = sky.material.uniforms;
  skyUniforms.rayleigh.value = 1.45;
  skyUniforms.mieCoefficient.value = 0.0017;
  skyUniforms.mieDirectionalG.value = 0.80;
  skyUniforms.cloudScale.value = 0.00042;
  skyUniforms.cloudSpeed.value = 0.000018;
  skyUniforms.cloudCoverage.value = 0.43;
  skyUniforms.cloudDensity.value = 0.62;
  skyUniforms.cloudElevation.value = 0.54;
  skyUniforms.sunSize.value = 1.15;
  skyUniforms.showSunDisc.value = 1;
  skyUniforms.time.value = SKY_TIME_OFFSET;
  scene.add(sky);

  // Crisp night starfield shell
  const starfield = createNightStarfield(420, 3400);
  scene.add(starfield);

  // Dynamic PMREM Sky + Ground-Bounce IBL (baked offscreen into scene.environment)
  let pmremGenerator = null;
  let skyScene = null;
  let bakeSky = null;
  let groundBounceMat = null;
  let currentEnvRT = null;
  let lastBakedMinutes = -999;

  if (renderer) {
    try {
      pmremGenerator = new THREE.PMREMGenerator(renderer);
      skyScene = new THREE.Scene();

      bakeSky = new Sky();
      bakeSky.scale.setScalar(1000);
      bakeSky.frustumCulled = false;
      bakeSky.renderOrder = -1;
      calibrateSkyMaterial(bakeSky, 0.23, 0.58, 1.30, 0.45, 1.35, 0.0);
      // Hide sun disc in PMREM cubemap to prevent harsh specular firefly pixels on glass & clearcoat cars
      bakeSky.material.uniforms.showSunDisc.value = 0;
      bakeSky.material.uniforms.mieDirectionalG.value = 0.80;
      bakeSky.material.uniforms.cloudScale.value = 0.00042;
      bakeSky.material.uniforms.cloudSpeed.value = 0.000018;
      bakeSky.material.uniforms.cloudDensity.value = 0.62;
      bakeSky.material.uniforms.cloudElevation.value = 0.54;
      bakeSky.material.uniforms.sunSize.value = 1.15;
      bakeSky.material.uniforms.time.value = SKY_TIME_OFFSET;
      skyScene.add(bakeSky);

      // Matte lower-hemisphere warm Georgian stone/asphalt/grass bounce bowl so lower IBL reflects warm ground instead of black
      const groundBounceGeo = new THREE.SphereGeometry(
        500,
        16,
        10,
        0,
        Math.PI * 2,
        Math.PI * 0.48,
        Math.PI * 0.52
      );
      groundBounceMat = new THREE.MeshBasicMaterial({
        color: '#6e7366',
        side: THREE.BackSide,
        toneMapped: false,
      });
      const groundBounceMesh = new THREE.Mesh(groundBounceGeo, groundBounceMat);
      groundBounceMesh.frustumCulled = false;
      groundBounceMesh.renderOrder = 1;
      skyScene.add(groundBounceMesh);
    } catch (err) {
      console.warn('[SkyIBL] Could not initialize PMREM sky scene:', err);
      pmremGenerator = null;
      skyScene = null;
    }
  }

  let currentMinutes = 930; // 3:30 PM sunny Imeretian afternoon
  let nightFactor = 0;
  let boundBloomPass = null;
  const sunDir = new THREE.Vector3(-0.34, 0.86, 0.37).normalize();
  const skySunDir = new THREE.Vector3(-0.34, 0.86, 0.37).normalize();

  // Reusable scratch objects (zero per-frame allocations)
  const _worldUp = new THREE.Vector3(0, 1, 0);
  const _lightRight = new THREE.Vector3();
  const _lightUp = new THREE.Vector3();
  const _anchorVec = new THREE.Vector3();
  const _snappedTarget = new THREE.Vector3();
  const _cDaySun = new THREE.Color('#fff6e4');
  const _cGoldSun = new THREE.Color('#ff9a46');
  const _cMoonSun = new THREE.Color('#8ab0df');
  const _cHemiSkyDay = new THREE.Color('#9acaff');
  const _cHemiSkyGold = new THREE.Color('#efaa72');
  const _cHemiSkyNight = new THREE.Color('#1d2c42');
  const _cHemiGroundDay = new THREE.Color('#6c6d62');
  const _cHemiGroundNight = new THREE.Color('#18201e');
  const _cAmbDay = new THREE.Color('#f4f7ff');
  const _cAmbNight = new THREE.Color('#22324a');
  const _cFillDay = new THREE.Color('#c6e0ff');
  const _cFillNight = new THREE.Color('#304a6e');
  const _cFogDay = new THREE.Color('#b8d7f4');
  const _cFogGold = new THREE.Color('#e6a976');
  const _cFogNight = new THREE.Color('#152030');
  const _cGroundDay = new THREE.Color('#6e7366');
  const _cGroundGold = new THREE.Color('#7c6b58');
  const _cGroundNight = new THREE.Color('#161c1a');
  const _sunCol = new THREE.Color();

  function getTimeLabel(mins) {
    if (mins < 345) return 'First Light';
    if (mins < 435) return 'Sunrise';
    if (mins < 660) return 'Morning';
    if (mins < 840) return 'Midday';
    if (mins < 1020) return 'Afternoon';
    if (mins < 1110) return 'Golden Hour';
    if (mins < 1185) return 'Dusk';
    return 'Night';
  }

  function formatClock(mins) {
    const h24 = Math.floor(mins / 60) % 24;
    const m = mins % 60;
    const suffix = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
  }

  function bakeEnvironment(minutes, daylight, golden, force = false) {
    if (!pmremGenerator || !skyScene || !bakeSky) return;
    if (!force && Math.abs(minutes - lastBakedMinutes) < 15) return;
    lastBakedMinutes = minutes;

    const dstU = bakeSky.material.uniforms;
    dstU.sunPosition.value.copy(skyUniforms.sunPosition.value);
    dstU.rayleigh.value = skyUniforms.rayleigh.value;
    dstU.mieCoefficient.value = skyUniforms.mieCoefficient.value;
    dstU.mieDirectionalG.value = skyUniforms.mieDirectionalG.value;
    dstU.cloudScale.value = skyUniforms.cloudScale.value;
    dstU.cloudSpeed.value = skyUniforms.cloudSpeed.value;
    dstU.cloudCoverage.value = skyUniforms.cloudCoverage.value;
    dstU.cloudDensity.value = skyUniforms.cloudDensity.value;
    dstU.cloudElevation.value = skyUniforms.cloudElevation.value;
    dstU.sunSize.value = skyUniforms.sunSize.value;
    dstU.showSunDisc.value = 0;
    dstU.time.value = skyUniforms.time.value;
    dstU.uSkyGain.value = THREE.MathUtils.lerp(1.4, 0.23, daylight);
    dstU.uSkyClarity.value = THREE.MathUtils.lerp(0.0, 0.45, daylight) * (1.0 - Math.min(1.0, golden) * 0.55);
    dstU.uCloudBoost.value = THREE.MathUtils.lerp(1.0, 1.35, daylight);

    if (groundBounceMat) {
      groundBounceMat.color
        .copy(_cGroundNight)
        .lerp(_cGroundDay, daylight)
        .lerp(_cGroundGold, Math.min(0.45, golden * 0.5));
    }

    try {
      const nextRT = pmremGenerator.fromScene(skyScene, 0.04, 0.1, 10000, { size: 128 });
      scene.environment = nextRT.texture;
      if (currentEnvRT) currentEnvRT.dispose();
      currentEnvRT = nextRT;
    } catch (err) {
      console.warn('[SkyIBL] Sky PMREM bake failed, falling back to RoomEnvironment:', err);
      try {
        const roomEnv = new RoomEnvironment();
        const fallbackRT = pmremGenerator.fromScene(roomEnv, 0.04);
        roomEnv.dispose();
        scene.environment = fallbackRT.texture;
        if (currentEnvRT) currentEnvRT.dispose();
        currentEnvRT = fallbackRT;
      } catch (err2) {
        console.warn('[SkyIBL] RoomEnvironment fallback failed:', err2);
      }
    }
  }

  function syncBloomThreshold() {
    if (!boundBloomPass) return;
    // Keep daytime bloom threshold above sunlit cumulus luminance (~2.25) so daytime roofs/buildings never go milky,
    // while lowering smoothly to 1.12 at night so streetlamps & lit windows glow warmly.
    boundBloomPass.threshold = THREE.MathUtils.lerp(2.45, 1.12, nightFactor);
  }

  function setTimeOfDay(minutes) {
    currentMinutes = minutes;
    const hour = minutes / 60;

    // Authentic Northern-Hemisphere June sun arc for Tskaltubo (42.3°N):
    // Rises East (+X) ~6:00 AM, climbs high South (+Z, ~67°) at 1:00 PM, sets West (-X) ~7:45 PM
    const rawPhase = (hour - 5.75) / 14.0;
    const clampedPhase = THREE.MathUtils.clamp(rawPhase, -0.08, 1.08);
    const elevAngle = Math.sin(THREE.MathUtils.clamp(clampedPhase, 0.02, 0.98) * Math.PI) * 1.17;
    const azim = THREE.MathUtils.lerp(Math.PI * 0.48, -Math.PI * 0.48, clampedPhase);

    // Smooth daylight & golden-hour curves
    const daylight =
      THREE.MathUtils.smoothstep(hour, 5.2, 7.2) *
      (1 - THREE.MathUtils.smoothstep(hour, 18.4, 20.2));
    const golden =
      Math.exp(-Math.pow((hour - 6.5) / 0.95, 2)) +
      Math.exp(-Math.pow((hour - 18.3) / 1.0, 2));
    const goldenWeight = Math.min(1.0, golden);
    nightFactor = THREE.MathUtils.clamp(1 - daylight, 0, 1);

    // True physical solar elevation dips below horizon at night so Sky renders authentic deep night sky
    let physicalElev;
    if (rawPhase >= 0.0 && rawPhase <= 1.0) {
      physicalElev = Math.sin(rawPhase * Math.PI) * 1.17;
    } else if (rawPhase < 0.0) {
      physicalElev = Math.max(-0.22, rawPhase * 1.35);
    } else {
      physicalElev = Math.max(-0.22, -(rawPhase - 1.0) * 1.35);
    }

    skySunDir
      .set(
        Math.sin(azim) * Math.cos(physicalElev),
        Math.sin(physicalElev),
        Math.cos(azim) * Math.cos(physicalElev) * 0.72
      )
      .normalize();

    // Directional light direction: tracks sun during day, elevates cleanly for cool moonlight at night
    if (nightFactor > 0.75) {
      sunDir.set(0.32, 0.64, 0.69).normalize();
    } else {
      sunDir
        .set(
          Math.sin(azim) * Math.cos(elevAngle),
          Math.max(0.10, Math.sin(elevAngle)),
          Math.cos(azim) * Math.cos(elevAngle) * 0.72
        )
        .normalize();
    }

    // Update physical Rayleigh/Mie Sky + 4-step volumetric cloud uniforms (never touching deprecated turbidity!)
    skyUniforms.sunPosition.value.copy(skySunDir);
    skyUniforms.rayleigh.value = THREE.MathUtils.lerp(0.5, 1.45, daylight) + goldenWeight * 1.35;
    skyUniforms.mieCoefficient.value =
      THREE.MathUtils.lerp(0.0016, 0.0017, daylight) + goldenWeight * 0.0085;
    skyUniforms.mieDirectionalG.value = 0.80;
    skyUniforms.cloudCoverage.value = THREE.MathUtils.lerp(0.16, 0.43, daylight);
    skyUniforms.cloudDensity.value = 0.62;
    skyUniforms.cloudElevation.value = 0.54;
    skyUniforms.sunSize.value = 1.15;
    skyUniforms.showSunDisc.value = nightFactor > 0.82 ? 0 : 1;
    skyUniforms.uSkyGain.value = THREE.MathUtils.lerp(2.0, 0.28, daylight);
    skyUniforms.uSkyClarity.value = THREE.MathUtils.lerp(0.0, 0.55, daylight) * (1.0 - goldenWeight * 0.65);
    skyUniforms.uCloudBoost.value = THREE.MathUtils.lerp(1.0, 1.55, daylight);

    // Night starfield visibility
    const starAlpha = THREE.MathUtils.smoothstep(nightFactor, 0.55, 0.98);
    starfield.material.opacity = starAlpha * 0.92;
    starfield.visible = starAlpha > 0.005;

    // Photographic outdoor light ratios calibrated for AgXToneMapping @ exposure 0.90
    _sunCol.copy(_cDaySun).lerp(_cGoldSun, Math.min(0.78, golden));
    if (nightFactor > 0.75) {
      _sunCol.copy(_cMoonSun);
      sunLight.intensity = 0.55;
    } else {
      sunLight.intensity = THREE.MathUtils.lerp(0.65, 3.95, daylight);
    }
    sunLight.color.copy(_sunCol);

    hemiLight.color
      .copy(_cHemiSkyNight)
      .lerp(_cHemiSkyDay, daylight)
      .lerp(_cHemiSkyGold, Math.min(0.65, golden * 0.75));
    hemiLight.groundColor.copy(_cHemiGroundNight).lerp(_cHemiGroundDay, daylight);
    hemiLight.intensity = THREE.MathUtils.lerp(0.24, 0.56, daylight);

    ambientLight.color.copy(_cAmbNight).lerp(_cAmbDay, daylight);
    ambientLight.intensity = THREE.MathUtils.lerp(0.06, 0.07, daylight);

    fillLight.color.copy(_cFillNight).lerp(_cFillDay, daylight);
    fillLight.intensity = THREE.MathUtils.lerp(0.08, 0.34, daylight);

    // Calibrated atmospheric fog matched to Sky's lower horizon
    fog.color
      .copy(_cFogNight)
      .lerp(_cFogDay, daylight)
      .lerp(_cFogGold, Math.min(0.75, golden * 0.8));
    fog.density = THREE.MathUtils.lerp(0.00028, 0.00085, nightFactor);

    // Dynamic PMREM sky+ground IBL intensity & 15-min quantized rebake
    scene.environmentIntensity = THREE.MathUtils.lerp(0.22, 0.68, daylight);
    bakeEnvironment(minutes, daylight, golden, false);
    syncBloomThreshold();

    // Keep shared realism state synchronized for foliage translucency & materials
    if (!scene.userData.realism) {
      scene.userData.realism = {
        sunDir: new THREE.Vector3(),
        sunColor: new THREE.Color(),
        nightFactor: 0,
      };
    }
    scene.userData.realism.sunDir.copy(sunDir);
    scene.userData.realism.sunColor.copy(_sunCol);
    scene.userData.realism.nightFactor = nightFactor;

    return {
      minutes,
      nightFactor,
      clock: formatClock(minutes),
      label: getTimeLabel(minutes),
      sunDir: sunDir.clone(),
      sunColor: _sunCol.clone(),
    };
  }

  function updateAnchor(x, y, z, isAerial = false) {
    // Keep Sky & starfield centered around viewpoint so direction vectors stay precision-stable
    sky.position.set(x, y, z);
    starfield.position.set(x, y, z);

    // Tight shadow frustum in riding/SV (d = 78, far = 260) vs expanded in aerial (d = 150, far = 360)
    const targetHalfExtent = isAerial ? 150 : 78;
    const targetFar = isAerial ? 360 : 260;
    if (targetHalfExtent !== activeShadowHalfExtent || targetFar !== activeShadowFar) {
      activeShadowHalfExtent = targetHalfExtent;
      activeShadowFar = targetFar;
      const sc = sunLight.shadow.camera;
      sc.left = -activeShadowHalfExtent;
      sc.right = activeShadowHalfExtent;
      sc.top = activeShadowHalfExtent;
      sc.bottom = -activeShadowHalfExtent;
      sc.near = 12;
      sc.far = activeShadowFar;
      sc.updateProjectionMatrix();
    }

    // Texel-snap shadow target in light-view space so shadow edges never shimmer while biking
    _lightRight.crossVectors(_worldUp, sunDir);
    if (_lightRight.lengthSq() < 1e-6) {
      _lightRight.set(1, 0, 0);
    } else {
      _lightRight.normalize();
    }
    _lightUp.crossVectors(sunDir, _lightRight).normalize();

    const texelSize = (2 * activeShadowHalfExtent) / shadowRes;
    _anchorVec.set(x, y, z);
    const lx = _anchorVec.dot(_lightRight);
    const ly = _anchorVec.dot(_lightUp);
    const lz = _anchorVec.dot(sunDir);

    const snappedLx = Math.floor(lx / texelSize) * texelSize;
    const snappedLy = Math.floor(ly / texelSize) * texelSize;
    const snappedLz = Math.floor(lz / texelSize) * texelSize;

    _snappedTarget
      .set(0, 0, 0)
      .addScaledVector(_lightRight, snappedLx)
      .addScaledVector(_lightUp, snappedLy)
      .addScaledVector(sunDir, snappedLz);

    const sunDist = isAerial ? 175 : 125;
    sunLight.target.position.copy(_snappedTarget);
    sunLight.position.copy(_snappedTarget).addScaledVector(sunDir, sunDist);
    sunLight.target.updateMatrixWorld();

    // Anchor opposing sky-bounce fill opposite the sun's horizontal azimuth
    fillLight.position.set(x - sunDir.x * 150, y + 95, z - sunDir.z * 150);
    fillLight.target.position.set(x, y, z);
    fillLight.target.updateMatrixWorld();
  }

  function update(dt, elapsed) {
    if (Number.isFinite(elapsed)) {
      skyUniforms.time.value = SKY_TIME_OFFSET + elapsed;
    } else if (Number.isFinite(dt)) {
      skyUniforms.time.value += dt;
    }
  }

  function createBoundPostEffects(camera, q = currentQuality, isSoftwareGL = false, resolution = null) {
    const fx = createPostEffects(camera, q, isSoftwareGL, resolution);
    boundBloomPass = fx.bloomPass || null;
    syncBloomThreshold();
    return fx;
  }

  function setQuality(q) {
    currentQuality = q || 'standard';
    const nextRes = getShadowResolution(currentQuality);
    if (nextRes !== shadowRes) {
      shadowRes = nextRes;
      sunLight.shadow.mapSize.set(shadowRes, shadowRes);
      if (sunLight.shadow.map) {
        sunLight.shadow.map.dispose();
        sunLight.shadow.map = null;
      }
    }
    sunLight.shadow.radius = currentQuality === 'low' ? 1.8 : currentQuality === 'high' ? 2.6 : 2.4;
    sunLight.shadow.needsUpdate = true;
  }

  const initialInfo = setTimeOfDay(currentMinutes);

  return {
    sunLight,
    hemiLight,
    ambientLight,
    fillLight,
    fog,
    sky,
    sunDir,
    setTimeOfDay,
    updateAnchor,
    update,
    setQuality,
    getNightFactor: () => nightFactor,
    getCurrentMinutes: () => currentMinutes,
    initialInfo,
    createPostEffects: createBoundPostEffects,
  };
}
