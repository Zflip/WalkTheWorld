/**
 * WalkTheWorld — Realistic Worldwide Water & Wind-Driven Wave Engine
 *
 * Renders physically inspired, animated 3D water and waves everywhere on Earth:
 *   1. Local High-Res Water (Street / Coastal / Lake / River Scale):
 *      - Queries live OpenStreetMap Overpass water bodies (lakes, rivers, canals,
 *        harbors, bays, and ocean coastlines) around the player.
 *      - Uses signed-side coastline masking (right of OSM coastline = ocean) and
 *        exact multi-polygon island cutouts, calibrated to the true local WGS84
 *        water surface elevation (automatically handling EGM96 geoid undulation!).
 *      - Depth-tested against Google Photorealistic 3D Tiles so piers, beaches,
 *        bridges, boats, and seawalls slice crisply out of the animated waves.
 *      - 5-octave downwind Gerstner-inspired wave normals, Beaufort wind-strength
 *        amplitude/steepness/whitecap foam, Schlick Fresnel sky reflections,
 *        subsurface crest scattering, and live Sun & Moon specular glitter paths.
 *
 *   2. Worldwide Planetary Ocean & Major Lakes Shell (Regional to Orbital Scale):
 *      - Rasterizes Natural Earth 50m ocean & lakes polygons onto a pole-free
 *        6-face equal-area WGS84 Cube-Sphere (zero polar pinching, zero +/-180° seam).
 *      - Reads live worldwide Open-Meteo wind speed & downwind vectors across the
 *        entire planet so every ocean, sea, and Great Lake flows accurately downwind
 *        with wave size & whitecaps matching real-time wind strength!
 */

const Cesium = window.Cesium;

const WATER_MASK_TILE_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile';
const OCEAN_50M_URL =
  'https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@master/geojson/ne_50m_ocean.geojson';
const LAKES_50M_URL =
  'https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@master/geojson/ne_50m_lakes.geojson';

/**
 * High-resolution local water shader (rivers, lakes, harbors, bays, coastal oceans).
 * Uses hardware-mipmapped 3-octave anisotropic scrolling noise (u_noiseTex) aligned
 * strictly DOWNWIND so waves look 100% organic at both 1 m close-up and 3 km distance
 * (zero sine-wave waffle/checkerboard patterns!), with Beaufort wind-scaled wave size,
 * steepness, whitecap foam, Schlick Fresnel sky reflection, and live Sun/Moon glitter.
 */
const LOCAL_WATER_SHADER = `
vec3 wtwLocalWaterTex(vec2 p) {
  vec2 dpx = clamp(dFdx(p), vec2(-0.35), vec2(0.35));
  vec2 dpy = clamp(dFdy(p), vec2(-0.35), vec2(0.35));
  return textureGrad(u_noiseTex, fract(p), dpx, dpy).rgb;
}

float wtwWaterHeight(vec2 wPos, float lenScale, float t, float beaufort, float midDetail, float nearDetail) {
  // Stretch wave crests ~1.9x wider across-wind than along-wind (natural ocean swell anisotropy)
  // Negative u_x advection makes wave crests visibly travel strictly DOWNWIND (+wPos.x)!
  vec2 uv1 = vec2(wPos.x * 0.016, wPos.y * 0.0085) * lenScale - vec2(t * 0.095,  t * 0.012);
  vec2 uv2 = vec2(wPos.x * 0.044, wPos.y * 0.024)  * lenScale - vec2(t * 0.195, -t * 0.022);
  vec2 uv3 = vec2(wPos.x * 0.135, wPos.y * 0.088)             - vec2(t * 0.38,   t * 0.035);

  vec3 n1 = wtwLocalWaterTex(uv1);
  vec2 warp = (n1.rb - 0.5) * 0.16;
  vec3 n2 = wtwLocalWaterTex(uv2 + warp);
  vec3 n3 = wtwLocalWaterTex(uv3 + warp * 0.6);

  // Fine human-scale close-up ripples (~0.6 m wavelength) when wading/swimming/standing at shoreline
  vec2 uv4 = vec2(wPos.x * 0.42, wPos.y * 0.34) - vec2(t * 0.72, -t * 0.08);
  vec3 n4 = wtwLocalWaterTex(uv4 + warp * 0.35);

  float h1 = n1.r * 0.52 + n1.g * 0.48;
  float h2 = n2.g * 0.65 + n2.b * 0.35;
  float h3 = n3.g * 0.55 + n3.b * 0.45;
  float h4 = n4.g * 0.60 + n4.b * 0.40;

  return (
    h1 * 0.54 +
    h2 * 0.30 * (0.35 + 0.65 * midDetail) +
    h3 * 0.14 * nearDetail +
    h4 * 0.08 * nearDetail
  ) * (0.45 + 0.55 * beaufort);
}

czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material material = czm_getDefaultMaterial(materialInput);

  if (u_opacity <= 0.005) {
    material.alpha = 0.0;
    return material;
  }

  vec2 st = materialInput.st;
  vec2 centered = (st - 0.5) * 2.0;
  float radial = length(centered);
  float borderFade = smoothstep(1.0, u_edgeFadeStart, radial);

  // Exact metric East-North position relative to sheet center
  vec2 posM = (st - 0.5) * u_spanM;

  // View vector in local East-North-Up meters
  vec3 toCam = vec3(u_camEast - posM.x, u_camNorth - posM.y, max(0.35, u_camUp));
  float distM = length(toCam);
  vec3 V = toCam / max(distM, 0.001);

  // Downwind unit vector (waves flow strictly WITH the wind) + crosswind perpendicular
  vec2 wDir = normalize(vec2(u_windEast, u_windNorth) + vec2(1e-5, 0.0));
  vec2 wPerp = vec2(-wDir.y, wDir.x);

  // Wind-aligned metric coordinates: wPos.x = downwind distance, wPos.y = crosswind distance
  vec2 wPos = vec2(dot(posM, wDir), dot(posM, wPerp));

  // Beaufort wind-strength scaling (0.2 m/s glassy -> 6 m/s lively -> 14+ m/s big swells & whitecaps)
  float spd = clamp(u_windSpeedMs, 0.2, 32.0);
  float beaufort = clamp(spd / 13.0, 0.10, 1.75);
  float lenScale = mix(1.35, 0.62, clamp(spd / 20.0, 0.0, 1.0)); // Stronger wind = larger longer swells
  float tFlow = u_time * mix(0.65, 1.85, clamp(spd / 18.0, 0.0, 1.0));

  float nearDetail = 1.0 - smoothstep(90.0, 650.0, distM);
  float midDetail = 1.0 - smoothstep(380.0, 2200.0, distM);

  // Compute organic multi-octave wave height & central-difference normal UNCONDITIONALLY
  // before mask early-out so hardware textureGrad derivatives stay 100% glitch-free!
  float eps = mix(0.65, 2.2, clamp(distM / 450.0, 0.0, 1.0));
  float hC = wtwWaterHeight(wPos, lenScale, tFlow, beaufort, midDetail, nearDetail);
  float hX = wtwWaterHeight(wPos + vec2(eps, 0.0), lenScale, tFlow, beaufort, midDetail, nearDetail);
  float hY = wtwWaterHeight(wPos + vec2(0.0, eps), lenScale, tFlow, beaufort, midDetail, nearDetail);

  vec4 maskSample = texture(u_maskTex, clamp(st, 0.004, 0.996));
  float waterMask = smoothstep(0.14, 0.72, maskSample.r);
  if (borderFade <= 0.002 || waterMask <= 0.004) {
    material.alpha = 0.0;
    return material;
  }
  float shoreProx = clamp(maskSample.g, 0.0, 1.0);

  // Convert wind-space slope (dh/dDownwind, dh/dCrosswind) back into local East-North-Up normal
  float normalGain = mix(1.1, 3.4, clamp(beaufort * 0.75, 0.0, 1.0));
  float gAlong = ((hX - hC) / eps) * normalGain;
  float gCross = ((hY - hC) / eps) * normalGain;
  vec2 gradEN = wDir * gAlong + wPerp * gCross;
  vec2 softGrad = gradEN / (1.0 + 0.65 * length(gradEN));
  vec3 N = normalize(vec3(-softGrad.x, -softGrad.y, 1.0));
  float crestHeight = clamp(hC / max(0.35, 0.45 + 0.55 * beaufort), 0.0, 1.0);

  // Real astronomical day / sunset / night lighting
  float dayF = clamp((u_sunElev + 0.06) / 0.34, 0.0, 1.0);
  float twiF = exp(-pow((u_sunElev - 0.02) / 0.15, 2.0));
  float nightF = 1.0 - dayF;

  // Luminous realistic marine sapphire-teal water (never flat black!)
  vec3 deepDay = vec3(0.032, 0.15, 0.26);
  vec3 shallowDay = vec3(0.055, 0.30, 0.38);
  vec3 deepNight = vec3(0.014, 0.036, 0.075);
  vec3 shallowNight = vec3(0.022, 0.068, 0.11);

  vec3 waterBody = mix(
    mix(deepNight, shallowNight, shoreProx * 0.7),
    mix(deepDay, shallowDay, shoreProx * 0.75),
    dayF
  );

  // Sun & Moon directions in local ENU
  vec3 sunDir = normalize(vec3(u_sunEast, u_sunNorth, u_sunUp));
  vec3 moonDir = normalize(vec3(u_moonEast, u_moonNorth, u_moonUp));

  // Subsurface scattering turquoise glow through sunlit wave crests
  float sssDot = pow(max(0.001, clamp(dot(V, -sunDir) * 0.5 + 0.5, 0.0, 1.0)), 2.2);
  float crestGlow = smoothstep(0.45, 0.92, crestHeight) * dayF * (0.35 + 0.65 * sssDot) * clamp(beaufort, 0.25, 1.2);
  waterBody += vec3(0.05, 0.32, 0.36) * crestGlow * 0.55;

  // Smooth Schlick Fresnel sky reflection
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = 0.06 + 0.94 * pow(max(0.0001, 1.0 - ndv), 4.0);

  vec3 skyDay = vec3(0.46, 0.70, 0.95);
  vec3 skyTwi = vec3(0.95, 0.56, 0.34);
  vec3 skyNight = vec3(0.05, 0.085, 0.16);
  vec3 skyRefl = mix(skyNight, skyDay, dayF);
  skyRefl = mix(skyRefl, skyTwi, twiF * 0.75);

  vec3 col = mix(waterBody, skyRefl, clamp(0.14 + fresnel * 0.72, 0.0, 0.86));

  // Crisp solar specular glitter dancing across organic downwind wave facets
  if (u_sunUp > -0.04) {
    vec3 H = normalize(sunDir + V);
    float ndh = max(0.0001, dot(N, H));
    float specTight = pow(ndh, mix(220.0, 75.0, clamp(beaufort * 0.6, 0.0, 1.0)));
    float specBroad = pow(ndh, 22.0) * 0.24;
    vec3 sunSpecCol = mix(vec3(1.0, 0.98, 0.92), vec3(1.0, 0.64, 0.32), twiF * 0.82);
    float sunVis = smoothstep(-0.04, 0.12, u_sunUp);
    col += sunSpecCol * (specTight * 1.65 + specBroad) * sunVis;
  }

  // Silver Moon specular shimmer at night
  if (u_moonUp > 0.02 && nightF > 0.15) {
    vec3 Hm = normalize(moonDir + V);
    float ndhm = max(0.0001, dot(N, Hm));
    float mSpec = pow(ndhm, 85.0) * 0.62 + pow(ndhm, 16.0) * 0.10;
    float moonVis = smoothstep(0.02, 0.18, u_moonUp) * nightF;
    col += vec3(0.74, 0.84, 0.98) * mSpec * moonVis;
  }

  // Organic Beaufort wind-driven whitecap foam on highest wave crests + gentle shoreline surf
  float whitecapWind = smoothstep(5.0, 16.0, spd);
  float crestFoam = smoothstep(0.68, 0.92, crestHeight) * whitecapWind;
  float shoreWave = 0.5 + 0.5 * sin(shoreProx * 18.0 - u_time * (1.6 + 0.10 * spd) + crestHeight * 4.5);
  float shoreFoam = smoothstep(0.58, 0.96, shoreProx) * (0.35 + 0.65 * shoreWave) * (0.24 + 0.40 * clamp(beaufort, 0.0, 1.0));

  // Animated concentric splash rings & wake foam radiating around a wading / swimming player!
  float swimmerFoam = 0.0;
  if (u_playerSplash > 0.01) {
    float pDist = length(posM - vec2(u_playerEast, u_playerNorth));
    if (pDist < 12.0) {
      float ringWave = 0.5 + 0.5 * sin(pDist * 3.8 - u_time * 6.8);
      float ringEnv = exp(-pDist * 0.42) * smoothstep(12.0, 1.5, pDist);
      float coreSplash = exp(-pDist * pDist * 0.85);
      swimmerFoam = clamp((coreSplash * 0.85 + ringWave * ringEnv * 0.65) * u_playerSplash, 0.0, 0.95);
    }
  }

  float foam = clamp(crestFoam * 0.72 + shoreFoam * 0.48 + swimmerFoam, 0.0, 0.94);

  vec3 foamCol = mix(vec3(0.32, 0.38, 0.48), vec3(0.96, 0.98, 1.0), dayF);
  foamCol = mix(foamCol, vec3(1.0, 0.84, 0.70), twiF * 0.42);
  col = mix(col, foamCol, foam);

  float baseAlpha = mix(0.78, 0.91, clamp(fresnel * 0.55 + foam * 0.5 + (1.0 - shoreProx) * 0.4, 0.0, 1.0));
  material.diffuse = clamp(col, 0.0, 1.0);
  material.alpha = clamp(baseAlpha * waterMask * borderFade * u_opacity, 0.0, 0.94);
  return material;
}
`;

