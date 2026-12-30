/**
 * WalkTheWorld V2 — Real-Time OpenFreeMap Planet Vector Data & Semantic Map Engine
 *
 * Streams live weekly-updated Planet OSM Vector Tiles (.pbf MVT) directly from
 * OpenFreeMap (100% free, zero API key, CORS *, sub-meter Z14 vector precision!)
 * and builds:
 *   1. Pixel-Accurate 1024x1024 GPU Semantic Atlas Texture (R = Water, G = Forest/Park, B = Road)
 *      -> Drives razor-sharp down-to-the-pixel 3D Water separation (oceans, lakes, canals & tiny creeks!),
 *         real-time biome detection (Water / Forest / Road / Building / Normal Land),
 *         surface-aware footstep audio, roadside car spawning, and shoreline boat spawning!
 *   2. Instant Real-World POI Catalog (Cafes, Restaurants, Parks, Landmarks, Shops, Stations...)
 *      -> Powers live Google-Maps-style Quests ("Visit Nearest Cafe / Park / Landmark") anywhere on Earth!
 *   3. Exact Building Footprints & Road Polylines ready for interiors & traffic!
 */

import * as THREE from 'three';
import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';
import { haversineMeters, latLonToTile, tileToLatLonBounds } from './geo.js';

const PLANET_TILEJSON_URL = 'https://tiles.openfreemap.org/planet';
const FALLBACK_TILE_TEMPLATE = 'https://tiles.openfreemap.org/planet/20261227_080001_pt/{z}/{x}/{y}.pbf';

const ATLAS_SIZE = 1280; // Exact 5 x 256 integer pixels per Z14 tile -> ZERO fractional tile seams!
const BLD_MASK_SIZE = 640; // Exact 5 x 128 integer pixels per Z14 tile!
const WATER_ZOOM = 14;
const TILE_GRID_RADIUS = 2; // 5x5 Z14 tiles (~7-12 km wide seamless water/forest/road/POI coverage!)

const POI_CATEGORY_MAP = {
  cafe: { cat: 'cafe', label: 'Cafe', icon: '☕' },
  coffee: { cat: 'cafe', label: 'Cafe', icon: '☕' },
  bakery: { cat: 'cafe', label: 'Bakery', icon: '🥐' },
  restaurant: { cat: 'restaurant', label: 'Restaurant', icon: '🍽️' },
  fast_food: { cat: 'restaurant', label: 'Food Spot', icon: '🍔' },
  bar: { cat: 'bar', label: 'Bar / Pub', icon: '🍻' },
  pub: { cat: 'bar', label: 'Pub', icon: '🍻' },
  park: { cat: 'park', label: 'Park', icon: '🌳' },
  garden: { cat: 'park', label: 'Garden', icon: '🌿' },
  nature_reserve: { cat: 'park', label: 'Nature Reserve', icon: '🌲' },
  museum: { cat: 'landmark', label: 'Museum', icon: '🏛️' },
  attraction: { cat: 'landmark', label: 'Landmark', icon: '⭐' },
  monument: { cat: 'landmark', label: 'Monument', icon: '🗿' },
  castle: { cat: 'landmark', label: 'Castle', icon: '🏰' },
  viewpoint: { cat: 'landmark', label: 'Viewpoint', icon: '🔭' },
  gallery: { cat: 'landmark', label: 'Gallery', icon: '🖼️' },
  theatre: { cat: 'landmark', label: 'Theatre', icon: '🎭' },
  cinema: { cat: 'landmark', label: 'Cinema', icon: '🎬' },
  stadium: { cat: 'landmark', label: 'Stadium', icon: '🏟️' },
  supermarket: { cat: 'shop', label: 'Market', icon: '🛒' },
  grocery: { cat: 'shop', label: 'Market', icon: '🛒' },
  shop: { cat: 'shop', label: 'Shop', icon: '🛍️' },
  mall: { cat: 'shop', label: 'Mall', icon: '🛍️' },
  railway: { cat: 'transit', label: 'Station', icon: '🚆' },
  station: { cat: 'transit', label: 'Station', icon: '🚆' },
  ferry_terminal: { cat: 'transit', label: 'Ferry Pier', icon: '⛴️' },
  library: { cat: 'landmark', label: 'Library', icon: '📚' },
  university: { cat: 'landmark', label: 'University', icon: '🎓' },
  hospital: { cat: 'service', label: 'Hospital', icon: '🏥' },
  fuel: { cat: 'service', label: 'Gas Station', icon: '⛽' },
  beach: { cat: 'park', label: 'Beach', icon: '🏖️' },
};

