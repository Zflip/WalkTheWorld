/**
 * WalkTheWorld — Interactive Openable House Doors, Auto-Generated Interiors & See-Through Windows
 *
 * - Place an animated hinged wooden door on ANY house facade on Earth:
 *     * Automatically hollows out the real Google Photorealistic 3D Tiles inside the house
 *       using CesiumJS native `ClippingPolygonCollection`!
 *     * Generates a complete walkable interior: warm oak floor, interior/exterior walls with
 *       baseboards, ceiling with light fixture, exterior roof cap, and real doorway framing.
 *     * Press E (or tap prompt) near any door to smoothly swing it open/closed with animation & sound!
 * - Add Real See-Through Windows (`🪟 Add Window`) on ANY wall (Front, Left, Right, Back):
 *     * Dynamically re-slices the wall around every window opening to create a true physical hole
 *       with framed translucent glass you can literally see straight through to the real 3D street outside!
 * - Synced live over MQTT multiplayer & persisted automatically in localStorage.
 */

import { STORAGE_KEYS } from './config.js?v=70';

const Cesium = window.Cesium;

const DOOR_WIDTH = 1.06;
const DOOR_HEIGHT = 2.16;
const WALL_THICK = 0.18;
const WIN_WIDTH = 1.38;
const WIN_HEIGHT = 1.15;
const WIN_SILL = 0.96;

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

export class HouseInteriorManager {
  constructor(viewer, world, audio = null, callbacks = {}) {
    this.viewer = viewer;
    this.world = world;
    this.audio = audio;
    this.callbacks = callbacks;

    this.houses = new Map(); // id -> HouseRecord
    this.builderActive = false;
    this.toolMode = 'door'; // 'door' | 'window'
    this.selectedHouseId = null;
    this.nearbyDoor = null; // { house, distM }

    this._lastTilesetRef = null;
    this._clippingDirty = false;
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
        if (item && item.id && Number.isFinite(item.lat) && Number.isFinite(item.lon)) {
          this._mountHouseRecord(item, false);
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
      id: h.id,
      lat: Number(h.lat.toFixed(7)),
      lon: Number(h.lon.toFixed(7)),
      floorH: Number(h.floorH.toFixed(2)),
      headingRad: Number(h.headingRad.toFixed(4)),
      widthM: Number(h.widthM.toFixed(2)),
      depthM: Number(h.depthM.toFixed(2)),
      heightM: Number(h.heightM.toFixed(2)),
      isOpen: Boolean(h.isOpen),
      windows: (h.windows || []).map((w) => ({
        wall: w.wall,
        u: Number(w.u.toFixed(2)),
        width: Number((w.width || WIN_WIDTH).toFixed(2)),
        height: Number((w.height || WIN_HEIGHT).toFixed(2)),
        sill: Number((w.sill || WIN_SILL).toFixed(2)),
      })),
    };
  }

  isBuilderActive() {
    return this.builderActive;
  }

  setBuilderActive(active) {
    this.builderActive = Boolean(active);
    this.callbacks.onStateChange?.(this.builderActive, this.toolMode);
  }

  toggleBuilder() {
    this.setBuilderActive(!this.builderActive);
    return this.builderActive;
  }

  setToolMode(mode) {
    if (mode === 'door' || mode === 'window') {
      this.toolMode = mode;
      this.callbacks.onStateChange?.(this.builderActive, this.toolMode);
    }
  }

  getExcludedObjects() {
    const out = [];
    for (const h of this.houses.values()) {
      if (h.shellPrim) out.push(h.shellPrim);
      if (h.glassPrim) out.push(h.glassPrim);
      if (h.doorPrim) out.push(h.doorPrim);
    }
    return out;
  }

