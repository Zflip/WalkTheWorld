/**
 * WalkTheWorld — Realistic Volumetric 3D Weather & Radar Cloud Engine
 *
 * Combines live RainViewer precipitation radar & infrared satellite tiles with a
 * 3x3 spatial Open-Meteo meteorological grid (low/mid/high cloud cover, temp,
 * dew point, humidity, precipitation, wind) to build physically grounded,
 * multi-layer 3D volumetric clouds at their real-world altitudes:
 *
 *   1. Real-world LCL (Lifted Condensation Level) cloud base + regime thickness
 *   2. 5-layer Earth-curved geodesic volumetric cloud deck (110 km x 110 km)
 *      with 3D undulating cumulus-top mesh, domain-warped 5-octave FBM GLSL,
 *      solid 100% overcast coverage, RainViewer storm shading, and directional
 *      sun-lit bump-mapped cloud tops visible when you grow taller and rise above!
 *   3. Multi-puff 3D sculpted Cesium.CloudCollection cumulus & storm towers
 *   4. Smooth volumetric inside-cloud mist immersion + overcast sky adaptation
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

const CLOUD_DECK_SHADER = `
float wtwHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float wtwNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = wtwHash(i);
  float b = wtwHash(i + vec2(1.0, 0.0));
  float c = wtwHash(i + vec2(0.0, 1.0));
  float d = wtwHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float wtwFbm(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 5; i++) {
    v += a * wtwNoise(p);
    p = rot * p * 2.03 + vec2(13.7, 7.3);
    a *= 0.50;
  }
  return v;
}

float wtwBillow(vec2 p) {
  // Ridged/cauliflower convex domes that look like real cumulus & stratocumulus billows
  float n1 = 1.0 - abs(wtwNoise(p) * 2.0 - 1.0);
  float n2 = 1.0 - abs(wtwNoise(p * 2.13 + vec2(5.2, 1.3)) * 2.0 - 1.0);
  return clamp(n1 * n1 * 0.65 + n2 * n2 * 0.35, 0.0, 1.0);
}

float wtwCloudField(vec2 uv, vec2 drift) {
  // Multi-scale frequencies tuned to the 360 km horizon-spanning geodesic cloud dome
  vec2 p = uv * (u_isCirrus > 0.5 ? vec2(18.0, 44.0) : vec2(26.0, 26.0)) + drift;
  vec2 warp = vec2(
    wtwFbm(p * 0.48 + vec2(1.7, 9.2)),
    wtwFbm(p * 0.48 + vec2(8.3, 2.8))
  );
  float macro = wtwFbm(p + (warp - 0.5) * (u_isCirrus > 0.5 ? 1.9 : 1.35));
  float puffs = wtwBillow(p * 1.85 + (warp - 0.5) * 0.9 - drift * 0.6);
  float wisps = wtwNoise(p * 4.4 - drift * 1.5);
  return clamp(macro * 0.50 + puffs * 0.36 + wisps * 0.14, 0.0, 1.0);
}

czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material material = czm_getDefaultMaterial(materialInput);

  vec2 st = materialInput.st;
  vec2 centered = (st - 0.5) * 2.0;
  float radial = length(centered);
  // Break up the distant outer weather-front boundary organically with FBM (no sharp circle!)
  float frontNoise = wtwFbm(st * 9.5 + vec2(2.4, 6.1));
  float edgeFade = 1.0 - smoothstep(0.66, 0.98, radial + (frontNoise - 0.5) * 0.24);
  if (edgeFade <= 0.002 || u_globalFade <= 0.002) {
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

  // Wind drift + per-layer parallax offset so stacked strata form genuine 3D volume
  vec2 drift = vec2(u_windX, u_windY) * u_time + vec2(u_layerNorm * 0.22, -u_layerNorm * 0.15);
  float field = wtwCloudField(st, drift);
  float broad = wtwFbm(st * 11.5 + drift * 0.45 + vec2(4.1, 2.3));

  float overcast = smoothstep(0.74, 0.95, cover);
  float alpha = 0.0;
  float billow = field;

  if (u_isCirrus > 0.5) {
    // Feathery high-altitude cirrus wisps
    float thresh = mix(0.68, 0.38, clamp(cover, 0.0, 1.0));
    float wisps = smoothstep(thresh, thresh + 0.26, field * 0.8 + broad * 0.2);
    alpha = wisps * (0.22 + 0.36 * cover);
  } else {
    // Organic scattered/broken clouds smoothly transitioning to 100% solid overcast blanket
    float layerPinch = mix(0.0, 0.16, u_layerNorm);
    float thresh = mix(0.68, 0.15, clamp(cover, 0.0, 1.0)) + layerPinch * (1.0 - overcast * 0.65);
    float softEdge = mix(0.24, 0.14, overcast);
    float shape = smoothstep(thresh, thresh + softEdge, field * 0.72 + broad * 0.28);

    // At 90-100% overcast, core & base layers seal 100% solidly across the sky
    // while top crown layers sculpt puffy billowing sunlit cumulus domes!
    float isCrown = smoothstep(0.58, 0.94, u_layerNorm);
    float solidSeal = overcast * (1.0 - 0.60 * isCrown);
    float layerAlpha = max(shape * (0.54 + 0.42 * cover), solidSeal * (0.88 + 0.12 * broad));

    float crownBillow = smoothstep(0.28, 0.74, field * 0.82 + broad * 0.18);
    layerAlpha = mix(layerAlpha, max(shape, overcast * (0.28 + 0.72 * crownBillow)), isCrown * 0.72);

    alpha = clamp(layerAlpha, 0.0, 0.97);
    billow = clamp(field * 0.72 + broad * 0.28, 0.0, 1.0);
  }

  // Smooth pass-through fade (wider for cirrus so no thin edge-on sky seam appears)
  float altDist = abs(u_camAltM - u_layerAltM);
  float passFade = (u_isCirrus > 0.5)
    ? smoothstep(90.0, 520.0, altDist)
    : smoothstep(14.0, 115.0, altDist);
  alpha *= edgeFade * passFade * u_globalFade;

  // Solar elevation color factors (real astronomical sun)
  float dayF = clamp((u_sunElev + 0.08) / 0.36, 0.0, 1.0);
  float twiF = exp(-pow((u_sunElev - 0.03) / 0.16, 2.0));
  vec3 sunDir = normalize(vec3(u_sunEast, u_sunNorth, max(0.08, u_sunUp)));

  // ---- 1. BELOW-CLOUD UNDERSIDE LIGHTING ----
  // Fair clouds: bright pearl undersides; overcast: dramatic multi-tonal silver-grey; rain: brooding storm slate
  vec3 fairBaseCol = vec3(0.86, 0.89, 0.94);
  vec3 overcastBaseCol = vec3(0.54, 0.59, 0.66);
  vec3 stormBaseCol = vec3(0.27, 0.31, 0.39);

  vec3 belowCol = mix(fairBaseCol, overcastBaseCol, overcast * 0.86);
  belowCol = mix(belowCol, stormBaseCol, clamp(rain * 1.15, 0.0, 0.92));

  // Rich undulating cloud-ceiling contrast (thinner regions glow softly brighter)
  float undersideRelief = mix(0.68, 1.18, smoothstep(0.18, 0.86, billow));
  float transmit = pow(clamp(1.0 - cover * 0.62 + billow * 0.38, 0.0, 1.0), 2.0) * (0.18 + 0.15 * u_layerNorm);
  belowCol = belowCol * undersideRelief + vec3(transmit);

  // ---- 2. ABOVE-CLOUD SUNLIT BILLOWING SEA-OF-CLOUDS LIGHTING ----
  // Crisp multi-scale finite-difference FBM normal for sculptural sunlit cauliflower cloud tops
  float eps = 0.0038;
  float hR = wtwCloudField(st + vec2(eps, 0.0), drift);
  float hU = wtwCloudField(st + vec2(0.0, eps), drift);
  float gx = (hR - field) * 9.5;
  float gy = (hU - field) * 9.5;
  vec3 bumpN = normalize(vec3(-gx, -gy, 1.0));

  float ndl = clamp(dot(bumpN, sunDir) * 0.68 + 0.32, 0.0, 1.0);
  // Crisp sunlit white domes + cool atmospheric sky-blue self-shadowed cloud valleys
  vec3 sunlitCrest = vec3(1.0, 0.996, 0.988);
  vec3 valleyShadow = vec3(0.56, 0.65, 0.80);
  float domeLit = smoothstep(0.14, 0.88, ndl * 0.62 + billow * 0.38);
  vec3 aboveCol = mix(valleyShadow, sunlitCrest, domeLit);

  // Deepen shadows in lower cloud troughs, brighten sunlit upper crowns
  aboveCol *= mix(0.80, 1.04, u_layerNorm);
  aboveCol = mix(aboveCol, vec3(0.74, 0.78, 0.85), clamp(rain * 0.42, 0.0, 0.42));

  // Smoothly blend between below-cloud ceiling view and above-cloud sunlit ocean view
  vec3 col = mix(belowCol, aboveCol, u_cameraAbove);

  // Apply real-world Day / Golden-Hour Sunset / Moonlit Night atmospheric illumination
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
  material.alpha = clamp(alpha, 0.0, 0.98);
  return material;
}
`;

export class WeatherManager {
  constructor(viewer, world) {
    this.viewer = viewer;
    this.world = world || null;
    this.isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || window.innerWidth <= 768;

    this.elImmersion = document.getElementById('cloudImmersion');

    this.cloudCollection = this.viewer.scene.primitives.add(
      new Cesium.CloudCollection({
        noiseDetail: this.isMobile ? 10.0 : 16.0,
        noiseOffset: new Cesium.Cartesian3(0, 0, 0),
      })
    );

    this.deckPrimitives = []; // { primitive, material, altM, layerNorm, isCirrus }
    this.cloudEntries = [];   // { cloud, baseBrightness, isRain, altM }

    this.lastFetchLat = null;
    this.lastFetchLon = null;
    this.lastFetchTime = 0;
    this._fetchSeq = 0;

    // Live meteorological state
    this.summaryText = 'Syncing...';
    this.cloudCoverPct = 0;
    this.centerTotalCover = 0;
    this.centerRain = 0;
    this.radarSourceActive = false;
    this.baseAltM = 1200;
    this.topAltM = 2100;
    this.baseAglM = 1200;
    this.windSpeedMs = 4.0;
    this.windDirRad = 0;
    this._timeSec = 0;
    this._noiseOffset = new Cesium.Cartesian3(0, 0, 0);
    this._lastSunElev = 0.5;
    this._lastImmersion = -1;
  }

  getSummary() {
    return this.summaryText;
  }

  /**
   * Refresh real-time radar & volumetric cloud deck when player spawns, teleports,
   * moves > 16 km from last weather center, or after 10 minutes.
   */
  maybeUpdateForLocation(latDeg, lonDeg, groundHeightM = 0, force = false) {
    if (!Number.isFinite(latDeg) || !Number.isFinite(lonDeg)) return;

    const now = Date.now();
    const ageMs = now - this.lastFetchTime;
    let distKm = Infinity;
    if (this.lastFetchLat !== null && this.lastFetchLon !== null) {
      const dLat = (latDeg - this.lastFetchLat) * 111.32;
      const dLon = (lonDeg - this.lastFetchLon) * 111.32 * Math.cos((latDeg * Math.PI) / 180);
      distKm = Math.hypot(dLat, dLon);
    }

    if (!force && distKm < 16 && ageMs < 10 * 60 * 1000) return;

    this.lastFetchLat = latDeg;
    this.lastFetchLon = lonDeg;
    this.lastFetchTime = now;
    this._fetchAndBuildClouds(latDeg, lonDeg, Math.max(0, groundHeightM || 0));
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
    const dLat = 0.16; // ~18 km step -> 36 km spatial coverage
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
   * the full +/- 55 km region around the player (handles tile boundaries seamlessly).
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
    let lonNorm = ((lonDeg + 180) % 360 + 360) % 360;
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
      return { baseAgl: 1100, thicknessM: 850 };
    }

    const temp = Number.isFinite(center.temp) ? center.temp : 15;
    const dew = Number.isFinite(center.dewPoint)
      ? center.dewPoint
      : temp - (100 - (center.humidity ?? 70)) * 0.2;
    const spread = Math.max(0.4, temp - dew);
    const lclAgl = 125 * spread; // Espy's meteorological LCL approximation (meters AGL)

    const isFog = center.code === 45 || center.code === 48;
    const isStorm = center.code >= 95;
    const isRain = center.precip > 0.1 || (center.code >= 51 && center.code <= 86);
    const isHeavyLow = center.low >= 0.65 || center.total >= 0.85 || (center.humidity ?? 0) >= 88;

    let baseAgl;
    let thicknessM;

    if (isFog) {
      baseAgl = Cesium.Math.clamp(lclAgl, 160, 360);
      thicknessM = 650;
    } else if (isStorm) {
      baseAgl = Cesium.Math.clamp(lclAgl, 450, 1200);
      thicknessM = 2800;
    } else if (isRain || isHeavyLow) {
      // Real stratus / nimbostratus overcast sits low (~380–1,150 m AGL) with hefty vertical depth
      baseAgl = Cesium.Math.clamp(lclAgl, 380, 1150);
      thicknessM = Cesium.Math.clamp(
        1050 + center.low * 650 + Math.min(center.precip, 6) * 200,
        1050,
        2500
      );
    } else if (center.low >= 0.12 || center.total >= 0.2) {
      // Fair-weather / scattered cumulus at real LCL height
      baseAgl = Cesium.Math.clamp(lclAgl, 800, 2100);
      thicknessM = 580 + Math.max(center.low, center.total) * 720;
    } else if (center.mid >= 0.14) {
      // Mid-level altostratus / altocumulus
      baseAgl = 2900;
      thicknessM = 1100;
    } else {
      // High cirrus only
      baseAgl = 7200;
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
      const list = [this.cloudCollection];
      for (const item of this.deckPrimitives) {
        if (item.primitive) list.push(item.primitive);
      }
      this.world.setWeatherExclusions(list);
    }
  }

  /**
   * Build a 64x64 RGBA data texture spanning 110 km x 110 km around the player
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
      // Canvas y=0 is top (v=1 = North), y=size-1 is bottom (v=0 = South)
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

    // Subtle smoothing pass so spatial weather transitions are organic and continuous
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
   * Build an Earth-curved geodesic mesh (44x44 desktop / 34x34 mobile) at exact
   * altitude altM with optional 3D billowing cumulus vertex relief.
   * Works everywhere on WGS84 including over the North and South Poles.
   */
  _createCurvedShellGeometry(centerLatDeg, centerLonDeg, altM, halfSpanM, reliefAmpM, seedOffset) {
    const segs = this.isMobile ? 34 : 44;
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

    let pIdx = 0;
    let nIdx = 0;
    let stIdx = 0;

    // Non-linear stretch keeps dense vertex resolution near the player (0-40 km)
    // while reaching smoothly all the way out to 180 km at the horizon!
    const stretch = (t) => {
      const s = t * 2 - 1; // -1..1
      const a = Math.abs(s);
      return Math.sign(s) * (0.36 * a + 0.64 * Math.pow(a, 2.15));
    };

    for (let j = 0; j <= segs; j++) {
      const vj = j / segs;
      const sn = stretch(vj);
      const v = sn * 0.5 + 0.5;
      const yN = sn * halfSpanM;
      for (let i = 0; i <= segs; i++) {
        const ui = i / segs;
        const se = stretch(ui);
        const u = se * 0.5 + 0.5;
        const xE = se * halfSpanM;

        pt.x = centerSurface.x + east.x * xE + north.x * yN;
        pt.y = centerSurface.y + east.y * xE + north.y * yN;
        pt.z = centerSurface.z + east.z * xE + north.z * yN;

        ellipsoid.scaleToGeodeticSurface(pt, surf);
        ellipsoid.geodeticSurfaceNormal(surf, nrm);

        // Smooth 3D billowing cloud-top domes & base undulations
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

    const windScale = isCirrus ? 0.012 : 0.0045;
    const material = new Cesium.Material({
      fabric: {
        uniforms: {
          u_dataTex: dataCanvas,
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
          u_cameraAbove: 0.0,
          u_globalFade: 1.0,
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
    this.cloudCollection.removeAll();
    this.cloudEntries = [];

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

    // 1. Build live 360 km x 360 km horizon-spanning spatial weather texture
    const halfSpanM = 180000;
    const { canvas: dataCanvas, maxAnyCloud, maxHighCloud } = this._buildSpatialWeatherTexture(
      centerLat,
      centerLon,
      halfSpanM,
      meteo,
      radarData
    );

    // 2. Build 5 stacked Earth-curved volumetric cloud deck strata (4 on mobile for smooth FPS)
    if (maxAnyCloud >= 0.06) {
      const layerNorms = this.isMobile ? [0.0, 0.34, 0.68, 1.0] : [0.0, 0.25, 0.5, 0.75, 1.0];
      for (const ln of layerNorms) {
        const altM = this.baseAltM + ln * thicknessM;
        // Subtle gentle base waves; dramatic billowing 3D cumulus hills on top layers!
        const reliefAmpM = ln < 0.3 ? 55 : 110 + ln * 240;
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

    // Optional high-altitude wispy cirrus deck (8.2 km AGL)
    if (maxHighCloud >= 0.16 && baseAgl < 5500) {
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

    // 3. Build sculpted multi-puff 3D volumetric Cesium.CloudCollection cumulus formations
    this._buildSculptedCumulusClusters(centerLat, centerLon, baseGroundM, meteo, radarData);

    // Register all cloud primitives so ground height sampling NEVER picks a cloud layer!
    this._syncWorldExclusions();

    // Sync initial lighting & atmosphere immediately
    this.update(0.016, this._lastSunElev, 1.0, this.world?.sunEnu);
  }

  /**
   * Spawn organic multi-puff 3D volumetric cumulus clusters & storm towers so clouds
   * have genuine 3D sculpted volume both beneath the ceiling AND poking above the cloud sea.
   */
  _buildSculptedCumulusClusters(centerLat, centerLon, baseGroundM, meteo, radarData) {
    let seed =
      Math.abs((Math.floor(centerLat * 1000) * 73856093) ^ (Math.floor(centerLon * 1000) * 19349663)) ||
      1337;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    const gridN = this.isMobile ? 6 : 8;
    const spanKm = 32;
    const cosLat = Math.max(0.15, Math.cos((centerLat * Math.PI) / 180));
    const stepLat = (spanKm / gridN) / 111.32;
    const stepLon = (spanKm / gridN) / (111.32 * cosLat);
    const thicknessM = Math.max(550, this.topAltM - this.baseAltM);

    for (let r = 0; r < gridN; r++) {
      for (let c = 0; c < gridN; c++) {
        const jLat = (rand() - 0.5) * stepLat * 0.72;
        const jLon = (rand() - 0.5) * stepLon * 0.72;
        const lat = centerLat + (r - (gridN - 1) / 2) * stepLat + jLat;
        const lon = centerLon + (c - (gridN - 1) / 2) * stepLon + jLon;

        const m = this._sampleMeteoBilinear(meteo, lat, lon, centerLat, centerLon);
        const radarRain = radarData
          ? this._sampleTileMap(radarData.radarMap, radarData.zoom, lat, lon)
          : 0;
        const satCloud = radarData
          ? this._sampleTileMap(radarData.satMap, radarData.zoom, lat, lon)
          : 0;

        const density = Math.min(1, Math.max(m.total, m.low, radarRain * 1.15, satCloud * 0.8));
        if (density < 0.14) continue;
        if (rand() > Math.min(0.95, density * 1.15)) continue;

        const isRainCell = radarRain > 0.12 || m.precip > 0.25;
        const isOvercastCell = density >= 0.82;

        // A) Sculpted lower condensation base billow (gives 3D relief & parallax looking UP)
        const baseW = (2400 + density * 2600) * (0.82 + rand() * 0.36);
        const baseH = (820 + density * 780) * (0.85 + rand() * 0.3);
        const baseAlt = this.baseAltM + (isOvercastCell ? -60 + rand() * 140 : rand() * 180);
        const baseBright = isRainCell ? 0.50 - radarRain * 0.12 : isOvercastCell ? 0.72 : 0.88;

        const baseCloud = this.cloudCollection.add({
          position: Cesium.Cartesian3.fromDegrees(lon, lat, baseAlt),
          scale: new Cesium.Cartesian2(baseW, baseH),
          maximumSize: new Cesium.Cartesian3(26, 14, 15),
          slice: 0.34 + rand() * 0.18,
          brightness: baseBright,
          color: Cesium.Color.WHITE,
        });
        this.cloudEntries.push({
          cloud: baseCloud,
          baseBrightness: baseBright,
          isRain: isRainCell,
          isTopTurret: false,
        });

        // B) Stacked sunlit upper cumulus turrets (creates true vertical volume & domes above the cloud sea!)
        const turretCount = this.isMobile ? (isRainCell ? 2 : 1) : (isRainCell ? 3 : 2);
        for (let k = 0; k < turretCount; k++) {
          const offKm = (0.35 + rand() * 0.65) * (isOvercastCell ? 1.25 : 0.85);
          const ang = rand() * Math.PI * 2;
          const tLat = lat + (Math.sin(ang) * offKm) / 111.32;
          const tLon = lon + (Math.cos(ang) * offKm) / (111.32 * cosLat);

          const frac = (k + 1) / (turretCount + 0.5);
          const tAlt = isOvercastCell
            ? this.topAltM - 120 + rand() * (isRainCell ? 750 : 380)
            : this.baseAltM + thicknessM * (0.38 + frac * 0.58) + rand() * 220;

          const tW = baseW * (0.62 + rand() * 0.35);
          const tH = baseH * (0.72 + rand() * 0.45) * (isRainCell ? 1.25 : 1.0);
          const tBright = isRainCell ? 0.86 : 0.98;

          const turret = this.cloudCollection.add({
            position: Cesium.Cartesian3.fromDegrees(tLon, tLat, tAlt),
            scale: new Cesium.Cartesian2(tW, tH),
            maximumSize: new Cesium.Cartesian3(22, 13, 19),
            slice: 0.48 + rand() * 0.25,
            brightness: tBright,
            color: Cesium.Color.WHITE,
          });
          this.cloudEntries.push({
            cloud: turret,
            baseBrightness: tBright,
            isRain: false,
            isTopTurret: true,
          });
        }
      }
    }
  }

  /**
   * Per-frame update: animates wind drift, updates below/above-cloud directional
   * lighting, manages inside-cloud volumetric mist immersion as you climb through
   * the cloud layer, and adapts sky atmosphere below vs above the overcast deck.
   */
  update(dt, sunElev, playerScale, sunEnu) {
    this._timeSec += Math.min(dt, 0.05);
    this._lastSunElev = sunElev;

    const camCarto = this.viewer.camera.positionCartographic;
    const camAltM = camCarto ? camCarto.height : 2.0;

    // Keep clouds visible all the way up into the stratosphere (~120 km) so you can
    // grow huge, rise cleanly above the cloud sea, and look down over the weather!
    const globalFade = 1.0 - Cesium.Math.clamp((camAltM - 95000) / 45000, 0, 1);
    const showClouds = globalFade > 0.01;

    if (this.cloudCollection.show !== showClouds) {
      this.cloudCollection.show = showClouds;
    }

    // Subtle wind billowing in volumetric CumulusCloud noise
    if (showClouds) {
      const drift = Math.min(dt, 0.05) * Math.max(0.08, this.windSpeedMs * 0.022);
      this._noiseOffset.x += Math.sin(this.windDirRad) * drift;
      this._noiseOffset.y += Math.cos(this.windDirRad) * drift;
      this.cloudCollection.noiseOffset = this._noiseOffset;
    }

    // Smoothly track whether the camera is BELOW (0) or ABOVE (1) the cloud deck
    const midDeckAlt = (this.baseAltM + this.topAltM) * 0.5;
    const deckSpan = Math.max(300, (this.topAltM - this.baseAltM) * 0.55);
    const cameraAboveDeck = Cesium.Math.clamp((camAltM - (midDeckAlt - deckSpan * 0.25)) / (deckSpan * 0.9), 0, 1);

    // Update every curved volumetric cloud deck primitive
    const sE = sunEnu?.east ?? 0.5;
    const sN = sunEnu?.north ?? -0.5;
    const sU = sunEnu?.up ?? 0.7;

    for (const item of this.deckPrimitives) {
      item.primitive.show = showClouds;
      if (!showClouds) continue;
      const u = item.material.uniforms;
      u.u_time = this._timeSec;
      u.u_sunElev = sunElev;
      u.u_sunEast = sE;
      u.u_sunNorth = sN;
      u.u_sunUp = sU;
      u.u_camAltM = camAltM;
      u.u_globalFade = globalFade;
      u.u_cameraAbove = item.isCirrus
        ? Cesium.Math.clamp((camAltM - (item.altM - 400)) / 800, 0, 1)
        : cameraAboveDeck;
    }

    // Update CumulusCloud puff lighting (brighter sunlit white when viewed from above!)
    this._updateCumulusLighting(sunElev, cameraAboveDeck, globalFade);

    // Compute smooth inside-cloud volumetric mist immersion when climbing through the cloud layer
    const pad = 110;
    let inCloud = 0;
    if (this.centerTotalCover > 0.28 && camAltM >= this.baseAltM - pad && camAltM <= this.topAltM + pad) {
      const enter = Cesium.Math.clamp((camAltM - (this.baseAltM - pad)) / (pad * 2.2), 0, 1);
      const exit = Cesium.Math.clamp((this.topAltM + pad - camAltM) / (pad * 2.2), 0, 1);
      const coverScale = Cesium.Math.clamp((this.centerTotalCover - 0.25) / 0.75, 0, 1);
      inCloud = Math.min(enter, exit) * coverScale;
    }

    this._applyCloudImmersionVisual(inCloud, sunElev);

    // Adapt sky & atmosphere: overcast muted sky ONLY while below the cloud deck!
    // The instant you rise above topAltM, clear blue sky & radiant sun return!
    if (this.world && typeof this.world.setWeatherAtmosphere === 'function') {
      const overcastStrength = Cesium.Math.clamp((this.centerTotalCover - 0.62) / 0.35, 0, 1);
      const belowFactor = 1.0 - Cesium.Math.clamp((camAltM - (this.topAltM - 140)) / 360, 0, 1);
      this.world.setWeatherAtmosphere(overcastStrength * belowFactor);
    }
  }

  _updateCumulusLighting(sunElev, cameraAboveDeck, globalFade) {
    if (this.cloudEntries.length === 0) return;

    const dayFactor = Cesium.Math.clamp((sunElev + 0.08) / 0.36, 0, 1);
    const twilightFactor = Math.exp(-Math.pow((sunElev - 0.03) / 0.16, 2));

    const r = Math.min(1, 0.16 + 0.84 * dayFactor + 0.24 * twilightFactor);
    const g = Math.min(1, 0.20 + 0.80 * dayFactor + 0.06 * twilightFactor);
    const b = Math.min(1, 0.31 + 0.69 * dayFactor - 0.10 * twilightFactor);

    const stormTint = new Cesium.Color(r * 0.72, g * 0.76, b * 0.84, globalFade);
    const fairTint = new Cesium.Color(r, g, b, globalFade);
    const topSunTint = new Cesium.Color(
      Math.min(1, r * 1.04),
      Math.min(1, g * 1.03),
      Math.min(1, b * 1.02),
      globalFade
    );

    const aboveBoost = 1.0 + 0.18 * cameraAboveDeck;

    for (const entry of this.cloudEntries) {
      if (entry.isTopTurret) {
        entry.cloud.color = topSunTint;
      } else {
        entry.cloud.color = entry.isRain && cameraAboveDeck < 0.5 ? stormTint : fairTint;
      }
      entry.cloud.brightness = Math.min(
        1.0,
        entry.baseBrightness * (0.26 + 0.74 * dayFactor) * aboveBoost
      );
    }
  }

  _applyCloudImmersionVisual(inCloud, sunElev) {
    if (!this.elImmersion) return;
    const opacity = inCloud > 0.01 ? Math.min(0.86, inCloud * 0.88) : 0;

    if (Math.abs(opacity - this._lastImmersion) > 0.008) {
      this._lastImmersion = opacity;
      this.elImmersion.style.opacity = opacity.toFixed(3);

      if (opacity > 0.01) {
        const dayF = Cesium.Math.clamp((sunElev + 0.08) / 0.36, 0, 1);
        const twiF = Math.exp(-Math.pow((sunElev - 0.03) / 0.16, 2));
        const r = Math.round(Math.min(255, (42 + 195 * dayF + 48 * twiF)));
        const g = Math.round(Math.min(255, (48 + 194 * dayF + 14 * twiF)));
        const b = Math.round(Math.min(255, (68 + 182 * dayF - 18 * twiF)));
        this.elImmersion.style.background =
          `radial-gradient(circle at 30% 35%, rgba(${Math.min(255, r + 18)}, ${Math.min(255, g + 18)}, ${Math.min(255, b + 16)}, 0.55) 0%, transparent 60%), ` +
          `linear-gradient(180deg, rgba(${r}, ${g}, ${b}, 0.96) 0%, rgba(${Math.max(0, r - 16)}, ${Math.max(0, g - 14)}, ${Math.max(0, b - 10)}, 0.94) 100%)`;
      }
    }
  }
}
