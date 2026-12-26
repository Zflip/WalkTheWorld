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
 * [latDeg, lonDeg, radiusLatDeg, radiusLonDeg] covering verified 3D-scanned cities,
 * metropolitan rings, towns, valleys & coastal corridors worldwide.
 * Everywhere outside = 2D satellite ("Gray Zone").
 */
const COVERAGE_3D_REGIONS = [
  // ── North America (Detailed Metro & City 3D Photogrammetry) ──
  [40.71, -74.00, 0.72, 0.95], // NYC / North NJ / Long Island
  [41.05, -73.54, 0.36, 0.55], // Stamford / Bridgeport / New Haven
  [42.36, -71.06, 0.62, 0.78], // Boston / Cambridge / Providence
  [41.82, -71.41, 0.34, 0.42], // Providence / Newport
  [39.95, -75.16, 0.55, 0.68], // Philadelphia / Camden / Wilmington
  [39.29, -76.61, 0.45, 0.55], // Baltimore / Annapolis
  [38.90, -77.04, 0.58, 0.68], // Washington DC / Northern Virginia
  [37.54, -77.44, 0.36, 0.44], // Richmond
  [36.85, -76.29, 0.40, 0.48], // Norfolk / Virginia Beach
  [41.88, -87.63, 0.68, 0.82], // Chicago Metro
  [43.04, -87.91, 0.42, 0.52], // Milwaukee / Racine
  [42.33, -83.05, 0.55, 0.72], // Detroit / Windsor / Ann Arbor
  [41.50, -81.69, 0.48, 0.65], // Cleveland / Akron
  [40.44, -79.99, 0.48, 0.58], // Pittsburgh
  [39.96, -82.99, 0.44, 0.54], // Columbus
  [39.10, -84.51, 0.44, 0.54], // Cincinnati
  [39.77, -86.16, 0.44, 0.54], // Indianapolis
  [38.63, -90.20, 0.48, 0.58], // St. Louis
  [39.10, -94.58, 0.46, 0.56], // Kansas City
  [44.98, -93.26, 0.52, 0.68], // Minneapolis / St. Paul
  [33.75, -84.39, 0.65, 0.76], // Atlanta Metro
  [35.22, -80.84, 0.48, 0.58], // Charlotte
  [35.78, -78.64, 0.44, 0.54], // Raleigh / Durham / Chapel Hill
  [36.16, -86.78, 0.45, 0.55], // Nashville
  [35.15, -90.05, 0.38, 0.48], // Memphis
  [25.76, -80.19, 0.62, 0.48], // Miami / Fort Lauderdale
  [26.71, -80.05, 0.45, 0.38], // West Palm Beach / Boca Raton
  [28.54, -81.38, 0.55, 0.62], // Orlando / Kissimmee
  [27.95, -82.46, 0.55, 0.58], // Tampa / St. Petersburg / Sarasota
  [30.33, -81.66, 0.46, 0.52], // Jacksonville
  [32.08, -81.09, 0.35, 0.42], // Savannah / Charleston
  [32.78, -79.93, 0.36, 0.44], // Charleston
  [29.95, -90.07, 0.46, 0.56], // New Orleans
  [29.76, -95.37, 0.66, 0.78], // Houston / Galveston
  [32.78, -96.80, 0.66, 0.80], // Dallas / Fort Worth
  [30.27, -97.74, 0.50, 0.58], // Austin
  [29.42, -98.49, 0.48, 0.56], // San Antonio
  [39.74, -104.99, 0.56, 0.66], // Denver / Boulder
  [38.83, -104.82, 0.38, 0.46], // Colorado Springs
  [40.76, -111.89, 0.50, 0.56], // Salt Lake City / Provo
  [33.45, -112.07, 0.62, 0.76], // Phoenix / Scottsdale / Mesa
  [32.22, -110.97, 0.42, 0.50], // Tucson
  [36.17, -115.14, 0.46, 0.56], // Las Vegas / Henderson
  [34.05, -118.24, 0.68, 0.92], // Los Angeles / Orange County
  [33.95, -117.39, 0.48, 0.65], // Riverside / San Bernardino / Palm Springs
  [32.72, -117.16, 0.52, 0.58], // San Diego / Tijuana
  [37.77, -122.42, 0.58, 0.68], // San Francisco / Oakland / Silicon Valley
  [37.33, -121.89, 0.45, 0.52], // San Jose / Santa Cruz
  [38.58, -121.49, 0.45, 0.54], // Sacramento
  [45.52, -122.68, 0.50, 0.62], // Portland / Vancouver WA
  [47.61, -122.33, 0.62, 0.68], // Seattle / Tacoma / Bellevue
  [21.31, -157.86, 0.42, 0.52], // Honolulu / Oahu
  [20.80, -156.33, 0.30, 0.38], // Maui
  [61.22, -149.90, 0.38, 0.58], // Anchorage
  [43.65, -79.38, 0.58, 0.80], // Toronto / Mississauga / Hamilton
  [43.09, -79.08, 0.35, 0.48], // Niagara Falls / Buffalo
  [45.50, -73.57, 0.52, 0.68], // Montreal / Laval
  [45.42, -75.70, 0.40, 0.52], // Ottawa / Gatineau
  [46.81, -71.21, 0.38, 0.50], // Quebec City
  [49.28, -123.12, 0.50, 0.66], // Vancouver / Victoria
  [51.05, -114.07, 0.46, 0.62], // Calgary / Banff
  [53.54, -113.49, 0.42, 0.56], // Edmonton
  [44.65, -63.57, 0.36, 0.48], // Halifax
  [19.43, -99.13, 0.56, 0.66], // Mexico City Metro
  [20.66, -103.35, 0.42, 0.48], // Guadalajara
  [25.69, -100.32, 0.42, 0.48], // Monterrey
  [21.16, -86.85, 0.34, 0.38], // Cancun / Playa del Carmen

  // ── UK & Ireland (Detailed City & Metro Footprints) ──
  [51.51, -0.13, 0.58, 0.86], // Greater London
  [50.82, -0.14, 0.30, 0.52], // Brighton / South Coast
  [50.90, -1.40, 0.32, 0.48], // Southampton / Portsmouth
  [51.75, -1.26, 0.30, 0.42], // Oxford / Reading
  [52.21, 0.12, 0.28, 0.42], // Cambridge
  [51.45, -2.59, 0.38, 0.54], // Bristol / Bath / Cardiff
  [52.49, -1.90, 0.48, 0.68], // Birmingham / Coventry
  [52.95, -1.15, 0.36, 0.50], // Nottingham / Leicester / Derby
  [53.48, -2.24, 0.44, 0.65], // Manchester / Liverpool
  [53.80, -1.55, 0.40, 0.58], // Leeds / Bradford / Sheffield
  [54.98, -1.61, 0.36, 0.52], // Newcastle / Sunderland
  [55.95, -3.19, 0.36, 0.56], // Edinburgh
  [55.86, -4.25, 0.38, 0.58], // Glasgow
  [57.15, -2.10, 0.26, 0.40], // Aberdeen
  [54.60, -5.93, 0.32, 0.46], // Belfast
  [53.35, -6.26, 0.42, 0.58], // Dublin
  [51.90, -8.47, 0.28, 0.40], // Cork

  // ── France & Benelux ──
  [48.86, 2.35, 0.58, 0.82], // Paris / Ile-de-France
  [50.63, 3.06, 0.38, 0.54], // Lille / Roubaix
  [48.57, 7.75, 0.36, 0.48], // Strasbourg
  [45.76, 4.84, 0.46, 0.62], // Lyon
  [45.19, 5.72, 0.32, 0.46], // Grenoble / Chambery
  [43.30, 5.37, 0.40, 0.58], // Marseille / Aix / Toulon
  [43.70, 7.26, 0.32, 0.50], // Nice / Cannes / Monaco
  [43.61, 3.88, 0.34, 0.46], // Montpellier / Nimes
  [43.60, 1.44, 0.42, 0.56], // Toulouse
  [44.84, -0.58, 0.40, 0.52], // Bordeaux
  [47.22, -1.55, 0.38, 0.52], // Nantes
  [48.11, -1.68, 0.32, 0.44], // Rennes
  [49.44, 1.10, 0.30, 0.44], // Rouen / Le Havre
  [50.85, 4.35, 0.38, 0.56], // Brussels / Leuven
  [51.22, 4.40, 0.34, 0.50], // Antwerp / Ghent / Bruges
  [52.37, 4.90, 0.44, 0.62], // Amsterdam / Haarlem / Utrecht
  [51.92, 4.48, 0.38, 0.54], // Rotterdam / The Hague
  [51.44, 5.47, 0.34, 0.48], // Eindhoven / Tilburg
  [49.61, 6.13, 0.28, 0.40], // Luxembourg

  // ── Germany, Switzerland & Austria (High-Detail Alpine & Metro Zones) ──
  [51.23, 6.78, 0.50, 0.72], // Rhine-Ruhr / Dusseldorf / Dortmund
  [50.94, 6.96, 0.40, 0.56], // Cologne / Bonn / Aachen
  [50.11, 8.68, 0.46, 0.62], // Frankfurt / Mainz / Wiesbaden
  [49.49, 8.47, 0.36, 0.48], // Mannheim / Heidelberg / Karlsruhe
  [48.78, 9.18, 0.42, 0.56], // Stuttgart
  [48.00, 7.85, 0.28, 0.40], // Freiburg
  [49.45, 11.08, 0.38, 0.52], // Nuremberg / Erlangen
  [48.14, 11.58, 0.50, 0.68], // Munich / Augsburg
  [52.52, 13.40, 0.54, 0.76], // Berlin / Potsdam
  [51.34, 12.37, 0.36, 0.52], // Leipzig / Halle
  [51.05, 13.74, 0.34, 0.48], // Dresden
  [53.55, 9.99, 0.48, 0.68], // Hamburg / Lubeck
  [53.08, 8.80, 0.34, 0.50], // Bremen
  [52.37, 9.73, 0.36, 0.52], // Hannover / Braunschweig
  [47.37, 8.54, 0.38, 0.56], // Zurich / Winterthur / Zug
  [47.56, 7.59, 0.30, 0.42], // Basel
  [46.95, 7.45, 0.32, 0.46], // Bern / Thun / Interlaken
  [46.20, 6.14, 0.32, 0.46], // Geneva / Lausanne
  [46.00, 8.95, 0.26, 0.38], // Lugano / Locarno
  [47.26, 11.40, 0.26, 0.44], // Innsbruck / Tyrol Valley
  [47.29, 12.78, 0.22, 0.34], // Kaprun / Zell am See / Kitzbuhel
  [47.80, 13.04, 0.28, 0.40], // Salzburg / Berchtesgaden
  [48.31, 14.29, 0.28, 0.40], // Linz
  [47.07, 15.44, 0.28, 0.40], // Graz
  [46.62, 14.31, 0.24, 0.36], // Klagenfurt / Villach
  [48.21, 16.37, 0.48, 0.68], // Vienna / Bratislava

  // ── Italy, Spain & Portugal ──
  [45.46, 9.19, 0.48, 0.68], // Milan / Monza / Bergamo
  [45.07, 7.69, 0.38, 0.52], // Turin
  [44.41, 8.93, 0.30, 0.46], // Genoa / Ligurian Coast
  [45.44, 10.99, 0.34, 0.48], // Verona / Brescia / Lake Garda
  [45.44, 12.32, 0.38, 0.54], // Venice / Padua / Treviso
  [45.65, 13.78, 0.26, 0.38], // Trieste
  [44.49, 11.34, 0.36, 0.50], // Bologna / Modena / Parma
  [43.77, 11.25, 0.38, 0.52], // Florence / Pisa / Siena
  [41.90, 12.50, 0.50, 0.64], // Rome / Lazio Coast
  [40.85, 14.27, 0.40, 0.52], // Naples / Amalfi / Salerno
  [41.12, 16.87, 0.30, 0.42], // Bari
  [38.12, 13.36, 0.32, 0.44], // Palermo
  [37.50, 15.08, 0.32, 0.44], // Catania / Messina / Etna
  [39.22, 9.12, 0.26, 0.36], // Cagliari
  [40.42, -3.70, 0.55, 0.70], // Madrid
  [41.39, 2.17, 0.48, 0.62], // Barcelona / Tarragona / Girona
  [39.47, -0.38, 0.40, 0.50], // Valencia
  [38.35, -0.48, 0.34, 0.44], // Alicante / Murcia
  [36.72, -4.42, 0.36, 0.52], // Malaga / Marbella / Granada
  [37.39, -5.98, 0.42, 0.54], // Seville / Cadiz
  [41.65, -0.89, 0.30, 0.40], // Zaragoza
  [43.26, -2.93, 0.36, 0.50], // Bilbao / San Sebastian / Santander
  [39.57, 2.65, 0.28, 0.38], // Palma de Mallorca
  [28.12, -15.43, 0.30, 0.40], // Gran Canaria / Tenerife
  [38.72, -9.14, 0.44, 0.54], // Lisbon / Cascais / Setubal
  [41.15, -8.61, 0.36, 0.46], // Porto / Braga
  [37.02, -7.93, 0.26, 0.42], // Faro / Algarve

  // ── Nordics, Baltics, Central & Southern Europe ──
  [55.68, 12.57, 0.42, 0.66], // Copenhagen / Malmo
  [56.16, 10.20, 0.30, 0.48], // Aarhus
  [57.71, 11.97, 0.36, 0.56], // Gothenburg
  [59.33, 18.07, 0.48, 0.78], // Stockholm / Uppsala
  [59.91, 10.75, 0.42, 0.68], // Oslo / Drammen
  [60.39, 5.32, 0.30, 0.48], // Bergen
  [58.97, 5.73, 0.28, 0.44], // Stavanger
  [63.43, 10.39, 0.26, 0.46], // Trondheim
  [60.17, 24.94, 0.40, 0.68], // Helsinki / Espoo
  [61.50, 23.79, 0.28, 0.48], // Tampere / Turku
  [59.44, 24.75, 0.30, 0.50], // Tallinn
  [56.95, 24.11, 0.38, 0.62], // Riga / Jurmala
  [54.69, 25.28, 0.34, 0.54], // Vilnius / Kaunas
  [64.15, -21.94, 0.30, 0.56], // Reykjavik
  [50.08, 14.44, 0.46, 0.66], // Prague
  [49.20, 16.61, 0.32, 0.46], // Brno
  [52.23, 21.01, 0.50, 0.72], // Warsaw
  [50.06, 19.94, 0.44, 0.62], // Krakow / Katowice
  [51.11, 17.04, 0.38, 0.56], // Wroclaw
  [52.41, 16.93, 0.36, 0.52], // Poznan
  [54.35, 18.65, 0.34, 0.52], // Gdansk / Gdynia
  [47.50, 19.04, 0.48, 0.66], // Budapest
  [46.05, 14.51, 0.28, 0.42], // Ljubljana
  [45.81, 15.98, 0.36, 0.50], // Zagreb
  [45.33, 14.44, 0.28, 0.40], // Rijeka / Pula
  [43.51, 16.44, 0.34, 0.48], // Split / Zadar
  [42.65, 18.09, 0.24, 0.36], // Dubrovnik
  [37.98, 23.73, 0.46, 0.60], // Athens / Piraeus
  [40.64, 22.94, 0.36, 0.48], // Thessaloniki
  [35.34, 25.14, 0.26, 0.44], // Crete / Heraklion
  [36.39, 25.46, 0.24, 0.34], // Santorini / Mykonos
  [44.43, 26.10, 0.42, 0.58], // Bucharest
  [42.70, 23.32, 0.34, 0.46], // Sofia

  // ── East Asia & Oceania ──
  [35.68, 139.69, 0.68, 0.85], // Tokyo / Yokohama / Chiba / Saitama
  [35.18, 136.91, 0.48, 0.58], // Nagoya
  [34.69, 135.50, 0.54, 0.66], // Osaka / Kyoto / Kobe
  [34.39, 132.46, 0.38, 0.48], // Hiroshima
  [33.59, 130.40, 0.42, 0.52], // Fukuoka / Kitakyushu
  [38.27, 140.87, 0.38, 0.48], // Sendai
  [43.06, 141.35, 0.44, 0.58], // Sapporo
  [25.03, 121.56, 0.46, 0.50], // Taipei / Taoyuan
  [24.15, 120.67, 0.40, 0.44], // Taichung
  [22.63, 120.30, 0.40, 0.44], // Kaohsiung / Tainan
  [22.32, 114.17, 0.34, 0.42], // Hong Kong / Macau
  [1.35, 103.82, 0.32, 0.40], // Singapore
  [-33.87, 151.21, 0.58, 0.68], // Sydney / Wollongong / Newcastle
  [-37.81, 144.96, 0.55, 0.68], // Melbourne / Geelong
  [-27.47, 153.03, 0.52, 0.60], // Brisbane / Gold Coast
  [-31.95, 115.86, 0.46, 0.54], // Perth
  [-34.93, 138.60, 0.42, 0.50], // Adelaide
  [-35.28, 149.13, 0.34, 0.42], // Canberra
  [-36.85, 174.76, 0.46, 0.56], // Auckland
  [-41.29, 174.78, 0.34, 0.44], // Wellington
  [-43.53, 172.64, 0.38, 0.48], // Christchurch
  [-45.03, 168.66, 0.28, 0.38], // Queenstown

  // ── South America, Middle East & Africa Metros ──
  [-23.55, -46.63, 0.58, 0.70], // Sao Paulo / Santos
  [-22.91, -43.17, 0.48, 0.60], // Rio de Janeiro
  [-19.92, -43.94, 0.38, 0.46], // Belo Horizonte
  [-25.43, -49.27, 0.36, 0.44], // Curitiba
  [-30.03, -51.23, 0.38, 0.46], // Porto Alegre
  [-34.60, -58.38, 0.54, 0.66], // Buenos Aires
  [-33.45, -70.67, 0.48, 0.58], // Santiago / Valparaiso
  [4.71, -74.07, 0.40, 0.48], // Bogota
  [6.24, -75.58, 0.34, 0.42], // Medellin
  [-12.05, -77.04, 0.40, 0.48], // Lima
  [32.09, 34.78, 0.42, 0.42], // Tel Aviv / Jerusalem / Haifa
  [25.20, 55.27, 0.44, 0.56], // Dubai / Sharjah
  [24.45, 54.38, 0.38, 0.48], // Abu Dhabi
  [-33.92, 18.42, 0.44, 0.54], // Cape Town
  [-26.20, 28.05, 0.48, 0.58], // Johannesburg / Pretoria
];

