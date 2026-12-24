/**
 * WalkTheWorld — High-Performance Volumetric 3D Weather & Radar Cloud Engine
 *
 * Combines live RainViewer precipitation radar & infrared satellite tiles with a
 * 3x3 spatial Open-Meteo meteorological grid (low/mid/high clouds, temp, dew point,
 * humidity, precipitation, wind) to render realistic, physically positioned 3D clouds:
 *
 *  - Zero CloudCollection (fixes iOS Safari / WebKit non-OIT boundingVolume crash
 *    and eliminates expensive per-pixel 3D raymarching for huge FPS gains).
 *  - Pre-baked seamless tileable 256x256 FBM + cauliflower-billow noise texture
 *    (3-5 GPU texture lookups per pixel instead of 45+ procedural ALU octaves!).
 *  - Earth-curved 360 km x 360 km stretched geodesic volumetric cloud strata with
 *    3D undulating cumulus-top mesh, solid 100% overcast blanket, RainViewer storm
 *    shading, and sunlit bump-mapped cloud tops when you grow taller and rise above.
 *  - Auto-re-anchors to true settled ground elevation & strictly disables cloud mist
 *    near ground level so streets stay crystal-clear.
 */

const Cesium = window.Cesium;

const RAINVIEWER_API = 'https://api.rainviewer.com/public/weather-maps.json';
const OPEN_METEO_API = 'https://api.open-meteo.com/v1/forecast';

const WMO_LABELS = {
  0: 'Clear',
  1: 'Mostly Clear',
  2: 'Partly Cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Rime Fog',
  51: 'Light Drizzle',
  53: 'Drizzle',
  55: 'Heavy Drizzle',
  61: 'Light Rain',
  63: 'Rain',
  65: 'Heavy Rain',
  71: 'Light Snow',
  73: 'Snow',
  75: 'Heavy Snow',
  77: 'Snow Grains',
  80: 'Rain Showers',
  81: 'Showers',
  82: 'Heavy Showers',
  85: 'Snow Showers',
  86: 'Heavy Snow',
  95: 'Thunderstorm',
  96: 'Storm & Hail',
  99: 'Severe Storm',
};

/**
 * Ultra-fast WebGL2-native volumetric cloud deck shader using pre-baked seamless
 * tileable FBM + cauliflower billow noise texture (u_noiseTex) + live spatial
 * radar/Open-Meteo weather map (u_dataTex).
 */
const CLOUD_DECK_SHADER = `
vec3 wtwTex(vec2 p) {
  // Seamless infinite tiling with exact continuous mipmap derivatives (even under CLAMP_TO_EDGE)
  return textureGrad(u_noiseTex, fract(p), dFdx(p), dFdy(p)).rgb;
}

float wtwSampleField(vec2 uv, vec2 drift) {
  vec2 scale = (u_isCirrus > 0.5) ? vec2(4.2, 10.5) : vec2(5.6, 5.6);
  vec2 p = uv * scale + drift;
  vec3 n1 = wtwTex(p);
  vec2 warp = (n1.rb - 0.5) * (u_isCirrus > 0.5 ? 0.24 : 0.18);
  vec3 n2 = wtwTex(p * 2.05 + warp - drift * 0.55);
  // Blend macro FBM (r) + sculpted cauliflower cumulus billows (g) + wispy edge detail (b)
  return clamp(n1.r * 0.40 + n2.g * 0.44 + n2.b * 0.16, 0.0, 1.0);
}

czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material material = czm_getDefaultMaterial(materialInput);

  vec2 st = materialInput.st;
  vec2 centered = (st - 0.5) * 2.0;
  float radial = length(centered);
  if (radial >= 1.04 || u_globalFade <= 0.002) {
    material.alpha = 0.0;
    return material;
  }

  vec4 wx = texture(u_dataTex, clamp(st, 0.005, 0.995));
  float totalC = wx.r;
  float highD = wx.g;
  float rain = wx.b;

  float cover = (u_isCirrus > 0.5) ? highD : totalC;
  if (cover < 0.04) {
    material.alpha = 0.0;
    return material;
  }

  // Wind drift + per-layer horizontal parallax so stacked strata have genuine 3D volume
  vec2 drift = vec2(u_windX, u_windY) * u_time + vec2(u_layerNorm * 0.11, -u_layerNorm * 0.07);
  vec3 macroSample = wtwTex(st * 2.6 + drift * 0.45);
  float broad = macroSample.r;

  // Organic FBM breakup of outer weather-front boundary (no hard geometric circle)
  float edgeFade = 1.0 - smoothstep(0.66, 0.98, radial + (broad - 0.5) * 0.24);
  if (edgeFade <= 0.002) {
    material.alpha = 0.0;
    return material;
  }

  float field = wtwSampleField(st, drift);
  float overcast = smoothstep(0.74, 0.95, cover);
  float alpha = 0.0;
  float billow = clamp(field * 0.74 + broad * 0.26, 0.0, 1.0);

  if (u_isCirrus > 0.5) {
    float thresh = mix(0.68, 0.38, clamp(cover, 0.0, 1.0));
    float wisps = smoothstep(thresh, thresh + 0.25, billow);
    alpha = wisps * (0.22 + 0.34 * cover);
  } else {
    float layerPinch = mix(0.0, 0.16, u_layerNorm);
    float thresh = mix(0.68, 0.15, clamp(cover, 0.0, 1.0)) + layerPinch * (1.0 - overcast * 0.65);
    float softEdge = mix(0.24, 0.14, overcast);
    float shape = smoothstep(thresh, thresh + softEdge, billow);

    // At 90-100% overcast, lower & core strata seal into a solid continuous cloud blanket
    // while upper crown layers sculpt bright billowing sunlit cumulus domes on top!
    float isCrown = smoothstep(0.55, 0.94, u_layerNorm);
    float solidSeal = overcast * (1.0 - 0.58 * isCrown);
    float layerAlpha = max(shape * (0.56 + 0.42 * cover), solidSeal * (0.90 + 0.10 * broad));

    float crownBillow = smoothstep(0.24, 0.72, field * 0.84 + broad * 0.16);
    layerAlpha = mix(layerAlpha, max(shape, overcast * (0.28 + 0.72 * crownBillow)), isCrown * 0.75);

    alpha = clamp(layerAlpha, 0.0, 0.97);
  }

  // Smooth pass-through fade + soft 3D player clearing radius so transitioning through clouds
  // is crystal-clear and effortless while keeping street-level skies 100% solid overcast!
  float altDist = abs(u_camAltM - u_layerAltM);
  float passFade = (u_isCirrus > 0.5)
    ? smoothstep(90.0, 520.0, altDist)
    : smoothstep(14.0, 115.0, altDist);

  float clearFade = 1.0;
  if (u_clearRadiusM > 1.0) {
    vec2 dHorizM = (st - vec2(u_camU, u_camV)) * 360000.0;
    float dist3D = length(vec3(dHorizM, altDist));
    // Feather organically with cloud noise so the parting edge looks like natural wispy clouds
    float noisyDist = dist3D + (billow - 0.5) * u_clearRadiusM * 0.42;
    clearFade = smoothstep(u_clearRadiusM * 0.48, u_clearRadiusM * 1.15, noisyDist);
  }

  alpha *= edgeFade * passFade * clearFade * u_globalFade;
  if (alpha <= 0.002) {
    material.alpha = 0.0;
    return material;
  }

  // Real astronomical solar elevation palette
  float dayF = clamp((u_sunElev + 0.08) / 0.36, 0.0, 1.0);
  float twiF = exp(-pow((u_sunElev - 0.03) / 0.16, 2.0));

  // ---- 1. BELOW-CLOUD UNDERSIDE LIGHTING ----
  vec3 fairBaseCol = vec3(0.87, 0.90, 0.95);
  vec3 overcastBaseCol = vec3(0.56, 0.61, 0.68);
  vec3 stormBaseCol = vec3(0.29, 0.34, 0.42);

  vec3 belowCol = mix(fairBaseCol, overcastBaseCol, overcast * 0.85);
  belowCol = mix(belowCol, stormBaseCol, clamp(rain * 1.15, 0.0, 0.90));

  float undersideRelief = mix(0.68, 1.20, smoothstep(0.16, 0.86, billow));
  float transmit = pow(clamp(1.0 - cover * 0.62 + billow * 0.38, 0.0, 1.0), 2.0) * (0.18 + 0.14 * u_layerNorm);
  belowCol = belowCol * undersideRelief + vec3(transmit);

  // ---- 2. ABOVE-CLOUD SUNLIT BILLOWING SEA-OF-CLOUDS LIGHTING ----
  // Skip extra gradient texture taps completely when walking below the clouds!
  vec3 col = belowCol;
  if (u_cameraAbove > 0.02) {
    vec3 sunDir = normalize(vec3(u_sunEast, u_sunNorth, max(0.08, u_sunUp)));
    float eps = 0.0045;
    vec2 pTop = st * 11.48 + drift * 0.45;
    float hC = wtwTex(pTop).g;
    float hR = wtwTex(pTop + vec2(eps * 11.48, 0.0)).g;
    float hU = wtwTex(pTop + vec2(0.0, eps * 11.48)).g;
    float gx = (hR - hC) * 9.0;
    float gy = (hU - hC) * 9.0;
    vec3 bumpN = normalize(vec3(-gx, -gy, 1.0));

    float ndl = clamp(dot(bumpN, sunDir) * 0.70 + 0.30, 0.0, 1.0);
    vec3 sunlitCrest = vec3(1.0, 0.996, 0.988);
    vec3 valleyShadow = vec3(0.54, 0.64, 0.80);
    float domeLit = smoothstep(0.14, 0.86, ndl * 0.62 + billow * 0.38);
    vec3 aboveCol = mix(valleyShadow, sunlitCrest, domeLit);

    aboveCol *= mix(0.80, 1.04, u_layerNorm);
    aboveCol = mix(aboveCol, vec3(0.75, 0.79, 0.86), clamp(rain * 0.40, 0.0, 0.40));
    col = mix(belowCol, aboveCol, u_cameraAbove);
  }

  // Real-world Day / Golden-Hour Sunset / Moonlit Night atmospheric tint
  vec3 dayLight = vec3(1.0, 0.99, 0.98);
  vec3 nightLight = vec3(0.15, 0.19, 0.29);
  vec3 twilightTint = mix(vec3(1.05, 0.62, 0.42), vec3(1.12, 0.78, 0.50), u_cameraAbove);

  vec3 envLight = mix(nightLight, dayLight, dayF);
  envLight = mix(envLight, twilightTint, twiF * 0.72);
  col *= envLight;

  if (u_isCirrus > 0.5) {
    col = mix(col, vec3(0.98, 0.99, 1.0) * envLight, 0.55);
  }

  material.diffuse = clamp(col, 0.0, 1.0);
  // Target ~60% combined opacity (40% transparent) across stacked strata so world shows through clouds
  material.alpha = clamp(alpha * u_opacityScale, 0.0, 0.60);
  return material;
}
`;

