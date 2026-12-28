/**
 * WalkTheWorld — World Manager
 * Handles CesiumJS Viewer, Google Photorealistic 3D Tiles (API Key or Cesium Ion),
 * 1:1 Metric Demo Calibration Plaza, Sun/Lighting, Quality presets, and Geocoding.
 */

import { DEMO_ORIGIN, HUMAN } from './config.js?v=59';
import { CelestialBodies } from './celestial.js?v=59';
import { RealStarDome } from './starfield.js?v=66';

const Cesium = window.Cesium;

export class WorldManager {
  constructor(containerId) {
    this.containerId = containerId;
    this.viewer = null;
    this.googleTileset = null;
    this.demoEntities = [];
    this.demoColliders = []; // Analytical surfaces & walls for Demo Plaza
    this.demoEnuMatrix = null;
    this.demoInverseEnu = null;
    this.osmLayer = null;

    this.mode = 'none'; // 'google' | 'ion' | 'demo'
    this.googleApiKey = '';
    this.ionToken = '';
    this.quality = 'auto';
    this.currentLatRad = Cesium.Math.toRadians(40.758);
    this.currentLonRad = Cesium.Math.toRadians(-73.9855);
    this.currentPlayerScale = 1.0;
    this._inSpaceStars = false;
    this._lastSolarUpdateMs = 0;
    this.lastSunElev = 0.5;
    this.lastMoonElev = 0.0;
    this.sunEnu = { east: 0.5, north: -0.5, up: 0.7 };
    this.moonEnu = { east: -0.5, north: 0.5, up: 0.2 };
    this.sunFixedDir = { x: 1, y: 0, z: 0 };
    this.moonFixedDir = { x: -1, y: 0, z: 0 };
    this.overcastUnderDeck = 0.0;
    this.customFovDeg = null;
    this.weatherHeightExclusions = [];
    this.extraHeightExclusions = [];
    this.interiors = null;
    this._excludedScratch = [];
    this._lastAdaptiveSSE = -1;
    this._sunInertialScratch = new Cesium.Cartesian3();
    this._sunFixedScratch = new Cesium.Cartesian3();
    this._moonInertialScratch = new Cesium.Cartesian3();
    this._moonFixedScratch = new Cesium.Cartesian3();
    this._icrfScratch = new Cesium.Matrix3();
    this.celestial = null;
    this.starDome = null;
    this.starAlpha = 0.0;
    this.tilesetShader = null;
    this.isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || window.innerWidth <= 768;

    this._initViewer();
  }

  _initViewer() {
    // Prevent default Cesium Ion request before user supplies a key
    Cesium.Ion.defaultAccessToken = '';

    this.viewer = new Cesium.Viewer(this.containerId, {
      baseLayer: false,
      animation: false,
      baseLayerPicker: false,
      fullscreenButton: false,
      geocoder: false,
      homeButton: false,
      infoBox: false,
      sceneModePicker: false,
      selectionIndicator: false,
      timeline: false,
      navigationHelpButton: false,
      shouldAnimate: true,
      requestRenderMode: false,
      shadows: true,
      terrainShadows: Cesium.ShadowMode.ENABLED,
      msaaSamples: 1,
      contextOptions: {
        webgl: {
          alpha: false,
          antialias: false,
          powerPreference: 'high-performance',
        },
      },
    });

    const { scene, camera } = this.viewer;

    // Disable default Cesium camera input; our 180 cm controller owns all input
    const ctrl = scene.screenSpaceCameraController;
    ctrl.enableRotate = false;
    ctrl.enableTranslate = false;
    ctrl.enableZoom = false;
    ctrl.enableTilt = false;
    ctrl.enableLook = false;

    // Crisp human-scale near plane so walls/doors/curbs don't clip
    camera.frustum.near = 0.1;
    camera.frustum.far = 150000.0;
    // Remove Cesium's default UNIT_Z polar axis lock so walking straight over
    // the North and South Poles never causes camera spinning or gimbal lock.
    camera.constrainedAxis = undefined;
    this.updateFov();

    // Disable Cesium's flaky 6-face SkyBox (prevents cube-face black bands & flickering!)
    // and use our seamless sidereal-rotated J2000 RealStarDome + CelestialBodies!
    scene.skyBox = undefined;
    scene.skyAtmosphere.show = true;
    scene.skyAtmosphere.atmosphereLightIntensity = 18.0;
    scene.sun.show = false;
    scene.moon.show = false;
    this.starDome = new RealStarDome(this.viewer, this.isMobile);
    this.celestial = new CelestialBodies(this.viewer);
    scene.fog.enabled = true;
    scene.fog.density = 0.000024;
    scene.fog.screenSpaceErrorFactor = 2.5;
    scene.globe.enableLighting = true;
    scene.globe.baseColor = Cesium.Color.fromCssColorString('#1e293b');
    scene.backgroundColor = Cesium.Color.fromCssColorString('#02050d');

    // Configure fast, clean Sun ShadowMap (1024px single-tap by default eliminates 9-tap PCF
    // & 4x texel bottleneck on desktop GPUs; 2048px softShadows reserved for High Detail mode!)
    const sm = this.viewer.shadowMap;
    sm.enabled = true;
    sm.softShadows = false;
    sm.size = 1024;
    sm.maximumDistance = 160.0;
    sm.darkness = 0.78;
    sm.fadingEnabled = true;
    sm.normalOffset = true;
    this._tuneShadowBiases(sm);
    this._lastShadowDist = 160.0;

    // Smart pixel-budget resolution scaling so 1080p/1440p/4K desktops run at 50-60 FPS just like phones!
    this._applyResolutionBudget();

    // Increase concurrent tile requests to Google's 3D Tiles server
    Cesium.RequestScheduler.requestsByServer['tile.googleapis.com:443'] = this.isMobile ? 12 : 16;

    // Lock Cesium clock to real-world UTC time (1:1 live astronomical sun & moon position)
    this.viewer.clock.currentTime = Cesium.JulianDate.now();
    this.viewer.clock.shouldAnimate = true;
    this.viewer.clock.multiplier = 1.0;
    this._updateAtmosphereAndLighting();

    window.addEventListener('resize', () => {
      this.updateFov();
      this._applyResolutionBudget();
    });
  }

  _applyResolutionBudget() {
    if (!this.viewer) return;
    const dpr = window.devicePixelRatio || 1;
    const cssPixels = Math.max(1, window.innerWidth * window.innerHeight);

    let maxPixels = 1450000; // Auto: ~1.45M rendered pixels (~60 FPS on desktop & laptop GPUs)
    let maxDpr = this.isMobile ? 1.15 : 1.05;
    if (this.quality === 'mobile') {
      maxPixels = 780000; // Performance: ultra-fast ~780K px
      maxDpr = 0.85;
    } else if (this.quality === 'balanced') {
      maxPixels = 1150000;
      maxDpr = 1.0;
    } else if (this.quality === 'high') {
      maxPixels = 2600000;
      maxDpr = 1.35;
    }

    const budgetScale = Math.sqrt(maxPixels / cssPixels);
    this.viewer.resolutionScale = Cesium.Math.clamp(Math.min(dpr, maxDpr, budgetScale), 0.55, 1.35);
  }

  getDefaultFovDeg() {
    return 90;
  }

  getFovDeg() {
    return this.customFovDeg !== null ? this.customFovDeg : this.getDefaultFovDeg();
  }

  setFov(fovDeg) {
    const clamped = Cesium.Math.clamp(Number(fovDeg) || this.getDefaultFovDeg(), 45, 115);
    this.customFovDeg = clamped;
    this.updateFov();
  }

  updateFov() {
    if (!this.viewer) return;
    const fovDeg = this.getFovDeg();
    this.viewer.camera.frustum.fov = Cesium.Math.toRadians(fovDeg);
  }

  getRecommendedSSE() {
    if (this.quality === 'high') return 11;
    if (this.quality === 'balanced') return 22;
    if (this.quality === 'mobile') return 30;
    return this.isMobile ? 22 : 18;
  }

  setQuality(quality) {
    this.quality = quality;
    this._applyResolutionBudget();

    const sm = this.viewer?.shadowMap;
    if (sm) {
      const enableShadows = quality !== 'mobile' && this.currentPlayerScale <= (this.isMobile ? 40 : 60);
      sm.enabled = enableShadows;
      this.viewer.shadows = enableShadows;
      sm.softShadows = quality === 'high';
      sm.size = quality === 'high' ? 2048 : 1024;
      sm.maximumDistance = quality === 'high' ? 240.0 : quality === 'balanced' ? 130.0 : 160.0;
      this._lastShadowDist = sm.maximumDistance;
      this._tuneShadowBiases(sm);
    }

    if (this.googleTileset) {
      this._lastAdaptiveSSE = -1;
      this.googleTileset.maximumScreenSpaceError = this.getRecommendedSSE();
      this.googleTileset.shadows =
        quality === 'mobile' ? Cesium.ShadowMode.DISABLED : Cesium.ShadowMode.ENABLED;
    }
  }

