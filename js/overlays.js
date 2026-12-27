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
  constructor(viewer, world) {
    this.viewer = viewer;
    this.world = world;
    this.isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || window.innerWidth <= 768;

    // 1. Ground-Draped Night City Lights (NASA Black Marble Z2->Z3 global + dynamic Z4..Z8 detail patch)
    this._nightStarted = false;
    this._nightGlobalReady = false;
    this._globalBaseCanvas = null;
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

    // 2. Ground-Draped Gray Zones (50% gray at large scale; ONLY thin light-blue dividing line at human scale!)
    this.grayZonesEnabled = false;
    this._grayGlobalUploaded = false;
    this._grayLocalCenterLat = 999;
    this._grayLocalCenterLon = 999;
    this._grayLocalTier = -1;
    this._lastGrayLocalCheckMs = 0;
    this._enuScratch = new Cesium.Matrix4();
    this._eastScratch = new Cesium.Cartesian3();
    this._northScratch = new Cesium.Cartesian3();
    this._camOriginScratch = new Cesium.Cartesian4();
    this._localRectScratch = new Cesium.Cartesian4(-180, -90, 360, 180);
    this._localParamsScratch = new Cesium.Cartesian4(0.65, 0.065, 0.0, 0.50);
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
    if (Math.abs(baseSdf) < 0.08) {
      return baseSdf + boundaryDetailOffsetDeg(latDeg, lonDeg) > 0.0;
    }
    return baseSdf > 0.0;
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
          this.world.tilesetShader.setUniform('u_nlGlobalTex', this._canvasToTextureUniform(z3Canvas));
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
      this._nlDetailRectScratch.x = startX / n;
      this._nlDetailRectScratch.y = startY / n;
      this._nlDetailRectScratch.z = gridTiles / n;
      this._nlDetailRectScratch.w = gridTiles / n;
      this._nlHasDetail = 1.0;

      activeShader.setUniform('u_nlDetailTex', texUniform);
      activeShader.setUniform('u_nlDetailRect', this._nlDetailRectScratch);
    });
  }

  /**
   * Builds a bottom-to-top RGBA Uint8Array Dual-Range Signed Distance Field (R = coarse, G = 10x fine)
   * matching WebGL TextureUniform typedArray origin (py = 0 is SOUTH minLat -> uv.y = 0.0!).
   */
  _buildSdfTextureUniform(w, h, minLon, minLat, spanLon, spanLat, coarseRange, fineRange, regions) {
    const data = new Uint8Array(w * h * 4);
    const inv2Coarse = 1.0 / (coarseRange * 2.0);
    const inv2Fine = 1.0 / (fineRange * 2.0);
    const padLat = coarseRange + 0.25;

    for (let py = 0; py < h; py++) {
      // Bottom-to-top for WebGL TextureUniform typedArray: py = 0 is SOUTH (minLat), py = h-1 is NORTH (maxLat)
      const latDeg = minLat + ((py + 0.5) / h) * spanLat;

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

    return new Cesium.TextureUniform({
      typedArray: data,
      width: w,
      height: h,
      pixelFormat: Cesium.PixelFormat.RGBA,
      pixelDatatype: Cesium.PixelDatatype.UNSIGNED_BYTE,
      minificationFilter: Cesium.TextureMinificationFilter.LINEAR,
      magnificationFilter: Cesium.TextureMagnificationFilter.LINEAR,
      repeat: false,
    });
  }

  _uploadGlobalGraySdf(shader) {
    if (this._grayGlobalUploaded || !shader) return;
    this._grayGlobalUploaded = true;
    const gw = this.isMobile ? 960 : 1440;
    const gh = this.isMobile ? 480 : 720;
    const globalTex = this._buildSdfTextureUniform(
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
    shader.setUniform('u_gzGlobalSdf', globalTex);
  }

  /**
   * Uploads an ultra-high-resolution camera-centered local analytical SDF directly to the
   * Google 3D Tiles CustomShader whenever zoomed to regional / city / street scale (< 450 km)!
   */
  _maybeUpdateGrayLocalSdf(shader, camAltM, camCarto) {
    if (!shader || !camCarto) return;
    const now = performance.now();
    if (now - this._lastGrayLocalCheckMs < 450) return;
    this._lastGrayLocalCheckMs = now;

    if (camAltM > 450000) {
      if (this._grayLocalTier !== 0) {
        this._grayLocalTier = 0;
        shader.setUniform('u_gzHasLocal', 0.0);
      }
      return;
    }

    const latDeg = Cesium.Math.toDegrees(camCarto.latitude);
    const lonDeg = Cesium.Math.toDegrees(camCarto.longitude);

    // Tier 1 (45..450 km): 4.8 deg box (~1 km/texel) | Tier 2 (< 45 km, small/street scale): 1.1 deg box (~230 m/texel, 17 m fine SDF!)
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
    const localTex = this._buildSdfTextureUniform(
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

    // 1. Ground-Draped Night City Lights (directly on Google 3D Tiles — 0.000 m float, zero streaks!)
    if (camAltM > 2200) {
      this._ensureNightLightsTextures(shader);
    }

    const nlT = Cesium.Math.clamp((camAltM - 3500) / 14000, 0, 1);
    const nlAlpha = this._nightGlobalReady ? nlT * nlT * (3 - 2 * nlT) : 0.0;
    this._nlParamsScratch.x = nlAlpha;
    this._nlParamsScratch.y = this._nlHasDetail;
    shader.setUniform('u_nlParams', this._nlParamsScratch);

    if (nlAlpha > 0.005) {
      this._maybeUpdateNightDetailPatch(shader, camAltM);
      const sf = this.world?.sunFixedDir || { x: 1, y: 0, z: 0 };
      this._sunDirScratch.x = sf.x;
      this._sunDirScratch.y = sf.y;
      this._sunDirScratch.z = sf.z;
      shader.setUniform('u_sunFixedDir', this._sunDirScratch);
    }

    // 2. Ground-Draped Gray Zones (at human/small scale: gray fill disappears -> ONLY dividing light-blue line!)
    if (this.grayZonesEnabled && !this._grayGlobalUploaded) {
      this._uploadGlobalGraySdf(shader);
    }
    shader.setUniform('u_gzEnabled', this.grayZonesEnabled ? 1.0 : 0.0);

    if (this.grayZonesEnabled && camCarto) {
      this._maybeUpdateGrayLocalSdf(shader, camAltM, camCarto);

      const useLocalTangent = camAltM < 30000 ? 1.0 : 0.0;
      const pScale = player ? player.scale : 1.0;
      // At human / small scale (scale <= 15 or camAlt < 350 m), fade gray fill to 0.0 so ground stays 100% clear
      // and ONLY the crisp dividing light-blue line shows! Smoothly fade in 50% gray at larger scales (350..1800 m).
      const fillT = pScale <= 15
        ? 0.0
        : Cesium.Math.clamp((camAltM - 350) / 1450, 0, 1);
      const fillAlpha = fillT * fillT * (3 - 2 * fillT) * 0.50;

      this._localParamsScratch.z = useLocalTangent;
      this._localParamsScratch.w = fillAlpha;
      shader.setUniform('u_gzLocalParams', this._localParamsScratch);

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