  /**
   * Place an openable wooden door directly on the house wall in front of the player
   * and auto-generate the complete hollow interior (floor, walls, ceiling, roof cap)!
   */
  placeDoorInFrontOfPlayer(player) {
    if (!player) return null;
    if (player.scale > 2.0) {
      this.callbacks.onFeedback?.('📏 Shrink to 180 cm (human scale) to place a house door!');
      return null;
    }

    const cam = this.viewer.camera;
    const camPos = Cesium.Cartesian3.clone(cam.positionWC);
    const camDir = Cesium.Cartesian3.clone(cam.directionWC);
    const excl = [...player.avatar.getExcludedObjects(), ...this.getExcludedObjects()];

    // 1. Raycast forward onto the house wall (up to 16 m ahead), or fallback 2.2 m ahead of player!
    let targetPos = null;
    const hit = this.world.pickFromRay3D(camPos, camDir, excl);
    if (hit && hit.distance >= 0.7 && hit.distance <= 16.0) {
      targetPos = hit.position;
    } else {
      const pOrigin = Cesium.Cartesian3.fromRadians(player.lonRad, player.latRad, player.feetHeight + 1.0);
      targetPos = new Cesium.Cartesian3(
        pOrigin.x + player.forwardEcef.x * 2.2,
        pOrigin.y + player.forwardEcef.y * 2.2,
        pOrigin.z + player.forwardEcef.z * 2.2
      );
    }

    const carto = Cesium.Cartographic.fromCartesian(targetPos);
    if (!carto) return null;

    const latDeg = Cesium.Math.toDegrees(carto.latitude);
    const lonDeg = Cesium.Math.toDegrees(carto.longitude);

    // Compute horizontal heading from player -> door (so +Y_local goes straight INTO the house!)
    const pOrigin = Cesium.Cartesian3.fromRadians(player.lonRad, player.latRad, player.feetHeight);
    const enu = Cesium.Transforms.eastNorthUpToFixedFrame(pOrigin);
    const east = new Cesium.Cartesian3(enu[0], enu[1], enu[2]);
    const north = new Cesium.Cartesian3(enu[4], enu[5], enu[6]);
    const toWall = Cesium.Cartesian3.subtract(targetPos, pOrigin, new Cesium.Cartesian3());
    const dE = Cesium.Cartesian3.dot(toWall, east);
    const dN = Cesium.Cartesian3.dot(toWall, north);
    const headingRad = Math.hypot(dE, dN) > 0.2
      ? Math.atan2(dE, dN)
      : Math.atan2(
          Cesium.Cartesian3.dot(player.forwardEcef, east),
          Cesium.Cartesian3.dot(player.forwardEcef, north)
        );

    // Lock door threshold cleanly to the ground level where the player is standing!
    const floorH = player.feetHeight;

    const id = `house_${Date.now().toString(36)}_${Math.floor(Math.random() * 999)}`;
    const record = {
      id,
      lat: latDeg,
      lon: lonDeg,
      floorH,
      headingRad,
      widthM: 6.8,
      depthM: 6.4,
      heightM: 3.1,
      isOpen: false,
      windows: [],
    };

    const house = this._mountHouseRecord(record, true);
    this.selectedHouseId = house.id;
    this._savePersistedHouses();
    this.callbacks.onBroadcastHouse?.({ op: 'upsert', house: this._serializeHouse(house) });
    this.audio?.playToggle(true);
    this.callbacks.onFeedback?.(
      '🚪 Door & house interior generated! Press E to open the door, or click 🪟 Add Window to add see-through windows.'
    );
    return house;
  }