  /**
   * Real-world J2000 Starfield SkyBox is now created by js/starfield.js
   * using all 4,086 real Hipparcos naked-eye stars + Milky Way galactic plane.
   */
  _createTilesetLightingShader() {
    // 2x2 dummy RGBA textures until overlays.js uploads real SDFs & NASA Black Marble tiles
    const dummyGzPixels = new Uint8Array([
      255, 255, 0, 255, 255, 255, 0, 255,
      255, 255, 0, 255, 255, 255, 0, 255,
    ]);
    const dummyNlPixels = new Uint8Array([
      0, 0, 0, 255, 0, 0, 0, 255,
      0, 0, 0, 255, 0, 0, 0, 255,
    ]);
    const makeTex = (pixels) =>
      new Cesium.TextureUniform({
        typedArray: pixels,
        width: 2,
        height: 2,
        pixelFormat: Cesium.PixelFormat.RGBA,
        pixelDatatype: Cesium.PixelDatatype.UNSIGNED_BYTE,
        minificationFilter: Cesium.TextureMinificationFilter.LINEAR,
        magnificationFilter: Cesium.TextureMagnificationFilter.LINEAR,
        repeat: false,
      });

    return new Cesium.CustomShader({
      // Google Photorealistic 3D Tiles use KHR_materials_unlit (no vertex normals),
      // so UNLIT preserves vivid full-color photogrammetry while our fragmentMain
      // computes real directional sun shading, ground-draped NASA Black Marble night
      // city lights (0.000 m float!), and ground-draped Gray Zones with thin light-blue edges!
      lightingModel: Cesium.LightingModel.UNLIT,
      mode: Cesium.CustomShaderMode.MODIFY_MATERIAL,
      uniforms: {
        u_sunTint: {
          type: Cesium.UniformType.VEC3,
          value: new Cesium.Cartesian3(0.85, 0.76, 0.62),
        },
        u_ambientFloor: {
          type: Cesium.UniformType.VEC3,
          value: new Cesium.Cartesian3(0.38, 0.40, 0.46),
        },
        // ── Ground-Draped NASA Black Marble Night City Illumination ──
        u_sunFixedDir: {
          type: Cesium.UniformType.VEC3,
          value: new Cesium.Cartesian3(1.0, 0.0, 0.0),
        },
        // vec4(alpha, hasDetail, 0, 0)
        u_nlParams: {
          type: Cesium.UniformType.VEC4,
          value: new Cesium.Cartesian4(0.0, 0.0, 0.0, 0.0),
        },
        // vec4(originX, originY, spanX, spanY) in WebMercator [0..1]
        u_nlDetailRect: {
          type: Cesium.UniformType.VEC4,
          value: new Cesium.Cartesian4(0.0, 0.0, 1.0, 1.0),
        },
        u_nlGlobalTex: {
          type: Cesium.UniformType.SAMPLER_2D,
          value: makeTex(dummyNlPixels),
        },
        u_nlDetailTex: {
          type: Cesium.UniformType.SAMPLER_2D,
          value: makeTex(dummyNlPixels),
        },
        // ── Ground-Draped Gray Zones + Thin Light-Blue Border ──
        u_gzEnabled: {
          type: Cesium.UniformType.FLOAT,
          value: 0.0,
        },
        u_gzGlobalSdf: {
          type: Cesium.UniformType.SAMPLER_2D,
          value: makeTex(dummyGzPixels),
        },
        u_gzLocalSdf: {
          type: Cesium.UniformType.SAMPLER_2D,
          value: makeTex(dummyGzPixels),
        },
        u_gzWaterMask: {
          type: Cesium.UniformType.SAMPLER_2D,
          value: makeTex(dummyNlPixels),
        },
        u_gzHasWaterMask: {
          type: Cesium.UniformType.FLOAT,
          value: 0.0,
        },
        u_gzHasLocal: {
          type: Cesium.UniformType.FLOAT,
          value: 0.0,
        },
        // vec4(minLon, minLat, spanLon, spanLat)
        u_gzLocalRect: {
          type: Cesium.UniformType.VEC4,
          value: new Cesium.Cartesian4(-180.0, -90.0, 360.0, 180.0),
        },
        // vec4(coarseRange, fineRange, useLocalTangent, fillAlpha)
        u_gzLocalParams: {
          type: Cesium.UniformType.VEC4,
          value: new Cesium.Cartesian4(0.65, 0.065, 0.0, 0.50),
        },
        // High-precision RTE camera anchor for silky-smooth sub-meter edges at human scale:
        // vec4(camLatDeg, camLonDeg, cosCamLat, 0)
        u_gzCamOrigin: {
          type: Cesium.UniformType.VEC4,
          value: new Cesium.Cartesian4(0.0, 0.0, 1.0, 0.0),
        },
        u_gzCamEast: {
          type: Cesium.UniformType.VEC3,
          value: new Cesium.Cartesian3(0.0, 1.0, 0.0),
        },
        u_gzCamNorth: {
          type: Cesium.UniformType.VEC3,
          value: new Cesium.Cartesian3(0.0, 0.0, 1.0),
        },
        // ── Exact Sub-Millimeter 3D Doorway Cutout (punches ONLY the doorway opening through real 3D house facade!) ──
        u_doorCutActive: {
          type: Cesium.UniformType.FLOAT,
          value: 0.0,
        },
        u_doorCutRelCam: {
          type: Cesium.UniformType.VEC3,
          value: new Cesium.Cartesian3(0.0, 0.0, 0.0),
        },
        u_doorCutRight: {
          type: Cesium.UniformType.VEC3,
          value: new Cesium.Cartesian3(1.0, 0.0, 0.0),
        },
        u_doorCutFwd: {
          type: Cesium.UniformType.VEC3,
          value: new Cesium.Cartesian3(0.0, 1.0, 0.0),
        },
        u_doorCutUp: {
          type: Cesium.UniformType.VEC3,
          value: new Cesium.Cartesian3(0.0, 0.0, 1.0),
        },
        // vec4(halfWidth, height, backDepth, frontDepth)
        u_doorCutSize: {
          type: Cesium.UniformType.VEC4,
          value: new Cesium.Cartesian4(0.51, 2.13, 1.25, 0.48),
        },
        // Strictly-inside exact house-polygon room cleanup (discards stray Google photogrammetry dipping inside ANY shaped house below ceiling!)
        // u_roomMaskTex: 64x64 RGBA mask (R > 0.45 = strictly inside real house polygon), u_roomMaskRect: vec4(minX, minY, spanX, spanY)
        u_roomMaskTex: {
          type: Cesium.UniformType.SAMPLER_2D,
          value: makeTex(dummyNlPixels),
        },
        u_roomMaskRect: {
          type: Cesium.UniformType.VEC4,
          value: new Cesium.Cartesian4(0.0, 0.0, 1.0, 1.0),
        },
        u_roomCutZ: {
          type: Cesium.UniformType.VEC4,
          value: new Cesium.Cartesian4(0.0, -0.15, 2.65, 0.0),
        },
        // ── Real See-Through 3D Window Cutouts (up to 6 windows per house punching cleanly through real 3D facade!) ──
        // winA = vec4(cx, cy, czCenter, halfWidth), winB = vec4(tx, ty, halfHeight, cutDepth)
        u_winCount: { type: Cesium.UniformType.FLOAT, value: 0.0 },
        u_win0A: { type: Cesium.UniformType.VEC4, value: new Cesium.Cartesian4(0, 0, 0, 0) },
        u_win0B: { type: Cesium.UniformType.VEC4, value: new Cesium.Cartesian4(1, 0, 0, 0) },
        u_win1A: { type: Cesium.UniformType.VEC4, value: new Cesium.Cartesian4(0, 0, 0, 0) },
        u_win1B: { type: Cesium.UniformType.VEC4, value: new Cesium.Cartesian4(1, 0, 0, 0) },
        u_win2A: { type: Cesium.UniformType.VEC4, value: new Cesium.Cartesian4(0, 0, 0, 0) },
        u_win2B: { type: Cesium.UniformType.VEC4, value: new Cesium.Cartesian4(1, 0, 0, 0) },
        u_win3A: { type: Cesium.UniformType.VEC4, value: new Cesium.Cartesian4(0, 0, 0, 0) },
        u_win3B: { type: Cesium.UniformType.VEC4, value: new Cesium.Cartesian4(1, 0, 0, 0) },
        u_win4A: { type: Cesium.UniformType.VEC4, value: new Cesium.Cartesian4(0, 0, 0, 0) },
        u_win4B: { type: Cesium.UniformType.VEC4, value: new Cesium.Cartesian4(1, 0, 0, 0) },
        u_win5A: { type: Cesium.UniformType.VEC4, value: new Cesium.Cartesian4(0, 0, 0, 0) },
        u_win5B: { type: Cesium.UniformType.VEC4, value: new Cesium.Cartesian4(1, 0, 0, 0) },
      },
      fragmentShaderText: `
        float gzHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }

        float gzNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          float a = gzHash(i);
          float b = gzHash(i + vec2(1.0, 0.0));
          float c = gzHash(i + vec2(0.0, 1.0));
          float d = gzHash(i + vec2(1.0, 1.0));
          return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
        }

        vec2 nlHash2(vec2 p) {
          return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453123);
        }

        // Single scale-adaptive layer of crisp pinpoint golden city dots (strictly populated towns/cities, ZERO forests!)
        float nlPinpointLayer(vec2 coord, float freq, float density) {
          vec2 gp = coord * freq;
          vec2 cell = floor(gp);
          vec2 f = fract(gp);
          vec2 rnd = nlHash2(cell);
          float cellProb = fract(rnd.x * 13.71 + rnd.y * 7.31);
          float litGate = smoothstep(cellProb * 0.96, cellProb * 0.96 + 0.16, density * 0.88);
          if (litGate <= 0.005) return 0.0;

          vec2 dotPos = 0.18 + rnd * 0.64;
          float d = length(f - dotPos);
          float r = mix(0.09, 0.19, density);
          float core = 1.0 - smoothstep(r * 0.25, r, d);
          float glow = (1.0 - smoothstep(r * 0.45, r * 1.85, d)) * 0.22;
          return (core + glow) * litGate;
        }

        bool inWinCut(vec3 p, vec4 a, vec4 b) {
          float wx = p.x - a.x;
          float wy = p.y - a.y;
          float wz = p.z - a.z;
          float along = wx * b.x + wy * b.y;
          float perp  = wx * b.y - wy * b.x;
          return abs(along) < a.w && abs(wz) < b.z && abs(perp) < b.w;
        }

        void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
          vec3 posEC = fsInput.attributes.positionEC;

          // Punch an exact sub-millimeter doorway + up to 6 working see-through window openings through real 3D house facade!
          if (u_doorCutActive > 0.5) {
            vec3 fragRelCam = (czm_inverseView * vec4(posEC, 0.0)).xyz;
            vec3 dDoor = fragRelCam - u_doorCutRelCam;
            float dx = dot(dDoor, u_doorCutRight);
            float dy = dot(dDoor, u_doorCutFwd);
            float dz = dot(dDoor, u_doorCutUp);
            if (
              abs(dx) < u_doorCutSize.x &&
              dy > -u_doorCutSize.w && dy < u_doorCutSize.z &&
              dz > -0.04 && dz < u_doorCutSize.y
            ) {
              discard;
            }
            if (u_winCount > 0.5) {
              vec3 lp = vec3(dx, dy, dz);
              if (inWinCut(lp, u_win0A, u_win0B)) discard;
              if (u_winCount > 1.5 && inWinCut(lp, u_win1A, u_win1B)) discard;
              if (u_winCount > 2.5 && inWinCut(lp, u_win2A, u_win2B)) discard;
              if (u_winCount > 3.5 && inWinCut(lp, u_win3A, u_win3B)) discard;
              if (u_winCount > 4.5 && inWinCut(lp, u_win4A, u_win4B)) discard;
              if (u_winCount > 5.5 && inWinCut(lp, u_win5A, u_win5B)) discard;
            }
            if (
              u_roomCutZ.x > 0.5 &&
              dz > u_roomCutZ.y && dz < u_roomCutZ.z &&
              u_roomMaskRect.z > 0.05 && u_roomMaskRect.w > 0.05
            ) {
              vec2 rUv = vec2(
                (dx - u_roomMaskRect.x) / u_roomMaskRect.z,
                (dy - u_roomMaskRect.y) / u_roomMaskRect.w
              );
              if (rUv.x > 0.0 && rUv.x < 1.0 && rUv.y > 0.0 && rUv.y < 1.0) {
                vec2 rm = texture(u_roomMaskTex, rUv).rg;
                float localCeilZ = rm.g > 0.01 ? (rm.g * 32.0) : u_roomCutZ.z;
                if (rm.r > 0.42 && dz < localCeilZ) {
                  discard;
                }
              }
            }
          }

          vec3 n = cross(dFdx(posEC), dFdy(posEC));
          float nLen = length(n);
          vec3 normalEC = (nLen > 1e-6) ? (n / nLen) : vec3(0.0, 0.0, 1.0);

          // Gentle half-Lambert wrap preserves natural sun directionality without
          // accentuating tiny individual photogrammetry mesh facets up close.
          float rawDot = dot(normalEC, normalize(czm_sunDirectionEC));
          float softWrap = smoothstep(-0.7, 1.0, rawDot);
          vec3 lighting = u_ambientFloor + u_sunTint * (0.82 + 0.18 * softWrap);
          material.diffuse *= lighting;

          bool needNight = (u_nlParams.x > 0.005);
          bool needGray  = (u_gzEnabled > 0.5);

          if (needNight || needGray) {
            vec3 worldPos = (czm_inverseView * vec4(posEC, 1.0)).xyz;
            vec3 pUnit = normalize(worldPos);
            vec3 geodN = normalize(vec3(pUnit.x, pUnit.y, pUnit.z * 1.0067395));

            float latRad = asin(clamp(geodN.z, -1.0, 1.0));
            float lonRad = atan(geodN.y, geodN.x);

            // Sample 500 m NASA Black Marble VIIRS (used for BOTH Gray Zones AND strict city-only Night Lights!)
            float nlDensity = 0.0;
            float nlCity = 0.0;
            if (needNight || (needGray && u_nlParams.z > 0.5)) {
              float mercX = clamp(fract(lonRad / 6.28318530718 + 0.5), 0.0005, 0.9995);
              float sinLat = clamp(sin(latRad), -0.9958, 0.9958);
              float mercY = clamp(0.5 - log((1.0 + sinLat) / (1.0 - sinLat)) / 12.56637061436, 0.0005, 0.9995);

              vec3 nlTex = texture(u_nlGlobalTex, vec2(mercX, mercY)).rgb;

              if (u_nlParams.y > 0.5 && u_nlDetailRect.z > 0.0005 && u_nlDetailRect.w > 0.0005) {
                float dx = fract(mercX - u_nlDetailRect.x);
                float dy = mercY - u_nlDetailRect.y;
                float du = dx / u_nlDetailRect.z;
                float dv = dy / u_nlDetailRect.w;
                if (du > 0.005 && du < 0.995 && dv > 0.005 && dv < 0.995) {
                  float edge = min(min(du - 0.005, 0.995 - du), min(dv - 0.005, 0.995 - dv));
                  float blend = smoothstep(0.0, 0.065, edge);
                  vec3 detTex = texture(u_nlDetailTex, vec2(clamp(du, 0.002, 0.998), clamp(dv, 0.002, 0.998))).rgb;
                  nlTex = mix(nlTex, detTex, blend);
                }
              }

              // Built-up urban signal for Gray Zone 3D verification
              float warmth = nlTex.r - nlTex.b * 0.93;
              float warmGate = clamp(smoothstep(0.005, 0.044, warmth) + smoothstep(0.46, 0.72, nlTex.r), 0.0, 1.0);
              float rawLight = clamp((nlTex.r - 0.138) / 0.862, 0.0, 1.0);
              nlDensity = pow(rawLight * warmGate, 0.78);

              // Strict city/town night illumination signal: rejects dark forests, fields & moonlit terrain noise completely!
              float cityRed = clamp((nlTex.r - 0.28) / 0.72, 0.0, 1.0);
              float cityWarm = clamp(smoothstep(0.055, 0.15, nlTex.r - nlTex.b * 0.96) + smoothstep(0.62, 0.85, nlTex.r), 0.0, 1.0);
              nlCity = pow(cityRed * cityWarm, 1.35);
            }

            // ── 1. Ground-Draped NASA Black Marble Pinpoint Night City Illumination (ONLY > 70 km player height, ZERO forests!) ──
            if (needNight && nlCity > 0.06) {
              float sunDot = dot(geodN, normalize(u_sunFixedDir));
              float nightMask = smoothstep(0.05, -0.14, sunDot);
              if (nightMask > 0.004) {
                float cosLatNl = max(0.2, cos(latRad));
                vec2 nlCoord = vec2(degrees(lonRad) * cosLatNl, degrees(latRad));
                float degPerPx = max(length(fwidth(nlCoord)), 0.00035);
                float targetFreq = clamp(0.16 / degPerPx, 16.0, 420.0);
                float logF = log2(targetFreq);
                float fLo = exp2(floor(logF));
                float fMix = fract(logF);

                float dotsA = nlPinpointLayer(nlCoord, fLo, nlCity);
                float dotsB = nlPinpointLayer(nlCoord, fLo * 2.0, nlCity);
                float pinpoint = mix(dotsA, dotsB, fMix) * 0.88;

                float ambientGlow = nlCity * nlCity * 0.12;
                float sparkle = clamp(pinpoint * (0.55 + 0.55 * nlCity) + ambientGlow, 0.0, 1.25);

                if (sparkle > 0.02) {
                  vec3 deepAmber  = vec3(0.84, 0.38, 0.05);
                  vec3 warmGold   = vec3(1.00, 0.68, 0.16);
                  vec3 brightCore = vec3(1.00, 0.94, 0.72);
                  vec3 nlCol = mix(deepAmber, warmGold, smoothstep(0.08, 0.48, sparkle));
                  nlCol = mix(nlCol, brightCore, smoothstep(0.62, 1.15, sparkle));

                  float finalNl = clamp(smoothstep(0.02, 0.38, sparkle) * nightMask * u_nlParams.x * 0.88, 0.0, 0.88);
                  material.diffuse = mix(material.diffuse, clamp(nlCol, 0.0, 1.40), finalNl);
                }
              }
            }

            // ── 2. Ultra-Precise Ground-Draped Gray Zones ──
            // Global/Regional: Real 500 m NASA VIIRS urban footprints masked by verified 3D countries (zero fake ovals!)
            // Local/Human Scale: Live real Google 3D Tiles triangle/geometry-density classifier (~15 m precision!)
            if (needGray) {
              float latDeg;
              float lonDeg;

              if (u_gzLocalParams.z > 0.5) {
                vec3 deltaW = (czm_inverseView * vec4(posEC, 0.0)).xyz;
                float dEast = dot(deltaW, u_gzCamEast);
                float dNorth = dot(deltaW, u_gzCamNorth);
                latDeg = clamp(u_gzCamOrigin.x + dNorth / 111320.0, -89.9, 89.9);
                lonDeg = u_gzCamOrigin.y + dEast / (111320.0 * max(0.2, u_gzCamOrigin.z));
                if (lonDeg > 180.0) lonDeg -= 360.0;
                if (lonDeg < -180.0) lonDeg += 360.0;
              } else {
                latDeg = degrees(latRad);
                lonDeg = degrees(lonRad);
              }

              // Global mask: R = verified 3D-country envelope SDF (< 0 inside country), G = verified 3D metro/corridor SDF
              vec2 gUv = vec2(fract((lonDeg + 180.0) / 360.0), clamp((latDeg + 90.0) / 180.0, 0.001, 0.999));
              vec2 gRG = texture(u_gzGlobalSdf, gUv).rg;
              float countrySdf = (gRG.r - 0.5) * 4.0;
              float coreFallbackSdf = (gRG.g - 0.5) * 2.4;

              // Strict Intersection: ANY "3D zone" MUST be BOTH inside a verified Google 3D-scanned metro
              // AND on genuine dense built-up urban/suburban territory (real 3D houses & trees, NEVER empty desert/fields!)
              float sdf = coreFallbackSdf;
              if (u_nlParams.z > 0.5) {
                float urbanSdf = (0.085 - nlDensity) * 0.55;
                sdf = max(max(countrySdf, coreFallbackSdf), urbanSdf);
              }

              // Override seamlessly with LIVE Google 3D Tiles copyright & geometry-classified local SDF (< 22 km!)
              if (u_gzHasLocal > 0.5 && u_gzLocalRect.z > 0.0005 && u_gzLocalRect.w > 0.0005) {
                float dLon = fract((lonDeg - u_gzLocalRect.x) / 360.0) * 360.0;
                float lu = dLon / u_gzLocalRect.z;
                float lv = (latDeg - u_gzLocalRect.y) / u_gzLocalRect.w;
                if (lu > 0.0 && lu < 1.0 && lv > 0.0 && lv < 1.0) {
                  vec2 lRG = texture(u_gzLocalSdf, vec2(lu, lv)).rg;
                  float lCoarse = (lRG.r - 0.5) * (u_gzLocalParams.x * 2.0);
                  float lFine   = (lRG.g - 0.5) * (u_gzLocalParams.y * 2.0);
                  float lSdf = abs(lCoarse) < (u_gzLocalParams.y * 0.82) ? lFine : lCoarse;
                  float edge = min(min(lu, 1.0 - lu), min(lv, 1.0 - lv));
                  float w = smoothstep(0.0, 0.06, edge);
                  sdf = mix(sdf, lSdf, w);
                }
              }

              // Water is NEVER a Gray Zone! Sample global high-res land/water mask (white = water, black = land)
              float landMask = 1.0;
              if (u_gzHasWaterMask > 0.5) {
                float waterVal = texture(u_gzWaterMask, vec2(gUv.x, 1.0 - gUv.y)).r;
                landMask = 1.0 - smoothstep(0.18, 0.45, waterVal);
              }

              if (landMask > 0.01) {
                float fw = max(fwidth(sdf), 1e-6);
                float pxDist = sdf / fw;

                // At human/small scale: gray fill = 0.0 (ground stays 100% clear!), ONLY crisp dividing light-blue line!
                float grayFill = smoothstep(-0.5, 0.5, pxDist) * u_gzLocalParams.w * landMask;
                float thinBlueEdge = (1.0 - smoothstep(0.30, 1.15, abs(pxDist))) * landMask;

                vec3 grayTint = vec3(0.45, 0.49, 0.55);
                vec3 lightBlue = vec3(0.54, 0.88, 1.00);

                if (grayFill > 0.002) {
                  material.diffuse = mix(material.diffuse, grayTint, grayFill);
                }
                material.diffuse = mix(material.diffuse, lightBlue, thinBlueEdge * 0.94);
              }
            }
          }
        }
      `,
    });
  }

