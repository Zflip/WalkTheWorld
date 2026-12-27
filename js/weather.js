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
  // Seamless infinite tiling with clamped derivatives to avoid grazing horizon shimmer
  vec2 dpx = clamp(dFdx(p), vec2(-0.25), vec2(0.25));
  vec2 dpy = clamp(dFdy(p), vec2(-0.25), vec2(0.25));
  return textureGrad(u_noiseTex, fract(p), dpx, dpy).rgb;
}

float wtwSampleField(vec2 uv, vec2 drift) {
  vec2 scale = (u_isCirrus > 0.5) ? vec2(4.0, 10.0) : vec2(6.0, 6.0);
  vec2 p = uv * scale + drift;
  vec3 n1 = wtwTex(p);
  vec2 warp = (n1.rb - 0.5) * (u_isCirrus > 0.5 ? 0.22 : 0.18);
  vec3 n2 = wtwTex(p * 2.0 + warp - drift * 0.5);
  // Blend macro FBM (r) + sculpted cauliflower cumulus billows (g) + wispy edge detail (b)
  return clamp(n1.r * 0.40 + n2.g * 0.44 + n2.b * 0.16, 0.0, 1.0);
}

czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material material = czm_getDefaultMaterial(materialInput);

  vec2 st = materialInput.st;
  vec2 centered = (st - 0.5) * 2.0;
  float radial = length(centered);
  if (radial >= 1.0 || u_globalFade <= 0.002) {
    material.alpha = 0.0;
    return material;
  }

  // R = cloud cover (or cirrus cover when u_isCirrus > 0.5), G = rain intensity, B = snow intensity
  vec4 wx = texture(u_dataTex, clamp(st, 0.005, 0.995));
  float cover = wx.r;
  float rain = (u_isCirrus > 0.5) ? 0.0 : wx.g;
  float snow = (u_isCirrus > 0.5) ? 0.0 : wx.b;

  if (cover < 0.04 && rain < 0.04 && snow < 0.04) {
    material.alpha = 0.0;
    return material;
  }
  cover = max(cover, max(rain, snow));

  // Wind drift + per-layer horizontal parallax so stacked strata have genuine 3D volume
  vec2 drift = vec2(u_windX, u_windY) * u_time + vec2(u_layerNorm * 0.11, -u_layerNorm * 0.07);
  vec3 macroSample = wtwTex(st * 3.0 + drift * 0.45);
  float broad = macroSample.r;

  // Organic FBM breakup + strict outer circle safety mask so square mesh border never appears
  float organicFade = 1.0 - smoothstep(0.62, 0.95, radial + (broad - 0.5) * 0.22);
  float strictBorder = smoothstep(1.0, 0.87, radial);
  float edgeFade = organicFade * strictBorder;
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

    float isCrown = smoothstep(0.55, 0.94, u_layerNorm);
    float solidSeal = overcast * (1.0 - 0.58 * isCrown);
    float layerAlpha = max(shape * (0.56 + 0.42 * cover), solidSeal * (0.90 + 0.10 * broad));

    float crownBillow = smoothstep(0.24, 0.72, field * 0.84 + broad * 0.16);
    layerAlpha = mix(layerAlpha, max(shape, overcast * (0.28 + 0.72 * crownBillow)), isCrown * 0.75);

    alpha = clamp(layerAlpha, 0.0, 0.97);
  }

  // Smooth pass-through fade + soft 3D player clearing radius
  float altDist = abs(u_camAltM - u_layerAltM);
  float passFade = (u_isCirrus > 0.5)
    ? smoothstep(90.0, 520.0, altDist)
    : smoothstep(14.0, 115.0, altDist);

  float clearFade = 1.0;
  if (u_clearRadiusM > 1.0) {
    vec2 dHorizM = (st - vec2(u_camU, u_camV)) * 360000.0;
    float dist3D = length(vec3(dHorizM, altDist));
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

  // Only color the TOP cloud stratum (u_layerNorm >= 0.85) blue/pink;
  // all under-cloud layers always keep normal natural white/grey cloud colors!
  float isTopLayer = smoothstep(0.82, 0.98, u_layerNorm);
  float rainF = smoothstep(0.04, 0.50, rain) * u_showPrecipColors * isTopLayer;
  float snowF = smoothstep(0.04, 0.50, snow) * u_showPrecipColors * isTopLayer;
  float precipSum = rainF + snowF;

  // ---- 1. BELOW-CLOUD UNDERSIDE LIGHTING ----
  vec3 fairBaseCol = vec3(0.88, 0.91, 0.96);
  vec3 overcastBaseCol = vec3(0.62, 0.67, 0.74);
  vec3 belowCol = mix(fairBaseCol, overcastBaseCol, overcast * 0.80);

  if (precipSum > 0.005) {
    vec3 rainBlueBelow = mix(vec3(0.28, 0.62, 1.0), vec3(0.14, 0.46, 0.96), clamp(rain * 1.1, 0.0, 1.0));
    vec3 snowPinkBelow = mix(vec3(1.0, 0.52, 0.80), vec3(1.0, 0.34, 0.68), clamp(snow * 1.1, 0.0, 1.0));
    vec3 precipBelow = (rainBlueBelow * rainF + snowPinkBelow * snowF) / max(precipSum, 0.001);
    belowCol = mix(belowCol, precipBelow, clamp(max(rainF, snowF) * 0.88, 0.0, 0.88));
  }

  float undersideRelief = mix(0.74, 1.18, smoothstep(0.16, 0.86, billow));
  float transmit = pow(clamp(1.0 - cover * 0.62 + billow * 0.38, 0.0, 1.0), 2.0) * (0.16 + 0.12 * u_layerNorm);
  belowCol = belowCol * undersideRelief + vec3(transmit * (1.0 - 0.55 * clamp(max(rainF, snowF), 0.0, 1.0)));

  // ---- 2. ABOVE-CLOUD SUNLIT BILLOWING SEA-OF-CLOUDS LIGHTING ----
  vec3 col = belowCol;
  if (u_cameraAbove > 0.02) {
    vec3 sunDir = normalize(vec3(u_sunEast, u_sunNorth, max(0.08, u_sunUp)));
    float eps = 0.0045;
    vec2 pTop = st * 12.0 + drift * 0.45;
    float hC = wtwTex(pTop).g;
    float hR = wtwTex(pTop + vec2(eps * 12.0, 0.0)).g;
    float hU = wtwTex(pTop + vec2(0.0, eps * 12.0)).g;
    float gx = (hR - hC) * 8.5;
    float gy = (hU - hC) * 8.5;
    vec3 bumpN = normalize(vec3(-gx, -gy, 1.0));

    float ndl = clamp(dot(bumpN, sunDir) * 0.70 + 0.30, 0.0, 1.0);
    vec3 sunlitCrest = vec3(1.0, 0.996, 0.988);
    vec3 valleyShadow = vec3(0.56, 0.66, 0.82);

    if (precipSum > 0.005) {
      vec3 rainCrest = vec3(0.36, 0.74, 1.0);
      vec3 rainValley = vec3(0.12, 0.40, 0.88);
      vec3 snowCrest = vec3(1.0, 0.62, 0.86);
      vec3 snowValley = vec3(0.84, 0.32, 0.64);
      vec3 pCrest = (rainCrest * rainF + snowCrest * snowF) / max(precipSum, 0.001);
      vec3 pValley = (rainValley * rainF + snowValley * snowF) / max(precipSum, 0.001);
      float pBlend = clamp(max(rainF, snowF) * 0.90, 0.0, 0.90);
      sunlitCrest = mix(sunlitCrest, pCrest, pBlend);
      valleyShadow = mix(valleyShadow, pValley, pBlend);
    }

    float domeLit = smoothstep(0.14, 0.86, ndl * 0.62 + billow * 0.38);
    vec3 aboveCol = mix(valleyShadow, sunlitCrest, domeLit);
    aboveCol *= mix(0.84, 1.04, u_layerNorm);
    col = mix(belowCol, aboveCol, u_cameraAbove);
  }

  // Real-world Day / Golden-Hour Sunset / Moonlit Night atmospheric tint
  vec3 dayLight = vec3(1.0, 0.99, 0.98);
  vec3 nightLight = vec3(0.18, 0.22, 0.32);
  vec3 twilightTint = mix(vec3(1.04, 0.68, 0.48), vec3(1.10, 0.82, 0.56), u_cameraAbove);

  vec3 envLight = mix(nightLight, dayLight, dayF);
  envLight = mix(envLight, twilightTint, twiF * (0.65 - 0.35 * clamp(max(rainF, snowF), 0.0, 1.0)));
  // Keep blue rain / pink snow clouds readable even at night
  if (precipSum > 0.05) {
    envLight = max(envLight, vec3(0.42, 0.44, 0.50));
  }
  col *= envLight;

  if (u_isCirrus > 0.5) {
    col = mix(col, vec3(0.98, 0.99, 1.0) * envLight, 0.55);
  }

  material.diffuse = clamp(col, 0.0, 1.0);
  // Controlled live by Settings -> Cloud Transparency slider (0-100%)
  material.alpha = clamp(alpha * u_opacityScale, 0.0, 1.0);
  return material;
}
`;

/**
 * Single-draw-call planetary Cube-Sphere cloud shader (visible at giant/orbital scale
 * from ~24 km up to 1,500 km). Uses exact ECEF unit normal (surfN) on a pole-free
 * 6-face Cube-Sphere + 3D triplanar seamless noise so clouds at the North & South Poles
 * and +/-180° antimeridian are 100% seamless with ZERO single-point pinching!
 * Renders crisp white clouds, vivid BLUE rain clouds, and vivid PINK snow clouds at
 * 60% transparency (40% max opacity).
 */
const GLOBAL_CLOUD_SHADER = `
vec3 wtwGlobalTex(vec2 p) {
  vec2 dpx = clamp(dFdx(p), vec2(-0.22), vec2(0.22));
  vec2 dpy = clamp(dFdy(p), vec2(-0.22), vec2(0.22));
  return textureGrad(u_noiseTex, fract(p), dpx, dpy).rgb;
}