/**
 * Single-draw-call planetary Cube-Sphere Ocean & Major Lakes Shader (regional -> orbital scale).
 * Reads Natural Earth 50m water mask + live worldwide Open-Meteo wind vectors (u_globalWindTex)
 * so every ocean, sea, and Great Lake on Earth displays realistic wind-aligned wave trains,
 * Beaufort-scaled whitecap swells, Fresnel sheen, and live Sun/Moon specular glint!
 */
const GLOBAL_WATER_SHADER = `
float wtwOceanField(vec3 p3, vec3 w, float lod) {
  float x = textureLod(u_noiseTex, fract(p3.yz), lod).g;
  float y = textureLod(u_noiseTex, fract(p3.xz), lod).g;
  float z = textureLod(u_noiseTex, fract(p3.xy), lod).g;
  return x * w.x + y * w.y + z * w.z;
}

czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material material = czm_getDefaultMaterial(materialInput);

  if (u_globalAlpha <= 0.005) {
    material.alpha = 0.0;
    return material;
  }

  // Exact ECEF unit normal & view direction from our pole-free Cube-Sphere mesh
  vec3 surfN = normalize((czm_inverseView * vec4(materialInput.normalEC, 0.0)).xyz);
  vec3 viewDir = normalize((czm_inverseView * vec4(materialInput.positionToEyeEC, 0.0)).xyz);
  // Compute derivative scale unconditionally BEFORE land early-out (zero coastline quad glitch!)
  float surfGrad = length(fwidth(surfN));

  float lat = asin(clamp(surfN.z, -1.0, 1.0));
  float lon = atan(surfN.y, surfN.x);
  vec2 eqUv = vec2(fract(lon / 6.28318530 + 0.5), clamp(lat / 3.14159265 + 0.5, 0.001, 0.999));

  // Crisp Natural Earth 50m ocean + major lakes mask (textureLod 0.0 -> zero +/-180° seam!)
  float waterMask = textureLod(u_waterMaskTex, eqUv, 0.0).r;
  if (waterMask < 0.08) {
    material.alpha = 0.0;
    return material;
  }
  waterMask = smoothstep(0.08, 0.65, waterMask);

  // Sample live worldwide Open-Meteo downwind vector & Beaufort wind strength
  vec3 windSample = textureLod(u_globalWindTex, eqUv, 0.0).rgb;
  vec2 windVel = (windSample.rg - 0.5) * 60.0; // m/s downwind (East, North)
  float windSpd = windSample.b * 25.0;         // m/s magnitude
  float beaufort = clamp(windSpd / 14.0, 0.12, 1.80);

  // Pole-safe local tangent basis (east, north) for true 3D downwind advection
  vec3 upRef = abs(surfN.z) < 0.96 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
  vec3 eastDir = normalize(cross(upRef, surfN));
  vec3 northDir = normalize(cross(surfN, eastDir));

  vec2 wDir = length(windVel) > 0.25 ? normalize(windVel) : vec2(1.0, 0.0);
  vec2 wPerp = vec2(-wDir.y, wDir.x);

  vec3 flow3D = normalize(eastDir * wDir.x + northDir * wDir.y);
  vec3 perp3D = normalize(eastDir * wPerp.x + northDir * wPerp.y);

  // Organic 3D tri-planar multi-octave downwind ocean ripples & swells (NO rigid zebra sine stripes!)
  // Uses smooth mipmapped u_noiseTex sampled on the pole-free Cube-Sphere with natural wind anisotropy.
  vec3 triW = pow(abs(surfN), vec3(4.0));
  triW /= max(triW.x + triW.y + triW.z, 0.0001);

  float lenScale = mix(1.22, 0.72, clamp(windSpd / 20.0, 0.0, 1.0));
  float tAdv = u_time * (0.018 + 0.0045 * windSpd);

  // Smooth screen-space LOD attenuation keeps waves crisp at regional scale & silky smooth from space!
  float lodBase = clamp(log2(max(surfGrad * 220.0, 1.0)), 0.0, 4.5);
  float atten2 = clamp(1.0 - surfGrad * 95.0, 0.0, 1.0);
  float atten3 = clamp(1.0 - surfGrad * 210.0, 0.0, 1.0);

  vec3 pBase = surfN;
  vec3 p1 = pBase * (24.0 * lenScale) - flow3D * (tAdv * 0.85);
  vec3 p2 = pBase * (62.0 * lenScale) - flow3D * (tAdv * 1.55) + perp3D * (tAdv * 0.28);
  vec3 p3 = pBase * (148.0 * lenScale) - flow3D * (tAdv * 2.55) - perp3D * (tAdv * 0.35);

  float h1C = wtwOceanField(p1, triW, lodBase);
  float h2C = wtwOceanField(p2, triW, lodBase + 0.5);
  float h3C = wtwOceanField(p3, triW, lodBase + 1.0);
  float crest = clamp(h1C * 0.52 + h2C * 0.32 * (0.35 + 0.65 * atten2) + h3C * 0.16 * atten3, 0.0, 1.0);

  // Clean finite-difference wave normal along downwind & crosswind tangent axes (bounded & artifact-free!)
  float eps = max(0.0022, surfGrad * 1.15);
  vec3 pFwd = normalize(surfN + flow3D * eps);
  vec3 pSide = normalize(surfN + perp3D * eps);

  float hFwd =
    wtwOceanField(pFwd * (24.0 * lenScale) - flow3D * (tAdv * 0.85), triW, lodBase) * 0.52 +
    wtwOceanField(pFwd * (62.0 * lenScale) - flow3D * (tAdv * 1.55) + perp3D * (tAdv * 0.28), triW, lodBase + 0.5) * 0.32 * (0.35 + 0.65 * atten2) +
    wtwOceanField(pFwd * (148.0 * lenScale) - flow3D * (tAdv * 2.55) - perp3D * (tAdv * 0.35), triW, lodBase + 1.0) * 0.16 * atten3;

  float hSide =
    wtwOceanField(pSide * (24.0 * lenScale) - flow3D * (tAdv * 0.85), triW, lodBase) * 0.52 +
    wtwOceanField(pSide * (62.0 * lenScale) - flow3D * (tAdv * 1.55) + perp3D * (tAdv * 0.28), triW, lodBase + 0.5) * 0.32 * (0.35 + 0.65 * atten2) +
    wtwOceanField(pSide * (148.0 * lenScale) - flow3D * (tAdv * 2.55) - perp3D * (tAdv * 0.35), triW, lodBase + 1.0) * 0.16 * atten3;

  float gFwd = clamp((hFwd - crest) / max(eps * 18.0, 0.045), -1.0, 1.0);
  float gSide = clamp((hSide - crest) / max(eps * 24.0, 0.060), -1.0, 1.0);

  vec3 slopeVec = flow3D * gFwd + perp3D * gSide;
  float waveAmp = 0.065 + 0.14 * beaufort;
  vec3 waveN = normalize(surfN - slopeVec * waveAmp);

  // Real astronomical planetary day / twilight / night illumination
  vec3 sunDir = normalize(vec3(u_sunX, u_sunY, u_sunZ));
  vec3 moonDir = normalize(vec3(u_moonX, u_moonY, u_moonZ));
  float sunDot = dot(surfN, sunDir);
  float dayF = clamp((sunDot + 0.12) / 0.32, 0.0, 1.0);
  float twiF = exp(-pow((sunDot + 0.01) / 0.14, 2.0));
  float nightF = 1.0 - dayF;

  // Deep ocean sapphire with wind-lit wave ridges & bright sunlit sheen
  vec3 oceanDay = mix(vec3(0.018, 0.105, 0.24), vec3(0.045, 0.22, 0.39), crest * (0.35 + 0.55 * beaufort));
  vec3 oceanNight = mix(vec3(0.008, 0.025, 0.065), vec3(0.018, 0.05, 0.11), crest * 0.5);
  vec3 col = mix(oceanNight, oceanDay, dayF);

  // Fresnel limb sheen
  float ndv = clamp(dot(waveN, viewDir), 0.0, 1.0);
  float fresnel = 0.04 + 0.96 * pow(max(0.0001, 1.0 - ndv), 4.0);
  vec3 atmRefl = mix(vec3(0.03, 0.06, 0.13), vec3(0.32, 0.58, 0.92), dayF);
  atmRefl = mix(atmRefl, vec3(0.92, 0.52, 0.30), twiF * 0.72);
  col = mix(col, atmRefl, clamp(fresnel * 0.58, 0.0, 0.65));

  // Blazing realistic orbital Sun Glint dancing across downwind ocean waves!
  if (sunDot > -0.05) {
    vec3 H = normalize(sunDir + viewDir);
    float ndh = max(0.0001, dot(waveN, H));
    float glintTight = pow(ndh, mix(140.0, 38.0, clamp(beaufort * 0.65, 0.0, 1.0)));
    float glintBroad = pow(ndh, 14.0) * 0.24;
    vec3 glintCol = mix(vec3(1.0, 0.96, 0.88), vec3(1.0, 0.64, 0.34), twiF * 0.8);
    col += glintCol * (glintTight * 1.45 + glintBroad) * smoothstep(-0.05, 0.14, sunDot);
  }

  // Subtle Moon Glint on night oceans
  float moonDot = dot(surfN, moonDir);
  if (moonDot > 0.02 && nightF > 0.2) {
    vec3 Hm = normalize(moonDir + viewDir);
    float mGlint = pow(max(0.0001, dot(waveN, Hm)), 42.0) * 0.42;
    col += vec3(0.68, 0.80, 0.96) * mGlint * smoothstep(0.02, 0.2, moonDot) * nightF;
  }

  // Whitecap swell streaks in high-wind storm belts (Beaufort 5+, e.g., North Atlantic & Southern Ocean)
  float stormWind = smoothstep(7.5, 19.0, windSpd);
  float whitecap = smoothstep(0.66, 0.94, crest) * stormWind * (0.35 + 0.55 * dayF);
  col = mix(col, vec3(0.92, 0.96, 1.0), whitecap * 0.65);

  float finalAlpha = clamp(waterMask * u_globalAlpha * 0.78, 0.0, 0.82);
  material.diffuse = vec3(0.0);
  material.specular = 0.0;
  material.emission = clamp(col, 0.0, 1.0);
  material.alpha = finalAlpha;
  return material;
}
`;

