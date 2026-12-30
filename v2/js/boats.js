/**
 * WalkTheWorld V2 — Drivable 100 km/h Soviet "Progress-2" Powerboats
 *
 *   - Vintage worn Soviet Progress-2 riveted aluminum powerboat 3D PBR model
 *   - Spawns STRICTLY next to real shorelines IN WATER (never on dry land, never deep ocean!)
 *   - Top speed 100 km/h (27.78 m/s) with realistic planing bow-lift, banking turns & wave ride
 *   - Cannot drive onto dry land; passes CLEANLY UNDER BRIDGES without ever stopping!
 */

import * as THREE from 'three';
import { haversineMeters } from './geo.js?v=3';

function buildProgress2BoatMesh() {
  const root = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({ color: '#8fa3b0', roughness: 0.72, metalness: 0.42 }); // Weathered riveted aluminum
  const deckMat = new THREE.MeshStandardMaterial({ color: '#5b7282', roughness: 0.78, metalness: 0.35 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: '#b91c1c', roughness: 0.80, metalness: 0.15 }); // Worn Soviet red hull stripe
  const woodMat = new THREE.MeshStandardMaterial({ color: '#92400e', roughness: 0.85, metalness: 0.05 });
  const motorMat = new THREE.MeshStandardMaterial({ color: '#1e3a5f', roughness: 0.55, metalness: 0.45 });
  const glassMat = new THREE.MeshStandardMaterial({ color: '#bae6fd', roughness: 0.2, metalness: 0.3, transparent: true, opacity: 0.55 });
  const railMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.4, metalness: 0.7 });

  // Local orientation: -Z is BOW (FORWARD!), +Z is STERN (outboard motor)
  // Main aluminum hull (4.65m long, 1.72m wide)
  const hull = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.52, 3.35), hullMat);
  hull.position.set(0, 0.24, 0.45);
  hull.castShadow = true;
  root.add(hull);

  // Tapered pointed Progress-2 bow (-Z)
  const bowGeo = new THREE.ConeGeometry(1.16, 1.65, 4);
  bowGeo.rotateY(Math.PI / 4);
  bowGeo.rotateX(-Math.PI / 2);
  const bow = new THREE.Mesh(bowGeo, hullMat);
  bow.scale.set(1.0, 0.34, 1.0);
  bow.position.set(0, 0.26, -1.95);
  root.add(bow);

  // Foredeck & faded red Soviet hull trim stripe
  const foredeck = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.08, 1.35), deckMat);
  foredeck.position.set(0, 0.52, -1.05);
  root.add(foredeck);
  for (const sx of [-0.84, 0.84]) {
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.11, 3.30), stripeMat);
    stripe.position.set(sx, 0.38, 0.42);
    root.add(stripe);
  }

  // Open cockpit floor + side gunwales + wooden bench seats
  const floor = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.06, 2.35), woodMat);
  floor.position.set(0, 0.16, 0.85);
  root.add(floor);
  for (const sx of [-0.79, 0.79]) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.34, 2.45), hullMat);
    wall.position.set(sx, 0.62, 0.85);
    root.add(wall);
  }
  const benchFront = new THREE.Mesh(new THREE.BoxGeometry(1.46, 0.08, 0.42), woodMat);
  benchFront.position.set(0, 0.42, 0.35);
  const benchRear = new THREE.Mesh(new THREE.BoxGeometry(1.46, 0.08, 0.42), woodMat);
  benchRear.position.set(0, 0.42, 1.48);
  root.add(benchFront, benchRear);

  // Classic Progress-2 wrap-around split windshield & chrome frame
  const ws = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.44, 0.04), glassMat);
  ws.position.set(0, 0.74, -0.35);
  ws.rotation.x = -0.38;
  const wsFrame = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.04, 0.06), railMat);
  wsFrame.position.set(0, 0.94, -0.26);
  root.add(ws, wsFrame);

  // Rear Vikhr-30 Soviet Outboard Motor (+Z stern)
  const motorPivot = new THREE.Group();
  motorPivot.position.set(0, 0.54, 2.22);
  const cowl = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.46, 0.44), motorMat);
  cowl.position.set(0, 0.18, 0.08);
  const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.62, 0.16), hullMat);
  shaft.position.set(0, -0.26, 0.05);
  motorPivot.add(cowl, shaft);
  root.add(motorPivot);
  root.userData.motorPivot = motorPivot;

  // White foaming wake trail planes behind stern
  const wakeMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.0, side: THREE.DoubleSide, depthWrite: false });
  const wake = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 5.5), wakeMat);
  wake.rotation.x = -Math.PI / 2;
  wake.position.set(0, 0.08, 4.9);
  root.add(wake);
  root.userData.wakeMat = wakeMat;

  return root;
}

export class BoatSystemV2 {
  constructor(engine, mapData, water, player, audio = null) {
    this.engine = engine;
    this.mapData = mapData;
    this.water = water;
    this.player = player;
    this.audio = audio;

    this.boats = [];
    this.activeBoat = null;
    this._lastSpawnLat = 999;
    this._lastSpawnLon = 999;
    this._tmpVec = new THREE.Vector3();
    this._camPos = new THREE.Vector3();
    this._camTarget = new THREE.Vector3();
    this._waveClock = 0;
  }