  /**
   * Tune Cesium's internal primitive & terrain shadow biases so un-normalized Google
   * Photorealistic 3D Tiles NEVER show diagonal sawtooth / triangle shadow acne at
   * human scale, while keeping soft real sun shadows from buildings, avatar, cars & boats.
   */
  _tuneShadowBiases(sm) {
    if (!sm) return;
    if (sm._primitiveBias) {
      sm._primitiveBias.polygonOffset = true;
      sm._primitiveBias.polygonOffsetFactor = 3.2;
      sm._primitiveBias.polygonOffsetUnits = 12.0;
      sm._primitiveBias.depthBias = 0.00045;
      sm._primitiveBias.normalOffset = true;
      sm._primitiveBias.normalOffsetScale = 0.18;
    }
    if (sm._terrainBias) {
      sm._terrainBias.polygonOffset = true;
      sm._terrainBias.polygonOffsetFactor = 3.2;
      sm._terrainBias.polygonOffsetUnits = 12.0;
      sm._terrainBias.depthBias = 0.00045;
      sm._terrainBias.normalOffset = true;
      sm._terrainBias.normalOffsetScale = 0.18;
    }
  }

  _applyTilesetLightingAndShadows(tileset) {
    if (!this.tilesetShader) {
      this.tilesetShader = this._createTilesetLightingShader();
    }
    tileset.customShader = this.tilesetShader;
    tileset.shadows = Cesium.ShadowMode.ENABLED;
    this._updateAtmosphereAndLighting();
  }