vec3 wtwTriplanar(vec3 n, vec3 w, float freq, vec2 drift) {
  vec3 tx = wtwGlobalTex(n.yz * freq + drift);
  vec3 ty = wtwGlobalTex(n.xz * freq + drift * vec2(-0.75, 0.65));
  vec3 tz = wtwGlobalTex(n.xy * freq + drift * vec2(0.65, -0.75));
  return tx * w.x + ty * w.y + tz * w.z;
}

czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material material = czm_getDefaultMaterial(materialInput);

  if (u_globalAlpha <= 0.005) {
    material.alpha = 0.0;
    return material;
  }

  // Exact ECEF unit normal from the pole-free Cube-Sphere mesh
  vec3 surfN = normalize((czm_inverseView * vec4(materialInput.normalEC, 0.0)).xyz);

  // 100% isotropic 3D triplanar cloud swirl — identical crisp detail at Equator, Antimeridian & BOTH Poles!
  vec3 triW = pow(abs(surfN), vec3(4.0));
  triW /= max(triW.x + triW.y + triW.z, 0.0001);

  vec2 drift = vec2(u_time * 0.00045, u_time * 0.00012);
  vec3 n1 = wtwTriplanar(surfN, triW, 3.4, drift);
  vec3 warpN = normalize(surfN + (n1 - 0.5) * 0.085);
  vec3 n2 = wtwTriplanar(warpN, triW, 6.8, -drift * 0.65);

  // Organic 3D weather-front meander (~1.6° in true 3D sphere space) so no grid contour is ever a straight line!
  vec3 dataN = normalize(surfN + (n1 - 0.5) * 0.028);
  float lat = asin(clamp(dataN.z, -1.0, 1.0));
  float lon = atan(dataN.y, dataN.x);
  vec2 dataUv = vec2(fract(lon / 6.28318530 + 0.5), clamp(lat / 3.14159265 + 0.5, 0.002, 0.998));

  vec4 wx = textureLod(u_globalTex, dataUv, 0.0);
  float cover = wx.r;
  float rain = wx.g;
  float snow = wx.b;

  if (cover < 0.04 && rain < 0.03 && snow < 0.03) {
    material.alpha = 0.0;
    return material;
  }

  float detail = clamp(n1.r * 0.44 + n2.g * 0.41 + n2.b * 0.15, 0.0, 1.0);
  float effCover = clamp(max(cover, max(rain, snow) * 1.25), 0.0, 1.0);
  float overcast = smoothstep(0.70, 0.95, effCover);

  float thresh = mix(0.65, 0.14, effCover);
  float shape = smoothstep(thresh, thresh + 0.22, detail);
  float cloudDensity = max(shape * (0.56 + 0.44 * effCover), overcast * (0.58 + 0.42 * detail));

  // Real astronomical planetary day / twilight terminator / night lighting in ECEF
  vec3 sunDir = normalize(vec3(u_sunX, u_sunY, u_sunZ));
  float sunDot = dot(surfN, sunDir);

  float dayF = clamp((sunDot + 0.18) / 0.28, 0.0, 1.0);
  float twiF = exp(-pow((sunDot + 0.02) / 0.15, 2.0));

  // Bright cotton-white albedo for dry clouds with crisp swirling billow relief
  float billowShade = mix(0.84, 1.08, smoothstep(0.16, 0.86, detail));
  vec3 cloudBase = mix(vec3(0.94, 0.97, 1.0), vec3(1.0, 1.0, 1.0), smoothstep(0.20, 0.80, detail)) * billowShade;

  // Weather & Radar style palette: WHITE clouds, or WHITE + vivid BLUE rain + vivid PINK snow
  float rainF = smoothstep(0.03, 0.45, rain) * u_showPrecipColors;
  float snowF = smoothstep(0.03, 0.45, snow) * u_showPrecipColors;
  float precipSum = rainF + snowF;
  float precipMax = max(rainF, snowF);

  if (precipSum > 0.005) {
    vec3 rainBlue = mix(vec3(0.24, 0.68, 1.0), vec3(0.06, 0.44, 1.0), clamp(rain * 1.15, 0.0, 1.0)) * billowShade;
    vec3 snowPink = mix(vec3(1.0, 0.50, 0.82), vec3(1.0, 0.24, 0.66), clamp(snow * 1.15, 0.0, 1.0)) * billowShade;
    vec3 precipCol = (rainBlue * rainF + snowPink * snowF) / max(precipSum, 0.001);
    cloudBase = mix(cloudBase, precipCol, clamp(precipMax * 0.92, 0.0, 0.92));
  }

  vec3 dayLight = vec3(1.0, 1.0, 1.0);
  vec3 nightLight = vec3(0.42, 0.46, 0.54);
  vec3 twiLight = vec3(1.06, 0.88, 0.74);

  vec3 env = mix(nightLight, dayLight, dayF);
  env = mix(env, twiLight, twiF * (0.52 - 0.32 * precipMax));
  if (precipMax > 0.05) {
    env = max(env, vec3(0.62, 0.64, 0.70));
  }

  vec3 finalCol = cloudBase * env;

  // Soft 3D clearing pocket around the player while transitioning near the 20 km orbital shell
  float globalClear = 1.0;
  if (u_globalClearRad > 0.0001) {
    vec3 camDir = normalize(vec3(u_camDirX, u_camDirY, u_camDirZ));
    float angDist = acos(clamp(dot(surfN, camDir), -1.0, 1.0));
    float noisyAng = angDist + (detail - 0.5) * u_globalClearRad * 0.45;
    globalClear = smoothstep(u_globalClearRad * 0.45, u_globalClearRad * 1.15, noisyAng);
  }

  // Controlled live by Settings -> Cloud Transparency slider (0% = opaque, 100% = invisible)
  float finalAlpha = clamp(pow(cloudDensity, 0.78) * u_globalAlpha * globalClear * u_maxOpacity, 0.0, u_maxOpacity);
  // Output via emission with diffuse=0 so MaterialAppearance(flat:false) passes real normals with exact unlit color
  material.diffuse = vec3(0.0);
  material.specular = 0.0;
  material.emission = clamp(finalCol, 0.0, 1.0);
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

    // Worldwide live wind vector map (256x128 equirectangular: R=downwindEast, G=downwindNorth, B=speed)
    this.globalWindCanvas = this._createDefaultWindCanvas();
    this.globalWindVersion = 0;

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

    // User-configurable cloud transparency (0% = opaque, 60% = default, 100% = invisible)
    this.cloudTransparencyPct = 60;
    this.cloudMaxOpacity = 0.40;
    // User-configurable rain/snow coloring (false = default normal white clouds, true = white/blue/pink)
    this.showPrecipColors = false;

    // ── Local 3D Rain & Snow Precipitation Particle Engine ──
    this._localWeatherPixels = null;
    this._localWeatherSize = 0;
    this._rainLines = null;
    this._rainParticles = [];
    this._snowPoints = null;
    this._snowParticles = [];
    this._precipEnu = new Cesium.Matrix4();
    this._precipEast = new Cesium.Cartesian3();
    this._precipNorth = new Cesium.Cartesian3();
    this._precipUp = new Cesium.Cartesian3();
    this._precipA = new Cesium.Cartesian3();
    this._precipB = new Cesium.Cartesian3();
    this._precipDebugOverride = null; // null | { rain, snow }
    this.activePrecip = { rain: 0, snow: 0 };
  }

  getSummary() {
    return this.summaryText;
  }

  /**
   * Live local & worldwide wind state for realistic downwind wave flow and Beaufort wave sizing.
   * Converts meteorological wind_direction_10m ("FROM") -> true downwind wave travel vector ("TOWARD").
   */
  getWindState() {
    const speedMs = Number.isFinite(this.windSpeedMs) ? Math.max(0.2, this.windSpeedMs) : 4.0;
    const fromRad = Number.isFinite(this.windDirRad) ? this.windDirRad : 0;
    return {
      speedMs,
      downwindEast: -Math.sin(fromRad),
      downwindNorth: -Math.cos(fromRad),
      windFromDeg: ((fromRad * 180) / Math.PI + 360) % 360,
      globalWindCanvas: this.globalWindCanvas,
      globalWindVersion: this.globalWindVersion,
    };
  }

  ensureGlobalWindData() {
    this._ensureGlobalWeatherSphere();
  }

  _createDefaultWindCanvas() {
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 8;
    const ctx = c.getContext('2d');
    // Default gentle westerly breeze (~5 m/s eastward: R=149, G=128, B=51, A=255)
    ctx.fillStyle = 'rgb(149, 128, 51)';
    ctx.fillRect(0, 0, c.width, c.height);
    return c;
  }

  _computeStratumOpacityScale(isCirrus) {
    const target = Math.max(0, Math.min(1, this.cloudMaxOpacity));
    if (target <= 0.002) return 0;
    if (isCirrus) return target;
    const strataCount = this.world?.quality === 'high' ? 3 : 2;
    return 1 - Math.pow(1 - Math.min(0.98, target), 1 / strataCount);
  }

  /**
   * Set cloud transparency from Settings slider (0..100%).
   * 0% = fully opaque clouds, 60% = balanced default, 100% = completely transparent / hidden.
   */
  setCloudTransparency(pct) {
    const clamped = Cesium.Math.clamp(Number(pct) || 0, 0, 100);
    this.cloudTransparencyPct = clamped;
    this.cloudMaxOpacity = 1 - clamped / 100;

    for (const item of this.deckPrimitives) {
      if (item.material?.uniforms) {
        item.material.uniforms.u_opacityScale = this._computeStratumOpacityScale(item.isCirrus);
      }
      if (this.cloudMaxOpacity <= 0.002 && item.primitive) {
        item.primitive.show = false;
      }
    }
    if (this.globalMaterial?.uniforms) {
      this.globalMaterial.uniforms.u_maxOpacity = this.cloudMaxOpacity;
    }
    if (this.cloudMaxOpacity <= 0.002 && this.globalPrimitive) {
      this.globalPrimitive.show = false;
    }
  }

  /**
   * Toggle between normal white clouds (false) and rain=blue / snow=pink colored clouds (true).
   */
  setShowPrecipColors(enabled) {
    this.showPrecipColors = Boolean(enabled);
    const val = this.showPrecipColors ? 1.0 : 0.0;
    for (const item of this.deckPrimitives) {
      if (item.material?.uniforms) {
        item.material.uniforms.u_showPrecipColors = val;
      }
    }
    if (this.globalMaterial?.uniforms) {
      this.globalMaterial.uniforms.u_showPrecipColors = val;
    }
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
    let anyNearbySnow = false;
    const rawCells = [];

    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const idx = Math.min(r * 3 + c, list.length - 1);
        const entry = list[idx] || {};
        const cur = entry.current || {};
        const code = cur.weather_code ?? 0;
        const isSnowCode = code === 71 || code === 73 || code === 75 || code === 77 || code === 85 || code === 86;
        const snowCm = cur.snowfall ?? 0;
        if (isSnowCode || snowCm > 0.04) {
          anyNearbySnow = true;
        }
        rawCells.push({ r, c, cur, elev: entry.elevation ?? 0 });
      }
    }

    for (let r = 0; r < 3; r++) {
      const row = [];
      for (let c = 0; c < 3; c++) {
        const cell = rawCells[r * 3 + c];
        const cur = cell.cur;
        const code = cur.weather_code ?? 0;
        const isSnowCode = code === 71 || code === 73 || code === 75 || code === 77 || code === 85 || code === 86;
        const isRainCode = (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95;
        const snowCm = cur.snowfall ?? 0;
        const rainMm = cur.rain ?? 0;
        const precipMm = cur.precipitation ?? 0;
        const tempC = Number.isFinite(cur.temperature_2m) ? cur.temperature_2m : 12;
        const dewC = Number.isFinite(cur.dew_point_2m) ? cur.dew_point_2m : tempC - 2.0;
        // Wet-bulb approximation: snow falls in alpine valleys even up to +2.5°C when wet-bulb is cold
        const wetBulbC = tempC - Math.max(0, tempC - dewC) * 0.33;

        let snowFrac = Cesium.Math.clamp((2.4 - wetBulbC) / 2.0, 0, 1);
        if (isSnowCode || snowCm > 0.05) snowFrac = Math.max(snowFrac, 0.92);
        else if (anyNearbySnow && tempC <= 2.8) snowFrac = Math.max(snowFrac, 0.88);

        const totalPrecipAmt = Math.min(
          1,
          Math.max(
            precipMm / 2.2,
            rainMm / 2.2,
            snowCm / 0.55,
            (isSnowCode || isRainCode) ? 0.60 : 0
          )
        );

        // Cleanly separate snow vs rain using snowFrac so cold alpine snow never leaks into blue rain!
        const snowIntensity = Math.min(
          1,
          Math.max(snowCm / 0.55, isSnowCode ? 0.70 : 0, totalPrecipAmt * snowFrac)
        );
        const rainIntensity = snowFrac >= 0.72
          ? 0
          : Math.min(1, totalPrecipAmt * (1 - snowFrac));

        row.push({
          total: (cur.cloud_cover ?? 0) / 100,
          low: (cur.cloud_cover_low ?? cur.cloud_cover ?? 0) / 100,
          mid: (cur.cloud_cover_mid ?? 0) / 100,
          high: (cur.cloud_cover_high ?? 0) / 100,
          precip: precipMm + rainMm * 0.5 + snowCm * 0.5,
          rain: rainIntensity,
          snow: snowIntensity,
          snowFrac,
          code,
          temp: tempC,
          dewPoint: dewC,
          wetBulb: wetBulbC,
          stationElev: cell.elev,
          humidity: cur.relative_humidity_2m,
          windKmh: cur.wind_speed_10m ?? 12,
          windDir: cur.wind_direction_10m ?? 0,
        });
      }
      grid.push(row);
    }

    return { grid, dLat, dLon, center: grid[1][1], anyNearbySnow };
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
      rain: lerpField('rain'),
      snow: lerpField('snow'),
      snowFrac: lerpField('snowFrac'),
      temp: lerpField('temp'),
      wetBulb: lerpField('wetBulb'),
    };
  }

  /**
   * Pure-JS 2-pass separable box blur (runs twice for smooth Gaussian falloff).
   * Works identically on Safari/iOS WebKit (unlike ctx.filter), supports exact periodic
   * horizontal wrapping (wrapX = true) with optional latitude-aware spherical radius
   * scaling (sphericalLat = true -> equal km blur at Equator AND Poles, zero pie-slice wedges!).
   */
  _blurRgbaBuffer(px, w, h, radius = 2, wrapX = false, passes = 2, sphericalLat = false) {
    const tmp = new Uint8ClampedArray(px.length);

    for (let pass = 0; pass < passes; pass++) {
      // Horizontal pass: px -> tmp (using sliding window O(w*h) so large polar radii stay instant!)
      for (let y = 0; y < h; y++) {
        const rowOff = y * w;
        let rx = radius;
        if (sphericalLat && wrapX) {
          const latRad = (0.5 - y / Math.max(1, h - 1)) * Math.PI;
          const cosLat = Math.max(0.08, Math.cos(latRad));
          rx = Math.min(Math.floor(w * 0.22), Math.max(radius, Math.round(radius / cosLat)));
        }
        const spanX = rx * 2 + 1;

        if (wrapX) {
          let rSum = 0;
          let gSum = 0;
          let bSum = 0;
          for (let k = -rx; k <= rx; k++) {
            const sx = ((k % w) + w) % w;
            const si = (rowOff + sx) * 4;
            rSum += px[si];
            gSum += px[si + 1];
            bSum += px[si + 2];
          }
          for (let x = 0; x < w; x++) {
            const di = (rowOff + x) * 4;
            tmp[di] = Math.round(rSum / spanX);
            tmp[di + 1] = Math.round(gSum / spanX);
            tmp[di + 2] = Math.round(bSum / spanX);
            tmp[di + 3] = 255;

            const oldX = (((x - rx) % w) + w) % w;
            const newX = (((x + rx + 1) % w) + w) % w;
            const oi = (rowOff + oldX) * 4;
            const ni = (rowOff + newX) * 4;
            rSum += px[ni] - px[oi];
            gSum += px[ni + 1] - px[oi + 1];
            bSum += px[ni + 2] - px[oi + 2];
          }
        } else {
          for (let x = 0; x < w; x++) {
            let rSum = 0;
            let gSum = 0;
            let bSum = 0;
            for (let k = -rx; k <= rx; k++) {
              const sx = x + k < 0 ? 0 : x + k >= w ? w - 1 : x + k;
              const si = (rowOff + sx) * 4;
              rSum += px[si];
              gSum += px[si + 1];
              bSum += px[si + 2];
            }
            const di = (rowOff + x) * 4;
            tmp[di] = Math.round(rSum / spanX);
            tmp[di + 1] = Math.round(gSum / spanX);
            tmp[di + 2] = Math.round(bSum / spanX);
            tmp[di + 3] = 255;
          }
        }
      }

      // Vertical pass: tmp -> px
      const spanY = radius * 2 + 1;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          let rSum = 0;
          let gSum = 0;
          let bSum = 0;
          for (let k = -radius; k <= radius; k++) {
            const sy = y + k < 0 ? 0 : y + k >= h ? h - 1 : y + k;
            const si = (sy * w + x) * 4;
            rSum += tmp[si];
            gSum += tmp[si + 1];
            bSum += tmp[si + 2];
          }
          const di = (y * w + x) * 4;
          px[di] = Math.round(rSum / spanY);
          px[di + 1] = Math.round(gSum / spanY);
          px[di + 2] = Math.round(bSum / spanY);
          px[di + 3] = 255;
        }
      }
    }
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
      if (this._rainLines) {
        list.push(this._rainLines);
      }
      if (this._snowPoints) {
        list.push(this._snowPoints);
      }
      this.world.setWeatherExclusions(list);
    }
  }

  /**
   * Build 64x64 RGBA data textures spanning 360 km x 360 km around the player:
   *  - main canvas: R = totalCloud, G = rain (BLUE), B = snow (PINK), A = 255
   *  - cirrus canvas: R = highCloud, G = 0, B = 0, A = 255
   */
  _buildSpatialWeatherTexture(centerLat, centerLon, halfSpanM, meteo, radarData) {
    const size = 64;
    const mainCanvas = document.createElement('canvas');
    mainCanvas.width = size;
    mainCanvas.height = size;
    const mainCtx = mainCanvas.getContext('2d');
    const mainImg = mainCtx.createImageData(size, size);
    const px = mainImg.data;

    const cirrusCanvas = document.createElement('canvas');
    cirrusCanvas.width = size;
    cirrusCanvas.height = size;
    const cirrusCtx = cirrusCanvas.getContext('2d');
    const cirrusImg = cirrusCtx.createImageData(size, size);
    const cpx = cirrusImg.data;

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
        const radarPrecip = radarData
          ? this._sampleTileMap(radarData.radarMap, radarData.zoom, lat, lon)
          : 0;
        const satCloud = radarData
          ? this._sampleTileMap(radarData.satMap, radarData.zoom, lat, lon)
          : 0;

        // Classify radar echoes into rain (blue) vs snow (pink) using wet-bulb temp,
        // alpine nearby snowfall context, and elevation-aware snowline!
        const wetBulbC = Number.isFinite(m.wetBulb) ? m.wetBulb : (Number.isFinite(m.temp) ? m.temp : 12);
        let snowFrac = Math.max(
          m.snowFrac || 0,
          Cesium.Math.clamp((2.4 - wetBulbC) / 2.0, 0, 1)
        );
        if ((m.snow || 0) > 0.12) snowFrac = Math.max(snowFrac, 0.90);
        if (meteo?.anyNearbySnow && (m.temp ?? 12) <= 2.8) {
          snowFrac = Math.max(snowFrac, 0.88);
        }

        const snowIntensity = Math.min(1, Math.max(m.snow || 0, radarPrecip * snowFrac));
        const rainIntensity = snowFrac >= 0.72
          ? 0
          : Math.min(1, Math.max((m.rain || 0) * (1 - snowFrac), radarPrecip * (1 - snowFrac)));
        const maxPrecip = Math.max(rainIntensity, snowIntensity);

        const lowD = Math.min(1, Math.max(m.low, maxPrecip * 1.15, satCloud * 0.72));
        const highD = Math.min(1, m.high);
        const totalD = Math.min(1, Math.max(m.total, lowD, m.mid * 0.9, satCloud * 0.85));

        if (totalD > maxAnyCloud) maxAnyCloud = totalD;
        if (highD > maxHighCloud) maxHighCloud = highD;

        const idx = (y * size + x) * 4;
        px[idx] = Math.round(totalD * 255);
        px[idx + 1] = Math.round(rainIntensity * 255);
        px[idx + 2] = Math.round(snowIntensity * 255);
        px[idx + 3] = 255;

        cpx[idx] = Math.round(highD * 255);
        cpx[idx + 1] = 0;
        cpx[idx + 2] = 0;
        cpx[idx + 3] = 255;
      }
    }

    this._blurRgbaBuffer(px, size, size, 1, false, 2);
    this._blurRgbaBuffer(cpx, size, size, 1, false, 2);
    mainCtx.putImageData(mainImg, 0, 0);
    cirrusCtx.putImageData(cirrusImg, 0, 0);

    // Cache CPU pixel copy so 3D rain & snow particles respond to exact local radar cells!
    this._localWeatherPixels = new Uint8ClampedArray(px);
    this._localWeatherSize = size;

    return { canvas: mainCanvas, cirrusCanvas, maxAnyCloud, maxHighCloud };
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
          u_opacityScale: this._computeStratumOpacityScale(isCirrus),
          u_showPrecipColors: this.showPrecipColors ? 1.0 : 0.0,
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
    const { canvas: dataCanvas, cirrusCanvas, maxAnyCloud, maxHighCloud } = this._buildSpatialWeatherTexture(
      centerLat,
      centerLon,
      halfSpanM,
      meteo,
      radarData
    );

    // Optimized volumetric strata count: 2 by default (cuts desktop fill-rate overdraw by 35%+),
    // 3 strata + cirrus only on High Detail mode!
    if (maxAnyCloud >= 0.06) {
      const layerNorms = this.world?.quality === 'high' ? [0.0, 0.48, 1.0] : [0.0, 1.0];
      const layerGap = layerNorms.length > 1 ? thicknessM / (layerNorms.length - 1) : thicknessM;
      const maxSafeRelief = Math.max(30, layerGap * 0.32);

      for (const ln of layerNorms) {
        const altM = this.baseAltM + ln * thicknessM;
        const desiredRelief = ln < 0.3 ? 55 : 120 + ln * 180;
        const reliefAmpM = Math.min(desiredRelief, maxSafeRelief);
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

    // Optional high-altitude wispy cirrus layer reserved for High Detail mode
    if (this.world?.quality === 'high' && maxHighCloud >= 0.25 && baseAgl < 5500) {
      this._addCloudDeckLayer(
        centerLat,
        centerLon,
        baseGroundM + 8200,
        halfSpanM * 1.08,
        cirrusCanvas,
        0.5,
        110,
        true
      );
    }

    // Exclude all cloud layers from ground height sampling
    this._syncWorldExclusions();
    // If the global planetary sphere is already built, refresh it so local alpine snow/rain stays in sync
    if (this.globalMaterial && this._lastGlobalGrid) {
      const updatedTex = this._buildGlobalEquirectTexture(this._lastGlobalGrid, this._lastGlobalRadar);
      this.globalMaterial.uniforms.u_globalTex = updatedTex;
    }
    this.update(0.016, this._lastSunElev, 1.0, this.world?.sunEnu, baseGroundM);
  }

  /**
   * Lazily fetch live WORLDWIDE cloud cover (614-point Open-Meteo global grid +
   * live RainViewer HD global radar composite) and build a single-draw-call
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

      this._lastGlobalGrid = globalGrid;
      this._lastGlobalRadar = globalRadar;
      if (globalGrid) {
        this.globalWindCanvas = this._buildGlobalWindTexture(globalGrid);
        this.globalWindVersion++;
      }
      const texCanvas = this._buildGlobalEquirectTexture(globalGrid, globalRadar);

      if (this.globalMaterial) {
        this.globalMaterial.uniforms.u_globalTex = texCanvas;
        return;
      }

      const geometry = this._createGlobalSphereGeometry(20000);

      const sunFixed = this.world?.sunFixedDir || { x: 1, y: 0, z: 0 };
      this.globalMaterial = new Cesium.Material({
        fabric: {
          uniforms: {
            u_globalTex: texCanvas,
            u_noiseTex: this.noiseCanvas,
            u_time: this._timeSec,
            u_globalAlpha: 0.0,
            u_maxOpacity: this.cloudMaxOpacity,
            u_showPrecipColors: this.showPrecipColors ? 1.0 : 0.0,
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
            materialSupport: Cesium.MaterialAppearance.MaterialSupport.TEXTURED,
            flat: false,
            faceForward: false,
            closed: false,
            translucent: true,
            renderState: {
              depthTest: { enabled: true },
              depthMask: false,
              cull: { enabled: true, face: Cesium.CullFace.BACK },
            },
          }),
          modelMatrix: Cesium.Matrix4.clone(Cesium.Matrix4.IDENTITY),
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
   * Build a pole-free, equal-area 6-face WGS84 Cube-Sphere at altitude altM.
   * Because there are NO polar vertices where longitude triangles pinch to a point,
   * clouds over both the North Pole and South Pole are 100% seamless and undistorted!
   */
  _createGlobalSphereGeometry(altM = 20000) {
    const seg = this.isMobile ? 24 : 36;
    const vertsPerSide = seg + 1;
    const vertsPerFace = vertsPerSide * vertsPerSide;
    const totalVerts = vertsPerFace * 6;
    const totalIndices = seg * seg * 6 * 6;

    const positions = new Float64Array(totalVerts * 3);
    const normals = new Float32Array(totalVerts * 3);
    const sts = new Float32Array(totalVerts * 2);
    const indices = new Uint16Array(totalIndices);

    // 6 cube faces with verified right-handed outward CCW basis (U x V === +N)
    const faces = [
      { n: [ 1,  0,  0], u: [ 0,  1,  0], v: [ 0,  0,  1] }, // +X
      { n: [-1,  0,  0], u: [ 0, -1,  0], v: [ 0,  0,  1] }, // -X
      { n: [ 0,  1,  0], u: [-1,  0,  0], v: [ 0,  0,  1] }, // +Y
      { n: [ 0, -1,  0], u: [ 1,  0,  0], v: [ 0,  0,  1] }, // -Y
      { n: [ 0,  0,  1], u: [ 1,  0,  0], v: [ 0,  1,  0] }, // +Z (North Pole)
      { n: [ 0,  0, -1], u: [ 1,  0,  0], v: [ 0, -1,  0] }, // -Z (South Pole)
    ];

    const posScratch = new Cesium.Cartesian3();
    const nrmScratch = new Cesium.Cartesian3();
    let pIdx = 0;
    let nIdx = 0;
    let stIdx = 0;
    let idxPtr = 0;

    for (let f = 0; f < 6; f++) {
      const { n, u, v } = faces[f];
      const baseVert = f * vertsPerFace;

      for (let j = 0; j <= seg; j++) {
        const vf = j / seg;
        const tb = Math.tan((vf * 2 - 1) * Math.PI * 0.25);
        for (let i = 0; i <= seg; i++) {
          const uf = i / seg;
          const ta = Math.tan((uf * 2 - 1) * Math.PI * 0.25);

          const dx = n[0] + u[0] * ta + v[0] * tb;
          const dy = n[1] + u[1] * ta + v[1] * tb;
          const dz = n[2] + u[2] * ta + v[2] * tb;
          const invLen = 1 / Math.hypot(dx, dy, dz);
          const nx = dx * invLen;
          const ny = dy * invLen;
          const nz = dz * invLen;

          const lat = Math.asin(Math.max(-1, Math.min(1, nz)));
          const lon = Math.atan2(ny, nx);

          Cesium.Cartesian3.fromRadians(lon, lat, altM, Cesium.Ellipsoid.WGS84, posScratch);
          Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(posScratch, nrmScratch);

          positions[pIdx++] = posScratch.x;
          positions[pIdx++] = posScratch.y;
          positions[pIdx++] = posScratch.z;

          normals[nIdx++] = nrmScratch.x;
          normals[nIdx++] = nrmScratch.y;
          normals[nIdx++] = nrmScratch.z;

          sts[stIdx++] = uf;
          sts[stIdx++] = vf;
        }
      }

      for (let j = 0; j < seg; j++) {
        for (let i = 0; i < seg; i++) {
          const a = baseVert + j * vertsPerSide + i;
          const b = a + 1;
          const c = a + vertsPerSide;
          const d = c + 1;
          indices[idxPtr++] = a;
          indices[idxPtr++] = b;
          indices[idxPtr++] = d;
          indices[idxPtr++] = a;
          indices[idxPtr++] = d;
          indices[idxPtr++] = c;
        }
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
   * Dense multi-batch Open-Meteo global query:
   *  - Desktop: 36 lon x 17 lat (10° x 10° from -80°..+80°) + North/South Poles = 614 live stations
   *  - Mobile:  24 lon x 13 lat (15° x 13.3° from -80°..+80°) + North/South Poles = 314 live stations
   * Runs in parallel chunks for fast worldwide coverage of clouds, rain, snow & temperature.
   */
  async _fetchGlobalOpenMeteoGrid() {
    const rows = this.isMobile ? 13 : 17; // -80° to +80°
    const cols = this.isMobile ? 24 : 36; // 15° or 10° longitude spacing
    const lonStep = 360 / cols;
    const lonStart = -180 + lonStep * 0.5;
    const latMin = -80;
    const latMax = 80;

    const allPoints = [];
    for (let r = 0; r < rows; r++) {
      const lat = latMin + (r / (rows - 1)) * (latMax - latMin);
      for (let c = 0; c < cols; c++) {
        const lon = lonStart + c * lonStep;
        allPoints.push({ lat, lon });
      }
    }
    // Append exact North Pole & South Pole stations so polar caps blend seamlessly!
    allPoints.push({ lat: 89.5, lon: 0 });
    allPoints.push({ lat: -89.5, lon: 0 });

    const chunkSize = 210;
    const chunks = [];
    for (let i = 0; i < allPoints.length; i += chunkSize) {
      chunks.push(allPoints.slice(i, i + chunkSize));
    }

    const fetchChunk = async (pts) => {
      const lats = pts.map((p) => p.lat.toFixed(2)).join(',');
      const lons = pts.map((p) => p.lon.toFixed(2)).join(',');
      const url =
        `${OPEN_METEO_API}?latitude=${lats}&longitude=${lons}` +
        `&current=cloud_cover,precipitation,rain,snowfall,temperature_2m,weather_code,wind_speed_10m,wind_direction_10m`;
      const res = await fetch(url);
      if (!res.ok) return null;
      const raw = await res.json();
      return Array.isArray(raw) ? raw : [raw];
    };

    const chunkResults = await Promise.all(chunks.map(fetchChunk));
    const list = [];
    for (const part of chunkResults) {
      if (!part) return null;
      for (const item of part) list.push(item);
    }
    if (list.length < rows * cols + 2) return null;

    const parseStation = (entry) => {
      const cur = entry?.current || {};
      const code = cur.weather_code ?? 0;
      const isSnowCode = code === 71 || code === 73 || code === 75 || code === 77 || code === 85 || code === 86;
      const isRainCode = (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95;
      const snowCm = cur.snowfall ?? 0;
      const rainMm = cur.rain ?? 0;
      const precipMm = cur.precipitation ?? 0;
      const tC = Number.isFinite(cur.temperature_2m) ? cur.temperature_2m : 12;

      const windMs = Number.isFinite(cur.wind_speed_10m) ? Math.max(0, cur.wind_speed_10m / 3.6) : 4.5;
      const windFromRad = ((Number.isFinite(cur.wind_direction_10m) ? cur.wind_direction_10m : 270) * Math.PI) / 180;
      // Downwind travel velocity (m/s): wind blows FROM windFromRad -> waves flow opposite
      const windE = -Math.sin(windFromRad) * windMs;
      const windN = -Math.cos(windFromRad) * windMs;

      const sVal = Math.min(
        1,
        Math.max(snowCm / 0.50, isSnowCode ? 0.65 : 0, (precipMm > 0.05 && tC <= 1.8) ? precipMm / 2.0 : 0)
      );
      const snowDom = isSnowCode || snowCm > 0.05 || tC <= 1.5;
      const rVal = snowDom
        ? 0
        : Math.min(
            1,
            Math.max(
              rainMm / 2.2,
              (isRainCode && !isSnowCode) ? 0.55 : 0,
              (precipMm > 0.05 && tC > 1.5) ? precipMm / 2.5 : 0
            )
          );
      return {
        cover: Math.min(1, Math.max(0, (cur.cloud_cover ?? 0) / 100)),
        rain: rVal,
        snow: sVal,
        temp: tC,
        windE,
        windN,
        windSpd: windMs,
      };
    };

    const count = rows * cols;
    const cover = new Float32Array(count);
    const rain = new Float32Array(count);
    const snow = new Float32Array(count);
    const temp = new Float32Array(count);
    const windE = new Float32Array(count);
    const windN = new Float32Array(count);
    const windSpd = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const s = parseStation(list[i]);
      cover[i] = s.cover;
      rain[i] = s.rain;
      snow[i] = s.snow;
      temp[i] = s.temp;
      windE[i] = s.windE;
      windN[i] = s.windN;
      windSpd[i] = s.windSpd;
    }

    const northPole = parseStation(list[count]);
    const southPole = parseStation(list[count + 1]);
    return {
      rows, cols, lonStart, lonStep, latMin, latMax,
      cover, rain, snow, temp, windE, windN, windSpd,
      northPole, southPole,
    };
  }

  /**
   * Build a seamless 256x128 equirectangular global downwind vector & speed texture:
   *   R = downwind East velocity [-30..+30 m/s] -> [0..255]
   *   G = downwind North velocity [-30..+30 m/s] -> [0..255]
   *   B = normalized Beaufort wind speed [0..25 m/s] -> [0..255]
   *   A = 255
   */
  _buildGlobalWindTexture(grid) {
    const w = this.isMobile ? 128 : 256;
    const h = this.isMobile ? 64 : 128;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(w, h);
    const px = img.data;

    const sampleField = (arr, poleN, poleS, latDeg, lonDeg) => {
      let lonNorm = ((lonDeg - grid.lonStart) % 360 + 360) % 360;
      const fxTotal = lonNorm / grid.lonStep;
      const c0 = Math.floor(fxTotal) % grid.cols;
      const c1 = (c0 + 1) % grid.cols;
      const fx = fxTotal - Math.floor(fxTotal);

      const latClamped = Math.max(grid.latMin, Math.min(grid.latMax, latDeg));
      const fyTotal = ((latClamped - grid.latMin) / (grid.latMax - grid.latMin)) * (grid.rows - 1);
      const r0 = Math.min(grid.rows - 2, Math.floor(fyTotal));
      const r1 = r0 + 1;
      const fy = fyTotal - r0;

      const sx = fx * fx * (3 - 2 * fx);
      const sy = fy * fy * (3 - 2 * fy);
      const a = arr[r0 * grid.cols + c0];
      const b = arr[r0 * grid.cols + c1];
      const c = arr[r1 * grid.cols + c0];
      const d = arr[r1 * grid.cols + c1];
      let val = (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;

      if (latDeg > 74) {
        const t = Math.min(1, (latDeg - 74) / 16);
        const s = t * t * (3 - 2 * t);
        val = val * (1 - s) + poleN * s;
      } else if (latDeg < -74) {
        const t = Math.min(1, (-74 - latDeg) / 16);
        const s = t * t * (3 - 2 * t);
        val = val * (1 - s) + poleS * s;
      }
      return val;
    };

    let idx = 0;
    for (let y = 0; y < h; y++) {
      const latDeg = 90 - (y / (h - 1)) * 180;
      for (let x = 0; x < w; x++) {
        const lonDeg = -180 + (x / (w - 1)) * 360;
        const uE = sampleField(grid.windE, grid.northPole.windE, grid.southPole.windE, latDeg, lonDeg);
        const uN = sampleField(grid.windN, grid.northPole.windN, grid.southPole.windN, latDeg, lonDeg);
        const spd = sampleField(grid.windSpd, grid.northPole.windSpd, grid.southPole.windSpd, latDeg, lonDeg);

        px[idx++] = Math.min(255, Math.max(0, Math.round(128 + (uE / 30) * 127)));
        px[idx++] = Math.min(255, Math.max(0, Math.round(128 + (uN / 30) * 127)));
        px[idx++] = Math.min(255, Math.max(0, Math.round((spd / 25) * 255)));
        px[idx++] = 255;
      }
    }

    this._blurRgbaBuffer(px, w, h, 2, true, 2, true);
    ctx.putImageData(img, 0, 0);
    return canvas;
  }

  /**
   * Fetch HD live RainViewer global Doppler precipitation radar (Zoom-2 512px -> 2048x2048
   * on desktop, Zoom-2 256px -> 1024x1024 on mobile) with built-in Doppler snow/rain colors (2/1_1.png).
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

      const zoom = 2;
      const n = 1 << zoom; // 4x4 tiles covering entire globe
      const tilePx = this.isMobile ? 256 : 512;
      const mercCanvas = document.createElement('canvas');
      mercCanvas.width = n * tilePx;
      mercCanvas.height = n * tilePx;
      const ctx = mercCanvas.getContext('2d', { willReadFrequently: true });

      const loadOne = (x, y) =>
        new Promise((resolve) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            try {
              ctx.drawImage(img, x * tilePx, y * tilePx, tilePx, tilePx);
            } catch {}
            resolve();
          };
          img.onerror = () => resolve();
          img.src = `${host}${latest.path}/${tilePx}/${zoom}/${x}/${y}/2/1_1.png`;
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
   * Fuse the dense 614-point Open-Meteo global grid + HD 2048x2048 RainViewer Doppler radar
   * into a crisp 1024x512 (512x256 mobile) equirectangular RGBA texture:
   *   R = cloudCover, G = rain (BLUE), B = snow (PINK), A = 255
   * Blends smoothly to exact North & South Pole stations so polar caps have zero radial streaks!
   */
  _buildGlobalEquirectTexture(grid, radar) {
    const w = this.isMobile ? 512 : 1024;
    const h = this.isMobile ? 256 : 512;
    const raw = document.createElement('canvas');
    raw.width = w;
    raw.height = h;
    const ctx = raw.getContext('2d');
    const img = ctx.createImageData(w, h);
    const px = img.data;

    const sampleGrid = (arr, poleValN, poleValS, latDeg, lonDeg) => {
      if (!grid) return 0;
      let lonNorm = ((lonDeg - grid.lonStart) % 360 + 360) % 360;
      const fxTotal = lonNorm / grid.lonStep;
      const c0 = Math.floor(fxTotal) % grid.cols;
      const c1 = (c0 + 1) % grid.cols;
      const fx = fxTotal - Math.floor(fxTotal);

      const latClamped = Math.max(grid.latMin, Math.min(grid.latMax, latDeg));
      const fyTotal = ((latClamped - grid.latMin) / (grid.latMax - grid.latMin)) * (grid.rows - 1);
      const r0 = Math.min(grid.rows - 2, Math.floor(fyTotal));
      const r1 = r0 + 1;
      const fyLin = fyTotal - r0;

      // Smooth Hermite interpolation kills straight-line meridian/parallel grid ridges!
      const sx = fx * fx * (3 - 2 * fx);
      const sy = fyLin * fyLin * (3 - 2 * fyLin);

      const a = arr[r0 * grid.cols + c0];
      const b = arr[r0 * grid.cols + c1];
      const c = arr[r1 * grid.cols + c0];
      const d = arr[r1 * grid.cols + c1];
      let val = (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;

      // Smoothly converge all longitudes to exact North / South Pole station above +/-72°
      if (latDeg > 72) {
        const t = Math.min(1, (latDeg - 72) / 18);
        const s = t * t * (3 - 2 * t);
        val = val * (1 - s) + poleValN * s;
      } else if (latDeg < -72) {
        const t = Math.min(1, (-72 - latDeg) / 18);
        const s = t * t * (3 - 2 * t);
        val = val * (1 - s) + poleValS * s;
      }
      return val;
    };

    // Decode HD RainViewer Universal Blue + Snow (2/1_1.png) pixel directly into { rain, snow }
    const sampleRadarMerc = (latDeg, lonDeg) => {
      if (!radar || Math.abs(latDeg) > 84) return null;
      const u = ((lonDeg + 180) % 360 + 360) % 360 / 360;
      const latRad = (latDeg * Math.PI) / 180;
      const vMerc = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) * 0.5;
      const rx = Math.min(radar.width - 1, Math.max(0, Math.floor(u * radar.width)));
      const ry = Math.min(radar.height - 1, Math.max(0, Math.floor(vMerc * radar.height)));
      const i4 = (ry * radar.width + rx) * 4;
      const a = radar.data[i4 + 3] || 0;
      if (a < 18) return null;
      const r = radar.data[i4];
      const g = radar.data[i4 + 1];
      const b = radar.data[i4 + 2];

      const maxC = Math.max(r, g, b) / 255;
      const intensity = Math.min(1, (a / 255) * (0.42 + 0.58 * maxC));
      // RainViewer color=2 with snow=1 renders Doppler snow in lilac/pink/magenta (high R & B, lower G)
      const isDopplerSnow = (r > 105 && b > 115 && g < Math.min(r, b) - 16) ||
        (r > 175 && b > 180 && r >= g + 12);
      return { intensity, isDopplerSnow };
    };

    // Pass 1: Render dense Open-Meteo model grid into px, then apply latitude-aware SPHERICAL
    // isotropic Gaussian blur so high-latitude weather fronts are 100% round (ZERO pie-slice wedges!)
    let idx = 0;
    for (let y = 0; y < h; y++) {
      const latDeg = 90 - (y / (h - 1)) * 180;
      for (let x = 0; x < w; x++) {
        const lonDeg = -180 + (x / (w - 1)) * 360;
        const cCloud = grid ? sampleGrid(grid.cover, grid.northPole.cover, grid.southPole.cover, latDeg, lonDeg) : 0.35;
        const cRain = grid ? sampleGrid(grid.rain, grid.northPole.rain, grid.southPole.rain, latDeg, lonDeg) : 0;
        const cSnow = grid ? sampleGrid(grid.snow, grid.northPole.snow, grid.southPole.snow, latDeg, lonDeg) : 0;

        px[idx++] = Math.round(Math.min(1, Math.max(cCloud, cRain * 1.15, cSnow * 1.15)) * 255);
        px[idx++] = Math.round(Math.min(1, cRain) * 255);
        px[idx++] = Math.round(Math.min(1, cSnow) * 255);
        px[idx++] = 255;
      }
    }

    const baseSphereRadius = this.isMobile ? 2 : 4;
    this._blurRgbaBuffer(px, w, h, baseSphereRadius, true, 2, true);

    // Pass 2: Composite razor-sharp HD 2048x2048 RainViewer live Doppler radar directly on top!
    // Also fuse the player's high-resolution local alpine/regional Open-Meteo snow/rain reading
    // so mountain valleys like the Alps match local snow conditions instead of coarse 10° lowland temps!
    const hasLocalCtx = Boolean(this._lastMeteo && Number.isFinite(this.deckCenterLat));
    const localCenter = this._lastMeteo?.center || null;
    const localSnowBias = localCenter
      ? Math.max(localCenter.snowFrac || 0, this._lastMeteo.anyNearbySnow && (localCenter.temp ?? 12) <= 2.8 ? 0.90 : 0)
      : 0;

    if (radar) {
      let rIdx = 0;
      for (let y = 0; y < h; y++) {
        const latDeg = 90 - (y / (h - 1)) * 180;
        for (let x = 0; x < w; x++) {
          const lonDeg = -180 + (x / (w - 1)) * 360;
          const radarHit = sampleRadarMerc(latDeg, lonDeg);
          if (radarHit) {
            const cTemp = grid ? sampleGrid(grid.temp, grid.northPole.temp, grid.southPole.temp, latDeg, lonDeg) : 12;
            let snowFrac = Cesium.Math.clamp((2.2 - cTemp) / 2.4, 0, 1);
            if (radarHit.isDopplerSnow) snowFrac = Math.max(snowFrac, 0.92);
            else if (px[rIdx + 2] > 40) snowFrac = Math.max(snowFrac, 0.85);

            // Blend accurate local station snow/rain classification within ~2.2° of player's region
            if (hasLocalCtx) {
              const dLatL = Math.abs(latDeg - this.deckCenterLat);
              let dLonL = Math.abs(lonDeg - this.deckCenterLon);
              if (dLonL > 180) dLonL = 360 - dLonL;
              const dDeg = Math.hypot(dLatL, dLonL * Math.max(0.2, Math.cos((latDeg * Math.PI) / 180)));
              if (dDeg < 2.2) {
                const wLoc = 1 - dDeg / 2.2;
                const sLoc = wLoc * wLoc * (3 - 2 * wLoc);
                snowFrac = snowFrac * (1 - sLoc) + localSnowBias * sLoc;
              }
            }

            const rRainByte = snowFrac >= 0.72
              ? 0
              : Math.round(Math.min(1, radarHit.intensity * (1 - snowFrac)) * 255);
            const rSnowByte = Math.round(Math.min(1, radarHit.intensity * snowFrac) * 255);
            const rCloudByte = Math.min(255, Math.round(Math.max(rRainByte, rSnowByte) * 1.15));

            if (snowFrac >= 0.72) {
              // Suppress conflicting coarse lowland blue rain when local/alpine snow dominates!
              px[rIdx + 1] = Math.round(px[rIdx + 1] * (1 - snowFrac));
            } else if (rRainByte > px[rIdx + 1]) {
              px[rIdx + 1] = rRainByte;
            }
            if (rSnowByte > px[rIdx + 2]) px[rIdx + 2] = rSnowByte;
            if (rCloudByte > px[rIdx]) px[rIdx] = rCloudByte;
          }
          rIdx += 4;
        }
      }
      // Subtle 1px anti-alias pass on radar edges while keeping radar storm bands crisp!
      this._blurRgbaBuffer(px, w, h, 1, true, 1, false);
    }

    ctx.putImageData(img, 0, 0);
    return raw;
  }

  /**
   * Per-frame update: lightweight uniform updates, local->global cloud sphere crossfade
   * at planetary scale, inside-cloud mist immersion, and sky atmosphere sync.
   */
  update(dt, sunElev, playerScale, sunEnu, feetHeightM = 0) {
    this._timeSec = (this._timeSec + Math.min(dt, 0.05)) % 100000;
    this._lastSunElev = sunElev;

    const camCarto = this.viewer.camera.positionCartographic;
    const camAltM = camCarto ? camCarto.height : 2.0;
    const heightAboveFeetM = Math.max(0, camAltM - (feetHeightM || 0));

    // Lazily fetch & build worldwide planetary cloud sphere once player ascends > 6 km
    if (camAltM > 6000) {
      this._ensureGlobalWeatherSphere();
    }

    // Tight, complementary crossfade (no double-layer ghosting between local deck & 18 km global sphere!)
    const localFade = 1.0 - Cesium.Math.clamp((camAltM - 18000) / 26000, 0, 1);
    const showLocal = localFade > 0.01 && this.cloudMaxOpacity > 0.002;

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
      const globalAlpha = Cesium.Math.clamp((camAltM - 24000) / 30000, 0, 1);
      const showGlobal = globalAlpha > 0.008 && this.cloudMaxOpacity > 0.002;
      this.globalPrimitive.show = showGlobal;
      if (showGlobal) {
        // Dynamically lift the cloud sphere smoothly from 20 km -> 82 km at orbital altitude so
        // coarse low-LOD Google 3D Tiles triangles NEVER poke/depth-clip through the clouds!
        const liftT = Cesium.Math.clamp((camAltM - 80000) / 700000, 0, 1);
        const radialScale = 1.0 + liftT * 0.0097;
        Cesium.Matrix4.fromUniformScale(radialScale, this.globalPrimitive.modelMatrix);

        const gu = this.globalMaterial.uniforms;
        const sf = this.world?.sunFixedDir || { x: 1, y: 0, z: 0 };
        gu.u_time = this._timeSec;
        gu.u_globalAlpha = globalAlpha;
        gu.u_maxOpacity = this.cloudMaxOpacity;
        gu.u_sunX = sf.x;
        gu.u_sunY = sf.y;
        gu.u_sunZ = sf.z;

        // Soft clearing pocket right around camera while transitioning near the 20 km global shell
        if (camCarto) {
          const cLat = Math.cos(camCarto.latitude);
          gu.u_camDirX = cLat * Math.cos(camCarto.longitude);
          gu.u_camDirY = cLat * Math.sin(camCarto.longitude);
          gu.u_camDirZ = Math.sin(camCarto.latitude);
          const nearGlobalBand = 1.0 - Cesium.Math.clamp((camAltM - 38000) / 52000, 0, 1);
          gu.u_globalClearRad = nearGlobalBand * 0.0085;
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
      inCloud = Math.min(enter, exit) * coverScale * elevRamp * 0.22 * this.cloudMaxOpacity;
    }

    // Update 3D falling rain streaks & drifting snowflakes wherever it is actually raining or snowing!
    this._updatePrecipitationParticles(dt, camAltM, playerScale, camU, camV, sunElev);

    this._applyCloudImmersionVisual(inCloud, sunElev);

    if (this.world && typeof this.world.setWeatherAtmosphere === 'function') {
      const overcastStrength = Cesium.Math.clamp((this.centerTotalCover - 0.62) / 0.35, 0, 1);
      const belowFactor = 1.0 - Cesium.Math.clamp((camAltM - (this.topAltM - 140)) / 360, 0, 1);
      this.world.setWeatherAtmosphere(overcastStrength * belowFactor);
    }
  }

  /**
   * Sample live local precipitation { rain: 0..1, snow: 0..1 } directly at the player's current position.
   */
  getLocalPrecipitation(camU = 0.5, camV = 0.5) {
    if (this._precipDebugOverride) {
      return this._precipDebugOverride;
    }
    let rain = 0;
    let snow = 0;
    if (this._localWeatherPixels && this._localWeatherSize > 0) {
      const sz = this._localWeatherSize;
      const x = Math.max(0, Math.min(sz - 1, Math.round(camU * (sz - 1))));
      const y = Math.max(0, Math.min(sz - 1, Math.round((1 - camV) * (sz - 1))));
      const idx = (y * sz + x) * 4;
      rain = this._localWeatherPixels[idx + 1] / 255;
      snow = this._localWeatherPixels[idx + 2] / 255;
    }
    const c = this._lastMeteo?.center;
    if (c) {
      rain = Math.max(rain, c.rain || 0);
      snow = Math.max(snow, c.snow || 0);
    }
    return { rain, snow };
  }

  _ensureRainPool() {
    if (this._rainLines) return;
    const count = this.isMobile ? 110 : 220;
    this._rainLines = this.viewer.scene.primitives.add(new Cesium.PolylineCollection());
    this._rainLines.show = false;
    this._rainParticles = [];

    const rainMat = Cesium.Material.fromType('Color', {
      color: new Cesium.Color(0.76, 0.88, 1.0, 0.44),
    });
    const zero = Cesium.Cartesian3.fromDegrees(0, 0, 0);
    for (let i = 0; i < count; i++) {
      const pA = Cesium.Cartesian3.clone(zero);
      const pB = Cesium.Cartesian3.clone(zero);
      const line = this._rainLines.add({
        positions: [pA, pB],
        width: 1.35 + (i % 3) * 0.35,
        material: rainMat,
        show: false,
      });
      this._rainParticles.push({
        line,
        pA,
        pB,
        x: (Math.random() - 0.5) * 32,
        y: (Math.random() - 0.5) * 32,
        z: (Math.random() - 0.25) * 20,
        speed: 14.5 + Math.random() * 8.0,
        len: 0.65 + Math.random() * 0.65,
      });
    }
    this._syncWorldExclusions();
  }

  _ensureSnowPool() {
    if (this._snowPoints) return;
    const count = this.isMobile ? 130 : 260;
    this._snowPoints = this.viewer.scene.primitives.add(new Cesium.PointPrimitiveCollection());
    this._snowPoints.show = false;
    this._snowParticles = [];

    const scaleDist = new Cesium.NearFarScalar(2.0, 1.55, 26.0, 0.32);
    const zero = Cesium.Cartesian3.fromDegrees(0, 0, 0);
    for (let i = 0; i < count; i++) {
      const pos = Cesium.Cartesian3.clone(zero);
      const pt = this._snowPoints.add({
        position: pos,
        pixelSize: 2.8 + Math.random() * 3.6,
        color: new Cesium.Color(0.96, 0.98, 1.0, 0.72 + Math.random() * 0.24),
        scaleByDistance: scaleDist,
        show: false,
      });
      this._snowParticles.push({
        pt,
        pos,
        x: (Math.random() - 0.5) * 30,
        y: (Math.random() - 0.5) * 30,
        z: (Math.random() - 0.25) * 18,
        fallSpeed: 1.15 + Math.random() * 1.25,
        phase: Math.random() * Math.PI * 2,
        freq: 1.2 + Math.random() * 1.4,
        amp: 0.55 + Math.random() * 0.85,
      });
    }
    this._syncWorldExclusions();
  }

  /**
   * Animate crisp 3D falling rain streaks and softly drifting wind-blown snowflakes
   * inside a local 32 m volume around the camera whenever the player is under active rain or snow.
   */
  _updatePrecipitationParticles(dt, camAltM, playerScale, camU, camV, sunElev) {
    const safeDt = Math.min(dt, 0.05);
    const { rain: rawRain, snow: rawSnow } = this.getLocalPrecipitation(camU, camV);

    // Only precipitate below the cloud top and near human/local scale (never in outer space!)
    const belowClouds = camAltM <= this.topAltM + 120;
    const nearGroundScale = (playerScale || 1) <= 14;
    const rainAmt = belowClouds && nearGroundScale && rawRain >= 0.05 ? Math.min(1, rawRain) : 0;
    const snowAmt = belowClouds && nearGroundScale && rawSnow >= 0.05 ? Math.min(1, rawSnow) : 0;
    this.activePrecip.rain = rainAmt;
    this.activePrecip.snow = snowAmt;

    if (rainAmt <= 0 && snowAmt <= 0) {
      if (this._rainLines) this._rainLines.show = false;
      if (this._snowPoints) this._snowPoints.show = false;
      return;
    }

    const camPos = this.viewer.camera.positionWC;
    if (!camPos || !Number.isFinite(camPos.x)) return;

    Cesium.Transforms.eastNorthUpToFixedFrame(camPos, Cesium.Ellipsoid.WGS84, this._precipEnu);
    const ex = this._precipEnu[0], ey = this._precipEnu[1], ez = this._precipEnu[2];
    const nx = this._precipEnu[4], ny = this._precipEnu[5], nz = this._precipEnu[6];
    const ux = this._precipEnu[8], uy = this._precipEnu[9], uz = this._precipEnu[10];

    const wind = this.getWindState();
    const windDriftE = wind.downwindEast * Math.min(8.5, wind.speedMs * 0.45);
    const windDriftN = wind.downwindNorth * Math.min(8.5, wind.speedMs * 0.45);

    const dayLight = Cesium.Math.clamp((sunElev + 0.12) / 0.36, 0.32, 1.0);
    const boxHalf = 16.0;
    const boxTop = 14.0;
    const boxBot = -6.0;
    const boxH = boxTop - boxBot;

    // ── 1. 3D Falling Rain Streaks ──
    if (rainAmt > 0) {
      this._ensureRainPool();
      this._rainLines.show = true;
      const activeCount = Math.max(24, Math.round(this._rainParticles.length * Math.pow(rainAmt, 0.65)));
      const slantE = windDriftE * 0.045;
      const slantN = windDriftN * 0.045;

      for (let i = 0; i < this._rainParticles.length; i++) {
        const p = this._rainParticles[i];
        if (i >= activeCount) {
          p.line.show = false;
          continue;
        }
        p.line.show = true;
        p.x += windDriftE * 0.35 * safeDt;
        p.y += windDriftN * 0.35 * safeDt;
        p.z -= p.speed * safeDt;

        if (p.z < boxBot) p.z += boxH;
        if (p.x > boxHalf) p.x -= boxHalf * 2;
        else if (p.x < -boxHalf) p.x += boxHalf * 2;
        if (p.y > boxHalf) p.y -= boxHalf * 2;
        else if (p.y < -boxHalf) p.y += boxHalf * 2;

        const px = camPos.x + ex * p.x + nx * p.y + ux * p.z;
        const py = camPos.y + ey * p.x + ny * p.y + uy * p.z;
        const pz = camPos.z + ez * p.x + nz * p.y + uz * p.z;
        p.pA.x = px;
        p.pA.y = py;
        p.pA.z = pz;

        const tx = p.x - slantE * p.len;
        const ty = p.y - slantN * p.len;
        const tz = p.z + p.len;
        p.pB.x = camPos.x + ex * tx + nx * ty + ux * tz;
        p.pB.y = camPos.y + ey * tx + ny * ty + uy * tz;
        p.pB.z = camPos.z + ez * tx + nz * ty + uz * tz;
        p.line.positions = [p.pA, p.pB];
      }
    } else if (this._rainLines) {
      this._rainLines.show = false;
    }

    // ── 2. 3D Drifting Snowflakes ──
    if (snowAmt > 0) {
      this._ensureSnowPool();
      this._snowPoints.show = true;
      const activeCount = Math.max(28, Math.round(this._snowParticles.length * Math.pow(snowAmt, 0.6)));
      const t = this._timeSec;
      const sShade = 0.72 + 0.28 * dayLight;

      for (let i = 0; i < this._snowParticles.length; i++) {
        const p = this._snowParticles[i];
        if (i >= activeCount) {
          p.pt.show = false;
          continue;
        }
        p.pt.show = true;
        const swayE = Math.sin(t * p.freq + p.phase) * p.amp;
        const swayN = Math.cos(t * p.freq * 0.85 + p.phase) * p.amp;

        p.x += (windDriftE * 0.30 + swayE * 0.45) * safeDt;
        p.y += (windDriftN * 0.30 + swayN * 0.45) * safeDt;
        p.z -= p.fallSpeed * safeDt;

        if (p.z < boxBot) p.z += boxH;
        if (p.x > boxHalf) p.x -= boxHalf * 2;
        else if (p.x < -boxHalf) p.x += boxHalf * 2;
        if (p.y > boxHalf) p.y -= boxHalf * 2;
        else if (p.y < -boxHalf) p.y += boxHalf * 2;

        p.pos.x = camPos.x + ex * p.x + nx * p.y + ux * p.z;
        p.pos.y = camPos.y + ey * p.x + ny * p.y + uy * p.z;
        p.pos.z = camPos.z + ez * p.x + nz * p.y + uz * p.z;
        p.pt.position = p.pos;
        p.pt.color.red = sShade * 0.96;
        p.pt.color.green = sShade * 0.98;
        p.pt.color.blue = sShade;
      }
    } else if (this._snowPoints) {
      this._snowPoints.show = false;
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