/**
 * Single-draw-call planetary cloud sphere shader (visible at giant/orbital scale
 * from ~16 km up to 1,500 km). Renders live worldwide Open-Meteo 162-point global
 * cloud cover + live RainViewer Zoom-2 worldwide precipitation radar with swirling
 * detail noise and real astronomical day/terminator/night solar illumination!
 */
const GLOBAL_CLOUD_SHADER = `
vec3 wtwGlobalTex(vec2 p) {
  return textureGrad(u_noiseTex, fract(p), dFdx(p), dFdy(p)).rgb;
}

czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material material = czm_getDefaultMaterial(materialInput);

  if (u_globalAlpha <= 0.005) {
    material.alpha = 0.0;
    return material;
  }

  vec2 st = materialInput.st;
  // Equirectangular sample of live worldwide weather texture: R=cloudCover, G=rainRadar
  vec4 wx = texture(u_globalTex, vec2(fract(st.x), clamp(st.y, 0.004, 0.996)));
  float cover = wx.r;
  float rain = wx.g;

  if (cover < 0.05 && rain < 0.05) {
    material.alpha = 0.0;
    return material;
  }

  // Trade-wind / jet-stream planetary swirl & crisp cloud filament detail
  float lat = (st.y - 0.5) * 3.14159265;
  float lon = (st.x - 0.5) * 6.28318530;
  vec2 drift = vec2(u_time * 0.00055 * (1.0 - 0.5 * abs(sin(lat))), u_time * 0.00012);

  vec2 detailUv = vec2(st.x * 16.0, st.y * 8.0) + drift;
  vec3 n1 = wtwGlobalTex(detailUv);
  vec2 swirl = (n1.rb - 0.5) * 0.22;
  vec3 n2 = wtwGlobalTex(detailUv * 2.15 + swirl - drift * 0.6);

  float detail = clamp(n1.r * 0.45 + n2.g * 0.40 + n2.b * 0.15, 0.0, 1.0);
  float effCover = clamp(max(cover, rain * 1.15), 0.0, 1.0);
  float overcast = smoothstep(0.70, 0.95, effCover);

  float thresh = mix(0.68, 0.12, effCover);
  float shape = smoothstep(thresh, thresh + 0.22, detail);
  float cloudDensity = max(shape * (0.58 + 0.42 * effCover), overcast * (0.76 + 0.24 * detail));

  // Real astronomical planetary day / twilight terminator / night lighting in ECEF
  float cosLat = cos(lat);
  vec3 surfN = vec3(cosLat * cos(lon), cosLat * sin(lon), sin(lat));
  vec3 sunDir = normalize(vec3(u_sunX, u_sunY, u_sunZ));
  float sunDot = dot(surfN, sunDir);

  // High-contrast NASA-style satellite cloud brightness so clouds pop crisply over dark oceans!
  float dayF = clamp((sunDot + 0.18) / 0.28, 0.0, 1.0);
  float twiF = exp(-pow((sunDot + 0.02) / 0.15, 2.0));

  // Pure bright cotton-white albedo (never muddy blue-grey blending into water)
  vec3 cloudBase = mix(vec3(0.95, 0.97, 1.0), vec3(1.0, 1.0, 1.0), smoothstep(0.20, 0.80, detail + rain * 0.35));
  vec3 dayLight = vec3(1.0, 1.0, 1.0);
  // Silvery moonlit cloud visibility on the night hemisphere so storms remain clearly distinguishable from ocean
  vec3 nightLight = vec3(0.42, 0.46, 0.54);
  vec3 twiLight = vec3(1.06, 0.88, 0.74);

  vec3 env = mix(nightLight, dayLight, dayF);
  env = mix(env, twiLight, twiF * 0.55);

  vec3 finalCol = cloudBase * env;
  // Bright dense white-silver storm cores on live precipitation radar
  finalCol = mix(finalCol, vec3(1.0, 0.99, 0.97) * max(env, vec3(0.58)), clamp(rain * 0.45, 0.0, 0.45));

  // Gently soften polar distortion right at exact ±90° poles
  float poleFade = smoothstep(0.0, 0.035, st.y) * smoothstep(1.0, 0.965, st.y);

  // Soft 3D clearing pocket around the player while transitioning through the 14 km orbital cloud layer
  float globalClear = 1.0;
  if (u_globalClearRad > 0.0001) {
    vec3 camDir = normalize(vec3(u_camDirX, u_camDirY, u_camDirZ));
    float angDist = acos(clamp(dot(surfN, camDir), -1.0, 1.0));
    float noisyAng = angDist + (detail - 0.5) * u_globalClearRad * 0.45;
    globalClear = smoothstep(u_globalClearRad * 0.45, u_globalClearRad * 1.15, noisyAng);
  }

  // 60% max opacity (40% transparent) so continents & oceans remain visible right through bright white clouds!
  float finalAlpha = clamp(pow(cloudDensity, 0.78) * u_globalAlpha * globalClear * (0.65 + 0.35 * poleFade) * 0.60, 0.0, 0.60);
  material.diffuse = clamp(finalCol, 0.0, 1.0);
  material.alpha = finalAlpha;
  return material;
}
`;

export class WeatherManager {
  constructor(viewer, world) {
    this.viewer = viewer;
    this.world = world || null;
    this.isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || window.innerWidth <= 768;

    this.elImmersion = document.getElementById('cloudImmersion');

    // Pre-bake seamless tileable 256x256 FBM + cauliflower cumulus noise texture once
    this.noiseCanvas = this._createTileableCloudNoiseCanvas(256);

    this.deckPrimitives = []; // { primitive, material, altM, layerNorm, isCirrus }

    // Global planetary weather sphere (lazily built once player rises high / giant scale)
    this.globalPrimitive = null;
    this.globalMaterial = null;
    this._globalFetchStarted = false;
    this._globalLastFetchMs = 0;

    this.lastFetchLat = null;
    this.lastFetchLon = null;
    this.lastFetchTime = 0;
    this._fetchSeq = 0;

    // Cached weather payload so we can quickly re-anchor cloud altitudes if terrain height settles
    this._lastMeteo = null;
    this._lastRadar = null;
    this.baseGroundM = 0;
    this.deckCenterLat = 0;
    this.deckCenterLon = 0;

    // Live meteorological state
    this.summaryText = 'Syncing...';
    this.cloudCoverPct = 0;
    this.centerTotalCover = 0;
    this.centerRain = 0;
    this.radarSourceActive = false;
    this.baseAltM = 1200;
    this.topAltM = 2200;
    this.baseAglM = 1200;
    this.windSpeedMs = 4.0;
    this.windDirRad = 0;
    this._timeSec = 0;
    this._lastSunElev = 0.5;
    this._lastImmersion = -1;
  }