  isBoating() {
    return Boolean(this.activeBoat);
  }

  _clearBoats() {
    for (const b of this.boats) {
      if (b === this.activeBoat) continue;
      this.engine.scene.remove(b.mesh);
    }
    this.boats = this.activeBoat ? [this.activeBoat] : [];
  }

  maybeSpawnShorelineBoats(latDeg, lonDeg) {
    if (!this.mapData.bounds.ready || !this.engine.tilesReady || this.player.scale > 3.0) return;
    const moved = haversineMeters(latDeg, lonDeg, this._lastSpawnLat, this._lastSpawnLon);
    if (moved < 120 && this.boats.length >= 2) return;

    const spots = this.mapData.findShorelineBoatSpots(latDeg, lonDeg, 420, 4);
    if (spots.length === 0) return;

    this._lastSpawnLat = latDeg;
    this._lastSpawnLon = lonDeg;
    this._clearBoats();

    for (let i = 0; i < spots.length; i++) {
      const sp = spots[i];
      const local = this.engine.geodeticToLocal(sp.lat, sp.lon, 0, new THREE.Vector3());
      let waterY = this.water?.hasWaterLevel ? this.water.localWaterY : undefined;
      if (!Number.isFinite(waterY)) {
        const probe = this.engine.pickGroundLocalY(local.x, local.z, this.player.localPos.y + 60, 160);
        waterY = Number.isFinite(probe) ? probe + 0.12 : this.player.localPos.y;
      }

      const mesh = buildProgress2BoatMesh();
      mesh.position.set(local.x, waterY, local.z);
      mesh.rotation.y = -sp.headingRad;
      this.engine.scene.add(mesh);

      this.boats.push({
        id: `boat_${Date.now()}_${i}`,
        mesh,
        lat: sp.lat,
        lon: sp.lon,
        waterY,
        headingRad: sp.headingRad,
        speedMs: 0,
        steerRad: 0,
        rollRad: 0,
      });
    }
  }

