/**
 * WalkTheWorld — Flush Openable House Doors + Exact Real-House Floor Generator
 *
 * Step 1: Place ONLY an openable animated wooden door fitted flush against a real Google 3D house:
 *   - Casts a 5-point 3D ray cluster onto the real Google 3D house wall to measure exact contact point,
 *     exact wall surface normal (parallel to the real house facade!), and exact ground level at the wall base.
 *   - Mounts ONLY a crisp walnut doorframe, brass threshold, and smoothly animated hinged wooden door leaf.
 *
 * Step 2: Automatically measure HOW BIG the entire real house is & generate a walkable floor for ALL of it:
 *   - Stage 1 (Exact OSM Footprint): Queries OpenStreetMap Overpass for the exact `building` polygon
 *     behind the door, snaps the door razor-flush to that exact wall segment, and lays an oak hardwood
 *     floor across the ENTIRE exact polygon of the house (rectangles, L-shapes, mansions, anything!).
 *   - Stage 2 (Live 3D Roof-Edge Scanner Fallback): If OSM lacks a polygon there, marches outward
 *     across the real Google 3D Tiles roof in Left, Right & Depth directions until the roof drops back
 *     to ground level, measuring the real house dimensions and laying a matching full-house floor!
 *
 * - Press E (or tap prompt) near any door to smoothly swing it open/closed and walk right inside!
 */

import { STORAGE_KEYS } from './config.js?v=70';

const Cesium = window.Cesium;

const DOOR_WIDTH = 1.04;
const DOOR_HEIGHT = 2.14;
const FRAME_DEPTH = 0.22;
const INTERIOR_WALL_INSET_M = 0.36;
const DEFAULT_CEILING_H = 2.68;

// Ear-clipping triangulation for any simple CCW 2D polygon [{ x, y }] -> flat array of triangle indices
function triangulateCCW2D(poly) {
  const n = poly.length;
  if (n < 3) return [];
  const idx = [];
  for (let i = 0; i < n; i++) idx.push(i);
  const tris = [];

  const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const ptInTri = (p, a, b, c) => {
    const c1 = cross(a, b, p);
    const c2 = cross(b, c, p);
    const c3 = cross(c, a, p);
    return c1 >= -1e-6 && c2 >= -1e-6 && c3 >= -1e-6;
  };

  let guard = n * n + 8;
  while (idx.length > 3 && guard-- > 0) {
    let clipped = false;
    const m = idx.length;
    for (let i = 0; i < m; i++) {
      const i0 = idx[(i - 1 + m) % m];
      const i1 = idx[i];
      const i2 = idx[(i + 1) % m];
      const a = poly[i0], b = poly[i1], c = poly[i2];
      if (cross(a, b, c) <= 1e-6) continue;
      let hasInside = false;
      for (let k = 0; k < m; k++) {
        const ik = idx[k];
        if (ik === i0 || ik === i1 || ik === i2) continue;
        if (ptInTri(poly[ik], a, b, c)) {
          hasInside = true;
          break;
        }
      }
      if (!hasInside) {
        tris.push(i0, i1, i2);
        idx.splice(i, 1);
        clipped = true;
        break;
      }
    }
    if (!clipped) break;
  }
  if (idx.length === 3) tris.push(idx[0], idx[1], idx[2]);
  return tris;
}

/**
 * Build a single-sided GeometryInstance from triangle vertex positions + normals (in house-local space).
 * Rendered with CullFace.BACK so strictly inward-facing walls & ceiling are 100% solid inside
 * and 100% INVISIBLE from outside the real Google 3D house!
 */
function makeOneSidedMeshInst(posArr, normArr, indArr, colorCss) {
  if (posArr.length === 0 || indArr.length === 0) return null;
  const positions = new Float64Array(posArr);
  const normals = new Float32Array(normArr);
  const indices = indArr.length > 65535 ? new Uint32Array(indArr) : new Uint16Array(indArr);
  const geom = new Cesium.Geometry({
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
    },
    indices,
    primitiveType: Cesium.PrimitiveType.TRIANGLES,
    boundingSphere: Cesium.BoundingSphere.fromVertices(positions),
  });
  return new Cesium.GeometryInstance({
    geometry: geom,
    attributes: {
      color: Cesium.ColorGeometryInstanceAttribute.fromColor(
        Cesium.Color.fromCssColorString(colorCss)
      ),
    },
  });
}

const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

function makeBoxInst(sx, sy, sz, cx, cy, cz, colorCss, alpha = 1.0) {
  const col = Cesium.Color.fromCssColorString(colorCss).withAlpha(alpha);
  return new Cesium.GeometryInstance({
    geometry: Cesium.BoxGeometry.fromDimensions({
      dimensions: new Cesium.Cartesian3(
        Math.max(0.015, sx),
        Math.max(0.015, sy),
        Math.max(0.015, sz)
      ),
      vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
    }),
    modelMatrix: Cesium.Matrix4.fromTranslation(new Cesium.Cartesian3(cx, cy, cz)),
    attributes: {
      color: Cesium.ColorGeometryInstanceAttribute.fromColor(col),
    },
  });
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// 2D ray-casting point-in-polygon test in local meters [{ x, y }]
function pointInPoly2D(px, py, poly) {
  if (!Array.isArray(poly) || poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    const intersect =
      ((yi > py) !== (yj > py)) &&
      (px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

// Signed polygon area in m² (positive = CCW, negative = CW)
function signedArea2D(poly) {
  if (!Array.isArray(poly) || poly.length < 3) return 0;
  let s = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    s += poly[j].x * poly[i].y - poly[i].x * poly[j].y;
  }
  return s * 0.5;
}

// Check if 2D segment (ax,ay)-(bx,by) intersects segment (cx,cy)-(dx,dy)
function segmentsIntersect2D(ax, ay, bx, by, cx, cy, dx, dy) {
  const ccw = (p1x, p1y, p2x, p2y, p3x, p3y) =>
    (p3y - p1y) * (p2x - p1x) > (p2y - p1y) * (p3x - p1x);
  return (
    ccw(ax, ay, cx, cy, dx, dy) !== ccw(bx, by, cx, cy, dx, dy) &&
    ccw(ax, ay, bx, by, cx, cy) !== ccw(ax, ay, bx, by, dx, dy)
  );
}

// Simplify micro-jitter / nearly collinear vertices while preserving EVERY real house corner (L-shapes, alcoves, wings!)
function simplifyClosedPoly2D(poly, minEdgeM = 0.42, colinearTolM = 0.20) {
  if (!Array.isArray(poly) || poly.length <= 4) return poly;
  let pts = poly.slice();
  const filtered = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const prev = filtered.length > 0 ? filtered[filtered.length - 1] : pts[pts.length - 1];
    if (Math.hypot(p.x - prev.x, p.y - prev.y) >= minEdgeM) {
      filtered.push(p);
    }
  }
  if (filtered.length >= 3) pts = filtered;

  let changed = true;
  let guard = 4;
  while (changed && pts.length > 4 && guard-- > 0) {
    changed = false;
    const nextPts = [];
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[(i - 1 + n) % n];
      const b = pts[i];
      const c = pts[(i + 1) % n];
      const abx = c.x - a.x, aby = c.y - a.y;
      const len = Math.hypot(abx, aby);
      if (len > 0.05) {
        const perp = Math.abs((b.x - a.x) * aby - (b.y - a.y) * abx) / len;
        if (perp < colinearTolM) {
          changed = true;
          continue;
        }
      }
      nextPts.push(b);
    }
    if (nextPts.length >= 3) pts = nextPts;
    else break;
  }
  return pts;
}

// Minimum distance from point (px, py) to polygon boundary edges
function distToPolyEdges2D(px, py, poly) {
  let minD = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const ex = b.x - a.x, ey = b.y - a.y;
    const elen2 = ex * ex + ey * ey;
    if (elen2 < 1e-6) continue;
    const t = clamp(((px - a.x) * ex + (py - a.y) * ey) / elen2, 0, 1);
    const d = Math.hypot(px - (a.x + ex * t), py - (a.y + ey * t));
    if (d < minD) minD = d;
  }
  return minD;
}