  /**
   * Sync real-world astronomical sun elevation, skybox stars, shadows, and lighting
   * for the player's current geographic coordinates and scale.
   */
  updateRealWorldSun(latRad, lonRad, playerScale, force = false) {
    if (Number.isFinite(latRad) && Number.isFinite(lonRad)) {
      this.currentLatRad = latRad;
      this.currentLonRad = lonRad;
    }
    this.currentPlayerScale = playerScale;

    const sm = this.viewer.shadowMap;
    if (sm) {
      const maxShadowScale = this.isMobile ? 40 : 60;
      const allowShadows = this.quality !== 'mobile' && playerScale <= maxShadowScale;
      if (sm.enabled !== allowShadows) {
        sm.enabled = allowShadows;
        this.viewer.shadows = allowShadows;
        if (this.googleTileset) {
          this.googleTileset.shadows = allowShadows
            ? Cesium.ShadowMode.ENABLED
            : Cesium.ShadowMode.DISABLED;
        }
      }
      if (allowShadows) {
        const baseDist = this.quality === 'high' ? 240 : this.quality === 'balanced' ? 130 : 160;
        const nextDist = Math.min(4000, Math.max(baseDist, playerScale * baseDist));
        if (Math.abs(nextDist - (this._lastShadowDist || 0)) > 8) {
          this._lastShadowDist = nextDist;
          sm.maximumDistance = nextDist;
        }
      }
    }

    // Scale-adaptive 3D Tiles SSE: keeps street level razor-sharp while drastically
    // cutting continental triangle count & tile requests at giant/planetary scale (smooth FPS!)
    if (this.googleTileset) {
      const baseSSE = this.getRecommendedSSE();
      const targetSSE =
        playerScale <= 50
          ? baseSSE
          : Math.min(72, Math.round(baseSSE + Math.log10(playerScale / 50) * 16));
      if (Math.abs(targetSSE - this._lastAdaptiveSSE) >= 2) {
        this._lastAdaptiveSSE = targetSSE;
        this.googleTileset.maximumScreenSpaceError = targetSSE;
      }
    }

    // Space starfield only activates at real stratospheric/space altitudes (> ~32 km),
    // so rising above a 1-3 km cloud deck stays in radiant blue sunlit sky!
    const shouldForceSpaceStars = playerScale > 18000;
    const spaceChanged = shouldForceSpaceStars !== this._inSpaceStars;
    this._inSpaceStars = shouldForceSpaceStars;

    const nowMs = performance.now();
    if (force || spaceChanged || nowMs - this._lastSolarUpdateMs > 1000) {
      this._lastSolarUpdateMs = nowMs;
      this._updateAtmosphereAndLighting();
    }
  }

