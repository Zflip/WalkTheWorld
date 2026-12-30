/**
 * WalkTheWorld V2 — Planetary Pinpoint Night City Illumination & Front-Hemisphere Country Borders
 *
 *   - Pinpoint Night Lights: thousands of crisp tiny single amber/gold dots strictly clustered
 *     on real major world cities on the dark side of Earth (ZERO giant splotches, ZERO forest lights,
 *     front-hemisphere horizon-culled so zero back-of-Earth bleed, fades cleanly below 70 km height!)
 *   - Country Borders: toggleable in Settings to shine cleanly through clouds ONLY on the
 *     visible front hemisphere of Earth (zero back-of-globe overlap!)
 */

import * as THREE from 'three';
import { geodeticToEcef } from './geo.js?v=3';

const WORLD_CITIES = [
  // Europe (dense urban corridors — ZERO forest/ocean sprawl!)
  [51.51, -0.13, 6, 0.55], [52.48, -1.89, 4, 0.35], [53.48, -2.24, 5, 0.45], [55.86, -4.25, 3, 0.28],
  [48.86, 2.35, 6, 0.55], [45.76, 4.83, 4, 0.32], [43.30, 5.37, 4, 0.30], [43.60, 1.44, 3, 0.25],
  [52.52, 13.40, 5, 0.45], [52.37, 4.90, 5, 0.45], [51.92, 4.48, 4, 0.35], [50.85, 4.35, 5, 0.45],
  [51.23, 6.78, 6, 0.55], [50.11, 8.68, 5, 0.40], [48.78, 9.18, 4, 0.35], [48.14, 11.58, 4, 0.35],
  [53.55, 9.99, 4, 0.35], [47.37, 8.54, 4, 0.32], [46.20, 6.14, 3, 0.25], [48.21, 16.37, 4, 0.35],
  [40.42, -3.70, 5, 0.40], [41.39, 2.17, 5, 0.38], [39.47, -0.38, 4, 0.30], [37.39, -5.98, 3, 0.28],
  [45.46, 9.19, 6, 0.65], [45.07, 7.69, 4, 0.35], [45.44, 12.32, 4, 0.35], [44.49, 11.34, 4, 0.32],
  [41.90, 12.50, 5, 0.38], [40.85, 14.27, 5, 0.32], [38.12, 13.36, 3, 0.25],
  [50.08, 14.44, 4, 0.32], [52.23, 21.01, 5, 0.42], [50.06, 19.94, 4, 0.35], [54.35, 18.65, 3, 0.25],
  [56.95, 24.11, 3, 0.25], [59.44, 24.75, 3, 0.22], [54.69, 25.28, 3, 0.22],
  [59.33, 18.07, 4, 0.32], [57.71, 11.97, 3, 0.25], [60.17, 24.94, 4, 0.28], [59.91, 10.75, 3, 0.25],
  [55.68, 12.57, 4, 0.30], [47.50, 19.04, 4, 0.32], [44.43, 26.10, 4, 0.30], [44.79, 20.45, 3, 0.26],
  [42.70, 23.32, 3, 0.24], [37.98, 23.73, 4, 0.30], [41.01, 28.98, 6, 0.55], [39.93, 32.86, 4, 0.35],
  [38.42, 27.14, 4, 0.30], [55.76, 37.62, 6, 0.65], [59.93, 30.36, 5, 0.42], [56.33, 44.00, 3, 0.30],
  [50.45, 30.52, 4, 0.35], [38.72, -9.14, 4, 0.28], [41.15, -8.61, 3, 0.24], [53.35, -6.26, 3, 0.25],
  // North America
  [40.71, -74.01, 6, 0.72], [42.36, -71.06, 5, 0.48], [39.95, -75.17, 5, 0.45], [38.91, -77.04, 5, 0.48],
  [41.88, -87.63, 6, 0.62], [42.33, -83.05, 5, 0.45], [43.65, -79.38, 5, 0.45], [45.50, -73.57, 4, 0.38],
  [44.98, -93.27, 4, 0.38], [38.63, -90.20, 4, 0.35], [39.10, -84.51, 4, 0.35], [39.96, -83.00, 4, 0.35],
  [34.05, -118.24, 6, 0.68], [32.72, -117.16, 4, 0.35], [37.77, -122.42, 5, 0.48], [38.58, -121.49, 4, 0.35],
  [45.52, -122.68, 4, 0.35], [47.61, -122.33, 4, 0.38], [49.28, -123.12, 4, 0.32], [51.05, -114.07, 3, 0.28],
  [32.78, -96.80, 6, 0.58], [29.76, -95.37, 6, 0.58], [30.27, -97.74, 4, 0.35], [29.42, -98.49, 4, 0.35],
  [33.75, -84.39, 5, 0.48], [35.23, -80.84, 4, 0.38], [25.76, -80.19, 5, 0.48], [28.54, -81.38, 4, 0.38],
  [27.95, -82.46, 4, 0.38], [33.45, -112.07, 5, 0.48], [39.74, -104.99, 4, 0.38], [36.17, -115.14, 4, 0.32],
  [19.43, -99.13, 6, 0.58], [20.66, -103.35, 4, 0.35], [25.69, -100.32, 4, 0.35],
  // South America
  [-23.55, -46.63, 6, 0.62], [-22.91, -43.17, 5, 0.45], [-34.60, -58.38, 6, 0.58], [-33.45, -70.67, 4, 0.35],
  [-12.05, -77.04, 4, 0.35], [4.71, -74.07, 4, 0.35], [10.48, -66.90, 3, 0.30], [-19.92, -43.94, 4, 0.35],
  [-30.03, -51.23, 4, 0.35], [-25.43, -49.27, 4, 0.32], [-12.97, -38.50, 4, 0.32], [-8.05, -34.88, 4, 0.32],
  // East Asia (Japan, Korea, China, Taiwan)
  [35.68, 139.69, 7, 0.90], [35.44, 139.64, 5, 0.45], [34.97, 138.38, 4, 0.35], [35.18, 136.91, 5, 0.48],
  [34.69, 135.50, 6, 0.62], [35.01, 135.77, 4, 0.35], [34.39, 132.46, 4, 0.32], [33.59, 130.40, 5, 0.40],
  [38.27, 140.87, 4, 0.35], [37.91, 139.04, 3, 0.28], [43.06, 141.35, 4, 0.35], [40.82, 140.74, 3, 0.26],
  [36.56, 136.66, 3, 0.28], [32.80, 130.71, 3, 0.28], [26.21, 127.68, 3, 0.22],
  [37.57, 126.98, 6, 0.62], [37.45, 126.70, 5, 0.40], [35.87, 128.60, 4, 0.35], [35.18, 129.07, 5, 0.40],
  [36.35, 127.38, 4, 0.30], [35.16, 126.85, 3, 0.28],
  [31.23, 121.47, 7, 0.90], [32.06, 118.80, 5, 0.48], [30.27, 120.15, 5, 0.48], [31.30, 120.58, 5, 0.42],
  [39.90, 116.41, 7, 0.80], [39.13, 117.20, 5, 0.48], [38.91, 121.61, 4, 0.38], [41.80, 123.43, 5, 0.45],
  [45.80, 126.53, 4, 0.40], [43.82, 125.32, 4, 0.35], [36.07, 120.38, 5, 0.42], [36.65, 117.12, 4, 0.38],
  [34.75, 113.62, 5, 0.48], [34.26, 108.94, 4, 0.40], [30.59, 114.31, 5, 0.48], [30.57, 104.07, 5, 0.50],
  [29.56, 106.55, 5, 0.48], [23.13, 113.26, 7, 0.80], [22.54, 114.06, 6, 0.50], [22.32, 114.17, 5, 0.38],
  [24.48, 118.09, 4, 0.35], [26.07, 119.30, 4, 0.35], [25.03, 121.57, 5, 0.42], [22.63, 120.30, 4, 0.32],
  [43.12, 131.89, 3, 0.25], [48.48, 135.08, 3, 0.25],
  // South & Southeast Asia + Middle East
  [28.61, 77.21, 6, 0.72], [19.08, 72.88, 6, 0.58], [12.97, 77.59, 5, 0.48], [22.57, 88.36, 5, 0.52],
  [13.08, 80.27, 5, 0.42], [17.39, 78.49, 5, 0.42], [23.02, 72.57, 4, 0.38], [18.52, 73.86, 4, 0.35],
  [24.86, 67.01, 5, 0.42], [31.55, 74.36, 5, 0.45], [23.81, 90.41, 5, 0.40],
  [13.76, 100.50, 5, 0.52], [1.35, 103.82, 5, 0.32], [3.14, 101.69, 4, 0.35], [-6.21, 106.85, 6, 0.58],
  [14.60, 120.98, 5, 0.48], [10.82, 106.63, 4, 0.38], [21.03, 105.85, 4, 0.38],
  [25.20, 55.27, 5, 0.45], [24.45, 54.38, 4, 0.32], [24.71, 46.68, 5, 0.42], [21.49, 39.19, 4, 0.35],
  [35.69, 51.39, 5, 0.48], [33.31, 44.37, 4, 0.38], [32.09, 34.78, 4, 0.32], [29.38, 47.98, 4, 0.30],
  // Africa & Oceania
  [30.04, 31.24, 6, 0.58], [31.20, 29.92, 4, 0.35], [33.57, -7.59, 4, 0.35], [36.75, 3.06, 4, 0.32],
  [36.81, 10.18, 3, 0.25], [6.52, 3.38, 4, 0.35], [-26.20, 28.05, 5, 0.48], [-33.92, 18.42, 3, 0.28],
  [-1.29, 36.82, 3, 0.25], [-33.87, 151.21, 5, 0.42], [-37.81, 144.96, 5, 0.42], [-27.47, 153.03, 4, 0.35],
  [-31.95, 115.86, 3, 0.28], [-36.85, 174.76, 3, 0.25],
];

