/**
 * WalkTheWorld — Planetary Overlays:
 *   1. Real-Time Illuminated Night Cities (NASA Black Marble / VIIRS Night Lights)
 *      - Renders glowing golden city lights, highways & coastal population centers strictly
 *        on the dark/night side of Earth using real astronomical sun direction.
 *      - Built on a pole-free 6-face WGS84 Cube-Sphere (zero polar pinching, zero +/-180° seam).
 *
 *   2. "Gray Zones" 3D-Scan Coverage Overlay (Toggleable in Settings)
 *      - Covers all regions WITHOUT full Google Photorealistic 3D photogrammetry scans
 *        (2D-satellite-only areas) with a clean 50% transparent neutral gray overlay.
 *      - Exposes `isGrayZone(lat, lon)` so combat respawns strictly land inside detailed 3D areas!
 */

const Cesium = window.Cesium;

// Official NASA GIBS VIIRS Black Marble (500 m native resolution, up to WebMercator Z8 = 65,536 x 65,536 px!)
const NASA_BM_TILE_URL =
  'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8';

const NIGHT_LIGHTS_FALLBACK_URLS = [
  'https://cdn.jsdelivr.net/npm/three-globe/example/img/earth-night.jpg',
  'https://unpkg.com/three-globe/example/img/earth-night.jpg',
];

/**
 * Comprehensive global Google Photorealistic 3D Tiles photogrammetry coverage footprints:
 * [latDeg, lonDeg, radiusLatDeg, radiusLonDeg] ellipses covering verified 3D-scanned
 * metropolitan areas, regions, and corridors worldwide. Everywhere outside = 2D satellite ("Gray Zone").
 */