  /**
   * Update exact real-world Sun & Phased Moon billboards AFTER camera.setView()
   * so they align to the exact current-frame camera with zero 1-frame jitter.
   */
  updateCelestial(playerScale) {
    if (this.starDome) {
      this.starDome.update(this.starAlpha);
    }
    if (this.celestial) {
      this.celestial.update(
        this.sunFixedDir,
        this.moonFixedDir,
        this.lastSunElev,
        this.lastMoonElev,
        playerScale,
        this.overcastUnderDeck
      );
    }
  }

  getCelestialTelemetry() {
    const toAltAz = (enu) => {
      const altDeg = Cesium.Math.toDegrees(Math.asin(Cesium.Math.clamp(enu.up, -1, 1)));
      const azDeg = ((Cesium.Math.toDegrees(Math.atan2(enu.east, enu.north)) % 360) + 360) % 360;
      return { altDeg: Number(altDeg.toFixed(1)), azDeg: Number(azDeg.toFixed(1)) };
    };
    return {
      sun: toAltAz(this.sunEnu),
      moon: toAltAz(this.moonEnu),
    };
  }

  setWeatherExclusions(primitives) {
    const list = Array.isArray(primitives) ? primitives.filter(Boolean) : [];
    if (this.starDome?.getPrimitive()) {
      list.push(this.starDome.getPrimitive());
    }
    if (this.celestial) {
      for (const p of this.celestial.getPrimitives()) list.push(p);
    }
    this.extraHeightExclusions = this.extraHeightExclusions.filter((p) => p && !p.isDestroyed?.());
    for (const p of this.extraHeightExclusions) {
      list.push(p);
    }
    this.weatherHeightExclusions = list;
  }

  addExtraHeightExclusions(primitives) {
    if (!Array.isArray(primitives)) return;
    this.extraHeightExclusions = this.extraHeightExclusions.filter((p) => p && !p.isDestroyed?.());
    this.weatherHeightExclusions = this.weatherHeightExclusions.filter((p) => p && !p.isDestroyed?.());
    for (const p of primitives) {
      if (p && !p.isDestroyed?.() && !this.extraHeightExclusions.includes(p)) {
        this.extraHeightExclusions.push(p);
        this.weatherHeightExclusions.push(p);
      }
    }
  }

  /**
   * Called by WeatherManager so standing below a heavy overcast cloud deck
   * naturally softens sky saturation & direct sun contrast, while rising
   * above the cloud tops immediately restores crisp blue sky and sunlight.
   */
  setWeatherAtmosphere(overcastUnderDeck) {
    const clamped = Cesium.Math.clamp(overcastUnderDeck || 0, 0, 1);
    if (Math.abs(clamped - this.overcastUnderDeck) > 0.015) {
      this.overcastUnderDeck = clamped;
      this._updateAtmosphereAndLighting();
    }
  }

  /**
   * Compute exact real-world astronomical Sun & Moon positions in ECEF and local ENU
   * at (currentLatRad, currentLonRad) using Cesium's Simon1994 ephemeris for live UTC time.
   */
  _computeRealSunElevation() {
    const now = this.viewer.clock.currentTime || Cesium.JulianDate.now();
    const sunInertial = Cesium.Simon1994PlanetaryPositions.computeSunPositionInEarthInertialFrame(
      now,
      this._sunInertialScratch
    );
    const moonInertial = Cesium.Simon1994PlanetaryPositions.computeMoonPositionInEarthInertialFrame(
      now,
      this._moonInertialScratch
    );

    const icrfToFixed =
      Cesium.Transforms.computeIcrfToFixedMatrix(now, this._icrfScratch) ||
      Cesium.Transforms.computeTemeToPseudoFixedMatrix(now, this._icrfScratch);

    if (!icrfToFixed) return 0.5;

    const sunFixed = Cesium.Matrix3.multiplyByVector(
      icrfToFixed,
      sunInertial,
      this._sunFixedScratch
    );
    Cesium.Cartesian3.normalize(sunFixed, sunFixed);
    this.sunFixedDir.x = sunFixed.x;
    this.sunFixedDir.y = sunFixed.y;
    this.sunFixedDir.z = sunFixed.z;

    const moonFixed = Cesium.Matrix3.multiplyByVector(
      icrfToFixed,
      moonInertial,
      this._moonFixedScratch
    );
    Cesium.Cartesian3.normalize(moonFixed, moonFixed);
    this.moonFixedDir.x = moonFixed.x;
    this.moonFixedDir.y = moonFixed.y;
    this.moonFixedDir.z = moonFixed.z;

    const sinLat = Math.sin(this.currentLatRad);
    const cosLat = Math.cos(this.currentLatRad);
    const sinLon = Math.sin(this.currentLonRad);
    const cosLon = Math.cos(this.currentLonRad);

    const upX = cosLat * cosLon;
    const upY = cosLat * sinLon;
    const upZ = sinLat;

    const eastX = -sinLon;
    const eastY = cosLon;
    const eastZ = 0;

    const northX = -sinLat * cosLon;
    const northY = -sinLat * sinLon;
    const northZ = cosLat;

    const sunUpDot = upX * sunFixed.x + upY * sunFixed.y + upZ * sunFixed.z;
    this.sunEnu.east = eastX * sunFixed.x + eastY * sunFixed.y + eastZ * sunFixed.z;
    this.sunEnu.north = northX * sunFixed.x + northY * sunFixed.y + northZ * sunFixed.z;
    this.sunEnu.up = sunUpDot;

    const moonUpDot = upX * moonFixed.x + upY * moonFixed.y + upZ * moonFixed.z;
    this.moonEnu.east = eastX * moonFixed.x + eastY * moonFixed.y + eastZ * moonFixed.z;
    this.moonEnu.north = northX * moonFixed.x + northY * moonFixed.y + northZ * moonFixed.z;
    this.moonEnu.up = moonUpDot;
    this.lastMoonElev = moonUpDot;

    return sunUpDot;
  }