  getSummary() {
    return this.summaryText;
  }

  /**
   * Generate a seamless periodic tileable 256x256 RGBA cloud noise texture once:
   *   R: 4-octave tileable macro FBM
   *   G: 3-octave ridged cauliflower cumulus billow domes
   *   B: 2-octave fine turbulent cloud wisps
   *   A: 255 (always opaque — zero premultiplied alpha distortion)
   */
  _createTileableCloudNoiseCanvas(size) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(size, size);
    const data = img.data;

    const hash2 = (ix, iy, period, seed) => {
      const wx = ((ix % period) + period) % period;
      const wy = ((iy % period) + period) % period;
      let h = (wx * 374761393 + wy * 668265263 + seed * 1442695041) | 0;
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    };

    const samplePeriodic = (u, v, period, seed) => {
      const x = u * period;
      const y = v * period;
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      const fx = x - ix;
      const fy = y - iy;
      const sx = fx * fx * (3 - 2 * fx);
      const sy = fy * fy * (3 - 2 * fy);
      const a = hash2(ix, iy, period, seed);
      const b = hash2(ix + 1, iy, period, seed);
      const c = hash2(ix, iy + 1, period, seed);
      const d = hash2(ix + 1, iy + 1, period, seed);
      return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
    };

    let idx = 0;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;

        // R: 4-octave tileable macro cloud FBM
        const fbm =
          samplePeriodic(u, v, 4, 11) * 0.50 +
          samplePeriodic(u, v, 8, 23) * 0.27 +
          samplePeriodic(u, v, 16, 37) * 0.15 +
          samplePeriodic(u, v, 32, 53) * 0.08;

        // G: Sculpted ridged/cauliflower cumulus domes
        const b1 = 1 - Math.abs(samplePeriodic(u, v, 6, 71) * 2 - 1);
        const b2 = 1 - Math.abs(samplePeriodic(u, v, 12, 89) * 2 - 1);
        const b3 = 1 - Math.abs(samplePeriodic(u, v, 24, 107) * 2 - 1);
        const billow = b1 * b1 * 0.52 + b2 * b2 * 0.32 + b3 * b3 * 0.16;

        // B: Fine edge wisps
        const wisps =
          samplePeriodic(u, v, 16, 131) * 0.62 +
          samplePeriodic(u, v, 32, 157) * 0.38;