export class WaterManager {
  constructor(viewer, world, weather) {
    this.viewer = viewer;
    this.world = world;
    this.weather = weather;
    this.isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || window.innerWidth <= 768;

    this._timeSec = 0;

    // Local high-res Esri Z14 water sheets (coastal ocean + inland lakes/rivers, 4.6 km span)
    this.localSheets = [];
    this._localFetchSeq = 0;
    this._lastLocalLat = null;
    this._lastLocalLon = null;
    this._lastLocalFetchMs = 0;
    this._settleTimer = 0;

    // Regional mid-altitude Esri Z10 water sheet (~68 km span) bridging human <-> planetary scales seamlessly
    this.regionalSheet = null;
    this._regionalFetchSeq = 0;
    this._lastRegionalLat = null;
    this._lastRegionalLon = null;
    this._lastRegionalFetchMs = 0;

    // Global planetary Cube-Sphere water shell (Natural Earth 50m oceans + major lakes + live wind)
    this.globalPrimitive = null;
    this.globalMaterial = null;
    this._globalWaterStarted = false;
    this._boundWindVersion = -1;
    this._globalMaskData = null;
    this._globalMaskW = 0;
    this._globalMaskH = 0;
  }

  /**
   * Fast O(1) boolean check: is (latDeg, lonDeg) strictly inside a local water body?
   */
  isWaterPoint(latDeg, lonDeg) {
    for (const sheet of this.localSheets) {
      if (!sheet.maskData || !sheet.maskSize || !sheet.hasHeightLock) continue;
      const cosLat = Math.max(0.15, Math.cos((sheet.centerLat * Math.PI) / 180));
      let dLon = lonDeg - sheet.centerLon;
      if (dLon > 180) dLon -= 360;
      if (dLon < -180) dLon += 360;
      const eastM = dLon * 111320 * cosLat;
      const northM = (latDeg - sheet.centerLat) * 111320;
      const halfSpan = sheet.spanM * 0.5;
      if (Math.abs(eastM) > halfSpan * 0.94 || Math.abs(northM) > halfSpan * 0.94) continue;
      const u = (eastM + halfSpan) / sheet.spanM;
      const v = (halfSpan - northM) / sheet.spanM;
      const px = Math.max(0, Math.min(sheet.maskSize - 1, Math.round(u * (sheet.maskSize - 1))));
      const py = Math.max(0, Math.min(sheet.maskSize - 1, Math.round(v * (sheet.maskSize - 1))));
      if (sheet.maskData[(py * sheet.maskSize + px) * 4] > 140) return true;
    }
    return false;
  }

  /**
   * Find valid shallow-shoreline water positions (right next to banks/beaches, NEVER in deep
   * open water and NEVER on land) for spawning drivable Soviet Progress-2 boats!
   * Returns up to `maxCount` well-spaced { lat, lon, waterH, headingRad, distM }.
   */
  getShorelineSpawnCandidates(refLatDeg, refLonDeg, maxCount = 6, maxDistM = 1200) {
    const sheet = this.localSheets[0];
    if (!sheet || !sheet.maskData || !sheet.maskSize || !sheet.hasHeightLock) return [];

    const size = sheet.maskSize;
    const data = sheet.maskData;
    const spanM = sheet.spanM;
    const halfSpan = spanM * 0.5;
    const cosLat = Math.max(0.15, Math.cos((sheet.centerLat * Math.PI) / 180));
    const waterH = sheet.baseH + sheet.currentOffsetH;
    const pxMeters = spanM / Math.max(1, size - 1);

    let refDLon = refLonDeg - sheet.centerLon;
    if (refDLon > 180) refDLon -= 360;
    if (refDLon < -180) refDLon += 360;
    const refE = refDLon * 111320 * cosLat;
    const refN = (refLatDeg - sheet.centerLat) * 111320;

    const rawCandidates = [];

    // Scan local water mask for water pixels right next to shoreline (shoreProx 0.18..0.76)
    for (let py = 4; py < size - 4; py += 2) {
      const northM = (0.5 - py / (size - 1)) * spanM;
      if (Math.abs(northM - refN) > maxDistM) continue;

      for (let px = 4; px < size - 4; px += 2) {
        const eastM = (px / (size - 1) - 0.5) * spanM;
        const distM = Math.hypot(eastM - refE, northM - refN);
        if (distM > maxDistM || distM < 6) continue;

        const i4 = (py * size + px) * 4;
        if (data[i4] < 200) continue; // Must be strictly inside water

        const shoreProx = data[i4 + 1] / 255;
        // Must be close to shore (not middle of deep ocean/lake) and not clipped into land
        if (shoreProx < 0.16 || shoreProx > 0.80) continue;

        // Check immediate 1-cell ring (3x3) AND compute land->water outward normal
        let waterNeighbors = 0;
        let outE = 0;
        let outN = 0;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            if (dx === 0 && dy === 0) continue;
            const ni = ((py + dy) * size + (px + dx)) * 4;
            const isW = data[ni] > 180;
            if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1 && isW) waterNeighbors++;
            if (!isW) {
              // Vector pointing AWAY from land into open water
              outE -= dx;
              outN += dy; // py increases southward, so +dy points north
            }
          }
        }
        // Require solid surrounding water clearance (never wedge boat into narrow dry seam!)
        if (waterNeighbors < 5) continue;

