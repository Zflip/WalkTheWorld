/**
 * WalkTheWorld — Real-Time Weather & Radar Volumetric 3D Clouds
 * Combines live RainViewer precipitation radar & IR satellite tiles with a
 * 3x3 spatial Open-Meteo cloud-layer grid (low/mid/high clouds + precipitation + wind)
 * to spawn real volumetric Cesium.CloudCollection cumulus clouds right where clouds
 * and rain cells actually exist in the real world!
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

export class WeatherManager {
  constructor(viewer) {
    this.viewer = viewer;
    this.isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || window.innerWidth <= 768;

    this.cloudCollection = this.viewer.scene.primitives.add(
      new Cesium.CloudCollection({
        noiseDetail: this.isMobile ? 10.0 : 16.0,
        noiseOffset: Cesium.Cartesian3.ZERO,
      })
    );

    this.cloudEntries = []; // { cloud, baseBrightness, isRain }
    this.lastFetchLat = null;
    this.lastFetchLon = null;
    this.lastFetchTime = 0;
    this._fetchSeq = 0;

    // Live weather telemetry
    this.summaryText = 'Loading...';
    this.cloudCoverPct = 0;
    this.radarSourceActive = false;
    this.windSpeedMs = 3.0;
    this.windDirRad = 0;
    this._noiseOffset = new Cesium.Cartesian3(0, 0, 0);
    this._lastSunElev = 0.5;
  }

  getSummary() {
    return this.summaryText;
  }

  /**
   * Refresh real-time radar & cloud grid when player spawns, teleports,
   * moves > 12 km from last weather center, or after 10 minutes.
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

    if (!force && distKm < 12 && ageMs < 10 * 60 * 1000) return;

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
        this._fetchRainViewerGrid(latDeg, lonDeg),
      ]);

      if (seq !== this._fetchSeq) return; // Superseded by a newer teleport

      this._rebuildVolumetricClouds(latDeg, lonDeg, baseGroundM, meteoGrid, radarData);
    } catch (err) {
      console.warn('Weather sync fallback:', err);
      if (seq === this._fetchSeq) {
        this.summaryText = 'Unavailable';
      }
    }
  }

  /**
   * Query Open-Meteo for a 3x3 real geographic spatial grid (~24 km x 24 km)
   * around the player in a single CORS-enabled request.
   */
  async _fetchOpenMeteoSpatialGrid(centerLat, centerLon) {
    const dLat = 0.09; // ~10 km north/south
    const cosLat = Math.max(0.15, Math.cos((centerLat * Math.PI) / 180));
    const dLon = Math.min(0.6, 0.09 / cosLat); // ~10 km east/west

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
      `&current=cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,precipitation,weather_code,temperature_2m,wind_speed_10m,wind_direction_10m`;

    const res = await fetch(url);
    if (!res.ok) return null;
    const raw = await res.json();
    const list = Array.isArray(raw) ? raw : [raw];
    if (list.length === 0) return null;

    // Store 3x3 grid cells [row 0..2][col 0..2]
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
          precip: cur.precipitation ?? 0,
          code: cur.weather_code ?? 0,
          temp: cur.temperature_2m,
          windKmh: cur.wind_speed_10m ?? 10,
          windDir: cur.wind_direction_10m ?? 0,
        });
      }
      grid.push(row);
    }

    return { grid, dLat, dLon, center: grid[1][1] };
  }

  /**
   * Fetch live RainViewer precipitation radar & infrared satellite tiles
   * and sample actual pixel data around the player's (lat, lon).
   */
  async _fetchRainViewerGrid(centerLat, centerLon) {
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

      const zoom = 6; // ~600 km per 256px tile -> ~2.3 km per pixel
      const { x, y } = this._latLonToTile(centerLat, centerLon, zoom);

      const loadTilePixels = (tileUrl) =>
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
                data: ctx.getImageData(0, 0, canvas.width, canvas.height).data,
                width: canvas.width,
                height: canvas.height,
                zoom,
                tileX: x,
                tileY: y,
              });
            } catch {
              resolve(null);
            }
          };
          img.onerror = () => resolve(null);
          img.src = tileUrl;
        });

      const radarUrl = latestRadar ? `${host}${latestRadar.path}/256/${zoom}/${x}/${y}/2/1_1.png` : null;
      const satUrl = latestSat ? `${host}${latestSat.path}/256/${zoom}/${x}/${y}/0/0_0.png` : null;

      const [radarTile, satTile] = await Promise.all([
        radarUrl ? loadTilePixels(radarUrl) : Promise.resolve(null),
        satUrl ? loadTilePixels(satUrl) : Promise.resolve(null),
      ]);

      if (!radarTile && !satTile) return null;
      return { radarTile, satTile };
    } catch {
      return null;
    }
  }

  _latLonToTile(latDeg, lonDeg, zoom) {
    const n = Math.pow(2, zoom);
    const latClamped = Math.max(-85.0511, Math.min(85.0511, latDeg));
    const latRad = (latClamped * Math.PI) / 180;
    const xf = ((lonDeg + 180) / 360) * n;
    const yf = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
    return {
      x: Math.floor(xf),
      y: Math.floor(yf),
      px: Math.max(0, Math.min(255, Math.floor((xf - Math.floor(xf)) * 256))),
      py: Math.max(0, Math.min(255, Math.floor((yf - Math.floor(yf)) * 256))),
    };
  }

  _sampleTileIntensity(tile, latDeg, lonDeg) {
    if (!tile) return 0;
    const t = this._latLonToTile(latDeg, lonDeg, tile.zoom);
    if (t.x !== tile.tileX || t.y !== tile.tileY) return 0;
    const idx = (t.py * tile.width + t.px) * 4;
    const r = tile.data[idx] || 0;
    const g = tile.data[idx + 1] || 0;
    const b = tile.data[idx + 2] || 0;
    const a = tile.data[idx + 3] || 0;
    if (a < 18) return 0;
    // Combine opacity and luminance for cloud/radar intensity in [0..1]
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

  _rebuildVolumetricClouds(centerLat, centerLon, baseGroundM, meteo, radarData) {
    this.cloudCollection.removeAll();
    this.cloudEntries = [];

    this.radarSourceActive = Boolean(radarData && (radarData.radarTile || radarData.satTile));

    // Update human-readable summary for the expandable info box
    const center = meteo?.center;
    if (center) {
      this.cloudCoverPct = Math.round(center.total * 100);
      this.windSpeedMs = (center.windKmh || 10) / 3.6;
      this.windDirRad = ((center.windDir || 0) * Math.PI) / 180;
      const cond = WMO_LABELS[center.code] || (this.cloudCoverPct > 65 ? 'Cloudy' : this.cloudCoverPct > 25 ? 'Partly Cloudy' : 'Clear');
      const tempPart = Number.isFinite(center.temp) ? ` · ${Math.round(center.temp)}°C` : '';
      const radarTag = this.radarSourceActive ? ' (Radar)' : '';
      this.summaryText = `${cond} · ${this.cloudCoverPct}%${tempPart}${radarTag}`;
    } else if (this.radarSourceActive) {
      this.summaryText = 'Live Radar Active';
    } else {
      this.summaryText = 'Clear';
    }

    // Seeded PRNG keyed to geographic cell so cloud puffs sit naturally without flickering
    let seed = Math.abs(Math.floor(centerLat * 1000) * 73856093 ^ Math.floor(centerLon * 1000) * 19349663) || 1337;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    // Sample a real geographic sky grid (~26 km x 26 km) centered on the player
    const gridN = this.isMobile ? 7 : 9;
    const spanKm = 26;
    const cosLat = Math.max(0.15, Math.cos((centerLat * Math.PI) / 180));
    const stepLat = (spanKm / gridN) / 111.32;
    const stepLon = (spanKm / gridN) / (111.32 * cosLat);

    for (let r = 0; r < gridN; r++) {
      for (let c = 0; c < gridN; c++) {
        const jLat = (rand() - 0.5) * stepLat * 0.65;
        const jLon = (rand() - 0.5) * stepLon * 0.65;
        const lat = centerLat + (r - (gridN - 1) / 2) * stepLat + jLat;
        const lon = centerLon + (c - (gridN - 1) / 2) * stepLon + jLon;

        const m = this._sampleMeteoBilinear(meteo, lat, lon, centerLat, centerLon);
        const radarRain = this._sampleTileIntensity(radarData?.radarTile, lat, lon);
        const satCloud = this._sampleTileIntensity(radarData?.satTile, lat, lon);

        // Fuse live radar precipitation + IR satellite clouds + spatial Open-Meteo cloud layers
        const lowDensity = Math.max(m.low, radarRain * 1.15, satCloud * 0.75);
        const midDensity = Math.max(m.mid, satCloud * 0.9);
        const highDensity = m.high;
        const isRainCell = radarRain > 0.14 || m.precip > 0.25;

        // Low cumulus / rain cloud layer (1,100 m – 1,900 m above ground)
        if (lowDensity > 0.18 && rand() < Math.min(0.95, lowDensity * 1.1)) {
          const alt = baseGroundM + 1150 + rand() * 750;
          const widthM = (1200 + lowDensity * 1700) * (0.8 + rand() * 0.45);
          const heightM = (420 + lowDensity * 480) * (0.85 + rand() * 0.35);
          const baseBright = isRainCell ? 0.52 - radarRain * 0.16 : 0.94 - lowDensity * 0.12;
          const cloud = this.cloudCollection.add({
            position: Cesium.Cartesian3.fromDegrees(lon, lat, alt),
            scale: new Cesium.Cartesian2(widthM, heightM),
            maximumSize: new Cesium.Cartesian3(45, 22, 16),
            slice: 0.32 + rand() * 0.35,
            brightness: baseBright,
            color: Cesium.Color.WHITE,
          });
          this.cloudEntries.push({ cloud, baseBrightness: baseBright, isRain: isRainCell });
        }

        // Mid-altitude altocumulus layer (2,900 m – 4,300 m above ground)
        if (midDensity > 0.24 && rand() < Math.min(0.85, midDensity * 0.95)) {
          const alt = baseGroundM + 2900 + rand() * 1400;
          const widthM = (1600 + midDensity * 1900) * (0.8 + rand() * 0.4);
          const heightM = 360 + midDensity * 340;
          const baseBright = isRainCell ? 0.62 : 0.96;
          const cloud = this.cloudCollection.add({
            position: Cesium.Cartesian3.fromDegrees(lon, lat, alt),
            scale: new Cesium.Cartesian2(widthM, heightM),
            maximumSize: new Cesium.Cartesian3(55, 24, 14),
            slice: 0.4 + rand() * 0.28,
            brightness: baseBright,
            color: Cesium.Color.WHITE,
          });
          this.cloudEntries.push({ cloud, baseBrightness: baseBright, isRain: isRainCell });
        }

        // High thin cirrus layer (5,800 m – 7,400 m above ground)
        if (!this.isMobile && highDensity > 0.35 && rand() < highDensity * 0.65) {
          const alt = baseGroundM + 5800 + rand() * 1600;
          const widthM = 2400 + highDensity * 2200;
          const heightM = 240 + highDensity * 180;
          const cloud = this.cloudCollection.add({
            position: Cesium.Cartesian3.fromDegrees(lon, lat, alt),
            scale: new Cesium.Cartesian2(widthM, heightM),
            maximumSize: new Cesium.Cartesian3(70, 28, 10),
            slice: 0.48 + rand() * 0.2,
            brightness: 1.0,
            color: new Cesium.Color(0.96, 0.98, 1.0, 0.85),
          });
          this.cloudEntries.push({ cloud, baseBrightness: 0.98, isRain: false });
        }
      }
    }

    this.updateLighting(this._lastSunElev, 1.0);
  }

  /**
   * Gently animate volumetric cloud texture drift in real wind and match real solar lighting.
   */
  update(dt, sunElev, playerScale) {
    // Hide local cumulus dome at extreme planetary space altitudes (> 250x) so globe stays clean
    const showClouds = playerScale <= 250;
    if (this.cloudCollection.show !== showClouds) {
      this.cloudCollection.show = showClouds;
    }
    if (!showClouds) return;

    // Subtle real-wind billowing drift inside volumetric noise
    const drift = Math.min(dt, 0.05) * Math.max(0.08, this.windSpeedMs * 0.025);
    this._noiseOffset.x += Math.sin(this.windDirRad) * drift;
    this._noiseOffset.y += Math.cos(this.windDirRad) * drift;
    this.cloudCollection.noiseOffset = this._noiseOffset;

    if (Math.abs(sunElev - this._lastSunElev) > 0.015) {
      this.updateLighting(sunElev, playerScale);
    }
  }

  updateLighting(sunElev, playerScale = 1.0) {
    this._lastSunElev = sunElev;
    if (this.cloudEntries.length === 0) return;

    const dayFactor = Cesium.Math.clamp((sunElev + 0.08) / 0.36, 0, 1);
    const twilightFactor = Math.exp(-Math.pow((sunElev - 0.03) / 0.16, 2));

    // Sunlit white by day, warm sunset amber/rose at twilight, moody moonlit navy-grey at night
    const r = Math.min(1, 0.16 + 0.82 * dayFactor + 0.24 * twilightFactor);
    const g = Math.min(1, 0.20 + 0.78 * dayFactor + 0.05 * twilightFactor);
    const b = Math.min(1, 0.32 + 0.66 * dayFactor - 0.12 * twilightFactor);

    const stormTint = new Cesium.Color(r * 0.76, g * 0.79, b * 0.86, 1.0);
    const fairTint = new Cesium.Color(r, g, b, 1.0);

    for (const entry of this.cloudEntries) {
      entry.cloud.color = entry.isRain ? stormTint : fairTint;
      entry.cloud.brightness = entry.baseBrightness * (0.28 + 0.72 * dayFactor);
    }
  }
}