  _updateAtmosphereAndLighting() {
    const { scene } = this.viewer;

    // Keep clock synced tightly to real-world UTC time
    const nowJulian = Cesium.JulianDate.now();
    if (Math.abs(Cesium.JulianDate.secondsDifference(nowJulian, this.viewer.clock.currentTime)) > 5) {
      this.viewer.clock.currentTime = nowJulian;
    }

    // Exact real-world sin(solar altitude) at the player's current position on Earth
    const sunElev = this._computeRealSunElevation();
    this.lastSunElev = sunElev;

    // Day (1), Twilight / Golden Hour (0..1), Night (0)
    const dayFactor = Cesium.Math.clamp((sunElev + 0.08) / 0.36, 0, 1);
    const twilightFactor = Math.exp(-Math.pow((sunElev - 0.03) / 0.16, 2));
    const overcast = this._inSpaceStars ? 0 : this.overcastUnderDeck;

    // Smooth continuous starfield fade across real Night / Twilight / Space (ZERO abrupt flickering!)
    const nightStars = Cesium.Math.clamp((0.06 - sunElev) / 0.14, 0, 1) * (1.0 - Cesium.Math.clamp((overcast - 0.35) / 0.55, 0, 1));
    this.starAlpha = this._inSpaceStars ? 1.0 : nightStars;
    const showStars = this.starAlpha > 0.12;

    // Dynamic sky background color (blends smoothly from night cosmos -> twilight -> day/overcast)
    const clearR = Math.min(1, 0.015 + 0.27 * dayFactor + 0.18 * twilightFactor);
    const clearG = Math.min(1, 0.03 + 0.50 * dayFactor + 0.06 * twilightFactor);
    const clearB = Math.min(1, 0.08 + 0.76 * dayFactor - 0.06 * twilightFactor);

    const ovR = 0.09 + 0.45 * dayFactor + 0.08 * twilightFactor;
    const ovG = 0.11 + 0.47 * dayFactor + 0.04 * twilightFactor;
    const ovB = 0.16 + 0.48 * dayFactor;

    const skyR = Cesium.Math.lerp(clearR, ovR, overcast);
    const skyG = Cesium.Math.lerp(clearG, ovG, overcast);
    const skyB = Cesium.Math.lerp(clearB, ovB, overcast);

    scene.backgroundColor = new Cesium.Color(
      Cesium.Math.lerp(skyR, 0.008, this.starAlpha),
      Cesium.Math.lerp(skyG, 0.016, this.starAlpha),
      Cesium.Math.lerp(skyB, 0.042, this.starAlpha),
      1.0
    );

    if (scene.skyAtmosphere) {
      // Only show skyAtmosphere clearly above sunrise (no hard band flickering across stars at dawn!)
      const showAtmo = !this._inSpaceStars && sunElev > 0.08;
      scene.skyAtmosphere.show = showAtmo;
      if (showAtmo) {
        scene.skyAtmosphere.hueShift = -0.06 * twilightFactor * (1 - overcast * 0.6);
        scene.skyAtmosphere.saturationShift =
          (0.10 + 0.25 * twilightFactor) * (1 - overcast) - 0.78 * overcast;
        scene.skyAtmosphere.brightnessShift = -0.55 * (1 - dayFactor) - 0.08 * overcast;
      }
    }

    // Keep fog very light and natural during day, off at night and off at giant/planetary scales
    if (scene.fog) {
      scene.fog.enabled = !showStars && dayFactor > 0.25 && this.currentPlayerScale <= 60;
    }

    // Update Google 3D Tiles directional sun & ambient tints for crisp Day / Overcast / Golden Hour / Night
    if (this.tilesetShader) {
      const directScale = 1 - 0.42 * overcast;
      const sunR = (0.05 + 0.56 * dayFactor + 0.28 * twilightFactor) * directScale;
      const sunG = (0.07 + 0.53 * dayFactor + 0.10 * twilightFactor) * directScale;
      const sunB = (0.12 + 0.45 * dayFactor - 0.10 * twilightFactor) * directScale;

      const ambLift = 0.18 * overcast * dayFactor;
      const ambR = 0.28 + 0.28 * dayFactor + 0.06 * twilightFactor + ambLift;
      const ambG = 0.34 + 0.25 * dayFactor + 0.02 * twilightFactor + ambLift;
      const ambB = 0.46 + 0.17 * dayFactor - 0.04 * twilightFactor + ambLift * 1.05;

      this.tilesetShader.setUniform('u_sunTint', new Cesium.Cartesian3(sunR, sunG, sunB));
      this.tilesetShader.setUniform('u_ambientFloor', new Cesium.Cartesian3(ambR, ambG, ambB));
    }

    // Very soft, diffused sun shadows during day/golden hour; softer still under overcast
    if (this.viewer.shadowMap) {
      this.viewer.shadowMap.darkness = Math.min(0.94, 0.76 + 0.16 * (1 - dayFactor) + 0.14 * overcast);
    }
  }

  _clearCurrentWorld() {
    if (this.googleTileset) {
      this.viewer.scene.primitives.remove(this.googleTileset);
      if (!this.googleTileset.isDestroyed()) {
        this.googleTileset.destroy();
      }
      this.googleTileset = null;
    }

    for (const entity of this.demoEntities) {
      this.viewer.entities.remove(entity);
    }
    this.demoEntities = [];
    this.demoColliders = [];

    if (this.osmLayer) {
      this.viewer.imageryLayers.remove(this.osmLayer, true);
      this.osmLayer = null;
    }
  }

  _getTilesetPerfOptions() {
    return {
      maximumScreenSpaceError: this.getRecommendedSSE(),
      showCreditsOnScreen: true,
      dynamicScreenSpaceError: true,
      dynamicScreenSpaceErrorDensity: 0.00278,
      dynamicScreenSpaceErrorFactor: 8.0,
      foveatedScreenSpaceError: true,
      foveatedConeSize: 0.18,
      foveatedTimeDelay: 0.08,
      cullRequestsWhileMoving: true,
      cullRequestsWhileMovingMultiplier: 55.0,
      skipLevelOfDetail: true,
      immediatelyLoadDesiredLevelOfDetail: false,
      loadSiblings: false,
      preloadWhenHidden: false,
      preloadFlightDestinations: false,
      cacheBytes: this.isMobile ? 192 * 1024 * 1024 : 384 * 1024 * 1024,
      maximumCacheOverflowBytes: this.isMobile ? 96 * 1024 * 1024 : 192 * 1024 * 1024,
    };
  }

  /**
   * Load Google Photorealistic 3D Tiles directly using a Google Maps API Key.
   */
  async loadGoogle3DTiles(apiKey) {
    const cleanKey = (apiKey || '').trim();
    if (!cleanKey) {
      throw new Error('Please enter a valid Google Maps API key with Map Tiles API enabled.');
    }

    this._clearCurrentWorld();
    this.googleApiKey = cleanKey;
    Cesium.GoogleMaps.defaultApiKey = cleanKey;

    // Validate key & create Google Photorealistic 3D Tileset
    const tileset = await Cesium.createGooglePhotorealistic3DTileset(
      {
        key: cleanKey,
        onlyUsingWithGoogleGeocoder: true,
      },
      this._getTilesetPerfOptions()
    );

    this.viewer.scene.globe.show = false;
    this._applyTilesetLightingAndShadows(tileset);
    this.googleTileset = this.viewer.scene.primitives.add(tileset);
    this.mode = 'google';
    return tileset;
  }

  /**
   * Load Google Photorealistic 3D Tiles via Cesium Ion Token (Asset 2275207).
   */
  async loadGoogleViaCesiumIon(ionToken) {
    const cleanToken = (ionToken || '').trim();
    if (!cleanToken) {
      throw new Error('Please enter a valid Cesium Ion access token.');
    }

    this._clearCurrentWorld();
    this.ionToken = cleanToken;
    Cesium.Ion.defaultAccessToken = cleanToken;

    const tileset = await Cesium.Cesium3DTileset.fromIonAssetId(
      2275207,
      this._getTilesetPerfOptions()
    );

    this.viewer.scene.globe.show = false;
    this._applyTilesetLightingAndShadows(tileset);
    this.googleTileset = this.viewer.scene.primitives.add(tileset);
    this.mode = 'ion';
    return tileset;
  }

  /**
   * Load the 1:1 Metric Calibration Demo Plaza so users can test 180 cm walking
   * immediately on PC or Phone even before pasting a Google API key.
   */
  async loadDemoPlaza() {
    this._clearCurrentWorld();
    this.mode = 'demo';

    const { scene, imageryLayers } = this.viewer;
    scene.globe.show = true;

    try {
      const osm = new Cesium.OpenStreetMapImageryProvider({
        url: 'https://tile.openstreetmap.org/',
      });
      this.osmLayer = imageryLayers.addImageryProvider(osm);
    } catch {
      // Fallback gracefully to solid globe color if offline
    }

    const originCartesian = Cesium.Cartesian3.fromDegrees(
      DEMO_ORIGIN.lon,
      DEMO_ORIGIN.lat,
      DEMO_ORIGIN.approxHeight
    );
    this.demoEnuMatrix = Cesium.Transforms.eastNorthUpToFixedFrame(originCartesian);
    this.demoInverseEnu = Cesium.Matrix4.inverse(this.demoEnuMatrix, new Cesium.Matrix4());

    this._buildDemoArchitecture();
  }

  _demoLocalToWorld(east, north, up) {
    return Cesium.Matrix4.multiplyByPoint(
      this.demoEnuMatrix,
      new Cesium.Cartesian3(east, north, up),
      new Cesium.Cartesian3()
    );
  }

  _addDemoBox(east, north, bottomUp, sx, sy, sz, colorCss, options = {}) {
    const center = this._demoLocalToWorld(east, north, bottomUp + sz / 2);
    const hpr = new Cesium.HeadingPitchRoll(
      Cesium.Math.toRadians(options.headingDeg || 0),
      0,
      0
    );
    const orientation = Cesium.Transforms.headingPitchRollQuaternion(center, hpr);

    const material = options.material || Cesium.Color.fromCssColorString(colorCss);
    const entity = this.viewer.entities.add({
      position: center,
      orientation,
      box: {
        dimensions: new Cesium.Cartesian3(sx, sy, sz),
        material,
        shadows: Cesium.ShadowMode.ENABLED,
        outline: options.outline ?? false,
        outlineColor: Cesium.Color.fromCssColorString(options.outlineColor || 'rgba(0,0,0,0.28)'),
      },
    });
    this.demoEntities.push(entity);

    if (options.collide !== false) {
      this.demoColliders.push({
        minE: east - sx / 2,
        maxE: east + sx / 2,
        minN: north - sy / 2,
        maxN: north + sy / 2,
        topU: bottomUp + sz,
        bottomU: bottomUp,
      });
    }
    return entity;
  }