const COVERAGE_3D_REGIONS = [
  // ── North America (Extensive US & Canada 3D Photogrammetry) ──
  [40.71, -74.00, 1.45, 1.75], // NYC / NJ / Long Island / Hudson Valley
  [42.36, -71.06, 1.10, 1.35], // Boston / New England
  [39.95, -75.16, 0.95, 1.15], // Philadelphia / Delaware Valley
  [38.90, -77.04, 1.15, 1.30], // Washington DC / Baltimore
  [41.88, -87.63, 1.25, 1.45], // Chicago / Milwaukee
  [42.33, -83.05, 0.95, 1.20], // Detroit / Windsor / Ann Arbor
  [41.50, -81.69, 0.85, 1.15], // Cleveland / Akron
  [40.44, -79.99, 0.80, 1.00], // Pittsburgh
  [39.96, -82.99, 0.80, 0.95], // Columbus / Cincinnati
  [39.77, -86.16, 0.80, 0.95], // Indianapolis
  [38.63, -90.20, 0.85, 1.05], // St. Louis
  [39.10, -94.58, 0.80, 0.95], // Kansas City
  [44.98, -93.26, 0.90, 1.15], // Minneapolis / St. Paul
  [33.75, -84.39, 1.15, 1.30], // Atlanta Metro
  [35.22, -80.84, 0.90, 1.15], // Charlotte / Raleigh-Durham
  [36.16, -86.78, 0.75, 0.95], // Nashville
  [25.76, -80.19, 1.20, 0.90], // Miami / Fort Lauderdale / West Palm
  [28.54, -81.38, 1.10, 1.25], // Orlando / Tampa / Jacksonville
  [30.33, -81.66, 0.75, 0.85], // Jacksonville / Savannah
  [29.95, -90.07, 0.75, 0.95], // New Orleans
  [29.76, -95.37, 1.15, 1.35], // Houston Metro
  [32.78, -96.80, 1.15, 1.40], // Dallas / Fort Worth
  [30.27, -97.74, 0.95, 1.10], // Austin / San Antonio
  [39.74, -104.99, 1.05, 1.25], // Denver / Boulder / Colorado Springs
  [40.76, -111.89, 0.85, 0.95], // Salt Lake City
  [33.45, -112.07, 1.10, 1.35], // Phoenix / Tucson
  [36.17, -115.14, 0.75, 0.95], // Las Vegas
  [34.05, -118.24, 1.35, 1.75], // Los Angeles / Orange County / Inland Empire
  [32.72, -117.16, 0.85, 0.95], // San Diego / Tijuana
  [37.77, -122.42, 1.25, 1.35], // San Francisco Bay Area / Silicon Valley / Sacramento
  [45.52, -122.68, 0.85, 1.05], // Portland
  [47.61, -122.33, 1.05, 1.15], // Seattle / Tacoma / Bellevue
  [21.31, -157.86, 0.65, 0.85], // Honolulu / Oahu
  [61.22, -149.90, 0.55, 0.85], // Anchorage
  [43.65, -79.38, 1.05, 1.45], // Toronto / Golden Horseshoe / Niagara
  [45.50, -73.57, 0.95, 1.25], // Montreal / Ottawa
  [46.81, -71.21, 0.65, 0.85], // Quebec City
  [49.28, -123.12, 0.85, 1.15], // Vancouver / Victoria
  [51.05, -114.07, 0.80, 1.10], // Calgary / Banff
  [53.54, -113.49, 0.70, 0.95], // Edmonton
  [44.65, -63.57, 0.55, 0.75], // Halifax
  [19.43, -99.13, 0.95, 1.10], // Mexico City Metro
  [20.66, -103.35, 0.65, 0.75], // Guadalajara
  [25.69, -100.32, 0.65, 0.75], // Monterrey

  // ── Western, Central, Northern & Southern Europe (Dense 3D Coverage) ──
  [51.51, -0.13, 1.35, 1.85], // London / South East England
  [52.49, -1.90, 1.05, 1.45], // Birmingham / Midlands / Bristol
  [53.48, -2.24, 1.05, 1.45], // Manchester / Liverpool / Leeds / Sheffield
  [55.95, -3.19, 0.80, 1.25], // Edinburgh / Glasgow
  [53.35, -6.26, 0.75, 1.05], // Dublin / Cork
  [48.86, 2.35, 1.20, 1.65], // Paris / Ile-de-France
  [45.76, 4.84, 0.90, 1.25], // Lyon / Grenoble / French Alps
  [43.30, 5.37, 0.85, 1.55], // Marseille / Nice / Cote d'Azur / Montpellier
  [43.60, 1.44, 0.75, 1.05], // Toulouse / Bordeaux
  [44.84, -0.58, 0.75, 1.05], // Bordeaux
  [47.22, -1.55, 0.75, 1.05], // Nantes / Rennes
  [50.63, 3.06, 0.95, 1.35], // Lille / Brussels / Flanders / Antwerp
  [52.37, 4.90, 1.10, 1.55], // Netherlands (Amsterdam / Rotterdam / Utrecht / Hague)
  [51.23, 6.78, 1.15, 1.55], // Rhine-Ruhr / Cologne / Dusseldorf / Bonn
  [50.11, 8.68, 1.05, 1.35], // Frankfurt / Stuttgart / Mannheim
  [48.14, 11.58, 1.10, 1.55], // Munich / Bavarian Alps / Augsburg
  [52.52, 13.40, 1.05, 1.50], // Berlin / Potsdam / Leipzig
  [53.55, 9.99, 0.95, 1.35], // Hamburg / Bremen / Hanover
  [47.37, 8.54, 0.95, 1.55], // Switzerland (Zurich / Basel / Bern / Geneva / Alps)
  [47.27, 11.40, 0.85, 1.65], // Austrian Alps (Innsbruck / Kaprun / Zell am See / Salzburg)
  [48.21, 16.37, 0.95, 1.45], // Vienna / Graz / Bratislava
  [45.46, 9.19, 1.10, 1.65], // Milan / Turin / Bergamo / Lake Como
  [45.44, 12.32, 0.95, 1.45], // Venice / Verona / Bologna / Padua
  [43.77, 11.25, 0.90, 1.25], // Florence / Pisa / Tuscany
  [41.90, 12.50, 0.95, 1.25], // Rome / Lazio
  [40.85, 14.27, 0.85, 1.15], // Naples / Amalfi / Bari
  [38.12, 13.36, 0.75, 1.15], // Sicily (Palermo / Catania)
  [40.42, -3.70, 1.05, 1.35], // Madrid
  [41.39, 2.17, 0.95, 1.35], // Barcelona / Valencia / Catalonia
  [37.39, -5.98, 0.95, 1.35], // Seville / Malaga / Granada
  [43.26, -2.93, 0.75, 1.15], // Bilbao / San Sebastian
  [38.72, -9.14, 0.85, 1.05], // Lisbon
  [41.15, -8.61, 0.75, 0.95], // Porto
  [55.68, 12.57, 0.95, 1.45], // Copenhagen / Malmo / Aarhus
  [59.33, 18.07, 1.05, 1.65], // Stockholm / Gothenburg
  [59.91, 10.75, 0.90, 1.50], // Oslo / Bergen / Stavanger
  [60.17, 24.94, 0.85, 1.45], // Helsinki / Tampere / Tallinn
  [64.15, -21.94, 0.55, 0.95], // Reykjavik
  [50.08, 14.44, 0.95, 1.45], // Prague / Brno
  [52.23, 21.01, 1.05, 1.55], // Warsaw / Krakow / Gdansk / Wroclaw
  [50.06, 19.94, 0.85, 1.25], // Krakow / Katowice
  [47.50, 19.04, 0.85, 1.25], // Budapest
  [45.81, 15.98, 0.85, 1.35], // Zagreb / Ljubljana / Split / Dubrovnik
  [43.51, 16.44, 0.85, 1.20], // Dalmatian Coast (Split / Dubrovnik)
  [37.98, 23.73, 0.95, 1.35], // Athens / Thessaloniki / Santorini
  [44.43, 26.10, 0.75, 1.10], // Bucharest / Sofia
  [56.95, 24.11, 0.70, 1.15], // Riga / Vilnius

  // ── East Asia & Oceania ──
  [35.68, 139.69, 1.35, 1.65], // Tokyo / Yokohama / Kanto
  [34.69, 135.50, 1.10, 1.35], // Osaka / Kyoto / Kobe / Nagoya
  [33.59, 130.40, 0.85, 1.15], // Fukuoka / Hiroshima
  [43.06, 141.35, 0.80, 1.15], // Sapporo / Sendai
  [25.03, 121.56, 0.95, 0.95], // Taipei / Taichung / Kaohsiung (Taiwan)
  [22.32, 114.17, 0.45, 0.55], // Hong Kong / Macau
  [1.35, 103.82, 0.45, 0.55], // Singapore
  [-33.87, 151.21, 1.10, 1.25], // Sydney / Newcastle / Wollongong
  [-37.81, 144.96, 1.05, 1.25], // Melbourne / Geelong
  [-27.47, 153.03, 0.95, 1.10], // Brisbane / Gold Coast
  [-31.95, 115.86, 0.80, 0.95], // Perth
  [-34.93, 138.60, 0.75, 0.90], // Adelaide
  [-36.85, 174.76, 0.85, 1.05], // Auckland / Wellington
  [-43.53, 172.64, 0.75, 0.95], // Christchurch / Queenstown

  // ── South America, Middle East & Africa Metros with 3D Scans ──
  [-23.55, -46.63, 1.05, 1.25], // Sao Paulo
  [-22.91, -43.17, 0.85, 1.05], // Rio de Janeiro
  [-34.60, -58.38, 0.95, 1.15], // Buenos Aires
  [-33.45, -70.67, 0.85, 1.05], // Santiago / Valparaiso
  [4.71, -74.07, 0.70, 0.85], // Bogota / Medellin
  [-12.05, -77.04, 0.65, 0.80], // Lima
  [32.09, 34.78, 0.75, 0.75], // Tel Aviv / Jerusalem
  [25.20, 55.27, 0.70, 0.90], // Dubai / Abu Dhabi
  [-33.92, 18.42, 0.75, 0.90], // Cape Town
  [-26.20, 28.05, 0.75, 0.90], // Johannesburg / Pretoria
];

