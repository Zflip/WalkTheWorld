/**
 * WalkTheWorld — Global Synchronized King of the Hill (KOTH) Event Engine
 *
 * Every 10 minutes on the hour (:00, :10, :20, :30, :40, :50 UTC):
 *   - Starts automatically whenever at least 2 players are online in the Public World.
 *   - Deterministically picks a random spot worldwide that is strictly NOT a Gray Zone,
 *     then queries real elevation across a 37-point 500 m radius grid to find the exact
 *     HIGHEST POINT within 500 m as the Hill center!
 *   - Creates a 10 m radius capturable zone on the hilltop + a towering 850 km light beacon
 *     visible all the way from global/planetary scale!
 *   - Tracks every player's hold time in real time over multiplayer:
 *       * Contested when 2+ players stand inside the 10 m radius
 *       * Instant mathematical clinch end whenever `leaderHold > secondHold + remainingSec`
 *         (impossible for anyone else to win!)
 *       * Winner receives +1 🪙 Sheckle (persisted in localStorage & displayed in HUD)!
 */

import { STORAGE_KEYS } from './config.js?v=59';

const Cesium = window.Cesium;

const SLOT_DURATION_MS = 10 * 60 * 1000; // 10 minutes per event
const CAPTURE_RADIUS_M = 10.0;           // 10 m capture zone radius
const PEAK_SEARCH_RADIUS_M = 500.0;      // Find highest point within 500 m
const HOUSE_SEARCH_RADIUS_M = 220.0;     // Search for nearby house roofs around the peak

const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

const HOUSE_PRIORITY_TYPES = new Set([
  'house',
  'detached',
  'villa',
  'bungalow',
  'semidetached_house',
  'terrace',
  'chalet',
  'cabin',
  'residential',
  'farm',
]);

// Diverse global pool of verified 3D-scanned (non-grayzone!) hilly & scenic regions
const KOTH_3D_SEEDS = [
  { name: 'San Francisco Hills, USA', lat: 37.7650, lon: -122.4420 },
  { name: 'Los Angeles Hollywood Hills, USA', lat: 34.1180, lon: -118.3004 },
  { name: 'Seattle Queen Anne, USA', lat: 47.6320, lon: -122.3570 },
  { name: 'New York Central Park, USA', lat: 40.7794, lon: -73.9690 },
  { name: 'Boston Beacon Hill, USA', lat: 42.3588, lon: -71.0670 },
  { name: 'Vancouver Stanley Park, Canada', lat: 49.3017, lon: -123.1417 },
  { name: 'Montreal Mount Royal, Canada', lat: 45.5048, lon: -73.5878 },
  { name: 'Paris Montmartre, France', lat: 48.8867, lon: 2.3431 },
  { name: 'Nice Castle Hill, France', lat: 43.6956, lon: 7.2810 },
  { name: 'Lyon Fourviere Hill, France', lat: 45.7623, lon: 4.8225 },
  { name: 'London Greenwich Hill, UK', lat: 51.4769, lon: -0.0005 },
  { name: 'Edinburgh Calton Hill, Scotland', lat: 55.9553, lon: -3.1825 },
  { name: 'Rome Gianicolo Hill, Italy', lat: 41.8914, lon: 12.4614 },
  { name: 'Florence Piazzale Michelangelo, Italy', lat: 43.7629, lon: 11.2651 },
  { name: 'Naples Vomero Hill, Italy', lat: 40.8436, lon: 14.2386 },
  { name: 'Venice San Giorgio, Italy', lat: 45.4293, lon: 12.3435 },
  { name: 'Barcelona Montjuic, Spain', lat: 41.3640, lon: 2.1656 },
  { name: 'Madrid Retiro / Templo, Spain', lat: 40.4240, lon: -3.7178 },
  { name: 'Lisbon Alfama Castle Hill, Portugal', lat: 38.7139, lon: -9.1334 },
  { name: 'Porto Serra do Pilar, Portugal', lat: 41.1376, lon: -8.6085 },
  { name: 'Zurich Lindenhof / Uetliberg, Switzerland', lat: 47.3728, lon: 8.5408 },
  { name: 'Zell am See / Kaprun Valley, Austria', lat: 47.3235, lon: 12.7965 },
  { name: 'Innsbruck Bergisel, Austria', lat: 47.2490, lon: 11.3995 },
  { name: 'Vienna Kahlenberg, Austria', lat: 48.2756, lon: 16.3338 },
  { name: 'Munich Olympiaberg, Germany', lat: 48.1695, lon: 11.5512 },
  { name: 'Berlin Kreuzberg Viktoriapark, Germany', lat: 52.4878, lon: 13.3816 },
  { name: 'Hamburg Altona Balkon, Germany', lat: 53.5458, lon: 9.9362 },
  { name: 'Prague Petrin Hill, Czechia', lat: 50.0835, lon: 14.3951 },
  { name: 'Budapest Gellert Hill, Hungary', lat: 47.4867, lon: 19.0465 },
  { name: 'Athens Lycabettus Hill, Greece', lat: 37.9819, lon: 23.7431 },
  { name: 'Split Marjan Hill, Croatia', lat: 43.5088, lon: 16.4185 },
  { name: 'Stockholm Sodermalm Heights, Sweden', lat: 59.3204, lon: 18.0620 },
  { name: 'Oslo Ekeberg Hill, Norway', lat: 59.8992, lon: 10.7618 },
  { name: 'Helsinki Observatory Hill, Finland', lat: 60.1618, lon: 24.9518 },
  { name: 'Reykjavik Oskjuhlid, Iceland', lat: 64.1294, lon: -21.9189 },
  { name: 'Tokyo Roppongi / Shibuya Heights, Japan', lat: 35.6604, lon: 139.7292 },
  { name: 'Kyoto Kiyomizu Slope, Japan', lat: 34.9949, lon: 135.7850 },
  { name: 'Yokohama Yamate Bluff, Japan', lat: 35.4372, lon: 139.6512 },
  { name: 'Sydney Observatory Hill, Australia', lat: -33.8595, lon: 151.2047 },
  { name: 'Melbourne Shrine Hill, Australia', lat: -37.8305, lon: 144.9734 },
  { name: 'Auckland Mount Eden, New Zealand', lat: -36.8770, lon: 174.7644 },
  { name: 'Cape Town Signal Hill, South Africa', lat: -33.9178, lon: 18.4027 },
  { name: 'Rio de Janeiro Santa Teresa, Brazil', lat: -22.9219, lon: -43.1856 },
  { name: 'Santiago San Cristobal Hill, Chile', lat: -33.4254, lon: -70.6336 },
  { name: 'Honolulu Punchbowl, Hawaii', lat: 21.3128, lon: -157.8465 },
];

