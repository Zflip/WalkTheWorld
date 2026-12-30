/**
 * WalkTheWorld V2 — Planetary Pinpoint Night City Illumination & Country Borders
 *
 *   - Pinpoint Night Lights: thousands of crisp tiny single amber/gold dots strictly clustered
 *     on real major world cities & metropolitan corridors on the dark side of Earth
 *     (ZERO giant splotches, ZERO forest lights, grounded on WGS84 surface, fades out cleanly
 *     below 70 km player height!)
 *   - Country Borders: toggleable in Settings to shine cleanly through clouds at planetary scale!
 */

import * as THREE from 'three';
import { geodeticToEcef, WGS84_A } from './geo.js?v=3';

// Curated global metropolitan & coastal city clusters [lat, lon, weight (1..5), spreadDeg]
const WORLD_CITIES = [
  // Europe
  [51.51, -0.13, 5, 0.55], [48.86, 2.35, 5, 0.55], [52.52, 13.40, 4, 0.45], [52.37, 4.90, 4, 0.45],
  [50.85, 4.35, 4, 0.45], [40.42, -3.70, 4, 0.40], [41.39, 2.17, 4, 0.35], [45.46, 9.19, 5, 0.65],
  [41.90, 12.50, 4, 0.35], [40.85, 14.27, 4, 0.30], [48.21, 16.37, 4, 0.35], [50.08, 14.44, 3, 0.32],
  [52.23, 21.01, 4, 0.40], [56.95, 24.11, 3, 0.25], [59.33, 18.07, 3, 0.30], [60.17, 24.94, 3, 0.25],
  [59.91, 10.75, 3, 0.25], [55.68, 12.57, 3, 0.28], [53.55, 9.99, 4, 0.35], [51.23, 6.78, 5, 0.50],
  [48.14, 11.58, 4, 0.35], [47.37, 8.54, 3, 0.30], [47.50, 19.04, 3, 0.30], [44.43, 26.10, 3, 0.28],
  [37.98, 23.73, 4, 0.30], [41.01, 28.98, 5, 0.50], [55.76, 37.62, 5, 0.60], [59.93, 30.36, 4, 0.40],
  [50.45, 30.52, 4, 0.35], [38.72, -9.14, 3, 0.28], [53.35, -6.26, 3, 0.25], [53.48, -2.24, 4, 0.45],
  // North America
  [40.71, -74.01, 5, 0.70], [42.36, -71.06, 4, 0.45], [39.95, -75.17, 4, 0.45], [38.91, -77.04, 4, 0.45],
  [41.88, -87.63, 5, 0.60], [42.33, -83.05, 4, 0.45], [43.65, -79.38, 4, 0.45], [45.50, -73.57, 4, 0.38],
  [34.05, -118.24, 5, 0.65], [37.77, -122.42, 4, 0.45], [47.61, -122.33, 4, 0.38], [49.28, -123.12, 3, 0.32],
  [32.78, -96.80, 5, 0.55], [29.76, -95.37, 5, 0.55], [33.75, -84.39, 4, 0.45], [25.76, -80.19, 4, 0.45],
  [33.45, -112.07, 4, 0.45], [39.74, -104.99, 4, 0.38], [36.17, -115.14, 4, 0.30], [19.43, -99.13, 5, 0.55],
  [20.66, -103.35, 4, 0.35], [25.69, -100.32, 4, 0.35],
  // South America
  [-23.55, -46.63, 5, 0.60], [-22.91, -43.17, 5, 0.45], [-34.60, -58.38, 5, 0.55], [-33.45, -70.67, 4, 0.35],
  [-12.05, -77.04, 4, 0.35], [4.71, -74.07, 4, 0.35], [10.48, -66.90, 3, 0.30], [-19.92, -43.94, 4, 0.35],
  // Asia & Middle East
  [35.68, 139.69, 5, 0.75], [34.69, 135.50, 5, 0.55], [35.18, 136.91, 4, 0.40], [37.57, 126.98, 5, 0.55],
  [31.23, 121.47, 5, 0.75], [39.90, 116.41, 5, 0.70], [23.13, 113.26, 5, 0.70], [22.32, 114.17, 5, 0.40],
  [30.57, 104.07, 4, 0.50], [29.56, 106.55, 4, 0.45], [30.59, 114.31, 4, 0.45], [25.03, 121.57, 4, 0.35],
  [28.61, 77.21, 5, 0.70], [19.08, 72.88, 5, 0.55], [12.97, 77.59, 5, 0.45], [22.57, 88.36, 5, 0.50],
  [13.08, 80.27, 4, 0.40], [17.39, 78.49, 4, 0.40], [24.86, 67.01, 4, 0.40], [31.55, 74.36, 4, 0.45],
  [13.76, 100.50, 5, 0.50], [1.35, 103.82, 5, 0.30], [3.14, 101.69, 4, 0.35], [-6.21, 106.85, 5, 0.55],
  [14.60, 120.98, 5, 0.45], [10.82, 106.63, 4, 0.38], [21.03, 105.85, 4, 0.38],
  [25.20, 55.27, 5, 0.45], [24.71, 46.68, 4, 0.40], [35.69, 51.39, 5, 0.45], [32.09, 34.78, 4, 0.32],
  // Africa & Oceania
  [30.04, 31.24, 5, 0.55], [31.20, 29.92, 4, 0.35], [33.57, -7.59, 4, 0.35], [36.75, 3.06, 4, 0.30],
  [6.52, 3.38, 4, 0.35], [-26.20, 28.05, 4, 0.45], [-33.92, 18.42, 3, 0.25], [-1.29, 36.82, 3, 0.25],
  [-33.87, 151.21, 4, 0.40], [-37.81, 144.96, 4, 0.40], [-27.47, 153.03, 3, 0.32], [-36.85, 174.76, 3, 0.25],
];