const NIGHT_LIGHTS_SHADER = `
czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material material = czm_getDefaultMaterial(materialInput);
  if (u_alpha <= 0.005) {
    material.alpha = 0.0;
    return material;
  }

  vec3 surfN = normalize((czm_inverseView * vec4(materialInput.normalEC, 0.0)).xyz);
  vec3 sunDir = normalize(vec3(u_sunX, u_sunY, u_sunZ));
  float sunDot = dot(surfN, sunDir);

  // Smoothly emerge at civil/nautical dusk and glow richly across the night hemisphere
  float nightMask = smoothstep(0.05, -0.14, sunDot);
  if (nightMask <= 0.004) {
    material.alpha = 0.0;
    return material;
  }

  float lat = asin(clamp(surfN.z, -1.0, 1.0));
  float lon = atan(surfN.y, surfN.x);

  // Exact WebMercator [0..1] coordinates matching NASA GIBS GoogleMapsCompatible_Level8 tiles
  float mercX = fract(lon / 6.28318530718 + 0.5);
  float sinLat = clamp(sin(lat), -0.9958, 0.9958);
  float mercY = clamp(0.5 - log((1.0 + sinLat) / (1.0 - sinLat)) / 12.56637061436, 0.0005, 0.9995);

  vec2 baseUv = vec2(mercX, clamp(1.0 - mercY, 0.0005, 0.9995));
  vec3 tex = textureLod(u_nightTex, baseUv, 0.0).rgb;

  // Blend in dynamic camera-centered Ultra-HD NASA Black Marble detail patch (Z4..Z8 = up to 500 m/px!)
  if (u_hasDetail > 0.5 && u_dSpanX > 0.0001 && u_dSpanY > 0.0001) {
    float dx = fract(mercX - u_dOriginX);
    float dy = mercY - u_dOriginY;
    float du = dx / u_dSpanX;
    float dv = 1.0 - (dy / u_dSpanY);
    if (du > 0.0 && du < 1.0 && dv > 0.0 && dv < 1.0) {
      float edge = min(min(du, 1.0 - du), min(dv, 1.0 - dv));
      float blend = smoothstep(0.0, 0.06, edge);
      vec3 detailTex = textureLod(u_detailTex, vec2(du, dv), 0.0).rgb;
      tex = mix(tex, detailTex, blend);
    }
  }

  // NASA Black Marble pixel separation:
  //   - Unlit oceans & unlit desert/mountains are cool navy (B > R) -> cleanly stripped out!
  //   - Even tiny rural towns & highway corridors are warm amber/white (R > 0.145 & R >= B) -> preserved as crisp sparkling pinpoints!
  float warmth = tex.r - tex.b * 0.93;
  float warmGate = clamp(smoothstep(0.004, 0.042, warmth) + smoothstep(0.46, 0.72, tex.r), 0.0, 1.0);
  float rawLight = clamp((tex.r - 0.135) / 0.865, 0.0, 1.0);
  float lightVal = rawLight * warmGate;

  // Preserve delicate rural towns while giving cities rich golden dynamic range
  float intensity = pow(lightVal, 0.82);
  if (intensity <= 0.012) {
    material.alpha = 0.0;
    return material;
  }

  // Photorealistic golden-amber palette matching ISS/Astronomy night Earth photography:
  //   dim towns -> deep burnt amber | mid cities -> vibrant warm gold | urban cores -> bright creamy incandescent gold
  vec3 deepAmber  = vec3(0.86, 0.40, 0.05);
  vec3 warmGold   = vec3(1.00, 0.67, 0.14);
  vec3 brightCore = vec3(1.00, 0.94, 0.72);

  vec3 col = mix(deepAmber, warmGold, smoothstep(0.04, 0.36, intensity));
  col = mix(col, brightCore, smoothstep(0.44, 0.92, intensity));
  col *= (1.10 + 0.75 * smoothstep(0.18, 0.90, intensity));

  float cityAlpha = smoothstep(0.012, 0.24, intensity) * 0.94 + smoothstep(0.24, 0.85, intensity) * 0.06;

  material.diffuse = vec3(0.0);
  material.specular = 0.0;
  material.emission = clamp(col, 0.0, 1.75);
  material.alpha = clamp(cityAlpha * nightMask * u_alpha, 0.0, 0.98);
  return material;
}
`;