        data[idx++] = Math.min(255, Math.max(0, Math.round(fbm * 255)));
        data[idx++] = Math.min(255, Math.max(0, Math.round(billow * 255)));
        data[idx++] = Math.min(255, Math.max(0, Math.round(wisps * 255)));
        data[idx++] = 255;
      }
    }

    ctx.putImageData(img, 0, 0);
    return canvas;
  }

  /**
   * Refresh real-time radar & volumetric cloud deck when player spawns, teleports,
   * moves > 18 km from last weather center, settles on much higher/lower terrain,
   * or after 10 minutes.
   */
  maybeUpdateForLocation(latDeg, lonDeg, groundHeightM = 0, force = false) {
    if (!Number.isFinite(latDeg) || !Number.isFinite(lonDeg)) return;

    const safeGround = Math.max(0, groundHeightM || 0);
    const now = Date.now();
    const ageMs = now - this.lastFetchTime;
    let distKm = Infinity;
    if (this.lastFetchLat !== null && this.lastFetchLon !== null) {
      const dLat = (latDeg - this.lastFetchLat) * 111.32;
      const dLon = (lonDeg - this.lastFetchLon) * 111.32 * Math.cos((latDeg * Math.PI) / 180);
      distKm = Math.hypot(dLat, dLon);
    }

    // If terrain height settled dramatically (e.g. mountain spawn went from 20m -> 1,250m)
    // re-anchor the existing weather data immediately without re-fetching network APIs!
    if (!force && distKm < 18 && ageMs < 10 * 60 * 1000) {
      if (this._lastMeteo && Math.abs(safeGround - this.baseGroundM) > 85) {
        this._rebuildWeatherSystem(
          this.lastFetchLat,
          this.lastFetchLon,
          safeGround,
          this._lastMeteo,
          this._lastRadar
        );
      }
      return;
    }

    this.lastFetchLat = latDeg;
    this.lastFetchLon = lonDeg;
    this.lastFetchTime = now;
    this._fetchAndBuildClouds(latDeg, lonDeg, safeGround);
  }

  async _fetchAndBuildClouds(latDeg, lonDeg, baseGroundM) {
    const seq = ++this._fetchSeq;
    this.summaryText = 'Syncing radar...';

    try {
      const [meteoGrid, radarData] = await Promise.all([
        this._fetchOpenMeteoSpatialGrid(latDeg, lonDeg),
        this._fetchRainViewerTiles(latDeg, lonDeg),
      ]);

      if (seq !== this._fetchSeq) return; // Superseded by newer teleport

      this._lastMeteo = meteoGrid;
      this._lastRadar = radarData;
      this._rebuildWeatherSystem(latDeg, lonDeg, baseGroundM, meteoGrid, radarData);
    } catch (err) {
      console.warn('Weather sync fallback:', err);
      if (seq === this._fetchSeq) {
        this.summaryText = 'Unavailable';
      }
    }
  }

  /**
   * Query Open-Meteo for a 3x3 real geographic spatial grid (~36 km x 36 km)
   * including temperature, dew point, humidity, low/mid/high clouds, precip & wind.
   */
  async _fetchOpenMeteoSpatialGrid(centerLat, centerLon) {
    const dLat = 0.16;
    const cosLat = Math.max(0.15, Math.cos((centerLat * Math.PI) / 180));
    const dLon = Math.min(1.0, 0.16 / cosLat);

    const lats = [];
    const lons = [];
    const offsets = [-1, 0, 1];
    for (const r of offsets) {
      for (const c of offsets) {
        lats.push(Math.max(-85, Math.min(85, centerLat + r * dLat)).toFixed(4));
        let lo = centerLon + c * dLon;
        if (lo > 180) lo -= 360;
        if (lo < -180) lo += 360;
        lons.push(lo.toFixed(4));
      }
    }

    const url =
      `${OPEN_METEO_API}?latitude=${lats.join(',')}&longitude=${lons.join(',')}` +
      `&current=cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,` +
      `temperature_2m,dew_point_2m,relative_humidity_2m,precipitation,rain,snowfall,` +
      `weather_code,wind_speed_10m,wind_direction_10m`;

    const res = await fetch(url);
    if (!res.ok) return null;
    const raw = await res.json();
    const list = Array.isArray(raw) ? raw : [raw];
    if (list.length === 0) return null;

    const grid = [];
    for (let r = 0; r < 3; r++) {
      const row = [];
      for (let c = 0; c < 3; c++) {
        const idx = Math.min(r * 3 + c, list.length - 1);
        const cur = list[idx]?.current || {};
        row.push({
          total: (cur.cloud_cover ?? 0) / 100,
          low: (cur.cloud_cover_low ?? cur.cloud_cover ?? 0) / 100,
          mid: (cur.cloud_cover_mid ?? 0) / 100,
          high: (cur.cloud_cover_high ?? 0) / 100,
          precip: (cur.precipitation ?? 0) + (cur.rain ?? 0) * 0.5 + (cur.snowfall ?? 0) * 0.5,
          code: cur.weather_code ?? 0,
          temp: cur.temperature_2m,
          dewPoint: cur.dew_point_2m,
          humidity: cur.relative_humidity_2m,
          windKmh: cur.wind_speed_10m ?? 12,
          windDir: cur.wind_direction_10m ?? 0,
        });
      }
      grid.push(row);
    }

    return { grid, dLat, dLon, center: grid[1][1] };
  }

  /**
   * Fetch live RainViewer precipitation radar & infrared satellite tiles covering
   * the regional cloud dome around the player.
   */
  async _fetchRainViewerTiles(centerLat, centerLon) {
    try {
      const res = await fetch(RAINVIEWER_API);
      if (!res.ok) return null;
      const meta = await res.json();
      const host = meta?.host || 'https://tilecache.rainviewer.com';

      const radarFrames = meta?.radar?.past;
      const satFrames = meta?.satellite?.infrared;
      const latestRadar = Array.isArray(radarFrames) && radarFrames.length > 0
        ? radarFrames[radarFrames.length - 1]
        : null;
      const latestSat = Array.isArray(satFrames) && satFrames.length > 0
        ? satFrames[satFrames.length - 1]
        : null;

      if (!latestRadar && !latestSat) return null;

      const zoom = 6;
      const spanDegLat = 160 / 111.32;
      const cosLat = Math.max(0.15, Math.cos((centerLat * Math.PI) / 180));
      const spanDegLon = Math.min(5.0, 160 / (111.32 * cosLat));

      const corners = [
        [centerLat - spanDegLat, centerLon - spanDegLon],
        [centerLat - spanDegLat, centerLon + spanDegLon],
        [centerLat + spanDegLat, centerLon - spanDegLon],
        [centerLat + spanDegLat, centerLon + spanDegLon],
      ];

      const tileKeys = new Map();
      for (const [la, lo] of corners) {
        const t = this._latLonToTile(la, lo, zoom);
        const key = `${t.x}_${t.y}`;
        if (!tileKeys.has(key)) tileKeys.set(key, { x: t.x, y: t.y });
      }

      const loadTile = (tileUrl, tx, ty) =>
        new Promise((resolve) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            try {
              const canvas = document.createElement('canvas');
              canvas.width = img.width;
              canvas.height = img.height;
              const ctx = canvas.getContext('2d', { willReadFrequently: true });
              ctx.drawImage(img, 0, 0);
              resolve({
                key: `${tx}_${ty}`,
                data: ctx.getImageData(0, 0, canvas.width, canvas.height).data,
                width: canvas.width,
                height: canvas.height,
                zoom,
              });
            } catch {
              resolve(null);
            }
          };
          img.onerror = () => resolve(null);
          img.src = tileUrl;
        });

      const radarMap = new Map();
      const satMap = new Map();
      const tasks = [];

      for (const { x, y } of tileKeys.values()) {
        if (latestRadar) {
          const url = `${host}${latestRadar.path}/256/${zoom}/${x}/${y}/2/1_1.png`;
          tasks.push(loadTile(url, x, y).then((t) => { if (t) radarMap.set(t.key, t); }));
        }
        if (latestSat) {
          const url = `${host}${latestSat.path}/256/${zoom}/${x}/${y}/0/0_0.png`;
          tasks.push(loadTile(url, x, y).then((t) => { if (t) satMap.set(t.key, t); }));
        }
      }

      await Promise.all(tasks);
      if (radarMap.size === 0 && satMap.size === 0) return null;
      return { radarMap, satMap, zoom };
    } catch {
      return null;
    }
  }

  _latLonToTile(latDeg, lonDeg, zoom) {
    const n = Math.pow(2, zoom);
    const latClamped = Math.max(-85.0511, Math.min(85.0511, latDeg));
    const latRad = (latClamped * Math.PI) / 180;
    const lonNorm = ((lonDeg + 180) % 360 + 360) % 360;
    const xf = (lonNorm / 360) * n;
    const yf = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
    return {
      x: Math.floor(xf) % n,
      y: Math.max(0, Math.min(n - 1, Math.floor(yf))),
      px: Math.max(0, Math.min(255, Math.floor((xf - Math.floor(xf)) * 256))),
      py: Math.max(0, Math.min(255, Math.floor((yf - Math.floor(yf)) * 256))),
    };
  }

  _sampleTileMap(tileMap, zoom, latDeg, lonDeg) {
    if (!tileMap || tileMap.size === 0) return 0;
    const t = this._latLonToTile(latDeg, lonDeg, zoom);
    const tile = tileMap.get(`${t.x}_${t.y}`);
    if (!tile) return 0;
    const idx = (t.py * tile.width + t.px) * 4;
    const r = tile.data[idx] || 0;
    const g = tile.data[idx + 1] || 0;
    const b = tile.data[idx + 2] || 0;
    const a = tile.data[idx + 3] || 0;
    if (a < 16) return 0;
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return Math.min(1, (a / 255) * (0.45 + 0.55 * lum));
  }

  _sampleMeteoBilinear(meteo, latDeg, lonDeg, centerLat, centerLon) {
    if (!meteo) return { total: 0, low: 0, mid: 0, high: 0, precip: 0 };
    const u = Math.max(0, Math.min(2, 1 + (lonDeg - centerLon) / meteo.dLon));
    const v = Math.max(0, Math.min(2, 1 + (latDeg - centerLat) / meteo.dLat));
    const c0 = Math.min(1, Math.floor(u));
    const r0 = Math.min(1, Math.floor(v));
    const fx = u - c0;
    const fy = v - r0;

    const lerpField = (key) => {
      const a = meteo.grid[r0][c0][key];
      const b = meteo.grid[r0][c0 + 1][key];
      const c = meteo.grid[r0 + 1][c0][key];
      const d = meteo.grid[r0 + 1][c0 + 1][key];
      return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
    };

    return {
      total: lerpField('total'),
      low: lerpField('low'),
      mid: lerpField('mid'),
      high: lerpField('high'),
      precip: lerpField('precip'),
    };
  }

  /**
   * Compute physically accurate real-world cloud base & thickness (AGL) from
   * temperature-dewpoint spread (Espy LCL formula) and actual cloud layer profile.
   */
  _computeRealCloudAltitudes(center) {
    if (!center) {
      return { baseAgl: 1100, thicknessM: 900 };
    }

    const temp = Number.isFinite(center.temp) ? center.temp : 15;
    const dew = Number.isFinite(center.dewPoint)
      ? center.dewPoint
      : temp - (100 - (center.humidity ?? 70)) * 0.2;
    const spread = Math.max(0.4, temp - dew);
    const lclAgl = 125 * spread;

    const isFog = center.code === 45 || center.code === 48;
    const isStorm = center.code >= 95;
    const isRain = center.precip > 0.1 || (center.code >= 51 && center.code <= 86);
    const isHeavyLow = center.low >= 0.65 || center.total >= 0.85 || (center.humidity ?? 0) >= 88;

    let baseAgl;
    let thicknessM;

    if (isFog) {
      baseAgl = Cesium.Math.clamp(lclAgl, 320, 520);
      thicknessM = 750;
    } else if (isStorm) {
      baseAgl = Cesium.Math.clamp(lclAgl, 520, 1250);
      thicknessM = 2800;
    } else if (isRain || isHeavyLow) {
      baseAgl = Cesium.Math.clamp(lclAgl, 460, 1200);
      thicknessM = Cesium.Math.clamp(
        1100 + center.low * 650 + Math.min(center.precip, 6) * 200,
        1100,
        2400
      );
    } else if (center.low >= 0.12 || center.total >= 0.2) {
      baseAgl = Cesium.Math.clamp(lclAgl, 850, 2100);
      thicknessM = 620 + Math.max(center.low, center.total) * 720;
    } else if (center.mid >= 0.14) {
      baseAgl = 2900;
      thicknessM = 1100;
    } else {
      baseAgl = 7400;
      thicknessM = 850;
    }

    return { baseAgl: Math.round(baseAgl), thicknessM: Math.round(thicknessM) };
  }

  _clearDeckPrimitives() {
    for (const item of this.deckPrimitives) {
      if (item.primitive && !item.primitive.isDestroyed()) {
        this.viewer.scene.primitives.remove(item.primitive);
      }
    }
    this.deckPrimitives = [];
    this._syncWorldExclusions();
  }

  _syncWorldExclusions() {
    if (this.world && typeof this.world.setWeatherExclusions === 'function') {
      const list = [];
      for (const item of this.deckPrimitives) {
        if (item.primitive) list.push(item.primitive);
      }
      if (this.globalPrimitive) {
        list.push(this.globalPrimitive);
      }
      this.world.setWeatherExclusions(list);
    }
  }

  /**
   * Build a 64x64 RGBA data texture spanning 360 km x 360 km around the player
   * encoding live RainViewer radar + IR satellite + Open-Meteo spatial cloud cover.
   */
  _buildSpatialWeatherTexture(centerLat, centerLon, halfSpanM, meteo, radarData) {
    const size = 64;
    const rawCanvas = document.createElement('canvas');
    rawCanvas.width = size;
    rawCanvas.height = size;
    const rawCtx = rawCanvas.getContext('2d');
    const imgData = rawCtx.createImageData(size, size);
    const px = imgData.data;

    const cosLat = Math.max(0.15, Math.cos((centerLat * Math.PI) / 180));
    const degPerM_Lat = 1 / 111320;
    const degPerM_Lon = 1 / (111320 * cosLat);

    let maxAnyCloud = 0;
    let maxHighCloud = 0;

    for (let y = 0; y < size; y++) {
      const v = 1 - y / (size - 1);
      const northM = (v - 0.5) * 2 * halfSpanM;
      const lat = Math.max(-85, Math.min(85, centerLat + northM * degPerM_Lat));

      for (let x = 0; x < size; x++) {
        const u = x / (size - 1);
        const eastM = (u - 0.5) * 2 * halfSpanM;
        let lon = centerLon + eastM * degPerM_Lon;
        if (lon > 180) lon -= 360;
        if (lon < -180) lon += 360;

        const m = this._sampleMeteoBilinear(meteo, lat, lon, centerLat, centerLon);
        const radarRain = radarData
          ? this._sampleTileMap(radarData.radarMap, radarData.zoom, lat, lon)
          : 0;
        const satCloud = radarData
          ? this._sampleTileMap(radarData.satMap, radarData.zoom, lat, lon)
          : 0;

        const rainIntensity = Math.min(1, Math.max(radarRain, Math.min(1, m.precip / 4.5)));
        const lowD = Math.min(1, Math.max(m.low, rainIntensity * 1.15, satCloud * 0.72));
        const highD = Math.min(1, m.high);
        const totalD = Math.min(1, Math.max(m.total, lowD, m.mid * 0.9, satCloud * 0.85));

        if (totalD > maxAnyCloud) maxAnyCloud = totalD;
        if (highD > maxHighCloud) maxHighCloud = highD;

        // Keep alpha = 255 so canvas blur/WebGL upload never premultiplies RGB channels
        const idx = (y * size + x) * 4;
        px[idx] = Math.round(totalD * 255);
        px[idx + 1] = Math.round(highD * 255);
        px[idx + 2] = Math.round(rainIntensity * 255);
        px[idx + 3] = 255;
      }
    }

    rawCtx.putImageData(imgData, 0, 0);

    const smoothCanvas = document.createElement('canvas');
    smoothCanvas.width = size;
    smoothCanvas.height = size;
    const sCtx = smoothCanvas.getContext('2d');
    if (typeof sCtx.filter === 'string') {
      sCtx.filter = 'blur(1.5px)';
    }
    sCtx.drawImage(rawCanvas, 0, 0);

    return { canvas: smoothCanvas, maxAnyCloud, maxHighCloud };
  }

  /**
   * Build an Earth-curved non-linearly stretched geodesic mesh at exact altitude altM
   * with 3D billowing cumulus-top vertex relief and a guaranteed BoundingSphere.
   */
  _createCurvedShellGeometry(centerLatDeg, centerLonDeg, altM, halfSpanM, reliefAmpM, seedOffset) {
    const segs = this.isMobile ? 28 : 38;
    const vertsPerSide = segs + 1;
    const vertCount = vertsPerSide * vertsPerSide;

    const positions = new Float64Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const sts = new Float32Array(vertCount * 2);

    const centerSurface = Cesium.Cartesian3.fromDegrees(centerLonDeg, centerLatDeg, 0);
    const enu = Cesium.Transforms.eastNorthUpToFixedFrame(centerSurface);
    const east = new Cesium.Cartesian3(enu[0], enu[1], enu[2]);
    const north = new Cesium.Cartesian3(enu[4], enu[5], enu[6]);

    const ellipsoid = Cesium.Ellipsoid.WGS84;
    const pt = new Cesium.Cartesian3();
    const surf = new Cesium.Cartesian3();
    const nrm = new Cesium.Cartesian3();

    const stretch = (t) => {
      const s = t * 2 - 1;
      const a = Math.abs(s);
      return Math.sign(s) * (0.36 * a + 0.64 * Math.pow(a, 2.15));
    };

    let pIdx = 0;
    let nIdx = 0;
    let stIdx = 0;

    for (let j = 0; j <= segs; j++) {
      const sn = stretch(j / segs);
      const v = sn * 0.5 + 0.5;
      const yN = sn * halfSpanM;
      for (let i = 0; i <= segs; i++) {
        const se = stretch(i / segs);
        const u = se * 0.5 + 0.5;
        const xE = se * halfSpanM;

        pt.x = centerSurface.x + east.x * xE + north.x * yN;
        pt.y = centerSurface.y + east.y * xE + north.y * yN;
        pt.z = centerSurface.z + east.z * xE + north.z * yN;

        ellipsoid.scaleToGeodeticSurface(pt, surf);
        ellipsoid.geodeticSurfaceNormal(surf, nrm);

        let undul = 0;
        if (reliefAmpM !== 0) {
          const w1 = Math.sin(u * 34.0 + seedOffset) * Math.cos(v * 31.0 - seedOffset * 0.7);
          const w2 = Math.sin((u * 0.7 + v * 0.7) * 58.0 + seedOffset * 1.3) * 0.55;
          const w3 = Math.cos((u * 0.8 - v * 0.6) * 82.0 - seedOffset) * 0.3;
          undul = (w1 + w2 + w3) * 0.55 * reliefAmpM;
        }

        const h = altM + undul;
        positions[pIdx++] = surf.x + nrm.x * h;
        positions[pIdx++] = surf.y + nrm.y * h;
        positions[pIdx++] = surf.z + nrm.z * h;

        normals[nIdx++] = nrm.x;
        normals[nIdx++] = nrm.y;
        normals[nIdx++] = nrm.z;

        sts[stIdx++] = u;
        sts[stIdx++] = v;
      }
    }

    const triCount = segs * segs * 2;
    const indices = new Uint16Array(triCount * 3);
    let idx = 0;
    for (let j = 0; j < segs; j++) {
      for (let i = 0; i < segs; i++) {
        const a = j * vertsPerSide + i;
        const b = a + 1;
        const c = a + vertsPerSide;
        const d = c + 1;
        indices[idx++] = a;
        indices[idx++] = b;
        indices[idx++] = d;
        indices[idx++] = a;
        indices[idx++] = d;
        indices[idx++] = c;
      }
    }

    return new Cesium.Geometry({
      attributes: {
        position: new Cesium.GeometryAttribute({
          componentDatatype: Cesium.ComponentDatatype.DOUBLE,
          componentsPerAttribute: 3,
          values: positions,
        }),
        normal: new Cesium.GeometryAttribute({
          componentDatatype: Cesium.ComponentDatatype.FLOAT,
          componentsPerAttribute: 3,
          values: normals,
        }),
        st: new Cesium.GeometryAttribute({
          componentDatatype: Cesium.ComponentDatatype.FLOAT,
          componentsPerAttribute: 2,
          values: sts,
        }),
      },
      indices,
      primitiveType: Cesium.PrimitiveType.TRIANGLES,
      boundingSphere: Cesium.BoundingSphere.fromVertices(positions),
    });
  }

  _addCloudDeckLayer(centerLat, centerLon, altM, halfSpanM, dataCanvas, layerNorm, reliefAmpM, isCirrus = false) {
    const geometry = this._createCurvedShellGeometry(
      centerLat,
      centerLon,
      altM,
      halfSpanM,
      reliefAmpM,
      layerNorm * 4.3 + (isCirrus ? 11.0 : 0.0)
    );

    const windScale = isCirrus ? 0.004 : 0.0018;
    const material = new Cesium.Material({
      fabric: {
        uniforms: {
          u_dataTex: dataCanvas,
          u_noiseTex: this.noiseCanvas,
          u_time: this._timeSec,
          u_sunElev: this._lastSunElev,
          u_sunEast: this.world?.sunEnu?.east ?? 0.5,
          u_sunNorth: this.world?.sunEnu?.north ?? -0.5,
          u_sunUp: this.world?.sunEnu?.up ?? 0.7,
          u_windX: Math.sin(this.windDirRad) * Math.max(0.3, this.windSpeedMs * 0.12) * windScale,
          u_windY: Math.cos(this.windDirRad) * Math.max(0.3, this.windSpeedMs * 0.12) * windScale,
          u_layerNorm: layerNorm,
          u_layerAltM: altM,
          u_camAltM: 0.0,
          u_camU: 0.5,
          u_camV: 0.5,
          u_clearRadiusM: 0.0,
          u_cameraAbove: 0.0,
          u_globalFade: 1.0,
          u_opacityScale: isCirrus ? 0.60 : (this.isMobile ? 0.37 : 0.27),
          u_isCirrus: isCirrus ? 1.0 : 0.0,
        },
        source: CLOUD_DECK_SHADER,
      },
      translucent: true,
    });

    const primitive = this.viewer.scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({ geometry }),
        appearance: new Cesium.MaterialAppearance({
          material,
          flat: true,
          faceForward: false,
          closed: false,
          translucent: true,
          renderState: {
            depthTest: { enabled: true },
            depthMask: false,
            cull: { enabled: false },
          },
        }),
        allowPicking: false,
        asynchronous: false,
        releaseGeometryInstances: true,
      })
    );

    this.deckPrimitives.push({ primitive, material, altM, layerNorm, isCirrus });
  }

  _rebuildWeatherSystem(centerLat, centerLon, baseGroundM, meteo, radarData) {
    this._clearDeckPrimitives();
    this.baseGroundM = baseGroundM;
    this.deckCenterLat = centerLat;
    this.deckCenterLon = centerLon;

    this.radarSourceActive = Boolean(
      radarData && (radarData.radarMap.size > 0 || radarData.satMap.size > 0)
    );

    const center = meteo?.center || null;
    const { baseAgl, thicknessM } = this._computeRealCloudAltitudes(center);
    this.baseAglM = baseAgl;
    this.baseAltM = baseGroundM + baseAgl;
    this.topAltM = this.baseAltM + thicknessM;

    const centerRadarRain = radarData
      ? this._sampleTileMap(radarData.radarMap, radarData.zoom, centerLat, centerLon)
      : 0;
    const centerSat = radarData
      ? this._sampleTileMap(radarData.satMap, radarData.zoom, centerLat, centerLon)
      : 0;

    if (center) {
      this.centerTotalCover = Math.min(1, Math.max(center.total, centerRadarRain, centerSat * 0.85));
      this.centerRain = Math.min(1, Math.max(centerRadarRain, Math.min(1, center.precip / 4.5)));
      this.cloudCoverPct = Math.round(this.centerTotalCover * 100);
      this.windSpeedMs = (center.windKmh || 12) / 3.6;
      this.windDirRad = ((center.windDir || 0) * Math.PI) / 180;

      const cond =
        WMO_LABELS[center.code] ||
        (this.cloudCoverPct >= 85
          ? 'Overcast'
          : this.cloudCoverPct >= 45
            ? 'Partly Cloudy'
            : 'Clear');
      const tempPart = Number.isFinite(center.temp) ? ` · ${Math.round(center.temp)}°C` : '';
      const basePart = this.cloudCoverPct >= 15 ? ` · ${baseAgl}m` : '';
      const radarTag = this.radarSourceActive ? ' (Radar)' : '';
      this.summaryText = `${cond} · ${this.cloudCoverPct}%${tempPart}${basePart}${radarTag}`;
    } else if (this.radarSourceActive) {
      this.centerTotalCover = Math.max(centerRadarRain, centerSat * 0.8);
      this.centerRain = centerRadarRain;
      this.cloudCoverPct = Math.round(this.centerTotalCover * 100);
      this.summaryText = 'Live Radar Active';
    } else {
      this.centerTotalCover = 0;
      this.centerRain = 0;
      this.cloudCoverPct = 0;
      this.summaryText = 'Clear';
    }

    const halfSpanM = 180000;
    const { canvas: dataCanvas, maxAnyCloud, maxHighCloud } = this._buildSpatialWeatherTexture(
      centerLat,
      centerLon,
      halfSpanM,
      meteo,
      radarData
    );

    // Optimized volumetric strata count: 2 on mobile (base + sunlit billowing top), 3 on desktop
    if (maxAnyCloud >= 0.06) {
      const layerNorms = this.isMobile ? [0.0, 1.0] : [0.0, 0.48, 1.0];
      for (const ln of layerNorms) {
        const altM = this.baseAltM + ln * thicknessM;
        const reliefAmpM = ln < 0.3 ? 65 : 140 + ln * 240;
        this._addCloudDeckLayer(
          centerLat,
          centerLon,
          altM,
          halfSpanM,
          dataCanvas,
          ln,
          reliefAmpM,
          false
        );
      }
    }

    // Optional high-altitude wispy cirrus layer on desktop only
    if (!this.isMobile && maxHighCloud >= 0.25 && baseAgl < 5500) {
      this._addCloudDeckLayer(
        centerLat,
        centerLon,
        baseGroundM + 8200,
        halfSpanM * 1.08,
        dataCanvas,
        0.5,
        140,
        true
      );
    }

    // Exclude all cloud layers from ground height sampling
    this._syncWorldExclusions();
    this.update(0.016, this._lastSunElev, 1.0, this.world?.sunEnu, baseGroundM);
  }

  /**
   * Lazily fetch live WORLDWIDE cloud cover (162-point Open-Meteo global grid +
   * live RainViewer zoom-2 global radar composite) and build a single-draw-call
   * planetary cloud sphere visible across the entire Earth at giant scale!
   */
  async _ensureGlobalWeatherSphere() {
    const now = Date.now();
    if (this._globalFetchStarted && now - this._globalLastFetchMs < 15 * 60 * 1000) return;
    this._globalFetchStarted = true;
    this._globalLastFetchMs = now;

    try {
      const [globalGrid, globalRadar] = await Promise.all([
        this._fetchGlobalOpenMeteoGrid(),
        this._fetchGlobalRainViewerZoom2(),
      ]);

      const texCanvas = this._buildGlobalEquirectTexture(globalGrid, globalRadar);

      if (this.globalMaterial) {
        this.globalMaterial.uniforms.u_globalTex = texCanvas;
        return;
      }

      const geometry = this._createGlobalSphereGeometry(14000);

      const sunFixed = this.world?.sunFixedDir || { x: 1, y: 0, z: 0 };
      this.globalMaterial = new Cesium.Material({
        fabric: {
          uniforms: {
            u_globalTex: texCanvas,
            u_noiseTex: this.noiseCanvas,
            u_time: this._timeSec,
            u_globalAlpha: 0.0,
            u_sunX: sunFixed.x,
            u_sunY: sunFixed.y,
            u_sunZ: sunFixed.z,
            u_camDirX: 1.0,
            u_camDirY: 0.0,
            u_camDirZ: 0.0,
            u_globalClearRad: 0.0,
          },
          source: GLOBAL_CLOUD_SHADER,
        },
        translucent: true,
      });

      this.globalPrimitive = this.viewer.scene.primitives.add(
        new Cesium.Primitive({
          geometryInstances: new Cesium.GeometryInstance({ geometry }),
          appearance: new Cesium.MaterialAppearance({
            material: this.globalMaterial,
            flat: true,
            faceForward: false,
            closed: false,
            translucent: true,
            renderState: {
              depthTest: { enabled: true },
              depthMask: false,
              cull: { enabled: true, face: Cesium.CullFace.BACK },
            },
          }),
          allowPicking: false,
          asynchronous: false,
          releaseGeometryInstances: true,
          show: false,
        })
      );

      this._syncWorldExclusions();
    } catch (err) {
      console.warn('Global weather sphere fetch fallback:', err);
      this._globalFetchStarted = false;
    }
  }

  /**
   * Build an exact WGS84 global cloud sphere with guaranteed equirectangular UV alignment:
   *   st.x = 0 -> lon -180°, st.x = 0.5 -> lon 0° (Prime Meridian), st.x = 1 -> lon +180°
   *   st.y = 0 -> lat -90° (South Pole), st.y = 1 -> lat +90° (North Pole)
   * Eliminates Cesium EllipsoidGeometry's 180° prime-meridian clock offset so global clouds
   * AND sunlit day/night shading align to the exact degree with real continents & oceans!
   */
  _createGlobalSphereGeometry(altM = 14000) {
    const stacks = this.isMobile ? 32 : 48;
    const slices = this.isMobile ? 64 : 96;
    const cols = slices + 1;
    const rows = stacks + 1;
    const vertCount = cols * rows;

    const positions = new Float64Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const sts = new Float32Array(vertCount * 2);

    const posScratch = new Cesium.Cartesian3();
    const nrmScratch = new Cesium.Cartesian3();
    let pIdx = 0;
    let nIdx = 0;
    let stIdx = 0;

    for (let i = 0; i <= stacks; i++) {
      const v = i / stacks;
      const lat = -Math.PI * 0.5 + v * Math.PI;
      for (let j = 0; j <= slices; j++) {
        const u = j / slices;
        const lon = -Math.PI + u * Math.PI * 2;

        Cesium.Cartesian3.fromRadians(lon, lat, altM, Cesium.Ellipsoid.WGS84, posScratch);
        Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(posScratch, nrmScratch);

        positions[pIdx++] = posScratch.x;
        positions[pIdx++] = posScratch.y;
        positions[pIdx++] = posScratch.z;

        normals[nIdx++] = nrmScratch.x;
        normals[nIdx++] = nrmScratch.y;
        normals[nIdx++] = nrmScratch.z;

        sts[stIdx++] = u;
        sts[stIdx++] = v;
      }
    }

    const indices = new Uint16Array(stacks * slices * 6);
    let idx = 0;
    for (let i = 0; i < stacks; i++) {
      for (let j = 0; j < slices; j++) {
        const a = i * cols + j;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        // Outward-facing CCW winding (visible from outside with BACK-face culling)
        indices[idx++] = a;
        indices[idx++] = b;
        indices[idx++] = d;
        indices[idx++] = a;
        indices[idx++] = d;
        indices[idx++] = c;
      }
    }

    return new Cesium.Geometry({
      attributes: {
        position: new Cesium.GeometryAttribute({
          componentDatatype: Cesium.ComponentDatatype.DOUBLE,
          componentsPerAttribute: 3,
          values: positions,
        }),
        normal: new Cesium.GeometryAttribute({
          componentDatatype: Cesium.ComponentDatatype.FLOAT,
          componentsPerAttribute: 3,
          values: normals,
        }),
        st: new Cesium.GeometryAttribute({
          componentDatatype: Cesium.ComponentDatatype.FLOAT,
          componentsPerAttribute: 2,
          values: sts,
        }),
      },
      indices,
      primitiveType: Cesium.PrimitiveType.TRIANGLES,
      boundingSphere: Cesium.BoundingSphere.fromVertices(positions),
    });
  }

  /**
   * Single batch Open-Meteo query for 162 live weather stations (18 lon x 9 lat)
   * covering every continent, ocean, and hemisphere on Earth (~60 KB JSON).
   */
  async _fetchGlobalOpenMeteoGrid() {
    const rows = 9;  // -75° to +75° (18.75° step)
    const cols = 18; // -170° to +170° (20° step)
    const lats = [];
    const lons = [];

    for (let r = 0; r < rows; r++) {
      const lat = -75 + r * (150 / (rows - 1));
      for (let c = 0; c < cols; c++) {
        const lon = -170 + c * 20;
        lats.push(lat.toFixed(2));
        lons.push(lon.toFixed(1));
      }
    }

    const url =
      `${OPEN_METEO_API}?latitude=${lats.join(',')}&longitude=${lons.join(',')}` +
      `&current=cloud_cover,precipitation`;

    const res = await fetch(url);
    if (!res.ok) return null;
    const raw = await res.json();
    const list = Array.isArray(raw) ? raw : [raw];
    if (list.length < rows * cols) return null;

    const cover = new Float32Array(rows * cols);
    const precip = new Float32Array(rows * cols);
    for (let i = 0; i < rows * cols; i++) {
      const cur = list[i]?.current || {};
      cover[i] = Math.min(1, Math.max(0, (cur.cloud_cover ?? 0) / 100));
      precip[i] = Math.min(1, Math.max(0, (cur.precipitation ?? 0) / 5.0));
    }
    return { rows, cols, cover, precip };
  }

  /**
   * Fetch live RainViewer zoom-2 worldwide precipitation radar (4x4 tiles covering the planet)
   * and stitch into a fast offscreen Web-Mercator pixel buffer.
   */
  async _fetchGlobalRainViewerZoom2() {
    try {
      const res = await fetch(RAINVIEWER_API);
      if (!res.ok) return null;
      const meta = await res.json();
      const host = meta?.host || 'https://tilecache.rainviewer.com';
      const frames = meta?.radar?.past;
      const latest = Array.isArray(frames) && frames.length > 0 ? frames[frames.length - 1] : null;
      if (!latest) return null;

      // Zoom 1 (2x2 = 4 tiles) on mobile, Zoom 2 (4x4 = 16 tiles) on desktop
      const zoom = this.isMobile ? 1 : 2;
      const n = 1 << zoom;
      const tileSize = 128; // Downscale 256->128 while stitching for ultra-fast global canvas build
      const mercCanvas = document.createElement('canvas');
      mercCanvas.width = n * tileSize;
      mercCanvas.height = n * tileSize;
      const ctx = mercCanvas.getContext('2d', { willReadFrequently: true });

      const loadOne = (x, y) =>
        new Promise((resolve) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            try {
              ctx.drawImage(img, x * tileSize, y * tileSize, tileSize, tileSize);
            } catch {}
            resolve();
          };
          img.onerror = () => resolve();
          img.src = `${host}${latest.path}/256/${zoom}/${x}/${y}/2/1_1.png`;
        });

      const jobs = [];
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          jobs.push(loadOne(x, y));
        }
      }
      await Promise.all(jobs);

      return {
        data: ctx.getImageData(0, 0, mercCanvas.width, mercCanvas.height).data,
        width: mercCanvas.width,
        height: mercCanvas.height,
      };
    } catch {
      return null;
    }
  }

  /**
   * Fuse the 162-point Open-Meteo global cloud grid + RainViewer Mercator radar into a
   * seamless 512x256 equirectangular WGS84 RGBA texture (alpha = 255).
   */
  _buildGlobalEquirectTexture(grid, radar) {
    const w = this.isMobile ? 256 : 512;
    const h = this.isMobile ? 128 : 256;
    const raw = document.createElement('canvas');
    raw.width = w;
    raw.height = h;
    const ctx = raw.getContext('2d');
    const img = ctx.createImageData(w, h);
    const px = img.data;

    const sampleGrid = (arr, latDeg, lonDeg) => {
      if (!grid) return 0;
      // Longitude wraps seamlessly across ±180° (-170°..+170° in 20° steps)
      let lonNorm = ((lonDeg + 170) % 360 + 360) % 360;
      const fxTotal = lonNorm / 20;
      const c0 = Math.floor(fxTotal) % grid.cols;
      const c1 = (c0 + 1) % grid.cols;
      const fx = fxTotal - Math.floor(fxTotal);

      const latClamped = Math.max(-75, Math.min(75, latDeg));
      const fyTotal = ((latClamped + 75) / 150) * (grid.rows - 1);
      const r0 = Math.min(grid.rows - 2, Math.floor(fyTotal));
      const r1 = r0 + 1;
      const fy = fyTotal - r0;

      const a = arr[r0 * grid.cols + c0];
      const b = arr[r0 * grid.cols + c1];
      const c = arr[r1 * grid.cols + c0];
      const d = arr[r1 * grid.cols + c1];
      return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
    };

    const sampleRadarMerc = (latDeg, lonDeg) => {
      if (!radar || Math.abs(latDeg) > 84) return 0;
      const u = ((lonDeg + 180) % 360 + 360) % 360 / 360;
      const latRad = (latDeg * Math.PI) / 180;
      const vMerc = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) * 0.5;
      const rx = Math.min(radar.width - 1, Math.max(0, Math.floor(u * radar.width)));
      const ry = Math.min(radar.height - 1, Math.max(0, Math.floor(vMerc * radar.height)));
      const idx = (ry * radar.width + rx) * 4;
      const a = radar.data[idx + 3] || 0;
      if (a < 18) return 0;
      const lum = (0.299 * radar.data[idx] + 0.587 * radar.data[idx + 1] + 0.114 * radar.data[idx + 2]) / 255;
      return Math.min(1, (a / 255) * (0.45 + 0.55 * lum));
    };

    let idx = 0;
    for (let y = 0; y < h; y++) {
      // Canvas y=0 -> North Pole (+90°), y=h-1 -> South Pole (-90°)
      const latDeg = 90 - (y / (h - 1)) * 180;
      for (let x = 0; x < w; x++) {
        const lonDeg = -180 + (x / (w - 1)) * 360;
        const cCloud = grid ? sampleGrid(grid.cover, latDeg, lonDeg) : 0.35;
        const cPrecip = grid ? sampleGrid(grid.precip, latDeg, lonDeg) : 0;
        const rRadar = sampleRadarMerc(latDeg, lonDeg);

        const rainVal = Math.min(1, Math.max(rRadar, cPrecip));
        const cloudVal = Math.min(1, Math.max(cCloud, rainVal * 1.1));

        px[idx++] = Math.round(cloudVal * 255);
        px[idx++] = Math.round(rainVal * 255);
        px[idx++] = 0;
        px[idx++] = 255; // Opaque alpha -> zero canvas premultiplication
      }
    }

    ctx.putImageData(img, 0, 0);

    const smooth = document.createElement('canvas');
    smooth.width = w;
    smooth.height = h;
    const sCtx = smooth.getContext('2d');
    if (typeof sCtx.filter === 'string') {
      sCtx.filter = 'blur(2px)';
    }
    sCtx.drawImage(raw, 0, 0);
    return smooth;
  }

  /**
   * Per-frame update: lightweight uniform updates, local->global cloud sphere crossfade
   * at planetary scale, inside-cloud mist immersion, and sky atmosphere sync.
   */
  update(dt, sunElev, playerScale, sunEnu, feetHeightM = 0) {
    this._timeSec += Math.min(dt, 0.05);
    this._lastSunElev = sunElev;

    const camCarto = this.viewer.camera.positionCartographic;
    const camAltM = camCarto ? camCarto.height : 2.0;
    const heightAboveFeetM = Math.max(0, camAltM - (feetHeightM || 0));

    // Lazily fetch & build worldwide planetary cloud sphere once player ascends > 6 km
    if (camAltM > 6000) {
      this._ensureGlobalWeatherSphere();
    }

    // Smooth crossfade: local 360 km volumetric cloud deck (0..90 km) -> global Earth sphere (16 km..1,500 km+)
    const localFade = 1.0 - Cesium.Math.clamp((camAltM - 35000) / 55000, 0, 1);
    const showLocal = localFade > 0.01;

    const midDeckAlt = (this.baseAltM + this.topAltM) * 0.5;
    const deckSpan = Math.max(300, (this.topAltM - this.baseAltM) * 0.55);
    const cameraAboveDeck = Cesium.Math.clamp(
      (camAltM - (midDeckAlt - deckSpan * 0.25)) / (deckSpan * 0.9),
      0,
      1
    );

    const sE = sunEnu?.east ?? 0.5;
    const sN = sunEnu?.north ?? -0.5;
    const sU = sunEnu?.up ?? 0.7;

    // Compute camera's exact UV on the 360 km local cloud deck + smooth 3D clearing radius!
    // At street level (< 140 m above ground), clearRadius = 0 so overcast skies stay 100% solid overhead;
    // as you grow taller / fly up to transition through the clouds, a soft ~2.4 km wispy clearing pocket
    // parts smoothly around you so you can clearly see both ground and sky while passing through!
    let camU = 0.5;
    let camV = 0.5;
    if (camCarto) {
      const camLatDeg = Cesium.Math.toDegrees(camCarto.latitude);
      const camLonDeg = Cesium.Math.toDegrees(camCarto.longitude);
      const cosLat = Math.max(0.15, Math.cos((this.deckCenterLat * Math.PI) / 180));
      let dLonDeg = camLonDeg - this.deckCenterLon;
      if (dLonDeg > 180) dLonDeg -= 360;
      if (dLonDeg < -180) dLonDeg += 360;
      const eastM = dLonDeg * 111320 * cosLat;
      const northM = (camLatDeg - this.deckCenterLat) * 111320;
      camU = 0.5 + eastM / 360000;
      camV = 0.5 + northM / 360000;
    }

    const liftFactor = Cesium.Math.clamp((heightAboveFeetM - 130) / 220, 0, 1);
    const localClearRadiusM = liftFactor * 2400.0;

    for (const item of this.deckPrimitives) {
      item.primitive.show = showLocal;
      if (!showLocal) continue;
      const u = item.material.uniforms;
      u.u_time = this._timeSec;
      u.u_sunElev = sunElev;
      u.u_sunEast = sE;
      u.u_sunNorth = sN;
      u.u_sunUp = sU;
      u.u_camAltM = camAltM;
      u.u_camU = camU;
      u.u_camV = camV;
      u.u_clearRadiusM = localClearRadiusM;
      u.u_globalFade = localFade;
      u.u_cameraAbove = item.isCirrus
        ? Cesium.Math.clamp((camAltM - (item.altM - 400)) / 800, 0, 1)
        : cameraAboveDeck;
    }

    // Update global worldwide planetary cloud sphere (single ultra-fast draw call!)
    if (this.globalPrimitive && this.globalMaterial) {
      const globalAlpha = Cesium.Math.clamp((camAltM - 16000) / 48000, 0, 1);
      const showGlobal = globalAlpha > 0.008;
      this.globalPrimitive.show = showGlobal;
      if (showGlobal) {
        const gu = this.globalMaterial.uniforms;
        const sf = this.world?.sunFixedDir || { x: 1, y: 0, z: 0 };
        gu.u_time = this._timeSec;
        gu.u_globalAlpha = globalAlpha;
        gu.u_sunX = sf.x;
        gu.u_sunY = sf.y;
        gu.u_sunZ = sf.z;

        // Soft clearing pocket right around camera while transitioning near the 14 km global shell
        if (camCarto) {
          const cLat = Math.cos(camCarto.latitude);
          gu.u_camDirX = cLat * Math.cos(camCarto.longitude);
          gu.u_camDirY = cLat * Math.sin(camCarto.longitude);
          gu.u_camDirZ = Math.sin(camCarto.latitude);
          const nearGlobalBand = 1.0 - Cesium.Math.clamp((camAltM - 32000) / 55000, 0, 1);
          gu.u_globalClearRad = nearGlobalBand * 0.0085; // ~54 km soft angular pocket tapering cleanly to 0 in orbit
        }
      }
    }

    // Whisper-light atmospheric breath while passing through clouds (no blinding whiteout!)
    const pad = 110;
    let inCloud = 0;
    if (
      heightAboveFeetM >= 180 &&
      this.centerTotalCover > 0.28 &&
      camAltM >= this.baseAltM - pad &&
      camAltM <= this.topAltM + pad
    ) {
      const enter = Cesium.Math.clamp((camAltM - (this.baseAltM - pad)) / (pad * 2.2), 0, 1);
      const exit = Cesium.Math.clamp((this.topAltM + pad - camAltM) / (pad * 2.2), 0, 1);
      const coverScale = Cesium.Math.clamp((this.centerTotalCover - 0.25) / 0.75, 0, 1);
      const elevRamp = Cesium.Math.clamp((heightAboveFeetM - 180) / 140, 0, 1);
      inCloud = Math.min(enter, exit) * coverScale * elevRamp * 0.22;
    }

    this._applyCloudImmersionVisual(inCloud, sunElev);

    if (this.world && typeof this.world.setWeatherAtmosphere === 'function') {
      const overcastStrength = Cesium.Math.clamp((this.centerTotalCover - 0.62) / 0.35, 0, 1);
      const belowFactor = 1.0 - Cesium.Math.clamp((camAltM - (this.topAltM - 140)) / 360, 0, 1);
      this.world.setWeatherAtmosphere(overcastStrength * belowFactor);
    }
  }

  _applyCloudImmersionVisual(inCloud, sunElev) {
    if (!this.elImmersion) return;
    const opacity = inCloud > 0.01 ? Math.min(0.84, inCloud * 0.86) : 0;

    if (Math.abs(opacity - this._lastImmersion) > 0.008) {
      this._lastImmersion = opacity;
      this.elImmersion.style.opacity = opacity.toFixed(3);

      if (opacity > 0.01) {
        const dayF = Cesium.Math.clamp((sunElev + 0.08) / 0.36, 0, 1);
        const twiF = Math.exp(-Math.pow((sunElev - 0.03) / 0.16, 2));
        const r = Math.round(Math.min(255, 42 + 195 * dayF + 48 * twiF));
        const g = Math.round(Math.min(255, 48 + 194 * dayF + 14 * twiF));
        const b = Math.round(Math.min(255, 68 + 182 * dayF - 18 * twiF));
        this.elImmersion.style.background =
          `radial-gradient(circle at 30% 35%, rgba(${Math.min(255, r + 18)}, ${Math.min(255, g + 18)}, ${Math.min(255, b + 16)}, 0.52) 0%, transparent 60%), ` +
          `linear-gradient(180deg, rgba(${r}, ${g}, ${b}, 0.94) 0%, rgba(${Math.max(0, r - 16)}, ${Math.max(0, g - 14)}, ${Math.max(0, b - 10)}, 0.92) 100%)`;
      }
    }
  }
}