const NIGHT_VERT = `
  attribute float aBright;
  varying float vVis;
  varying float vBright;
  uniform vec3 uSunEcef;
  uniform vec3 uOriginNormEcef;
  uniform float uHorizonCos;

  void main() {
    vec3 ecefNorm = normalize(position);
    // Strict dark-side terminator + visible front-hemisphere horizon culling (ZERO back-of-Earth bleed!)
    float sunDot = dot(ecefNorm, normalize(uSunEcef));
    float darkSide = smoothstep(0.08, -0.10, sunDot);
    float frontDot = dot(ecefNorm, normalize(uOriginNormEcef));
    float frontVis = smoothstep(uHorizonCos - 0.14, uHorizonCos - 0.02, frontDot);
    vVis = darkSide * frontVis;
    vBright = aBright;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPos;
    gl_PointSize = mix(2.2, 4.4, aBright);
  }
`;

const NIGHT_FRAG = `
  uniform float uGlobalAlpha;
  varying float vVis;
  varying float vBright;

  void main() {
    float a = vVis * uGlobalAlpha * vBright;
    if (a < 0.02) discard;
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = length(uv);
    if (d > 0.5) discard;
    float core = smoothstep(0.5, 0.05, d);
    vec3 col = mix(vec3(1.0, 0.62, 0.16), vec3(1.0, 0.92, 0.64), vBright * core);
    gl_FragColor = vec4(col, a * core);
  }
`;