  _addDemoCylinder(east, north, bottomUp, length, topRadius, bottomRadius, colorCss) {
    const center = this._demoLocalToWorld(east, north, bottomUp + length / 2);
    const entity = this.viewer.entities.add({
      position: center,
      cylinder: {
        length,
        topRadius,
        bottomRadius,
        material: Cesium.Color.fromCssColorString(colorCss),
      },
    });
    this.demoEntities.push(entity);
    return entity;
  }

  _createHeightRulerMaterial() {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#142033';
    ctx.fillRect(0, 0, 512, 512);

    // Subtle vertical stripes
    ctx.fillStyle = 'rgba(255,255,255,0.03)';
    for (let x = 0; x < 512; x += 32) {
      ctx.fillRect(x, 0, 16, 512);
    }

    // Ruler spans 0.0 m (bottom) to 3.0 m (top)
    const maxM = 3.0;
    const drawMark = (meters, label, color, thick = false) => {
      const y = 512 - (meters / maxM) * 512;
      ctx.fillStyle = color;
      ctx.fillRect(0, y - (thick ? 3 : 1), 512, thick ? 6 : 2);
      ctx.font = thick ? 'bold 26px sans-serif' : '600 20px sans-serif';
      ctx.fillStyle = color;
      ctx.fillText(label, 20, y - 8);
    };

    drawMark(0.5, '50 cm — Bench Seat', '#94a3b8');
    drawMark(1.05, '105 cm — Crouch Eyes', '#f59e0b', true);
    drawMark(1.46, '146 cm — Sedan Roof', '#cbd5e1');
    drawMark(1.68, '168 cm — YOUR EYE LEVEL', '#38bdf8', true);
    drawMark(1.80, '180 cm — YOUR HEAD TOP', '#34d399', true);
    drawMark(2.10, '210 cm — Standard Door', '#e2e8f0');
    drawMark(2.60, '260 cm — Shop Awning', '#94a3b8');

    return new Cesium.ImageMaterialProperty({
      image: canvas,
      transparent: false,
    });
  }

  _buildDemoArchitecture() {
    // 1. Plaza stone floor (80m x 80m, slightly above ellipsoid so no z-fighting)
    this._addDemoBox(0, 0, -0.25, 86, 86, 0.25, '#334155', { collide: false });
    // Central light stone square (28m x 28m)
    this._addDemoBox(0, 4, -0.02, 28, 28, 0.04, '#64748b', { collide: false });
    // Street roadway running East-West at north = -14m
    this._addDemoBox(0, -15, -0.01, 84, 9, 0.03, '#1e293b', { collide: false });
    // Crosswalk stripes (real 3m long x 0.5m wide)
    for (let i = -3; i <= 3; i++) {
      this._addDemoBox(i * 1.1, -15, 0.02, 0.55, 3.6, 0.02, '#e2e8f0', { collide: false });
    }
    // Sidewalk curb (15 cm high!)
    this._addDemoBox(0, -9.8, 0, 84, 1.4, 0.15, '#94a3b8', { outline: true });

    // 2. 180 cm Calibration Height Wall (6m North of spawn)
    this._addDemoBox(0, 7.5, 0, 3.8, 0.35, 3.0, '#1e293b', {
      material: this._createHeightRulerMaterial(),
      outline: true,
    });

    // 3. Walkable 10-Step Grand Staircase & Elevated Overlook Terrace (East side)
    // Each step: 20 cm rise, 45 cm tread => rises to 2.0 m terrace!
    for (let step = 0; step < 10; step++) {
      const h = (step + 1) * 0.20;
      const eastPos = 10.5 + step * 0.45;
      this._addDemoBox(eastPos, 4, 0, 0.48, 4.5, h, step % 2 === 0 ? '#cbd5e1' : '#94a3b8', {
        outline: true,
      });
    }
    // Overlook Terrace Deck at +2.0 m
    this._addDemoBox(18.0, 4, 0, 6.2, 10.0, 2.0, '#64748b', { outline: true });
    // Low safety parapet around terrace (1.05 m waist height)
    this._addDemoBox(20.95, 4, 2.0, 0.25, 10.0, 1.05, '#cbd5e1');
    this._addDemoBox(18.0, 8.85, 2.0, 6.2, 0.25, 1.05, '#cbd5e1');
    this._addDemoBox(18.0, -0.85, 2.0, 6.2, 0.25, 1.05, '#cbd5e1');

    // 4. True-to-Scale Buildings around the plaza (3.2m per floor, 2.1m doorways)
    // North Building (4 stories = 13.5m tall)
    this._addDemoBox(0, 24, 0, 24, 10, 13.5, '#475569', { outline: true });
    // Shopfront ground-floor facade accent & doorway (2.1m tall x 1.1m wide)
    this._addDemoBox(0, 18.92, 0, 1.15, 0.16, 2.10, '#0f172a', { collide: false });
    this._addDemoBox(0, 18.88, 2.15, 1.6, 0.18, 0.14, '#e2e8f0', { collide: false });
    // Shop awning at 2.65m height (walkable underneath!)
    this._addDemoBox(0, 18.1, 2.65, 8.0, 1.8, 0.12, '#dc2626', { collide: false });
    // Upper floor windows
    for (let floor = 1; floor <= 3; floor++) {
      for (let wx = -8; wx <= 8; wx += 4) {
        this._addDemoBox(wx, 18.96, floor * 3.2 + 0.9, 1.8, 0.1, 1.7, '#93c5fd', { collide: false });
      }
    }

    // West Building (5 stories = 16.5m)
    this._addDemoBox(-23, 6, 0, 11, 24, 16.5, '#64748b', { outline: true });
    this._addDemoBox(-17.42, 6, 0, 0.16, 1.15, 2.10, '#0f172a', { collide: false });
    this._addDemoBox(-16.5, 6, 2.70, 1.8, 7.5, 0.12, '#2563eb', { collide: false });

    // South Building across the street (6 stories = 20m)
    this._addDemoBox(-10, -29, 0, 18, 12, 20.0, '#334155', { outline: true });
    this._addDemoBox(14, -29, 0, 16, 12, 14.5, '#475569', { outline: true });

    // 5. True-to-Scale Sedan Cars on the street (4.5m x 1.82m x 1.46m tall)
    const addCar = (e, n, color) => {
      // Lower body (0.88m)
      this._addDemoBox(e, n, 0.22, 4.5, 1.82, 0.68, color, { outline: true });
      // Cabin (up to 1.46m — shorter than a 180 cm person!)
      this._addDemoBox(e - 0.15, n, 0.90, 2.35, 1.56, 0.56, '#1e293b', { outline: true });
      // Wheels
      this._addDemoCylinder(e - 1.35, n - 0.85, 0, 0.24, 0.34, 0.34, '#0f172a');
      this._addDemoCylinder(e + 1.35, n - 0.85, 0, 0.24, 0.34, 0.34, '#0f172a');
    };
    addCar(-7.5, -13.0, '#ef4444');
    addCar(8.5, -16.8, '#3b82f6');

    // 6. Park Benches (0.45m seat height, 1.8m wide)
    const addBench = (e, n) => {
      this._addDemoBox(e, n, 0.42, 1.8, 0.52, 0.08, '#b45309', { outline: true });
      this._addDemoBox(e, n + 0.24, 0.45, 1.8, 0.08, 0.45, '#92400e', { collide: false });
      this._addDemoBox(e - 0.72, n, 0, 0.1, 0.45, 0.42, '#1e293b', { collide: false });
      this._addDemoBox(e + 0.72, n, 0, 0.1, 0.45, 0.42, '#1e293b', { collide: false });
    };
    addBench(-6.5, 3.5);
    addBench(-6.5, 9.5);
    addBench(6.5, -4.5);

    // 7. Streetlamps (5.2m tall) & Trees (6.5m tall)
    const lampSpots = [[-9, -8.5], [9, -8.5], [-9, 13], [9, 13]];
    for (const [le, ln] of lampSpots) {
      this._addDemoCylinder(le, ln, 0, 5.2, 0.06, 0.11, '#334155');
      this._addDemoBox(le, ln, 5.2, 0.45, 0.45, 0.25, '#fef08a', { collide: false });
    }

    const treeSpots = [[-12, -3], [-12, 11], [12, 14], [14, -7]];
    for (const [te, tn] of treeSpots) {
      this._addDemoCylinder(te, tn, 0, 2.4, 0.18, 0.26, '#78350f');
      this._addDemoCylinder(te, tn, 2.2, 4.2, 0.4, 2.2, '#15803d');
    }
  }

