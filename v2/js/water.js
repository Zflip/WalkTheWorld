/**
 * WalkTheWorld V2 — Pixel-Exact Wind-Driven 3D Water System
 *
 * Uses the live OpenFreeMap 1024x1024 Semantic Vector Texture (`R` = Water, `B` = Road/Bridge)
 * directly in a custom Three.js GLSL shader:
 *   - Down-to-the-pixel water/land separation (oceans, lakes, canals & tiny creeks in ~60 ms!)
 *   - Live worldwide wind speed & direction from Open-Meteo driving realistic downwind wave motion
 *   - Fresnel sky reflections, real sun specular sparkle, depth tint & animated shoreline foam
 *   - Smooth planetary ocean transition when scaled up to giant/orbital view
 */

import * as THREE from 'three';

const WATER_VERT = `
  uniform float uTime;
  uniform vec2 uWindDir;
  uniform float uWaveAmp;
  varying vec3 vWorldPos;
  varying float vWaveH;

  float waveOctave(vec2 p, vec2 dir, float freq, float speed, float t) {
    return sin(dot(p, dir) * freq + t * speed);
  }

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vec2 p = wp.xz;
    vec2 wd = normalize(uWindDir + vec2(0.0001));
    vec2 wd2 = normalize(vec2(wd.x * 0.88 - wd.y * 0.47, wd.x * 0.47 + wd.y * 0.88));
    vec2 wd3 = normalize(vec2(wd.x * 0.85 + wd.y * 0.52, -wd.x * 0.52 + wd.y * 0.85));

    float h =
      waveOctave(p, wd,  0.14, 1.9, uTime) * 0.55 +
      waveOctave(p, wd2, 0.31, 2.7, uTime) * 0.30 +
      waveOctave(p, wd3, 0.68, 3.8, uTime) * 0.15;

    wp.y += h * uWaveAmp;
    vWorldPos = wp.xyz;
    vWaveH = h;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const WATER_FRAG = `
  uniform sampler2D uSemanticTex;
  uniform float uHasMapData;
  uniform float uOriginLatDeg;
  uniform float uOriginLonDeg;
  uniform vec4 uMercBounds; // (xMin, xMax, yMin, yMax)
  uniform float uTime;
  uniform vec2 uWindDir;
  uniform float uWindStrength;
  uniform vec3 uSunDir;
  uniform float uSunElev;
  uniform vec3 uCamPos;
  uniform vec2 uMeshCenter;
  uniform float uHalfSize;
  uniform float uScaleFade;
  varying vec3 vWorldPos;
  varying float vWaveH;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    if (uHasMapData < 0.5) discard;

    // Convert local Three.js (+X East, +Z South) -> exact WebMercator UV into the 1024x1024 Vector Semantic Atlas!
    float cosLat = max(0.15, cos(radians(uOriginLatDeg)));
    float latDeg = clamp(uOriginLatDeg - vWorldPos.z / 111320.0, -85.0, 85.0);
    float lonDeg = uOriginLonDeg + vWorldPos.x / (111320.0 * cosLat);

    float mx = (lonDeg + 180.0) / 360.0;
    float latRad = radians(latDeg);
    float my = (1.0 - log(tan(latRad) + 1.0 / cos(latRad)) / 3.14159265359) * 0.5;

    float u = (mx - uMercBounds.x) / max(1e-7, uMercBounds.y - uMercBounds.x);
    float v = (my - uMercBounds.z) / max(1e-7, uMercBounds.w - uMercBounds.z);
    if (u <= 0.004 || u >= 0.996 || v <= 0.004 || v >= 0.996) discard;

    vec4 sem = texture2D(uSemanticTex, vec2(u, v));
    float waterMask = sem.r;
    if (waterMask < 0.34) discard;

    // Smooth pixel-accurate shoreline mask + animated whitecap shoreline foam right along the exact bank!
    float edgeAlpha = smoothstep(0.34, 0.56, waterMask);
    vec2 wd = normalize(uWindDir + vec2(0.0001));
    vec2 flowUv = vWorldPos.xz * 0.16 - wd * (uTime * (0.45 + uWindStrength * 0.55));
    vec2 flowUv2 = vWorldPos.xz * 0.34 - wd * (uTime * (0.85 + uWindStrength * 0.70)) + vec2(17.3, 9.1);

    float n1 = vnoise(flowUv);
    float n2 = vnoise(flowUv2);
    float n3 = vnoise(vWorldPos.xz * 0.82 - wd * (uTime * 1.35));
    float ripple = n1 * 0.50 + n2 * 0.32 + n3 * 0.18;

    // Perturbed water surface normal for crisp Fresnel reflections & sparkling sun glints
    float nx = (vnoise(flowUv + vec2(0.16, 0.0)) - n1) * (0.75 + uWindStrength * 0.95) + (n3 - 0.5) * 0.28;
    float nz = (vnoise(flowUv + vec2(0.0, 0.16)) - n1) * (0.75 + uWindStrength * 0.95) + (n2 - 0.5) * 0.28;
    vec3 N = normalize(vec3(nx, 1.0, nz));

    vec3 V = normalize(uCamPos - vWorldPos);
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.2);

    float dayT = smoothstep(-0.08, 0.28, uSunElev);
    float sunsetT = smoothstep(-0.10, 0.02, uSunElev) * (1.0 - smoothstep(0.05, 0.24, uSunElev));
    float twilightT = smoothstep(-0.22, -0.02, uSunElev);

    vec3 deepNight  = vec3(0.012, 0.026, 0.056);
    vec3 deepDay    = vec3(0.022, 0.18, 0.31);
    vec3 shalNight  = vec3(0.020, 0.048, 0.088);
    vec3 shalDay    = vec3(0.065, 0.43, 0.51);
    vec3 skyNight   = vec3(0.032, 0.058, 0.12);
    vec3 skyDay     = vec3(0.45, 0.72, 0.96);

    vec3 deepCol    = mix(deepNight, deepDay, dayT);
    vec3 shallowCol = mix(shalNight, shalDay, dayT);
    vec3 skyRefl    = mix(skyNight, skyDay, dayT);
    skyRefl = mix(skyRefl, vec3(0.68, 0.32, 0.18), sunsetT * 0.68);

    float shoreBand = 1.0 - smoothstep(0.40, 0.88, waterMask);
    vec3 col = mix(deepCol, shallowCol, shoreBand * 0.68 + ripple * 0.14);
    col = mix(col, skyRefl, clamp(fresnel * 0.72 + 0.14 + sunsetT * 0.08, 0.0, 0.88));

    // Real Sun specular glitter across moving waves (warm orange at sunset, crisp gold at day!)
    vec3 L = normalize(uSunDir);
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), 96.0) * smoothstep(-0.02, 0.10, uSunElev);
    vec3 specCol = mix(vec3(1.0, 0.54, 0.22), vec3(1.0, 0.94, 0.80), dayT);
    col += specCol * spec * 1.35;

    // Animated shoreline lapping foam + wind-blown whitecaps (properly dimmed at dusk/night!)
    float foamLit = mix(0.18, 0.96, max(dayT, twilightT * 0.38));
    vec3 foamCol = mix(vec3(0.92, 0.97, 1.0), vec3(1.0, 0.78, 0.62), sunsetT * 0.65) * foamLit;
    float foamWave = sin(vWorldPos.x * 0.45 + vWorldPos.z * 0.45 - uTime * 2.4 + ripple * 4.0) * 0.5 + 0.5;
    float shoreFoam = shoreBand * smoothstep(0.42, 0.82, foamWave * 0.65 + ripple * 0.55) * 0.72;
    float whitecap = smoothstep(0.76, 0.94, ripple + vWaveH * 0.18) * clamp(uWindStrength, 0.0, 1.0) * 0.42;
    col = mix(col, foamCol, clamp(shoreFoam + whitecap, 0.0, 0.85));

    // Silky smooth radial edge fade + semantic atlas fade -> ZERO visible rectangular mesh edges!
    float boxEdge = min(min(u, 1.0 - u), min(v, 1.0 - v));
    float boxFade = smoothstep(0.008, 0.09, boxEdge);
    float radDist = length(vWorldPos.xz - uMeshCenter) / max(1.0, uHalfSize);
    float radFade = 1.0 - smoothstep(0.68, 0.99, radDist);
    float alpha = edgeAlpha * boxFade * radFade * uScaleFade * mix(0.92, 0.98, fresnel);

    gl_FragColor = vec4(col, alpha);
  }