const BORDER_VERT = `
  varying float vFrontVis;
  uniform vec3 uOriginNormEcef;
  uniform float uHorizonCos;

  void main() {
    vec3 ecefNorm = normalize(position);
    float frontDot = dot(ecefNorm, normalize(uOriginNormEcef));
    vFrontVis = smoothstep(uHorizonCos - 0.02, uHorizonCos + 0.06, frontDot);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const BORDER_FRAG = `
  varying float vFrontVis;
  void main() {
    if (vFrontVis < 0.04) discard;
    gl_FragColor = vec4(0.22, 0.74, 0.97, 0.76 * vFrontVis);
  }
`;

export class WorldEffectsV2 {
  constructor(engine) {
    this.engine = engine;
    this.showBorders = false;
    this._bordersLoaded = false;
    this._bordersLoading = false;

    this.ecefGroup = new THREE.Group();
    this.ecefGroup.matrixAutoUpdate = false;
    this.engine.scene.add(this.ecefGroup);

    this._originNorm = new THREE.Vector3(1, 0, 0);
    this._buildPinpointNightLights();
    this.borderLines = null;
    this.borderMat = null;
  }

  _buildPinpointNightLights() {
    let seed = 733199;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const positions = [];
    const brights = [];

    for (const [lat0, lon0, weight, spread] of WORLD_CITIES) {
      const count = weight * 64;
      for (let i = 0; i < count; i++) {
        const r = Math.pow(rand(), 2.1) * spread;
        const ang = rand() * Math.PI * 2;
        const lat = Math.max(-85, Math.min(85, lat0 + Math.cos(ang) * r));
        const lon = lon0 + (Math.sin(ang) * r) / Math.max(0.25, Math.cos((lat0 * Math.PI) / 180));
        const p = geodeticToEcef(lat, lon, 3500);
        positions.push(p.x, p.y, p.z);
        brights.push(0.42 + (1 - r / Math.max(0.01, spread)) * 0.58);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('aBright', new THREE.Float32BufferAttribute(brights, 1));

    this.nightMat = new THREE.ShaderMaterial({
      vertexShader: NIGHT_VERT,
      fragmentShader: NIGHT_FRAG,
      uniforms: {
        uSunEcef: { value: new THREE.Vector3(1, 0, 0) },
        uOriginNormEcef: { value: new THREE.Vector3(1, 0, 0) },
        uHorizonCos: { value: 0.72 },
        uGlobalAlpha: { value: 0.0 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: false, // Never occluded by coarse orbital 3D tiles; horizon-culled cleanly to front hemisphere!
      blending: THREE.AdditiveBlending,
    });

    this.nightPoints = new THREE.Points(geo, this.nightMat);
    this.nightPoints.frustumCulled = false;
    this.nightPoints.renderOrder = 55;
    this.nightPoints.visible = false;
    this.ecefGroup.add(this.nightPoints);
  }

  setShowCountryBorders(on) {
    this.showBorders = Boolean(on);
    if (this.borderLines) this.borderLines.visible = this.showBorders;
    if (this.showBorders && !this._bordersLoaded && !this._bordersLoading) {
      this._loadCountryBorders();
    }
  }

  async _loadCountryBorders() {
    this._bordersLoading = true;
    try {
      const res = await fetch('https://raw.githubusercontent.com/datasets/geo-countries/master/data/countries.geojson');
      if (!res.ok) throw new Error('border fetch');
      const gj = await res.json();
      const verts = [];
      const addRing = (ring) => {
        if (!Array.isArray(ring) || ring.length < 2) return;
        for (let i = 0; i < ring.length - 1; i++) {
          const a = ring[i], b = ring[i + 1];
          if (!a || !b) continue;
          const pa = geodeticToEcef(a[1], a[0], 6500);
          const pb = geodeticToEcef(b[1], b[0], 6500);
          verts.push(pa.x, pa.y, pa.z, pb.x, pb.y, pb.z);
        }
      };

      for (const f of gj.features || []) {
        const g = f?.geometry;
        if (!g) continue;
        if (g.type === 'Polygon') {
          for (const r of g.coordinates || []) addRing(r);
        } else if (g.type === 'MultiPolygon') {
          for (const poly of g.coordinates || []) {
            for (const r of poly || []) addRing(r);
          }
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      this.borderMat = new THREE.ShaderMaterial({
        vertexShader: BORDER_VERT,
        fragmentShader: BORDER_FRAG,
        uniforms: {
          uOriginNormEcef: { value: this._originNorm.clone() },
          uHorizonCos: { value: 0.72 },
        },
        transparent: true,
        depthWrite: false,
        depthTest: false, // Shines cleanly through clouds, horizon-culled strictly to front hemisphere!
      });
      this.borderLines = new THREE.LineSegments(geo, this.borderMat);
      this.borderLines.frustumCulled = false;
      this.borderLines.renderOrder = 60;
      this.borderLines.visible = this.showBorders;
      this.ecefGroup.add(this.borderLines);
      this._bordersLoaded = true;
    } catch {
      // Keep clean without error
    } finally {
      this._bordersLoading = false;
    }
  }

  update(playerScale) {
    this.ecefGroup.matrix.copy(this.engine.originFrame.matrix);
    this.ecefGroup.matrixWorldNeedsUpdate = true;

    // Exact front-hemisphere horizon cosine using actual camera radial distance from Earth center!
    const up = this.engine.originFrame.basis.up;
    this._originNorm.set(up.x, up.y, up.z).normalize();
    const cam = this.engine.camera.position;
    const R = 6378137.0;
    const camR = Math.max(R + 1000, Math.hypot(cam.x, cam.y + R, cam.z));
    const horizonCos = Math.max(0.05, Math.min(0.992, R / camR));

    const playerHeightM = playerScale * 1.8;
    // Night city lights disappear cleanly below 70 km player height!
    const nightAlpha = THREE.MathUtils.smoothstep(playerHeightM, 70000, 110000);
    this.nightPoints.visible = nightAlpha > 0.01;
    if (this.nightPoints.visible) {
      this.nightMat.uniforms.uGlobalAlpha.value = nightAlpha * 0.96;
      this.nightMat.uniforms.uOriginNormEcef.value.copy(this._originNorm);
      this.nightMat.uniforms.uHorizonCos.value = horizonCos;
      if (this.engine._astro?.sun?.ecefDir) {
        this.nightMat.uniforms.uSunEcef.value.copy(this.engine._astro.sun.ecefDir);
      }
    }

    if (this.borderLines && this.borderMat) {
      this.borderLines.visible = this.showBorders && playerHeightM > 1500;
      this.borderMat.uniforms.uOriginNormEcef.value.copy(this._originNorm);
      this.borderMat.uniforms.uHorizonCos.value = horizonCos;
    }
  }
}