const NIGHT_VERT = `
  attribute float aBright;
  varying float vDarkSide;
  varying float vBright;
  uniform vec3 uSunEcef;

  void main() {
    vec3 ecefNorm = normalize(position);
    // Only illuminate cities strictly on the real dark night side of Earth!
    float sunDot = dot(ecefNorm, normalize(uSunEcef));
    vDarkSide = smoothstep(0.06, -0.14, sunDot);
    vBright = aBright;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPos;
    gl_PointSize = mix(1.4, 2.7, aBright);
  }
`;

const NIGHT_FRAG = `
  uniform float uGlobalAlpha;
  varying float vDarkSide;
  varying float vBright;

  void main() {
    float a = vDarkSide * uGlobalAlpha * vBright;
    if (a < 0.02) discard;
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = length(uv);
    if (d > 0.5) discard;
    float core = smoothstep(0.5, 0.05, d);
    vec3 col = mix(vec3(1.0, 0.64, 0.18), vec3(1.0, 0.90, 0.62), vBright * core);
    gl_FragColor = vec4(col, a * core);
  }
`;

export class WorldEffectsV2 {
  constructor(engine) {
    this.engine = engine;
    this.showBorders = false;
    this._bordersLoaded = false;
    this._bordersLoading = false;

    // Group synced to exact ECEF -> Floating-Origin matrix!
    this.ecefGroup = new THREE.Group();
    this.ecefGroup.matrixAutoUpdate = false;
    this.engine.scene.add(this.ecefGroup);

    this._buildPinpointNightLights();
    this.borderLines = null;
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
      const count = weight * 58; // Concentrated tightly around real cities (ZERO forest/ocean sprawl!)
      for (let i = 0; i < count; i++) {
        // Gaussian-like tight radial distribution around city core
        const r = Math.pow(rand(), 2.2) * spread;
        const ang = rand() * Math.PI * 2;
        const lat = Math.max(-85, Math.min(85, lat0 + Math.cos(ang) * r));
        const lon = lon0 + (Math.sin(ang) * r) / Math.max(0.25, Math.cos((lat0 * Math.PI) / 180));
        // Placed cleanly right on the WGS84 Earth surface (+650 m tiny lift to prevent Z-fighting from orbit)
        const p = geodeticToEcef(lat, lon, 650);
        positions.push(p.x, p.y, p.z);
        brights.push(0.45 + (1 - r / Math.max(0.01, spread)) * 0.55);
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
        uGlobalAlpha: { value: 0.0 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
    });

    this.nightPoints = new THREE.Points(geo, this.nightMat);
    this.nightPoints.frustumCulled = false;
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
      // Lightweight public GeoJSON country borders (110m resolution, ~180 KB, CORS *)
      const res = await fetch('https://raw.githubusercontent.com/datasets/geo-countries/master/data/countries.geojson');
      if (!res.ok) throw new Error('border fetch');
      const gj = await res.json();
      const verts = [];
      const addRing = (ring) => {
        if (!Array.isArray(ring) || ring.length < 2) return;
        for (let i = 0; i < ring.length - 1; i++) {
          const a = ring[i], b = ring[i + 1];
          if (!a || !b) continue;
          const pa = geodeticToEcef(a[1], a[0], 7500);
          const pb = geodeticToEcef(b[1], b[0], 7500);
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
      const mat = new THREE.LineBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        depthTest: false, // Shines cleanly right through clouds!
      });
      this.borderLines = new THREE.LineSegments(geo, mat);
      this.borderLines.frustumCulled = false;
      this.borderLines.renderOrder = 60;
      this.borderLines.visible = this.showBorders;
      this.ecefGroup.add(this.borderLines);
      this._bordersLoaded = true;
    } catch {
      // Fallback: keep clean without error
    } finally {
      this._bordersLoading = false;
    }
  }

  update(playerScale) {
    // Sync ECEF group strictly to engine's double-precision Floating-Origin matrix!
    this.ecefGroup.matrix.copy(this.engine.originFrame.matrix);
    this.ecefGroup.matrixWorldNeedsUpdate = true;

    const playerHeightM = playerScale * 1.8;
    // Night city lights disappear cleanly below 70 km player height (matches user preference!)
    const nightAlpha = THREE.MathUtils.smoothstep(playerHeightM, 70000, 140000);
    this.nightPoints.visible = nightAlpha > 0.01;
    if (this.nightPoints.visible) {
      this.nightMat.uniforms.uGlobalAlpha.value = nightAlpha * 0.92;
      if (this.engine._astro?.sun?.ecefDir) {
        this.nightMat.uniforms.uSunEcef.value.copy(this.engine._astro.sun.ecefDir);
      }
    }

    if (this.borderLines) {
      this.borderLines.visible = this.showBorders && playerHeightM > 1500;
    }
  }
}