  /**
   * Add a REAL see-through glass window on the wall the player is currently facing
   * (works from BOTH inside the room looking out, AND outside on the street looking in!).
   */
  addWindowAtPlayerAim(player) {
    if (!player) return false;
    const house = this._findBestHouseForPlayer(player, 24);
    if (!house) {
      this.callbacks.onFeedback?.('🚪 Place a door on a house first, then add see-through windows to its walls!');
      return false;
    }

    const cam = this.viewer.camera;
    const localOrigin = this._worldToHouseLocal(house, cam.positionWC);
    // Transform camera direction into house-local space (pure rotation, w = 0)
    const dirPt = new Cesium.Cartesian3(
      cam.positionWC.x + cam.directionWC.x,
      cam.positionWC.y + cam.directionWC.y,
      cam.positionWC.z + cam.directionWC.z
    );
    const localNext = this._worldToHouseLocal(house, dirPt);
    const dx = localNext.x - localOrigin.x;
    const dy = localNext.y - localOrigin.y;

    const halfW = house.widthM * 0.5;
    const depth = house.depthM;

    // Intersect 2D camera ray with all 4 house walls to find the exact wall & u coordinate!
    const hits = [];
    const testWall = (wall, t, u, maxLen) => {
      if (t > 0.15 && t < 24 && u >= 0.85 && u <= maxLen - 0.85) {
        hits.push({ wall, t, u, maxLen });
      }
    };

    // Front wall: y = 0, u = x + halfW in [0, widthM]
    if (Math.abs(dy) > 1e-4) {
      const tF = (0 - localOrigin.y) / dy;
      const xF = localOrigin.x + dx * tF;
      testWall('front', tF, xF + halfW, house.widthM);

      // Back wall: y = depth, u = x + halfW in [0, widthM]
      const tB = (depth - localOrigin.y) / dy;
      const xB = localOrigin.x + dx * tB;
      testWall('back', tB, xB + halfW, house.widthM);
    }
    if (Math.abs(dx) > 1e-4) {
      // Left wall: x = -halfW, u = y in [0, depth]
      const tL = (-halfW - localOrigin.x) / dx;
      const yL = localOrigin.y + dy * tL;
      testWall('left', tL, yL, depth);

      // Right wall: x = +halfW, u = y in [0, depth]
      const tR = (halfW - localOrigin.x) / dx;
      const yR = localOrigin.y + dy * tR;
      testWall('right', tR, yR, depth);
    }

    hits.sort((a, b) => a.t - b.t);
    let chosen = hits[0] || null;

    // Fallback: if player is standing inside/beside the house looking slightly up/down, pick nearest wall
    if (!chosen) {
      const walls = [
        { wall: 'front', u: clamp(localOrigin.x + halfW, 1.1, house.widthM - 1.1), maxLen: house.widthM, d: Math.abs(localOrigin.y) },
        { wall: 'back', u: clamp(localOrigin.x + halfW, 1.1, house.widthM - 1.1), maxLen: house.widthM, d: Math.abs(depth - localOrigin.y) },
        { wall: 'left', u: clamp(localOrigin.y, 1.1, depth - 1.1), maxLen: depth, d: Math.abs(localOrigin.x + halfW) },
        { wall: 'right', u: clamp(localOrigin.y, 1.1, depth - 1.1), maxLen: depth, d: Math.abs(halfW - localOrigin.x) },
      ];
      walls.sort((a, b) => a.d - b.d);
      chosen = walls[0];
    }

    // Clamp cleanly away from corners & avoid overlapping doorway or existing windows
    let u = clamp(chosen.u, WIN_WIDTH * 0.5 + 0.35, chosen.maxLen - WIN_WIDTH * 0.5 - 0.35);

    if (chosen.wall === 'front') {
      const doorCenter = house.widthM * 0.5;
      if (Math.abs(u - doorCenter) < (DOOR_WIDTH + WIN_WIDTH) * 0.5 + 0.25) {
        // Shift cleanly to whichever side of the door has room!
        const leftSpot = doorCenter - (DOOR_WIDTH + WIN_WIDTH) * 0.5 - 0.35;
        const rightSpot = doorCenter + (DOOR_WIDTH + WIN_WIDTH) * 0.5 + 0.35;
        if (u <= doorCenter && leftSpot >= WIN_WIDTH * 0.5 + 0.25) u = leftSpot;
        else if (rightSpot <= house.widthM - WIN_WIDTH * 0.5 - 0.25) u = rightSpot;
        else if (leftSpot >= WIN_WIDTH * 0.5 + 0.25) u = leftSpot;
        else {
          this.callbacks.onFeedback?.('Not enough room next to the door on this wall — try a side or back wall!');
          return false;
        }
      }
    }

    // Check overlap with existing windows on the same wall
    const sameWall = (house.windows || []).filter((w) => w.wall === chosen.wall);
    for (const ex of sameWall) {
      if (Math.abs(ex.u - u) < (ex.width + WIN_WIDTH) * 0.5 + 0.22) {
        this.callbacks.onFeedback?.('A window is already placed right here — aim at another spot on the wall!');
        return false;
      }
    }

    house.windows.push({
      wall: chosen.wall,
      u,
      width: WIN_WIDTH,
      height: Math.min(WIN_HEIGHT, house.heightM - WIN_SILL - 0.35),
      sill: WIN_SILL,
    });

    this.selectedHouseId = house.id;
    this._rebuildHousePrimitives(house);
    this._savePersistedHouses();
    this.callbacks.onBroadcastHouse?.({ op: 'upsert', house: this._serializeHouse(house) });
    this.audio?.playToggle(true);
    this.callbacks.onFeedback?.(`🪟 Added see-through glass window on the ${chosen.wall} wall!`);
    return true;
  }