// Deterministic PRNG so every online player computes the exact same KOTH spot for a given 10-min slot!
function seededRand(seed) {
  let t = (seed >>> 0) + 0x6d2b79f5;
  return () => {
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class KingOfTheHillManager {
  constructor(viewer, world, multiplayer, overlays, audio, callbacks = {}) {
    this.viewer = viewer;
    this.world = world;
    this.multiplayer = multiplayer;
    this.overlays = overlays;
    this.audio = audio;
    this.callbacks = callbacks;

    this.sheckles = this._loadSheckles();

    // Active / current 10-minute slot state
    this.slotId = -1;
    this.status = 'waiting'; // 'waiting' | 'loading' | 'active' | 'ended'
    this.hill = null;        // { name, lat, lon, height, baseLat, baseLon, settled3D }
    this.scores = new Map(); // playerId -> { id, name, holdSec, color }
    this.currentHolderId = null;
    this.currentHolderName = '';
    this.isContested = false;
    this.winner = null;      // { id, name, holdSec, reason: 'CLINCH' | 'TIME' }
    this.awardedSlotId = -1;

    this._lastBroadcastMs = 0;
    this._settleTimer = 0;
    this._localInside = false;

    // 3D Visuals: Global-Scale Towering Sky Beacon + Grounded 10 m Platform Skirt + Capture Zone + Labels
    this.beaconLines = this.viewer.scene.primitives.add(new Cesium.PolylineCollection());
    this.beaconBeamCore = null;
    this.beaconBeamGlow = null;
    this.zoneRingLine = null;
    this.zoneGroundRing = null;
    this.zoneCylinder = null;
    this.zoneSkirt = null;
    this.zoneDeck = null;
    this.labelCollection = this.viewer.scene.primitives.add(
      new Cesium.LabelCollection({ scene: this.viewer.scene })
    );
    this.beaconLabel = null;
    this.beaconGlobalLabel = null;
    this._lastRingColorKey = '';
  }

  _loadSheckles() {
    try {
      const n = parseInt(localStorage.getItem(STORAGE_KEYS.SHECKLES), 10);
      return Number.isFinite(n) && n >= 0 ? n : 0;
    } catch {
      return 0;
    }
  }

  _addSheckle(amount = 1) {
    this.sheckles += amount;
    try {
      localStorage.setItem(STORAGE_KEYS.SHECKLES, String(this.sheckles));
    } catch {}
    this.callbacks.onShecklesChange?.(this.sheckles);
  }

  getSheckles() {
    return this.sheckles;
  }

  /**
   * Deterministically queries OpenStreetMap (Overpass) for nearby houses around the hilltop peak.
   * Prioritizes actual houses (house/detached/villa/residential/etc.) closest to the peak so every
   * online player gets the EXACT same house roof!
   */
  async _findNearbyHouse(peakLat, peakLon) {
    const query =
      `[out:json][timeout:6];(` +
      `way["building"~"^(house|detached|residential|semidetached_house|terrace|villa|bungalow|cabin|chalet|farm|apartments|yes)$"]` +
      `(around:${HOUSE_SEARCH_RADIUS_M},${peakLat.toFixed(5)},${peakLon.toFixed(5)});` +
      `);out center tags 50;`;

    for (const endpoint of OVERPASS_MIRRORS) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5500);
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
          body: 'data=' + encodeURIComponent(query),
          signal: ctrl.signal,
        });
        clearTimeout(timer);
        if (!res.ok) continue;
        const json = await res.json();
        const elems = Array.isArray(json?.elements) ? json.elements : [];
        const candidates = [];
        for (const el of elems) {
          const cLat = Number(el?.center?.lat);
          const cLon = Number(el?.center?.lon);
          if (!Number.isFinite(cLat) || !Number.isFinite(cLon)) continue;
          const bType = String(el?.tags?.building || 'yes').toLowerCase();
          if (bType === 'garage' || bType === 'garages' || bType === 'shed' || bType === 'hut' || bType === 'kiosk') {
            continue;
          }
          const isHouse = HOUSE_PRIORITY_TYPES.has(bType);
          const dist = this._distMeters(peakLat, peakLon, cLat, cLon);
          candidates.push({
            id: Number(el.id) || 0,
            lat: cLat,
            lon: cLon,
            bType,
            tier: isHouse ? 0 : 1,
            dist,
          });
        }
        if (candidates.length > 0) {
          // Deterministic sort: real houses first, then closest to the hilltop peak, then OSM ID
          candidates.sort((a, b) => (a.tier - b.tier) || (a.dist - b.dist) || (a.id - b.id));
          return candidates[0];
        }
        return null;
      } catch {
        clearTimeout(timer);
      }
    }
    return null;
  }

  /**
   * Pick a deterministic non-grayzone base spot for `slotId`, find the highest point within
   * 500 m, and if any house is nearby, place the KOTH directly onto that house's roof!
   */
  async _startEventForSlot(slotId) {
    this.slotId = slotId;
    this.status = 'loading';
    this.scores.clear();
    this.currentHolderId = null;
    this.currentHolderName = '';
    this.isContested = false;
    this.winner = null;
    this._clearVisuals();

    // Filter strictly to non-grayzone 3D-scanned seeds
    const validSeeds = KOTH_3D_SEEDS.filter((s) =>
      this.overlays ? !this.overlays.isGrayZone(s.lat, s.lon) : true
    );
    const pool = validSeeds.length > 0 ? validSeeds : KOTH_3D_SEEDS;
    const rng = seededRand(slotId * 7919 + 1337);
    const seed = pool[Math.floor(rng() * pool.length)];

    // Slight deterministic jitter within ±350 m inside the 3D-scanned area
    const cosLat = Math.max(0.2, Math.cos((seed.lat * Math.PI) / 180));
    const jAng = rng() * Math.PI * 2;
    const jRad = rng() * 350;
    const baseLat = seed.lat + (Math.cos(jAng) * jRad) / 111320;
    const baseLon = seed.lon + (Math.sin(jAng) * jRad) / (111320 * cosLat);

    // Build deterministic 37-point radial grid covering 0..500 m radius
    const candidates = [{ lat: baseLat, lon: baseLon }];
    const rings = [
      { r: 150, n: 8 },
      { r: 325, n: 12 },
      { r: 500, n: 16 },
    ];
    for (const ring of rings) {
      for (let i = 0; i < ring.n; i++) {
        const a = (i / ring.n) * Math.PI * 2;
        candidates.push({
          lat: baseLat + (Math.cos(a) * ring.r) / 111320,
          lon: baseLon + (Math.sin(a) * ring.r) / (111320 * cosLat),
        });
      }
    }

    let bestLat = baseLat;
    let bestLon = baseLon;
    let bestElev = 35;

    try {
      const lats = candidates.map((c) => c.lat.toFixed(5)).join(',');
      const lons = candidates.map((c) => c.lon.toFixed(5)).join(',');
      const url = `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`;
      const res = await fetch(url);
      if (res.ok) {
        const json = await res.json();
        const elevs = json?.elevation;
        if (Array.isArray(elevs) && elevs.length === candidates.length) {
          let maxE = -Infinity;
          let maxIdx = 0;
          for (let i = 0; i < elevs.length; i++) {
            const e = Number(elevs[i]);
            if (Number.isFinite(e) && e > maxE) {
              maxE = e;
              maxIdx = i;
            }
          }
          if (Number.isFinite(maxE)) {
            bestLat = candidates[maxIdx].lat;
            bestLon = candidates[maxIdx].lon;
            bestElev = maxE;
          }
        }
      }
    } catch {
      // Deterministic fallback to base spot if elevation API is temporarily offline
    }

    // Abort if slot rolled over while fetching
    if (this.slotId !== slotId) return;

    // Check if there are any houses near the hilltop peak — if so, place KOTH right on a house roof!
    let onHouseRoof = false;
    const nearbyHouse = await this._findNearbyHouse(bestLat, bestLon);
    if (this.slotId !== slotId) return;
    if (nearbyHouse) {
      bestLat = nearbyHouse.lat;
      bestLon = nearbyHouse.lon;
      onHouseRoof = true;
    }

    this.hill = {
      name: onHouseRoof ? `${seed.name} (House Roof)` : seed.name,
      baseName: seed.name,
      lat: bestLat,
      lon: bestLon,
      height: bestElev + (onHouseRoof ? 8.0 : 1.0),
      skirtBottomHeight: bestElev - 24.0,
      perimeterHeights: null,
      baseLat,
      baseLon,
      onHouseRoof,
      settleBand: 0, // 0=unsettled, 1=<2500m, 2=<600m, 3=<180m, 4=<60m
      settled3D: false,
      settledNear3D: false,
    };
    this.status = 'active';
    this._buildVisuals();
    this.audio?.playTeleport();
    this.callbacks.onEventAnnounce?.(
      onHouseRoof
        ? `👑 King of the Hill LIVE on a house roof in ${seed.name}! Hold the 10 m roof zone to win 1 🪙 Sheckle!`
        : `👑 King of the Hill LIVE at ${seed.name}! Hold the 10 m peak to win 1 🪙 Sheckle!`
    );
  }

  _clearVisuals() {
    try { this.beaconLines.removeAll(); } catch {}
    this.beaconBeamCore = null;
    this.beaconBeamGlow = null;
    this.zoneRingLine = null;
    this.zoneGroundRing = null;
    if (this.zoneCylinder && !this.zoneCylinder.isDestroyed()) {
      this.viewer.scene.primitives.remove(this.zoneCylinder);
    }
    this.zoneCylinder = null;
    if (this.zoneSkirt && !this.zoneSkirt.isDestroyed()) {
      this.viewer.scene.primitives.remove(this.zoneSkirt);
    }
    this.zoneSkirt = null;
    if (this.zoneDeck && !this.zoneDeck.isDestroyed()) {
      this.viewer.scene.primitives.remove(this.zoneDeck);
    }
    this.zoneDeck = null;
    if (this.beaconLabel) {
      this.labelCollection.remove(this.beaconLabel);
      this.beaconLabel = null;
    }
    if (this.beaconGlobalLabel) {
      this.labelCollection.remove(this.beaconGlobalLabel);
      this.beaconGlobalLabel = null;
    }
    this._lastRingColorKey = '';
  }

  /**
   * Builds a solid grounded circular platform skirt extending from `hill.height` straight DOWNWARDS
   * all the way into the terrain/house below so edges NEVER float in mid-air on steep hills or roofs!
   */
  _createGroundedSkirtPrimitive(lat, lon, topH, bottomH, beamCol) {
    const skirtHeight = Math.max(8.0, Math.min(52.0, topH - bottomH));
    const midH = topH - skirtHeight * 0.5;
    const skirtMatrix = Cesium.Transforms.eastNorthUpToFixedFrame(
      Cesium.Cartesian3.fromDegrees(lon, lat, midH)
    );

    // Solid dark architectural pedestal wall tinted slightly with team/capture status color
    const wallCol = Cesium.Color.lerp(
      Cesium.Color.fromCssColorString('#141b29'),
      beamCol,
      0.24,
      new Cesium.Color()
    ).withAlpha(0.92);

    return this.viewer.scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({
          geometry: new Cesium.CylinderGeometry({
            length: skirtHeight,
            topRadius: CAPTURE_RADIUS_M,
            bottomRadius: CAPTURE_RADIUS_M + 0.55, // Subtle sturdy outward batter down into the ground
            slices: 40,
            vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
          }),
          attributes: {
            color: Cesium.ColorGeometryInstanceAttribute.fromColor(wallCol),
          },
        }),
        appearance: new Cesium.PerInstanceColorAppearance({
          translucent: true,
          closed: false,
          renderState: {
            depthTest: { enabled: true },
            depthMask: true,
          },
        }),
        modelMatrix: skirtMatrix,
        allowPicking: false,
        asynchronous: false,
      })
    );
  }

  _buildVisuals(colorCss = '#facc15') {
    if (!this.hill) return;
    this._clearVisuals();
    const { lat, lon, height } = this.hill;
    const skirtBottom = Number.isFinite(this.hill.skirtBottomHeight)
      ? Math.min(height - 10.0, this.hill.skirtBottomHeight)
      : height - 26.0;

    // 1. Global-Scale Towering Sky Beacon (rises 850 km straight up so you see it from SPACE!)
    const basePos = Cesium.Cartesian3.fromDegrees(lon, lat, Math.max(-50, height));
    const midPos  = Cesium.Cartesian3.fromDegrees(lon, lat, height + 25000);
    const topPos  = Cesium.Cartesian3.fromDegrees(lon, lat, height + 850000);

    const beamCol = Cesium.Color.fromCssColorString(colorCss);
    this.beaconBeamGlow = this.beaconLines.add({
      positions: [basePos, midPos, topPos],
      width: 14,
      material: Cesium.Material.fromType('PolylineGlow', {
        glowPower: 0.45,
        color: beamCol.withAlpha(0.88),
      }),
    });
    this.beaconBeamCore = this.beaconLines.add({
      positions: [basePos, midPos, topPos],
      width: 4,
      material: Cesium.Material.fromType('Color', {
        color: Cesium.Color.WHITE.withAlpha(0.95),
      }),
    });

    // 2. Crisp 10 m Radius Top Capture Ring + Vertical Support Ribs extending straight down into the ground
    const ringPts = [];
    const groundRingPts = [];
    const segs = 40;
    const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
    const pHeights = this.hill.perimeterHeights;

    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const rLat = lat + (Math.cos(a) * CAPTURE_RADIUS_M) / 111320;
      const rLon = lon + (Math.sin(a) * CAPTURE_RADIUS_M) / (111320 * cosLat);
      const topPt = Cesium.Cartesian3.fromDegrees(rLon, rLat, height + 0.14);
      ringPts.push(topPt);

      const gH = Array.isArray(pHeights) && pHeights.length === segs
        ? pHeights[i % segs]
        : skirtBottom;
      groundRingPts.push(Cesium.Cartesian3.fromDegrees(rLon, rLat, Math.min(height - 0.05, gH + 0.22)));

      // Add 8 glowing vertical edge ribs extending downward from the platform rim straight into the ground
      if (i < segs && i % 5 === 0) {
        const botPt = Cesium.Cartesian3.fromDegrees(rLon, rLat, Math.min(height - 2.0, gH - 2.5));
        this.beaconLines.add({
          positions: [topPt, botPt],
          width: 3,
          material: Cesium.Material.fromType('Color', {
            color: beamCol.withAlpha(0.72),
          }),
        });
      }
    }

    this.zoneRingLine = this.beaconLines.add({
      positions: ringPts,
      width: 6,
      material: Cesium.Material.fromType('PolylineGlow', {
        glowPower: 0.35,
        color: beamCol.withAlpha(0.96),
      }),
    });

    if (Array.isArray(pHeights) && pHeights.length === segs) {
      this.zoneGroundRing = this.beaconLines.add({
        positions: groundRingPts,
        width: 3,
        material: Cesium.Material.fromType('Color', {
          color: beamCol.withAlpha(0.55),
        }),
      });
    }

    // 3a. Solid Downward-Extended Platform Skirt (extends platform edges all the way down into the ground/house!)
    this.zoneSkirt = this._createGroundedSkirtPrimitive(lat, lon, height, skirtBottom, beamCol);

    // 3b. Subtle Glowing Top Capture Deck flush at hill.height
    const deckMatrix = Cesium.Transforms.eastNorthUpToFixedFrame(
      Cesium.Cartesian3.fromDegrees(lon, lat, height + 0.04)
    );
    this.zoneDeck = this.viewer.scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({
          geometry: new Cesium.CylinderGeometry({
            length: 0.14,
            topRadius: CAPTURE_RADIUS_M,
            bottomRadius: CAPTURE_RADIUS_M,
            slices: 40,
            vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
          }),
          attributes: {
            color: Cesium.ColorGeometryInstanceAttribute.fromColor(beamCol.withAlpha(0.22)),
          },
        }),
        appearance: new Cesium.PerInstanceColorAppearance({
          translucent: true,
          closed: true,
        }),
        modelMatrix: deckMatrix,
        allowPicking: false,
        asynchronous: false,
      })
    );

    // 3c. Translucent Upper Capture Energy Wall (4.5 m tall above the platform/roof)
    const cylMatrix = Cesium.Transforms.eastNorthUpToFixedFrame(
      Cesium.Cartesian3.fromDegrees(lon, lat, height + 2.25)
    );
    this.zoneCylinder = this.viewer.scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({
          geometry: new Cesium.CylinderGeometry({
            length: 4.5,
            topRadius: CAPTURE_RADIUS_M,
            bottomRadius: CAPTURE_RADIUS_M,
            slices: 40,
            vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
          }),
          attributes: {
            color: Cesium.ColorGeometryInstanceAttribute.fromColor(beamCol.withAlpha(0.16)),
          },
        }),
        appearance: new Cesium.PerInstanceColorAppearance({
          translucent: true,
          closed: false,
        }),
        modelMatrix: cylMatrix,
        allowPicking: false,
        asynchronous: false,
      })
    );

    // 4. Local Street-Level + Global-Scale Crown Beacon Labels
    const labelTitle = this.hill.onHouseRoof
      ? `👑 KOTH ROOFTOP · ${this.hill.baseName}`
      : `👑 KING OF THE HILL · ${this.hill.name}`;
    this.beaconLabel = this.labelCollection.add({
      position: Cesium.Cartesian3.fromDegrees(lon, lat, height + 12),
      text: labelTitle,
      font: '700 13px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      fillColor: Cesium.Color.fromCssColorString('#fef08a'),
      outlineColor: Cesium.Color.BLACK,
      outlineWidth: 3,
      style: Cesium.LabelStyle.FILL_AND_OUTLINE,
      showBackground: true,
      backgroundColor: Cesium.Color.fromCssColorString('rgba(11, 16, 28, 0.84)'),
      backgroundPadding: new Cesium.Cartesian2(8, 5),
      horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
      verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
      distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 45000),
      disableDepthTestDistance: 12000,
    });
    this.beaconGlobalLabel = this.labelCollection.add({
      position: Cesium.Cartesian3.fromDegrees(lon, lat, height + 850000),
      text: `👑 KOTH · ${this.hill.baseName || this.hill.name}`,
      font: '800 13px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      fillColor: Cesium.Color.fromCssColorString('#fef08a'),
      outlineColor: Cesium.Color.BLACK,
      outlineWidth: 3,
      style: Cesium.LabelStyle.FILL_AND_OUTLINE,
      showBackground: true,
      backgroundColor: Cesium.Color.fromCssColorString('rgba(11, 16, 28, 0.88)'),
      backgroundPadding: new Cesium.Cartesian2(9, 5),
      horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
      verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
      distanceDisplayCondition: new Cesium.DistanceDisplayCondition(30000, 1e9),
    });

    this._lastRingColorKey = colorCss;
  }

  /**
   * Merge incoming KOTH score / early-clinch win broadcasts from online peers.
   */
  receiveNetworkUpdate(data) {
    if (!data || data.slot !== this.slotId) return;

    if (data.pid && Number.isFinite(data.sec)) {
      const prev = this.scores.get(data.pid);
      const nextSec = Math.max(prev ? prev.holdSec : 0, data.sec);
      this.scores.set(data.pid, {
        id: data.pid,
        name: data.name || prev?.name || 'Explorer',
        holdSec: nextSec,
        color: data.color || prev?.color || '#3b82f6',
      });
    }

    if (data.win && this.status === 'active') {
      this._finishEvent(data.win, data.reason || 'CLINCH');
    }
  }

  _finishEvent(winnerObj, reason = 'TIME') {
    if (this.status === 'ended') return;
    this.status = 'ended';
    this.winner = {
      id: winnerObj?.id || null,
      name: winnerObj?.name || 'No Winner',
      holdSec: Number((winnerObj?.holdSec || 0).toFixed(1)),
      reason,
    };

    if (this.winner.id && this.winner.id === this.multiplayer?.playerId && this.awardedSlotId !== this.slotId) {
      this.awardedSlotId = this.slotId;
      this._addSheckle(1);
      this.audio?.playDroneArmChime();
      this.callbacks.onEventAnnounce?.(
        reason === 'CLINCH'
          ? `👑 VICTORY (UNBEATABLE LEAD)! You won +1 🪙 Sheckle!`
          : `👑 KING OF THE HILL WINNER! You earned +1 🪙 Sheckle!`
      );
    } else if (this.winner.id) {
      this.callbacks.onEventAnnounce?.(
        reason === 'CLINCH'
          ? `👑 ${this.winner.name} clinched King of the Hill early and won 1 🪙 Sheckle!`
          : `👑 ${this.winner.name} won King of the Hill (+1 🪙 Sheckle)!`
      );
    }

    this._clearVisuals();
  }

  _distMeters(lat1, lon1, lat2, lon2) {
    const cosLat = Math.max(0.15, Math.cos(((lat1 + lat2) * 0.5 * Math.PI) / 180));
    return Math.hypot((lat2 - lat1) * 111320, (lon2 - lon1) * 111320 * cosLat);
  }

  /**
   * Samples real Google Photorealistic 3D Tiles at the center (5-point roof-ridge max if on a house!)
   * and around the full 10 m perimeter so:
   *   1. The KOTH platform locks flush onto the exact roof peak or hilltop (NEVER floats mid-air!)
   *   2. The platform skirt & vertical ribs extend straight downward past the lowest surrounding ground!
   */
  _settleHillTo3DTiles(player, targetBand) {
    if (!this.hill) return;
    const { lat, lon, onHouseRoof } = this.hill;
    const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
    const excl = player.avatar.getExcludedObjects();

    const sampleAt = (sLat, sLon) => {
      const c = new Cesium.Cartographic(
        Cesium.Math.toRadians(sLon),
        Cesium.Math.toRadians(sLat),
        0
      );
      return this.world.sampleGroundHeight(c, excl, null);
    };

    // Sample center + 4 roof-ridge cross points (2.8 m) so house roofs lock to the true roof peak
    const centerSamples = [sampleAt(lat, lon)];
    if (onHouseRoof || targetBand >= 3) {
      const dLat = 2.8 / 111320;
      const dLon = 2.8 / (111320 * cosLat);
      centerSamples.push(
        sampleAt(lat + dLat, lon),
        sampleAt(lat - dLat, lon),
        sampleAt(lat, lon + dLon),
        sampleAt(lat, lon - dLon)
      );
    }

    const validCenter = centerSamples.filter((h) => Number.isFinite(h));
    if (validCenter.length === 0) return;

    // On a house roof take the highest roof ridge; on open hilltop take center/median-high
    const newTopH = onHouseRoof
      ? Math.max(...validCenter)
      : validCenter[0];

    // Sample 20 perimeter points around the 10 m edge to measure the exact drop to the ground!
    let minPerimH = newTopH;
    const segs = 40;
    const rawPerim = new Array(20);
    let anyPerim = false;
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      const rLat = lat + (Math.cos(a) * CAPTURE_RADIUS_M) / 111320;
      const rLon = lon + (Math.sin(a) * CAPTURE_RADIUS_M) / (111320 * cosLat);
      const h = sampleAt(rLat, rLon);
      if (Number.isFinite(h)) {
        rawPerim[i] = h;
        anyPerim = true;
        if (h < minPerimH) minPerimH = h;
      } else {
        rawPerim[i] = null;
      }
    }

    let perimeterHeights = this.hill.perimeterHeights;
    if (anyPerim) {
      perimeterHeights = new Array(segs);
      for (let i = 0; i < 20; i++) {
        const h0 = Number.isFinite(rawPerim[i]) ? rawPerim[i] : minPerimH;
        const h1 = Number.isFinite(rawPerim[(i + 1) % 20]) ? rawPerim[(i + 1) % 20] : h0;
        perimeterHeights[i * 2] = h0;
        perimeterHeights[i * 2 + 1] = 0.5 * (h0 + h1);
      }
    }

    const newBottomH = Math.min(newTopH - 10.0, minPerimH - 4.5);
    const heightChanged = Math.abs(newTopH - this.hill.height) > 0.35;
    const bottomChanged = Math.abs(newBottomH - (this.hill.skirtBottomHeight ?? newTopH - 24)) > 0.8;
    const bandImproved = targetBand > this.hill.settleBand;

    if (bandImproved || heightChanged || bottomChanged) {
      this.hill.height = newTopH;
      this.hill.skirtBottomHeight = newBottomH;
      this.hill.perimeterHeights = perimeterHeights;
      this.hill.settleBand = Math.max(this.hill.settleBand, targetBand);
      this.hill.settled3D = true;
      if (targetBand >= 4) this.hill.settledNear3D = true;
      this._buildVisuals(this._lastRingColorKey || '#facc15');
    }
  }

  /**
   * Called every animation frame from app.js.
   */
  update(dt, player, combatDead = false, inDrone = false) {
    if (this.world.mode === 'demo' || !player) return;
    const safeDt = Math.min(dt, 0.05);
    const nowMs = Date.now();
    const curSlot = Math.floor(nowMs / SLOT_DURATION_MS);
    const slotEndMs = (curSlot + 1) * SLOT_DURATION_MS;
    const remSec = Math.max(0, (slotEndMs - nowMs) / 1000);

    const onlineCount = this.multiplayer?.getOnlineCount?.() || 1;

    // Roll over to a brand new 10-minute slot on the hour (:00, :10, :20, :30, :40, :50)
    if (curSlot !== this.slotId) {
      if (this.status === 'active' && this.slotId !== -1) {
        // Finish previous slot by highest hold time if not already clinched
        const sortedPrev = this._getSortedScores();
        this._finishEvent(sortedPrev[0] || null, 'TIME');
      }
      this.slotId = curSlot;
      this.status = 'waiting';
      this.hill = null;
      this.winner = null;
      this.scores.clear();
      this._clearVisuals();
    }

    // Only start an event when at least 2 players are online!
    if (this.status === 'waiting') {
      if (onlineCount >= 2 && remSec > 15) {
        this._startEventForSlot(curSlot);
      }
      return;
    }

    if (this.status !== 'active' || !this.hill) return;

    // 1. Progressively lock hilltop / house-roof height & downward perimeter skirt onto real Google 3D Tiles!
    const pLat = Cesium.Math.toDegrees(player.latRad);
    const pLon = Cesium.Math.toDegrees(player.lonRad);
    const distToHill = this._distMeters(pLat, pLon, this.hill.lat, this.hill.lon);

    const targetBand =
      distToHill < 60 ? 4 :
      distToHill < 180 ? 3 :
      distToHill < 600 ? 2 :
      distToHill < 2500 ? 1 : 0;

    if (targetBand > 0) {
      this._settleTimer += safeDt;
      const interval = targetBand > this.hill.settleBand ? 0.3 : 1.6;
      if (this._settleTimer >= interval) {
        this._settleTimer = 0;
        this._settleHillTo3DTiles(player, targetBand);
      }
    }

    // 2. Check which players are currently inside the 10 m capture zone!
    const inZone = [];
    const vertMin = this.hill.settledNear3D ? -3.5 : -14.0;
    const vertMax = this.hill.settledNear3D ? 8.0 : 14.0;
    const localDz = player.feetHeight - this.hill.height;
    const localEligible =
      !combatDead &&
      !inDrone &&
      !player.flyMode &&
      player.scale <= 2.5 &&
      distToHill <= CAPTURE_RADIUS_M &&
      localDz >= vertMin &&
      localDz <= vertMax;

    if (localEligible) {
      inZone.push({
        id: this.multiplayer.playerId,
        name: this.multiplayer.playerName,
        color: this.multiplayer.playerColor,
        isLocal: true,
      });
    }

    if (this.multiplayer?.remotes) {
      for (const r of this.multiplayer.remotes.values()) {
        if (r.hp <= 0 || r.scale > 2.5) continue;
        const rLat = Cesium.Math.toDegrees(r.latRad);
        const rLon = Cesium.Math.toDegrees(r.lonRad);
        const rDist = this._distMeters(rLat, rLon, this.hill.lat, this.hill.lon);
        const rDz = r.feetHeight - this.hill.height;
        if (rDist <= CAPTURE_RADIUS_M && rDz >= vertMin && rDz <= vertMax) {
          inZone.push({ id: r.id, name: r.name, color: r.color, isLocal: false });
        }
      }
    }

    this.isContested = inZone.length >= 2;
    const prevLocalInside = this._localInside;
    this._localInside = localEligible;
    if (localEligible && !prevLocalInside) {
      this.audio?.playToggle(true);
    }

    // Award hold time only when a single uncontested player holds the 10 m zone!
    if (inZone.length === 1) {
      const holder = inZone[0];
      this.currentHolderId = holder.id;
      this.currentHolderName = holder.name;
      const entry = this.scores.get(holder.id) || {
        id: holder.id,
        name: holder.name,
        holdSec: 0,
        color: holder.color,
      };
      entry.name = holder.name;
      entry.holdSec += safeDt;
      this.scores.set(holder.id, entry);
    } else {
      this.currentHolderId = null;
      this.currentHolderName = '';
    }

    // Update capture ring & beacon color dynamically (Green=You, Red=Enemy, Orange=Contested, Gold=Open)
    const desiredColor = this.isContested
      ? '#fb923c'
      : this.currentHolderId === this.multiplayer?.playerId
        ? '#22c55e'
        : this.currentHolderId
          ? '#ef4444'
          : '#facc15';
    if (desiredColor !== this._lastRingColorKey && this.beaconLines) {
      this._buildVisuals(desiredColor);
    }

    // 3. Broadcast local hold score periodically (~1 Hz) so all players stay synced
    if (nowMs - this._lastBroadcastMs >= 1000 && this.multiplayer?.broadcastKothUpdate) {
      this._lastBroadcastMs = nowMs;
      const myScore = this.scores.get(this.multiplayer.playerId);
      if (myScore && myScore.holdSec > 0) {
        this.multiplayer.broadcastKothUpdate({
          slot: this.slotId,
          pid: this.multiplayer.playerId,
          name: this.multiplayer.playerName,
          color: this.multiplayer.playerColor,
          sec: Number(myScore.holdSec.toFixed(2)),
        });
      }
    }

    // 4. Instant Mathematical Clinch Check (if impossible for ANY other player to win -> END IMMEDIATELY!)
    const sorted = this._getSortedScores();
    const leader = sorted[0];
    const runnerUpSec = sorted[1] ? sorted[1].holdSec : 0;

    if (leader && leader.holdSec > runnerUpSec + remSec) {
      // Unbeatable mathematical lead (e.g. 5:01 held with 4:59 left -> instant victory!)
      this.multiplayer?.broadcastKothUpdate?.({
        slot: this.slotId,
        win: { id: leader.id, name: leader.name, holdSec: leader.holdSec },
        reason: 'CLINCH',
      });
      this._finishEvent(leader, 'CLINCH');
      return;
    }

    if (remSec <= 0.1) {
      this._finishEvent(leader || null, 'TIME');
    }
  }

  _getSortedScores() {
    const arr = Array.from(this.scores.values());
    arr.sort((a, b) => b.holdSec - a.holdSec);
    return arr;
  }

  getHudState(player) {
    const nowMs = Date.now();
    const curSlot = Math.floor(nowMs / SLOT_DURATION_MS);
    const slotEndMs = (curSlot + 1) * SLOT_DURATION_MS;
    const remSec = Math.max(0, Math.ceil((slotEndMs - nowMs) / 1000));
    const mm = String(Math.floor(remSec / 60)).padStart(2, '0');
    const ss = String(remSec % 60).padStart(2, '0');
    const onlineCount = this.multiplayer?.getOnlineCount?.() || 1;
    const sorted = this._getSortedScores();
    const leader = sorted[0] || null;

    let distMeters = Infinity;
    let distText = '';
    if (this.hill && player) {
      distMeters = this._distMeters(
        Cesium.Math.toDegrees(player.latRad),
        Cesium.Math.toDegrees(player.lonRad),
        this.hill.lat,
        this.hill.lon
      );
      distText = distMeters < 1000 ? `${Math.round(distMeters)} m` : `${(distMeters / 1000).toFixed(1)} km`;
    }

    return {
      status: this.status,
      timeLeftText: `${mm}:${ss}`,
      onlineCount,
      hill: this.hill,
      distMeters,
      distText,
      leader,
      isContested: this.isContested,
      localInside: this._localInside,
      holderName: this.currentHolderName,
      winner: this.winner,
      sheckles: this.sheckles,
    };
  }
}
