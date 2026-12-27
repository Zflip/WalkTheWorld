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

const GLOBAL_WATER_MASK_URLS = [
  'https://cdn.jsdelivr.net/npm/three-globe/example/img/earth-water.png',
  'https://unpkg.com/three-globe/example/img/earth-water.png',
];

// Persistent + Shared Global Gray Zone Refined Chunk Grid (0.04 deg ≈ 4.45 km per chunk, 64x64 ≈ 69 m/cell!)
const GZ_CHUNK_DEG = 0.04;
const GZ_CHUNK_SZ = 64;
const GZ_CHUNK_CELLS = GZ_CHUNK_SZ * GZ_CHUNK_SZ;
const GZ_LOCAL_STORAGE_KEY = 'wtw_grayzone_chunks_v1';
const GZ_MAX_LOCAL_CHUNKS = 140;

// Ultra-compact RLE encoder/decoder for 64x64 chunk cells (0=unknown -> 'A', 1=3D -> 'B', 2=2D -> 'C')
function encodeGzChunkRle(cells) {
  let out = '';
  let i = 0;
  const n = cells.length;
  while (i < n) {
    const v = cells[i];
    let j = i + 1;
    while (j < n && cells[j] === v) j++;
    const ch = v === 1 ? 'B' : v === 2 ? 'C' : 'A';
    const cnt = j - i;
    out += cnt > 1 ? ch + cnt : ch;
    i = j;
  }
  return out;
}

function decodeGzChunkRle(str) {
  if (typeof str !== 'string' || !str) return null;
  const out = new Uint8Array(GZ_CHUNK_CELLS);
  let idx = 0;
  let i = 0;
  const len = str.length;
  while (i < len && idx < GZ_CHUNK_CELLS) {
    const ch = str.charCodeAt(i++);
    const val = ch === 66 ? 1 : ch === 67 ? 2 : ch === 65 ? 0 : -1; // 'B'=1, 'C'=2, 'A'=0
    if (val < 0) return null;
    let cnt = 0;
    while (i < len) {
      const d = str.charCodeAt(i) - 48;
      if (d < 0 || d > 9) break;
      cnt = cnt * 10 + d;
      i++;
    }
    if (cnt <= 0) cnt = 1;
    const end = Math.min(GZ_CHUNK_CELLS, idx + cnt);
    out.fill(val, idx, end);
    idx = end;
  }
  return out;
}

// Satellite/aerial 2D vendor copyrights that Google Photorealistic 3D Tiles attaches to 2D-only DEM tiles
const VENDOR_2D_REGEX = /landsat|copernicus|airbus|maxar|cnes|terrametrics|data sio|gebco|u\.s\. navy|nga|noaa|digitalglobe|vexcel|usgs|spot|bluesky|infoterra|getmapping|geocontent|aerowest|nearmap|sanborn|pictometry|ibge|inegi|kartverket|lantm|estonian land|lgia|ign\b|bkg\b|linz/i;

/**
 * Verified Google Photorealistic 3D Tiles Country & Macro-Region Envelopes:
 * [latDeg, lonDeg, radiusLatDeg, radiusLonDeg].
 * Inside these verified countries/regions, 500 m NASA Black Marble urban density
 * traces the EXACT real geographic silhouette of every 3D-scanned city & suburb!
 * Outside these regions (e.g. China, Russia, India, most of Africa, oceans) = strictly 2D Gray Zone.
 */
const COUNTRY_3D_ENVELOPES = [
  // North America (Contiguous US, Southern Canada, Central/North Mexico, Hawaii, Anchorage)
  [38.5, -96.5, 13.0, 28.5],  // Contiguous USA & Southern Canada
  [44.5, -75.0, 6.5, 13.0],   // US Northeast / Quebec / Ontario / Maritimes
  [49.5, -122.0, 4.5, 8.5],   // Pacific NW / BC / Alberta
  [21.0, -101.0, 6.0, 6.5],   // Central & Northern Mexico
  [21.1, -87.5, 1.8, 2.2],    // Yucatan / Cancun
  [21.3, -157.8, 2.2, 3.0],   // Hawaii
  [61.2, -149.9, 1.5, 2.5],   // Anchorage

  // Europe (Western, Central, Northern & Southern Google-3D Countries)
  [54.2, -2.5, 5.2, 6.8],     // UK & Ireland
  [46.8, 2.5, 5.4, 6.4],      // France
  [51.5, 5.0, 2.5, 3.2],      // Benelux (Netherlands, Belgium, Luxembourg)
  [51.2, 10.4, 4.2, 5.2],     // Germany
  [47.0, 11.2, 2.4, 5.8],     // Switzerland & Austria
  [42.2, 12.6, 5.4, 5.8],     // Italy (Alps to Sicily)
  [40.2, -3.8, 4.4, 6.8],     // Spain & Portugal
  [28.2, -15.8, 1.4, 2.6],    // Canary Islands
  [58.5, 14.5, 5.5, 10.5],    // Denmark, Norway, Sweden, Finland, Baltics
  [64.1, -21.9, 1.5, 3.0],    // Iceland
  [50.2, 17.5, 4.4, 6.8],     // Poland, Czechia, Slovakia, Hungary
  [44.5, 17.5, 3.2, 5.2],     // Slovenia, Croatia, Romania, Bulgaria
  [38.5, 23.5, 3.6, 4.4],     // Greece & Aegean Islands

  // East Asia & Oceania (Japan, Taiwan, HK, Singapore, Australia, New Zealand)
  [36.2, 137.8, 7.6, 8.2],    // Japan (Kyushu to Hokkaido)
  [23.7, 121.0, 2.0, 1.6],    // Taiwan
  [22.3, 114.2, 0.8, 1.0],    // Hong Kong / Macau
  [1.35, 103.8, 0.8, 1.0],    // Singapore
  [-32.5, 148.5, 8.5, 7.5],   // Eastern Australia (Brisbane, Sydney, Canberra, Melbourne, Adelaide)
  [-32.0, 115.9, 2.5, 2.5],   // Perth / Western Australia
  [-41.0, 172.5, 6.2, 5.5],   // New Zealand (North & South Islands)

  // South America, Middle East & South Africa verified 3D regions
  [-23.5, -45.5, 6.5, 5.5],   // SE/South Brazil (SP, Rio, BH, Curitiba, Porto Alegre)
  [-34.6, -58.4, 2.2, 2.5],   // Buenos Aires
  [-33.4, -70.7, 2.2, 1.8],   // Central Chile (Santiago / Valparaiso)
  [5.4, -74.8, 2.2, 2.0],     // Bogota / Medellin
  [-12.0, -77.0, 1.5, 1.5],   // Lima
  [32.0, 34.9, 1.6, 1.3],     // Israel
  [24.9, 55.0, 1.4, 1.8],     // UAE (Dubai / Abu Dhabi)
  [-33.9, 18.6, 1.5, 1.8],    // Cape Town
  [-26.0, 28.1, 1.6, 1.8],    // Johannesburg / Pretoria
];