  /**
   * Adjust selected/nearby house size cleanly (Width/Depth +1.5m or -1.5m) or delete it!
   */
  adjustNearbyHouseSize(player, dW = 0, dD = 0) {
    const house = this._findBestHouseForPlayer(player, 24);
    if (!house) {
      this.callbacks.onFeedback?.('Stand near a house you built to resize it.');
      return false;
    }
    house.widthM = clamp(house.widthM + dW, 4.2, 16.0);
    house.depthM = clamp(house.depthM + dD, 4.2, 16.0);
    // Prune any windows that would extend past newly shrunk walls
    house.windows = house.windows.filter((w) => {
      const len = (w.wall === 'front' || w.wall === 'back') ? house.widthM : house.depthM;
      return w.u - w.width * 0.5 >= 0.25 && w.u + w.width * 0.5 <= len - 0.25;
    });
    this._rebuildHousePrimitives(house);
    this._clippingDirty = true;
    this._syncClippingPolygons();
    this._savePersistedHouses();
    this.callbacks.onBroadcastHouse?.({ op: 'upsert', house: this._serializeHouse(house) });
    this.audio?.playToggle(true);
    this.callbacks.onFeedback?.(`🏠 Room resized to ${house.widthM.toFixed(1)} m × ${house.depthM.toFixed(1)} m`);
    return true;
  }