function classifyPoi(props) {
  const rawSub = String(props?.subclass || '').toLowerCase();
  const rawCls = String(props?.class || '').toLowerCase();
  return POI_CATEGORY_MAP[rawSub] || POI_CATEGORY_MAP[rawCls] || null;
}

export class WorldMapDataEngine {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;

    this.tileTemplate = FALLBACK_TILE_TEMPLATE;
    this._tileJsonPromise = this._resolveTileTemplate();

    // LRU decoded tile cache: "z/x/y" -> { z, x, y, water, waterways, forests, roads, buildings, pois }
    this._tileCache = new Map();
    this._inFlight = new Map();

    // Active 3x3 Z14 semantic atlas bounds & GPU texture
    this.centerTileX = -1;
    this.centerTileY = -1;
    this.bounds = { latMin: 0, latMax: 0, lonMin: 0, lonMax: 0, ready: false };
    this.mercBounds = { xMin: 0, xMax: 1, yMin: 0, yMax: 1 };

    // Primary GPU Semantic Canvas (R = Water, G = Forest/Park, B = Road, A = 255 always!)
    this.canvas = document.createElement('canvas');
    this.canvas.width = ATLAS_SIZE;
    this.canvas.height = ATLAS_SIZE;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.ctx.fillStyle = '#000000';
    this.ctx.fillRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);

    this.pixels = new Uint8ClampedArray(ATLAS_SIZE * ATLAS_SIZE * 4);
    this.buildingMask = new Uint8Array(BLD_MASK_SIZE * BLD_MASK_SIZE);

    this.semanticTexture = new THREE.CanvasTexture(this.canvas);
    this.semanticTexture.minFilter = THREE.LinearFilter;
    this.semanticTexture.magFilter = THREE.LinearFilter;
    this.semanticTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.semanticTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.semanticTexture.flipY = false; // v = 0 at north (yMin), v = 1 at south (yMax) matches WebMercator!
    this.semanticTexture.generateMipmaps = false;
    this.semanticTexture.needsUpdate = true;

    // Live extracted vector datasets around the player
    this.pois = [];
    this.roads = [];
    this.buildings = [];
    this._rebuildToken = 0;
  }

  async _resolveTileTemplate() {
    try {
      const res = await fetch(PLANET_TILEJSON_URL);
      if (!res.ok) return this.tileTemplate;
      const json = await res.json();
      if (Array.isArray(json?.tiles) && typeof json.tiles[0] === 'string') {
        this.tileTemplate = json.tiles[0];
      }
    } catch {
      // Keep fallback weekly template
    }
    return this.tileTemplate;
  }

  /**
   * Ensure the 3x3 Z14 OpenFreeMap vector neighborhood around (latDeg, lonDeg) is loaded & rasterized!
   */
  async updateForLocation(latDeg, lonDeg, force = false) {
    if (!Number.isFinite(latDeg) || !Number.isFinite(lonDeg)) return;
    const { x: cx, y: cy } = latLonToTile(latDeg, lonDeg, WATER_ZOOM);
    if (!force && cx === this.centerTileX && cy === this.centerTileY && this.bounds.ready) {
      return;
    }

    this.centerTileX = cx;
    this.centerTileY = cy;
    const token = ++this._rebuildToken;
    await this._tileJsonPromise;
    if (token !== this._rebuildToken) return;

    const n = 1 << WATER_ZOOM;
    const jobs = [];
    for (let dy = -TILE_GRID_RADIUS; dy <= TILE_GRID_RADIUS; dy++) {
      for (let dx = -TILE_GRID_RADIUS; dx <= TILE_GRID_RADIUS; dx++) {
        const tx = ((cx + dx) % n + n) % n;
        const ty = Math.max(0, Math.min(n - 1, cy + dy));
        jobs.push(this._fetchTile(WATER_ZOOM, tx, ty).then((tile) => ({ dx, dy, tx, ty, tile })));
      }
    }

    const results = await Promise.all(jobs);
    if (token !== this._rebuildToken) return;

    this._rebuildAtlas(cx, cy, results);
  }

  async _fetchTile(z, x, y) {
    const key = `${z}/${x}/${y}`;
    if (this._tileCache.has(key)) {
      const hit = this._tileCache.get(key);
      this._tileCache.delete(key);
      this._tileCache.set(key, hit);
      return hit;
    }
    if (this._inFlight.has(key)) return this._inFlight.get(key);

    const url = this.tileTemplate.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
    const p = (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) return null;
        const buf = await res.arrayBuffer();
        const vt = new VectorTile(new Pbf(buf));
        const parsed = this._parseVectorTile(vt, z, x, y);
        this._tileCache.set(key, parsed);
        if (this._tileCache.size > 140) {
          const oldest = this._tileCache.keys().next().value;
          this._tileCache.delete(oldest);
        }
        return parsed;
      } catch {
        return null;
      } finally {
        this._inFlight.delete(key);
      }
    })();

    this._inFlight.set(key, p);
    return p;
  }

  _parseVectorTile(vt, z, x, y) {
    const n = 1 << z;
    const toLatLon = (px, py, extent) => {
      const gx = (x + px / extent) / n;
      const gy = (y + py / extent) / n;
      const lon = gx * 360 - 180;
      const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * gy))) * (180 / Math.PI);
      return { lat, lon };
    };

    const water = [];
    const waterways = [];
    const forests = [];
    const roads = [];
    const buildings = [];
    const pois = [];

    // 1. Water polygons (oceans, seas, lakes, ponds, wide rivers, canals!)
    const waterLayer = vt.layers.water;
    if (waterLayer) {
      const ext = waterLayer.extent || 4096;
      for (let i = 0; i < waterLayer.length; i++) {
        const f = waterLayer.feature(i);
        if (f.type === 3) water.push({ rings: f.loadGeometry(), extent: ext });
      }
    }

    // 2. Waterway centerlines (narrow rivers, streams, creeks, canals!)
    const wwLayer = vt.layers.waterway;
    if (wwLayer) {
      const ext = wwLayer.extent || 4096;
      for (let i = 0; i < wwLayer.length; i++) {
        const f = wwLayer.feature(i);
        const cls = String(f.properties?.class || '');
        if (f.type === 2 && !f.properties?.brunnel?.includes?.('tunnel')) {
          waterways.push({ lines: f.loadGeometry(), cls, extent: ext });
        }
      }
    }

    // 3. Forests, Woods, Grass & Parks
    for (const lname of ['landcover', 'park', 'landuse']) {
      const layer = vt.layers[lname];
      if (!layer) continue;
      const ext = layer.extent || 4096;
      for (let i = 0; i < layer.length; i++) {
        const f = layer.feature(i);
        if (f.type !== 3) continue;
        const cls = String(f.properties?.class || '').toLowerCase();
        const isForestLike =
          lname === 'park' ||
          cls === 'wood' ||
          cls === 'forest' ||
          cls === 'grass' ||
          cls === 'park' ||
          cls === 'wetland' ||
          cls === 'cemetery';
        if (isForestLike) {
          const strength = (cls === 'wood' || cls === 'forest') ? 1.0 : 0.72;
          forests.push({ rings: f.loadGeometry(), strength, extent: ext });
        }
      }
    }

    // 4. Roads & Streets (excluding underground tunnels!)
    const roadLayer = vt.layers.transportation;
    if (roadLayer) {
      const ext = roadLayer.extent || 4096;
      for (let i = 0; i < roadLayer.length; i++) {
        const f = roadLayer.feature(i);
        if (f.type !== 2) continue;
        const cls = String(f.properties?.class || '');
        if (f.properties?.brunnel === 'tunnel') continue;
        const isBridge = f.properties?.brunnel === 'bridge';
        if (['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service', 'track', 'path'].includes(cls)) {
          const lines = f.loadGeometry();
          const geoLines = [];
          // Convert driveable car roads to exact lat/lon polylines for roadside car spawning!
          if (!isBridge && ['primary', 'secondary', 'tertiary', 'minor', 'service'].includes(cls)) {
            for (let l = 0; l < lines.length; l++) {
              const line = lines[l];
              if (!line || line.length < 2) continue;
              const pts = [];
              for (let k = 0; k < line.length; k++) {
                pts.push(toLatLon(line[k].x, line[k].y, ext));
              }
              geoLines.push(pts);
            }
          }
          roads.push({ lines, geoLines, cls, isBridge, extent: ext });
        }
      }
    }

    // 5. Building footprints (with exact lat/lon outer polygon for instant exact-shape House Interiors!)
    const bldLayer = vt.layers.building;
    if (bldLayer) {
      const ext = bldLayer.extent || 4096;
      for (let i = 0; i < bldLayer.length; i++) {
        const f = bldLayer.feature(i);
        if (f.type !== 3) continue;
        const rings = f.loadGeometry();
        let geoRing = null;
        if (rings?.[0]?.length >= 3) {
          geoRing = [];
          let sumLat = 0, sumLon = 0;
          const r0 = rings[0];
          const len = r0.length;
          for (let k = 0; k < len; k++) {
            const ll = toLatLon(r0[k].x, r0[k].y, ext);
            geoRing.push(ll);
            sumLat += ll.lat;
            sumLon += ll.lon;
          }
          const cLat = sumLat / len;
          const cLon = sumLon / len;
          buildings.push({ rings, geoRing, centerLat: cLat, centerLon: cLon, extent: ext });
        } else {
          buildings.push({ rings, geoRing: null, centerLat: 0, centerLon: 0, extent: ext });
        }
      }
    }

    // 6. Real-World Named POIs (Cafes, Restaurants, Parks, Landmarks, Shops, Stations!)
    const poiLayer = vt.layers.poi;
    if (poiLayer) {
      const ext = poiLayer.extent || 4096;
      for (let i = 0; i < poiLayer.length; i++) {
        const f = poiLayer.feature(i);
        if (f.type !== 1) continue;
        const p = f.properties || {};
        const name = String(p.name || p['name:en'] || p['name:latin'] || '').trim();
        if (!name || name.length < 2) continue;
        const meta = classifyPoi(p);
        if (!meta) continue;
        const geom = f.loadGeometry();
        const pt = geom?.[0]?.[0];
        if (!pt) continue;
        const { lat, lon } = toLatLon(pt.x, pt.y, ext);
        pois.push({
          id: `${z}_${x}_${y}_${i}`,
          name,
          category: meta.cat,
          label: meta.label,
          icon: meta.icon,
          subclass: String(p.subclass || p.class || ''),
          lat,
          lon,
        });
      }
    }

    return { z, x, y, water, waterways, forests, roads, buildings, pois };
  }

  _rebuildAtlas(cx, cy, tileEntries) {
    const gridCount = TILE_GRID_RADIUS * 2 + 1; // 3
    const tilePx = ATLAS_SIZE / gridCount;
    const n = 1 << WATER_ZOOM;

    const minX = cx - TILE_GRID_RADIUS;
    const minY = Math.max(0, cy - TILE_GRID_RADIUS);
    const maxX = cx + TILE_GRID_RADIUS;
    const maxY = Math.min(n - 1, cy + TILE_GRID_RADIUS);

    const tl = tileToLatLonBounds(minX, minY, WATER_ZOOM);
    const br = tileToLatLonBounds(maxX, maxY, WATER_ZOOM);
    this.bounds = {
      latMin: br.latMin,
      latMax: tl.latMax,
      lonMin: tl.lonMin,
      lonMax: br.lonMax,
      ready: true,
    };
    this.mercBounds = {
      xMin: minX / n,
      xMax: (maxX + 1) / n,
      yMin: minY / n,
      yMax: (maxY + 1) / n,
    };

    // Draw channels using additive 'lighter' compositing so R (Water), G (Forest), B (Road)
    // stay 100% independent in a single crisp 1024x1024 GPU texture!
    const ctx = this.ctx;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);
    ctx.globalCompositeOperation = 'lighter';

    // Secondary 640x640 canvas for exact Building mask (cleanly separated from R/G/B!)
    const bCanvas = document.createElement('canvas');
    bCanvas.width = BLD_MASK_SIZE;
    bCanvas.height = BLD_MASK_SIZE;
    const bCtx = bCanvas.getContext('2d', { willReadFrequently: true });
    bCtx.fillStyle = '#000000';
    bCtx.fillRect(0, 0, BLD_MASK_SIZE, BLD_MASK_SIZE);
    bCtx.fillStyle = '#ffffff';
    const bTilePx = BLD_MASK_SIZE / gridCount;

    const drawPolys = (c, rings, extent, offX, offY, scalePx) => {
      const s = scalePx / extent;
      c.beginPath();
      for (let r = 0; r < rings.length; r++) {
        const ring = rings[r];
        if (!ring || ring.length < 3) continue;
        c.moveTo(offX + ring[0].x * s, offY + ring[0].y * s);
        for (let k = 1; k < ring.length; k++) {
          c.lineTo(offX + ring[k].x * s, offY + ring[k].y * s);
        }
        c.closePath();
      }
      c.fill('evenodd');
    };

    const drawLines = (c, lines, extent, offX, offY, scalePx, lineWidth) => {
      const s = scalePx / extent;
      c.lineWidth = lineWidth;
      c.lineCap = 'round';
      c.lineJoin = 'round';
      c.beginPath();
      for (let l = 0; l < lines.length; l++) {
        const line = lines[l];
        if (!line || line.length < 2) continue;
        c.moveTo(offX + line[0].x * s, offY + line[0].y * s);
        for (let k = 1; k < line.length; k++) {
          c.lineTo(offX + line[k].x * s, offY + line[k].y * s);
        }
      }
      c.stroke();
    };

    const mergedPois = [];
    const seenPoi = new Set();
    const mergedRoads = [];
    const mergedBuildings = [];

    for (const { dx, dy, tile } of tileEntries) {
      if (!tile) continue;
      const ox = (dx + TILE_GRID_RADIUS) * tilePx;
      const oy = (dy + TILE_GRID_RADIUS) * tilePx;
      const box = (dx + TILE_GRID_RADIUS) * bTilePx;
      const boy = (dy + TILE_GRID_RADIUS) * bTilePx;
      const isNearCenter = Math.abs(dx) <= 1 && Math.abs(dy) <= 1;

      // RED CHANNEL: Pixel-Exact Water (oceans, lakes, ponds, wide rivers + narrow streams/canals!)
      ctx.fillStyle = '#ff0000';
      for (const w of tile.water) {
        drawPolys(ctx, w.rings, w.extent, ox, oy, tilePx);
      }
      ctx.strokeStyle = '#ff0000';
      for (const ww of tile.waterways) {
        const lw = ww.cls === 'river' ? 5.5 : ww.cls === 'canal' ? 4.0 : 2.5;
        drawLines(ctx, ww.lines, ww.extent, ox, oy, tilePx, lw);
      }

      // GREEN CHANNEL: Forests, Woods, Grass & Parks
      for (const fr of tile.forests) {
        ctx.fillStyle = fr.strength >= 0.9 ? '#00ff00' : '#00b800';
        drawPolys(ctx, fr.rings, fr.extent, ox, oy, tilePx);
      }

      // BLUE CHANNEL: Roads, Highways, Streets & Paths
      ctx.strokeStyle = '#0000ff';
      for (const rd of tile.roads) {
        const lw =
          rd.cls === 'motorway' || rd.cls === 'trunk' ? 5.0 :
          rd.cls === 'primary' || rd.cls === 'secondary' ? 3.8 :
          rd.cls === 'tertiary' || rd.cls === 'minor' ? 2.6 : 1.6;
        drawLines(ctx, rd.lines, rd.extent, ox, oy, tilePx, lw);
        if (isNearCenter && rd.geoLines?.length) {
          for (const pts of rd.geoLines) {
            mergedRoads.push({ cls: rd.cls, pts });
          }
        }
      }

      // BUILDING MASK & Exact Building Polygons
      for (const b of tile.buildings) {
        drawPolys(bCtx, b.rings, b.extent, box, boy, bTilePx);
        if (isNearCenter && b.geoRing) {
          mergedBuildings.push({
            ring: b.geoRing,
            centerLat: b.centerLat,
            centerLon: b.centerLon,
          });
        }
      }

      // Collect deduplicated real-world POIs
      for (const p of tile.pois) {
        const k = `${p.name.toLowerCase()}_${Math.round(p.lat * 2000)}_${Math.round(p.lon * 2000)}`;
        if (seenPoi.has(k)) continue;
        seenPoi.add(k);
        mergedPois.push(p);
      }
    }

    ctx.globalCompositeOperation = 'source-over';
    const imgData = ctx.getImageData(0, 0, ATLAS_SIZE, ATLAS_SIZE);
    const pxData = imgData.data;

    // Heal any 1-2 px MVT vector clipping seams strictly along internal tile boundaries (256, 512, 768, 1024)
    // WITHOUT widening real coastlines! If both sides of a tile edge are water/forest, seal the seam cleanly to 255.
    const step = Math.round(tilePx);
    for (let k = 1; k < gridCount; k++) {
      const b = k * step;
      // Vertical seam at x = b
      for (let y = 0; y < ATLAS_SIZE; y++) {
        const row = y * ATLAS_SIZE;
        const l2 = (row + Math.max(0, b - 2)) * 4;
        const r2 = (row + Math.min(ATLAS_SIZE - 1, b + 2)) * 4;
        const l3 = (row + Math.max(0, b - 3)) * 4;
        const r3 = (row + Math.min(ATLAS_SIZE - 1, b + 3)) * 4;
        const waterBoth = (pxData[l2] > 140 || pxData[l3] > 140) && (pxData[r2] > 140 || pxData[r3] > 140);
        const forestBoth = pxData[l2 + 1] > 110 && pxData[r2 + 1] > 110;
        if (waterBoth || forestBoth) {
          for (let ox = -2; ox <= 2; ox++) {
            const x = b + ox;
            if (x < 0 || x >= ATLAS_SIZE) continue;
            const i = (row + x) * 4;
            if (waterBoth) pxData[i] = 255;
            if (forestBoth) pxData[i + 1] = Math.max(pxData[i + 1], Math.min(pxData[l2 + 1], pxData[r2 + 1]));
          }
        }
      }
      // Horizontal seam at y = b
      for (let x = 0; x < ATLAS_SIZE; x++) {
        const u2 = (Math.max(0, b - 2) * ATLAS_SIZE + x) * 4;
        const d2 = (Math.min(ATLAS_SIZE - 1, b + 2) * ATLAS_SIZE + x) * 4;
        const u3 = (Math.max(0, b - 3) * ATLAS_SIZE + x) * 4;
        const d3 = (Math.min(ATLAS_SIZE - 1, b + 3) * ATLAS_SIZE + x) * 4;
        const waterBoth = (pxData[u2] > 140 || pxData[u3] > 140) && (pxData[d2] > 140 || pxData[d3] > 140);
        const forestBoth = pxData[u2 + 1] > 110 && pxData[d2 + 1] > 110;
        if (waterBoth || forestBoth) {
          for (let oy = -2; oy <= 2; oy++) {
            const y = b + oy;
            if (y < 0 || y >= ATLAS_SIZE) continue;
            const i = (y * ATLAS_SIZE + x) * 4;
            if (waterBoth) pxData[i] = 255;
            if (forestBoth) pxData[i + 1] = Math.max(pxData[i + 1], Math.min(pxData[u2 + 1], pxData[d2 + 1]));
          }
        }
      }
    }
    ctx.putImageData(imgData, 0, 0);
    this.pixels = pxData;

    const bData = bCtx.getImageData(0, 0, BLD_MASK_SIZE, BLD_MASK_SIZE).data;
    for (let i = 0; i < BLD_MASK_SIZE * BLD_MASK_SIZE; i++) {
      this.buildingMask[i] = bData[i * 4];
    }

    this.pois = mergedPois;
    this.roads = mergedRoads;
    this.buildings = mergedBuildings;
    this.semanticTexture.needsUpdate = true;
    this.callbacks.onMapDataReady?.({
      poiCount: this.pois.length,
      bounds: this.bounds,
      mercBounds: this.mercBounds,
    });
  }

  _latLonToAtlasUv(latDeg, lonDeg) {
    if (!this.bounds.ready) return null;
    const mx = (lonDeg + 180) / 360;
    const latRad = Math.max(-85.0511, Math.min(85.0511, latDeg)) * (Math.PI / 180);
    const my = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2;

    const u = (mx - this.mercBounds.xMin) / Math.max(1e-9, this.mercBounds.xMax - this.mercBounds.xMin);
    const v = (my - this.mercBounds.yMin) / Math.max(1e-9, this.mercBounds.yMax - this.mercBounds.yMin);
    if (u < 0 || u >= 1 || v < 0 || v >= 1) return null;
    return { u, v };
  }

  /**
   * O(1) (< 0.001 ms) pixel-accurate real-world surface classification at ANY (latDeg, lonDeg)!
   */
  sampleSurface(latDeg, lonDeg) {
    const uv = this._latLonToAtlasUv(latDeg, lonDeg);
    if (!uv) {
      return {
        ready: false,
        type: 'land',
        label: 'Land',
        icon: '🌍',
        isWater: false,
        isForest: false,
        isRoad: false,
        isBuilding: false,
        isLand: true,
        waterStrength: 0,
        forestStrength: 0,
        roadStrength: 0,
      };
    }

    const px = Math.min(ATLAS_SIZE - 1, Math.max(0, Math.floor(uv.u * ATLAS_SIZE)));
    const py = Math.min(ATLAS_SIZE - 1, Math.max(0, Math.floor(uv.v * ATLAS_SIZE)));
    const idx = (py * ATLAS_SIZE + px) * 4;

    const w = this.pixels[idx] / 255;
    const f = this.pixels[idx + 1] / 255;
    const r = this.pixels[idx + 2] / 255;

    const bx = Math.min(BLD_MASK_SIZE - 1, Math.max(0, Math.floor(uv.u * BLD_MASK_SIZE)));
    const by = Math.min(BLD_MASK_SIZE - 1, Math.max(0, Math.floor(uv.v * BLD_MASK_SIZE)));
    const isBuilding = this.buildingMask[by * BLD_MASK_SIZE + bx] > 120;

    // Road/bridge overrides water underneath so walking/driving on bridges stays dry!
    const isRoad = r > 0.35;
    const isWater = w > 0.42 && !isRoad;
    const isForest = !isWater && !isRoad && !isBuilding && f > 0.35;

    let type = 'land';
    let label = 'Normal Land';
    let icon = '🌿';
    if (isWater) {
      type = 'water';
      label = 'Water';
      icon = '🌊';
    } else if (isRoad) {
      type = 'road';
      label = 'Road';
      icon = '🛣️';
    } else if (isBuilding) {
      type = 'building';
      label = 'Building';
      icon = '🏢';
    } else if (isForest) {
      type = 'forest';
      label = f > 0.82 ? 'Forest' : 'Park / Grass';
      icon = f > 0.82 ? '🌲' : '🌳';
    }

    return {
      ready: true,
      type,
      label,
      icon,
      isWater,
      isForest,
      isRoad,
      isBuilding,
      isLand: !isWater,
      waterStrength: w,
      forestStrength: f,
      roadStrength: r,
    };
  }

  /**
   * Query real-world POIs around (latDeg, lonDeg) sorted by distance!
   * Ideal for quests ("Go to the nearest Cafe / Park / Restaurant / Landmark")!
   */
  getNearbyPOIs(latDeg, lonDeg, category = null, maxDistM = 3500) {
    const out = [];
    for (const p of this.pois) {
      if (category && p.category !== category) continue;
      const distM = haversineMeters(latDeg, lonDeg, p.lat, p.lon);
      if (distM <= maxDistM) {
        out.push({ ...p, distM });
      }
    }
    out.sort((a, b) => a.distM - b.distM);
    return out;
  }

  findNearestPOI(latDeg, lonDeg, category = null, minDistM = 18) {
    const list = this.getNearbyPOIs(latDeg, lonDeg, category, 4000);
    for (const p of list) {
      if (p.distM >= minDistM) return p;
    }
    return list[0] || null;
  }

  /**
   * Find exact ROADSIDE parking spots strictly NEXT TO real vector roads (offset ~4.6 m onto curb/shoulder,
   * NEVER in water, NEVER inside buildings, NEVER in the middle of the lane!).
   */
  findRoadsideCarSpots(latDeg, lonDeg, maxRadiusM = 280, maxSpots = 8) {
    if (!this.bounds.ready || this.roads.length === 0) return [];
    const cosLat = Math.max(0.15, Math.cos((latDeg * Math.PI) / 180));
    const candidates = [];

    for (let i = 0; i < this.roads.length; i++) {
      const pts = this.roads[i].pts;
      for (let k = 0; k < pts.length - 1; k++) {
        const a = pts[k];
        const b = pts[k + 1];
        const midLat = (a.lat + b.lat) * 0.5;
        const midLon = (a.lon + b.lon) * 0.5;
        const d = haversineMeters(latDeg, lonDeg, midLat, midLon);
        if (d < 14 || d > maxRadiusM) continue;

        const dE = (b.lon - a.lon) * 111320 * cosLat;
        const dN = (b.lat - a.lat) * 111320;
        const segLen = Math.hypot(dE, dN);
        if (segLen < 12) continue;

        const headingRad = Math.atan2(dE, dN);
        // Right-hand curb perpendicular vector (clockwise 90 deg from road direction)
        const rightE = dN / segLen;
        const rightN = -dE / segLen;

        // Try right curb first, then left curb (4.6 m off centerline -> parked cleanly NEXT TO road!)
        for (const side of [1, -1]) {
          const offsetM = 4.6 * side;
          const pLat = midLat + (rightN * offsetM) / 111320;
          const pLon = midLon + (rightE * offsetM) / (111320 * cosLat);
          const sf = this.sampleSurface(pLat, pLon);
          if (!sf.ready || sf.isWater || sf.isBuilding) continue;
          // Double check 2 m further outward isn't water either (never spawn hanging over a river embankment!)
          const oLat = midLat + (rightN * (offsetM + 2.2 * side)) / 111320;
          const oLon = midLon + (rightE * (offsetM + 2.2 * side)) / (111320 * cosLat);
          if (this.sampleSurface(oLat, oLon).isWater) continue;

          candidates.push({
            lat: pLat,
            lon: pLon,
            headingRad: side === 1 ? headingRad : (headingRad + Math.PI) % (Math.PI * 2),
            distM: d,
          });
          break;
        }
      }
    }

    candidates.sort((a, b) => a.distM - b.distM);
    const chosen = [];
    for (const c of candidates) {
      let tooClose = false;
      for (const prev of chosen) {
        if (haversineMeters(c.lat, c.lon, prev.lat, prev.lon) < 38) {
          tooClose = true;
          break;
        }
      }
      if (!tooClose) {
        chosen.push(c);
        if (chosen.length >= maxSpots) break;
      }
    }
    return chosen;
  }

  /**
   * Find exact SHORELINE boat spots strictly IN WATER right next to dry land (6-12 m off shore,
   * NEVER on land, NEVER stranded out in deep open ocean!).
   */
  findShorelineBoatSpots(latDeg, lonDeg, maxRadiusM = 420, maxSpots = 4) {
    if (!this.bounds.ready) return [];
    const cosLat = Math.max(0.15, Math.cos((latDeg * Math.PI) / 180));
    const found = [];

    // Radial ring scan around player checking exact water/land transitions!
    for (let r = 18; r <= maxRadiusM && found.length < maxSpots; r += 26) {
      const steps = Math.max(16, Math.round((2 * Math.PI * r) / 28));
      for (let i = 0; i < steps && found.length < maxSpots; i++) {
        const ang = (i / steps) * Math.PI * 2;
        const pLat = latDeg + (Math.cos(ang) * r) / 111320;
        const pLon = lonDeg + (Math.sin(ang) * r) / (111320 * cosLat);
        const sf = this.sampleSurface(pLat, pLon);
        if (!sf.ready || !sf.isWater) continue;

        // Verify this water point has DRY LAND within 10-16 m (shoreline!) AND open water 12 m opposite!
        let landDir = null;
        for (let d = 0; d < 8; d++) {
          const a = (d / 8) * Math.PI * 2;
          const nLat = pLat + (Math.cos(a) * 13) / 111320;
          const nLon = pLon + (Math.sin(a) * 13) / (111320 * cosLat);
          const nSf = this.sampleSurface(nLat, nLon);
          if (nSf.ready && !nSf.isWater && !nSf.isRoad) {
            landDir = a;
            break;
          }
        }
        if (landDir === null) continue;

        // Confirm opposite direction (toward open water) is also water (not a 2 m drainage ditch!)
        const openA = landDir + Math.PI;
        const wLat = pLat + (Math.cos(openA) * 10) / 111320;
        const wLon = pLon + (Math.sin(openA) * 10) / (111320 * cosLat);
        if (!this.sampleSurface(wLat, wLon).isWater) continue;

        // Space boats cleanly at least 55 m apart
        let tooClose = false;
        for (const prev of found) {
          if (haversineMeters(pLat, pLon, prev.lat, prev.lon) < 55) {
            tooClose = true;
            break;
          }
        }
        if (!tooClose) {
          found.push({
            lat: pLat,
            lon: pLon,
            headingRad: openA, // Bow pointing cleanly out toward open water!
            distM: r,
          });
        }
      }
    }
    return found;
  }

  /**
   * Find the exact building polygon enclosing or immediately next to (latDeg, lonDeg) — powers instant
   * exact-shape House Interiors without waiting for external Overpass queries!
   */
  findNearestBuilding(latDeg, lonDeg, maxDistM = 35) {
    if (!this.bounds.ready || this.buildings.length === 0) return null;
    let best = null;
    let bestDist = maxDistM;

    const pointInPoly = (lat, lon, ring) => {
      let inside = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const yi = ring[i].lat, xi = ring[i].lon;
        const yj = ring[j].lat, xj = ring[j].lon;
        if (((yi > lat) !== (yj > lat)) && (lon < ((xj - xi) * (lat - yi)) / ((yj - yi) || 1e-12) + xi)) {
          inside = !inside;
        }
      }
      return inside;
    };

    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      const d = haversineMeters(latDeg, lonDeg, b.centerLat, b.centerLon);
      if (d > maxDistM + 35) continue;
      if (pointInPoly(latDeg, lonDeg, b.ring)) {
        return b;
      }
      if (d < bestDist) {
        bestDist = d;
        best = b;
      }
    }
    return best;
  }
}