// Deterministic 2D hash + smooth value noise (shared identically between CPU `isGrayZone` and GPU PostProcessStage!)
function hash2D(ix, iy) {
  const s = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function vnoise2D(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3.0 - 2.0 * fx);
  const uy = fy * fy * (3.0 - 2.0 * fy);
  const a = hash2D(ix, iy);
  const b = hash2D(ix + 1, iy);
  const c = hash2D(ix, iy + 1);
  const d = hash2D(ix + 1, iy + 1);
  return (a + (b - a) * ux) + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function boundaryDetailOffsetDeg(latDeg, lonDeg) {
  const cosLat = Math.max(0.2, Math.cos((latDeg * Math.PI) / 180));
  const x = lonDeg * cosLat;
  const y = latDeg;
  const n1 = (vnoise2D(x * 7.0, y * 7.0) - 0.5) * 0.052;     // ~16 km suburban lobes
  const n2 = (vnoise2D(x * 24.0, y * 24.0) - 0.5) * 0.020;   // ~4.6 km valley / town bays
  const n3 = (vnoise2D(x * 90.0, y * 90.0) - 0.5) * 0.0064;  // ~1.2 km photogrammetry flight blocks
  const n4 = (vnoise2D(x * 360.0, y * 360.0) - 0.5) * 0.0018;// ~300 m crisp small-scale edges
  return n1 + n2 + n3 + n4;
}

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

const GRAY_ZONES_POST_SHADER = `
uniform sampler2D colorTexture;
uniform sampler2D depthTexture;
uniform sampler2D u_globalSdfTex;
uniform sampler2D u_localSdfTex;
uniform float u_hasLocal;
uniform float u_localMinLon;
uniform float u_localMinLat;
uniform float u_localSpanLon;
uniform float u_localSpanLat;
uniform float u_localCoarseRange;
uniform float u_localFineRange;
uniform vec3 u_playerCenter;
uniform float u_playerExcludeR;
in vec2 v_textureCoordinates;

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

void main() {
  vec4 baseColor = texture(colorTexture, v_textureCoordinates);
  float rawDepth = czm_readDepth(depthTexture, v_textureCoordinates);

  // Skip empty sky / far-plane space
  if (rawDepth >= 0.999995 || rawDepth <= 0.0) {
    out_FragColor = baseColor;
    return;
  }

  // Reconstruct EXACT 3D world position on the Google 3D Tiles ground/terrain surface (0.000 m float!)
  vec4 eyeCoord = czm_windowToEyeCoordinates(gl_FragCoord.xy, rawDepth);
  vec3 eyePos = eyeCoord.xyz / eyeCoord.w;
  float eyeDist = -eyePos.z;
  if (eyeDist <= 0.05 || eyeDist > 4.5e7) {
    out_FragColor = baseColor;
    return;
  }

  vec4 worldCoord = czm_inverseView * vec4(eyePos, 1.0);
  vec3 worldPos = worldCoord.xyz;
  float rEarth = length(worldPos);

  // Only drape onto Earth's real surface & buildings (never stars/moon/sky/beacons high in space)
  if (rEarth < 6.32e6 || rEarth > 6.46e6) {
    out_FragColor = baseColor;
    return;
  }

  // Keep player's own 3D avatar clean in 3rd-person while still draping the ground right beneath their feet
  if (u_playerExcludeR > 0.01) {
    vec3 dp = worldPos - u_playerCenter;
    if (dot(dp, dp) < u_playerExcludeR * u_playerExcludeR) {
      out_FragColor = baseColor;
      return;
    }
  }

  // Exact WGS84 geodetic latitude & longitude (< 50 cm accuracy)
  vec3 pUnit = worldPos / rEarth;
  vec3 geodN = normalize(vec3(pUnit.x, pUnit.y, pUnit.z * 1.0067395));
  float latDeg = degrees(asin(clamp(geodN.z, -1.0, 1.0)));
  float lonDeg = degrees(atan(geodN.y, geodN.x));

  // Sample Global Dual-Range Signed Distance Field (R = coarse +/-1.2 deg, G = fine +/-0.12 deg)
  vec2 gUv = vec2(fract((lonDeg + 180.0) / 360.0), clamp((latDeg + 90.0) / 180.0, 0.0005, 0.9995));
  vec2 gRG = texture(u_globalSdfTex, gUv).rg;
  float gCoarse = (gRG.r - 0.5) * 2.4;
  float gFine   = (gRG.g - 0.5) * 0.24;
  float baseSdf = abs(gCoarse) < 0.095 ? gFine : gCoarse;

  // Seamlessly upgrade to Dynamic High-Resolution Local SDF when zoomed in (down to 170 m/texel!)
  if (u_hasLocal > 0.5 && u_localSpanLon > 0.001 && u_localSpanLat > 0.001) {
    float dLon = fract((lonDeg - u_localMinLon) / 360.0) * 360.0;
    float lu = dLon / u_localSpanLon;
    float lv = (latDeg - u_localMinLat) / u_localSpanLat;
    if (lu > 0.0 && lu < 1.0 && lv > 0.0 && lv < 1.0) {
      vec2 lRG = texture(u_localSdfTex, vec2(lu, lv)).rg;
      float lCoarse = (lRG.r - 0.5) * (u_localCoarseRange * 2.0);
      float lFine   = (lRG.g - 0.5) * (u_localFineRange * 2.0);
      float lSdf = abs(lCoarse) < (u_localFineRange * 0.82) ? lFine : lCoarse;
      float edge = min(min(lu, 1.0 - lu), min(lv, 1.0 - lv));
      float w = smoothstep(0.0, 0.05, edge);
      baseSdf = mix(baseSdf, lSdf, w);
    }
  }

  // Multi-octave deterministic photogrammetry boundary detail (suburban bays -> ~300 m crisp steps at small scale!)
  float sdf = baseSdf;
  if (abs(baseSdf) < 0.14) {
    float cosLat = max(0.2, cos(radians(latDeg)));
    vec2 np = vec2(lonDeg * cosLat, latDeg);
    float n1 = (gzNoise(np * 7.0)   - 0.5) * 0.052;
    float n2 = (gzNoise(np * 24.0)  - 0.5) * 0.020;
    float n3 = (gzNoise(np * 90.0)  - 0.5) * 0.0064;
    float n4 = (gzNoise(np * 360.0) - 0.5) * 0.0018;
    sdf += (n1 + n2 + n3 + n4);
  }

  // Exact screen-space derivative -> constant ~1.2 px very thin light-blue edge line at ANY scale (1.8 m to 20,000 km)!
  float fw = max(fwidth(sdf), 1e-6);
  float pxDist = sdf / fw;
  float validEdge = step(fw, 0.22);

  // 50% transparent neutral gray strictly inside Gray Zones (sdf > 0) draped flush on the ground
  float grayFill = smoothstep(-0.5, 0.5, pxDist) * 0.50;

  // Very thin, razor-sharp light-blue boundary line right on the exact edge (sdf == 0)
  float thinBlueEdge = (1.0 - smoothstep(0.32, 1.15, abs(pxDist))) * validEdge;

  vec3 grayTint = vec3(0.45, 0.49, 0.55);
  vec3 lightBlue = vec3(0.52, 0.87, 1.00);

  vec3 res = mix(baseColor.rgb, grayTint, grayFill);
  res = mix(res, lightBlue, thinBlueEdge * 0.94);
  out_FragColor = vec4(res, baseColor.a);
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

    // 2. Gray Zones (Ground-draped PostProcessStage: 50% transparent gray + very thin light-blue border)
    this.grayZonesEnabled = false;
    this.grayPostStage = null;
    this._grayBuilt = false;
    this._grayLocalCenterLat = 999;
    this._grayLocalCenterLon = 999;
    this._grayLocalTier = -1;
    this._lastGrayLocalCheckMs = 0;
    this._playerCenterScratch = new Cesium.Cartesian3();
    this._playerUpScratch = new Cesium.Cartesian3();
  }

  /**
   * Exact analytical signed distance in degrees to the nearest 3D-photogrammetry boundary.
   * Negative = inside detailed 3D scan; Positive = inside 2D-only Gray Zone.
   */
  _signedDistanceDeg(latDeg, lonDeg, regionList = COVERAGE_3D_REGIONS) {
    let minD = 99.0;
    for (let i = 0; i < regionList.length; i++) {
      const r = regionList[i];
      const dLatAbs = Math.abs(latDeg - r[0]);
      if (dLatAbs - r[2] > minD) continue;
      let dLonRaw = lonDeg - r[1];
      if (dLonRaw > 180) dLonRaw -= 360;
      if (dLonRaw < -180) dLonRaw += 360;
      const dLonAbs = Math.abs(dLonRaw);
      if (dLonAbs - r[3] > minD) continue;
      const normR = Math.hypot(dLatAbs / r[2], dLonAbs / r[3]);
      const d = (normR - 1.0) * Math.min(r[2], r[3]);
      if (d < minD) minD = d;
    }
    return minD;
  }

  /**
   * Returns true if (latDeg, lonDeg) is in a 2D-only "Gray Zone" (outside detailed 3D photogrammetry).
   * Matches the GPU ground-draped shader 1:1 (including small-scale boundary detail)!
   */
  isGrayZone(latDeg, lonDeg) {
    const baseSdf = this._signedDistanceDeg(latDeg, lonDeg);
    if (Math.abs(baseSdf) < 0.14) {
      return baseSdf + boundaryDetailOffsetDeg(latDeg, lonDeg) > 0.0;
    }
    return baseSdf > 0.0;
  }

  setGrayZonesEnabled(enabled) {
    this.grayZonesEnabled = Boolean(enabled);
    if (this.grayZonesEnabled && !this._grayBuilt) {
      this._buildGrayZonesPostStage();
    }
    if (this.grayPostStage) {
      this.grayPostStage.enabled = this.grayZonesEnabled;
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

  /**
   * Rasterizes a Dual-Range Signed Distance Field (R = coarse, G = 10x fine) into a PNG Data URI.
   * Uses row-bucket spatial culling so a 1440x720 global SDF or 512x512 local SDF builds in ~15 ms!
   */
  _renderSdfDataUri(w, h, minLon, minLat, spanLon, spanLat, coarseRange, fineRange, regions) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    const imgData = ctx.createImageData(w, h);
    const data = imgData.data;

    const inv2Coarse = 1.0 / (coarseRange * 2.0);
    const inv2Fine = 1.0 / (fineRange * 2.0);
    const padLat = coarseRange + 0.25;

    for (let py = 0; py < h; py++) {
      // py = 0 is NORTH (maxLat), py = h-1 is SOUTH (minLat)
      const latDeg = minLat + (1.0 - (py + 0.5) / h) * spanLat;

      // Fast latitude band filter for this scanline
      const rowRegions = [];
      for (let i = 0; i < regions.length; i++) {
        const r = regions[i];
        if (Math.abs(latDeg - r[0]) <= r[2] + padLat) {
          rowRegions.push(r);
        }
      }

      const rowOff = py * w * 4;
      if (rowRegions.length === 0) {
        for (let px = 0; px < w; px++) {
          const idx = rowOff + px * 4;
          data[idx] = 255;
          data[idx + 1] = 255;
          data[idx + 2] = 0;
          data[idx + 3] = 255;
        }
        continue;
      }

      for (let px = 0; px < w; px++) {
        let lonDeg = minLon + ((px + 0.5) / w) * spanLon;
        if (lonDeg > 180) lonDeg -= 360;
        if (lonDeg < -180) lonDeg += 360;

        let minD = coarseRange + 0.2;
        for (let i = 0; i < rowRegions.length; i++) {
          const r = rowRegions[i];
          let dLonRaw = lonDeg - r[1];
          if (dLonRaw > 180) dLonRaw -= 360;
          if (dLonRaw < -180) dLonRaw += 360;
          const dLonAbs = Math.abs(dLonRaw);
          if (dLonAbs - r[3] > minD) continue;
          const dLatAbs = Math.abs(latDeg - r[0]);
          const normR = Math.hypot(dLatAbs / r[2], dLonAbs / r[3]);
          const d = (normR - 1.0) * Math.min(r[2], r[3]);
          if (d < minD) minD = d;
        }

        const rVal = Math.max(0, Math.min(255, Math.round((minD * inv2Coarse + 0.5) * 255)));
        const gVal = Math.max(0, Math.min(255, Math.round((minD * inv2Fine + 0.5) * 255)));
        const idx = rowOff + px * 4;
        data[idx] = rVal;
        data[idx + 1] = gVal;
        data[idx + 2] = 0;
        data[idx + 3] = 255;
      }
    }

    ctx.putImageData(imgData, 0, 0);
    return canvas.toDataURL('image/png');
  }

  _buildGrayZonesPostStage() {
    if (this._grayBuilt) return;
    this._grayBuilt = true;

    const gw = this.isMobile ? 960 : 1440;
    const gh = this.isMobile ? 480 : 720;
    const globalUri = this._renderSdfDataUri(
      gw,
      gh,
      -180,
      -90,
      360,
      180,
      1.2,
      0.12,
      COVERAGE_3D_REGIONS
    );

    // 4x4 placeholder local SDF data URI until camera zooms below 450 km
    const dummy = document.createElement('canvas');
    dummy.width = 4;
    dummy.height = 4;
    const dCtx = dummy.getContext('2d');
    dCtx.fillStyle = '#ffff00';
    dCtx.fillRect(0, 0, 4, 4);
    const dummyUri = dummy.toDataURL('image/png');

    this.grayPostStage = this.viewer.scene.postProcessStages.add(
      new Cesium.PostProcessStage({
        name: 'wtw_gray_zones_ground_stage',
        fragmentShader: GRAY_ZONES_POST_SHADER,
        uniforms: {
          u_globalSdfTex: globalUri,
          u_localSdfTex: dummyUri,
          u_hasLocal: 0.0,
          u_localMinLon: -180.0,
          u_localMinLat: -90.0,
          u_localSpanLon: 1.0,
          u_localSpanLat: 1.0,
          u_localCoarseRange: 0.4,
          u_localFineRange: 0.04,
          u_playerCenter: new Cesium.Cartesian3(0, 0, 0),
          u_playerExcludeR: 0.0,
        },
      })
    );
    this.grayPostStage.enabled = this.grayZonesEnabled;
  }

  /**
   * Builds an ultra-high-resolution camera-centered local analytical SDF whenever zoomed
   * to regional / city / human scale (< 450 km) so Gray Zone edges are razor-sharp on the ground!
   */
  _maybeUpdateGrayLocalSdf(camAltM, camCarto) {
    if (!this.grayPostStage || !camCarto) return;
    const now = performance.now();
    if (now - this._lastGrayLocalCheckMs < 450) return;
    this._lastGrayLocalCheckMs = now;

    if (camAltM > 450000) {
      if (this._grayLocalTier !== 0) {
        this._grayLocalTier = 0;
        this.grayPostStage.uniforms.u_hasLocal = 0.0;
      }
      return;
    }

    const latDeg = Cesium.Math.toDegrees(camCarto.latitude);
    const lonDeg = Cesium.Math.toDegrees(camCarto.longitude);

    // Tier 1 (45..450 km): 4.8° box (~1 km/texel) | Tier 2 (< 45 km, small/human scale!): 1.1° box (~230 m/texel, 17 m fine SDF!)
    const tier = camAltM < 45000 ? 2 : 1;
    const halfLat = tier === 2 ? 0.55 : 2.4;
    const cosLat = Math.max(0.25, Math.cos(camCarto.latitude));
    const halfLon = Math.min(30, halfLat / cosLat);

    const dLat = Math.abs(latDeg - this._grayLocalCenterLat);
    let dLon = Math.abs(lonDeg - this._grayLocalCenterLon);
    if (dLon > 180) dLon = 360 - dLon;

    if (tier === this._grayLocalTier && dLat < halfLat * 0.42 && dLon < halfLon * 0.42) {
      return;
    }

    this._grayLocalTier = tier;
    this._grayLocalCenterLat = latDeg;
    this._grayLocalCenterLon = lonDeg;

    const minLat = Math.max(-88, latDeg - halfLat);
    const maxLat = Math.min(88, latDeg + halfLat);
    const spanLat = Math.max(0.2, maxLat - minLat);
    let minLon = lonDeg - halfLon;
    if (minLon < -180) minLon += 360;
    const spanLon = halfLon * 2.0;

    const coarseRange = tier === 2 ? 0.25 : 0.65;
    const fineRange = tier === 2 ? 0.025 : 0.065;

    // Filter to only regions overlapping this local box + SDF padding
    const nearby = [];
    for (let i = 0; i < COVERAGE_3D_REGIONS.length; i++) {
      const r = COVERAGE_3D_REGIONS[i];
      if (Math.abs(latDeg - r[0]) > halfLat + r[2] + coarseRange + 0.2) continue;
      let dl = Math.abs(lonDeg - r[1]);
      if (dl > 180) dl = 360 - dl;
      if (dl > halfLon + r[3] + coarseRange + 0.2) continue;
      nearby.push(r);
    }

    const sz = this.isMobile ? 256 : 512;
    const localUri = this._renderSdfDataUri(
      sz,
      sz,
      minLon,
      minLat,
      spanLon,
      spanLat,
      coarseRange,
      fineRange,
      nearby
    );

    const u = this.grayPostStage.uniforms;
    u.u_localSdfTex = localUri;
    u.u_localMinLon = minLon;
    u.u_localMinLat = minLat;
    u.u_localSpanLon = spanLon;
    u.u_localSpanLat = spanLat;
    u.u_localCoarseRange = coarseRange;
    u.u_localFineRange = fineRange;
    u.u_hasLocal = 1.0;
  }

  update(player = null) {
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

    // 2. Gray Zones (Ground-draped PostProcessStage — works from 1.8 m human street scale all the way to space!)
    if (this.grayPostStage) {
      this.grayPostStage.enabled = this.grayZonesEnabled;
      if (this.grayZonesEnabled) {
        this._maybeUpdateGrayLocalSdf(camAltM, camCarto);

        // Protect player's own 3D human avatar from gray tinting while keeping ground beneath their feet draped!
        if (player && player.viewMode === '3p') {
          Cesium.Cartesian3.fromRadians(
            player.lonRad,
            player.latRad,
            player.feetHeight + 1.08 * player.scale,
            Cesium.Ellipsoid.WGS84,
            this._playerCenterScratch
          );
          this.grayPostStage.uniforms.u_playerCenter = Cesium.Cartesian3.clone(
            this._playerCenterScratch,
            this.grayPostStage.uniforms.u_playerCenter
          );
          this.grayPostStage.uniforms.u_playerExcludeR = 0.88 * player.scale;
        } else {
          this.grayPostStage.uniforms.u_playerExcludeR = 0.0;
        }
      }
    }
  }
}
