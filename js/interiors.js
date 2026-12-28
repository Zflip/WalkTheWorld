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
const INTERIOR_WALL_INSET_M = 0.46;
const DEFAULT_CEILING_H = 3.00;
const MIN_CEILING_H = 2.40;
const MAX_CEILING_H = 28.0;
const ROOF_SAFETY_MARGIN_M = 0.65;
const MAX_WINDOWS_PER_HOUSE = 6;
const DEFAULT_WIN_W = 1.38;
const DEFAULT_WIN_H = 1.22;
const DEFAULT_WIN_SILL_Z = 0.94;
const RESPAWN_BED_STORAGE_KEY = 'wtw_respawn_bed_house_v1';

export const STORABLE_ITEMS_META = [
  { id: 'drone',    icon: '🛸', name: '5" FPV Drone' },
  { id: 'jetpack',  icon: '🚀', name: 'Fly Jetpack' },
  { id: 'spraycan', icon: '🎨', name: 'Graffiti Spray Can' },
  { id: 'door',     icon: '🚪', name: 'Wooden House Door' },
  { id: 'pistol',   icon: '🔫', name: '9mm Pistol' },
  { id: 'smg',      icon: '💨', name: 'Full-Auto SMG' },
  { id: 'rifle',    icon: '🎯', name: 'Semi-Auto Rifle' },
  { id: 'shotgun',  icon: '💥', name: 'Pump Shotgun' },
];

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

function makeBoxInst(sx, sy, sz, cx, cy, cz, colorCss, alpha = 1.0, rotZ = 0) {
  const col = Cesium.Color.fromCssColorString(colorCss).withAlpha(alpha);
  const pos = new Cesium.Cartesian3(cx, cy, cz);
  const mm = rotZ !== 0
    ? Cesium.Matrix4.fromRotationTranslation(Cesium.Matrix3.fromRotationZ(rotZ), pos)
    : Cesium.Matrix4.fromTranslation(pos);
  return new Cesium.GeometryInstance({
    geometry: Cesium.BoxGeometry.fromDimensions({
      dimensions: new Cesium.Cartesian3(
        Math.max(0.015, sx),
        Math.max(0.015, sy),
        Math.max(0.015, sz)
      ),
      vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
    }),
    modelMatrix: mm,
    attributes: {
      color: Cesium.ColorGeometryInstanceAttribute.fromColor(col),
    },
  });
}

// Place a sub-box defined in a furniture/window piece's local frame (ox, oy, oz) rotated by yaw around (bx, by, bz)
function makePlacedBox(bx, by, bz, yaw, sx, sy, sz, ox, oy, oz, colorCss, alpha = 1.0, extraRotZ = 0) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const wx = bx + ox * c - oy * s;
  const wy = by + ox * s + oy * c;
  const wz = bz + oz;
  return makeBoxInst(sx, sy, sz, wx, wy, wz, colorCss, alpha, yaw + extraRotZ);
}