// Inset a simple 2D polygon slightly inward by `insetM` meters so floor never pokes through exterior walls
function insetPolygon2D(poly, insetM = 0.12) {
  if (!Array.isArray(poly) || poly.length < 3) return poly;
  const ccw = signedArea2D(poly) >= 0;
  const n = poly.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const pPrev = poly[(i - 1 + n) % n];
    const pCurr = poly[i];
    const pNext = poly[(i + 1) % n];

    const e1x = pCurr.x - pPrev.x, e1y = pCurr.y - pPrev.y;
    const e2x = pNext.x - pCurr.x, e2y = pNext.y - pCurr.y;
    const l1 = Math.hypot(e1x, e1y) || 1;
    const l2 = Math.hypot(e2x, e2y) || 1;

    // Inward unit normals for both adjacent edges
    const n1x = ccw ? -e1y / l1 : e1y / l1;
    const n1y = ccw ? e1x / l1 : -e1x / l1;
    const n2x = ccw ? -e2y / l2 : e2y / l2;
    const n2y = ccw ? e2x / l2 : -e2x / l2;

    let bx = n1x + n2x;
    let by = n1y + n2y;
    const bl = Math.hypot(bx, by);
    if (bl < 0.01) {
      out.push({ x: pCurr.x + n1x * insetM, y: pCurr.y + n1y * insetM });
    } else {
      bx /= bl;
      by /= bl;
      const denom = Math.max(0.45, bx * n1x + by * n1y);
      const step = Math.min(insetM * 2.2, insetM / denom);
      out.push({ x: pCurr.x + bx * step, y: pCurr.y + by * step });
    }
  }
  return out;
}

export class HouseInteriorManager {
  constructor(viewer, world, audio = null, callbacks = {}) {
    this.viewer = viewer;
    this.world = world;
    this.audio = audio;
    this.callbacks = callbacks;

    this.houses = new Map(); // id -> HouseRecord
    this.builderActive = false;
    this.selectedHouseId = null;
    this.nearbyDoor = null; // { house, distM }

    this._scratchPt = new Cesium.Cartesian3();
    this._scratchLocal = new Cesium.Cartesian3();
    this._doorOriginScratch = new Cesium.Cartesian3();
    this._doorRelCamScratch = new Cesium.Cartesian3();
    this._doorRightScratch = new Cesium.Cartesian3();
    this._doorFwdScratch = new Cesium.Cartesian3();
    this._doorUpScratch = new Cesium.Cartesian3();
    this._roomMaskRectScratch = new Cesium.Cartesian4(0, 0, 1, 1);
    this._roomCutZScratch = new Cesium.Cartesian4(0, -0.15, 2.65, 0);
    this._boundRoomMaskHouseId = null;
    this._doorCutWasActive = false;

    this._loadPersistedHouses();
  }

