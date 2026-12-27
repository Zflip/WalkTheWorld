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
      if (h.floorBorderLine) out.push(h.floorBorderLine);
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
      this._rebuildDoorPrimitives(house);
      this._rebuildFloorPrimitives(house);
      this._savePersistedHouses();
      this.callbacks.onBroadcastHouse?.({ op: 'upsert', house: this._serializeHouse(house) });
      this.callbacks.onFeedback?.(
        `🪵 Door fitted & full-house floor added (${Math.round(house.floorAreaM2)} m² exact house footprint)! Press E to open door.`
      );
      return true;
    }

    // Stage 2 Fallback: Measure real Google 3D house roof footprint via live ray-height scan!
    const scanned = this._scan3DTilesHouseFootprint(house, player);
    if (scanned && scanned.polyLatLon.length >= 3) {
      house.floorPolyLatLon = scanned.polyLatLon;
      house.floorSource = '3D Scan';
      this._rebuildFloorPrimitives(house);
      this._savePersistedHouses();
      this.callbacks.onBroadcastHouse?.({ op: 'upsert', house: this._serializeHouse(house) });
      this.callbacks.onFeedback?.(
        `🪵 Door fitted & full-house floor added (${Math.round(house.floorAreaM2)} m² · ${scanned.widthM.toFixed(1)}×${scanned.depthM.toFixed(1)} m)! Press E to open door.`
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
   * Fallback when OSM lacks a building footprint: march outward across the real Google 3D Tiles
   * roof heights along Left, Right, and Depth directions to measure the actual 3D house bounds!
   */
  _scan3DTilesHouseFootprint(house, player) {
    const excl = [...(player ? player.avatar.getExcludedObjects() : []), ...this.getExcludedObjects()];
    const sampleLocalH = (lx, ly) => {
      const pt = this._houseLocalToWorld(house, lx, ly, house.floorH);
      const c = Cesium.Cartographic.fromCartesian(pt);
      if (!c) return undefined;
      // Bypass our own interiors floor while scanning the real Google 3D roof!
      const prev = this.world.interiors;
      this.world.interiors = null;
      const h = this.world.sampleGroundHeight(c, excl, house.floorH + 10);
      this.world.interiors = prev;
      return h;
    };

    // Measure roof elevation right inside the door (y = 2.0 m)
    const roofSamples = [sampleLocalH(0, 1.8), sampleLocalH(0, 3.0), sampleLocalH(-1.0, 2.2), sampleLocalH(1.0, 2.2)]
      .filter((v) => Number.isFinite(v));
    const roofH = roofSamples.length > 0 ? Math.max(...roofSamples) : house.floorH + 5.0;
    const isHouseRoof = (h) => Number.isFinite(h) && h > house.floorH + 1.8 && h >= roofH - 3.6;

    const march = (startX, startY, stepX, stepY, maxSteps) => {
      let lastInside = 0;
      let missStreak = 0;
      for (let i = 1; i <= maxSteps; i++) {
        const h = sampleLocalH(startX + stepX * i, startY + stepY * i);
        if (isHouseRoof(h)) {
          lastInside = i;
          missStreak = 0;
        } else {
          missStreak++;
          if (missStreak >= 2) break;
        }
      }
      return lastInside;
    };

    const stepM = 0.85;
    const depthSteps = march(0, 0.4, 0, stepM, 26);
    const depthM = clamp(depthSteps > 2 ? depthSteps * stepM + 0.5 : 8.5, 4.5, 22.0);
    const midY = depthM * 0.45;
    const leftSteps = march(0, midY, -stepM, 0, 18);
    const rightSteps = march(0, midY, stepM, 0, 18);

    const minX = -clamp(leftSteps > 1 ? leftSteps * stepM + 0.4 : 4.2, 1.6, 16.0);
    const maxX = clamp(rightSteps > 1 ? rightSteps * stepM + 0.4 : 4.2, 1.6, 16.0);

    const localCorners = [
      { x: minX, y: 0.08 },
      { x: maxX, y: 0.08 },
      { x: maxX, y: depthM },
      { x: minX, y: depthM },
    ];
    const polyLatLon = localCorners.map((p) => {
      const w = this._houseLocalToWorld(house, p.x, p.y, house.floorH);
      const c = Cesium.Cartographic.fromCartesian(w);
      return [Cesium.Math.toDegrees(c.latitude), Cesium.Math.toDegrees(c.longitude)];
    });

    return {
      polyLatLon,
      widthM: maxX - minX,
      depthM,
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

    // Precompute local 2D floor polygon & bounding box for ultra-fast collision & ground lookups
    if (Array.isArray(house.floorPolyLatLon) && house.floorPolyLatLon.length >= 3) {
      const rawLocal = house.floorPolyLatLon.map(([la, lo]) => {
        const w = Cesium.Cartesian3.fromDegrees(lo, la, house.floorH);
        const l = Cesium.Matrix4.multiplyByPoint(house.invModelMatrix, w, new Cesium.Cartesian3());
        return { x: l.x, y: l.y };
      });
      house.floorPolyLocal = rawLocal;
      house.floorPolyInsetLocal = insetPolygon2D(rawLocal, 0.12);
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
      house.boundsLocal = null;
      house.floorAreaM2 = 0;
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
      floorBorderLine: null,
      doorAngle: raw.isOpen ? 1.78 : 0,
    };

    house.lat = Number(raw.lat);
    house.lon = Number(raw.lon);
    house.floorH = Number(raw.floorH) || 0;
    house.headingRad = Number(raw.headingRad) || 0;
    house.isOpen = Boolean(raw.isOpen);
    house.floorSource = raw.floorSource || '';
    house.floorPolyLatLon = Array.isArray(raw.floorPolyLatLon) ? raw.floorPolyLatLon : null;

    this._computeHouseMatrices(house);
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
    if (h.floorBorderLine && !h.floorBorderLine.isDestroyed()) scene.primitives.remove(h.floorBorderLine);
    h.floorPrim = null;
    h.floorBorderLine = null;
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
   * Build the full-house walkable oak hardwood floor covering the ENTIRE detected real house polygon!
   */
  _rebuildFloorPrimitives(house) {
    this._removeFloorPrimitives(house);
    const polyLocal = house.floorPolyInsetLocal || house.floorPolyLocal;
    if (!Array.isArray(polyLocal) || polyLocal.length < 3) return;

    const positions = polyLocal.map((p) => this._houseLocalToWorld(house, p.x, p.y, 0));
    if (positions.length < 3) return;

    try {
      house.floorPrim = this.viewer.scene.primitives.add(
        new Cesium.Primitive({
          geometryInstances: new Cesium.GeometryInstance({
            geometry: new Cesium.PolygonGeometry({
              polygonHierarchy: new Cesium.PolygonHierarchy(positions),
              height: house.floorH - 0.06,
              extrudedHeight: house.floorH + 0.04,
              vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
            }),
            attributes: {
              color: Cesium.ColorGeometryInstanceAttribute.fromColor(
                Cesium.Color.fromCssColorString('#9b6c46')
              ),
            },
          }),
          appearance: new Cesium.PerInstanceColorAppearance({
            translucent: false,
            closed: true,
          }),
          shadows: Cesium.ShadowMode.DISABLED,
          allowPicking: false,
          asynchronous: false,
        })
      );

      // Subtle warm dark-wood perimeter outline marking the full detected house floor footprint
      const borderPts = [...positions, positions[0]].map((pt) => {
        const c = Cesium.Cartographic.fromCartesian(pt);
        return Cesium.Cartesian3.fromRadians(c.longitude, c.latitude, house.floorH + 0.065);
      });
      const lines = this.viewer.scene.primitives.add(new Cesium.PolylineCollection());
      lines.add({
        positions: borderPts,
        width: 3.5,
        material: Cesium.Material.fromType('Color', {
          color: Cesium.Color.fromCssColorString('#5c3d24').withAlpha(0.92),
        }),
      });
      house.floorBorderLine = lines;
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

      // 2. Anywhere inside the entire detected real house floor polygon!
      if (h.boundsLocal && h.floorPolyLocal) {
        const b = h.boundsLocal;
        if (lx >= b.minX - 0.1 && lx <= b.maxX + 0.1 && ly >= b.minY - 0.1 && ly <= b.maxY + 0.1) {
          if (pointInPoly2D(lx, ly, h.floorPolyLocal)) {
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

      // If crossing the real house polygon perimeter anywhere OUTSIDE the open door -> block cleanly!
      if (h.floorPolyLocal && h.floorPolyLocal.length >= 3) {
        const aIn = pointInPoly2D(a.x, a.y, h.floorPolyLocal);
        const bIn = pointInPoly2D(b.x, b.y, h.floorPolyLocal);
        if (aIn !== bIn) {
          if (doorOpenEnough && inDoorGap) continue;
          // Also check if crossing any polygon edge far from the open doorway
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Per-frame animation for swinging doors & nearby door interaction detection.
   */
  update(dt, player) {
    const safeDt = Math.min(dt, 0.05);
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