const GRAY_ZONES_SHADER = `
czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material material = czm_getDefaultMaterial(materialInput);
  if (u_alpha <= 0.005) {
    material.alpha = 0.0;
    return material;
  }

  vec3 surfN = normalize((czm_inverseView * vec4(materialInput.normalEC, 0.0)).xyz);
  float lat = asin(clamp(surfN.z, -1.0, 1.0));
  float lon = atan(surfN.y, surfN.x);
  vec2 eqUv = vec2(fract(lon / 6.28318530 + 0.5), clamp(lat / 3.14159265 + 0.5, 0.001, 0.999));

  // R = 1.0 means NO detailed 3D photogrammetry scan (2D satellite only -> Gray Zone!)
  // R = 0.0 means Detailed 3D photogrammetry available -> clear (no gray!)
  float isGray = textureLod(u_grayMaskTex, eqUv, 0.0).r;
  float mask = smoothstep(0.25, 0.75, isGray);
  if (mask <= 0.004) {
    material.alpha = 0.0;
    return material;
  }

  // Clean neutral slate-gray with subtle boundary accent at exactly 50% transparency
  material.diffuse = vec3(0.0);
  material.specular = 0.0;
  material.emission = vec3(0.46, 0.49, 0.54);
  material.alpha = clamp(mask * 0.50 * u_alpha, 0.0, 0.50);
  return material;
}
`;