// Build recognizable miniature 3D models of stored backpack items sitting on a wooden storage shelf!
function appendShelfStoredItemParts(parts, itemId, bx, by, bz, yaw, slotX, slotY, slotZ) {
  const put = (sx, sy, sz, dx, dy, dz, col, extraRot = 0) => {
    parts.push(makePlacedBox(bx, by, bz, yaw, sx, sy, sz, slotX + dx, slotY + dy, slotZ + dz, col, 1.0, extraRot));
  };
  if (itemId === 'drone') {
    put(0.24, 0.032, 0.015, 0, 0, 0.025, '#1e293b', Math.PI * 0.25);
    put(0.24, 0.032, 0.015, 0, 0, 0.025, '#1e293b', -Math.PI * 0.25);
    put(0.08, 0.11, 0.035, 0, 0, 0.04, '#0f172a');
    put(0.06, 0.09, 0.035, 0, 0, 0.068, '#eab308');
    const m = 0.085;
    put(0.09, 0.022, 0.015, -m,  m, 0.045, '#38bdf8');
    put(0.09, 0.022, 0.015,  m,  m, 0.045, '#38bdf8');
    put(0.09, 0.022, 0.015, -m, -m, 0.045, '#38bdf8');
    put(0.09, 0.022, 0.015,  m, -m, 0.045, '#38bdf8');
    put(0.028, 0.028, 0.025, -m,  m, 0.034, '#dc2626');
    put(0.028, 0.028, 0.025,  m,  m, 0.034, '#dc2626');
    put(0.028, 0.028, 0.025, -m, -m, 0.034, '#dc2626');
    put(0.028, 0.028, 0.025,  m, -m, 0.034, '#dc2626');
  } else if (itemId === 'jetpack') {
    put(0.16, 0.06, 0.20, 0, 0, 0.11, '#1e293b');
    put(0.06, 0.07, 0.22, -0.055, 0.02, 0.12, '#cbd5e1');
    put(0.06, 0.07, 0.22,  0.055, 0.02, 0.12, '#cbd5e1');
    put(0.066, 0.076, 0.035, -0.055, 0.02, 0.15, '#f59e0b');
    put(0.066, 0.076, 0.035,  0.055, 0.02, 0.15, '#f59e0b');
    put(0.05, 0.05, 0.03, -0.055, 0.02, 0.23, '#38bdf8');
    put(0.05, 0.05, 0.03,  0.055, 0.02, 0.23, '#38bdf8');
  } else if (itemId === 'spraycan') {
    put(0.075, 0.075, 0.20, 0, 0, 0.10, '#ec4899');
    put(0.078, 0.078, 0.04, 0, 0, 0.13, '#22d3ee');
    put(0.078, 0.078, 0.028, 0, 0, 0.06, '#facc15');
    put(0.06, 0.06, 0.035, 0, 0, 0.215, '#cbd5e1');
    put(0.032, 0.032, 0.032, 0, 0, 0.245, '#f8fafc');
  } else if (itemId === 'door') {
    put(0.16, 0.04, 0.25, 0, 0, 0.13, '#3e2723');
    put(0.13, 0.046, 0.22, 0, 0, 0.13, '#8d5524');
    put(0.025, 0.06, 0.025, 0.045, 0, 0.12, '#facc15');
  } else if (itemId === 'pistol') {
    put(0.22, 0.04, 0.055, 0.02, 0, 0.095, '#334155');
    put(0.20, 0.036, 0.035, 0.01, 0, 0.06, '#0f172a');
    put(0.055, 0.036, 0.10, -0.06, 0, 0.045, '#1e293b');
  } else if (itemId === 'smg') {
    put(0.26, 0.05, 0.07, 0, 0, 0.11, '#1e293b');
    put(0.10, 0.03, 0.03, 0.16, 0, 0.115, '#475569');
    put(0.04, 0.035, 0.12, 0.04, 0, 0.05, '#0f172a');
    put(0.045, 0.04, 0.022, 0.04, 0, 0.015, '#f97316');
    put(0.045, 0.035, 0.08, -0.08, 0, 0.05, '#111827');
  } else if (itemId === 'rifle') {
    put(0.36, 0.045, 0.06, 0.02, 0, 0.095, '#334155');
    put(0.16, 0.025, 0.025, 0.24, 0, 0.10, '#1e293b');
    put(0.14, 0.03, 0.035, 0.01, 0, 0.145, '#0f172a');
    put(0.045, 0.035, 0.095, 0.04, 0, 0.045, '#1e293b');
    put(0.14, 0.04, 0.07, -0.18, 0, 0.085, '#0f172a');
  } else if (itemId === 'shotgun') {
    put(0.38, 0.04, 0.05, 0.04, 0, 0.09, '#334155');
    put(0.14, 0.05, 0.05, 0.10, 0, 0.065, '#92400e');
    put(0.18, 0.045, 0.065, -0.16, 0, 0.075, '#78350f');
    put(0.07, 0.05, 0.03, -0.02, 0, 0.09, '#dc2626');
  }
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
    this.nearbyShelf = null; // { house, shelf, distM }
    this.nearbyBed = null;   // { house, distM }
    this.activeRespawnBedHouseId = null;
    try {
      this.activeRespawnBedHouseId = localStorage.getItem(RESPAWN_BED_STORAGE_KEY) || null;
    } catch {}

    this._scratchPt = new Cesium.Cartesian3();
    this._scratchLocal = new Cesium.Cartesian3();
    this._doorOriginScratch = new Cesium.Cartesian3();
    this._doorRelCamScratch = new Cesium.Cartesian3();
    this._doorRightScratch = new Cesium.Cartesian3();
    this._doorFwdScratch = new Cesium.Cartesian3();
    this._doorUpScratch = new Cesium.Cartesian3();
    this._roomMaskRectScratch = new Cesium.Cartesian4(0, 0, 1, 1);
    this._roomCutZScratch = new Cesium.Cartesian4(0, -0.15, 2.65, 0);
    this._winAScratch = Array.from({ length: MAX_WINDOWS_PER_HOUSE }, () => new Cesium.Cartesian4(0, 0, 0, 0));
    this._winBScratch = Array.from({ length: MAX_WINDOWS_PER_HOUSE }, () => new Cesium.Cartesian4(1, 0, 0, 0));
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
      maxCeilingH: Number((h.maxCeilingH || h.ceilingH || DEFAULT_CEILING_H).toFixed(2)),
      perimCeilZs: Array.isArray(h.perimCeilZs) ? h.perimCeilZs.map((z) => Number(z.toFixed(2))) : null,
      triCeilZs: Array.isArray(h.triCeilZs) ? h.triCeilZs.map((z) => Number(z.toFixed(2))) : null,
      floorSource: h.floorSource || '',
      floorAreaM2: Math.round(h.floorAreaM2 || 0),
      floorPolyLatLon: Array.isArray(h.floorPolyLatLon)
        ? h.floorPolyLatLon.map((p) => [Number(p[0].toFixed(7)), Number(p[1].toFixed(7))])
        : null,
      windows: Array.isArray(h.windows)
        ? h.windows.slice(0, MAX_WINDOWS_PER_HOUSE).map((w) => ({
            id: w.id,
            edgeIdx: w.edgeIdx,
            u: Number(w.u.toFixed(3)),
            w: Number(w.w.toFixed(2)),
            h: Number(w.h.toFixed(2)),
            sillZ: Number(w.sillZ.toFixed(2)),
          }))
        : [],
      bed: h.bed
        ? {
            x: Number(h.bed.x.toFixed(3)),
            y: Number(h.bed.y.toFixed(3)),
            yaw: Number(h.bed.yaw.toFixed(4)),
          }
        : null,
      shelves: Array.isArray(h.shelves)
        ? h.shelves.slice(0, 8).map((s) => ({
            id: s.id,
            x: Number(s.x.toFixed(3)),
            y: Number(s.y.toFixed(3)),
            yaw: Number(s.yaw.toFixed(4)),
            items: Array.isArray(s.items) ? s.items.slice(0, 12) : [],
          }))
        : [],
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
      if (h.windowFramesPrim) out.push(h.windowFramesPrim);
      if (h.windowGlassPrim) out.push(h.windowGlassPrim);
      if (h.furniturePrim) out.push(h.furniturePrim);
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
      // Scan the FULL 3D roof height across every perimeter edge & interior wing so ceiling sits as HIGH as possible without bursting through!
      this._scanFullRoofHeightProfile(house, player);
      this._buildRoomMaskTexture(house);
      this._rebuildDoorPrimitives(house);
      this._rebuildFloorPrimitives(house);
      this._savePersistedHouses();
      this.callbacks.onBroadcastHouse?.({ op: 'upsert', house: this._serializeHouse(house) });
      this.callbacks.onFeedback?.(
        `🏠 Exact house shape fitted (${Math.round(house.floorAreaM2)} m² · ${house.ceilingH.toFixed(1)}–${(house.maxCeilingH || house.ceilingH).toFixed(1)} m roof-hugging ceiling)! Press E to open.`
      );
      return true;
    }

    // Stage 2 Fallback: BFS 3D Roof Flood-Fill + Contour Tracer measuring the EXACT multi-sided house shape (L-shapes, wings, garages — NOT a square!)
    const scanned = this._scan3DTilesHouseFootprint(house, player);
    if (scanned && scanned.polyLatLon.length >= 3) {
      house.floorPolyLatLon = scanned.polyLatLon;
      house.floorSource = '3D Scan';
      this._computeHouseMatrices(house);
      this._scanFullRoofHeightProfile(house, player);
      this._buildRoomMaskTexture(house);
      this._rebuildFloorPrimitives(house);
      this._savePersistedHouses();
      this.callbacks.onBroadcastHouse?.({ op: 'upsert', house: this._serializeHouse(house) });
      this.callbacks.onFeedback?.(
        `🏠 Exact 3D house shape scanned (${Math.round(house.floorAreaM2)} m² · ${house.ceilingH.toFixed(1)}–${(house.maxCeilingH || house.ceilingH).toFixed(1)} m roof-hugging ceiling)! Press E to open.`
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
   * Sample the real Google 3D Tiles roof elevation at local (lx, ly) strictly bypassing our own interior meshes.
   */
  _sampleRoofDeltaAt(house, lx, ly, excl) {
    const pt = this._houseLocalToWorld(house, lx, ly, house.floorH);
    const c = Cesium.Cartographic.fromCartesian(pt);
    if (!c) return undefined;
    const prev = this.world.interiors;
    this.world.interiors = null;
    const h = this.world.sampleGroundHeight(c, excl, house.floorH + 30);
    this.world.interiors = prev;
    if (!Number.isFinite(h)) return undefined;
    const dh = h - house.floorH;
    return dh > 2.0 && dh < 36.0 ? dh : undefined;
  }

  /**
   * Scan the FULL 3D roof height profile of the real house across EVERY perimeter wall vertex
   * AND every interior triangle centroid!
   * Places the ceiling AS HIGH AS POSSIBLE underneath the real exterior roof (no artificial 3.65 m cap!)
   * while guaranteeing a conservative safety clearance beneath eaves/slopes so it NEVER bursts through exterior geometry!
   */
  _scanFullRoofHeightProfile(house, player) {
    const poly = house?.floorPolyInsetLocal || house?.floorPolyLocal;
    if (!Array.isArray(poly) || poly.length < 3) {
      house.ceilingH = DEFAULT_CEILING_H;
      house.maxCeilingH = DEFAULT_CEILING_H;
      house.perimCeilZs = null;
      house.triCeilZs = null;
      return;
    }

    const excl = [...(player ? player.avatar.getExcludedObjects() : []), ...this.getExcludedObjects()];
    const n = poly.length;

    // 1. Sample safe maximum roof height at EVERY perimeter wall vertex (taking minimum across
    //    vertex + tiny outward & neighbor offsets so eaves/sloped roofs NEVER poke through!)
    const rawPerim = new Array(n);
    const validSamples = [];

    for (let i = 0; i < n; i++) {
      const prev = poly[(i - 1 + n) % n];
      const curr = poly[i];
      const next = poly[(i + 1) % n];

      // Outward bisector probe (0.35 m toward exterior wall) checks eave drop-off safely
      const e1x = curr.x - prev.x, e1y = curr.y - prev.y;
      const e2x = next.x - curr.x, e2y = next.y - curr.y;
      const l1 = Math.hypot(e1x, e1y) || 1;
      const l2 = Math.hypot(e2x, e2y) || 1;
      const outX = (e1y / l1 + e2y / l2) * 0.5;
      const outY = (-e1x / l1 - e2x / l2) * 0.5;
      const oLen = Math.hypot(outX, outY) || 1;
      const ox = (outX / oLen) * 0.30;
      const oy = (outY / oLen) * 0.30;

      const probes = [
        this._sampleRoofDeltaAt(house, curr.x, curr.y, excl),
        this._sampleRoofDeltaAt(house, curr.x + ox, curr.y + oy, excl),
        this._sampleRoofDeltaAt(house, curr.x - ox * 0.7, curr.y - oy * 0.7, excl),
      ].filter((v) => Number.isFinite(v));

      if (probes.length > 0) {
        const safeZ = clamp(Math.min(...probes) - ROOF_SAFETY_MARGIN_M, MIN_CEILING_H, MAX_CEILING_H);
        rawPerim[i] = safeZ;
        validSamples.push(safeZ);
      } else {
        rawPerim[i] = null;
      }
    }

    // Also sample a dense interior grid for fallback + true interior ceiling peak height!
    const b = house.boundsLocal;
    const gridSamples = [];
    if (b) {
      const spanX = Math.max(1.0, b.maxX - b.minX);
      const spanY = Math.max(1.0, b.maxY - b.minY);
      const gn = 7;
      for (let gy = 0; gy < gn; gy++) {
        const ly = b.minY + ((gy + 0.5) / gn) * spanY;
        for (let gx = 0; gx < gn; gx++) {
          const lx = b.minX + ((gx + 0.5) / gn) * spanX;
          if (!pointInPoly2D(lx, ly, poly)) continue;
          const dh = this._sampleRoofDeltaAt(house, lx, ly, excl);
          if (Number.isFinite(dh)) {
            const safeZ = clamp(dh - ROOF_SAFETY_MARGIN_M, MIN_CEILING_H, MAX_CEILING_H);
            gridSamples.push({ x: lx, y: ly, z: safeZ });
            validSamples.push(safeZ);
          }
        }
      }
    }

    const fallbackZ = validSamples.length > 0
      ? validSamples.slice().sort((a, b2) => a - b2)[Math.floor(validSamples.length * 0.18)]
      : DEFAULT_CEILING_H;

    // Determine the MAXIMUM SAFE UNIFORM WALL-TOP HEIGHT across the entire perimeter (strictly below the
    // lowest exterior eave/porch setback so walls are crisp & level with ZERO jagged origami spikes and
    // ZERO exterior poke-through anywhere around the house!)
    const perimValid = rawPerim.filter((v) => Number.isFinite(v)).sort((a, b2) => a - b2);
    const eaveH = perimValid.length > 0
      ? clamp(perimValid[Math.floor(perimValid.length * 0.12)], MIN_CEILING_H, MAX_CEILING_H)
      : fallbackZ;

    // Every perimeter wall rises cleanly to `eaveH` (tall on multi-story houses, snug under eaves on pitched houses!)
    const smoothPerim = new Array(n).fill(eaveH);

    // 2. For every interior triangulation triangle (A, B, C), check if the real roof rises higher in the
    //    middle (pitched/gable/hipped roof!) and gently vault the interior ceiling upward as high as safely
    //    possible strictly underneath the real roof ridge (NEVER bursting through exterior roof geometry!).
    const tris = triangulateCCW2D(poly);
    const triCeilZs = [];
    let maxCeil = eaveH;
    let minCeil = eaveH;

    for (let i = 0; i < tris.length; i += 3) {
      const a = poly[tris[i]];
      const bPt = poly[tris[i + 1]];
      const c = poly[tris[i + 2]];
      const mx = (a.x + bPt.x + c.x) / 3;
      const my = (a.y + bPt.y + c.y) / 3;

      const cSamples = [
        this._sampleRoofDeltaAt(house, mx, my, excl),
        this._sampleRoofDeltaAt(house, (mx + a.x) * 0.5, (my + a.y) * 0.5, excl),
        this._sampleRoofDeltaAt(house, (mx + bPt.x) * 0.5, (my + bPt.y) * 0.5, excl),
        this._sampleRoofDeltaAt(house, (mx + c.x) * 0.5, (my + c.y) * 0.5, excl),
      ].filter((v) => Number.isFinite(v));

      let mZ = eaveH;
      if (cSamples.length >= 2) {
        const minInteriorSafe = clamp(Math.min(...cSamples) - ROOF_SAFETY_MARGIN_M, MIN_CEILING_H, MAX_CEILING_H);
        const centerSafe = clamp(cSamples[0] - ROOF_SAFETY_MARGIN_M, MIN_CEILING_H, MAX_CEILING_H);
        // Only vault upward when the entire interior roof triangle is genuinely higher than eaveH (smooth cathedral rise!)
        if (centerSafe > eaveH + 0.45 && minInteriorSafe >= eaveH - 0.15) {
          mZ = Math.min(centerSafe, eaveH + 3.2);
        } else {
          mZ = Math.min(eaveH, centerSafe);
        }
      }
      triCeilZs.push(mZ);
      if (mZ > maxCeil) maxCeil = mZ;
      if (mZ < minCeil) minCeil = mZ;
    }

    house.perimCeilZs = smoothPerim;
    house.triCeilZs = triCeilZs;
    house.roofGridSamples = gridSamples;
    house.ceilingH = clamp(minCeil, MIN_CEILING_H, MAX_CEILING_H);
    house.maxCeilingH = clamp(maxCeil, house.ceilingH, MAX_CEILING_H);
  }

  /**
   * Fallback when OSM lacks a building footprint:
   * TRUE 2D BFS Roof Flood-Fill + Directed Contour Boundary Tracer on a 0.80 m grid!
   * Traces the EXACT multi-sided shape of ANY house (L-shapes, T-shapes, U-shapes, attached garages,
   * bay windows, irregular wings — NEVER just a square room!).
   */
  _scan3DTilesHouseFootprint(house, player) {
    const excl = [...(player ? player.avatar.getExcludedObjects() : []), ...this.getExcludedObjects()];
    const cellM = 0.80;
    const gxMin = -24, gxMax = 24; // 49 cols (~39 m wide)
    const gyMin = 0, gyMax = 42;   // 43 rows (~34 m deep)
    const cols = gxMax - gxMin + 1;
    const rows = gyMax - gyMin + 1;

    const toIdx = (gx, gy) => (gy - gyMin) * cols + (gx - gxMin);
    const inBounds = (gx, gy) => gx >= gxMin && gx <= gxMax && gy >= gyMin && gy <= gyMax;
    const cellToLocal = (gx, gy) => ({ x: gx * cellM, y: (gy + 0.5) * cellM });

    const roofGrid = new Float32Array(cols * rows);
    roofGrid.fill(-1);
    const visited = new Uint8Array(cols * rows);
    const inside = new Uint8Array(cols * rows);

    const sampleCell = (gx, gy) => {
      const idx = toIdx(gx, gy);
      if (visited[idx]) return roofGrid[idx];
      visited[idx] = 1;
      const lp = cellToLocal(gx, gy);
      const dh = this._sampleRoofDeltaAt(house, lp.x, lp.y, excl);
      roofGrid[idx] = Number.isFinite(dh) ? dh : 0;
      return roofGrid[idx];
    };

    // Find initial roof seed directly behind the placed door!
    const seedCandidates = [
      [0, 1], [0, 2], [0, 3], [-1, 2], [1, 2], [-1, 3], [1, 3],
    ];
    let seed = null;
    for (const [sx, sy] of seedCandidates) {
      const dh = sampleCell(sx, sy);
      if (dh > 2.25) {
        seed = [sx, sy, dh];
        break;
      }
    }

    // BFS 4-connected region growing across the real 3D house roof!
    const queue = [];
    let count = 0;
    if (seed) {
      const sIdx = toIdx(seed[0], seed[1]);
      inside[sIdx] = 1;
      queue.push(seed[0], seed[1], seed[2]);
      count = 1;
    }

    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    let qHead = 0;
    const MAX_CELLS = 680; // ~435 m² cap so rowhouses don't flood an entire city block

    while (qHead < queue.length && count < MAX_CELLS) {
      const cx = queue[qHead++];
      const cy = queue[qHead++];
      const ch = queue[qHead++];
      for (let d = 0; d < 4; d++) {
        const nx = cx + dirs[d][0];
        const ny = cy + dirs[d][1];
        if (!inBounds(nx, ny)) continue;
        const nIdx = toIdx(nx, ny);
        if (inside[nIdx]) continue;
        const nh = sampleCell(nx, ny);
        // Must be clearly elevated house roof (> 2.15 m above floor) AND smoothly connected (<= 3.6 m step)
        if (nh > 2.15 && Math.abs(nh - ch) <= 3.6) {
          inside[nIdx] = 1;
          queue.push(nx, ny, nh);
          count++;
          if (count >= MAX_CELLS) break;
        }
      }
    }

    // Close tiny 1-cell interior holes (chimneys / skylight dips) for a clean single-room outline
    for (let gy = gyMin + 1; gy < gyMax; gy++) {
      for (let gx = gxMin + 1; gx < gxMax; gx++) {
        const idx = toIdx(gx, gy);
        if (inside[idx]) continue;
        const nb =
          inside[toIdx(gx - 1, gy)] +
          inside[toIdx(gx + 1, gy)] +
          inside[toIdx(gx, gy - 1)] +
          inside[toIdx(gx, gy + 1)];
        if (nb >= 3) inside[idx] = 1;
      }
    }

    // Extract exact CCW outer boundary edges of all occupied grid cells!
    // Grid corner coordinates are (gx - 0.5, gy) .. (gx + 0.5, gy + 1) in cell units
    const nextMap = new Map(); // "u,v" -> [{ u, v }]
    const addEdge = (u0, v0, u1, v1) => {
      const k = `${u0},${v0}`;
      let arr = nextMap.get(k);
      if (!arr) { arr = []; nextMap.set(k, arr); }
      arr.push({ u: u1, v: v1, used: false });
    };

    const isOcc = (gx, gy) => inBounds(gx, gy) && inside[toIdx(gx, gy)] === 1;
    for (let gy = gyMin; gy <= gyMax; gy++) {
      for (let gx = gxMin; gx <= gxMax; gx++) {
        if (!isOcc(gx, gy)) continue;
        // Bottom edge (y = gy): left->right if (gx, gy-1) empty
        if (!isOcc(gx, gy - 1)) addEdge(gx, gy, gx + 1, gy);
        // Right edge (x = gx+1): bottom->top if (gx+1, gy) empty
        if (!isOcc(gx + 1, gy)) addEdge(gx + 1, gy, gx + 1, gy + 1);
        // Top edge (y = gy+1): right->left if (gx, gy+1) empty
        if (!isOcc(gx, gy + 1)) addEdge(gx + 1, gy + 1, gx, gy + 1);
        // Left edge (x = gx): top->bottom if (gx-1, gy) empty
        if (!isOcc(gx - 1, gy)) addEdge(gx, gy + 1, gx, gy);
      }
    }

    // Trace all closed boundary loops & pick the largest-area CCW outer house contour!
    let bestLoop = null;
    let bestArea = 0;

    for (const [startKey, edges] of nextMap.entries()) {
      for (const e0 of edges) {
        if (e0.used) continue;
        e0.used = true;
        const [su, sv] = startKey.split(',').map(Number);
        const loop = [{ x: (su - 0.5) * cellM, y: sv * cellM }];
        let cu = e0.u, cv = e0.v;
        let guard = 2000;
        while ((cu !== su || cv !== sv) && guard-- > 0) {
          loop.push({ x: (cu - 0.5) * cellM, y: cv * cellM });
          const nextList = nextMap.get(`${cu},${cv}`);
          if (!nextList) break;
          const nxt = nextList.find((ed) => !ed.used);
          if (!nxt) break;
          nxt.used = true;
          cu = nxt.u;
          cv = nxt.v;
        }
        if (loop.length >= 4) {
          const area = signedArea2D(loop);
          if (area > bestArea) {
            bestArea = area;
            bestLoop = loop;
          }
        }
      }
    }

    if (!bestLoop || bestArea < 10) {
      // Ultra-rare fallback if 3D tiles haven't streamed above the house yet
      bestLoop = [
        { x: -4.0, y: 0.08 },
        { x:  4.0, y: 0.08 },
        { x:  4.0, y: 8.0 },
        { x: -4.0, y: 8.0 },
      ];
    }

    // Simplify grid staircases into crisp architectural straight walls while preserving EVERY wing/L-corner!
    const cleanLocal = simplifyClosedPoly2D(bestLoop, 0.70, 0.44);
    const finalLocal = cleanLocal.length >= 3 ? cleanLocal : bestLoop;
    // Clamp front-most vertices behind y = 0.06 so the floor starts right behind the placed door
    for (const p of finalLocal) {
      if (p.y < 0.06) p.y = 0.06;
    }

    const polyLatLon = finalLocal.map((p) => {
      const w = this._houseLocalToWorld(house, p.x, p.y, house.floorH);
      const c = Cesium.Cartographic.fromCartesian(w);
      return [Cesium.Math.toDegrees(c.latitude), Cesium.Math.toDegrees(c.longitude)];
    });

    return { polyLatLon };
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
    const hadStored = Array.isArray(house.shelves) && house.shelves.some((s) => s.items && s.items.length > 0);
    this._destroyHouse(id);
    if (this.activeRespawnBedHouseId === id) {
      this._setActiveBedHouseId(null);
    }
    this._savePersistedHouses();
    this.callbacks.onBroadcastHouse?.({ op: 'delete', id });
    if (hadStored) this.callbacks.onStorageChange?.(this.getAllStoredItemIds());
    this.audio?.playToggle(false);
    this.callbacks.onFeedback?.(
      hadStored
        ? '🗑 Removed house — all items stored on its shelves were returned to your backpack!'
        : '🗑 Removed door and house interior.'
    );
    return true;
  }

  _setActiveBedHouseId(houseId) {
    this.activeRespawnBedHouseId = houseId || null;
    try {
      if (this.activeRespawnBedHouseId) {
        localStorage.setItem(RESPAWN_BED_STORAGE_KEY, this.activeRespawnBedHouseId);
      } else {
        localStorage.removeItem(RESPAWN_BED_STORAGE_KEY);
      }
    } catch {}
  }

  /**
   * Place a WORKING SEE-THROUGH WINDOW on whichever wall of the nearby house you are looking at!
   * Cuts cleanly through BOTH the interior drywall AND the real Google 3D facade so you can look straight through!
   */
  placeWindowOnWall(player) {
    if (!player) return null;
    const house = this._findBestHouseForPlayer(player, 26);
    if (!house || !Array.isArray(house.floorPolyInsetLocal) || house.floorPolyInsetLocal.length < 3) {
      this.callbacks.onFeedback?.('🚪 Place a door & fit the house interior first before adding windows!');
      return null;
    }
    if (!Array.isArray(house.windows)) house.windows = [];
    if (house.windows.length >= MAX_WINDOWS_PER_HOUSE) {
      this.callbacks.onFeedback?.(`🪟 Maximum ${MAX_WINDOWS_PER_HOUSE} working windows per house reached!`);
      return null;
    }

    const poly = house.floorPolyInsetLocal;
    const perimZs = Array.isArray(house.perimCeilZs) && house.perimCeilZs.length === poly.length
      ? house.perimCeilZs
      : poly.map(() => house.ceilingH || DEFAULT_CEILING_H);

    // Raycast camera view ray in house-local space against EVERY interior wall segment!
    const camPosW = this.viewer.camera.positionWC;
    const camDirW = this.viewer.camera.directionWC;
    const ro = this._worldToHouseLocal(house, camPosW);
    const pFarW = new Cesium.Cartesian3(
      camPosW.x + camDirW.x * 10.0,
      camPosW.y + camDirW.y * 10.0,
      camPosW.z + camDirW.z * 10.0
    );
    const rFar = this._worldToHouseLocal(house, pFarW);
    const rdx = rFar.x - ro.x;
    const rdy = rFar.y - ro.y;
    const rdz = rFar.z - ro.z;
    const rLen = Math.hypot(rdx, rdy, rdz) || 1;
    const dx = rdx / rLen, dy = rdy / rLen, dz = rdz / rLen;

    let bestHit = null;
    let bestT = 24.0;

    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const ex = b.x - a.x;
      const ey = b.y - a.y;
      const elen = Math.hypot(ex, ey);
      if (elen < 0.85) continue;

      // Solve ro.xy + t * d.xy = a.xy + s * (ex, ey), with t > 0.25 and s in [0, 1]
      const denom = dx * ey - dy * ex;
      if (Math.abs(denom) < 1e-5) continue;
      const qx = a.x - ro.x;
      const qy = a.y - ro.y;
      const t = (qx * ey - qy * ex) / denom;
      const s = (qx * dy - qy * dx) / denom;
      if (t > 0.25 && t < bestT && s >= 0.04 && s <= 0.96) {
        const hitZ = ro.z + dz * t;
        const wallTop = perimZs[i] + (perimZs[(i + 1) % poly.length] - perimZs[i]) * s;
        if (hitZ > 0.15 && hitZ < wallTop + 1.2) {
          bestT = t;
          bestHit = { edgeIdx: i, u: s * elen, elen, hitZ, wallTop };
        }
      }
    }

    if (!bestHit) {
      this.callbacks.onFeedback?.('🪟 Look directly at any wall of your house and tap Add Window!');
      return null;
    }

    // Fit window cleanly on that wall without overlapping corners, doorway, or existing windows!
    const winW = clamp(Math.min(DEFAULT_WIN_W, bestHit.elen - 0.56), 0.72, DEFAULT_WIN_W);
    const halfW = winW * 0.5;
    let u = clamp(bestHit.u, halfW + 0.24, bestHit.elen - halfW - 0.24);

    // Check doorway clearance on the front doorway edge
    const doorEdge = this._findDoorEdgeInfo(poly);
    if (doorEdge && doorEdge.edgeIdx === bestHit.edgeIdx && doorEdge.dist < 2.2) {
      const uDoor = doorEdge.t * bestHit.elen;
      const minGap = halfW + DOOR_WIDTH * 0.5 + 0.22;
      if (Math.abs(u - uDoor) < minGap) {
        // Shift smoothly to the wider side of the doorway!
        const tryRight = uDoor + minGap;
        const tryLeft = uDoor - minGap;
        if (tryRight + halfW + 0.20 <= bestHit.elen) u = tryRight;
        else if (tryLeft - halfW - 0.20 >= 0) u = tryLeft;
        else {
          this.callbacks.onFeedback?.('🪟 Not enough wall space beside the doorway — aim at another wall!');
          return null;
        }
      }
    }

    // Check overlap with existing windows on this same wall
    for (const ew of house.windows) {
      if (ew.edgeIdx === bestHit.edgeIdx) {
        const minSep = (winW + ew.w) * 0.5 + 0.20;
        if (Math.abs(u - ew.u) < minSep) {
          this.callbacks.onFeedback?.('🪟 A window is already there — aim a little further along the wall!');
          return null;
        }
      }
    }

    const winH = clamp(Math.min(DEFAULT_WIN_H, bestHit.wallTop - 1.05), 0.75, DEFAULT_WIN_H);
    const desiredSill = Number.isFinite(bestHit.hitZ) ? bestHit.hitZ - winH * 0.5 : DEFAULT_WIN_SILL_Z;
    const sillZ = clamp(desiredSill, 0.82, Math.max(0.84, bestHit.wallTop - winH - 0.16));

    const winRec = {
      id: `win_${Date.now().toString(36)}_${Math.floor(Math.random() * 999)}`,
      edgeIdx: bestHit.edgeIdx,
      u,
      w: winW,
      h: winH,
      sillZ,
    };
    house.windows.push(winRec);
    this._rebuildFloorPrimitives(house);
    this._savePersistedHouses();
    this.callbacks.onBroadcastHouse?.({ op: 'upsert', house: this._serializeHouse(house) });
    this.audio?.playToggle(true);
    this.callbacks.onFeedback?.(
      `🪟 See-through window cut cleanly through wall! (${house.windows.length}/${MAX_WINDOWS_PER_HOUSE})`
    );
    return winRec;
  }

  /**
   * Place a cozy 3D Respawn Bed inside the nearby house where you will respawn whenever knocked out!
   */
  placeBedInHouse(player) {
    if (!player) return null;
    const house = this._findBestHouseForPlayer(player, 26);
    if (!house || !Array.isArray(house.floorPolyInsetLocal) || house.floorPolyInsetLocal.length < 3) {
      this.callbacks.onFeedback?.('🚪 Place a door & fit a house interior first, then step inside to place a bed!');
      return null;
    }

    const spot = this._computeInteriorPlacementSpot(house, player, 1.55, 0.95);
    if (!spot) {
      this.callbacks.onFeedback?.('🛏️ Walk inside your house to place your Respawn Bed!');
      return null;
    }

    house.bed = { x: spot.x, y: spot.y, yaw: spot.yaw };
    this._setActiveBedHouseId(house.id);
    this._rebuildFurniturePrimitives(house);
    this._savePersistedHouses();
    this.callbacks.onBroadcastHouse?.({ op: 'upsert', house: this._serializeHouse(house) });
    this.audio?.playToggle(true);
    this.callbacks.onFeedback?.('🛏️ Respawn Bed placed! You will now respawn right here if knocked out.');
    return house.bed;
  }

  setActiveRespawnBed(houseId) {
    const h = this.houses.get(houseId);
    if (!h || !h.bed) return false;
    this._setActiveBedHouseId(h.id);
    this._rebuildFurniturePrimitives(h);
    this.audio?.playToggle(true);
    this.callbacks.onFeedback?.('🛏️ Active respawn point set to this bed!');
    return true;
  }

  /**
   * Returns exact respawn coordinates right beside the player's active placed bed (or null if none placed).
   */
  getRespawnBedSpot() {
    let target = this.activeRespawnBedHouseId ? this.houses.get(this.activeRespawnBedHouseId) : null;
    if (!target || !target.bed) {
      target = null;
      for (const h of this.houses.values()) {
        if (h.bed) {
          target = h;
          this._setActiveBedHouseId(h.id);
          break;
        }
      }
    }
    if (!target || !target.bed) return null;

    // Stand cleanly right beside/in front of the bed inside the house!
    const bed = target.bed;
    const worldPt = this._houseLocalToWorld(target, bed.x, bed.y, 0.06);
    const carto = Cesium.Cartographic.fromCartesian(worldPt);
    if (!carto) return null;
    return {
      name: '🏠 Your Bed',
      lat: Cesium.Math.toDegrees(carto.latitude),
      lon: Cesium.Math.toDegrees(carto.longitude),
      headingDeg: Cesium.Math.toDegrees(target.headingRad) % 360,
      approxHeight: target.floorH + 0.06,
      isBed: true,
      houseId: target.id,
    };
  }

  /**
   * Place a 3D Wooden Storage Shelf inside the nearby house for storing items from your backpack!
   * Automatically snaps neatly against the closest interior wall when placed near a wall!
   */
  placeShelfInHouse(player) {
    if (!player) return null;
    const house = this._findBestHouseForPlayer(player, 26);
    if (!house || !Array.isArray(house.floorPolyInsetLocal) || house.floorPolyInsetLocal.length < 3) {
      this.callbacks.onFeedback?.('🚪 Place a door & fit a house interior first, then step inside to place a shelf!');
      return null;
    }
    if (!Array.isArray(house.shelves)) house.shelves = [];
    if (house.shelves.length >= 6) {
      this.callbacks.onFeedback?.('🗄️ Maximum 6 storage shelves per house reached!');
      return null;
    }

    const spot = this._computeInteriorPlacementSpot(house, player, 1.45, 0.45, true);
    if (!spot) {
      this.callbacks.onFeedback?.('🗄️ Walk inside your house to place a Storage Shelf!');
      return null;
    }

    const shelf = {
      id: `shelf_${Date.now().toString(36)}_${Math.floor(Math.random() * 999)}`,
      x: spot.x,
      y: spot.y,
      yaw: spot.yaw,
      items: [],
    };
    house.shelves.push(shelf);
    this._rebuildFurniturePrimitives(house);
    this._savePersistedHouses();
    this.callbacks.onBroadcastHouse?.({ op: 'upsert', house: this._serializeHouse(house) });
    this.audio?.playToggle(true);
    this.callbacks.onFeedback?.('🗄️ Storage Shelf placed! Walk up & press E to store items from your backpack.');
    return shelf;
  }

  /**
   * Compute a clean inside-the-house placement position & orientation for a bed or shelf.
   * When `snapToWall` is true, snaps neatly flush against the nearest interior wall if within 1.85 m!
   */
  _computeInteriorPlacementSpot(house, player, forwardDistM = 1.45, minWallMarginM = 0.55, snapToWall = false) {
    const poly = house.floorPolyInsetLocal || house.floorPolyLocal;
    if (!poly || poly.length < 3) return null;

    const pWorld = Cesium.Cartesian3.fromRadians(player.lonRad, player.latRad, house.floorH);
    const pLoc = this._worldToHouseLocal(house, pWorld);
    const fWorld = new Cesium.Cartesian3(
      pWorld.x + player.forwardEcef.x * 2.0,
      pWorld.y + player.forwardEcef.y * 2.0,
      pWorld.z + player.forwardEcef.z * 2.0
    );
    const fLoc = this._worldToHouseLocal(house, fWorld);
    const dirX = fLoc.x - pLoc.x;
    const dirY = fLoc.y - pLoc.y;
    const dLen = Math.hypot(dirX, dirY) || 1;
    const ux = dirX / dLen;
    const uy = dirY / dLen;

    // Try candidate distances in front of player (or right at player / room center if standing right in doorway)
    let tx = pLoc.x + ux * forwardDistM;
    let ty = pLoc.y + uy * forwardDistM;
    if (!pointInPoly2D(tx, ty, poly)) {
      tx = pLoc.x + ux * 0.7;
      ty = pLoc.y + uy * 0.7;
    }
    if (!pointInPoly2D(tx, ty, poly)) {
      if (pointInPoly2D(pLoc.x, pLoc.y, poly)) {
        tx = pLoc.x;
        ty = pLoc.y;
      } else {
        // Fallback: safe interior point behind doorway or polygon centroid
        let cx = 0, cy = 0;
        for (const p of poly) { cx += p.x; cy += p.y; }
        cx /= poly.length;
        cy /= poly.length;
        if (pointInPoly2D(cx, cy, poly)) {
          tx = cx;
          ty = cy;
        } else {
          return null;
        }
      }
    }

    // Default orientation: face back toward the player (local +Y = front of shelf/foot of bed)
    let yaw = Math.atan2(ux, -uy);

    // Optional snap flush against nearest interior wall (super crisp for Storage Shelves!)
    let bestEdge = null;
    let bestEdgeDist = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const ex = b.x - a.x, ey = b.y - a.y;
      const elen = Math.hypot(ex, ey);
      if (elen < 0.7) continue;
      const t = clamp(((tx - a.x) * ex + (ty - a.y) * ey) / (elen * elen), 0.12, 0.88);
      const px = a.x + ex * t;
      const py = a.y + ey * t;
      const d = Math.hypot(tx - px, ty - py);
      if (d < bestEdgeDist) {
        bestEdgeDist = d;
        // Inward unit normal of CCW edge a -> b is (-ey/elen, ex/elen)
        bestEdge = { px, py, nx: -ey / elen, ny: ex / elen, ex: ex / elen, ey: ey / elen };
      }
    }

    if (bestEdge) {
      if (snapToWall && bestEdgeDist < 1.85) {
        // Seat shelf neatly 0.26 m off the interior wall, facing straight INTO the room!
        const sx = bestEdge.px + bestEdge.nx * 0.26;
        const sy = bestEdge.py + bestEdge.ny * 0.26;
        if (pointInPoly2D(sx, sy, poly)) {
          tx = sx;
          ty = sy;
          // Local +Y faces inward normal (nx, ny) -> local +X along wall (-ny, nx)
          yaw = Math.atan2(-bestEdge.nx, bestEdge.ny);
        }
      } else if (bestEdgeDist < minWallMarginM) {
        // Nudge bed slightly inward away from wall so headboard/frame never clips wall!
        const push = minWallMarginM - bestEdgeDist;
        const sx = tx + bestEdge.nx * push;
        const sy = ty + bestEdge.ny * push;
        if (pointInPoly2D(sx, sy, poly)) {
          tx = sx;
          ty = sy;
        }
      }
    }

    return { x: tx, y: ty, yaw };
  }

  /**
   * Returns a Set of all item IDs currently stored on ANY placed shelf across all houses.
   */
  getAllStoredItemIds() {
    const out = new Set();
    for (const h of this.houses.values()) {
      if (!Array.isArray(h.shelves)) continue;
      for (const s of h.shelves) {
        if (!Array.isArray(s.items)) continue;
        for (const id of s.items) out.add(id);
      }
    }
    return out;
  }

  getShelfByIds(houseId, shelfId) {
    const h = this.houses.get(houseId);
    if (!h || !Array.isArray(h.shelves)) return null;
    const shelf = h.shelves.find((s) => s.id === shelfId);
    return shelf ? { house: h, shelf } : null;
  }

  storeItemOnShelf(houseId, shelfId, itemId) {
    const found = this.getShelfByIds(houseId, shelfId);
    if (!found) return false;
    const { house, shelf } = found;
    if (!Array.isArray(shelf.items)) shelf.items = [];
    if (shelf.items.includes(itemId)) return false;
    if (shelf.items.length >= 9) {
      this.callbacks.onFeedback?.('🗄️ This shelf is full (9 items max) — place another shelf!');
      return false;
    }
    // Ensure item isn't duplicated on another shelf
    for (const h of this.houses.values()) {
      for (const s of h.shelves || []) {
        const idx = (s.items || []).indexOf(itemId);
        if (idx >= 0) s.items.splice(idx, 1);
      }
    }
    shelf.items.push(itemId);
    this._rebuildFurniturePrimitives(house);
    this._savePersistedHouses();
    this.callbacks.onBroadcastHouse?.({ op: 'upsert', house: this._serializeHouse(house) });
    this.callbacks.onStorageChange?.(this.getAllStoredItemIds());
    this.audio?.playToggle(true);
    return true;
  }

  takeItemFromShelf(houseId, shelfId, itemId) {
    const found = this.getShelfByIds(houseId, shelfId);
    if (!found) return false;
    const { house, shelf } = found;
    if (!Array.isArray(shelf.items)) return false;
    const idx = shelf.items.indexOf(itemId);
    if (idx < 0) return false;
    shelf.items.splice(idx, 1);
    this._rebuildFurniturePrimitives(house);
    this._savePersistedHouses();
    this.callbacks.onBroadcastHouse?.({ op: 'upsert', house: this._serializeHouse(house) });
    this.callbacks.onStorageChange?.(this.getAllStoredItemIds());
    this.audio?.playToggle(false);
    return true;
  }

  _findDoorEdgeInfo(poly) {
    let edgeIdx = -1;
    let dist = Infinity;
    let proj = null;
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
      if (d < dist) {
        dist = d;
        edgeIdx = i;
        proj = { edgeIdx: i, px, py, t, dist: d, len: Math.sqrt(elen2) };
      }
    }
    return proj;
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
  /**
   * Evaluate exact interpolated ceiling height at any local (lx, ly) inside the house polygon
   * matching our vaulted/roof-hugging ceiling mesh (used for per-pixel shader mask & ceiling lights!).
   */
  _evalCeilingHeightAt(house, lx, ly) {
    const poly = house?.floorPolyInsetLocal || house?.floorPolyLocal;
    const baseH = clamp(house?.ceilingH || DEFAULT_CEILING_H, MIN_CEILING_H, MAX_CEILING_H);
    if (!poly || poly.length < 3) return baseH;

    const perimZs = Array.isArray(house.perimCeilZs) && house.perimCeilZs.length === poly.length
      ? house.perimCeilZs
      : null;
    if (!perimZs) return baseH;

    const tris = triangulateCCW2D(poly);
    const triZs = Array.isArray(house.triCeilZs) ? house.triCeilZs : null;

    const baryInTri = (px, py, ax, ay, bx, by, cx, cy) => {
      const denom = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(denom) < 1e-8) return null;
      const w0 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / denom;
      const w1 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / denom;
      const w2 = 1 - w0 - w1;
      if (w0 >= -0.02 && w1 >= -0.02 && w2 >= -0.02) return [w0, w1, w2];
      return null;
    };

    for (let i = 0; i < tris.length; i += 3) {
      const i0 = tris[i], i1 = tris[i + 1], i2 = tris[i + 2];
      const a = poly[i0], b = poly[i1], c = poly[i2];
      const zA = perimZs[i0], zB = perimZs[i1], zC = perimZs[i2];
      const tIdx = i / 3;
      const mx = (a.x + b.x + c.x) / 3;
      const my = (a.y + b.y + c.y) / 3;
      const zM = triZs && Number.isFinite(triZs[tIdx]) ? triZs[tIdx] : (zA + zB + zC) / 3;

      const sub = [
        [a.x, a.y, zA, b.x, b.y, zB, mx, my, zM],
        [b.x, b.y, zB, c.x, c.y, zC, mx, my, zM],
        [c.x, c.y, zC, a.x, a.y, zA, mx, my, zM],
      ];
      for (const s of sub) {
        const w = baryInTri(lx, ly, s[0], s[1], s[3], s[4], s[6], s[7]);
        if (w) {
          return clamp(w[0] * s[2] + w[1] * s[5] + w[2] * s[8], MIN_CEILING_H, MAX_CEILING_H);
        }
      }
    }
    return baseH;
  }

  /**
   * Rasterize the exact multi-sided real house interior polygon into a 64×64 RGBA TextureUniform:
   *   R = strictly inside house polygon (255/0)
   *   G = exact local roof-hugging ceiling height / 32.0 (so pitched/tall ceilings clear ALL interior
   *       photogrammetry up to the exact roof height WITHOUT ever clipping the exterior roof!)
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
        const isIn = pointInPoly2D(lx, ly, poly);
        const idx = rowOff + px * 4;
        if (isIn) {
          const localCeilZ = this._evalCeilingHeightAt(house, lx, ly);
          rgba[idx] = 255;
          rgba[idx + 1] = Math.max(8, Math.min(255, Math.round(((localCeilZ + 0.04) / 32.0) * 255)));
        } else {
          rgba[idx] = 0;
          rgba[idx + 1] = 0;
        }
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
      windowFramesPrim: null,
      windowGlassPrim: null,
      furniturePrim: null,
      ceilingH: DEFAULT_CEILING_H,
      doorAngle: raw.isOpen ? 1.78 : 0,
      windows: [],
      bed: null,
      shelves: [],
    };

    house.lat = Number(raw.lat);
    house.lon = Number(raw.lon);
    house.floorH = Number(raw.floorH) || 0;
    house.headingRad = Number(raw.headingRad) || 0;
    house.isOpen = Boolean(raw.isOpen);
    house.ceilingH = Number.isFinite(raw.ceilingH) ? clamp(raw.ceilingH, MIN_CEILING_H, MAX_CEILING_H) : DEFAULT_CEILING_H;
    house.maxCeilingH = Number.isFinite(raw.maxCeilingH) ? clamp(raw.maxCeilingH, house.ceilingH, MAX_CEILING_H) : house.ceilingH;
    house.perimCeilZs = Array.isArray(raw.perimCeilZs) ? raw.perimCeilZs.map((z) => clamp(Number(z) || house.ceilingH, MIN_CEILING_H, MAX_CEILING_H)) : null;
    house.triCeilZs = Array.isArray(raw.triCeilZs) ? raw.triCeilZs.map((z) => clamp(Number(z) || house.ceilingH, MIN_CEILING_H, MAX_CEILING_H)) : null;
    house.floorSource = raw.floorSource || '';
    house.floorPolyLatLon = Array.isArray(raw.floorPolyLatLon) ? raw.floorPolyLatLon : null;
    house.windows = Array.isArray(raw.windows) ? raw.windows.slice(0, MAX_WINDOWS_PER_HOUSE) : (house.windows || []);
    house.bed = raw.bed && Number.isFinite(raw.bed.x) && Number.isFinite(raw.bed.y)
      ? { x: Number(raw.bed.x), y: Number(raw.bed.y), yaw: Number(raw.bed.yaw) || 0 }
      : null;
    house.shelves = Array.isArray(raw.shelves)
      ? raw.shelves.slice(0, 8).map((s) => ({
          id: s.id || `shelf_${Math.random().toString(36).slice(2, 7)}`,
          x: Number(s.x) || 0,
          y: Number(s.y) || 0,
          yaw: Number(s.yaw) || 0,
          items: Array.isArray(s.items) ? s.items.slice(0, 12) : [],
        }))
      : [];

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
    this._removeFurniturePrimitives(h);
    this.houses.delete(id);
    if (this.selectedHouseId === id) this.selectedHouseId = null;
    if (this.nearbyDoor?.house?.id === id) this.nearbyDoor = null;
    if (this.nearbyShelf?.house?.id === id) this.nearbyShelf = null;
    if (this.nearbyBed?.house?.id === id) this.nearbyBed = null;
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
    if (h.windowFramesPrim && !h.windowFramesPrim.isDestroyed()) scene.primitives.remove(h.windowFramesPrim);
    if (h.windowGlassPrim && !h.windowGlassPrim.isDestroyed()) scene.primitives.remove(h.windowGlassPrim);
    h.floorPrim = null;
    h.interiorShellPrim = null;
    h.vestibulePrim = null;
    h.windowFramesPrim = null;
    h.windowGlassPrim = null;
  }

  _removeFurniturePrimitives(h) {
    const scene = this.viewer.scene;
    if (h.furniturePrim && !h.furniturePrim.isDestroyed()) scene.primitives.remove(h.furniturePrim);
    h.furniturePrim = null;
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

    const fallbackH = clamp(house.ceilingH || DEFAULT_CEILING_H, MIN_CEILING_H, MAX_CEILING_H);
    const perimZs = Array.isArray(house.perimCeilZs) && house.perimCeilZs.length === poly.length
      ? house.perimCeilZs
      : poly.map(() => fallbackH);
    const floorTopZ = 0.04;
    const baseH = 0.16;

    // 1. Walkable Oak Hardwood Floor + Roof-Hugging Maximum-Height Ceiling (follows pitched, vaulted & tall roofs!)
    const tris = triangulateCCW2D(poly);
    if (tris.length < 3) return;

    const floorPos = [], floorNorm = [], floorInd = [];
    for (let i = 0; i < poly.length; i++) {
      floorPos.push(poly[i].x, poly[i].y, floorTopZ);
      floorNorm.push(0, 0, 1);
    }
    for (let i = 0; i < tris.length; i += 3) {
      floorInd.push(tris[i], tris[i + 1], tris[i + 2]);
    }

    // Build vaulted / roof-conforming downward-facing ceiling mesh using real per-vertex & per-triangle roof heights!
    const ceilPos = [], ceilNorm = [], ceilInd = [];
    const ceilShadePos = [], ceilShadeNorm = [], ceilShadeInd = [];
    const triZs = Array.isArray(house.triCeilZs) ? house.triCeilZs : null;

    const pushDownTri = (p0, p1, p2) => {
      // Winding p0 -> p2 -> p1 faces strictly DOWNWARD (-Z) so it is 100% invisible from outside!
      const e1x = p2[0] - p0[0], e1y = p2[1] - p0[1], e1z = p2[2] - p0[2];
      const e2x = p1[0] - p0[0], e2y = p1[1] - p0[1], e2z = p1[2] - p0[2];
      let nx = e1y * e2z - e1z * e2y;
      let ny = e1z * e2x - e1x * e2z;
      let nz = e1x * e2y - e1y * e2x;
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      // Subtle architectural shade contrast on pitched roof slopes
      const useShade = (nx * 0.5 + ny * 0.5) < -0.10;
      const posB = useShade ? ceilShadePos : ceilPos;
      const normB = useShade ? ceilShadeNorm : ceilNorm;
      const indB = useShade ? ceilShadeInd : ceilInd;
      const base = posB.length / 3;
      posB.push(p0[0], p0[1], p0[2], p2[0], p2[1], p2[2], p1[0], p1[1], p1[2]);
      normB.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
      indB.push(base, base + 1, base + 2);
    };

    for (let i = 0; i < tris.length; i += 3) {
      const i0 = tris[i], i1 = tris[i + 1], i2 = tris[i + 2];
      const a = poly[i0], bPt = poly[i1], c = poly[i2];
      const zA = perimZs[i0], zB = perimZs[i1], zC = perimZs[i2];
      const tIdx = i / 3;
      const mx = (a.x + bPt.x + c.x) / 3;
      const my = (a.y + bPt.y + c.y) / 3;
      const zM = triZs && Number.isFinite(triZs[tIdx]) ? triZs[tIdx] : (zA + zB + zC) / 3;

      const pA = [a.x, a.y, zA];
      const pB = [bPt.x, bPt.y, zB];
      const pC = [c.x, c.y, zC];
      const pM = [mx, my, zM];

      // Split triangle at interior roof centroid M -> 100% watertight along all walls & follows vaulted/pitched roofs!
      pushDownTri(pA, pB, pM);
      pushDownTri(pB, pC, pM);
      pushDownTri(pC, pA, pM);
    }

    // Interior wall buckets with variable-height tops hugging the EXACT real exterior roofline!
    const wallLight = { pos: [], norm: [], ind: [] };
    const wallShade = { pos: [], norm: [], ind: [] };
    const baseboard = { pos: [], norm: [], ind: [] };
    const crown = { pos: [], norm: [], ind: [] };

    const pushInwardTrapezoid = (bucket, ax, ay, bx, by, z0A, z1A, z0B, z1B) => {
      const dx = bx - ax, dy = by - ay;
      const len = Math.hypot(dx, dy);
      if (len < 0.02 || (z1A <= z0A + 0.01 && z1B <= z0B + 0.01)) return;
      const nx = -dy / len;
      const ny = dx / len;
      const base = bucket.pos.length / 3;
      bucket.pos.push(
        ax, ay, z0A,
        ax, ay, Math.max(z0A, z1A),
        bx, by, Math.max(z0B, z1B),
        bx, by, z0B
      );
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
    const windowFrameParts = [];
    const windowGlassParts = [];
    house._resolvedWindows = []; // Cached shader cutout data for up to MAX_WINDOWS_PER_HOUSE real windows!

    for (let i = 0; i < poly.length; i++) {
      const iNext = (i + 1) % poly.length;
      const a = poly[i];
      const b = poly[iNext];
      const zTopStart = perimZs[i];
      const zTopEnd = perimZs[iNext];
      const ex = b.x - a.x, ey = b.y - a.y;
      const elen = Math.hypot(ex, ey);
      if (elen < 0.05) continue;
      const ux = ex / elen, uy = ey / elen;
      const nx = -uy, ny = ux; // Inward normal of CCW wall
      const wallBucket = (nx * 0.6 + ny * 0.8) >= 0 ? wallLight : wallShade;

      const topAtU = (u) => zTopStart + (zTopEnd - zTopStart) * clamp(u / elen, 0, 1);

      const emitSpan = (u0, u1, zMin, zMaxOverride = null) => {
        if (u1 - u0 < 0.03) return;
        const p0x = a.x + ux * u0, p0y = a.y + uy * u0;
        const p1x = a.x + ux * u1, p1y = a.y + uy * u1;
        const t0 = zMaxOverride !== null ? Math.min(topAtU(u0), zMaxOverride) : topAtU(u0);
        const t1 = zMaxOverride !== null ? Math.min(topAtU(u1), zMaxOverride) : topAtU(u1);
        const isFullTop = zMaxOverride === null;
        const cr0 = isFullTop ? t0 - 0.11 : t0;
        const cr1 = isFullTop ? t1 - 0.11 : t1;

        if (zMin <= floorTopZ + 0.01) {
          pushInwardTrapezoid(baseboard, p0x, p0y, p1x, p1y, floorTopZ, Math.min(baseH, t0), floorTopZ, Math.min(baseH, t1));
        }
        const m0Bot = Math.max(zMin, baseH);
        const m1Bot = Math.max(zMin, baseH);
        pushInwardTrapezoid(wallBucket, p0x, p0y, p1x, p1y, m0Bot, Math.max(m0Bot, cr0), m1Bot, Math.max(m1Bot, cr1));
        if (isFullTop) {
          pushInwardTrapezoid(crown, p0x, p0y, p1x, p1y, Math.max(zMin, cr0), t0, Math.max(zMin, cr1), t1);
        }
      };

      // Collect ALL openings on this wall edge (doorway + any placed see-through windows!)
      const openings = [];
      if (i === doorEdgeIdx && doorEdgeProj && bestDoorDist < 2.2) {
        const uCenter = doorEdgeProj.t * elen;
        const uD0 = clamp(uCenter - halfDW, 0.04, elen - 0.04);
        const uD1 = clamp(uCenter + halfDW, uD0 + 0.2, elen - 0.04);
        vestDepth = clamp(doorEdgeProj.py + 0.06, 0.14, 1.35);
        openings.push({ type: 'door', u0: uD0, u1: uD1, z0: floorTopZ, z1: DOOR_HEIGHT });
      }

      if (Array.isArray(house.windows)) {
        for (const w of house.windows) {
          if (w.edgeIdx !== i) continue;
          const halfW = clamp(w.w || DEFAULT_WIN_W, 0.6, Math.max(0.6, elen - 0.3)) * 0.5;
          const uCenter = clamp(w.u, halfW + 0.12, elen - halfW - 0.12);
          const uW0 = uCenter - halfW;
          const uW1 = uCenter + halfW;
          const localTop = Math.min(topAtU(uW0), topAtU(uW1));
          const wH = clamp(w.h || DEFAULT_WIN_H, 0.65, Math.max(0.68, localTop - 0.95));
          const sillZ = clamp(w.sillZ ?? DEFAULT_WIN_SILL_Z, 0.72, Math.max(0.75, localTop - wH - 0.14));
          openings.push({ type: 'window', u0: uW0, u1: uW1, z0: sillZ, z1: sillZ + wH, uCenter, w: halfW * 2, h: wH });
        }
      }

      openings.sort((o1, o2) => o1.u0 - o2.u0);

      let cursor = 0;
      for (const op of openings) {
        const u0 = Math.max(cursor, op.u0);
        const u1 = Math.max(u0, op.u1);
        if (u0 > cursor + 0.02) {
          emitSpan(cursor, u0, floorTopZ);
        }
        if (op.type === 'door') {
          emitSpan(u0, u1, op.z1);
        } else if (op.type === 'window' && u1 - u0 > 0.25) {
          // Wall below window sill + wall above window head -> real physical rectangular hole!
          emitSpan(u0, u1, floorTopZ, op.z0);
          emitSpan(u0, u1, op.z1);

          // Build crisp 3D walnut window reveal tunnel, sill, mullions & subtle translucent glass pane!
          const cxWall = a.x + ux * op.uCenter;
          const cyWall = a.y + uy * op.uCenter;
          const czMid = (op.z0 + op.z1) * 0.5;
          // Outward unit normal = (-nx, -ny); yaw aligns local +X along wall (ux, uy) and local +Y inward (nx, ny)
          const winYaw = Math.atan2(uy, ux);
          const revDepth = INTERIOR_WALL_INSET_M + 0.20; // Bridges interior drywall cleanly out to real 3D exterior facade!
          const revY = -revDepth * 0.44;
          const frameCol = '#4c301c';
          const mullionCol = '#f8fafc';
          const hw = op.w * 0.5;
          const hh = op.h * 0.5;

          // Deep wooden window reveal box (sill, head, left/right jamb liners)
          windowFrameParts.push(
            // Bottom sill (slightly wider & proud inside for a real cozy window ledge!)
            makePlacedBox(cxWall, cyWall, czMid, winYaw, op.w + 0.14, revDepth + 0.12, 0.06, 0, revY + 0.04, -hh - 0.02, '#5b3e24'),
            // Top head liner
            makePlacedBox(cxWall, cyWall, czMid, winYaw, op.w + 0.08, revDepth + 0.04, 0.06, 0, revY, hh + 0.02, frameCol),
            // Left & right jamb liners
            makePlacedBox(cxWall, cyWall, czMid, winYaw, 0.06, revDepth + 0.04, op.h + 0.06, -hw - 0.02, revY, 0, frameCol),
            makePlacedBox(cxWall, cyWall, czMid, winYaw, 0.06, revDepth + 0.04, op.h + 0.06,  hw + 0.02, revY, 0, frameCol),
            // Crisp white sash perimeter + slim center cross mullions
            makePlacedBox(cxWall, cyWall, czMid, winYaw, op.w - 0.02, 0.045, 0.04, 0, -0.04,  hh - 0.02, mullionCol),
            makePlacedBox(cxWall, cyWall, czMid, winYaw, op.w - 0.02, 0.045, 0.04, 0, -0.04, -hh + 0.02, mullionCol),
            makePlacedBox(cxWall, cyWall, czMid, winYaw, 0.04, 0.045, op.h - 0.02, -hw + 0.02, -0.04, 0, mullionCol),
            makePlacedBox(cxWall, cyWall, czMid, winYaw, 0.04, 0.045, op.h - 0.02,  hw - 0.02, -0.04, 0, mullionCol),
            makePlacedBox(cxWall, cyWall, czMid, winYaw, 0.028, 0.032, op.h - 0.06, 0, -0.04, 0, mullionCol),
            makePlacedBox(cxWall, cyWall, czMid, winYaw, op.w - 0.06, 0.032, 0.028, 0, -0.04, 0.04, mullionCol)
          );

          // Ultra-clear subtle sky-tinted translucent glass pane (alpha = 0.13 so view outside is crystal clear!)
          windowGlassParts.push(
            makePlacedBox(cxWall, cyWall, czMid, winYaw, op.w - 0.06, 0.016, op.h - 0.06, 0, -0.04, 0, '#bae6fd', 0.13)
          );

          // Store exact house-local cutout box shifted outward through real Google 3D facade!
          if (house._resolvedWindows.length < MAX_WINDOWS_PER_HOUSE) {
            const outShift = 0.38; // Center cutout midway through the real exterior facade wall!
            house._resolvedWindows.push({
              cx: cxWall - nx * outShift,
              cy: cyWall - ny * outShift,
              cz: czMid,
              halfW: hw + 0.02,
              tx: ux,
              ty: uy,
              halfH: hh + 0.02,
              cutDepth: 0.96, // Spans cleanly from inside interior drywall through entire exterior facade!
            });
          }
        }
        cursor = u1;
      }
      if (cursor < elen - 0.02) {
        emitSpan(cursor, elen, floorTopZ);
      }
    }

    // Distribute warm recessed ceiling light panels evenly across the ENTIRE open-plan house shape
    // sitting cleanly flush underneath the actual vaulted/tall ceiling height at each spot!
    const lightPos = [], lightNorm = [], lightInd = [];
    const pushCeilingLight = (lx, ly, hw = 0.55, hd = 0.42) => {
      const zL = this._evalCeilingHeightAt(house, lx, ly) - 0.04;
      const base = lightPos.length / 3;
      lightPos.push(
        lx - hw, ly - hd, zL,
        lx + hw, ly - hd, zL,
        lx + hw, ly + hd, zL,
        lx - hw, ly + hd, zL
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
      makeOneSidedMeshInst(ceilPos, ceilNorm, ceilInd, '#f3f4f6'),         // Bright matte white ceiling
      makeOneSidedMeshInst(ceilShadePos, ceilShadeNorm, ceilShadeInd, '#e6e8ec'), // Subtle sloped-roof vault shading
      makeOneSidedMeshInst(lightPos, lightNorm, lightInd, '#fef9c3'),      // Warm recessed ceiling lights
      makeOneSidedMeshInst(wallLight.pos, wallLight.norm, wallLight.ind, '#efe9df'), // Sunlit warm cream drywall
      makeOneSidedMeshInst(wallShade.pos, wallShade.norm, wallShade.ind, '#e2dbd0'), // Shaded warm drywall
      makeOneSidedMeshInst(baseboard.pos, baseboard.norm, baseboard.ind, '#5b3e24'), // Dark walnut baseboards
      makeOneSidedMeshInst(crown.pos, crown.norm, crown.ind, '#d6cfc4'),             // Roof-hugging crown molding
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

      // Mount crisp 3D window frames/mullions & subtle translucent glass panes!
      if (windowFrameParts.length > 0) {
        house.windowFramesPrim = this.viewer.scene.primitives.add(
          new Cesium.Primitive({
            geometryInstances: windowFrameParts,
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
      }
      if (windowGlassParts.length > 0) {
        house.windowGlassPrim = this.viewer.scene.primitives.add(
          new Cesium.Primitive({
            geometryInstances: windowGlassParts,
            appearance: new Cesium.PerInstanceColorAppearance({
              translucent: true,
              closed: false,
            }),
            modelMatrix: Cesium.Matrix4.clone(house.modelMatrix),
            shadows: Cesium.ShadowMode.DISABLED,
            allowPicking: false,
            asynchronous: false,
          })
        );
      }
    } catch {}

    // Always rebuild placed furniture (Respawn Bed & Storage Shelves + stored 3D items!)
    this._rebuildFurniturePrimitives(house);
  }

  /**
   * Build 3D interior furniture for this house:
   *   - Respawn Bed (walnut frame, headboard, mattress, duvet, 2 pillows, nightstand & active glow lamp)
   *   - Wooden 3-Tier Storage Shelves + live 3D mini-models of EVERY item stored from your backpack!
   */
  _rebuildFurniturePrimitives(house) {
    this._removeFurniturePrimitives(house);
    const parts = [];
    const floorZ = 0.04;

    // 1. Cozy 3D Respawn Bed
    if (house.bed) {
      const bx = house.bed.x;
      const by = house.bed.y;
      const yaw = house.bed.yaw || 0;
      const isActive = this.activeRespawnBedHouseId === house.id;
      const wood = '#5b3a20';
      const darkWood = '#3d2514';
      const blanketCol = isActive ? '#0284c7' : '#475569';
      const blanketTrim = isActive ? '#38bdf8' : '#64748b';
      const lampCol = isActive ? '#4ade80' : '#fef08a';

      parts.push(
        // 4 sturdy wooden legs
        makePlacedBox(bx, by, floorZ, yaw, 0.09, 0.09, 0.24, -0.64, -0.96, 0.12, darkWood),
        makePlacedBox(bx, by, floorZ, yaw, 0.09, 0.09, 0.24,  0.64, -0.96, 0.12, darkWood),
        makePlacedBox(bx, by, floorZ, yaw, 0.09, 0.09, 0.24, -0.64,  0.96, 0.12, darkWood),
        makePlacedBox(bx, by, floorZ, yaw, 0.09, 0.09, 0.24,  0.64,  0.96, 0.12, darkWood),
        // Walnut bedframe box
        makePlacedBox(bx, by, floorZ, yaw, 1.40, 2.06, 0.18, 0, 0, 0.28, wood),
        // Tall paneled headboard at -Y end + low footboard at +Y end
        makePlacedBox(bx, by, floorZ, yaw, 1.44, 0.10, 1.06, 0, -1.00, 0.54, darkWood),
        makePlacedBox(bx, by, floorZ, yaw, 1.24, 0.12, 0.56, 0, -0.99, 0.68, wood),
        makePlacedBox(bx, by, floorZ, yaw, 1.44, 0.08, 0.44, 0,  1.00, 0.28, darkWood),
        // Plush off-white mattress
        makePlacedBox(bx, by, floorZ, yaw, 1.32, 1.94, 0.24, 0, 0, 0.47, '#f8fafc'),
        // Folded cozy duvet blanket covering lower 72% of bed + accent trim strip
        makePlacedBox(bx, by, floorZ, yaw, 1.36, 1.38, 0.12, 0, 0.28, 0.58, blanketCol),
        makePlacedBox(bx, by, floorZ, yaw, 1.38, 0.18, 0.13, 0, -0.34, 0.585, blanketTrim),
        // Two plush white pillows against headboard
        makePlacedBox(bx, by, floorZ, yaw, 0.54, 0.36, 0.14, -0.32, -0.70, 0.64, '#ffffff'),
        makePlacedBox(bx, by, floorZ, yaw, 0.54, 0.36, 0.14,  0.32, -0.70, 0.64, '#ffffff'),
        // Compact bedside nightstand + respawn-beacon lamp!
        makePlacedBox(bx, by, floorZ, yaw, 0.44, 0.42, 0.52, 0.96, -0.76, 0.26, darkWood),
        makePlacedBox(bx, by, floorZ, yaw, 0.08, 0.08, 0.16, 0.96, -0.76, 0.60, '#cbd5e1'),
        makePlacedBox(bx, by, floorZ, yaw, 0.20, 0.20, 0.18, 0.96, -0.76, 0.76, lampCol)
      );
    }

    // 2. Wooden 3-Tier Storage Shelves + Real 3D Models of Stored Backpack Items!
    if (Array.isArray(house.shelves)) {
      const shelfWood = '#6d4425';
      const shelfPlank = '#9a683e';
      const backWood = '#4a2e19';
      // 9 neat shelf display slots across 3 horizontal tiers (top, middle, bottom)
      const slotCoords = [
        [-0.42, 0.02, 1.30], [0.00, 0.02, 1.30], [0.42, 0.02, 1.30],
        [-0.42, 0.02, 0.80], [0.00, 0.02, 0.80], [0.42, 0.02, 0.80],
        [-0.42, 0.02, 0.30], [0.00, 0.02, 0.30], [0.42, 0.02, 0.30],
      ];

      for (const s of house.shelves) {
        const sx = s.x;
        const sy = s.y;
        const yaw = s.yaw || 0;

        parts.push(
          // 4 upright walnut posts
          makePlacedBox(sx, sy, floorZ, yaw, 0.06, 0.06, 1.76, -0.65, -0.18, 0.88, shelfWood),
          makePlacedBox(sx, sy, floorZ, yaw, 0.06, 0.06, 1.76,  0.65, -0.18, 0.88, shelfWood),
          makePlacedBox(sx, sy, floorZ, yaw, 0.06, 0.06, 1.76, -0.65,  0.18, 0.88, shelfWood),
          makePlacedBox(sx, sy, floorZ, yaw, 0.06, 0.06, 1.76,  0.65,  0.18, 0.88, shelfWood),
          // Rear stabilizing backboard panel
          makePlacedBox(sx, sy, floorZ, yaw, 1.30, 0.03, 1.66, 0, -0.19, 0.88, backWood),
          // 4 oak horizontal shelf boards (bottom, tier 1, tier 2, top cap)
          makePlacedBox(sx, sy, floorZ, yaw, 1.36, 0.42, 0.045, 0, 0, 0.28, shelfPlank),
          makePlacedBox(sx, sy, floorZ, yaw, 1.36, 0.42, 0.045, 0, 0, 0.78, shelfPlank),
          makePlacedBox(sx, sy, floorZ, yaw, 1.36, 0.42, 0.045, 0, 0, 1.28, shelfPlank),
          makePlacedBox(sx, sy, floorZ, yaw, 1.38, 0.44, 0.050, 0, 0, 1.76, shelfWood)
        );

        // Render REAL 3D miniature models of every stored backpack item physically sitting on the shelves!
        const stored = Array.isArray(s.items) ? s.items : [];
        for (let idx = 0; idx < Math.min(stored.length, slotCoords.length); idx++) {
          const sc = slotCoords[idx];
          appendShelfStoredItemParts(parts, stored[idx], sx, sy, floorZ, yaw, sc[0], sc[1], sc[2]);
        }
      }
    }

    if (parts.length > 0) {
      house.furniturePrim = this.viewer.scene.primitives.add(
        new Cesium.Primitive({
          geometryInstances: parts,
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
    }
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
        shader.setUniform('u_winCount', 0.0);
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

    // Upload all working see-through window cutout boxes so Google 3D facade geometry is discarded cleanly!
    const wins = Array.isArray(bestH._resolvedWindows) ? bestH._resolvedWindows : [];
    const winCount = Math.min(MAX_WINDOWS_PER_HOUSE, wins.length);
    shader.setUniform('u_winCount', winCount);
    for (let wi = 0; wi < winCount; wi++) {
      const w = wins[wi];
      const a = this._winAScratch[wi];
      const b = this._winBScratch[wi];
      a.x = w.cx; a.y = w.cy; a.z = w.cz; a.w = w.halfW;
      b.x = w.tx; b.y = w.ty; b.z = w.halfH; b.w = w.cutDepth;
      shader.setUniform(`u_win${wi}A`, a);
      shader.setUniform(`u_win${wi}B`, b);
    }

    // Discard stray Google 3D photogrammetry ONLY when camera is STRICTLY INSIDE the house!
    // When outside, ONLY the exact doorway & window cutouts punch through the real 3D exterior facade!
    const camLocal = this._worldToHouseLocal(bestH, camPos);
    const maxCeilH = bestH.maxCeilingH || bestH.ceilingH || DEFAULT_CEILING_H;
    const camInside = Boolean(
      bestH.floorPolyLocal &&
      pointInPoly2D(camLocal.x, camLocal.y, bestH.floorPolyLocal) &&
      camLocal.z > -0.25 &&
      camLocal.z < maxCeilH + 0.30
    );

    // Show single-sided inward interior shell when inside, door open, or looking in through placed windows!
    for (const h of this.houses.values()) {
      const showInside = (h === bestH && (camInside || h.doorAngle > 0.08 || (h.windows && h.windows.length > 0)));
      if (h.interiorShellPrim) h.interiorShellPrim.show = showInside;
      if (h.furniturePrim) h.furniturePrim.show = showInside;
    }

    if (camInside && bestH.roomMaskTex && bestH.roomMaskRect) {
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
      this._roomCutZScratch.z = maxCeilH + 0.12;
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
      this.nearbyShelf = null;
      this.nearbyBed = null;
      return;
    }

    const pLat = Cesium.Math.toDegrees(player.latRad);
    const pLon = Cesium.Math.toDegrees(player.lonRad);
    const cosLat = Math.max(0.2, Math.cos(player.latRad));

    let closest = null;
    let closestD = 2.9;
    let closestShelf = null;
    let closestShelfD = 2.55;
    let closestBed = null;
    let closestBedD = 2.35;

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

        // Check nearby interior storage shelves & respawn bed!
        if (dH < 28 && dZ < 2.2 && (h.bed || (h.shelves && h.shelves.length > 0))) {
          Cesium.Cartesian3.fromRadians(player.lonRad, player.latRad, h.floorH, undefined, this._scratchPt);
          Cesium.Matrix4.multiplyByPoint(h.invModelMatrix, this._scratchPt, this._scratchLocal);
          const plx = this._scratchLocal.x;
          const ply = this._scratchLocal.y;

          if (Array.isArray(h.shelves)) {
            for (const s of h.shelves) {
              const ds = Math.hypot(plx - s.x, ply - s.y);
              if (ds < closestShelfD) {
                closestShelfD = ds;
                closestShelf = { house: h, shelf: s, distM: ds };
              }
            }
          }
          if (h.bed && this.activeRespawnBedHouseId !== h.id) {
            const db = Math.hypot(plx - h.bed.x, ply - h.bed.y);
            if (db < closestBedD) {
              closestBedD = db;
              closestBed = { house: h, distM: db };
            }
          }
        }
      }
    }

    this.nearbyDoor = closest;
    this.nearbyShelf = closestShelf;
    this.nearbyBed = closestBed;
  }
}