  _loadPersistedHouses() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.HOUSES);
      if (!raw) return;
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return;
      for (const item of arr.slice(0, 40)) {
        // Only restore v71+ flush-door records (skip old v70 fake-box records cleanly!)
        if (item && item.id && item.v === 2 && Number.isFinite(item.lat) && Number.isFinite(item.lon)) {
          this._mountHouseRecord(item);
        }
      }
    } catch {}
  }

  _savePersistedHouses() {
    try {
      const list = [];
      for (const h of this.houses.values()) {
        list.push(this._serializeHouse(h));
      }
      localStorage.setItem(STORAGE_KEYS.HOUSES, JSON.stringify(list.slice(-40)));
    } catch {}
  }

  _serializeHouse(h) {
    return {
      v: 2,
      id: h.id,
      lat: Number(h.lat.toFixed(7)),
      lon: Number(h.lon.toFixed(7)),
      floorH: Number(h.floorH.toFixed(2)),
      headingRad: Number(h.headingRad.toFixed(4)),
      isOpen: Boolean(h.isOpen),
      ceilingH: Number((h.ceilingH || DEFAULT_CEILING_H).toFixed(2)),
      floorSource: h.floorSource || '',
      floorAreaM2: Math.round(h.floorAreaM2 || 0),
      floorPolyLatLon: Array.isArray(h.floorPolyLatLon)
        ? h.floorPolyLatLon.map((p) => [Number(p[0].toFixed(7)), Number(p[1].toFixed(7))])
        : null,
    };
  }

  isBuilderActive() {
    return this.builderActive;
  }

  setBuilderActive(active) {
    this.builderActive = Boolean(active);
    this.callbacks.onStateChange?.(this.builderActive);
  }

  toggleBuilder() {
    this.setBuilderActive(!this.builderActive);
    return this.builderActive;
  }

  getExcludedObjects() {
    const out = [];
    for (const h of this.houses.values()) {
      if (h.framePrim) out.push(h.framePrim);
      if (h.doorPrim) out.push(h.doorPrim);
      if (h.floorPrim) out.push(h.floorPrim);
      if (h.interiorShellPrim) out.push(h.interiorShellPrim);
      if (h.vestibulePrim) out.push(h.vestibulePrim);
    }
    return out;
  }

  /**
   * STEP 1: Place ONLY an openable wooden door fitted flush against the real 3D house wall,
   * THEN STEP 2: Automatically measure the real house footprint (OSM polygon -> 3D roof scan fallback)
   * and lay a walkable oak hardwood floor across the ENTIRE house!
   */
  async placeDoorOnHouse(player) {
    if (!player) return null;
    if (player.scale > 2.0) {
      this.callbacks.onFeedback?.('📏 Shrink to 180 cm (human scale) to place a door on a house!');
      return null;
    }

    const cam = this.viewer.camera;
    const camPos = Cesium.Cartesian3.clone(cam.positionWC);
    const camDir = Cesium.Cartesian3.clone(cam.directionWC);
    const camRight = Cesium.Cartesian3.clone(cam.rightWC);
    const camUp = Cesium.Cartesian3.clone(cam.upWC);
    const excl = [...player.avatar.getExcludedObjects(), ...this.getExcludedObjects()];

    const pOrigin = Cesium.Cartesian3.fromRadians(player.lonRad, player.latRad, player.feetHeight);
    const enu = Cesium.Transforms.eastNorthUpToFixedFrame(pOrigin);
    const east = new Cesium.Cartesian3(enu[0], enu[1], enu[2]);
    const north = new Cesium.Cartesian3(enu[4], enu[5], enu[6]);
    const up = new Cesium.Cartesian3(enu[8], enu[9], enu[10]);

    // 1. Raycast directly onto the real house wall in front of the camera
    const centerHit = this.world.pickFromRay3D(camPos, camDir, excl);
    if (!centerHit || centerHit.distance < 0.45 || centerHit.distance > 18.0) {
      this.callbacks.onFeedback?.('🏠 Walk closer & aim directly at a house wall to place a door!');
      return null;
    }

    const hitPos = centerHit.position;
    const hitCarto = Cesium.Cartographic.fromCartesian(hitPos);
    if (!hitCarto) return null;

    // 2. Measure the EXACT horizontal wall angle by probing left/right points on the real 3D house wall!
    let headingRad = Math.atan2(
      Cesium.Cartesian3.dot(player.forwardEcef, east),
      Cesium.Cartesian3.dot(player.forwardEcef, north)
    );

    const probeOffset = (dx, dz) => {
      const target = new Cesium.Cartesian3(
        hitPos.x + camRight.x * dx + up.x * dz,
        hitPos.y + camRight.y * dx + up.y * dz,
        hitPos.z + camRight.z * dx + up.z * dz
      );
      const dir = Cesium.Cartesian3.subtract(target, camPos, new Cesium.Cartesian3());
      Cesium.Cartesian3.normalize(dir, dir);
      const h = this.world.pickFromRay3D(camPos, dir, excl);
      if (h && Math.abs(h.distance - centerHit.distance) < 1.35) {
        return h.position;
      }
      return null;
    };

    const leftPt = probeOffset(-0.48, 0.05) || probeOffset(-0.30, 0.05);
    const rightPt = probeOffset(0.48, 0.05) || probeOffset(0.30, 0.05);
    if (leftPt && rightPt) {
      const tang = Cesium.Cartesian3.subtract(rightPt, leftPt, new Cesium.Cartesian3());
      const tE = Cesium.Cartesian3.dot(tang, east);
      const tN = Cesium.Cartesian3.dot(tang, north);
      if (Math.hypot(tE, tN) > 0.25) {
        // Wall tangent runs Left -> Right; perpendicular INTO the house is (-tN, +tE)
        let inE = -tN;
        let inN = tE;
        // Make sure inward normal points AWAY from player (into the house, not back at us!)
        const pFwdE = Cesium.Cartesian3.dot(player.forwardEcef, east);
        const pFwdN = Cesium.Cartesian3.dot(player.forwardEcef, north);
        if (inE * pFwdE + inN * pFwdN < 0) {
          inE = -inE;
          inN = -inN;
        }
        headingRad = Math.atan2(inE, inN);
      }
    }

    const latDeg = Cesium.Math.toDegrees(hitCarto.latitude);
    const lonDeg = Cesium.Math.toDegrees(hitCarto.longitude);

    // 3. Snap door bottom flush to ground right at the foot of the wall (never floating!)
    const cosLat = Math.max(0.2, Math.cos(hitCarto.latitude));
    const backStepM = 0.65; // Sample stoop/sidewalk just outside the wall base
    const stoopLat = latDeg - (Math.cos(headingRad) * backStepM) / 111320;
    const stoopLon = lonDeg - (Math.sin(headingRad) * backStepM) / (111320 * cosLat);
    const stoopCarto = new Cesium.Cartographic(
      Cesium.Math.toRadians(stoopLon),
      Cesium.Math.toRadians(stoopLat),
      0
    );
    const stoopH = this.world.sampleGroundHeight(stoopCarto, excl, player.feetHeight);
    let floorH = player.feetHeight;
    if (Number.isFinite(stoopH) && Math.abs(stoopH - player.feetHeight) < 1.8) {
      floorH = stoopH;
    }

    // 4. Mount ONLY the perfectly fitted door first!
    const id = `door_${Date.now().toString(36)}_${Math.floor(Math.random() * 999)}`;
    const record = {
      v: 2,
      id,
      lat: latDeg,
      lon: lonDeg,
      floorH,
      headingRad,
      isOpen: false,
      floorPolyLatLon: null,
      floorSource: '',
      floorAreaM2: 0,
    };

    const house = this._mountHouseRecord(record);
    this.selectedHouseId = house.id;
    this._savePersistedHouses();
    this.audio?.playToggle(true);
    this.callbacks.onFeedback?.('🚪 Door placed flush on house! Measuring full house footprint for floor...');

    // 5. Now automatically measure the ENTIRE real house & generate its matching hardwood floor!
    await this._detectAndBuildFullHouseFloor(house, player);
    return house;
  }

  /**
   * Measure the exact size & shape of the real house behind the placed door:
   *  1. Try OpenStreetMap Overpass exact `building` polygon (snaps door perfectly flush to that wall edge!)
   *  2. Fallback: Live 3D Tiles roof-height scanner measuring Left, Right & Back edges of the real house!
   * Then build a walkable oak hardwood floor covering the ENTIRE house!
   */
  async _detectAndBuildFullHouseFloor(house, player) {
    if (!house || !this.houses.has(house.id)) return false;

    const osmResult = await this._queryOsmHouseFootprint(house);
    if (!this.houses.has(house.id)) return false;

    if (osmResult && osmResult.polyLatLon.length >= 3) {
      // Snap door angle cleanly parallel to the exact OSM facade wall segment (keeping exact 3D wall contact!)
      if (Number.isFinite(osmResult.snappedHeadingRad)) {
        house.headingRad = osmResult.snappedHeadingRad;
      }
      house.floorPolyLatLon = osmResult.polyLatLon;
      house.floorSource = 'OSM';
      this._computeHouseMatrices(house);
      house.ceilingH = this._scanInteriorCeilingHeight(house, player);
      this._buildRoomMaskTexture(house);
      this._rebuildDoorPrimitives(house);
      this._rebuildFloorPrimitives(house);
      this._savePersistedHouses();
      this.callbacks.onBroadcastHouse?.({ op: 'upsert', house: this._serializeHouse(house) });
      this.callbacks.onFeedback?.(
        `🪵 Door fitted & full-house open interior scanned (${Math.round(house.floorAreaM2)} m² · ${house.ceilingH.toFixed(1)} m ceiling)! Press E to open door.`
      );
      return true;
    }

    // Stage 2 Fallback: 24-ray 360° radial 3D Tiles roof scanner tracing the EXACT real house shape!
    const scanned = this._scan3DTilesHouseFootprint(house, player);
    if (scanned && scanned.polyLatLon.length >= 3) {
      house.floorPolyLatLon = scanned.polyLatLon;
      house.floorSource = '3D Scan';
      this._computeHouseMatrices(house);
      house.ceilingH = scanned.ceilingH || this._scanInteriorCeilingHeight(house, player);
      this._buildRoomMaskTexture(house);
      this._rebuildFloorPrimitives(house);
      this._savePersistedHouses();
      this.callbacks.onBroadcastHouse?.({ op: 'upsert', house: this._serializeHouse(house) });
      this.callbacks.onFeedback?.(
        `🪵 Door fitted & full-house open interior scanned (${Math.round(house.floorAreaM2)} m² · ${house.ceilingH.toFixed(1)} m ceiling)! Press E to open door.`
      );
      return true;
    }

    return false;
  }

  /**
   * Query OpenStreetMap (Overpass) for the exact real-world building polygon behind the door.
   */
  async _queryOsmHouseFootprint(house) {
    const cosLat = Math.max(0.2, Math.cos((house.lat * Math.PI) / 180));
    // Probe 2.2 m straight inside the door!
    const inLat = house.lat + (Math.cos(house.headingRad) * 2.2) / 111320;
    const inLon = house.lon + (Math.sin(house.headingRad) * 2.2) / (111320 * cosLat);

    const query =
      `[out:json][timeout:6];` +
      `way["building"](around:28,${inLat.toFixed(6)},${inLon.toFixed(6)});` +
      `out geom tags 20;`;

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

        // Convert each candidate building polygon into local ENU meters around `house`
        const toEN = (la, lo) => ({
          x: (lo - house.lon) * 111320 * cosLat,
          y: (la - house.lat) * 111320,
        });
        const inPtEN = toEN(inLat, inLon);
        const dirInX = Math.sin(house.headingRad);
        const dirInY = Math.cos(house.headingRad);

        let best = null;
        let bestScore = Infinity;

        for (const el of elems) {
          const geom = Array.isArray(el?.geometry) ? el.geometry : [];
          if (geom.length < 4) continue;
          const ring = [];
          for (let i = 0; i < geom.length; i++) {
            const g = geom[i];
            if (!Number.isFinite(g?.lat) || !Number.isFinite(g?.lon)) continue;
            // Skip duplicate closing vertex
            if (i === geom.length - 1 && ring.length > 0 && Math.hypot(g.lat - ring[0][0], g.lon - ring[0][1]) < 1e-7) {
              continue;
            }
            ring.push([g.lat, g.lon]);
          }
          if (ring.length < 3) continue;

          const enPoly = ring.map(([la, lo]) => toEN(la, lo));
          const area = Math.abs(signedArea2D(enPoly));
          if (area < 12 || area > 25000) continue; // Reject tiny sheds & mega-blocks

          // Find closest wall segment on this building to the placed door (0, 0)!
          let minEdgeDist = Infinity;
          let bestEdge = null;
          for (let i = 0; i < enPoly.length; i++) {
            const a = enPoly[i];
            const b = enPoly[(i + 1) % enPoly.length];
            const ex = b.x - a.x;
            const ey = b.y - a.y;
            const elen2 = ex * ex + ey * ey;
            if (elen2 < 0.25) continue;
            const t = clamp((-a.x * ex + -a.y * ey) / elen2, 0, 1);
            const px = a.x + ex * t;
            const py = a.y + ey * t;
            const d = Math.hypot(px, py);
            if (d < minEdgeDist) {
              minEdgeDist = d;
              bestEdge = { a, b, px, py, ex, ey, elen: Math.sqrt(elen2) };
            }
          }
          if (!bestEdge || minEdgeDist > 8.5) continue;

          const containsInside = pointInPoly2D(inPtEN.x, inPtEN.y, enPoly);
          const containsDoor = pointInPoly2D(0, 0, enPoly);
          const score = minEdgeDist + (containsInside ? 0 : containsDoor ? 2.5 : 8.0);
          if (score < bestScore) {
            bestScore = score;
            best = { ring, enPoly, bestEdge, minEdgeDist, area };
          }
        }

        if (best) {
          // Compute exact perpendicular inward normal from the closest OSM building wall segment!
          const { a, b, px, py, ex, ey, elen } = best.bestEdge;
          let n1x = -ey / elen;
          let n1y = ex / elen;
          // Test which perpendicular side points INSIDE the building polygon!
          const testX = px + n1x * 0.6;
          const testY = py + n1y * 0.6;
          if (!pointInPoly2D(testX, testY, best.enPoly)) {
            n1x = -n1x;
            n1y = -n1y;
          }
          // Only snap heading if OSM wall faces roughly the same direction (within 65°) as the door!
          const dotAlign = n1x * dirInX + n1y * dirInY;
          const snappedHeadingRad = dotAlign > 0.42 ? Math.atan2(n1x, n1y) : house.headingRad;

          // Align the exact-shape OSM polygon so its wall edge sits 0.00 m flush behind the visible 3D doorframe!
          const shiftLat = -py / 111320;
          const shiftLon = -px / (111320 * cosLat);
          const alignedPoly = best.minEdgeDist < 3.5
            ? best.ring.map(([la, lo]) => [la + shiftLat, lo + shiftLon])
            : best.ring;

          return {
            polyLatLon: alignedPoly,
            snappedHeadingRad,
            area: best.area,
          };
        }
        return null;
      } catch {
        clearTimeout(timer);
      }
    }
    return null;
  }

  /**
   * Sample the real Google 3D Tiles roof elevation across a dense 7×7 grid strictly inside
   * the scanned house polygon so the interior ceiling sits snugly UNDERNEATH the real exterior
   * roof (tall open-plan space matching the house, ZERO exterior bulging!).
   */
  _scanInteriorCeilingHeight(house, player) {
    if (!house?.floorPolyInsetLocal || !house?.boundsLocal) return DEFAULT_CEILING_H;
    const excl = [...(player ? player.avatar.getExcludedObjects() : []), ...this.getExcludedObjects()];
    const b = house.boundsLocal;
    const poly = house.floorPolyInsetLocal;
    const spanX = Math.max(1.0, b.maxX - b.minX);
    const spanY = Math.max(1.0, b.maxY - b.minY);

    const roofDeltas = [];
    const prev = this.world.interiors;
    this.world.interiors = null;
    try {
      const gridN = 6;
      for (let gy = 0; gy < gridN; gy++) {
        const ly = b.minY + ((gy + 0.5) / gridN) * spanY;
        for (let gx = 0; gx < gridN; gx++) {
          const lx = b.minX + ((gx + 0.5) / gridN) * spanX;
          if (!pointInPoly2D(lx, ly, poly)) continue;
          const pt = this._houseLocalToWorld(house, lx, ly, house.floorH);
          const c = Cesium.Cartographic.fromCartesian(pt);
          if (!c) continue;
          const h = this.world.sampleGroundHeight(c, excl, house.floorH + 14);
          if (Number.isFinite(h)) {
            const dh = h - house.floorH;
            if (dh > 2.4 && dh < 18.0) roofDeltas.push(dh);
          }
        }
      }
    } finally {
      this.world.interiors = prev;
    }

    if (roofDeltas.length < 3) return DEFAULT_CEILING_H;
    roofDeltas.sort((a, b2) => a - b2);
    // Use 20th-percentile interior roof height minus 35 cm clearance so roof slopes never poke through!
    const lowRoof = roofDeltas[Math.floor(roofDeltas.length * 0.2)];
    return clamp(lowRoof - 0.35, 2.48, 3.65);
  }

  /**
   * Fallback when OSM lacks a building footprint: cast 24 radial rays around 360° across the real
   * Google 3D Tiles roof heights to trace the ACTUAL multi-sided shape of the house (NOT just a square box!).
   */
  _scan3DTilesHouseFootprint(house, player) {
    const excl = [...(player ? player.avatar.getExcludedObjects() : []), ...this.getExcludedObjects()];
    const sampleLocalH = (lx, ly) => {
      const pt = this._houseLocalToWorld(house, lx, ly, house.floorH);
      const c = Cesium.Cartographic.fromCartesian(pt);
      if (!c) return undefined;
      const prev = this.world.interiors;
      this.world.interiors = null;
      const h = this.world.sampleGroundHeight(c, excl, house.floorH + 14);
      this.world.interiors = prev;
      return h;
    };

    // Measure roof elevation right inside the door (y = 1.6..3.2 m)
    const roofSamples = [
      sampleLocalH(0, 1.6),
      sampleLocalH(0, 2.8),
      sampleLocalH(-1.1, 2.2),
      sampleLocalH(1.1, 2.2),
    ].filter((v) => Number.isFinite(v));
    const roofH = roofSamples.length > 0 ? Math.max(...roofSamples) : house.floorH + 5.0;
    const isHouseRoof = (h) => Number.isFinite(h) && h > house.floorH + 1.85 && h >= roofH - 4.0;

    const marchRay = (ox, oy, dx, dy, stepM, maxSteps) => {
      let lastDist = 0;
      let missStreak = 0;
      for (let i = 1; i <= maxSteps; i++) {
        const d = i * stepM;
        const h = sampleLocalH(ox + dx * d, oy + dy * d);
        if (isHouseRoof(h)) {
          lastDist = d;
          missStreak = 0;
        } else {
          missStreak++;
          if (missStreak >= 2) break;
        }
      }
      return lastDist;
    };

    // Find interior centroid anchor along forward & lateral axes first
    const stepM = 0.60;
    const fwdDist = clamp(marchRay(0, 0.35, 0, 1, stepM, 34) + 0.35, 4.2, 22.0);
    const anchorY = clamp(fwdDist * 0.45, 1.8, 9.0);
    const lInit = marchRay(0, anchorY, -1, 0, stepM, 24);
    const rInit = marchRay(0, anchorY, 1, 0, stepM, 24);
    const anchorX = clamp((rInit - lInit) * 0.35, -6.0, 6.0);

    // Cast 24 radial rays around 360° from (anchorX, anchorY) to trace exact non-rectangular footprint!
    const numRays = 24;
    const radialPts = [];
    let minX = Infinity, maxX = -Infinity, maxY = 0;
    for (let i = 0; i < numRays; i++) {
      const ang = (i / numRays) * Math.PI * 2;
      const dx = Math.cos(ang);
      const dy = Math.sin(ang);
      const d = marchRay(anchorX, anchorY, dx, dy, stepM, 30);
      const distUse = clamp(d > 0.6 ? d + 0.25 : 2.2, 1.4, 20.0);
      let px = anchorX + dx * distUse;
      let py = anchorY + dy * distUse;
      // Keep the front door facade strictly behind the placed door plane (y >= 0.06)!
      if (py < 0.06) py = 0.06;
      radialPts.push({ x: px, y: py });
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
    }

    // Simplify micro-jitter so scanned walls form crisp clean architectural segments matching the real house!
    const cleanLocal = simplifyClosedPoly2D(radialPts, 0.75, 0.32);
    const finalLocal = cleanLocal.length >= 3 ? cleanLocal : radialPts;

    const polyLatLon = finalLocal.map((p) => {
      const w = this._houseLocalToWorld(house, p.x, p.y, house.floorH);
      const c = Cesium.Cartographic.fromCartesian(w);
      return [Cesium.Math.toDegrees(c.latitude), Cesium.Math.toDegrees(c.longitude)];
    });

    const ceilingH = clamp(roofH - house.floorH - 0.45, 2.52, 3.65);
    return {
      polyLatLon,
      widthM: Math.max(3.5, maxX - minX),
      depthM: Math.max(4.0, maxY),
      ceilingH,
    };
  }

  async rebuildNearbyHouseFloor(player) {
    const house = this._findBestHouseForPlayer(player, 24);
    if (!house) {
      this.callbacks.onFeedback?.('🚪 Place a door on a house first!');
      return false;
    }
    this.callbacks.onFeedback?.('📐 Measuring full house footprint...');
    return this._detectAndBuildFullHouseFloor(house, player);
  }

  nudgeNearbyDoor(player, { dHeadingDeg = 0, dFloorM = 0 } = {}) {
    const house = this._findBestHouseForPlayer(player, 20);
    if (!house) {
      this.callbacks.onFeedback?.('Stand near a placed door to adjust it.');
      return false;
    }
    if (dHeadingDeg) house.headingRad += Cesium.Math.toRadians(dHeadingDeg);
    if (dFloorM) house.floorH += dFloorM;
    this._computeHouseMatrices(house);
    this._rebuildDoorPrimitives(house);
    this._rebuildFloorPrimitives(house);
    this._savePersistedHouses();
    this.callbacks.onBroadcastHouse?.({ op: 'upsert', house: this._serializeHouse(house) });
    this.audio?.playToggle(true);
    return true;
  }

  deleteNearbyHouse(player) {
    const house = this._findBestHouseForPlayer(player, 24);
    if (!house) {
      this.callbacks.onFeedback?.('No placed door found nearby to remove.');
      return false;
    }
    const id = house.id;
    this._destroyHouse(id);
    this._savePersistedHouses();
    this.callbacks.onBroadcastHouse?.({ op: 'delete', id });
    this.audio?.playToggle(false);
    this.callbacks.onFeedback?.('🗑 Removed door and house floor.');
    return true;
  }

  toggleNearbyDoor() {
    if (!this.nearbyDoor || !this.nearbyDoor.house) return false;
    const h = this.nearbyDoor.house;
    h.isOpen = !h.isOpen;
    this._savePersistedHouses();
    this.callbacks.onBroadcastHouse?.({ op: 'door', id: h.id, isOpen: h.isOpen });
    this.audio?.playToggle(h.isOpen);
    return true;
  }

  receiveNetworkUpdate(data) {
    if (!data) return;
    if (data.op === 'delete' && data.id) {
      this._destroyHouse(data.id);
      return;
    }
    if (data.op === 'door' && data.id) {
      const h = this.houses.get(data.id);
      if (h) h.isOpen = Boolean(data.isOpen);
      return;
    }
    if (data.op === 'upsert' && data.house && data.house.id && data.house.v === 2) {
      this._mountHouseRecord(data.house);
    }
  }

  _findBestHouseForPlayer(player, maxDistM = 24) {
    if (!player || this.houses.size === 0) return null;
    const pLat = Cesium.Math.toDegrees(player.latRad);
    const pLon = Cesium.Math.toDegrees(player.lonRad);
    const cosLat = Math.max(0.2, Math.cos(player.latRad));

    let best = null;
    let bestD = maxDistM;
    for (const h of this.houses.values()) {
      const d = Math.hypot((h.lat - pLat) * 111320, (h.lon - pLon) * 111320 * cosLat);
      if (d < bestD) {
        bestD = d;
        best = h;
      }
    }
    return best;
  }

  _computeHouseMatrices(house) {
    const origin = Cesium.Cartesian3.fromDegrees(house.lon, house.lat, house.floorH);
    const enu = Cesium.Transforms.eastNorthUpToFixedFrame(origin);
    const rotZ = Cesium.Matrix3.fromRotationZ(-house.headingRad);
    const rot4 = Cesium.Matrix4.fromRotationTranslation(rotZ);
    house.modelMatrix = Cesium.Matrix4.multiply(enu, rot4, new Cesium.Matrix4());
    house.invModelMatrix = Cesium.Matrix4.inverseTransformation(house.modelMatrix, new Cesium.Matrix4());

    // Precompute normalized CCW local 2D floor & strictly-inset interior wall polygon!
    if (Array.isArray(house.floorPolyLatLon) && house.floorPolyLatLon.length >= 3) {
      let rawLocal = house.floorPolyLatLon.map(([la, lo]) => {
        const w = Cesium.Cartesian3.fromDegrees(lo, la, house.floorH);
        const l = Cesium.Matrix4.multiplyByPoint(house.invModelMatrix, w, new Cesium.Cartesian3());
        return { x: l.x, y: l.y };
      });
      // Guarantee strictly counter-clockwise (CCW) orientation and drop sub-40cm micro-jitter vertices
      if (signedArea2D(rawLocal) < 0) {
        rawLocal = rawLocal.reverse();
      }
      rawLocal = simplifyClosedPoly2D(rawLocal, 0.40, 0.16);
      house.floorPolyLocal = rawLocal;
      // Generous 36 cm inward inset keeps interior walls, floor & ceiling STRICTLY inside the real house!
      const insetPoly = insetPolygon2D(rawLocal, INTERIOR_WALL_INSET_M);
      house.floorPolyInsetLocal = signedArea2D(insetPoly) > 4.0 ? insetPoly : insetPolygon2D(rawLocal, 0.14);
      // Slightly looser 24 cm inset for exact polygon shader cleanup (guarantees ZERO outside geometry inside, ZERO exterior damage!)
      const maskPoly = insetPolygon2D(rawLocal, 0.24);
      house.floorPolyMaskLocal = signedArea2D(maskPoly) > 4.0 ? maskPoly : house.floorPolyInsetLocal;
      house.floorAreaM2 = Math.abs(signedArea2D(rawLocal));

      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const p of rawLocal) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      house.boundsLocal = { minX, maxX, minY, maxY };
    } else {
      house.floorPolyLocal = null;
      house.floorPolyInsetLocal = null;
      house.floorPolyMaskLocal = null;
      house.boundsLocal = null;
      house.floorAreaM2 = 0;
    }
  }

  /**
   * Rasterize the exact multi-sided real house interior polygon into a 64×64 RGBA TextureUniform
   * so Google 3D Tiles CustomShader cleanly discards ANY stray outside photogrammetry dipping
   * inside ANY shape of house (L-shape, T-shape, bay windows, angled wings) without ever
   * clipping a single millimeter of the house's real exterior!
   */
  _buildRoomMaskTexture(house) {
    const poly = house?.floorPolyMaskLocal || house?.floorPolyInsetLocal || house?.floorPolyLocal;
    const b = house?.boundsLocal;
    if (!poly || poly.length < 3 || !b) {
      house.roomMaskTex = null;
      house.roomMaskRect = null;
      return;
    }
    const pad = 0.25;
    const minX = b.minX - pad;
    const minY = b.minY - pad;
    const spanX = Math.max(0.5, (b.maxX - b.minX) + pad * 2);
    const spanY = Math.max(0.5, (b.maxY - b.minY) + pad * 2);
    const sz = 64;
    const rgba = new Uint8Array(sz * sz * 4);

    for (let py = 0; py < sz; py++) {
      const ly = minY + ((py + 0.5) / sz) * spanY;
      const rowOff = py * sz * 4;
      for (let px = 0; px < sz; px++) {
        const lx = minX + ((px + 0.5) / sz) * spanX;
        const inside = pointInPoly2D(lx, ly, poly) ? 255 : 0;
        const idx = rowOff + px * 4;
        rgba[idx] = inside;
        rgba[idx + 1] = inside;
        rgba[idx + 2] = 0;
        rgba[idx + 3] = 255;
      }
    }

    house.roomMaskTex = new Cesium.TextureUniform({
      typedArray: rgba,
      width: sz,
      height: sz,
      pixelFormat: Cesium.PixelFormat.RGBA,
      pixelDatatype: Cesium.PixelDatatype.UNSIGNED_BYTE,
      minificationFilter: Cesium.TextureMinificationFilter.LINEAR,
      magnificationFilter: Cesium.TextureMagnificationFilter.LINEAR,
      repeat: false,
    });
    house.roomMaskRect = { minX, minY, spanX, spanY };
    if (this._boundRoomMaskHouseId === house.id) {
      this._boundRoomMaskHouseId = null; // Force shader re-upload on next frame
    }
  }

  _worldToHouseLocal(house, worldCartesian) {
    return Cesium.Matrix4.multiplyByPoint(
      house.invModelMatrix,
      worldCartesian,
      new Cesium.Cartesian3()
    );
  }

  _houseLocalToWorld(house, x, y, z) {
    return Cesium.Matrix4.multiplyByPoint(
      house.modelMatrix,
      new Cesium.Cartesian3(x, y, z),
      new Cesium.Cartesian3()
    );
  }

  _mountHouseRecord(raw) {
    const existing = this.houses.get(raw.id);
    const house = existing || {
      id: raw.id,
      framePrim: null,
      doorPrim: null,
      floorPrim: null,
      interiorShellPrim: null,
      vestibulePrim: null,
      ceilingH: DEFAULT_CEILING_H,
      doorAngle: raw.isOpen ? 1.78 : 0,
    };

    house.lat = Number(raw.lat);
    house.lon = Number(raw.lon);
    house.floorH = Number(raw.floorH) || 0;
    house.headingRad = Number(raw.headingRad) || 0;
    house.isOpen = Boolean(raw.isOpen);
    house.ceilingH = Number.isFinite(raw.ceilingH) ? clamp(raw.ceilingH, 2.45, 3.65) : DEFAULT_CEILING_H;
    house.floorSource = raw.floorSource || '';
    house.floorPolyLatLon = Array.isArray(raw.floorPolyLatLon) ? raw.floorPolyLatLon : null;

    this._computeHouseMatrices(house);
    this._buildRoomMaskTexture(house);
    this.houses.set(house.id, house);
    this._rebuildDoorPrimitives(house);
    this._rebuildFloorPrimitives(house);
    return house;
  }

  _destroyHouse(id) {
    const h = this.houses.get(id);
    if (!h) return;
    this._removeDoorPrimitives(h);
    this._removeFloorPrimitives(h);
    this.houses.delete(id);
    if (this.selectedHouseId === id) this.selectedHouseId = null;
    if (this.nearbyDoor?.house?.id === id) this.nearbyDoor = null;
  }

  _removeDoorPrimitives(h) {
    const scene = this.viewer.scene;
    if (h.framePrim && !h.framePrim.isDestroyed()) scene.primitives.remove(h.framePrim);
    if (h.doorPrim && !h.doorPrim.isDestroyed()) scene.primitives.remove(h.doorPrim);
    h.framePrim = null;
    h.doorPrim = null;
  }

  _removeFloorPrimitives(h) {
    const scene = this.viewer.scene;
    if (h.floorPrim && !h.floorPrim.isDestroyed()) scene.primitives.remove(h.floorPrim);
    if (h.interiorShellPrim && !h.interiorShellPrim.isDestroyed()) scene.primitives.remove(h.interiorShellPrim);
    if (h.vestibulePrim && !h.vestibulePrim.isDestroyed()) scene.primitives.remove(h.vestibulePrim);
    h.floorPrim = null;
    h.interiorShellPrim = null;
    h.vestibulePrim = null;
  }

  /**
   * Build ONLY the fitted walnut door frame, brass threshold, and animated hinged wooden door leaf
   * sitting flush against the real Google 3D house wall (ZERO fake box/walls!).
   */
  _rebuildDoorPrimitives(house) {
    this._removeDoorPrimitives(house);

    const frameCol = '#3b2414';
    const trimCol = '#4c301c';
    const sillCol = '#b48a3c';
    const halfDW = DOOR_WIDTH * 0.5;
    // Slight -0.06 m outward seating so the door frame hugs the real 3D house wall with zero Z-fighting!
    const yFrame = -0.05;

    const frameParts = [
      // Left & right vertical door jambs
      makeBoxInst(0.09, FRAME_DEPTH, DOOR_HEIGHT + 0.08, -halfDW - 0.04, yFrame, (DOOR_HEIGHT + 0.08) * 0.5, frameCol),
      makeBoxInst(0.09, FRAME_DEPTH, DOOR_HEIGHT + 0.08, halfDW + 0.04, yFrame, (DOOR_HEIGHT + 0.08) * 0.5, frameCol),
      // Outer architectural casing trim framing the doorway neatly against the real facade
      makeBoxInst(0.07, 0.05, DOOR_HEIGHT + 0.14, -halfDW - 0.085, yFrame - FRAME_DEPTH * 0.5, (DOOR_HEIGHT + 0.14) * 0.5, trimCol),
      makeBoxInst(0.07, 0.05, DOOR_HEIGHT + 0.14, halfDW + 0.085, yFrame - FRAME_DEPTH * 0.5, (DOOR_HEIGHT + 0.14) * 0.5, trimCol),
      // Top header lintel + subtle crown molding
      makeBoxInst(DOOR_WIDTH + 0.24, FRAME_DEPTH + 0.04, 0.11, 0, yFrame - 0.01, DOOR_HEIGHT + 0.055, frameCol),
      makeBoxInst(DOOR_WIDTH + 0.30, 0.09, 0.06, 0, yFrame - FRAME_DEPTH * 0.5, DOOR_HEIGHT + 0.125, trimCol),
      // Brass threshold sill plate flush on ground
      makeBoxInst(DOOR_WIDTH + 0.16, FRAME_DEPTH + 0.08, 0.04, 0, yFrame, 0.02, sillCol),
    ];

    house.framePrim = this.viewer.scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: frameParts,
        appearance: new Cesium.PerInstanceColorAppearance({
          translucent: false,
          closed: true,
        }),
        modelMatrix: Cesium.Matrix4.clone(house.modelMatrix),
        shadows: Cesium.ShadowMode.DISABLED,
        allowPicking: false,
        asynchronous: false,
      })
    );

    // Independent Animated Hinged Wooden Door Leaf (origin = left hinge axis!)
    const dw = DOOR_WIDTH - 0.04;
    const dh = DOOR_HEIGHT - 0.04;
    const doorParts = [
      // Main rich walnut door slab
      makeBoxInst(dw, 0.065, dh, dw * 0.5, 0, dh * 0.5 + 0.03, '#6b3e21'),
      // Recessed decorative upper & lower panels (front & back!)
      makeBoxInst(dw * 0.72, 0.082, dh * 0.34, dw * 0.5, 0, dh * 0.72 + 0.03, '#563119'),
      makeBoxInst(dw * 0.72, 0.082, dh * 0.32, dw * 0.5, 0, dh * 0.27 + 0.03, '#563119'),
      // Golden brass lever handles (both outside & inside)
      makeBoxInst(0.14, 0.14, 0.038, dw - 0.13, 0, 1.00, '#eab308'),
      makeBoxInst(0.055, 0.17, 0.11, dw - 0.08, 0, 1.00, '#ca8a04'),
      // Brushed steel hinge knuckles along left jamb
      makeBoxInst(0.04, 0.08, 0.12, 0.01, 0, 0.38, '#94a3b8'),
      makeBoxInst(0.04, 0.08, 0.12, 0.01, 0, 1.72, '#94a3b8'),
    ];

    house.doorPrim = this.viewer.scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: doorParts,
        appearance: new Cesium.PerInstanceColorAppearance({
          translucent: false,
          closed: true,
        }),
        modelMatrix: Cesium.Matrix4.clone(house.modelMatrix),
        shadows: Cesium.ShadowMode.DISABLED,
        allowPicking: false,
        asynchronous: false,
      })
    );
    this._updateDoorMatrix(house);
  }

  /**
   * Build the complete STRICTLY-INSIDE House Interior:
   *   1. Walkable warm oak hardwood floor across the entire inset real house polygon
   *   2. One-sided INWARD-FACING interior drywall walls, dark walnut baseboards & crown molding
   *      along EVERY edge of the house polygon (sliced cleanly around the openable doorway!)
   *   3. One-sided DOWNWARD-FACING matte white ceiling + warm glowing ceiling light panels
   *   4. Clean walnut doorway vestibule tunnel bridging the exterior door frame to the interior wall
   *
   * Because walls & ceiling use back-face culling facing STRICTLY INWARD and sit inset inside the
   * real building footprint, the house's OUTSIDE appearance is 100% UNCHANGED!
   */
  _rebuildFloorPrimitives(house) {
    this._removeFloorPrimitives(house);
    const poly = house.floorPolyInsetLocal || house.floorPolyLocal;
    if (!Array.isArray(poly) || poly.length < 3) return;

    const H = clamp(house.ceilingH || DEFAULT_CEILING_H, 2.45, 3.65);
    const floorTopZ = 0.04;
    const baseH = 0.16;
    const crownBot = H - 0.10;

    // 1. Walkable Oak Hardwood Floor (one-sided upward-facing surface strictly inside the house!)
    const tris = triangulateCCW2D(poly);
    if (tris.length < 3) return;

    const floorPos = [], floorNorm = [], floorInd = [];
    const ceilPos = [], ceilNorm = [], ceilInd = [];
    for (let i = 0; i < poly.length; i++) {
      floorPos.push(poly[i].x, poly[i].y, floorTopZ);
      floorNorm.push(0, 0, 1);
      ceilPos.push(poly[i].x, poly[i].y, H);
      ceilNorm.push(0, 0, -1);
    }
    for (let i = 0; i < tris.length; i += 3) {
      // Floor: CCW (+Z upward normal -> visible from inside looking down!)
      floorInd.push(tris[i], tris[i + 1], tris[i + 2]);
      // Ceiling: Reversed CW (-Z downward normal -> visible from inside looking up, CULLED from outside!)
      ceilInd.push(tris[i], tris[i + 2], tris[i + 1]);
    }

    // Also add subtle interior wall buckets with slight natural shading variation per wall orientation
    const wallLight = { pos: [], norm: [], ind: [] };
    const wallShade = { pos: [], norm: [], ind: [] };
    const baseboard = { pos: [], norm: [], ind: [] };
    const crown = { pos: [], norm: [], ind: [] };

    const pushInwardQuad = (bucket, ax, ay, bx, by, z0, z1) => {
      const dx = bx - ax, dy = by - ay;
      const len = Math.hypot(dx, dy);
      if (len < 0.02 || z1 <= z0 + 0.01) return;
      // For CCW polygon edge A -> B, inward normal is (-dy, +dx) / len
      const nx = -dy / len;
      const ny = dx / len;
      const base = bucket.pos.length / 3;
      bucket.pos.push(ax, ay, z0, ax, ay, z1, bx, by, z1, bx, by, z0);
      bucket.norm.push(nx, ny, 0, nx, ny, 0, nx, ny, 0, nx, ny, 0);
      bucket.ind.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };

    // Identify which polygon edge is the doorway edge (closest to door center (0, 0))
    let doorEdgeIdx = -1;
    let bestDoorDist = Infinity;
    let doorEdgeProj = null;

    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const ex = b.x - a.x, ey = b.y - a.y;
      const elen2 = ex * ex + ey * ey;
      if (elen2 < 0.25) continue;
      const t = clamp((-a.x * ex + -a.y * ey) / elen2, 0, 1);
      const px = a.x + ex * t;
      const py = a.y + ey * t;
      const d = Math.hypot(px, py);
      if (d < bestDoorDist) {
        bestDoorDist = d;
        doorEdgeIdx = i;
        doorEdgeProj = { px, py, t, len: Math.sqrt(elen2) };
      }
    }

    const halfDW = DOOR_WIDTH * 0.5;
    let vestDepth = INTERIOR_WALL_INSET_M + 0.06;

    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const ex = b.x - a.x, ey = b.y - a.y;
      const elen = Math.hypot(ex, ey);
      if (elen < 0.05) continue;
      const ux = ex / elen, uy = ey / elen;
      // Subtle natural light/shadow contrast between perpendicular interior walls
      const nx = -uy, ny = ux;
      const wallBucket = (nx * 0.6 + ny * 0.8) >= 0 ? wallLight : wallShade;

      const emitSpan = (u0, u1, z0, z1) => {
        if (u1 - u0 < 0.03) return;
        const p0x = a.x + ux * u0, p0y = a.y + uy * u0;
        const p1x = a.x + ux * u1, p1y = a.y + uy * u1;
        if (z0 <= floorTopZ + 0.01) {
          pushInwardQuad(baseboard, p0x, p0y, p1x, p1y, floorTopZ, Math.min(baseH, z1));
        }
        const midZ0 = Math.max(z0, baseH);
        const midZ1 = Math.min(z1, crownBot);
        if (midZ1 > midZ0 + 0.01) {
          pushInwardQuad(wallBucket, p0x, p0y, p1x, p1y, midZ0, midZ1);
        }
        if (z1 >= crownBot + 0.01) {
          pushInwardQuad(crown, p0x, p0y, p1x, p1y, Math.max(z0, crownBot), z1);
        }
      };

      // Slice a clean physical doorway opening out of the front interior wall!
      if (i === doorEdgeIdx && doorEdgeProj && bestDoorDist < 2.2) {
        const uCenter = doorEdgeProj.t * elen;
        const uD0 = clamp(uCenter - halfDW, 0.04, elen - 0.04);
        const uD1 = clamp(uCenter + halfDW, uD0 + 0.2, elen - 0.04);
        vestDepth = clamp(doorEdgeProj.py + 0.06, 0.14, 1.35);

        emitSpan(0, uD0, floorTopZ, H);
        emitSpan(uD1, elen, floorTopZ, H);
        // Transom drywall above the doorway (DOOR_HEIGHT .. H)
        emitSpan(uD0, uD1, DOOR_HEIGHT, H);
      } else {
        emitSpan(0, elen, floorTopZ, H);
      }
    }

    // Distribute warm recessed ceiling light panels evenly across the ENTIRE open-plan house shape!
    const lightPos = [], lightNorm = [], lightInd = [];
    const pushCeilingLight = (lx, ly, hw = 0.55, hd = 0.42) => {
      const base = lightPos.length / 3;
      lightPos.push(
        lx - hw, ly - hd, H - 0.015,
        lx + hw, ly - hd, H - 0.015,
        lx + hw, ly + hd, H - 0.015,
        lx - hw, ly + hd, H - 0.015
      );
      lightNorm.push(0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1);
      lightInd.push(base, base + 2, base + 1, base, base + 3, base + 2);
    };

    const b = house.boundsLocal;
    if (b) {
      const spacing = 4.0;
      const nx = Math.max(1, Math.min(5, Math.floor((b.maxX - b.minX) / spacing)));
      const ny = Math.max(1, Math.min(5, Math.floor((b.maxY - b.minY) / spacing)));
      for (let iy = 0; iy < ny; iy++) {
        const ly = b.minY + ((iy + 0.5) / ny) * (b.maxY - b.minY);
        for (let ix = 0; ix < nx; ix++) {
          const lx = b.minX + ((ix + 0.5) / nx) * (b.maxX - b.minX);
          if (pointInPoly2D(lx, ly, poly) && distToPolyEdges2D(lx, ly, poly) > 0.95) {
            pushCeilingLight(lx, ly);
          }
        }
      }
    }
    if (lightPos.length === 0) {
      let cx = 0, cy = 0;
      for (const p of poly) { cx += p.x; cy += p.y; }
      cx /= poly.length;
      cy /= poly.length;
      if (!pointInPoly2D(cx, cy, poly)) {
        cx = 0;
        cy = Math.min(2.2, vestDepth + 1.2);
      }
      pushCeilingLight(cx, cy, 0.60, 0.44);
    }

    const instances = [
      makeOneSidedMeshInst(floorPos, floorNorm, floorInd, '#9c6d46'),      // Warm oak hardwood floor
      makeOneSidedMeshInst(ceilPos, ceilNorm, ceilInd, '#f3f4f6'),         // Clean matte white ceiling
      makeOneSidedMeshInst(lightPos, lightNorm, lightInd, '#fef9c3'),      // Warm recessed ceiling light
      makeOneSidedMeshInst(wallLight.pos, wallLight.norm, wallLight.ind, '#efe9df'), // Sunlit warm cream drywall
      makeOneSidedMeshInst(wallShade.pos, wallShade.norm, wallShade.ind, '#e2dbd0'), // Shaded warm drywall
      makeOneSidedMeshInst(baseboard.pos, baseboard.norm, baseboard.ind, '#5b3e24'), // Dark walnut baseboards
      makeOneSidedMeshInst(crown.pos, crown.norm, crown.ind, '#d6cfc4'),             // Ceiling crown molding
    ].filter(Boolean);

    try {
      house.interiorShellPrim = this.viewer.scene.primitives.add(
        new Cesium.Primitive({
          geometryInstances: instances,
          appearance: new Cesium.PerInstanceColorAppearance({
            flat: true,
            translucent: false,
            closed: false,
            renderState: {
              cull: {
                enabled: true,
                face: Cesium.CullFace.BACK,
              },
              depthTest: { enabled: true },
              depthMask: true,
            },
          }),
          modelMatrix: Cesium.Matrix4.clone(house.modelMatrix),
          shadows: Cesium.ShadowMode.DISABLED,
          allowPicking: false,
          asynchronous: false,
        })
      );

      // Doorway vestibule tunnel bridging the exterior door frame cleanly to the inset interior wall!
      const vLen = Math.max(0.18, vestDepth + 0.10);
      const vMidY = -0.05 + vLen * 0.5;
      const vestParts = [
        // Left & right dark-walnut doorway tunnel liners
        makeBoxInst(0.05, vLen, DOOR_HEIGHT, -halfDW - 0.02, vMidY, DOOR_HEIGHT * 0.5, '#4c301c'),
        makeBoxInst(0.05, vLen, DOOR_HEIGHT, halfDW + 0.02, vMidY, DOOR_HEIGHT * 0.5, '#4c301c'),
        // Top doorway tunnel header liner
        makeBoxInst(DOOR_WIDTH + 0.08, vLen, 0.06, 0, vMidY, DOOR_HEIGHT + 0.02, '#4c301c'),
        // Seamless hardwood floor threshold bridge across the doorway opening
        makeBoxInst(DOOR_WIDTH + 0.04, vLen + 0.12, 0.05, 0, vMidY, 0.018, '#9c6d46'),
      ];
      house.vestibulePrim = this.viewer.scene.primitives.add(
        new Cesium.Primitive({
          geometryInstances: vestParts,
          appearance: new Cesium.PerInstanceColorAppearance({
            translucent: false,
            closed: true,
          }),
          modelMatrix: Cesium.Matrix4.clone(house.modelMatrix),
          shadows: Cesium.ShadowMode.DISABLED,
          allowPicking: false,
          asynchronous: false,
        })
      );
    } catch {}
  }

  _updateDoorMatrix(house) {
    if (!house.doorPrim) return;
    // Pivot smoothly around left door jamb (-DOOR_WIDTH/2 + 0.02, -0.05, 0) swinging INWARD into the house!
    const hingeT = Cesium.Matrix4.fromTranslation(new Cesium.Cartesian3(-DOOR_WIDTH * 0.5 + 0.02, -0.05, 0));
    const rot = Cesium.Matrix4.fromRotationTranslation(Cesium.Matrix3.fromRotationZ(house.doorAngle));
    const localDoor = Cesium.Matrix4.multiply(hingeT, rot, new Cesium.Matrix4());
    Cesium.Matrix4.multiply(house.modelMatrix, localDoor, house.doorPrim.modelMatrix);
  }

  /**
   * Returns true if the player is standing on the floor inside any house (used by 3P camera to step inside smoothly!).
   */
  isPlayerInsideHouse(player) {
    if (!player || this.houses.size === 0 || player.scale > 2.0) return false;
    const pLat = Cesium.Math.toDegrees(player.latRad);
    const pLon = Cesium.Math.toDegrees(player.lonRad);
    for (const h of this.houses.values()) {
      if (!h.floorPolyLocal || Math.abs(pLat - h.lat) > 0.001 || Math.abs(pLon - h.lon) > 0.0015) continue;
      if (player.feetHeight < h.floorH - 1.2 || player.feetHeight > h.floorH + 2.4) continue;
      Cesium.Cartesian3.fromRadians(player.lonRad, player.latRad, h.floorH, undefined, this._scratchPt);
      Cesium.Matrix4.multiplyByPoint(h.invModelMatrix, this._scratchPt, this._scratchLocal);
      if (pointInPoly2D(this._scratchLocal.x, this._scratchLocal.y, h.floorPolyLocal)) {
        return true;
      }
    }
    return false;
  }

  /**
   * Called by WorldManager.sampleGroundHeight(): provides exact walkable hardwood floor elevation
   * across the ENTIRE real house polygon AND across the open doorway threshold so walking straight
   * through the doorway onto the full house floor works effortlessly!
   */
  sampleFloorHeight(cartographic, currentFeetHeight = 0) {
    if (this.houses.size === 0 || !cartographic) return undefined;
    const latDeg = Cesium.Math.toDegrees(cartographic.latitude);
    const lonDeg = Cesium.Math.toDegrees(cartographic.longitude);

    for (const h of this.houses.values()) {
      if (Math.abs(latDeg - h.lat) > 0.001 || Math.abs(lonDeg - h.lon) > 0.0015) continue;
      // Only activate at ground-floor elevation (never interfere with walking on the roof!)
      if (Number.isFinite(currentFeetHeight)) {
        if (currentFeetHeight < h.floorH - 1.5 || currentFeetHeight > h.floorH + 2.3) {
          continue;
        }
      }
      Cesium.Cartesian3.fromRadians(
        cartographic.longitude,
        cartographic.latitude,
        h.floorH,
        undefined,
        this._scratchPt
      );
      Cesium.Matrix4.multiplyByPoint(h.invModelMatrix, this._scratchPt, this._scratchLocal);
      const lx = this._scratchLocal.x;
      const ly = this._scratchLocal.y;

      // 1. Open doorway passage channel (lets player step smoothly right through the real 3D facade wall!)
      if (h.doorAngle > 0.65 && Math.abs(lx) <= DOOR_WIDTH * 0.62 && ly >= -0.70 && ly <= 0.85) {
        return h.floorH + 0.04;
      }

      // 2. Anywhere inside the inset interior floor polygon!
      const walkPoly = h.floorPolyInsetLocal || h.floorPolyLocal;
      if (h.boundsLocal && walkPoly) {
        const b = h.boundsLocal;
        if (lx >= b.minX - 0.1 && lx <= b.maxX + 0.1 && ly >= b.minY - 0.1 && ly <= b.maxY + 0.1) {
          if (pointInPoly2D(lx, ly, walkPoly)) {
            return h.floorH + 0.04;
          }
        }
      }
    }
    return undefined;
  }

  /**
   * Called by PlayerController._tryMoveWithWallSlide():
   *  - Blocks walking through a CLOSED door!
   *  - Keeps player inside the house floor boundary except when stepping through an OPEN door!
   */
  isMoveBlocked(fromLatRad, fromLonRad, toLatRad, toLonRad, feetHeight) {
    if (this.houses.size === 0) return false;
    const tLat = Cesium.Math.toDegrees(toLatRad);
    const tLon = Cesium.Math.toDegrees(toLonRad);

    for (const h of this.houses.values()) {
      if (Math.abs(tLat - h.lat) > 0.001 || Math.abs(tLon - h.lon) > 0.0015) continue;
      if (feetHeight < h.floorH - 0.9 || feetHeight > h.floorH + 2.3) continue;

      const p0 = Cesium.Cartesian3.fromRadians(fromLonRad, fromLatRad, h.floorH);
      const p1 = Cesium.Cartesian3.fromRadians(toLonRad, toLatRad, h.floorH);
      const a = this._worldToHouseLocal(h, p0);
      const b = this._worldToHouseLocal(h, p1);

      const doorOpenEnough = h.doorAngle > 0.65;
      const inDoorGap = Math.abs(b.x) < DOOR_WIDTH * 0.48 && Math.abs(a.x) < DOOR_WIDTH * 0.58 && Math.abs(b.y) < 0.85;

      // Block stepping across the closed door plane (y = -0.05)
      const crossedDoorPlane = (a.y + 0.05) * (b.y + 0.05) <= 0 && Math.abs(b.x) <= DOOR_WIDTH * 0.6;
      if (crossedDoorPlane && !doorOpenEnough) return true;

      // If crossing the inset interior wall polygon anywhere OUTSIDE the open doorway -> block cleanly!
      const wallPoly = h.floorPolyInsetLocal || h.floorPolyLocal;
      if (wallPoly && wallPoly.length >= 3) {
        const aIn = pointInPoly2D(a.x, a.y, wallPoly);
        const bIn = pointInPoly2D(b.x, b.y, wallPoly);
        if (aIn !== bIn) {
          if (doorOpenEnough && inDoorGap) continue;
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Sync exact sub-millimeter 3D doorway cutout uniforms into Google 3D Tiles CustomShader
   * so opening the door punches a clean hollow opening right through the real 3D house facade
   * (zero Google 3D building geometry inside the doorway, and zero damage to 2nd floor or roof!).
   */
  _syncDoorCutoutShader() {
    const shader = this.world?.tilesetShader;
    if (!shader) return;

    const camPos = this.viewer.camera.positionWC;
    if (!camPos || this.houses.size === 0) {
      if (this._doorCutWasActive) {
        this._doorCutWasActive = false;
        shader.setUniform('u_doorCutActive', 0.0);
      }
      return;
    }

    let bestH = null;
    let bestDist = 45.0;
    for (const h of this.houses.values()) {
      const origin = Cesium.Cartesian3.fromDegrees(h.lon, h.lat, h.floorH, undefined, this._doorOriginScratch);
      const d = Cesium.Cartesian3.distance(camPos, origin);
      if (d < bestDist) {
        bestDist = d;
        bestH = h;
      }
    }

    if (!bestH) {
      if (this._doorCutWasActive) {
        this._doorCutWasActive = false;
        shader.setUniform('u_doorCutActive', 0.0);
        this._roomCutZScratch.x = 0.0;
        shader.setUniform('u_roomCutZ', this._roomCutZScratch);
      }
      return;
    }

    const origin = Cesium.Cartesian3.fromDegrees(bestH.lon, bestH.lat, bestH.floorH, undefined, this._doorOriginScratch);
    Cesium.Cartesian3.subtract(origin, camPos, this._doorRelCamScratch);
    const m = bestH.modelMatrix;
    this._doorRightScratch.x = m[0]; this._doorRightScratch.y = m[1]; this._doorRightScratch.z = m[2];
    this._doorFwdScratch.x   = m[4]; this._doorFwdScratch.y   = m[5]; this._doorFwdScratch.z   = m[6];
    this._doorUpScratch.x    = m[8]; this._doorUpScratch.y    = m[9]; this._doorUpScratch.z    = m[10];

    shader.setUniform('u_doorCutActive', 1.0);
    shader.setUniform('u_doorCutRelCam', this._doorRelCamScratch);
    shader.setUniform('u_doorCutRight', this._doorRightScratch);
    shader.setUniform('u_doorCutFwd', this._doorFwdScratch);
    shader.setUniform('u_doorCutUp', this._doorUpScratch);

    // Discard ANY stray Google 3D photogrammetry strictly inside the EXACT multi-sided house polygon
    // below the ceiling whenever inside OR looking through an open door (zero outside geometry inside,
    // zero damage to the house's real exterior!).
    const camLocal = this._worldToHouseLocal(bestH, camPos);
    const ceilH = bestH.ceilingH || DEFAULT_CEILING_H;
    const camInside = Boolean(
      bestH.floorPolyLocal &&
      pointInPoly2D(camLocal.x, camLocal.y, bestH.floorPolyLocal) &&
      camLocal.z > -0.25 &&
      camLocal.z < ceilH + 0.25
    );
    const lookingThroughOpenDoor = Boolean(bestH.doorAngle > 0.25 && bestDist < 11.0);

    if ((camInside || lookingThroughOpenDoor) && bestH.roomMaskTex && bestH.roomMaskRect) {
      if (this._boundRoomMaskHouseId !== bestH.id) {
        shader.setUniform('u_roomMaskTex', bestH.roomMaskTex);
        this._boundRoomMaskHouseId = bestH.id;
      }
      const r = bestH.roomMaskRect;
      this._roomMaskRectScratch.x = r.minX;
      this._roomMaskRectScratch.y = r.minY;
      this._roomMaskRectScratch.z = r.spanX;
      this._roomMaskRectScratch.w = r.spanY;
      this._roomCutZScratch.x = 1.0;
      this._roomCutZScratch.y = -0.18;
      this._roomCutZScratch.z = ceilH + 0.04;
      shader.setUniform('u_roomMaskRect', this._roomMaskRectScratch);
    } else {
      this._roomCutZScratch.x = 0.0;
    }
    shader.setUniform('u_roomCutZ', this._roomCutZScratch);
    this._doorCutWasActive = true;
  }

  /**
   * Per-frame animation for swinging doors, live doorway cutout & nearby door interaction detection.
   */
  update(dt, player) {
    const safeDt = Math.min(dt, 0.05);
    this._syncDoorCutoutShader();

    if (this.houses.size === 0 || !player) {
      this.nearbyDoor = null;
      return;
    }

    const pLat = Cesium.Math.toDegrees(player.latRad);
    const pLon = Cesium.Math.toDegrees(player.lonRad);
    const cosLat = Math.max(0.2, Math.cos(player.latRad));

    let closest = null;
    let closestD = 2.9;

    for (const h of this.houses.values()) {
      const targetAngle = h.isOpen ? 1.78 : 0.0;
      const diff = targetAngle - h.doorAngle;
      if (Math.abs(diff) > 0.002) {
        h.doorAngle += diff * Math.min(1, safeDt * 7.5);
        if (Math.abs(targetAngle - h.doorAngle) < 0.003) h.doorAngle = targetAngle;
        this._updateDoorMatrix(h);
      }

      if (player.scale <= 1.8) {
        const dH = Math.hypot((h.lat - pLat) * 111320, (h.lon - pLon) * 111320 * cosLat);
        const dZ = Math.abs(player.feetHeight - h.floorH);
        if (dH < closestD && dZ < 2.2) {
          closestD = dH;
          closest = { house: h, distM: dH };
        }
      }
    }

    this.nearbyDoor = closest;
  }
}