  deleteNearbyHouse(player) {
    const house = this._findBestHouseForPlayer(player, 24);
    if (!house) {
      this.callbacks.onFeedback?.('No placed house found nearby to remove.');
      return false;
    }
    const id = house.id;
    this._destroyHouse(id);
    this._savePersistedHouses();
    this.callbacks.onBroadcastHouse?.({ op: 'delete', id });
    this.audio?.playToggle(false);
    this.callbacks.onFeedback?.('🗑 House door & interior removed.');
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
    if (data.op === 'upsert' && data.house && data.house.id) {
      this._mountHouseRecord(data.house, true);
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
    // Rotate ENU so +Y_local aligns with headingRad (clockwise from North = -headingRad around +Z)
    const rotZ = Cesium.Matrix3.fromRotationZ(-house.headingRad);
    const rot4 = Cesium.Matrix4.fromRotationTranslation(rotZ);
    const modelMatrix = Cesium.Matrix4.multiply(enu, rot4, new Cesium.Matrix4());
    const invModelMatrix = Cesium.Matrix4.inverseTransformation(modelMatrix, new Cesium.Matrix4());
    house.modelMatrix = modelMatrix;
    house.invModelMatrix = invModelMatrix;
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

  _mountHouseRecord(raw, syncClips = true) {
    const existing = this.houses.get(raw.id);
    const house = existing || {
      id: raw.id,
      shellPrim: null,
      glassPrim: null,
      doorPrim: null,
      doorAngle: raw.isOpen ? 1.78 : 0,
    };

    house.lat = Number(raw.lat);
    house.lon = Number(raw.lon);
    house.floorH = Number(raw.floorH) || 0;
    house.headingRad = Number(raw.headingRad) || 0;
    house.widthM = clamp(Number(raw.widthM) || 6.8, 4.0, 18.0);
    house.depthM = clamp(Number(raw.depthM) || 6.4, 4.0, 18.0);
    house.heightM = clamp(Number(raw.heightM) || 3.1, 2.4, 5.2);
    house.isOpen = Boolean(raw.isOpen);
    house.windows = Array.isArray(raw.windows) ? raw.windows.map((w) => ({ ...w })) : [];

    this._computeHouseMatrices(house);
    this.houses.set(house.id, house);
    this._rebuildHousePrimitives(house);

    if (syncClips) {
      this._clippingDirty = true;
      this._syncClippingPolygons();
    } else {
      this._clippingDirty = true;
    }
    return house;
  }

  _destroyHouse(id) {
    const h = this.houses.get(id);
    if (!h) return;
    this._removeHousePrimitives(h);
    this.houses.delete(id);
    if (this.selectedHouseId === id) this.selectedHouseId = null;
    if (this.nearbyDoor?.house?.id === id) this.nearbyDoor = null;
    this._clippingDirty = true;
    this._syncClippingPolygons();
  }

  _removeHousePrimitives(h) {
    const scene = this.viewer.scene;
    if (h.shellPrim && !h.shellPrim.isDestroyed()) scene.primitives.remove(h.shellPrim);
    if (h.glassPrim && !h.glassPrim.isDestroyed()) scene.primitives.remove(h.glassPrim);
    if (h.doorPrim && !h.doorPrim.isDestroyed()) scene.primitives.remove(h.doorPrim);
    h.shellPrim = null;
    h.glassPrim = null;
    h.doorPrim = null;
  }

  /**
   * Slice a wall cleanly around any number of physical openings (door + windows)
   * so there is ZERO Z-fighting and real physical see-through holes!
   */
  _emitSlicedWall(solidArr, glassArr, wallKind, house, openings) {
    const W = house.widthM;
    const D = house.depthM;
    const H = house.heightM;
    const halfW = W * 0.5;
    const len = (wallKind === 'front' || wallKind === 'back') ? W : D;

    const wallCol = '#e9e4da';    // Warm interior plaster
    const baseCol = '#5c4028';    // Dark oak baseboard
    const frameCol = '#3b2818';   // Rich walnut door/window frame
    const mullionCol = '#4b3624';

    const addWallBox = (u0, u1, z0, z1, thick, col, outShift = 0) => {
      const su = u1 - u0;
      const sz = z1 - z0;
      if (su < 0.02 || sz < 0.02) return;
      const cu = (u0 + u1) * 0.5;
      const cz = (z0 + z1) * 0.5;

      if (wallKind === 'front') {
        solidArr.push(makeBoxInst(su, thick, sz, cu - halfW, outShift, cz, col));
      } else if (wallKind === 'back') {
        solidArr.push(makeBoxInst(su, thick, sz, cu - halfW, D + outShift, cz, col));
      } else if (wallKind === 'left') {
        solidArr.push(makeBoxInst(thick, su, sz, -halfW + outShift, cu, cz, col));
      } else {
        solidArr.push(makeBoxInst(thick, su, sz, halfW + outShift, cu, cz, col));
      }
    };

    const addGlassPane = (u0, u1, z0, z1) => {
      const su = u1 - u0;
      const sz = z1 - z0;
      const cu = (u0 + u1) * 0.5;
      const cz = (z0 + z1) * 0.5;
      if (wallKind === 'front') {
        glassArr.push(makeBoxInst(su, 0.02, sz, cu - halfW, 0, cz, '#a5d8ff', 0.20));
      } else if (wallKind === 'back') {
        glassArr.push(makeBoxInst(su, 0.02, sz, cu - halfW, D, cz, '#a5d8ff', 0.20));
      } else if (wallKind === 'left') {
        glassArr.push(makeBoxInst(0.02, su, sz, -halfW, cu, cz, '#a5d8ff', 0.20));
      } else {
        glassArr.push(makeBoxInst(0.02, su, sz, halfW, cu, cz, '#a5d8ff', 0.20));
      }
    };

    const sorted = [...openings].sort((a, b) => a.u0 - b.u0);
    let cursor = 0;

    for (const op of sorted) {
      const u0 = clamp(op.u0, 0.05, len - 0.05);
      const u1 = clamp(op.u1, u0 + 0.1, len - 0.05);
      if (u0 > cursor + 0.01) {
        addWallBox(cursor, u0, 0, H, WALL_THICK, wallCol);
        addWallBox(cursor, u0, 0.04, 0.16, WALL_THICK + 0.03, baseCol);
      }
      // Wall below opening (for windows)
      if (op.z0 > 0.04) {
        addWallBox(u0, u1, 0, op.z0, WALL_THICK, wallCol);
        addWallBox(u0, u1, 0.04, 0.16, WALL_THICK + 0.03, baseCol);
      }
      // Transom / Header wall above opening
      if (op.z1 < H - 0.02) {
        addWallBox(u0, u1, op.z1, H, WALL_THICK, wallCol);
      }

      // Frame trim around doorway or see-through window
      const trimT = WALL_THICK + 0.05;
      addWallBox(u0 - 0.05, u0 + 0.04, op.z0, op.z1 + 0.05, trimT, frameCol); // Left jamb
      addWallBox(u1 - 0.04, u1 + 0.05, op.z0, op.z1 + 0.05, trimT, frameCol); // Right jamb
      addWallBox(u0 - 0.05, u1 + 0.05, op.z1 - 0.03, op.z1 + 0.06, trimT, frameCol); // Top header

      if (op.isWindow) {
        // Window sill + center cross mullions + real see-through translucent glass pane!
        addWallBox(u0 - 0.06, u1 + 0.06, op.z0 - 0.04, op.z0 + 0.04, trimT + 0.05, frameCol);
        const midU = (u0 + u1) * 0.5;
        const midZ = (op.z0 + op.z1) * 0.5;
        addWallBox(midU - 0.02, midU + 0.02, op.z0 + 0.03, op.z1 - 0.02, 0.05, mullionCol);
        addWallBox(u0 + 0.03, u1 - 0.03, midZ - 0.02, midZ + 0.02, 0.05, mullionCol);
        addGlassPane(u0 + 0.04, u1 - 0.04, op.z0 + 0.04, op.z1 - 0.03);
      }

      cursor = Math.max(cursor, u1);
    }

    if (cursor < len - 0.01) {
      addWallBox(cursor, len, 0, H, WALL_THICK, wallCol);
      addWallBox(cursor, len, 0.04, 0.16, WALL_THICK + 0.03, baseCol);
    }
  }

  _rebuildHousePrimitives(house) {
    this._removeHousePrimitives(house);

    const W = house.widthM;
    const D = house.depthM;
    const H = house.heightM;
    const halfW = W * 0.5;
    const solid = [];
    const glass = [];

    // 1. Warm Hardwood Oak Floor Slab + Door Threshold Sill
    solid.push(makeBoxInst(W + 0.24, D + 0.24, 0.10, 0, D * 0.5, -0.01, '#8c5e3c'));
    // Subtle decorative floor rug / plank border accent inside room
    solid.push(makeBoxInst(W - 0.45, D - 0.45, 0.02, 0, D * 0.5, 0.042, '#a3714a'));
    // Brass doorway threshold plate
    solid.push(makeBoxInst(DOOR_WIDTH + 0.12, 0.24, 0.03, 0, 0, 0.045, '#b48a3c'));

    // 2. Matte White Ceiling + Warm Glowing Ceiling Light Fixture + Exterior Roof Cap
    solid.push(makeBoxInst(W + 0.24, D + 0.24, 0.14, 0, D * 0.5, H + 0.07, '#f1f5f9'));
    solid.push(makeBoxInst(1.2, 0.85, 0.05, 0, D * 0.5, H - 0.02, '#fef9c3'));
    // Solid slate exterior roof cap on top so house looks neat from aerial/giant view
    solid.push(makeBoxInst(W + 0.46, D + 0.46, 0.16, 0, D * 0.5, H + 0.20, '#475569'));

    // 3. Collect Openings for Each of the 4 Walls
    const frontOps = [
      {
        u0: halfW - DOOR_WIDTH * 0.5,
        u1: halfW + DOOR_WIDTH * 0.5,
        z0: 0,
        z1: DOOR_HEIGHT,
        isWindow: false,
      },
    ];
    const backOps = [];
    const leftOps = [];
    const rightOps = [];

    for (const w of house.windows || []) {
      const op = {
        u0: w.u - (w.width || WIN_WIDTH) * 0.5,
        u1: w.u + (w.width || WIN_WIDTH) * 0.5,
        z0: w.sill || WIN_SILL,
        z1: Math.min(H - 0.18, (w.sill || WIN_SILL) + (w.height || WIN_HEIGHT)),
        isWindow: true,
      };
      if (w.wall === 'front') frontOps.push(op);
      else if (w.wall === 'back') backOps.push(op);
      else if (w.wall === 'left') leftOps.push(op);
      else if (w.wall === 'right') rightOps.push(op);
    }

    this._emitSlicedWall(solid, glass, 'front', house, frontOps);
    this._emitSlicedWall(solid, glass, 'back', house, backOps);
    this._emitSlicedWall(solid, glass, 'left', house, leftOps);
    this._emitSlicedWall(solid, glass, 'right', house, rightOps);

    house.shellPrim = this.viewer.scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: solid,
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

    if (glass.length > 0) {
      house.glassPrim = this.viewer.scene.primitives.add(
        new Cesium.Primitive({
          geometryInstances: glass,
          appearance: new Cesium.PerInstanceColorAppearance({
            translucent: true,
            closed: false,
            renderState: {
              depthTest: { enabled: true },
              depthMask: false,
            },
          }),
          modelMatrix: Cesium.Matrix4.clone(house.modelMatrix),
          shadows: Cesium.ShadowMode.DISABLED,
          allowPicking: false,
          asynchronous: false,
        })
      );
    }

    // 4. Independent Animated Hinged Wooden Door Leaf (local origin = LEFT hinge axis!)
    const dw = DOOR_WIDTH - 0.08;
    const dh = DOOR_HEIGHT - 0.05;
    const doorParts = [
      // Main rich walnut door slab
      makeBoxInst(dw, 0.065, dh, dw * 0.5, 0, dh * 0.5 + 0.04, '#6b3e21'),
      // Recessed decorative upper & lower panels (both front & back faces)
      makeBoxInst(dw * 0.70, 0.08, dh * 0.34, dw * 0.5, 0, dh * 0.72 + 0.04, '#563119'),
      makeBoxInst(dw * 0.70, 0.08, dh * 0.32, dw * 0.5, 0, dh * 0.28 + 0.04, '#563119'),
      // Golden brass lever handles (both inside & outside!)
      makeBoxInst(0.14, 0.14, 0.04, dw - 0.13, 0, 1.02, '#eab308'),
      makeBoxInst(0.05, 0.17, 0.11, dw - 0.08, 0, 1.02, '#ca8a04'),
      // Steel hinge pins along left edge
      makeBoxInst(0.04, 0.08, 0.12, 0.01, 0, 0.40, '#94a3b8'),
      makeBoxInst(0.04, 0.08, 0.12, 0.01, 0, 1.75, '#94a3b8'),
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

  _updateDoorMatrix(house) {
    if (!house.doorPrim) return;
    // Pivot smoothly around left door jamb (-DOOR_WIDTH/2 + 0.04, 0, 0) swinging INWARD (+Y_local)
    const hingeT = Cesium.Matrix4.fromTranslation(new Cesium.Cartesian3(-DOOR_WIDTH * 0.5 + 0.04, 0, 0));
    const rot = Cesium.Matrix4.fromRotationTranslation(Cesium.Matrix3.fromRotationZ(house.doorAngle));
    const localDoor = Cesium.Matrix4.multiply(hingeT, rot, new Cesium.Matrix4());
    Cesium.Matrix4.multiply(house.modelMatrix, localDoor, house.doorPrim.modelMatrix);
  }

  /**
   * Hollow out the real Google Photorealistic 3D Tiles inside every placed house footprint
   * using CesiumJS 1.128 native `ClippingPolygonCollection`!
   */
  _syncClippingPolygons() {
    const ts = this.world?.googleTileset;
    if (!ts || typeof Cesium.ClippingPolygon !== 'function' || typeof Cesium.ClippingPolygonCollection !== 'function') {
      return;
    }
    this._lastTilesetRef = ts;
    this._clippingDirty = false;

    const polygons = [];
    for (const h of this.houses.values()) {
      const halfW = h.widthM * 0.5 - 0.06;
      const yFront = -0.22; // Extends slightly past doorway facade so Google facade mesh opens cleanly!
      const yBack = h.depthM - 0.06;
      const corners = [
        this._houseLocalToWorld(h, -halfW, yFront, 0),
        this._houseLocalToWorld(h, halfW, yFront, 0),
        this._houseLocalToWorld(h, halfW, yBack, 0),
        this._houseLocalToWorld(h, -halfW, yBack, 0),
      ];
      try {
        polygons.push(new Cesium.ClippingPolygon({ positions: corners }));
      } catch {}
    }

    try {
      ts.clippingPolygons = new Cesium.ClippingPolygonCollection({
        polygons,
        enabled: polygons.length > 0,
      });
    } catch {}
  }

  /**
   * Called by WorldManager.sampleGroundHeight(): provides exact analytical walkable floor height
   * inside every generated house (and across its doorway threshold) so walking inside is 100% solid!
   */
  sampleFloorHeight(cartographic, currentFeetHeight = 0) {
    if (this.houses.size === 0 || !cartographic) return undefined;
    const latDeg = Cesium.Math.toDegrees(cartographic.latitude);
    const lonDeg = Cesium.Math.toDegrees(cartographic.longitude);

    for (const h of this.houses.values()) {
      if (Math.abs(latDeg - h.lat) > 0.0005 || Math.abs(lonDeg - h.lon) > 0.0008) continue;
      if (Number.isFinite(currentFeetHeight)) {
        if (currentFeetHeight < h.floorH - 1.8 || currentFeetHeight > h.floorH + h.heightM - 0.35) {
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
      const halfW = h.widthM * 0.5;
      // Inside room floor OR right across the doorway threshold!
      const inRoom = lx >= -halfW - 0.12 && lx <= halfW + 0.12 && ly >= -0.05 && ly <= h.depthM + 0.12;
      const inDoorway = Math.abs(lx) <= DOOR_WIDTH * 0.65 && ly >= -0.55 && ly <= 0.45;
      if (inRoom || inDoorway) {
        return h.floorH + 0.04;
      }
    }
    return undefined;
  }

  /**
   * Called by PlayerController._tryMoveWithWallSlide(): enforces solid collision on generated house
   * walls and CLOSED doors, while allowing smooth walkthrough whenever a door is OPEN!
   */
  isMoveBlocked(fromLatRad, fromLonRad, toLatRad, toLonRad, feetHeight) {
    if (this.houses.size === 0) return false;
    const tLat = Cesium.Math.toDegrees(toLatRad);
    const tLon = Cesium.Math.toDegrees(toLonRad);

    for (const h of this.houses.values()) {
      if (Math.abs(tLat - h.lat) > 0.0005 || Math.abs(tLon - h.lon) > 0.0008) continue;
      if (feetHeight < h.floorH - 0.8 || feetHeight > h.floorH + h.heightM - 0.2) continue;

      const p0 = Cesium.Cartesian3.fromRadians(fromLonRad, fromLatRad, h.floorH);
      const p1 = Cesium.Cartesian3.fromRadians(toLonRad, toLatRad, h.floorH);
      const a = this._worldToHouseLocal(h, p0);
      const b = this._worldToHouseLocal(h, p1);

      const halfW = h.widthM * 0.5;
      const D = h.depthM;
      const pad = 0.24;

      const crosses = (v0, v1, plane) => (v0 - plane) * (v1 - plane) <= 0 && (Math.abs(v0 - plane) > 1e-4 || Math.abs(v1 - plane) > 1e-4);

      // Front wall (y = 0): open doorway if |x| < DOOR_WIDTH/2 - 0.12 AND door is swung open!
      if (crosses(a.y, b.y, 0) && b.x >= -halfW - pad && b.x <= halfW + pad) {
        const doorOpenEnough = h.doorAngle > 0.72;
        const inDoorGap = Math.abs(b.x) < DOOR_WIDTH * 0.5 - 0.14 && Math.abs(a.x) < DOOR_WIDTH * 0.5 - 0.05;
        if (!(doorOpenEnough && inDoorGap)) return true;
      }
      // Back wall (y = D)
      if (crosses(a.y, b.y, D) && b.x >= -halfW - pad && b.x <= halfW + pad) return true;
      // Left wall (x = -halfW)
      if (crosses(a.x, b.x, -halfW) && b.y >= -pad && b.y <= D + pad) return true;
      // Right wall (x = +halfW)
      if (crosses(a.x, b.x, halfW) && b.y >= -pad && b.y <= D + pad) return true;
    }
    return false;
  }

  /**
   * Per-frame animation for swinging doors, clipping sync & nearby door interaction detection.
   */
  update(dt, player) {
    const safeDt = Math.min(dt, 0.05);

    // Sync clipping polygons once Google 3D Tileset finishes mounting
    if (this.houses.size > 0 && (this._clippingDirty || this.world?.googleTileset !== this._lastTilesetRef)) {
      this._syncClippingPolygons();
    }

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
      // Smooth spring-eased door swing animation (0° closed <-> 102° open!)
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