function createCubeSphere(altM, seg) {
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

export class PlanetaryOverlaysManager {
  constructor(viewer, world) {
    this.viewer = viewer;
    this.world = world;
    this.isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || window.innerWidth <= 768;

    // 1. Night City Lights shell (Dual-layer: Global NASA Black Marble Z3 + Dynamic Ultra-HD Z4..Z8 Detail Patch)
    this.nightPrimitive = null;
    this.nightMaterial = null;
    this._nightStarted = false;
    this._tileCache = new Map(); // "z/y/x" -> HTMLImageElement
    this._detailZoom = -1;
    this._detailCenterX = -999;
    this._detailCenterY = -999;
    this._detailRequestId = 0;
    this._lastDetailCheckMs = 0;

    // 2. Gray Zones (50% transparent gray over 2D-satellite-only areas)
    this.grayZonesEnabled = false;
    this.grayPrimitive = null;
    this.grayMaterial = null;
    this._grayBuilt = false;
  }

  /**
   * Returns true if (latDeg, lonDeg) is in a 2D-only "Gray Zone" (outside detailed 3D photogrammetry).
   * Used both for rendering the Gray Zones overlay and ensuring combat respawn NEVER spawns in a grayzone!
   */
  isGrayZone(latDeg, lonDeg) {
    for (let i = 0; i < COVERAGE_3D_REGIONS.length; i++) {
      const [cLat, cLon, rLat, rLon] = COVERAGE_3D_REGIONS[i];
      const dLat = (latDeg - cLat) / rLat;
      let dLonRaw = lonDeg - cLon;
      if (dLonRaw > 180) dLonRaw -= 360;
      if (dLonRaw < -180) dLonRaw += 360;
      const dLon = dLonRaw / rLon;
      if (dLat * dLat + dLon * dLon <= 1.0) {
        return false; // Detailed 3D photogrammetry available!
      }
    }
    return true;
  }

  setGrayZonesEnabled(enabled) {
    this.grayZonesEnabled = Boolean(enabled);
    if (this.grayZonesEnabled && !this._grayBuilt) {
      this._buildGrayZonesShell();
    }
    if (this.grayPrimitive) {
      this.grayPrimitive.show = this.grayZonesEnabled;
    }
  }

  _loadNasaTile(z, y, x) {
    const n = 1 << z;
    const wx = ((x % n) + n) % n;
    if (y < 0 || y >= n) return Promise.resolve(null);
    const key = `${z}/${y}/${wx}`;
    const cached = this._tileCache.get(key);
    if (cached) {
      // LRU refresh
      this._tileCache.delete(key);
      this._tileCache.set(key, cached);
      return Promise.resolve(cached);
    }

    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        this._tileCache.set(key, img);
        if (this._tileCache.size > 260) {
          const oldestKey = this._tileCache.keys().next().value;
          this._tileCache.delete(oldestKey);
        }
        resolve(img);
      };
      img.onerror = () => resolve(null);
      img.src = `${NASA_BM_TILE_URL}/${z}/${y}/${wx}.png`;
    });
  }

  async _buildGlobalBaseCanvas(z) {
    const n = 1 << z;
    const tilePx = 256;
    const canvas = document.createElement('canvas');
    canvas.width = n * tilePx;
    canvas.height = n * tilePx;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#070914';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const tasks = [];
    for (let y = 0; y < n; y++) {
      // Skip extreme unpopulated polar rows on Z3+ (y=0 north of 79°N, y=n-1 Antarctica)
      if (z >= 3 && (y === 0 || y === n - 1)) continue;
      for (let x = 0; x < n; x++) {
        tasks.push(
          this._loadNasaTile(z, y, x).then((img) => {
            if (img) ctx.drawImage(img, x * tilePx, y * tilePx, tilePx, tilePx);
            return Boolean(img);
          })
        );
      }
    }
    const results = await Promise.all(tasks);
    const loadedCount = results.filter(Boolean).length;
    return loadedCount > 0 ? canvas : null;
  }

  async _ensureNightLightsShell() {
    if (this._nightStarted) return;
    this._nightStarted = true;

    // Fast initial global NASA Black Marble Z2 base (16 tiles = 1024x1024, loads in ~200ms)
    let baseCanvas = await this._buildGlobalBaseCanvas(2);

    // Fallback to static mirror only if NASA GIBS is completely blocked by a firewall
    if (!baseCanvas) {
      const loadImg = (url) =>
        new Promise((resolve, reject) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error('night tex failed'));
          img.src = url;
        });
      let fallbackImg = null;
      for (const u of NIGHT_LIGHTS_FALLBACK_URLS) {
        try {
          fallbackImg = await loadImg(u);
          break;
        } catch {}
      }
      if (!fallbackImg) {
        this._nightStarted = false;
        return;
      }
      baseCanvas = document.createElement('canvas');
      baseCanvas.width = 1024;
      baseCanvas.height = 1024;
      baseCanvas.getContext('2d').drawImage(fallbackImg, 0, 0, 1024, 1024);
    }

    const dummyDetail = document.createElement('canvas');
    dummyDetail.width = 4;
    dummyDetail.height = 4;

    const geometry = createCubeSphere(3200, this.isMobile ? 64 : 84);
    const sf = this.world?.sunFixedDir || { x: 1, y: 0, z: 0 };

    this.nightMaterial = new Cesium.Material({
      fabric: {
        uniforms: {
          u_nightTex: baseCanvas,
          u_detailTex: dummyDetail,
          u_hasDetail: 0.0,
          u_dOriginX: 0.0,
          u_dOriginY: 0.0,
          u_dSpanX: 1.0,
          u_dSpanY: 1.0,
          u_alpha: 0.0,
          u_sunX: sf.x,
          u_sunY: sf.y,
          u_sunZ: sf.z,
        },
        source: NIGHT_LIGHTS_SHADER,
      },
      translucent: true,
    });

    this.nightPrimitive = this.viewer.scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({ geometry }),
        appearance: new Cesium.MaterialAppearance({
          material: this.nightMaterial,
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

    this.world?.addExtraHeightExclusions?.([this.nightPrimitive]);

    // Immediately upgrade the global base canvas in the background to crisp NASA Black Marble Z3 (2048x2048)!
    if (!this.isMobile) {
      this._buildGlobalBaseCanvas(3).then((z3Canvas) => {
        if (z3Canvas && this.nightMaterial) {
          this.nightMaterial.uniforms.u_nightTex = z3Canvas;
        }
      });
    }
  }

  /**
   * Streams an ultra-crisp camera-centered NASA Black Marble VIIRS detail mosaic (Z4..Z8, up to 500 m/px!)
   * covering the exact continent/region the player is looking at — zero seams, instant LRU cache!
   */
  _maybeUpdateNightDetailPatch(camAltM) {
    if (!this.nightMaterial) return;
    const now = performance.now();
    if (now - this._lastDetailCheckMs < 400) return;
    this._lastDetailCheckMs = now;

    // Pick center of screen on Earth ellipsoid so detail follows what you're looking at
    const canvas = this.viewer.scene.canvas;
    const centerPx = new Cesium.Cartesian2(canvas.clientWidth * 0.5, canvas.clientHeight * 0.5);
    const picked = this.viewer.camera.pickEllipsoid(centerPx, Cesium.Ellipsoid.WGS84);
    const targetCarto = picked
      ? Cesium.Cartographic.fromCartesian(picked)
      : this.viewer.camera.positionCartographic;
    if (!targetCarto) return;

    const lat = Cesium.Math.clamp(targetCarto.latitude, -1.44, 1.44);
    const lon = targetCarto.longitude;

    // Select NASA Black Marble tile zoom level matching current camera altitude:
    //   Z4 (4K eq) > 5500km | Z5 (8K eq) 2000-5500km | Z6 (16K eq) 700-2000km | Z7 (32K eq) 220-700km | Z8 (65K / 500m native!) < 220km
    let z = 4;
    if (camAltM < 220000) z = 8;
    else if (camAltM < 700000) z = 7;
    else if (camAltM < 2000000) z = 6;
    else if (camAltM < 5500000) z = 5;
    else z = 4;

    const n = 1 << z;
    const mercX = ((lon / (Math.PI * 2)) + 0.5 + 1.0) % 1.0;
    const sinLat = Math.max(-0.9958, Math.min(0.9958, Math.sin(lat)));
    const mercY = Math.max(0.0005, Math.min(0.9995, 0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)));

    const gridTiles = this.isMobile ? 6 : 8; // 1536x1536 mobile / 2048x2048 desktop!
    const half = Math.floor(gridTiles / 2);
    const cx = Math.floor(mercX * n);
    const cy = Math.floor(mercY * n);

    // Avoid redundant rebuilds while camera stays near the current high-res patch center
    const dxTiles = Math.min(Math.abs(cx - this._detailCenterX), n - Math.abs(cx - this._detailCenterX));
    const dyTiles = Math.abs(cy - this._detailCenterY);
    if (z === this._detailZoom && dxTiles < 2 && dyTiles < 2) return;

    this._detailZoom = z;
    this._detailCenterX = cx;
    this._detailCenterY = cy;
    const reqId = ++this._detailRequestId;

    const startX = ((cx - half) % n + n) % n;
    const startY = Math.max(0, Math.min(n - gridTiles, cy - half));
    const tilePx = 256;

    const detailCanvas = document.createElement('canvas');
    detailCanvas.width = gridTiles * tilePx;
    detailCanvas.height = gridTiles * tilePx;
    const ctx = detailCanvas.getContext('2d');
    ctx.fillStyle = '#070914';
    ctx.fillRect(0, 0, detailCanvas.width, detailCanvas.height);

    const tasks = [];
    for (let gy = 0; gy < gridTiles; gy++) {
      const ty = startY + gy;
      for (let gx = 0; gx < gridTiles; gx++) {
        const tx = (startX + gx) % n;
        tasks.push(
          this._loadNasaTile(z, ty, tx).then((img) => {
            if (img) ctx.drawImage(img, gx * tilePx, gy * tilePx, tilePx, tilePx);
            return Boolean(img);
          })
        );
      }
    }

    Promise.all(tasks).then((results) => {
      if (reqId !== this._detailRequestId || !this.nightMaterial) return;
      if (!results.some(Boolean)) return;

      // Assign brand-new canvas reference so Cesium uploads the sharp WebGL texture immediately!
      const u = this.nightMaterial.uniforms;
      u.u_detailTex = detailCanvas;
      u.u_dOriginX = startX / n;
      u.u_dOriginY = startY / n;
      u.u_dSpanX = gridTiles / n;
      u.u_dSpanY = gridTiles / n;
      u.u_hasDetail = 1.0;
    });
  }

  _buildGrayZonesShell() {
    if (this._grayBuilt) return;
    this._grayBuilt = true;

    // Rasterize global 3D coverage mask: White (255) = Gray Zone (2D satellite only), Black (0) = Full 3D scan!
    const w = this.isMobile ? 1024 : 2048;
    const h = this.isMobile ? 512 : 1024;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');

    // Fill entire planet white (2D-only Gray Zone by default)
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);

    // Punch out smooth black cutouts for every verified 3D photogrammetry region
    ctx.fillStyle = '#000000';
    for (let i = 0; i < COVERAGE_3D_REGIONS.length; i++) {
      const [cLat, cLon, rLat, rLon] = COVERAGE_3D_REGIONS[i];
      const cx = ((cLon + 180) / 360) * w;
      const cy = ((90 - cLat) / 180) * h;
      const rx = (rLon / 360) * w;
      const ry = (rLat / 180) * h;

      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.max(2, rx), Math.max(2, ry), 0, 0, Math.PI * 2);
      ctx.fill();

      // Antimeridian wrap safety
      if (cx - rx < 0) {
        ctx.beginPath();
        ctx.ellipse(cx + w, cy, Math.max(2, rx), Math.max(2, ry), 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (cx + rx > w) {
        ctx.beginPath();
        ctx.ellipse(cx - w, cy, Math.max(2, rx), Math.max(2, ry), 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Smooth anti-aliased edge transition around 3D scan perimeters
    const soft = document.createElement('canvas');
    soft.width = w;
    soft.height = h;
    const sCtx = soft.getContext('2d');
    if ('filter' in sCtx) sCtx.filter = 'blur(2.5px)';
    sCtx.drawImage(canvas, 0, 0);

    const geometry = createCubeSphere(2200, this.isMobile ? 56 : 72);
    this.grayMaterial = new Cesium.Material({
      fabric: {
        uniforms: {
          u_grayMaskTex: soft,
          u_alpha: 1.0,
        },
        source: GRAY_ZONES_SHADER,
      },
      translucent: true,
    });

    this.grayPrimitive = this.viewer.scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({ geometry }),
        appearance: new Cesium.MaterialAppearance({
          material: this.grayMaterial,
          materialSupport: Cesium.MaterialAppearance.MaterialSupport.TEXTURED,
          flat: false,
          faceForward: false,
          closed: false,
          translucent: true,
          renderState: {
            depthTest: { enabled: false },
            depthMask: false,
            cull: { enabled: true, face: Cesium.CullFace.BACK },
          },
        }),
        modelMatrix: Cesium.Matrix4.clone(Cesium.Matrix4.IDENTITY),
        allowPicking: false,
        asynchronous: false,
        releaseGeometryInstances: true,
        show: this.grayZonesEnabled,
      })
    );

    this.world?.addExtraHeightExclusions?.([this.grayPrimitive]);
  }

  update() {
    if (this.world.mode === 'demo') return;

    const camCarto = this.viewer.camera.positionCartographic;
    const camAltM = camCarto ? camCarto.height : 5.0;

    // 1. Night City Lights — eagerly preload once ascending > 3 km; shine crisply above 6 km!
    if (camAltM > 3000) {
      this._ensureNightLightsShell();
    }

    if (this.nightPrimitive && this.nightMaterial) {
      const t = Cesium.Math.clamp((camAltM - 6000) / 16000, 0, 1);
      const alpha = t * t * (3 - 2 * t);
      const showNight = alpha > 0.008;
      this.nightPrimitive.show = showNight;

      if (showNight) {
        // Dynamically stream ultra-detailed NASA Black Marble VIIRS tiles (Z4..Z8 up to 500 m/px) for the viewed region!
        this._maybeUpdateNightDetailPatch(camAltM);

        // Stay cleanly above coarse orbital terrain & global water shell, below clouds
        const liftT = Cesium.Math.clamp((camAltM - 12000) / 680000, 0, 1);
        const radialScale = 1.0 + liftT * 0.0084;
        Cesium.Matrix4.fromUniformScale(radialScale, this.nightPrimitive.modelMatrix);

        const sf = this.world?.sunFixedDir || { x: 1, y: 0, z: 0 };
        const nu = this.nightMaterial.uniforms;
        nu.u_alpha = alpha;
        nu.u_sunX = sf.x;
        nu.u_sunY = sf.y;
        nu.u_sunZ = sf.z;
      }
    }

    // 2. Gray Zones 50% transparent overlay over 2D-satellite-only regions
    if (this.grayPrimitive && this.grayMaterial) {
      const showGray = this.grayZonesEnabled && camAltM > 450;
      this.grayPrimitive.show = showGray;
      if (showGray) {
        const liftT = Cesium.Math.clamp((camAltM - 20000) / 680000, 0, 1);
        const radialScale = 1.0 + liftT * 0.0088;
        Cesium.Matrix4.fromUniformScale(radialScale, this.grayPrimitive.modelMatrix);
        const fade = Cesium.Math.clamp((camAltM - 450) / 2500, 0, 1);
        this.grayMaterial.uniforms.u_alpha = fade;
      }
    }
  }
}