        const outLen = Math.hypot(outE, outN);
        if (outLen < 0.5) continue;
        // Nudge boat ~0.65 pixel (~11 m) slightly out from the bank edge into clean floating water
        const nudgeM = Math.min(10, pxMeters * 0.55);
        const fEast = eastM + (outE / outLen) * nudgeM;
        const fNorth = northM + (outN / outLen) * nudgeM;
        const lat = sheet.centerLat + fNorth / 111320;
        const lon = sheet.centerLon + fEast / (111320 * cosLat);

        // Verify nudged spot is still strictly in water
        if (!this.isWaterPoint(lat, lon)) continue;

        // Orient boat mostly parallel to the shoreline (heading = tangent to shore, +90° from outward)
        const outHeading = Math.atan2(outE, outN);
        const headingRad = outHeading + Math.PI * 0.5;

        rawCandidates.push({
          lat,
          lon,
          waterH,
          headingRad,
          distM,
          shoreProx,
        });
      }
    }

    if (rawCandidates.length === 0) return [];

    // Sort closest to player first, prioritizing true shoreline proximity
    rawCandidates.sort((a, b) => a.distM - b.distM);

    // Pick well-spaced shoreline spots (>= 65 m apart)
    const chosen = [];
    for (const c of rawCandidates) {
      let tooClose = false;
      for (const prev of chosen) {
        const dM = Math.hypot(
          (c.lat - prev.lat) * 111320,
          (c.lon - prev.lon) * 111320 * cosLat
        );
        if (dM < 65) {
          tooClose = true;
          break;
        }
      }
      if (!tooClose) {
        chosen.push(c);
        if (chosen.length >= maxCount) break;
      }
    }

    return chosen;
  }

  /**
   * Instant O(1) query for swimming & wading physics: returns whether (latDeg, lonDeg)
   * is inside any local river, lake, harbor, or coastal ocean sheet, along with the exact
   * live wave surface height, shoreline proximity, and downwind current vector.
   */
  getWaterInfoAt(latDeg, lonDeg) {
    if (this.world.mode === 'demo') return null;

    const wind = this.weather?.getWindState?.() || {
      speedMs: 4.5,
      downwindEast: 1,
      downwindNorth: 0,
    };

    for (const sheet of this.localSheets) {
      if (!sheet.maskData || !sheet.maskSize || !sheet.hasHeightLock) continue;
      const cosLat = Math.max(0.15, Math.cos((sheet.centerLat * Math.PI) / 180));
      let dLon = lonDeg - sheet.centerLon;
      if (dLon > 180) dLon -= 360;
      if (dLon < -180) dLon += 360;
      const eastM = dLon * 111320 * cosLat;
      const northM = (latDeg - sheet.centerLat) * 111320;
      const halfSpan = sheet.spanM * 0.5;
      if (Math.abs(eastM) > halfSpan * 0.94 || Math.abs(northM) > halfSpan * 0.94) continue;

      const u = (eastM + halfSpan) / sheet.spanM;
      const v = (halfSpan - northM) / sheet.spanM; // Canvas y=0 is +North
      const px = Math.max(0, Math.min(sheet.maskSize - 1, Math.round(u * (sheet.maskSize - 1))));
      const py = Math.max(0, Math.min(sheet.maskSize - 1, Math.round(v * (sheet.maskSize - 1))));
      const i4 = (py * sheet.maskSize + px) * 4;
      const wVal = sheet.maskData[i4];
      if (wVal > 85) {
        const shoreProx = (sheet.maskData[i4 + 1] || 0) / 255;
        // Subtle wind-driven buoyancy wave bob at the player's position
        const beaufort = Math.min(1.5, Math.max(0.15, wind.speedMs / 13.0));
        const wavePhase = (eastM * wind.downwindEast + northM * wind.downwindNorth) * 0.28 - this._timeSec * (1.8 + 0.14 * wind.speedMs);
        const waveBob = (Math.sin(wavePhase) * 0.09 + Math.sin(wavePhase * 1.7 + 1.1) * 0.04) * beaufort;
        return {
          inWater: true,
          surfaceHeight: sheet.baseH + sheet.currentOffsetH + waveBob,
          shoreProx,
          isCoastal: sheet.isCoastal,
          waveBob,
          windSpeedMs: wind.speedMs,
          downwindEast: wind.downwindEast,
          downwindNorth: wind.downwindNorth,
        };
      }
    }

    // Fallback: open-ocean check from cached Natural Earth 50m mask if swimming far offshore
    if (this._globalMaskData && this._globalMaskW > 0) {
      const gx = Math.max(0, Math.min(this._globalMaskW - 1, Math.floor((((lonDeg + 180) % 360 + 360) % 360) / 360 * this._globalMaskW)));
      const gy = Math.max(0, Math.min(this._globalMaskH - 1, Math.floor(((90 - latDeg) / 180) * this._globalMaskH)));
      const r = this._globalMaskData[(gy * this._globalMaskW + gx) * 4];
      if (r > 120) {
        return {
          inWater: true,
          surfaceHeight: null, // Caller uses local sampled ocean mesh height
          shoreProx: 0,
          isCoastal: true,
          waveBob: Math.sin(this._timeSec * 2.1) * 0.08,
          windSpeedMs: wind.speedMs,
          downwindEast: wind.downwindEast,
          downwindNorth: wind.downwindNorth,
        };
      }
    }

    return null;
  }

  /**
   * Refresh nearby OSM rivers, lakes, harbors & ocean coastlines when player spawns,
   * teleports, or moves > 1.6 km from the last fetched water center.
   */
  maybeUpdateForLocation(latDeg, lonDeg, groundHeightM = 0, force = false) {
    if (!Number.isFinite(latDeg) || !Number.isFinite(lonDeg)) return;
    if (this.world.mode === 'demo') {
      this._clearLocalSheets();
      return;
    }

    const now = Date.now();
    let distKm = Infinity;
    if (this._lastLocalLat !== null && this._lastLocalLon !== null) {
      const dLat = (latDeg - this._lastLocalLat) * 111.32;
      const dLon = (lonDeg - this._lastLocalLon) * 111.32 * Math.cos((latDeg * Math.PI) / 180);
      distKm = Math.hypot(dLat, dLon);
    }

    if (!force && distKm < 0.9 && now - this._lastLocalFetchMs < 8 * 60 * 1000) {
      return;
    }

    this._lastLocalLat = latDeg;
    this._lastLocalLon = lonDeg;
    this._lastLocalFetchMs = now;
    this._fetchAndBuildLocalWater(latDeg, lonDeg, groundHeightM);
    this._maybeUpdateRegionalWater(latDeg, lonDeg, force);
  }

  _maybeUpdateRegionalWater(latDeg, lonDeg, force = false) {
    if (!Number.isFinite(latDeg) || !Number.isFinite(lonDeg) || this.world.mode === 'demo') return;
    const now = Date.now();
    let distKm = Infinity;
    if (this._lastRegionalLat !== null && this._lastRegionalLon !== null) {
      const dLat = (latDeg - this._lastRegionalLat) * 111.32;
      const dLon = (lonDeg - this._lastRegionalLon) * 111.32 * Math.cos((latDeg * Math.PI) / 180);
      distKm = Math.hypot(dLat, dLon);
    }
    if (!force && distKm < 18.0 && now - this._lastRegionalFetchMs < 10 * 60 * 1000) {
      return;
    }
    this._lastRegionalLat = latDeg;
    this._lastRegionalLon = lonDeg;
    this._lastRegionalFetchMs = now;
    this._fetchAndBuildRegionalWater(latDeg, lonDeg);
  }

  _clearLocalSheets() {
    for (const sheet of this.localSheets) {
      if (sheet.primitive && !sheet.primitive.isDestroyed()) {
        this.viewer.scene.primitives.remove(sheet.primitive);
      }
    }
    this.localSheets = [];
    this._syncWorldExclusions();
  }

  _clearRegionalSheet() {
    if (this.regionalSheet && this.regionalSheet.primitive && !this.regionalSheet.primitive.isDestroyed()) {
      this.viewer.scene.primitives.remove(this.regionalSheet.primitive);
    }
    this.regionalSheet = null;
    this._syncWorldExclusions();
  }

  _syncWorldExclusions() {
    if (!this.world || typeof this.world.addExtraHeightExclusions !== 'function') return;
    const list = [];
    for (const s of this.localSheets) {
      if (s.primitive) list.push(s.primitive);
    }
    if (this.regionalSheet?.primitive) {
      list.push(this.regionalSheet.primitive);
    }
    if (this.globalPrimitive) {
      list.push(this.globalPrimitive);
    }
    if (list.length > 0) {
      this.world.addExtraHeightExclusions(list);
    }
  }

  /**
   * Fetch 3x3 Zoom-10 Esri World_Dark_Gray_Base tiles (~68 km span) to form a high-detail
   * mid-altitude regional water sheet that bridges Local Street Water (0..7 km) and
   * Global Planetary Ocean (40..1500+ km) with ZERO diagonal triangle slicing!
   */
  async _fetchAndBuildRegionalWater(centerLat, centerLon) {
    const seq = ++this._regionalFetchSeq;
    const zoom = 10;
    const n = 1 << zoom;
    const latClamped = Math.max(-85.0511, Math.min(85.0511, centerLat));
    const latRad = (latClamped * Math.PI) / 180;
    const xf = (((centerLon + 180) % 360 + 360) % 360) / 360 * n;
    const yf = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
    const cx = Math.floor(xf);
    const cy = Math.floor(yf);

    const gridR = 1;
    const gridW = gridR * 2 + 1;
    const tilePx = 256;
    const stitchCanvas = document.createElement('canvas');
    stitchCanvas.width = gridW * tilePx;
    stitchCanvas.height = gridW * tilePx;
    const sCtx = stitchCanvas.getContext('2d', { willReadFrequently: true });
    sCtx.fillStyle = 'rgb(75, 75, 78)';
    sCtx.fillRect(0, 0, stitchCanvas.width, stitchCanvas.height);

    const loadTile = (dx, dy) =>
      new Promise((resolve) => {
        const tx = ((cx + dx) % n + n) % n;
        const ty = cy + dy;
        if (ty < 0 || ty >= n) {
          resolve(false);
          return;
        }
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          try {
            sCtx.drawImage(img, (dx + gridR) * tilePx, (dy + gridR) * tilePx, tilePx, tilePx);
            resolve(true);
          } catch {
            resolve(false);
          }
        };
        img.onerror = () => resolve(false);
        img.src = `${WATER_MASK_TILE_URL}/${zoom}/${ty}/${tx}`;
      });

    const jobs = [];
    for (let dy = -gridR; dy <= gridR; dy++) {
      for (let dx = -gridR; dx <= gridR; dx++) {
        jobs.push(loadTile(dx, dy));
      }
    }
    const results = await Promise.all(jobs);
    if (seq !== this._regionalFetchSeq || !results.some(Boolean)) return;

    let rawData;
    try {
      rawData = sCtx.getImageData(0, 0, stitchCanvas.width, stitchCanvas.height).data;
    } catch {
      return;
    }

    const spanM = 68000;
    const size = this.isMobile ? 192 : 256;
    const cosLat = Math.max(0.15, Math.cos((centerLat * Math.PI) / 180));
    const originTx = cx - gridR;
    const originTy = cy - gridR;
    const rawWater = new Uint8Array(size * size);
    let waterCount = 0;

    for (let py = 0; py < size; py++) {
      const northM = (0.5 - py / (size - 1)) * spanM;
      const latDeg = Math.max(-85, Math.min(85, centerLat + northM / 111320));
      const latR = (latDeg * Math.PI) / 180;
      const tyF = ((1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2) * n;
      const sy = Math.floor((tyF - originTy) * 256);

      for (let px = 0; px < size; px++) {
        const eastM = (px / (size - 1) - 0.5) * spanM;
        const lonDeg = centerLon + eastM / (111320 * cosLat);
        const txF = (((lonDeg + 180) % 360 + 360) % 360) / 360 * n;
        let dtx = txF - originTx;
        if (dtx > n * 0.5) dtx -= n;
        if (dtx < -n * 0.5) dtx += n;
        const sx = Math.floor(dtx * 256);
        if (sx >= 0 && sx < stitchCanvas.width && sy >= 0 && sy < stitchCanvas.height) {
          const i4 = (sy * stitchCanvas.width + sx) * 4;
          const r = rawData[i4];
          const g = rawData[i4 + 1];
          const b = rawData[i4 + 2];
          if (r < 54 && g < 54 && b < 60 && b >= r - 2) {
            rawWater[py * size + px] = 255;
            waterCount++;
          }
        }
      }
    }

    this._clearRegionalSheet();
    if (waterCount < 8) return;

    const outCanvas = document.createElement('canvas');
    outCanvas.width = size;
    outCanvas.height = size;
    const outCtx = outCanvas.getContext('2d');
    const outImg = outCtx.createImageData(size, size);
    const outPx = outImg.data;
    const offsets = [[-1, 0], [1, 0], [0, -1], [0, 1], [-2, 0], [2, 0], [0, -2], [0, 2]];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx1 = y * size + x;
        const isW = rawWater[idx1] > 120;
        let shore = 0;
        if (isW) {
          let landN = 0;
          for (let k = 0; k < offsets.length; k++) {
            const nx = Math.max(0, Math.min(size - 1, x + offsets[k][0]));
            const ny = Math.max(0, Math.min(size - 1, y + offsets[k][1]));
            if (rawWater[ny * size + nx] < 120) landN++;
          }
          shore = Math.min(1, landN / 5);
        }
        const i4 = idx1 * 4;
        outPx[i4] = isW ? 255 : 0;
        outPx[i4 + 1] = Math.round(shore * 255);
        outPx[i4 + 2] = 0;
        outPx[i4 + 3] = 255;
      }
    }
    outCtx.putImageData(outImg, 0, 0);

    // Base regional height adopts the local sheet height if available, else 25 m
    const localRef = this.localSheets[0];
    const baseH = localRef && localRef.hasHeightLock ? localRef.baseH + localRef.currentOffsetH + 4.0 : 25.0;
    const geometry = this._createCurvedLocalWaterGeometry(centerLat, centerLon, baseH, spanM, this.isMobile ? 28 : 36);
    const wind = this.weather?.getWindState?.() || { speedMs: 5.0, downwindEast: 1, downwindNorth: 0 };

    const material = new Cesium.Material({
      fabric: {
        uniforms: {
          u_maskTex: outCanvas,
          u_noiseTex: this.weather?.noiseCanvas,
          u_time: this._timeSec,
          u_spanM: spanM,
          u_windEast: wind.downwindEast,
          u_windNorth: wind.downwindNorth,
          u_windSpeedMs: wind.speedMs,
          u_sunEast: this.world?.sunEnu?.east ?? 0.5,
          u_sunNorth: this.world?.sunEnu?.north ?? -0.5,
          u_sunUp: this.world?.sunEnu?.up ?? 0.7,
          u_sunElev: this.world?.lastSunElev ?? 0.5,
          u_moonEast: this.world?.moonEnu?.east ?? -0.5,
          u_moonNorth: this.world?.moonEnu?.north ?? 0.5,
          u_moonUp: this.world?.moonEnu?.up ?? 0.2,
          u_camEast: 0.0,
          u_camNorth: 0.0,
          u_camUp: 5000.0,
          u_playerEast: 0.0,
          u_playerNorth: 0.0,
          u_playerSplash: 0.0,
          u_edgeFadeStart: 0.52,
          u_opacity: 0.0,
        },
        source: LOCAL_WATER_SHADER,
      },
      translucent: true,
    });

    const centerPos = Cesium.Cartesian3.fromDegrees(centerLon, centerLat, 0);
    const centerUp = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(centerPos, new Cesium.Cartesian3());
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
        modelMatrix: Cesium.Matrix4.clone(Cesium.Matrix4.IDENTITY),
        allowPicking: false,
        asynchronous: false,
        releaseGeometryInstances: true,
        show: false,
      })
    );

    this.regionalSheet = {
      primitive,
      material,
      centerLat,
      centerLon,
      centerUp,
      baseH,
      spanM,
    };
    this._syncWorldExclusions();
  }

  /**
   * Instant, reliable worldwide local water discovery via Esri World_Dark_Gray_Base
   * Zoom-14 tiles (Fastly/Akamai CDN, CORS=*, ~150 ms, zero Overpass timeouts or rate limits!).
   * Captures EVERY ocean, harbor, bay, lake, river, canal, and pond on Earth at ~10 m resolution.
   */
  async _fetchAndBuildLocalWater(centerLat, centerLon, approxGroundH) {
    const seq = ++this._localFetchSeq;

    // Warm up the global 50m ocean/lakes mask quietly in the background
    this._ensureGlobalWaterShell();

    const zoom = 15;
    const n = 1 << zoom;
    const latClamped = Math.max(-85.0511, Math.min(85.0511, centerLat));
    const latRad = (latClamped * Math.PI) / 180;
    const xf = (((centerLon + 180) % 360 + 360) % 360) / 360 * n;
    const yf = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
    const cx = Math.floor(xf);
    const cy = Math.floor(yf);

    // Fetch 3x3 Zoom-15 tiles around player (~2.6-3.4 km span, ~3 m/px native -> catches even narrow creeks & streams!)
    const gridR = 1;
    const gridW = gridR * 2 + 1;
    const tilePx = 256;
    const stitchCanvas = document.createElement('canvas');
    stitchCanvas.width = gridW * tilePx;
    stitchCanvas.height = gridW * tilePx;
    const sCtx = stitchCanvas.getContext('2d', { willReadFrequently: true });
    // Fill land-gray background so any missing tile never becomes fake water
    sCtx.fillStyle = 'rgb(75, 75, 78)';
    sCtx.fillRect(0, 0, stitchCanvas.width, stitchCanvas.height);

    const loadTile = (dx, dy) =>
      new Promise((resolve) => {
        const tx = ((cx + dx) % n + n) % n;
        const ty = cy + dy;
        if (ty < 0 || ty >= n) {
          resolve(false);
          return;
        }
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          try {
            sCtx.drawImage(img, (dx + gridR) * tilePx, (dy + gridR) * tilePx, tilePx, tilePx);
            resolve(true);
          } catch {
            resolve(false);
          }
        };
        img.onerror = () => resolve(false);
        img.src = `${WATER_MASK_TILE_URL}/${zoom}/${ty}/${tx}`;
      });

    const jobs = [];
    for (let dy = -gridR; dy <= gridR; dy++) {
      for (let dx = -gridR; dx <= gridR; dx++) {
        jobs.push(loadTile(dx, dy));
      }
    }
    const results = await Promise.all(jobs);
    if (seq !== this._localFetchSeq) return;
    if (!results.some(Boolean)) return;

    let rawData;
    try {
      rawData = sCtx.getImageData(0, 0, stitchCanvas.width, stitchCanvas.height).data;
    } catch {
      return;
    }

    this._buildLocalWaterFromTileGrid(
      centerLat,
      centerLon,
      approxGroundH,
      rawData,
      stitchCanvas.width,
      stitchCanvas.height,
      cx - gridR,
      cy - gridR,
      zoom
    );
  }

  /**
   * Reproject the stitched 3x3 Zoom-15 Dark Gray Base tiles into an ultra-crisp, anti-aliased
   * East-North water mask (R=water, G=shoreProx, A=255) using 2x2 sub-pixel supersampling so
   * shorelines are silky-smooth and even tiny 3-5 m rivers & mountain streams are swimmable!
   */
  _buildLocalWaterFromTileGrid(centerLat, centerLon, approxGroundH, tileData, tileW, tileH, originTx, originTy, zoom) {
    this._clearLocalSheets();

    const spanM = 2800;
    const halfSpan = spanM * 0.5;
    const size = this.isMobile ? 240 : 320;
    const cosLat = Math.max(0.15, Math.cos((centerLat * Math.PI) / 180));
    const nTiles = 1 << zoom;

    const rawWater = new Uint8Array(size * size);
    const candidatePts = [];
    const fallbackPts = [];
    let waterCount = 0;

    const isEsriWaterPx = (sx, sy) => {
      if (sx < 0 || sx >= tileW || sy < 0 || sy >= tileH) return false;
      const i4 = (sy * tileW + sx) * 4;
      const r = tileData[i4];
      const g = tileData[i4 + 1];
      const b = tileData[i4 + 2];
      // Esri World_Dark_Gray_Base Z15 water (oceans, lakes, narrow creeks/rivers): rgb(26..56, 25..56, 30..62)
      return r < 58 && g < 58 && b < 64 && b >= r - 2;
    };

    for (let py = 0; py < size; py++) {
      const northM = (0.5 - py / (size - 1)) * spanM;
      const latDeg = Math.max(-85, Math.min(85, centerLat + northM / 111320));
      const latRad = (latDeg * Math.PI) / 180;
      const tyF = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * nTiles;
      const syF = (tyF - originTy) * 256;
      const sy0 = Math.floor(syF);

      for (let px = 0; px < size; px++) {
        const eastM = (px / (size - 1) - 0.5) * spanM;
        const lonDeg = centerLon + eastM / (111320 * cosLat);
        const txF = (((lonDeg + 180) % 360 + 360) % 360) / 360 * nTiles;
        let dtx = txF - originTx;
        if (dtx > nTiles * 0.5) dtx -= nTiles;
        if (dtx < -nTiles * 0.5) dtx += nTiles;
        const sxF = dtx * 256;
        const sx0 = Math.floor(sxF);

        // 2x2 sub-pixel supersampling preserves even 3 m narrow rivers AND smooths jagged coastlines!
        let hits = 0;
        if (isEsriWaterPx(sx0, sy0)) hits++;
        if (isEsriWaterPx(sx0 + 1, sy0)) hits++;
        if (isEsriWaterPx(sx0, sy0 + 1)) hits++;
        if (isEsriWaterPx(sx0 + 1, sy0 + 1)) hits++;

        if (hits > 0) {
          // Boost even 1-subpixel tiny streams (>= 165) so narrow rivers remain solid & swimmable!
          const val = hits === 4 ? 255 : hits === 3 ? 232 : hits === 2 ? 202 : 168;
          rawWater[py * size + px] = val;
          waterCount++;

          if (px % 6 === 0 && py % 6 === 0) {
            const distM = Math.hypot(eastM, northM);
            if (distM < halfSpan * 0.88) {
              candidatePts.push({ lon: lonDeg, lat: latDeg, distM });
            }
          } else if (fallbackPts.length < 64) {
            const distM = Math.hypot(eastM, northM);
            if (distM < halfSpan * 0.88) {
              fallbackPts.push({ lon: lonDeg, lat: latDeg, distM });
            }
          }
        }
      }
    }

    if (waterCount < 2) return;

    const ptsPool = candidatePts.length >= 6 ? candidatePts : candidatePts.concat(fallbackPts);
    ptsPool.sort((a, b) => a.distM - b.distM);
    const samplePts = ptsPool.slice(0, 28);

    // Smooth anti-aliased edge refinement pass (preserves narrow streams while softening blocky corners)
    const smoothWater = new Uint8Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = y * size + x;
        const c = rawWater[idx];
        const l = rawWater[y * size + Math.max(0, x - 1)];
        const r = rawWater[y * size + Math.min(size - 1, x + 1)];
        const u = rawWater[Math.max(0, y - 1) * size + x];
        const d = rawWater[Math.min(size - 1, y + 1) * size + x];
        const avg = (c * 4 + l + r + u + d) >> 3;
        // Keep genuine stream centerlines solid so small creeks never thin out
        smoothWater[idx] = c >= 160 ? Math.max(c, avg) : avg;
      }
    }

    const outCanvas = document.createElement('canvas');
    outCanvas.width = size;
    outCanvas.height = size;
    const outCtx = outCanvas.getContext('2d');
    const outImg = outCtx.createImageData(size, size);
    const outPx = outImg.data;

    const offsets = [[-2, 0], [2, 0], [0, -2], [0, 2], [-5, 0], [5, 0], [0, -5], [0, 5]];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx1 = y * size + x;
        const wVal = smoothWater[idx1];
        const isW = wVal > 90;
        let shore = 0;
        if (isW) {
          let landN = 0;
          for (let k = 0; k < offsets.length; k++) {
            const nx = Math.max(0, Math.min(size - 1, x + offsets[k][0]));
            const ny = Math.max(0, Math.min(size - 1, y + offsets[k][1]));
            if (rawWater[ny * size + nx] < 90) landN++;
          }
          shore = Math.min(1, landN / 5);
        }
        const i4 = idx1 * 4;
        outPx[i4] = wVal;
        outPx[i4 + 1] = Math.round(shore * 255);
        outPx[i4 + 2] = 0;
        outPx[i4 + 3] = 255;
      }
    }

    outCtx.putImageData(outImg, 0, 0);

    const sampled = this._sampleWaterSurfaceHeight(samplePts, approxGroundH);
    const hasHeightLock = Number.isFinite(sampled);
    const initialH = hasHeightLock ? sampled + 0.62 : approxGroundH;
    this._createLocalWaterSheet(centerLat, centerLon, initialH, spanM, outCanvas, true, samplePts, hasHeightLock);
    this._syncWorldExclusions();
  }

  /**
   * Sample multiple water-interior points against Google 3D Tiles, filter out high outliers
   * (bridges, ships, piers > lowest + 2.2 m), and return the upper-quartile water-surface
   * elevation (or null if 3D tiles haven't streamed yet so we keep retrying until locked!).
   */
  _sampleWaterSurfaceHeight(samplePts, fallbackH) {
    const heights = [];
    for (const pt of samplePts) {
      const carto = new Cesium.Cartographic(
        Cesium.Math.toRadians(pt.lon),
        Cesium.Math.toRadians(pt.lat),
        0
      );
      const h = this.world.sampleGroundHeight(carto, [], fallbackH);
      if (Number.isFinite(h) && h > -150 && h < 6000) {
        heights.push(h);
      }
    }
    if (heights.length === 0) return null;
    heights.sort((a, b) => a - b);
    // Reject bridges/ships/buildings (> lowest water cluster + 2.2 m)
    const lowAnchor = heights[Math.min(heights.length - 1, Math.floor(heights.length * 0.15))];
    const waterCluster = heights.filter((h) => h <= lowAnchor + 2.2);
    if (waterCluster.length === 0) return lowAnchor;
    // Pick 75th percentile of the true water cluster so photogrammetry water bumps stay cleanly submerged
    const idx = Math.min(waterCluster.length - 1, Math.floor(waterCluster.length * 0.75));
    return waterCluster[idx];
  }

  /**
   * Build an Earth-curved geodesic local/regional water sheet mesh at exact height altM.
   */
  _createCurvedLocalWaterGeometry(centerLatDeg, centerLonDeg, altM, spanM, customSegs = null) {
    const segs = customSegs || (this.isMobile ? 22 : 28);
    const vertsPerSide = segs + 1;
    const vertCount = vertsPerSide * vertsPerSide;
    const halfSpanM = spanM * 0.5;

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

    for (let j = 0; j <= segs; j++) {
      const v = j / segs;
      const yN = (v - 0.5) * spanM;
      for (let i = 0; i <= segs; i++) {
        const u = i / segs;
        const xE = (u - 0.5) * spanM;

        pt.x = centerSurface.x + east.x * xE + north.x * yN;
        pt.y = centerSurface.y + east.y * xE + north.y * yN;
        pt.z = centerSurface.z + east.z * xE + north.z * yN;

        ellipsoid.scaleToGeodeticSurface(pt, surf);
        ellipsoid.geodeticSurfaceNormal(surf, nrm);

        positions[pIdx++] = surf.x + nrm.x * altM;
        positions[pIdx++] = surf.y + nrm.y * altM;
        positions[pIdx++] = surf.z + nrm.z * altM;

        normals[nIdx++] = nrm.x;
        normals[nIdx++] = nrm.y;
        normals[nIdx++] = nrm.z;

        sts[stIdx++] = u;
        sts[stIdx++] = v;
      }
    }

    const indices = new Uint16Array(segs * segs * 6);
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

  _createLocalWaterSheet(centerLat, centerLon, baseH, spanM, maskCanvas, isCoastal, samplePoints, hasHeightLock = true) {
    const geometry = this._createCurvedLocalWaterGeometry(centerLat, centerLon, baseH, spanM);
    const wind = this.weather?.getWindState?.() || {
      speedMs: 5.0,
      downwindEast: 1,
      downwindNorth: 0,
    };

    const material = new Cesium.Material({
      fabric: {
        uniforms: {
          u_maskTex: maskCanvas,
          u_noiseTex: this.weather?.noiseCanvas,
          u_time: this._timeSec,
          u_spanM: spanM,
          u_windEast: wind.downwindEast,
          u_windNorth: wind.downwindNorth,
          u_windSpeedMs: wind.speedMs,
          u_sunEast: this.world?.sunEnu?.east ?? 0.5,
          u_sunNorth: this.world?.sunEnu?.north ?? -0.5,
          u_sunUp: this.world?.sunEnu?.up ?? 0.7,
          u_sunElev: this.world?.lastSunElev ?? 0.5,
          u_moonEast: this.world?.moonEnu?.east ?? -0.5,
          u_moonNorth: this.world?.moonEnu?.north ?? 0.5,
          u_moonUp: this.world?.moonEnu?.up ?? 0.2,
          u_camEast: 0.0,
          u_camNorth: 0.0,
          u_camUp: 5.0,
          u_playerEast: 0.0,
          u_playerNorth: 0.0,
          u_playerSplash: 0.0,
          u_edgeFadeStart: 0.80,
          u_opacity: 1.0,
        },
        source: LOCAL_WATER_SHADER,
      },
      translucent: true,
    });

    const centerPos = Cesium.Cartesian3.fromDegrees(centerLon, centerLat, 0);
    const centerUp = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(centerPos, new Cesium.Cartesian3());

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
        modelMatrix: Cesium.Matrix4.clone(Cesium.Matrix4.IDENTITY),
        allowPicking: false,
        asynchronous: false,
        releaseGeometryInstances: true,
      })
    );

    // Cache raw RGBA mask bytes for instant O(1) per-frame swimming & wading detection!
    let maskData = null;
    const maskSize = maskCanvas ? maskCanvas.width : 0;
    try {
      const mCtx = maskCanvas.getContext('2d', { willReadFrequently: true });
      maskData = mCtx.getImageData(0, 0, maskSize, maskSize).data;
    } catch {}

    this.localSheets.push({
      primitive,
      material,
      maskData,
      maskSize,
      centerLat,
      centerLon,
      centerUp,
      baseH,
      currentOffsetH: 0,
      spanM,
      isCoastal,
      samplePoints,
      hasHeightLock,
      settleRemaining: hasHeightLock ? 6 : 24,
    });
  }

  /**
   * Lazily fetch Natural Earth 50m Ocean + Major Lakes polygons, rasterize a crisp
   * worldwide water mask, and build the pole-free Cube-Sphere global water shell!
   */
  async _ensureGlobalWaterShell() {
    if (this._globalWaterStarted) return;
    this._globalWaterStarted = true;
    this.weather?.ensureGlobalWindData?.();

    try {
      const [oceanRes, lakesRes] = await Promise.all([
        fetch(OCEAN_50M_URL),
        fetch(LAKES_50M_URL),
      ]);
      if (!oceanRes.ok) throw new Error(`Ocean mask HTTP ${oceanRes.status}`);
      const oceanGeo = await oceanRes.json();
      const lakesGeo = lakesRes.ok ? await lakesRes.json() : null;

      const maskCanvas = this._rasterizeGlobalWaterMask(oceanGeo, lakesGeo);
      const geometry = this._createGlobalWaterCubeSphere(750);
      const wind = this.weather?.getWindState?.();
      const windCanvas = wind?.globalWindCanvas;
      this._boundWindVersion = wind?.globalWindVersion ?? -1;

      const sunFixed = this.world?.sunFixedDir || { x: 1, y: 0, z: 0 };
      const moonFixed = this.world?.moonFixedDir || { x: -1, y: 0, z: 0 };

      this.globalMaterial = new Cesium.Material({
        fabric: {
          uniforms: {
            u_waterMaskTex: maskCanvas,
            u_globalWindTex: windCanvas,
            u_noiseTex: this.weather?.noiseCanvas,
            u_time: this._timeSec,
            u_globalAlpha: 0.0,
            u_sunX: sunFixed.x,
            u_sunY: sunFixed.y,
            u_sunZ: sunFixed.z,
            u_moonX: moonFixed.x,
            u_moonY: moonFixed.y,
            u_moonZ: moonFixed.z,
          },
          source: GLOBAL_WATER_SHADER,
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
      console.warn('Global water shell fallback:', err);
      this._globalWaterStarted = false;
    }
  }

  /**
   * Rasterize Natural Earth 50m Oceans + Major Lakes into a crisp equirectangular mask
   * (2048x1024 desktop, 1024x512 mobile). Canvas y=0 -> +90°N, x=0 -> -180°W.
   */
  _rasterizeGlobalWaterMask(oceanGeo, lakesGeo) {
    const w = this.isMobile ? 1024 : 2048;
    const h = this.isMobile ? 512 : 1024;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    const drawGeo = (geo) => {
      if (!geo || !Array.isArray(geo.features)) return;
      ctx.fillStyle = '#ffffff';
      for (const feat of geo.features) {
        const g = feat?.geometry;
        if (!g) continue;
        const polys =
          g.type === 'Polygon'
            ? [g.coordinates]
            : g.type === 'MultiPolygon'
              ? g.coordinates
              : [];

        for (const poly of polys) {
          if (!Array.isArray(poly) || poly.length === 0) continue;
          ctx.beginPath();
          for (const ring of poly) {
            if (!Array.isArray(ring) || ring.length < 3) continue;
            for (let i = 0; i < ring.length; i++) {
              const lon = ring[i][0];
              const lat = ring[i][1];
              const x = ((lon + 180) / 360) * w;
              const y = ((90 - lat) / 180) * h;
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.closePath();
          }
          ctx.fill('evenodd');
        }
      }
    };

    drawGeo(oceanGeo);
    drawGeo(lakesGeo);
    try {
      this._globalMaskData = ctx.getImageData(0, 0, w, h).data;
      this._globalMaskW = w;
      this._globalMaskH = h;
    } catch {}

    // Gently feather coastline edges on the global mask so zooming down never shows blocky steps
    const softCanvas = document.createElement('canvas');
    softCanvas.width = w;
    softCanvas.height = h;
    const sCtx = softCanvas.getContext('2d');
    sCtx.fillStyle = '#000000';
    sCtx.fillRect(0, 0, w, h);
    if ('filter' in sCtx) {
      sCtx.filter = 'blur(1.2px)';
    }
    sCtx.drawImage(canvas, 0, 0);
    return softCanvas;
  }

  /**
   * High-density pole-free 6-face equal-area WGS84 Cube-Sphere for global oceans & major lakes.
   * Uses 64 segs mobile / 80 segs desktop so chord sagitta stays < 475 m globally (eliminating
   * giant diagonal ocean clipping seams when zooming between planetary and human scales!).
   */
  _createGlobalWaterCubeSphere(altM = 1450) {
    const seg = this.isMobile ? 64 : 80;
    const vertsPerSide = seg + 1;
    const vertsPerFace = vertsPerSide * vertsPerSide;
    const totalVerts = vertsPerFace * 6;
    const totalIndices = seg * seg * 6 * 6;

    const positions = new Float64Array(totalVerts * 3);
    const normals = new Float32Array(totalVerts * 3);
    const sts = new Float32Array(totalVerts * 2);
    const indices = new Uint16Array(totalIndices);

    const faces = [
      { n: [ 1,  0,  0], u: [ 0,  1,  0], v: [ 0,  0,  1] },
      { n: [-1,  0,  0], u: [ 0, -1,  0], v: [ 0,  0,  1] },
      { n: [ 0,  1,  0], u: [-1,  0,  0], v: [ 0,  0,  1] },
      { n: [ 0, -1,  0], u: [ 1,  0,  0], v: [ 0,  0,  1] },
      { n: [ 0,  0,  1], u: [ 1,  0,  0], v: [ 0,  1,  0] },
      { n: [ 0,  0, -1], u: [ 1,  0,  0], v: [ 0, -1,  0] },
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
          const lat = Math.asin(Math.max(-1, Math.min(1, dz * invLen)));
          const lon = Math.atan2(dy * invLen, dx * invLen);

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
   * Per-frame water update: animate downwind waves, sync live local & global wind,
   * refine local water heights as 3D tiles finish streaming, and smoothly crossfade
   * local coastal/river water -> global planetary ocean shell.
   */
  update(dt, sunElev, playerScale, sunEnu, moonEnu, playerWaterState = null) {
    const safeDt = Math.min(dt, 0.05);
    this._timeSec = (this._timeSec + safeDt) % 10000;

    if (this.world.mode === 'demo') return;

    const camCarto = this.viewer.camera.positionCartographic;
    const camAltM = camCarto ? camCarto.height : 5.0;
    const camLatDeg = camCarto ? Cesium.Math.toDegrees(camCarto.latitude) : 0;
    const camLonDeg = camCarto ? Cesium.Math.toDegrees(camCarto.longitude) : 0;

    // Lazily build worldwide ocean & lakes shell once camera ascends > 4 km
    if (camAltM > 4000) {
      this._ensureGlobalWaterShell();
    }
    // Pre-warm Tier 2 Regional Z10 water much earlier (below 600 km!) so descending never has a blank gap!
    if (camAltM < 600000) {
      this._maybeUpdateRegionalWater(camLatDeg, camLonDeg, false);
    }
    // Pre-fetch Tier 1 Local Z15 human-scale water early (below 25 km!) so it's ready BEFORE you land!
    if (camAltM < 25000) {
      this.maybeUpdateForLocation(camLatDeg, camLonDeg, Math.max(0, camAltM - 2), false);
    }

    const wind = this.weather?.getWindState?.() || {
      speedMs: 5.0,
      downwindEast: 1,
      downwindNorth: 0,
      globalWindCanvas: null,
      globalWindVersion: -1,
    };

    const sE = sunEnu?.east ?? 0.5;
    const sN = sunEnu?.north ?? -0.5;
    const sU = sunEnu?.up ?? 0.7;
    const mE = moonEnu?.east ?? -0.5;
    const mN = moonEnu?.north ?? 0.5;
    const mU = moonEnu?.up ?? 0.2;

    // Smooth cubic ease helper for artifact-free 3-tier crossfade
    const smoothstep = (e0, e1, x) => {
      const t = Cesium.Math.clamp((x - e0) / (e1 - e0), 0, 1);
      return t * t * (3 - 2 * t);
    };

    // Ultra-fast height-locking: retry every 0.22 s while waiting for initial lock, 0.85 s after!
    const anyUnlocked = this.localSheets.some((s) => !s.hasHeightLock);
    this._settleTimer += safeDt;
    const settleInterval = anyUnlocked ? 0.22 : 0.85;
    const shouldSettleNow = this._settleTimer >= settleInterval;
    if (shouldSettleNow) this._settleTimer = 0;

    // Distance-verified readiness checks so stale sheets far away NEVER cause blank transition gaps!
    const distM = (la1, lo1, la2, lo2) => {
      const c = Math.max(0.15, Math.cos(((la1 + la2) * 0.5 * Math.PI) / 180));
      let dl = lo2 - lo1;
      if (dl > 180) dl -= 360;
      if (dl < -180) dl += 360;
      return Math.hypot((la2 - la1) * 111320, dl * 111320 * c);
    };

    const hasNearbyLockedLocal = this.localSheets.some(
      (s) => s.hasHeightLock && distM(camLatDeg, camLonDeg, s.centerLat, s.centerLon) < 2600
    );
    const hasNearbyRegional = Boolean(
      this.regionalSheet && distM(camLatDeg, camLonDeg, this.regionalSheet.centerLat, this.regionalSheet.centerLon) < 38000
    );

    // 3-Tier Zero-Gap Crossfade (Global -> Regional -> Human):
    //  - Tier 1 (Local Z15): full 0..1.5 km -> smooth fade out 1.5..6.5 km
    //  - Tier 2 (Regional Z10): stays 100% visible ALL THE WAY DOWN TO 0 m until nearby local Z15 locks!
    //  - Tier 3 (Global Ocean): stays visible down to 3 km if regional isn't loaded yet!
    const localOpacity = 1.0 - smoothstep(1500, 6500, camAltM);
    const showLocal = localOpacity > 0.008;

    for (const sheet of this.localSheets) {
      if (shouldSettleNow && sheet.settleRemaining > 0 && camAltM < 2500) {
        const refinedH = this._sampleWaterSurfaceHeight(sheet.samplePoints, sheet.baseH + sheet.currentOffsetH);
        if (Number.isFinite(refinedH)) {
          sheet.settleRemaining--;
          const targetH = refinedH + 0.62;
          const deltaH = targetH - sheet.baseH;
          if (!sheet.hasHeightLock || Math.abs(deltaH - sheet.currentOffsetH) > 0.10) {
            sheet.hasHeightLock = true;
            sheet.currentOffsetH = deltaH;
            const up = sheet.centerUp;
            Cesium.Matrix4.fromTranslation(
              new Cesium.Cartesian3(up.x * deltaH, up.y * deltaH, up.z * deltaH),
              sheet.primitive.modelMatrix
            );
          }
        }
      }

      sheet.primitive.show = showLocal && sheet.hasHeightLock;
      if (!sheet.primitive.show) continue;

      const cosLat = Math.max(0.15, Math.cos((sheet.centerLat * Math.PI) / 180));
      let dLon = camLonDeg - sheet.centerLon;
      if (dLon > 180) dLon -= 360;
      if (dLon < -180) dLon += 360;
      const camEast = dLon * 111320 * cosLat;
      const camNorth = (camLatDeg - sheet.centerLat) * 111320;
      const camUp = Math.max(0.18, camAltM - (sheet.baseH + sheet.currentOffsetH));

      let pEast = 0;
      let pNorth = 0;
      let pSplash = 0;
      if (playerWaterState && playerWaterState.splash > 0.01) {
        let pDLon = playerWaterState.lonDeg - sheet.centerLon;
        if (pDLon > 180) pDLon -= 360;
        if (pDLon < -180) pDLon += 360;
        pEast = pDLon * 111320 * cosLat;
        pNorth = (playerWaterState.latDeg - sheet.centerLat) * 111320;
        pSplash = playerWaterState.splash;
      }

      const u = sheet.material.uniforms;
      u.u_time = this._timeSec;
      u.u_windEast = wind.downwindEast;
      u.u_windNorth = wind.downwindNorth;
      u.u_windSpeedMs = wind.speedMs;
      u.u_sunEast = sE;
      u.u_sunNorth = sN;
      u.u_sunUp = sU;
      u.u_sunElev = sunElev;
      u.u_moonEast = mE;
      u.u_moonNorth = mN;
      u.u_moonUp = mU;
      u.u_camEast = camEast;
      u.u_camNorth = camNorth;
      u.u_camUp = camUp;
      u.u_playerEast = pEast;
      u.u_playerNorth = pNorth;
      u.u_playerSplash = pSplash;
      u.u_opacity = localOpacity;
    }

    // Update Tier 2 Regional Z10 sheet (stays 100% visible down to ground level until local Z15 locks!)
    if (this.regionalSheet) {
      const regIn = hasNearbyLockedLocal ? smoothstep(900, 4200, camAltM) : 1.0;
      const regOut = 1.0 - smoothstep(45000, 130000, camAltM);
      const regOpacity = regIn * regOut;
      const showReg = regOpacity > 0.008;
      this.regionalSheet.primitive.show = showReg;

      if (showReg) {
        const rs = this.regionalSheet;
        // Gently lift regional water sheet above coarse mid-LOD ocean tiles as altitude grows
        const regLiftM = smoothstep(2000, 95000, camAltM) * 1850.0;
        Cesium.Matrix4.fromTranslation(
          new Cesium.Cartesian3(rs.centerUp.x * regLiftM, rs.centerUp.y * regLiftM, rs.centerUp.z * regLiftM),
          rs.primitive.modelMatrix
        );

        const cosLat = Math.max(0.15, Math.cos((rs.centerLat * Math.PI) / 180));
        let dLon = camLonDeg - rs.centerLon;
        if (dLon > 180) dLon -= 360;
        if (dLon < -180) dLon += 360;
        const camEast = dLon * 111320 * cosLat;
        const camNorth = (camLatDeg - rs.centerLat) * 111320;
        const camUp = Math.max(50, camAltM - (rs.baseH + regLiftM));

        const ru = rs.material.uniforms;
        ru.u_time = this._timeSec;
        ru.u_windEast = wind.downwindEast;
        ru.u_windNorth = wind.downwindNorth;
        ru.u_windSpeedMs = wind.speedMs;
        ru.u_sunEast = sE;
        ru.u_sunNorth = sN;
        ru.u_sunUp = sU;
        ru.u_sunElev = sunElev;
        ru.u_moonEast = mE;
        ru.u_moonNorth = mN;
        ru.u_moonUp = mU;
        ru.u_camEast = camEast;
        ru.u_camNorth = camNorth;
        ru.u_camUp = camUp;
        ru.u_playerSplash = 0.0;
        ru.u_opacity = regOpacity;
      }
    }

    // Update Tier 3 Global Planetary Ocean & Major Lakes Shell (never leaves a gap if regional is still loading!)
    if (this.globalPrimitive && this.globalMaterial) {
      const globalAlpha = hasNearbyRegional
        ? smoothstep(28000, 105000, camAltM)
        : smoothstep(3000, 18000, camAltM);
      const showGlobal = globalAlpha > 0.008;
      this.globalPrimitive.show = showGlobal;

      if (showGlobal) {
        // Lift smoothly above coarse orbital Google 3D tile ocean error (1.45 km -> 48 km),
        // staying safely BELOW the 82 km orbital cloud shell!
        const liftT = smoothstep(28000, 720000, camAltM);
        const radialScale = 1.0 + liftT * 0.0074;
        Cesium.Matrix4.fromUniformScale(radialScale, this.globalPrimitive.modelMatrix);

        const gu = this.globalMaterial.uniforms;
        if (wind.globalWindCanvas && wind.globalWindVersion !== this._boundWindVersion) {
          gu.u_globalWindTex = wind.globalWindCanvas;
          this._boundWindVersion = wind.globalWindVersion;
        }
        const sf = this.world?.sunFixedDir || { x: 1, y: 0, z: 0 };
        const mf = this.world?.moonFixedDir || { x: -1, y: 0, z: 0 };
        gu.u_time = this._timeSec;
        gu.u_globalAlpha = globalAlpha;
        gu.u_sunX = sf.x;
        gu.u_sunY = sf.y;
        gu.u_sunZ = sf.z;
        gu.u_moonX = mf.x;
        gu.u_moonY = mf.y;
        gu.u_moonZ = mf.z;
      }
    }
  }
}