/**
 * Core high-confidence 3D-scanned metro centers (used for KOTH/respawn checks and
 * fallback prior before NASA Black Marble / live 3D tile geometry finishes loading).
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
  [39.74, -104.99, 0.72, 0.85], // Denver / Boulder / Aurora / Littleton
  [38.83, -104.82, 0.46, 0.54], // Colorado Springs
  [40.76, -111.89, 0.68, 0.64], // Salt Lake City / Ogden / Provo
  [33.45, -112.07, 0.86, 1.05], // Phoenix / Scottsdale / Mesa / Chandler / Peoria / Glendale
  [32.22, -110.97, 0.52, 0.62], // Tucson
  [36.17, -115.14, 0.62, 0.72], // Las Vegas / Henderson / Summerlin / North LV
  [39.53, -119.81, 0.42, 0.52], // Reno / Sparks / Lake Tahoe
  [34.05, -118.24, 0.92, 1.18], // Greater Los Angeles / San Fernando / Orange County
  [34.26, -119.05, 0.52, 0.72], // Ventura / Oxnard / Thousand Oaks / Simi Valley
  [34.42, -119.70, 0.36, 0.52], // Santa Barbara / Goleta / Santa Maria
  [34.58, -118.15, 0.42, 0.58], // Santa Clarita / Palmdale / Lancaster
  [33.95, -117.30, 0.68, 0.92], // Riverside / San Bernardino / Corona / Temecula
  [33.76, -116.38, 0.42, 0.56], // Palm Springs / Coachella Valley
  [32.72, -117.16, 0.68, 0.74], // San Diego / Carlsbad / Escondido / Tijuana
  [35.37, -119.02, 0.40, 0.48], // Bakersfield
  [35.28, -120.66, 0.34, 0.42], // San Luis Obispo
  [36.74, -119.78, 0.48, 0.54], // Fresno / Clovis / Visalia
  [36.65, -121.75, 0.40, 0.46], // Monterey / Salinas / Santa Cruz
  [37.77, -122.42, 0.78, 0.88], // San Francisco / Oakland / Peninsula / Marin / Silicon Valley
  [37.33, -121.89, 0.58, 0.66], // San Jose / Morgan Hill / Livermore
  [38.44, -122.71, 0.44, 0.52], // Santa Rosa / Napa / Vallejo
  [37.80, -121.15, 0.48, 0.56], // Stockton / Modesto / Tracy
  [38.58, -121.49, 0.62, 0.72], // Sacramento / Roseville / Davis
  [45.52, -122.68, 0.62, 0.76], // Portland / Beaverton / Vancouver WA / Salem
  [47.61, -122.33, 0.82, 0.86], // Seattle / Tacoma / Bellevue / Everett / Olympia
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
  const n1 = (vnoise2D(x * 12.0, y * 12.0) - 0.5) * 0.014;
  const n2 = (vnoise2D(x * 48.0, y * 48.0) - 0.5) * 0.0052;
  const n3 = (vnoise2D(x * 180.0, y * 180.0) - 0.5) * 0.0018;
  return n1 + n2 + n3;
}

// Both NASA Black Marble Night City Illumination AND Gray Zones are rendered directly
// inside WorldManager's Google 3D Tiles CustomShader so BOTH drape 100% flush onto the
// real 3D ground/buildings (0.000 m float, zero sky curtains, zero streaks!).

export class PlanetaryOverlaysManager {
  constructor(viewer, world, callbacks = {}) {
    this.viewer = viewer;
    this.world = world;
    this.callbacks = callbacks;
    this.isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || window.innerWidth <= 768;

    // 1. Ground-Draped Night City Lights & 500 m Urban Footprint (NASA Black Marble Z2->Z3 + dynamic Z4..Z8)
    this._nightStarted = false;
    this._nightGlobalReady = false;
    this._globalBaseCanvas = null;
    this._globalBasePixels = null; // Cached RGBA pixels for instant CPU 500 m urban prior sampling
    this._detailCanvas = null;
    this._detailPixels = null;
    this._detailRect = null;
    this._tileCache = new Map(); // "z/y/x" -> HTMLImageElement
    this._detailZoom = -1;
    this._detailCenterX = -999;
    this._detailCenterY = -999;
    this._detailRequestId = 0;
    this._lastDetailCheckMs = 0;
    this._nlHasDetail = 0.0;
    this._nlParamsScratch = new Cesium.Cartesian4(0, 0, 0, 0);
    this._nlDetailRectScratch = new Cesium.Cartesian4(0, 0, 1, 1);
    this._sunDirScratch = new Cesium.Cartesian3(1, 0, 0);

    // 2. Ultra-Precise Ground-Draped Gray Zones:
    //    - Global Land/Water Mask (earth-water.png) so WATER IS NEVER A GRAY ZONE!
    //    - Live Google 3D Tiles Copyright + Geometry Classifier so real 3D houses are NEVER gray!
    this.grayZonesEnabled = false;
    this._grayGlobalUploaded = false;
    this._waterMaskStarted = false;
    this._waterMaskReady = false;
    this._waterMaskPixels = null;
    this._grayLocalCenterLat = 999;
    this._grayLocalCenterLon = 999;
    this._grayLocalTier = -1;
    this._lastGrayLocalCheckMs = 0;
    this._observedTiles = new Map(); // quantized ~30 m cellKey -> { lat, lon, rM, is3D, ts }
    this._observedDirty = false;
    this._hookedTileset = null;
    this._tileCartoScratch = new Cesium.Cartographic();
    this._enuScratch = new Cesium.Matrix4();
    this._eastScratch = new Cesium.Cartesian3();
    this._northScratch = new Cesium.Cartesian3();
    this._camOriginScratch = new Cesium.Cartesian4();
    this._localRectScratch = new Cesium.Cartesian4(-180, -90, 360, 180);
    this._localParamsScratch = new Cesium.Cartesian4(0.65, 0.065, 0.0, 0.50);
    this._obbCol0 = new Cesium.Cartesian3();
    this._obbCol1 = new Cesium.Cartesian3();
    this._obbCol2 = new Cesium.Cartesian3();
    this._obbEnuScratch = new Cesium.Matrix4();
    this._obbEast = new Cesium.Cartesian3();
    this._obbNorth = new Cesium.Cartesian3();
    this._obbUp = new Cesium.Cartesian3();

    // Persistent Local + Shared Global MQTT Refined Gray Zone Chunk Memory!
    // Map<chunkKey "cLat_cLon", { cLat, cLon, cells: Uint8Array(4096), fresh: Uint8Array(4096), refinedCount, dirtyCells, lastPubMs, updatedAt }>
    this._gzChunks = new Map();
    this._localCacheDirty = false;
    this._lastLocalSaveMs = 0;
    this._lastChunkSyncLat = 999;
    this._lastChunkSyncLon = 999;
    this._sharedRxCount = 0;
    this._sharedTxCount = 0;
    this._loadLocalChunkCache();
    window.addEventListener('pagehide', () => this._flushChunkPersistence(true));
    window.addEventListener('beforeunload', () => this._flushChunkPersistence(true));

    // Optional live tile diagnostic HUD (?tileDebug=1) for inspecting exact Cesium 3D vs 2D tile metrics in-game
    const qs = new URLSearchParams(window.location.search);
    this._tileDebugEnabled = qs.get('tileDebug') === '1';
    this._tileDebugEl = null;
    this._lastTileDebugMs = 0;
  }

  _getOrCreateGzChunk(cLat, cLon) {
    const key = `${cLat}_${cLon}`;
    let ch = this._gzChunks.get(key);
    if (!ch) {
      ch = {
        key,
        cLat,
        cLon,
        cells: new Uint8Array(GZ_CHUNK_CELLS),
        fresh: new Uint8Array(GZ_CHUNK_CELLS),
        refinedCount: 0,
        dirtyCells: 0,
        lastPubMs: 0,
        updatedAt: Date.now(),
      };
      this._gzChunks.set(key, ch);
    }
    return ch;
  }

  _loadLocalChunkCache() {
    try {
      const raw = localStorage.getItem(GZ_LOCAL_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return;
      for (const [key, entry] of Object.entries(parsed)) {
        const parts = key.split('_');
        if (parts.length !== 2) continue;
        const cLat = parseInt(parts[0], 10);
        const cLon = parseInt(parts[1], 10);
        if (!Number.isFinite(cLat) || !Number.isFinite(cLon)) continue;
        const rle = typeof entry === 'string' ? entry : entry?.r;
        const cells = decodeGzChunkRle(rle);
        if (!cells) continue;
        let refined = 0;
        for (let i = 0; i < GZ_CHUNK_CELLS; i++) {
          if (cells[i] !== 0) refined++;
        }
        if (refined === 0) continue;
        this._gzChunks.set(key, {
          key,
          cLat,
          cLon,
          cells,
          fresh: new Uint8Array(GZ_CHUNK_CELLS),
          refinedCount: refined,
          dirtyCells: 0,
          lastPubMs: 0,
          updatedAt: Number(entry?.t) || Date.now(),
        });
      }
      if (this._gzChunks.size > 0) {
        this._observedDirty = true;
      }
    } catch {}
  }

  _flushChunkPersistence(force = false) {
    const now = performance.now();
    // 1. Save locally to localStorage (debounced every 2.0 s) so reloads are instant!
    if (this._localCacheDirty && (force || now - this._lastLocalSaveMs > 2000)) {
      this._localCacheDirty = false;
      this._lastLocalSaveMs = now;
      try {
        const list = Array.from(this._gzChunks.values())
          .filter((c) => c.refinedCount > 0)
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, GZ_MAX_LOCAL_CHUNKS);
        const obj = {};
        for (const ch of list) {
          obj[ch.key] = { r: encodeGzChunkRle(ch.cells), t: ch.updatedAt };
        }
        localStorage.setItem(GZ_LOCAL_STORAGE_KEY, JSON.stringify(obj));
      } catch {}
    }

    // 2. Publish newly refined chunks to shared global MQTT retained cache for ALL future players!
    if (typeof this.callbacks.onPublishGrayChunk === 'function') {
      for (const ch of this._gzChunks.values()) {
        if (ch.dirtyCells >= 8 || (ch.dirtyCells >= 3 && now - ch.lastPubMs > 5500)) {
          if (!force && now - ch.lastPubMs < 3500) continue;
          const rle = encodeGzChunkRle(ch.cells);
          if (this.callbacks.onPublishGrayChunk(ch.key, rle, ch.refinedCount)) {
            ch.dirtyCells = 0;
            ch.lastPubMs = now;
            this._sharedTxCount++;
          }
        }
      }
    }
  }

  /**
   * Merge a shared retained Gray Zone chunk received from MQTT (refined by any player past or present!)
   * so ANYONE who joins sees the exact refined border immediately!
   */
  receiveSharedGrayChunk(data) {
    if (!data || !data.k || typeof data.r !== 'string') return;
    const parts = String(data.k).split('_');
    if (parts.length !== 2) return;
    const cLat = parseInt(parts[0], 10);
    const cLon = parseInt(parts[1], 10);
    if (!Number.isFinite(cLat) || !Number.isFinite(cLon)) return;
    const remoteCells = decodeGzChunkRle(data.r);
    if (!remoteCells) return;

    const ch = this._getOrCreateGzChunk(cLat, cLon);
    let gainedFromRemote = 0;
    let localExtraFresh = 0;

    for (let i = 0; i < GZ_CHUNK_CELLS; i++) {
      const rv = remoteCells[i];
      const lv = ch.cells[i];
      if (rv !== 0) {
        if (lv === 0) {
          ch.cells[i] = rv;
          ch.refinedCount++;
          gainedFromRemote++;
        } else if (!ch.fresh[i] && lv !== rv) {
          ch.cells[i] = rv;
          gainedFromRemote++;
        }
      } else if (lv !== 0 && ch.fresh[i]) {
        localExtraFresh++;
      }
    }

    this._sharedRxCount++;
    if (gainedFromRemote > 0) {
      ch.updatedAt = Date.now();
      this._localCacheDirty = true;
      this._observedDirty = true;
    }
    // If our live session scanned strictly MORE cells than the retained copy, merge-publish the superset!
    if (localExtraFresh >= 12) {
      ch.dirtyCells = Math.max(ch.dirtyCells, localExtraFresh);
    }
  }

  /**
   * Stamp a resolved OBB tile (val: 1 = verified 3D, 2 = verified 2D) into overlapping persistent 64x64 chunks.
   */
  _stampResolvedObsIntoChunks(obs, resolvedIs3D, cosLat) {
    const val = resolvedIs3D ? 1 : 2;
    const extLat = (obs.extN || obs.rM * 0.72) / 111320;
    const extLon = (obs.extE || obs.rM * 0.72) / (111320 * Math.max(0.2, cosLat));
    const minLat = obs.lat - extLat;
    const maxLat = obs.lat + extLat;
    const minLon = obs.lon - extLon;
    const maxLon = obs.lon + extLon;

    const cLat0 = Math.floor(minLat / GZ_CHUNK_DEG);
    const cLat1 = Math.floor(maxLat / GZ_CHUNK_DEG);
    const cLon0 = Math.floor(minLon / GZ_CHUNK_DEG);
    const cLon1 = Math.floor(maxLon / GZ_CHUNK_DEG);

    const invDet = 1.0 / (obs.det || 1.0);
    const mPerLat = 111320;
    const mPerLon = 111320 * Math.max(0.2, cosLat);

    for (let cLat = cLat0; cLat <= cLat1; cLat++) {
      const baseLat = cLat * GZ_CHUNK_DEG;
      for (let cLon = cLon0; cLon <= cLon1; cLon++) {
        const baseLon = cLon * GZ_CHUNK_DEG;
        const ch = this._getOrCreateGzChunk(cLat, cLon);

        const py0 = Math.max(0, Math.floor(((minLat - baseLat) / GZ_CHUNK_DEG) * GZ_CHUNK_SZ));
        const py1 = Math.min(GZ_CHUNK_SZ - 1, Math.ceil(((maxLat - baseLat) / GZ_CHUNK_DEG) * GZ_CHUNK_SZ));
        const px0 = Math.max(0, Math.floor(((minLon - baseLon) / GZ_CHUNK_DEG) * GZ_CHUNK_SZ));
        const px1 = Math.min(GZ_CHUNK_SZ - 1, Math.ceil(((maxLon - baseLon) / GZ_CHUNK_DEG) * GZ_CHUNK_SZ));

        let changed = 0;
        for (let py = py0; py <= py1; py++) {
          const gLat = baseLat + ((py + 0.5) / GZ_CHUNK_SZ) * GZ_CHUNK_DEG;
          const dN = (gLat - obs.lat) * mPerLat;
          const row = py * GZ_CHUNK_SZ;
          for (let px = px0; px <= px1; px++) {
            const gLon = baseLon + ((px + 0.5) / GZ_CHUNK_SZ) * GZ_CHUNK_DEG;
            const dE = (gLon - obs.lon) * mPerLon;
            const u = (dE * obs.bN - dN * obs.bE) * invDet;
            const v = (obs.aE * dN - obs.aN * dE) * invDet;
            if (Math.abs(u) <= 1.05 && Math.abs(v) <= 1.05) {
              const idx = row + px;
              const prev = ch.cells[idx];
              if (prev !== val) {
                if (prev === 0) ch.refinedCount++;
                ch.cells[idx] = val;
                changed++;
              }
              ch.fresh[idx] = 1;
            }
          }
        }
        if (changed > 0) {
          ch.dirtyCells += changed;
          ch.updatedAt = Date.now();
          this._localCacheDirty = true;
        }
      }
    }
  }

  _sampleSavedChunkCell(latDeg, lonDeg) {
    if (this._gzChunks.size === 0) return 0;
    const cLat = Math.floor(latDeg / GZ_CHUNK_DEG);
    const cLon = Math.floor(lonDeg / GZ_CHUNK_DEG);
    const ch = this._gzChunks.get(`${cLat}_${cLon}`);
    if (!ch) return 0;
    const py = Math.max(0, Math.min(GZ_CHUNK_SZ - 1, Math.floor(((latDeg - cLat * GZ_CHUNK_DEG) / GZ_CHUNK_DEG) * GZ_CHUNK_SZ)));
    const px = Math.max(0, Math.min(GZ_CHUNK_SZ - 1, Math.floor(((lonDeg - cLon * GZ_CHUNK_DEG) / GZ_CHUNK_DEG) * GZ_CHUNK_SZ)));
    return ch.cells[py * GZ_CHUNK_SZ + px];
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
   * Conservative inner-core check (0.65x metro radius) guarantees any non-gray spot truly has 3D houses/trees!
   */
  isGrayZone(latDeg, lonDeg) {
    let minD = 99.0;
    for (let i = 0; i < COVERAGE_3D_REGIONS.length; i++) {
      const r = COVERAGE_3D_REGIONS[i];
      const rLat = r[2] * 0.65;
      const rLon = r[3] * 0.65;
      const dLatAbs = Math.abs(latDeg - r[0]);
      if (dLatAbs - rLat > minD) continue;
      let dLonRaw = lonDeg - r[1];
      if (dLonRaw > 180) dLonRaw -= 360;
      if (dLonRaw < -180) dLonRaw += 360;
      const dLonAbs = Math.abs(dLonRaw);
      if (dLonAbs - rLon > minD) continue;
      const normR = Math.hypot(dLatAbs / rLat, dLonAbs / rLon);
      const d = (normR - 1.0) * Math.min(rLat, rLon);
      if (d < minD) minD = d;
    }
    if (minD > 0.0) return true;
    if (this._nightGlobalReady) {
      return this._sampleNasaUrbanDensity(latDeg, lonDeg) < 0.085;
    }
    return false;
  }

  setGrayZonesEnabled(enabled) {
    this.grayZonesEnabled = Boolean(enabled);
    const shader = this.world?.tilesetShader;
    if (this.grayZonesEnabled && shader && !this._grayGlobalUploaded) {
      this._uploadGlobalGraySdf(shader);
    }
    if (shader) {
      shader.setUniform('u_gzEnabled', this.grayZonesEnabled ? 1.0 : 0.0);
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

  _canvasToTextureUniform(canvas) {
    const ctx = canvas.getContext('2d');
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    // Copy into clean Uint8Array so TextureUniform uploads synchronously with repeat:false & LINEAR!
    return new Cesium.TextureUniform({
      typedArray: new Uint8Array(imgData.data.buffer, imgData.data.byteOffset, imgData.data.byteLength),
      width: canvas.width,
      height: canvas.height,
      pixelFormat: Cesium.PixelFormat.RGBA,
      pixelDatatype: Cesium.PixelDatatype.UNSIGNED_BYTE,
      minificationFilter: Cesium.TextureMinificationFilter.LINEAR,
      magnificationFilter: Cesium.TextureMagnificationFilter.LINEAR,
      repeat: false,
    });
  }

  async _ensureNightLightsTextures(shader) {
    if (this._nightStarted || !shader) return;
    this._nightStarted = true;

    // Fast initial global NASA Black Marble Z2 base (16 tiles = 1024x1024, loads in ~200ms)
    let baseCanvas = await this._buildGlobalBaseCanvas(2);

    // Fallback mirror only if NASA GIBS is completely unreachable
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

    this._globalBaseCanvas = baseCanvas;
    this._globalBasePixels = baseCanvas.getContext('2d').getImageData(0, 0, baseCanvas.width, baseCanvas.height);
    this._nightGlobalReady = true;
    const activeShader = this.world?.tilesetShader;
    if (activeShader) {
      activeShader.setUniform('u_nlGlobalTex', this._canvasToTextureUniform(baseCanvas));
    }

    // Upgrade global base in background to crisp NASA Black Marble Z3 (2048x2048) on desktop!
    if (!this.isMobile) {
      this._buildGlobalBaseCanvas(3).then((z3Canvas) => {
        if (z3Canvas && this.world?.tilesetShader) {
          this._globalBaseCanvas = z3Canvas;
          this._globalBasePixels = z3Canvas.getContext('2d').getImageData(0, 0, z3Canvas.width, z3Canvas.height);
          this.world.tilesetShader.setUniform('u_nlGlobalTex', this._canvasToTextureUniform(z3Canvas));
          this._observedDirty = true;
        }
      });
    }
  }

  /**
   * Streams an ultra-crisp camera-centered NASA Black Marble VIIRS detail mosaic (Z4..Z8 up to 500 m/px!)
   * directly into Google 3D Tiles CustomShader — 100% ON THE GROUND, pre-filled with global base
   * so missing tiles NEVER produce streaks or black seams!
   */
  _maybeUpdateNightDetailPatch(shader, camAltM) {
    if (!shader || !this._nightGlobalReady) return;
    const now = performance.now();
    if (now - this._lastDetailCheckMs < 450) return;
    this._lastDetailCheckMs = now;

    const canvas = this.viewer.scene.canvas;
    const centerPx = new Cesium.Cartesian2(canvas.clientWidth * 0.5, canvas.clientHeight * 0.5);
    const picked = this.viewer.camera.pickEllipsoid(centerPx, Cesium.Ellipsoid.WGS84);
    const targetCarto = picked
      ? Cesium.Cartographic.fromCartesian(picked)
      : this.viewer.camera.positionCartographic;
    if (!targetCarto) return;

    const lat = Cesium.Math.clamp(targetCarto.latitude, -1.44, 1.44);
    const lon = targetCarto.longitude;

    let z = 4;
    if (camAltM < 180000) z = 8;
    else if (camAltM < 650000) z = 7;
    else if (camAltM < 1900000) z = 6;
    else if (camAltM < 5200000) z = 5;
    else z = 4;

    const n = 1 << z;
    const mercX = ((lon / (Math.PI * 2)) + 0.5 + 1.0) % 1.0;
    const sinLat = Math.max(-0.9958, Math.min(0.9958, Math.sin(lat)));
    const mercY = Math.max(0.0005, Math.min(0.9995, 0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)));

    const gridTiles = this.isMobile ? 4 : 6; // 1024x1024 mobile / 1536x1536 desktop (fast synchronous upload!)
    const half = Math.floor(gridTiles / 2);
    const cx = Math.floor(mercX * n);
    const cy = Math.floor(mercY * n);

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

    // Pre-fill each tile slot cleanly from the global base canvas so a slow/failed tile NEVER causes seams or streaks
    if (this._globalBaseCanvas) {
      const gw = this._globalBaseCanvas.width;
      const gh = this._globalBaseCanvas.height;
      for (let gy = 0; gy < gridTiles; gy++) {
        const ty = startY + gy;
        const sy = (ty / n) * gh;
        const sh = (1 / n) * gh;
        for (let gx = 0; gx < gridTiles; gx++) {
          const tx = (startX + gx) % n;
          const sx = (tx / n) * gw;
          const sw = (1 / n) * gw;
          ctx.drawImage(this._globalBaseCanvas, sx, sy, sw, sh, gx * tilePx, gy * tilePx, tilePx, tilePx);
        }
      }
    }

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
      const activeShader = this.world?.tilesetShader;
      if (reqId !== this._detailRequestId || !activeShader) return;
      if (!results.some(Boolean)) return;

      // Atomically swap TextureUniform + Rect in the exact same JS turn (zero sync glitch!)
      const texUniform = this._canvasToTextureUniform(detailCanvas);
      this._detailCanvas = detailCanvas;
      this._detailPixels = detailCanvas.getContext('2d').getImageData(0, 0, detailCanvas.width, detailCanvas.height);
      this._detailRect = {
        ox: startX / n,
        oy: startY / n,
        sx: gridTiles / n,
        sy: gridTiles / n,
      };
      this._nlDetailRectScratch.x = this._detailRect.ox;
      this._nlDetailRectScratch.y = this._detailRect.oy;
      this._nlDetailRectScratch.z = this._detailRect.sx;
      this._nlDetailRectScratch.w = this._detailRect.sy;
      this._nlHasDetail = 1.0;
      this._observedDirty = true;

      activeShader.setUniform('u_nlDetailTex', texUniform);
      activeShader.setUniform('u_nlDetailRect', this._nlDetailRectScratch);
    });
  }

  /**
   * Sample 500 m NASA Black Marble urban light density [0..1] on CPU for exact prior initialization!
   */
  _sampleNasaUrbanDensity(latDeg, lonDeg) {
    const latRad = (Math.max(-85, Math.min(85, latDeg)) * Math.PI) / 180;
    const lonRad = (lonDeg * Math.PI) / 180;
    const mercX = ((lonRad / (Math.PI * 2)) + 0.5 + 1.0) % 1.0;
    const sinLat = Math.max(-0.9958, Math.min(0.9958, Math.sin(latRad)));
    const mercY = Math.max(0.0005, Math.min(0.9995, 0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)));

    let r = 0;
    let b = 0;
    if (this._detailPixels && this._detailRect) {
      const dr = this._detailRect;
      const dx = ((mercX - dr.ox) % 1 + 1) % 1;
      const dy = mercY - dr.oy;
      const du = dx / dr.sx;
      const dv = dy / dr.sy;
      if (du >= 0 && du < 1 && dv >= 0 && dv < 1) {
        const px = Math.min(this._detailPixels.width - 1, Math.floor(du * this._detailPixels.width));
        const py = Math.min(this._detailPixels.height - 1, Math.floor(dv * this._detailPixels.height));
        const idx = (py * this._detailPixels.width + px) * 4;
        r = this._detailPixels.data[idx] / 255;
        b = this._detailPixels.data[idx + 2] / 255;
      }
    }
    if (r === 0 && this._globalBasePixels) {
      const px = Math.min(this._globalBasePixels.width - 1, Math.floor(mercX * this._globalBasePixels.width));
      const py = Math.min(this._globalBasePixels.height - 1, Math.floor(mercY * this._globalBasePixels.height));
      const idx = (py * this._globalBasePixels.width + px) * 4;
      r = this._globalBasePixels.data[idx] / 255;
      b = this._globalBasePixels.data[idx + 2] / 255;
    }
    const warmth = r - b * 0.93;
    const warmGate = Math.max(0, Math.min(1, (warmth - 0.005) / 0.039)) + Math.max(0, Math.min(1, (r - 0.46) / 0.26));
    const rawLight = Math.max(0, Math.min(1, (r - 0.138) / 0.862));
    return Math.pow(rawLight * Math.min(1, warmGate), 0.78);
  }

  /**
   * Load global high-res CORS-enabled land/water mask (`earth-water.png`) so oceans, seas,
   * bays, and major lakes are NEVER shaded as Gray Zones (both in GPU shader & CPU local SDF!).
   */
  _ensureWaterMaskTexture(shader) {
    if (this._waterMaskStarted || !shader) return;
    this._waterMaskStarted = true;

    const tryLoad = (idx) => {
      if (idx >= GLOBAL_WATER_MASK_URLS.length) return;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const w = this.isMobile ? 1024 : 2048;
          const h = this.isMobile ? 512 : 1024;
          const c = document.createElement('canvas');
          c.width = w;
          c.height = h;
          const ctx = c.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(img, 0, 0, w, h);
          this._waterMaskPixels = ctx.getImageData(0, 0, w, h);
          this._waterMaskReady = true;
          this._observedDirty = true;

          const activeShader = this.world?.tilesetShader;
          if (activeShader) {
            const tex = new Cesium.TextureUniform({
              typedArray: new Uint8Array(this._waterMaskPixels.data.buffer),
              width: w,
              height: h,
              pixelFormat: Cesium.PixelFormat.RGBA,
              pixelDatatype: Cesium.PixelDatatype.UNSIGNED_BYTE,
              minificationFilter: Cesium.TextureMinificationFilter.LINEAR,
              magnificationFilter: Cesium.TextureMagnificationFilter.LINEAR,
              repeat: false,
            });
            activeShader.setUniform('u_gzWaterMask', tex);
            activeShader.setUniform('u_gzHasWaterMask', 1.0);
          }
        } catch {
          tryLoad(idx + 1);
        }
      };
      img.onerror = () => tryLoad(idx + 1);
      img.src = GLOBAL_WATER_MASK_URLS[idx];
    };
    tryLoad(0);
  }

  _isGlobalWater(latDeg, lonDeg) {
    if (!this._waterMaskPixels) return false;
    const u = (((lonDeg + 180) % 360) + 360) % 360 / 360;
    const v = Math.max(0, Math.min(1, (90 - latDeg) / 180));
    const px = Math.min(this._waterMaskPixels.width - 1, Math.floor(u * this._waterMaskPixels.width));
    const py = Math.min(this._waterMaskPixels.height - 1, Math.floor(v * this._waterMaskPixels.height));
    const r = this._waterMaskPixels.data[(py * this._waterMaskPixels.width + px) * 4];
    return r > 85;
  }

  /**
   * Extract Google's EXACT per-tile glTF `asset.copyright` credits ONLY!
   * CRITICAL: NEVER read `tile._credits` or `tile.content._credits`, because Cesium Ion / Google 3D Tiles
   * attaches the global root attribution ("Data SIO, NOAA, U.S. Navy, NGA, GEBCO") to `tile._credits` on
   * every tile worldwide!
   * In CesiumJS 1.128, a tile's OWN glTF copyright lives strictly in:
   *   `tile.content._model._sceneGraph._components.asset.credits` (or `_loader._components.asset.credits`):
   *   - Real 3D Photogrammetry tile -> strictly `["Google"]` (no 2D satellite vendors!)
   *   - 2D Satellite / DEM tile     -> includes vendor credit (e.g. `"Airbus"`, `"Maxar"`, `"Landsat / Copernicus"`, `"Vexcel"`, etc.)!
   */
  _getTileCopyright(tile) {
    try {
      const m = tile?.content?._model;
      if (!m) return '';
      const arr =
        m._sceneGraph?._components?.asset?.credits ||
        m._loader?._components?.asset?.credits;
      if (Array.isArray(arr) && arr.length > 0) {
        const out = [];
        for (let i = 0; i < arr.length; i++) {
          const cr = arr[i];
          const txt = String(cr?.html || cr?.text || (typeof cr === 'string' ? cr : '')).trim();
          if (txt) out.push(txt);
        }
        if (out.length > 0) return out.join('; ');
      }
      const direct =
        m._sceneGraph?._components?.asset?.copyright ||
        m._loader?._components?.asset?.copyright ||
        m._loader?._gltfJson?.asset?.copyright ||
        '';
      return direct ? String(direct).trim() : '';
    } catch {}
    return '';
  }

  /**
   * Extract exact 2D oriented bounding box (OBB) footprint vectors in local ENU meters
   * plus vertical half-height (meters) from a Google Photorealistic 3D Tile.
   */
  _extractTileObb(tile) {
    const sphere = tile?.boundingSphere;
    if (!sphere || !sphere.center) return null;
    const rM = sphere.radius;
    if (!Number.isFinite(rM) || rM < 4 || rM > 2200) return null;

    const obb = tile.boundingVolume?.boundingVolume;
    if (obb && obb.center && obb.halfAxes) {
      Cesium.Transforms.eastNorthUpToFixedFrame(obb.center, Cesium.Ellipsoid.WGS84, this._obbEnuScratch);
      Cesium.Matrix4.getColumn(this._obbEnuScratch, 0, this._obbEast);
      Cesium.Matrix4.getColumn(this._obbEnuScratch, 1, this._obbNorth);
      Cesium.Matrix4.getColumn(this._obbEnuScratch, 2, this._obbUp);

      Cesium.Matrix3.getColumn(obb.halfAxes, 0, this._obbCol0);
      Cesium.Matrix3.getColumn(obb.halfAxes, 1, this._obbCol1);
      Cesium.Matrix3.getColumn(obb.halfAxes, 2, this._obbCol2);

      const cols = [this._obbCol0, this._obbCol1, this._obbCol2];
      // Identify which OBB axis is most aligned with local Up (vertical thickness!)
      let vIdx = 0;
      let maxUpAlign = -1;
      for (let i = 0; i < 3; i++) {
        const len = Cesium.Cartesian3.magnitude(cols[i]) || 1e-6;
        const align = Math.abs(Cesium.Cartesian3.dot(cols[i], this._obbUp)) / len;
        if (align > maxUpAlign) {
          maxUpAlign = align;
          vIdx = i;
        }
      }
      const hIdxA = (vIdx + 1) % 3;
      const hIdxB = (vIdx + 2) % 3;

      const aE = Cesium.Cartesian3.dot(cols[hIdxA], this._obbEast);
      const aN = Cesium.Cartesian3.dot(cols[hIdxA], this._obbNorth);
      const bE = Cesium.Cartesian3.dot(cols[hIdxB], this._obbEast);
      const bN = Cesium.Cartesian3.dot(cols[hIdxB], this._obbNorth);
      const det = aE * bN - aN * bE;
      const vertHalfM =
        Math.abs(Cesium.Cartesian3.dot(cols[0], this._obbUp)) +
        Math.abs(Cesium.Cartesian3.dot(cols[1], this._obbUp)) +
        Math.abs(Cesium.Cartesian3.dot(cols[2], this._obbUp));

      if (Math.abs(det) > 25) {
        return {
          center: obb.center,
          rM,
          aE, aN, bE, bN, det,
          horizAreaM2: Math.max(100, 4 * Math.abs(det)),
          vertHalfM,
          extE: Math.abs(aE) + Math.abs(bE),
          extN: Math.abs(aN) + Math.abs(bN),
        };
      }
    }

    // Fallback square from boundingSphere if tile uses BoundingSphere instead of OBB
    const side = rM * 0.72;
    return {
      center: sphere.center,
      rM,
      aE: side, aN: 0, bE: 0, bN: side, det: side * side,
      horizAreaM2: Math.max(100, 4 * side * side),
      vertHalfM: rM * 0.15,
      extE: side,
      extN: side,
    };
  }

  /**
   * Inspect a loaded Google Photorealistic 3D Tile and classify whether Google actually
   * streamed a 3D photogrammetry mesh (houses/buildings/trees) vs a flat 2D satellite DEM tile!
   */
  _evaluateTileMetrics(tile) {
    if (!tile || !tile.content || !tile.content.ready) return null;
    const obb = this._extractTileObb(tile);
    if (!obb) return null;

    const tris = tile.content.trianglesLength || 0;
    const geomBytes = tile.content.geometryByteLength || 0;
    const texBytes = Math.max(1, tile.content.texturesByteLength || 1);
    const triDensity = tris / obb.horizAreaM2;
    const geomPerM2 = geomBytes / obb.horizAreaM2;
    const ge = Number.isFinite(tile.geometricError) ? tile.geometricError : 99;
    const kids = Array.isArray(tile.children) ? tile.children.length : 0;
    const isLeaf = kids === 0 || ge <= 4.5;

    // Signal 1: Google's exact per-tile glTF `asset.credits` (no root tileset credit contamination!)
    //   - 2D satellite/aerial vendor credit ("Airbus", "Maxar", "Landsat", "Vexcel", etc.) -> ALWAYS definite '2D'
    //   - Strictly "Google" credit + dense 3D mesh (td >= 0.32 OR gM2 >= 6.0 OR fine leaf tris >= 380) -> definite '3D_STRONG'
    //   - Strictly "Google" credit + flat geometry (td < 0.32 && gM2 < 6.0) -> 'GOOGLE_FLAT':
    //       Resolved by neighborhood check! If within 220 m of real 3D_STRONG buildings -> 3D street/park;
    //       otherwise (NO 3D buildings anywhere nearby!) -> FLAT 2D AREA (prevents fake 3D bubble around player!)
    const copyStr = this._getTileCopyright(tile);
    const has2DVendor = Boolean(copyStr && VENDOR_2D_REGEX.test(copyStr));
    const creditTokens = copyStr
      ? copyStr.split(/[;,]+/).map((s) => s.replace(/<[^>]+>/g, '').trim()).filter(Boolean)
      : [];
    const hasOnlyGoogleCredit =
      creditTokens.length > 0 && creditTokens.every((tok) => /^google$/i.test(tok));
    const hasOtherVendorCredit =
      creditTokens.length > 0 && creditTokens.some((tok) => !/^google$/i.test(tok));

    const hasStrong3DGeom =
      obb.rM <= 650 &&
      (ge < 1.45 || triDensity >= 0.32 || geomPerM2 >= 6.0 || (obb.rM <= 60 && tris >= 380));

    let cls = 'unknown';
    if (has2DVendor || hasOtherVendorCredit) {
      cls = '2D';
    } else if (hasOnlyGoogleCredit && hasStrong3DGeom) {
      cls = '3D_STRONG';
    } else if (hasOnlyGoogleCredit && obb.rM <= 900) {
      cls = 'GOOGLE_FLAT';
    } else if (!copyStr && hasStrong3DGeom) {
      cls = '3D_STRONG';
    } else if (!copyStr && isLeaf && obb.rM <= 1600 && ge >= 1.75 && triDensity < 0.32 && geomPerM2 < 5.5) {
      cls = '2D';
    }

    return { obb, tris, geomBytes, texBytes, triDensity, geomPerM2, ge, kids, copyStr, cls };
  }

  _classifyGoogleTile(tile) {
    const info = this._evaluateTileMetrics(tile);
    if (!info || info.cls === 'unknown') return;

    const obb = info.obb;
    const carto = Cesium.Cartographic.fromCartesian(obb.center, Cesium.Ellipsoid.WGS84, this._tileCartoScratch);
    if (!carto) return;
    const latDeg = Cesium.Math.toDegrees(carto.latitude);
    const lonDeg = Cesium.Math.toDegrees(carto.longitude);

    // Quantize to ~25 m spatial cells so street-level OBB boundaries stay razor-sharp!
    const qLat = Math.round(latDeg * 4400);
    const qLon = Math.round(lonDeg * 4400);
    const key = `${qLat}_${qLon}`;
    const prev = this._observedTiles.get(key);
    // Finer smaller-radius tile always overrides coarser parent tile cleanly
    if (prev && prev.rM < obb.rM * 0.85) return;

    this._observedTiles.set(key, {
      lat: latDeg,
      lon: lonDeg,
      rM: obb.rM,
      aE: obb.aE,
      aN: obb.aN,
      bE: obb.bE,
      bN: obb.bN,
      det: obb.det,
      extE: obb.extE,
      extN: obb.extN,
      kind: info.cls, // '3D_STRONG' | 'GOOGLE_FLAT' | '2D'
      is3D: info.cls === '3D_STRONG',
      ts: performance.now(),
    });
    this._observedDirty = true;

    if (this._observedTiles.size > 2400) {
      const oldestKey = this._observedTiles.keys().next().value;
      this._observedTiles.delete(oldestKey);
    }
  }

  _updateTileDebugOverlay(camLatDeg, camLonDeg, camAltM) {
    if (!this._tileDebugEnabled) return;
    const now = performance.now();
    if (now - this._lastTileDebugMs < 500) return;
    this._lastTileDebugMs = now;

    if (!this._tileDebugEl) {
      const el = document.createElement('pre');
      el.id = 'tileDebugBox';
      el.style.cssText =
        'position:fixed;left:10px;bottom:56px;z-index:9998;max-width:740px;max-height:360px;overflow:auto;' +
        'margin:0;padding:8px 10px;border-radius:8px;background:rgba(5,10,20,0.88);color:#e2e8f0;' +
        'font:11px/1.35 ui-monospace,Consolas,monospace;border:1px solid rgba(56,189,248,0.5);pointer-events:none;white-space:pre;';
      document.body.appendChild(el);
      this._tileDebugEl = el;
    }

    const ts = this.world?.googleTileset;
    const selected = Array.isArray(ts?._selectedTiles) ? ts._selectedTiles : [];
    let c3 = 0, c2 = 0;
    for (const v of this._observedTiles.values()) {
      if (v.is3D) c3++; else c2++;
    }

    const rows = [];
    let firstKeyDump = '';
    for (let i = 0; i < selected.length; i++) {
      const t = selected[i];
      const info = this._evaluateTileMetrics(t);
      if (!info) continue;
      if (!firstKeyDump && !info.copyStr && t.content?._model) {
        const m = t.content._model;
        const sgKeys = m._sceneGraph?._components?.asset ? Object.keys(m._sceneGraph._components.asset).join(',') : 'no-sg-asset';
        const lKeys = m._loader ? Object.keys(m._loader).slice(0, 12).join(',') : 'no-loader';
        const cKeys = Object.keys(t.content).slice(0, 12).join(',');
        firstKeyDump = `sgAsset=[${sgKeys}] lKeys=[${lKeys}] cKeys=[${cKeys}]`;
      }
      rows.push(info);
    }
    rows.sort((a, b) => a.obb.rM - b.obb.rM);

    const lines = [
      `TILE DEBUG | cam=(${camLatDeg.toFixed(5)}, ${camLonDeg.toFixed(5)}) alt=${Math.round(camAltM)}m | GZ=${this.grayZonesEnabled ? 'ON' : 'OFF'} | sel=${selected.length} obs3D=${c3} obs2D=${c2} | memChunks=${this._gzChunks.size} rx=${this._sharedRxCount} tx=${this._sharedTxCount}`,
    ];
    if (firstKeyDump) lines.push(firstKeyDump);
    for (const r of rows.slice(0, 14)) {
      const copyShort = (r.copyStr || '-').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').slice(0, 44);
      lines.push(
        `${r.cls.padEnd(3)} r=${String(Math.round(r.obb.rM)).padStart(4)}m ge=${r.ge.toFixed(2).padStart(5)} tris=${String(r.tris).padStart(5)} td=${r.triDensity.toFixed(4)} gM2=${r.geomPerM2.toFixed(2).padStart(5)} vH=${r.obb.vertHalfM.toFixed(1).padStart(5)}m k=${r.kids} | ${copyShort}`
      );
    }
    this._tileDebugEl.textContent = lines.join('\n');
  }

  _hookTilesetObserver() {
    const ts = this.world?.googleTileset;
    if (!ts || ts === this._hookedTileset) return;
    this._hookedTileset = ts;
    try {
      ts.tileLoad.addEventListener((tile) => {
        if (this.grayZonesEnabled) this._classifyGoogleTile(tile);
      });
    } catch {}
  }

  _scanVisibleTileset(camLatDeg, camLonDeg) {
    const ts = this.world?.googleTileset;
    if (!ts) return;
    const selected = ts._selectedTiles;
    if (Array.isArray(selected)) {
      for (let i = 0; i < selected.length; i++) {
        this._classifyGoogleTile(selected[i]);
      }
    }
    // Prune stale tiles > 16 km away from camera
    if (this._observedTiles.size > 250) {
      const cosLat = Math.max(0.2, Math.cos((camLatDeg * Math.PI) / 180));
      for (const [k, v] of this._observedTiles) {
        const dM = Math.hypot((v.lat - camLatDeg) * 111320, (v.lon - camLonDeg) * 111320 * cosLat);
        if (dM > 16000) this._observedTiles.delete(k);
      }
    }
  }

  /**
   * Global Dual-Channel SDF:
   *   R = Verified 3D-Country Envelope SDF (range +/-2.0 deg -> < 0 inside Google-3D countries)
   *   G = Core Metro Fallback SDF (range +/-1.2 deg -> used before NASA urban tiles finish loading)
   */
  _uploadGlobalGraySdf(shader) {
    if (this._grayGlobalUploaded || !shader) return;
    this._grayGlobalUploaded = true;
    const w = this.isMobile ? 960 : 1440;
    const h = this.isMobile ? 480 : 720;
    const data = new Uint8Array(w * h * 4);

    const inv2Country = 1.0 / 4.0;
    const inv2Core = 1.0 / 2.4;

    for (let py = 0; py < h; py++) {
      const latDeg = -90 + ((py + 0.5) / h) * 180;
      const rowCountries = COUNTRY_3D_ENVELOPES.filter((r) => Math.abs(latDeg - r[0]) <= r[2] + 2.2);
      const rowCores = COVERAGE_3D_REGIONS.filter((r) => Math.abs(latDeg - r[0]) <= r[2] + 1.4);
      const rowOff = py * w * 4;

      for (let px = 0; px < w; px++) {
        const lonDeg = -180 + ((px + 0.5) / w) * 360;
        const cD = rowCountries.length > 0 ? this._signedDistanceDeg(latDeg, lonDeg, rowCountries) : 2.2;
        const mD = rowCores.length > 0 ? this._signedDistanceDeg(latDeg, lonDeg, rowCores) : 1.4;
        const idx = rowOff + px * 4;
        data[idx] = Math.max(0, Math.min(255, Math.round((cD * inv2Country + 0.5) * 255)));
        data[idx + 1] = Math.max(0, Math.min(255, Math.round((mD * inv2Core + 0.5) * 255)));
        data[idx + 2] = 0;
        data[idx + 3] = 255;
      }
    }

    const globalTex = new Cesium.TextureUniform({
      typedArray: data,
      width: w,
      height: h,
      pixelFormat: Cesium.PixelFormat.RGBA,
      pixelDatatype: Cesium.PixelDatatype.UNSIGNED_BYTE,
      minificationFilter: Cesium.TextureMinificationFilter.LINEAR,
      magnificationFilter: Cesium.TextureMagnificationFilter.LINEAR,
      repeat: false,
    });
    shader.setUniform('u_gzGlobalSdf', globalTex);
  }

  /**
   * Builds a hyper-precise 256x256 camera-centered Live Signed Distance Field (down to ~15 m/texel!)
   * combining 500 m NASA urban prior + LIVE observed Google 3D Tiles triangle/geometry density,
   * transformed via an exact fast 2-pass Chamfer Signed Distance Transform (< 2.5 ms!).
   */
  _maybeUpdateGrayLocalSdf(shader, camAltM, camCarto) {
    if (!shader || !camCarto) return;
    const now = performance.now();
    if (now - this._lastGrayLocalCheckMs < 400) return;
    this._lastGrayLocalCheckMs = now;

    if (camAltM > 22000) {
      if (this._grayLocalTier !== 0) {
        this._grayLocalTier = 0;
        shader.setUniform('u_gzHasLocal', 0.0);
      }
      return;
    }

    const latDeg = Cesium.Math.toDegrees(camCarto.latitude);
    const lonDeg = Cesium.Math.toDegrees(camCarto.longitude);
    this._hookTilesetObserver();
    this._scanVisibleTileset(latDeg, lonDeg);

    // Subscribe to shared retained MQTT Gray Zone chunks around the player/camera!
    if (
      Math.abs(latDeg - this._lastChunkSyncLat) > GZ_CHUNK_DEG * 0.35 ||
      Math.abs(lonDeg - this._lastChunkSyncLon) > GZ_CHUNK_DEG * 0.35
    ) {
      this._lastChunkSyncLat = latDeg;
      this._lastChunkSyncLon = lonDeg;
      this.callbacks.onSyncGrayChunks?.(latDeg, lonDeg, GZ_CHUNK_DEG);
    }

    // 3 adaptive altitude tiers so the exact 2D-to-3D border stays razor-sharp at human scale
    // AND covers the full visible horizon at aerial / city-edge scale!
    //   Tier 3 (< 350 m, human/street scale): +/-1.4 km box (~11 m/texel!)
    //   Tier 2 (350 m .. 2.5 km, aerial edge): +/-4.5 km box (~35 m/texel!)
    //   Tier 1 (2.5 .. 22 km, metro scale):    +/-11 km box (~86 m/texel!)
    const tier = camAltM < 350 ? 3 : camAltM < 2500 ? 2 : 1;
    const halfM = tier === 3 ? 1400 : tier === 2 ? 4500 : 11000;
    const halfLat = halfM / 111320;
    const cosLat = Math.max(0.25, Math.cos(camCarto.latitude));
    const halfLon = halfM / (111320 * cosLat);

    const dLat = Math.abs(latDeg - this._grayLocalCenterLat);
    let dLon = Math.abs(lonDeg - this._grayLocalCenterLon);
    if (dLon > 180) dLon = 360 - dLon;

    if (!this._observedDirty && tier === this._grayLocalTier && dLat < halfLat * 0.35 && dLon < halfLon * 0.35) {
      return;
    }
    const nowMs = performance.now();
    if (this._lastLocalSdfBuildMs && nowMs - this._lastLocalSdfBuildMs < 260 && tier === this._grayLocalTier) {
      return;
    }
    this._lastLocalSdfBuildMs = nowMs;

    this._observedDirty = false;
    this._grayLocalTier = tier;
    this._grayLocalCenterLat = latDeg;
    this._grayLocalCenterLon = lonDeg;

    const minLat = Math.max(-88, latDeg - halfLat);
    const maxLat = Math.min(88, latDeg + halfLat);
    const spanLat = Math.max(0.01, maxLat - minLat);
    let minLon = lonDeg - halfLon;
    if (minLon < -180) minLon += 360;
    const spanLon = halfLon * 2.0;

    const sz = this.isMobile ? 192 : 256;
    const cellDeg = spanLat / sz;

    // Pre-scan live observed tiles in this local window first so we know immediately whether ANY
    // real 3D photogrammetry buildings exist here (prevents approximate city ovals from turning a
    // flat 2D countryside area into a fake 3D bubble around the player!).
    const localObs = [];
    const strong3DList = [];
    for (const obs of this._observedTiles.values()) {
      if (Math.abs(obs.lat - latDeg) > halfLat + 0.025) continue;
      let dl = obs.lon - minLon;
      if (dl < 0) dl += 360;
      if (dl > spanLon + 0.05) continue;
      localObs.push(obs);
      if (obs.kind === '3D_STRONG') strong3DList.push(obs);
    }
    const confirmedAll2DArea = localObs.length >= 8 && strong3DList.length === 0;

    // 1. Initialize binary occupancy grid (1 = Gray Zone / 2D, 0 = 3D Photogrammetry)
    //    Layer A: Water mask + Global Prior -> Layer B: Persistent Local & Shared Global Refined Chunks (INSTANT!)
    const inCountry = this._signedDistanceDeg(latDeg, lonDeg, COUNTRY_3D_ENVELOPES) <= 0.15;
    const isGrayGrid = new Uint8Array(sz * sz);
    const obsMask = new Uint8Array(sz * sz);
    const nearbyCores = COVERAGE_3D_REGIONS.filter(
      (r) => Math.abs(latDeg - r[0]) <= halfLat + r[2] + 0.15 && Math.abs(lonDeg - r[1]) <= halfLon + r[3] + 0.2
    );

    for (let py = 0; py < sz; py++) {
      const gLat = minLat + ((py + 0.5) / sz) * spanLat;
      const rowOff = py * sz;
      for (let px = 0; px < sz; px++) {
        let gLon = minLon + ((px + 0.5) / sz) * spanLon;
        if (gLon > 180) gLon -= 360;
        const idx = rowOff + px;
        // Water is NEVER a Gray Zone!
        if (this._isGlobalWater(gLat, gLon)) {
          isGrayGrid[idx] = 0;
          continue;
        }
        // Check saved/shared refined chunk memory FIRST -> instant exact Gray Zone on join/reload!
        const memVal = this._sampleSavedChunkCell(gLat, gLon);
        if (memVal === 1) {
          isGrayGrid[idx] = 0;
          obsMask[idx] = 1;
          continue;
        } else if (memVal === 2) {
          isGrayGrid[idx] = 1;
          obsMask[idx] = 1;
          continue;
        }
        // If live Google tiles around us confirm ZERO 3D buildings anywhere nearby, never let an approximate
        // city oval or night-light blob paint a fake 3D bubble around the player!
        if (confirmedAll2DArea || !inCountry) {
          isGrayGrid[idx] = 1;
          continue;
        }
        const dCore = nearbyCores.length > 0 ? this._signedDistanceDeg(gLat, gLon, nearbyCores) : 1.0;
        const urbanDense = this._nightGlobalReady ? this._sampleNasaUrbanDensity(gLat, gLon) >= 0.085 : false;
        // Strict intersection: ONLY mark as 3D zone if BOTH inside verified metro core AND on dense built-up houses/trees!
        isGrayGrid[idx] = (dCore <= -0.05 && urbanDense) ? 0 : 1;
      }
    }

    // 2. Resolve LIVE observed Google 3D Tiles!
    //    CRITICAL ANTI-FAKE-3D-BUBBLE RULE:
    //    A flat "Google"-only tile ('GOOGLE_FLAT', low tris/gM2) is ONLY marked 3D if there is
    //    real '3D_STRONG' building/tree geometry within 220 m! In a flat 2D countryside/desert,
    //    0 '3D_STRONG' tiles exist -> ALL flat tiles resolve cleanly to 2D (Gray Zone)!

    const metersPerLat = 111320;
    const metersPerLon = 111320 * cosLat;

    for (let i = 0; i < localObs.length; i++) {
      const obs = localObs[i];
      if (obs.kind === '3D_STRONG') {
        obs.is3D = true;
      } else if (obs.kind === '2D') {
        obs.is3D = false;
      } else {
        // 'GOOGLE_FLAT': only 3D if within 220 m of a real 3D_STRONG photogrammetry tile!
        let nearStrong = false;
        for (let j = 0; j < strong3DList.length; j++) {
          const s3 = strong3DList[j];
          const dN = (obs.lat - s3.lat) * metersPerLat;
          if (Math.abs(dN) > 230) continue;
          const dE = (obs.lon - s3.lon) * metersPerLon;
          if (dE * dE + dN * dN <= 220 * 220) {
            nearStrong = true;
            break;
          }
        }
        obs.is3D = nearStrong;
      }
      // Persist refined tile into local & global shared chunk memory!
      if (obs.rM <= 350) {
        this._stampResolvedObsIntoChunks(obs, obs.is3D, cosLat);
      }
    }

    // Flush debounced localStorage + shared MQTT retained chunks!
    this._flushChunkPersistence(false);

    // Sort coarsest -> finest so finer street-level tiles cleanly override coarser parent tiles right on the 2D/3D seam!
    localObs.sort((a, b) => b.rM - a.rM);

    const bestRadGrid = new Float32Array(sz * sz);
    bestRadGrid.fill(1e9);

    for (let i = 0; i < localObs.length; i++) {
      const obs = localObs[i];
      let dl = obs.lon - minLon;
      if (dl < 0) dl += 360;
      const cx = (dl / spanLon) * sz;
      const cy = ((obs.lat - minLat) / spanLat) * sz;

      const extE = (obs.extE || obs.rM * 0.72) * 1.04;
      const extN = (obs.extN || obs.rM * 0.72) * 1.04;
      const rxPx = Math.max(1.5, (extE / (halfM * 2)) * sz);
      const ryPx = Math.max(1.5, (extN / (halfM * 2)) * sz);

      const x0 = Math.max(0, Math.floor(cx - rxPx));
      const x1 = Math.min(sz - 1, Math.ceil(cx + rxPx));
      const y0 = Math.max(0, Math.floor(cy - ryPx));
      const y1 = Math.min(sz - 1, Math.ceil(cy + ryPx));
      const invDet = 1.0 / (obs.det || 1.0);
      const val = obs.is3D ? 0 : 1;

      for (let py = y0; py <= y1; py++) {
        const gLat = minLat + ((py + 0.5) / sz) * spanLat;
        const dN = (gLat - obs.lat) * metersPerLat;
        const rowOff = py * sz;
        for (let px = x0; px <= x1; px++) {
          let gLon = minLon + ((px + 0.5) / sz) * spanLon;
          if (gLon > 180) gLon -= 360;
          let dLonDeg = gLon - obs.lon;
          if (dLonDeg > 180) dLonDeg -= 360;
          if (dLonDeg < -180) dLonDeg += 360;
          const dE = dLonDeg * metersPerLon;

          // Solve u * (aE, aN) + v * (bE, bN) = (dE, dN) -> exact OBB rectangular footprint!
          const u = (dE * obs.bN - dN * obs.bE) * invDet;
          const v = (obs.aE * dN - obs.aN * dE) * invDet;
          if (Math.abs(u) <= 1.06 && Math.abs(v) <= 1.06) {
            const idx = rowOff + px;
            if (obs.rM <= bestRadGrid[idx] * 1.05) {
              bestRadGrid[idx] = obs.rM;
              isGrayGrid[idx] = val;
              obsMask[idx] = 1;
            }
          }
        }
      }
    }

    // 2b. Fill tiny inter-tile cracks (up to ~6 px) strictly from nearest observed/cached cell so approximate
    //     background ovals NEVER peek through between real loaded Google 3D vs 2D OBB tiles!
    if (localObs.length >= 4 || this._gzChunks.size > 0) {
      const nextGray = isGrayGrid.slice();
      const nextMask = obsMask.slice();
      for (let pass = 0; pass < 6; pass++) {
        let filledAny = false;
        for (let y = 1; y < sz - 1; y++) {
          const row = y * sz;
          for (let x = 1; x < sz - 1; x++) {
            const k = row + x;
            if (obsMask[k]) continue;
            let gCnt = 0, cCnt = 0;
            if (obsMask[k - 1]) { if (isGrayGrid[k - 1]) gCnt++; else cCnt++; }
            if (obsMask[k + 1]) { if (isGrayGrid[k + 1]) gCnt++; else cCnt++; }
            if (obsMask[k - sz]) { if (isGrayGrid[k - sz]) gCnt++; else cCnt++; }
            if (obsMask[k + sz]) { if (isGrayGrid[k + sz]) gCnt++; else cCnt++; }
            if (gCnt + cCnt > 0) {
              nextGray[k] = gCnt > cCnt ? 1 : 0;
              nextMask[k] = 1;
              filledAny = true;
            }
          }
        }
        isGrayGrid.set(nextGray);
        obsMask.set(nextMask);
        if (!filledAny) break;
      }
    }

    // 3. Fast exact 2-pass Chamfer Signed Distance Transform (O(N), ~2 ms!)
    const INF = 1e6;
    const dOut = new Float32Array(sz * sz); // distance inside Gray Zone to nearest 3D cell
    const dIn = new Float32Array(sz * sz);  // distance inside 3D Zone to nearest Gray cell
    for (let i = 0; i < sz * sz; i++) {
      if (isGrayGrid[i]) {
        dOut[i] = INF;
        dIn[i] = 0;
      } else {
        dOut[i] = 0;
        dIn[i] = INF;
      }
    }

    const chamfer = (arr) => {
      for (let y = 0; y < sz; y++) {
        const row = y * sz;
        for (let x = 0; x < sz; x++) {
          let v = arr[row + x];
          if (v === 0) continue;
          if (x > 0 && arr[row + x - 1] + 1 < v) v = arr[row + x - 1] + 1;
          if (y > 0) {
            const up = row - sz;
            if (arr[up + x] + 1 < v) v = arr[up + x] + 1;
            if (x > 0 && arr[up + x - 1] + 1.414 < v) v = arr[up + x - 1] + 1.414;
            if (x < sz - 1 && arr[up + x + 1] + 1.414 < v) v = arr[up + x + 1] + 1.414;
          }
          arr[row + x] = v;
        }
      }
      for (let y = sz - 1; y >= 0; y--) {
        const row = y * sz;
        for (let x = sz - 1; x >= 0; x--) {
          let v = arr[row + x];
          if (v === 0) continue;
          if (x < sz - 1 && arr[row + x + 1] + 1 < v) v = arr[row + x + 1] + 1;
          if (y < sz - 1) {
            const dn = row + sz;
            if (arr[dn + x] + 1 < v) v = arr[dn + x] + 1;
            if (x > 0 && arr[dn + x - 1] + 1.414 < v) v = arr[dn + x - 1] + 1.414;
            if (x < sz - 1 && arr[dn + x + 1] + 1.414 < v) v = arr[dn + x + 1] + 1.414;
          }
          arr[row + x] = v;
        }
      }
    };

    chamfer(dOut);
    chamfer(dIn);

    // 4. Encode continuous smooth Signed Distance (degrees) into Dual-Range RGBA TextureUniform!
    const coarseRange = tier === 3 ? 0.015 : tier === 2 ? 0.042 : 0.095;
    const fineRange = tier === 3 ? 0.0018 : tier === 2 ? 0.0048 : 0.011;
    const inv2Coarse = 1.0 / (coarseRange * 2.0);
    const inv2Fine = 1.0 / (fineRange * 2.0);
    const rgba = new Uint8Array(sz * sz * 4);

    for (let y = 0; y < sz; y++) {
      const row = y * sz;
      for (let x = 0; x < sz; x++) {
        // Light 3x3 smooth around signed distance for silky sub-pixel contour curves
        let sum = 0;
        let cnt = 0;
        const y0 = y > 0 ? y - 1 : 0;
        const y1 = y < sz - 1 ? y + 1 : sz - 1;
        const x0 = x > 0 ? x - 1 : 0;
        const x1 = x < sz - 1 ? x + 1 : sz - 1;
        for (let yy = y0; yy <= y1; yy++) {
          const r2 = yy * sz;
          for (let xx = x0; xx <= x1; xx++) {
            const k = r2 + xx;
            const sdPx = (dOut[k] >= INF ? 64 : dOut[k]) - (dIn[k] >= INF ? 64 : dIn[k]);
            sum += sdPx;
            cnt++;
          }
        }
        const sdDeg = (sum / cnt) * cellDeg;
        const idx = (row + x) * 4;
        rgba[idx] = Math.max(0, Math.min(255, Math.round((sdDeg * inv2Coarse + 0.5) * 255)));
        rgba[idx + 1] = Math.max(0, Math.min(255, Math.round((sdDeg * inv2Fine + 0.5) * 255)));
        rgba[idx + 2] = 0;
        rgba[idx + 3] = 255;
      }
    }

    const localTex = new Cesium.TextureUniform({
      typedArray: rgba,
      width: sz,
      height: sz,
      pixelFormat: Cesium.PixelFormat.RGBA,
      pixelDatatype: Cesium.PixelDatatype.UNSIGNED_BYTE,
      minificationFilter: Cesium.TextureMinificationFilter.LINEAR,
      magnificationFilter: Cesium.TextureMagnificationFilter.LINEAR,
      repeat: false,
    });

    this._localRectScratch.x = minLon;
    this._localRectScratch.y = minLat;
    this._localRectScratch.z = spanLon;
    this._localRectScratch.w = spanLat;
    this._localParamsScratch.x = coarseRange;
    this._localParamsScratch.y = fineRange;

    shader.setUniform('u_gzLocalSdf', localTex);
    shader.setUniform('u_gzLocalRect', this._localRectScratch);
    shader.setUniform('u_gzHasLocal', 1.0);
  }

  update(player = null) {
    if (this.world.mode === 'demo') return;

    const shader = this.world?.tilesetShader;
    if (!shader) return;

    const camCarto = this.viewer.camera.positionCartographic;
    const camAltM = camCarto ? camCarto.height : 5.0;

    // 1. Eagerly load 500 m NASA Black Marble textures whenever high up OR Gray Zones are enabled!
    const pScaleNow = player ? player.scale : 1.0;
    const playerHeightM = pScaleNow * 1.8;
    if (playerHeightM > 45000 || camAltM > 50000 || this.grayZonesEnabled) {
      this._ensureNightLightsTextures(shader);
    }

    // Night city lights disappear COMPLETELY by 70 km player height (and fade in smoothly from 70 km -> 220 km)!
    const nlT = Cesium.Math.clamp((playerHeightM - 70000) / 150000, 0, 1);
    const nlAlpha = this._nightGlobalReady ? nlT * nlT * (3 - 2 * nlT) : 0.0;
    this._nlParamsScratch.x = nlAlpha;
    this._nlParamsScratch.y = this._nlHasDetail;
    this._nlParamsScratch.z = this._nightGlobalReady ? 1.0 : 0.0;
    shader.setUniform('u_nlParams', this._nlParamsScratch);

    if (nlAlpha > 0.005 || this.grayZonesEnabled) {
      this._maybeUpdateNightDetailPatch(shader, camAltM);
      if (nlAlpha > 0.005) {
        const sf = this.world?.sunFixedDir || { x: 1, y: 0, z: 0 };
        this._sunDirScratch.x = sf.x;
        this._sunDirScratch.y = sf.y;
        this._sunDirScratch.z = sf.z;
        shader.setUniform('u_sunFixedDir', this._sunDirScratch);
      }
    }

    // 2. Ground-Draped Gray Zones — DISABLED at smaller scales (< 2.2 km alt or player scale < 45)
    //    so street-level exploration stays 100% clean while global/regional scale shows strict 3D-verified zones!
    const pScale = player ? player.scale : 1.0;
    const showGrayAtScale = this.grayZonesEnabled && camAltM >= 2200 && pScale >= 45;

    if (this.grayZonesEnabled) {
      this._ensureWaterMaskTexture(shader);
      if (!this._grayGlobalUploaded) {
        this._uploadGlobalGraySdf(shader);
      }
    }
    shader.setUniform('u_gzEnabled', showGrayAtScale ? 1.0 : 0.0);

    if (showGrayAtScale && camCarto) {
      this._maybeUpdateGrayLocalSdf(shader, camAltM, camCarto);

      const useLocalTangent = camAltM < 30000 ? 1.0 : 0.0;
      const fillT = Cesium.Math.clamp((camAltM - 2200) / 2600, 0, 1);
      const fillAlpha = fillT * fillT * (3 - 2 * fillT) * 0.50;

      this._localParamsScratch.z = useLocalTangent;
      this._localParamsScratch.w = fillAlpha;
      shader.setUniform('u_gzLocalParams', this._localParamsScratch);

      if (this._tileDebugEnabled && camCarto) {
        this._updateTileDebugOverlay(
          Cesium.Math.toDegrees(camCarto.latitude),
          Cesium.Math.toDegrees(camCarto.longitude),
          camAltM
        );
      }

      if (useLocalTangent > 0.5) {
        const camPos = this.viewer.camera.positionWC;
        Cesium.Transforms.eastNorthUpToFixedFrame(camPos, Cesium.Ellipsoid.WGS84, this._enuScratch);
        Cesium.Matrix4.getColumn(this._enuScratch, 0, this._eastScratch);
        Cesium.Matrix4.getColumn(this._enuScratch, 1, this._northScratch);
        this._camOriginScratch.x = Cesium.Math.toDegrees(camCarto.latitude);
        this._camOriginScratch.y = Cesium.Math.toDegrees(camCarto.longitude);
        this._camOriginScratch.z = Math.max(0.2, Math.cos(camCarto.latitude));
        this._camOriginScratch.w = 0.0;
        shader.setUniform('u_gzCamOrigin', this._camOriginScratch);
        shader.setUniform('u_gzCamEast', this._eastScratch);
        shader.setUniform('u_gzCamNorth', this._northScratch);
      }
    }
  }
}