`;

export class WaterSystem {
  constructor(engine, mapData) {
    this.engine = engine;
    this.mapData = mapData;

    this.windSpeedMs = 4.5;
    this.windDirRad = 0.8; // Radians clockwise from North (blowing toward)
    this.localWaterY = 0.0;
    this.hasWaterLevel = false;
    this._time = 0;

    // Wide 6.4 km silky-smooth local 3D water mesh (matches 5x5 Z14 atlas with radial edge fade!)
    this.halfSize = 3200;
    const geo = new THREE.PlaneGeometry(this.halfSize * 2, this.halfSize * 2, 160, 160);
    geo.rotateX(-Math.PI / 2);

    this.mat = new THREE.ShaderMaterial({
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      uniforms: {
        uSemanticTex: { value: mapData.semanticTexture },
        uHasMapData: { value: 0.0 },
        uOriginLatDeg: { value: engine.originLat },
        uOriginLonDeg: { value: engine.originLon },
        uMercBounds: { value: new THREE.Vector4(0, 1, 0, 1) },
        uTime: { value: 0 },
        uWindDir: { value: new THREE.Vector2(0.7, 0.7) },
        uWindStrength: { value: 0.35 },
        uWaveAmp: { value: 0.14 },
        uSunDir: { value: new THREE.Vector3(0.4, 0.7, -0.5) },
        uSunElev: { value: 0.6 },
        uCamPos: { value: new THREE.Vector3() },
        uMeshCenter: { value: new THREE.Vector2(0, 0) },
        uHalfSize: { value: this.halfSize },
        uScaleFade: { value: 1.0 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
    });

    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.engine.scene.add(this.mesh);
  }

  setWind(speedKmh, fromDeg) {
    this.windSpeedMs = Math.max(0.5, (Number(speedKmh) || 12) / 3.6);
    // Meteorological wind direction is "blowing FROM"; waves travel downwind (+180 deg)!
    const towardDeg = ((Number(fromDeg) || 240) + 180) % 360;
    this.windDirRad = (towardDeg * Math.PI) / 180;
  }

  /**
   * Calibrate local water surface Y from 3D Tiles when player stands near or over water.
   */
  calibrateWaterElevation(groundY, surfaceInfo) {
    if (!Number.isFinite(groundY)) return;
    if (surfaceInfo?.isWater) {
      if (!this.hasWaterLevel) {
        this.localWaterY = groundY + 0.12;
        this.hasWaterLevel = true;
      } else {
        this.localWaterY = THREE.MathUtils.lerp(this.localWaterY, groundY + 0.12, 0.12);
      }
    } else if (!this.hasWaterLevel) {
      // Initial conservative baseline slightly below coastal ground until water pixel sampled
      this.localWaterY = groundY - 0.55;
    }
  }

  resetWaterLevel() {
    this.hasWaterLevel = false;
  }

  update(dt, playerLocalPos, playerScale = 1.0) {
    this._time += Math.min(dt, 0.05);

    // Smoothly fade local water out between 70x and 130x scale (zero abrupt popping!)
    const scaleFade = 1.0 - THREE.MathUtils.smoothstep(playerScale, 70, 130);
    const showLocal = this.mapData.bounds.ready && scaleFade > 0.01;
    this.mesh.visible = showLocal;
    if (!showLocal) return;

    // Snap plane center to 40 m grid increments so waves never swim/jitter when walking!
    const snap = 40;
    const cx = Math.round(playerLocalPos.x / snap) * snap;
    const cz = Math.round(playerLocalPos.z / snap) * snap;
    this.mesh.position.set(cx, this.localWaterY, cz);

    const mb = this.mapData.mercBounds;
    const u = this.mat.uniforms;
    u.uHasMapData.value = 1.0;
    u.uOriginLatDeg.value = this.engine.originLat;
    u.uOriginLonDeg.value = this.engine.originLon;
    u.uMercBounds.value.set(mb.xMin, mb.xMax, mb.yMin, mb.yMax);
    u.uTime.value = this._time;
    // In Three.js (+X East, +Z South): sin(az) = East, -cos(az) = South!
    u.uWindDir.value.set(Math.sin(this.windDirRad), -Math.cos(this.windDirRad));
    const windNorm = THREE.MathUtils.clamp(this.windSpeedMs / 16.0, 0.08, 1.0);
    u.uWindStrength.value = windNorm;
    u.uWaveAmp.value = THREE.MathUtils.clamp(0.06 + windNorm * 0.26, 0.05, 0.36);
    u.uSunDir.value.copy(this.engine.getSunDirLocal());
    u.uSunElev.value = this.engine.getSunElevRad();
    u.uCamPos.value.copy(this.engine.camera.position);
    u.uMeshCenter.value.set(cx, cz);
    u.uScaleFade.value = scaleFade;
  }
}