  /**
   * Sample ground height at a given Cartographic position (radians).
   * In Google 3D Maps mode: uses Cesium's scene.sampleHeight against the 3D tiles mesh.
   * In Demo mode: uses exact analytical heights for our 1:1 metric plaza & stairs.
   */
  sampleGroundHeight(cartographic, excludeObjects = [], currentFeetHeight = 0) {
    // Check generated walkable house interior floors first (seamless across clipped 3D doorways!)
    if (this.interiors) {
      const floorH = this.interiors.sampleFloorHeight(cartographic, currentFeetHeight);
      if (Number.isFinite(floorH)) return floorH;
    }

    if (this.mode === 'demo' && this.demoInverseEnu) {
      return this._sampleDemoGroundHeight(cartographic, currentFeetHeight);
    }

    const { scene } = this.viewer;
    if (!scene.sampleHeightSupported) return undefined;

    // Exclude both the player's own 3rd-person avatar AND all volumetric cloud layers
    // so ground sampling ALWAYS hits real terrain/buildings and never snaps to clouds!
    const allExcluded = this._excludedScratch;
    allExcluded.length = 0;
    for (let i = 0; i < excludeObjects.length; i++) allExcluded.push(excludeObjects[i]);
    for (let i = 0; i < this.weatherHeightExclusions.length; i++) {
      allExcluded.push(this.weatherHeightExclusions[i]);
    }

    const hidden = [];
    for (const obj of allExcluded) {
      if (obj && obj.show) {
        obj.show = false;
        hidden.push(obj);
      }
    }

    try {
      const h = scene.sampleHeight(cartographic, allExcluded);
      // Reject bogus low-LOD Earth-sphere chord hits (e.g. -8,900 m underground)
      if (Number.isFinite(h) && h > -450 && h < 9000) {
        return h;
      }
    } catch {
      // Ignore transient pick errors while tiles stream
    } finally {
      for (const obj of hidden) {
        obj.show = true;
      }
    }
    return undefined;
  }

  /**
   * 3D Raycast against loaded 3D Tiles (horizontal bumper check OR under-canopy road check).
   * Temporarily hides excluded objects (cars, avatar, weather clouds, borders) so rays only
   * intersect real world geometry.
   */
  pickFromRay3D(originCartesian, dirUnitCartesian, excludeObjects = []) {
    if (this.mode === 'demo') return null;
    const { scene } = this.viewer;
    if (!scene || typeof scene.pickFromRay !== 'function') return null;

    const allExcluded = this._excludedScratch;
    allExcluded.length = 0;
    for (let i = 0; i < excludeObjects.length; i++) allExcluded.push(excludeObjects[i]);
    for (let i = 0; i < this.weatherHeightExclusions.length; i++) {
      allExcluded.push(this.weatherHeightExclusions[i]);
    }

    const hidden = [];
    for (const obj of allExcluded) {
      if (obj && obj.show) {
        obj.show = false;
        hidden.push(obj);
      }
    }

    try {
      const ray = new Cesium.Ray(originCartesian, dirUnitCartesian);
      const hit = scene.pickFromRay(ray, allExcluded);
      if (hit && hit.position) {
        const distance = Cesium.Cartesian3.distance(originCartesian, hit.position);
        if (Number.isFinite(distance)) {
          return { position: hit.position, distance };
        }
      }
    } catch {
      // Ignore transient raycast errors while tiles stream
    } finally {
      for (const obj of hidden) {
        obj.show = true;
      }
    }
    return null;
  }

  /**
   * Sample the actual road/ground height BELOW an overhead obstruction (tree canopy,
   * bridge, overpass, or awning) by casting a downward 3D ray starting from maxCeilingHeight.
   */
  sampleGroundBelow(cartographic, maxCeilingHeight, excludeObjects = []) {
    if (this.mode === 'demo') {
      return this.sampleGroundHeight(cartographic, excludeObjects, maxCeilingHeight - 1.5);
    }
    const origin = Cesium.Cartesian3.fromRadians(
      cartographic.longitude,
      cartographic.latitude,
      maxCeilingHeight
    );
    const up = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(origin, new Cesium.Cartesian3());
    const down = Cesium.Cartesian3.negate(up, new Cesium.Cartesian3());
    const hit = this.pickFromRay3D(origin, down, excludeObjects);
    if (!hit) return undefined;
    const hitCarto = Cesium.Cartographic.fromCartesian(hit.position);
    if (!hitCarto || !Number.isFinite(hitCarto.height)) return undefined;
    if (hitCarto.height > -450 && hitCarto.height <= maxCeilingHeight + 0.08) {
      return hitCarto.height;
    }
    return undefined;
  }

  /**
   * Async high-detail ground sampling (traverses highest-LOD 3D tiles at a point).
   * Ideal for spawning, teleporting, and ground-snap rescue.
   */
  async sampleMostDetailedHeight(cartographic, excludeObjects = []) {
    if (this.mode === 'demo') {
      return this.sampleGroundHeight(cartographic, excludeObjects, 0);
    }

    const { scene } = this.viewer;
    if (!scene.sampleHeightSupported || typeof scene.sampleHeightMostDetailed !== 'function') {
      return this.sampleGroundHeight(cartographic, excludeObjects, 0);
    }

    const allExcluded = this.weatherHeightExclusions.length > 0
      ? [...excludeObjects, ...this.weatherHeightExclusions]
      : excludeObjects;

    const hidden = [];
    for (const obj of excludeObjects) {
      if (obj && obj.show) {
        obj.show = false;
        hidden.push(obj);
      }
    }

    try {
      const results = await scene.sampleHeightMostDetailed(
        [new Cesium.Cartographic(cartographic.longitude, cartographic.latitude, 0)],
        allExcluded
      );
      if (results && results[0] && Number.isFinite(results[0].height)) {
        const h = results[0].height;
        if (h > -450 && h < 9000) {
          return h;
        }
      }
    } catch {
      // Fallback to synchronous sampleHeight
    } finally {
      for (const obj of hidden) {
        obj.show = true;
      }
    }

    return this.sampleGroundHeight(cartographic, excludeObjects, 0);
  }

  areTilesLoaded() {
    if (this.mode === 'demo') return true;
    return Boolean(this.googleTileset && this.googleTileset.tilesLoaded);
  }

  _sampleDemoGroundHeight(cartographic, currentFeetHeight) {
    const worldPos = Cesium.Cartesian3.fromRadians(
      cartographic.longitude,
      cartographic.latitude,
      0
    );
    const local = Cesium.Matrix4.multiplyByPoint(
      this.demoInverseEnu,
      worldPos,
      new Cesium.Cartesian3()
    );

    const e = local.x;
    const n = local.y;
    const pad = 0.28; // Player shoulder radius

    let highestWalkable = 0.0;
    let blockedWall = null;

    for (const c of this.demoColliders) {
      if (e >= c.minE - pad && e <= c.maxE + pad && n >= c.minN - pad && n <= c.maxN + pad) {
        if (c.topU <= currentFeetHeight + HUMAN.MAX_STEP_UP) {
          if (c.topU > highestWalkable) {
            highestWalkable = c.topU;
          }
        } else {
          // Tall structure (wall/building/ledge above 1/3 player height)
          if (blockedWall === null || c.topU > blockedWall) {
            blockedWall = c.topU;
          }
        }
      }
    }

    // Return wall height if colliding with a building so player wall-slide detects it
    return blockedWall !== null ? blockedWall : DEMO_ORIGIN.approxHeight + highestWalkable;
  }

  /**
   * Geocode a place query or "lat, lon" string into { name, lat, lon }.
   */
  async geocodeQuery(query) {
    const trimmed = (query || '').trim();
    if (!trimmed) throw new Error('Enter a city, address, or coordinates.');

    // 1. Direct "lat, lon" parser
    const coordMatch = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)$/);
    if (coordMatch) {
      const lat = parseFloat(coordMatch[1]);
      const lon = parseFloat(coordMatch[2]);
      if (lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
        return {
          name: `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
          lat,
          lon,
          headingDeg: 0,
        };
      }
    }

    // 2. If user provided a Google Maps API key, try Google Geocoding API first
    if (this.googleApiKey) {
      try {
        const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(trimmed)}&key=${encodeURIComponent(this.googleApiKey)}`;
        const res = await fetch(url);
        if (res.ok) {
          const data = await res.json();
          if (data.status === 'OK' && data.results && data.results.length > 0) {
            const first = data.results[0];
            return {
              name: first.formatted_address.split(',').slice(0, 2).join(', '),
              lat: first.geometry.location.lat,
              lon: first.geometry.location.lng,
              headingDeg: 0,
            };
          }
        }
      } catch {
        // Fall through to Nominatim if Geocoding API isn't enabled on the key
      }
    }

    // 3. Fallback: OpenStreetMap Nominatim
    const nomUrl = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(trimmed)}`;
    const res = await fetch(nomUrl, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error('Location search failed. Try pasting "lat, lon" coordinates.');
    const results = await res.json();
    if (!results || results.length === 0) {
      throw new Error(`Could not find "${trimmed}". Try a nearby city or coordinates.`);
    }
    const r = results[0];
    return {
      name: (r.display_name || trimmed).split(',').slice(0, 2).join(', '),
      lat: parseFloat(r.lat),
      lon: parseFloat(r.lon),
      headingDeg: 0,
    };
  }
}