  findNearbyBoat(maxDistM = 9.0) {
    if (this.activeBoat || this.player.scale > 2.0) return null;
    let best = null;
    let bestD = maxDistM;
    for (const b of this.boats) {
      const d = this.player.localPos.distanceTo(b.mesh.position);
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    return best;
  }

  enterBoat(boat) {
    if (!boat || this.activeBoat) return false;
    this.activeBoat = boat;
    this.player.isSwimming = false;
    this.player.flyMode = false;
    this.player.verticalVel = 0;
    this.audio?.playSplash();
    return true;
  }

  exitBoat() {
    if (!this.activeBoat) return false;
    const b = this.activeBoat;
    this.player.localPos.set(b.mesh.position.x, b.mesh.position.y + 0.85, b.mesh.position.z);
    this.player.verticalVel = 2.0;
    this.activeBoat = null;
    this.audio?.playSplash();
    return true;
  }

  /**
   * Check whether a lat/lon point is navigable water (INCLUDING water directly underneath a bridge!).
   */
  _isNavigableWater(latDeg, lonDeg) {
    const sf = this.mapData.sampleSurface(latDeg, lonDeg);
    if (!sf.ready) return true;
    // IMPORTANT: `waterStrength > 0.35` stays TRUE even under bridges where `isRoad` is also true!
    // That lets boats pass CLEANLY UNDER BRIDGES without ever stopping!
    return sf.waterStrength > 0.35;
  }

  update(dt, input) {
    const safeDt = Math.min(dt, 0.05);
    this._waveClock += safeDt;

    if (!this.activeBoat) {
      for (const b of this.boats) {
        this.engine.geodeticToLocal(b.lat, b.lon, b.waterY, this._tmpVec);
        const bob = Math.sin(this._waveClock * 2.2 + b.lat * 400) * 0.08;
        b.mesh.position.set(this._tmpVec.x, this._tmpVec.y + bob, this._tmpVec.z);
        b.mesh.rotation.z = Math.sin(this._waveClock * 1.7 + b.lon * 400) * 0.04;
      }
      this.maybeSpawnShorelineBoats(this.player.latDeg, this.player.lonDeg);
      return false;
    }

    const boat = this.activeBoat;
    const throttle = input.forward || 0;
    const steerIn = input.right || 0;

    // 100 km/h top speed = 27.78 m/s!
    const maxSpeedMs = 100 / 3.6;
    const maxRevMs = -6.5;
    if (throttle > 0.05) {
      boat.speedMs = Math.min(maxSpeedMs, boat.speedMs + throttle * 11.5 * safeDt);
    } else if (throttle < -0.05) {
      boat.speedMs = Math.max(maxRevMs, boat.speedMs + throttle * 13.5 * safeDt);
    } else {
      // Water hydrodynamic drag
      boat.speedMs *= Math.pow(0.45, safeDt);
      if (Math.abs(boat.speedMs) < 0.05) boat.speedMs = 0;
    }

    boat.steerRad = THREE.MathUtils.lerp(boat.steerRad, steerIn * 0.65, Math.min(1, safeDt * 7));
    const turnRate = boat.steerRad * (0.45 + Math.min(1, Math.abs(boat.speedMs) / 14) * 1.15) * (boat.speedMs < -0.2 ? -1 : 1);
    boat.headingRad += turnRate * safeDt;

    const sinH = Math.sin(boat.headingRad);
    const cosH = Math.cos(boat.headingRad);
    const nextX = boat.mesh.position.x + sinH * boat.speedMs * safeDt;
    const nextZ = boat.mesh.position.z - cosH * boat.speedMs * safeDt;

    // Strictly prevent driving onto dry land — while allowing full passage UNDER BRIDGES!
    const bowX = nextX + sinH * 2.2;
    const bowZ = nextZ - cosH * 2.2;
    const bowGeo = this.engine.localToGeodetic(bowX, boat.waterY, bowZ);
    if (this._isNavigableWater(bowGeo.latDeg, bowGeo.lonDeg)) {
      boat.mesh.position.x = nextX;
      boat.mesh.position.z = nextZ;
    } else {
      // Gently bounce off shoreline without beaching on dry land
      boat.speedMs *= -0.18;
    }

    // Re-anchor floating origin smoothly if boating > 450 m!
    if (Math.hypot(boat.mesh.position.x, boat.mesh.position.z) > 450) {
      const geoNow = this.engine.localToGeodetic(boat.mesh.position.x, boat.waterY, boat.mesh.position.z);
      this.engine.recenterOrigin(geoNow.latDeg, geoNow.lonDeg, 0);
      boat.mesh.position.set(0, boat.waterY, 0);
    }

    const curGeo = this.engine.localToGeodetic(boat.mesh.position.x, boat.waterY, boat.mesh.position.z);
    boat.lat = curGeo.latDeg;
    boat.lon = curGeo.lonDeg;

    // Ride waves smoothly at WaterSystem elevation (never collides with overhead bridge decks!)
    const targetWaterY = this.water?.hasWaterLevel ? this.water.localWaterY : boat.waterY;
    boat.waterY = THREE.MathUtils.lerp(boat.waterY, targetWaterY, Math.min(1, safeDt * 4));
    const speedRatio = Math.min(1, Math.abs(boat.speedMs) / maxSpeedMs);
    const waveBob = Math.sin(this._waveClock * (2.5 + speedRatio * 5.0)) * (0.06 + speedRatio * 0.08);
    boat.mesh.position.y = boat.waterY + waveBob;

    // Planing bow lift + banking turn roll + outboard motor swivel + white wake!
    const bowLift = speedRatio * 0.14;
    const targetRoll = -boat.steerRad * speedRatio * 0.24;
    boat.rollRad = THREE.MathUtils.lerp(boat.rollRad, targetRoll, Math.min(1, safeDt * 6));
    boat.mesh.rotation.set(bowLift, -boat.headingRad, boat.rollRad);
    if (boat.mesh.userData.motorPivot) {
      boat.mesh.userData.motorPivot.rotation.y = boat.steerRad * 0.6;
    }
    if (boat.mesh.userData.wakeMat) {
      boat.mesh.userData.wakeMat.opacity = speedRatio * 0.52;
    }

    // Seat player inside the Progress-2 cockpit!
    this.player.localPos.set(
      boat.mesh.position.x - sinH * 0.35,
      boat.mesh.position.y + 0.36,
      boat.mesh.position.z + cosH * 0.35
    );
    this.player.latDeg = boat.lat;
    this.player.lonDeg = boat.lon;
    this.player.elevationM = boat.waterY;
    this.player.headingRad = boat.headingRad;
    this.player.currentSpeedMs = Math.abs(boat.speedMs);
    this.player.currentSurface = this.mapData.sampleSurface(boat.lat, boat.lon);
    this.player.avatar.update({
      position: this.player.localPos,
      headingRad: boat.headingRad,
      scale: 1.0,
      seated: true,
    });

    // Chase camera (keeps low enough to stay smoothly under bridges!)
    if (this.player.viewMode === '1p') {
      this._camPos.set(this.player.localPos.x, boat.mesh.position.y + 1.38, this.player.localPos.z);
      this._camTarget.set(this._camPos.x + sinH * 25, this._camPos.y - 0.3, this._camPos.z - cosH * 25);
    } else {
      const dist = 7.4;
      this._camPos.set(boat.mesh.position.x - sinH * dist, boat.mesh.position.y + 2.45, boat.mesh.position.z + cosH * dist);
      this._camTarget.set(boat.mesh.position.x + sinH * 4.0, boat.mesh.position.y + 1.0, boat.mesh.position.z - cosH * 4.0);
    }
    this.engine.camera.position.lerp(this._camPos, Math.min(1, safeDt * 10));
    this.engine.camera.up.set(0, 1, 0);
    this.engine.camera.lookAt(this._camTarget);
    return true;
  }
}
