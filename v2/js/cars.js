/**
 * WalkTheWorld V2 — Drivable Rough Beat-Up Cars (Vector-Roadside Spawning + Clean Physics)
 *
 *   - Spawns STRICTLY next to real OpenFreeMap vector roads (offset onto curb/shoulder,
 *     NEVER in water, NEVER inside buildings, NEVER blocking mid-lane!)
 *   - Weathered, rough, beat-up old regular sedans/hatchbacks (rust patches, mismatched doors,
 *     dented bumpers, steelies — NOT sports cars!)
 *   - True forward-nose Ackermann driving physics (W strictly forward, S brake/reverse, A/D steer)
 *   - Low-height hub ground raycast so driving UNDER trees & bridges NEVER teleports you onto canopies!
 *   - Smooth enter/exit animation: your player slides into the driver seat and rides inside the car!
 */

import * as THREE from 'three';
import { haversineMeters } from './geo.js?v=3';

const BEATUP_PALETTES = [
  { body: '#6b7280', door: '#52525b', rust: '#7c2d12', hood: '#4b5563' }, // Faded grey beater
  { body: '#854d0e', door: '#713f12', rust: '#9a3412', hood: '#78716c' }, // Rusty ochre hatchback
  { body: '#3f6212', door: '#4d7c0f', rust: '#7c2d12', hood: '#365314' }, // Old olive estate
  { body: '#7f1d1d', door: '#6b7280', rust: '#92400e', hood: '#991b1b' }, // Peeling maroon w/ grey salvage door
  { body: '#1e3a5f', door: '#334155', rust: '#7c2d12', hood: '#1e293b' }, // Beat-up navy commuter
];

function buildBeatupCarMesh(palette) {
  const root = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: palette.body, roughness: 0.88, metalness: 0.14 });
  const doorMat = new THREE.MeshStandardMaterial({ color: palette.door, roughness: 0.90, metalness: 0.12 });
  const hoodMat = new THREE.MeshStandardMaterial({ color: palette.hood, roughness: 0.92, metalness: 0.10 });
  const rustMat = new THREE.MeshStandardMaterial({ color: palette.rust, roughness: 0.98, metalness: 0.04 });
  const bumperMat = new THREE.MeshStandardMaterial({ color: '#1f2937', roughness: 0.92, metalness: 0.15 });
  const glassMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.25, metalness: 0.4, transparent: true, opacity: 0.72 });
  const tireMat = new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.95, metalness: 0.04 });
  const rimMat = new THREE.MeshStandardMaterial({ color: '#52525b', roughness: 0.72, metalness: 0.45 });
  const headMat = new THREE.MeshBasicMaterial({ color: 0xfef3c7 });
  const tailMat = new THREE.MeshBasicMaterial({ color: 0xdc2626 });

  // Local orientation: -Z is FORWARD (matches Three.js avatar & headingRad convention!)
  // Chassis body (4.2m long, 1.72m wide)
  const lower = new THREE.Mesh(new THREE.BoxGeometry(1.70, 0.56, 4.15), bodyMat);
  lower.position.set(0, 0.62, 0);
  lower.castShadow = true;
  lower.receiveShadow = true;
  root.add(lower);

  // Mismatched salvage front-left door + dented hood
  const salvageDoor = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.50, 1.05), doorMat);
  salvageDoor.position.set(-0.85, 0.63, -0.22);
  root.add(salvageDoor);

  const hood = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.06, 1.25), hoodMat);
  hood.position.set(0, 0.91, -1.35);
  hood.rotation.x = 0.05;
  root.add(hood);

  // Rust patches on wheel arches & trunk
  for (const [rx, ry, rz, sx, sy, sz] of [
    [-0.86, 0.46, 1.15, 0.03, 0.22, 0.65],
    [ 0.86, 0.48, -1.05, 0.03, 0.18, 0.55],
    [ 0.25, 0.92, 1.55, 0.55, 0.03, 0.42],
  ]) {
    const patch = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), rustMat);
    patch.position.set(rx, ry, rz);
    root.add(patch);
  }

  // Boxy old cabin roof + glass windows (open visibility inside so seated driver is clearly visible!)
  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.08, 1.85), bodyMat);
  roof.position.set(0, 1.46, 0.18);
  roof.castShadow = true;
  root.add(roof);

  // 4 thin roof pillars
  for (const [px, pz, tilt] of [[-0.68, -0.68, -0.25], [0.68, -0.68, -0.25], [-0.68, 1.02, 0.18], [0.68, 1.02, 0.18]]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.62, 0.09), bodyMat);
    p.position.set(px, 1.18, pz);
    p.rotation.x = tilt;
    root.add(p);
  }

  // Windshield & rear glass
  const wind = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.56, 0.03), glassMat);
  wind.position.set(0, 1.18, -0.78);
  wind.rotation.x = -0.34;
  root.add(wind);
  const rearG = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.52, 0.03), glassMat);
  rearG.position.set(0, 1.18, 1.08);
  rearG.rotation.x = 0.26;
  root.add(rearG);

  // Slightly crooked plastic bumpers
  const frontB = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.22, 0.22), bumperMat);
  frontB.position.set(0, 0.36, -2.08);
  frontB.rotation.z = 0.025;
  const rearB = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.22, 0.22), bumperMat);
  rearB.position.set(0, 0.36, 2.08);
  rearB.rotation.z = -0.02;
  root.add(frontB, rearB);

  // Headlights (front = -Z) & Taillights (rear = +Z)
  for (const hx of [-0.62, 0.62]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.05), headMat);
    hl.position.set(hx, 0.68, -2.09);
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.05), tailMat);
    tl.position.set(hx, 0.68, 2.09);
    root.add(hl, tl);
  }

  // 4 Wheels (front pair steerable!)
  const wheels = [];
  const wheelGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.22, 14);
  wheelGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.23, 10);
  rimGeo.rotateZ(Math.PI / 2);

  for (const [wx, wz, isFront] of [[-0.86, -1.28, true], [0.86, -1.28, true], [-0.86, 1.28, false], [0.86, 1.28, false]]) {
    const pivot = new THREE.Group();
    pivot.position.set(wx, 0.32, wz);
    const spin = new THREE.Group();
    spin.add(new THREE.Mesh(wheelGeo, tireMat), new THREE.Mesh(rimGeo, rimMat));
    pivot.add(spin);
    root.add(pivot);
    wheels.push({ pivot, spin, isFront });
  }
  root.userData.wheels = wheels;
  return root;
}

export class CarSystemV2 {
  constructor(engine, mapData, player, audio = null) {
    this.engine = engine;
    this.mapData = mapData;
    this.player = player;
    this.audio = audio;

    this.cars = [];
    this.activeCar = null;
    this.enterAnim = null; // { startPos, t } smooth enter animation!
    this._lastSpawnLat = 999;
    this._lastSpawnLon = 999;
    this._tmpVec = new THREE.Vector3();
    this._camPos = new THREE.Vector3();
    this._camTarget = new THREE.Vector3();
  }

  isDriving() {
    return Boolean(this.activeCar);
  }

  _clearCars() {
    for (const c of this.cars) {
      if (c === this.activeCar) continue;
      this.engine.scene.remove(c.mesh);
    }
    this.cars = this.activeCar ? [this.activeCar] : [];
  }

  maybeSpawnRoadsideCars(latDeg, lonDeg) {
    // Wait until player has solid street-level ground lock & detailed tiles streamed so cars NEVER spawn floating!
    if (!this.mapData.bounds.ready || !this.engine.tilesReady || !this.player.hasGroundLock || !this.player.isGrounded || this.engine.tilesLoadedCount < 16 || this.player.scale > 2.2) return;
    const moved = haversineMeters(latDeg, lonDeg, this._lastSpawnLat, this._lastSpawnLon);
    if (moved < 95 && this.cars.length >= 3) return;

    const spots = this.mapData.findRoadsideCarSpots(latDeg, lonDeg, 220, 6);
    if (spots.length === 0) return;

    this._lastSpawnLat = latDeg;
    this._lastSpawnLon = lonDeg;
    this._clearCars();

    const nowMs = performance.now();
    for (let i = 0; i < spots.length; i++) {
      const sp = spots[i];
      const local = this.engine.geodeticToLocal(sp.lat, sp.lon, 0, new THREE.Vector3());
      const gY = this.engine.pickGroundLocalY(local.x, local.z, this.player.localPos.y + 30, 120);
      if (!Number.isFinite(gY) || Math.abs(gY - this.player.localPos.y) > 28) continue;

      const palette = BEATUP_PALETTES[i % BEATUP_PALETTES.length];
      const mesh = buildBeatupCarMesh(palette);
      mesh.position.set(local.x, gY, local.z);
      mesh.rotation.y = -sp.headingRad;
      this.engine.scene.add(mesh);

      this.cars.push({
        id: `car_${Date.now()}_${i}`,
        mesh,
        lat: sp.lat,
        lon: sp.lon,
        alt: gY,
        headingRad: sp.headingRad,
        speedMs: 0,
        steerRad: 0,
        pitchRad: 0,
        rollRad: 0,
        refineUntilMs: nowMs + 4000,
      });
    }
  }

  findNearbyCar(maxDistM = 6.5) {
    if (this.activeCar || this.player.scale > 1.8) return null;
    let best = null;
    let bestD = maxDistM;
    for (const c of this.cars) {
      const d = this.player.localPos.distanceTo(c.mesh.position);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    return best;
  }

  enterCar(car) {
    if (!car || this.activeCar) return false;
    this.activeCar = car;
    this.enterAnim = { startPos: this.player.localPos.clone(), t: 0 };
    this.player.isSwimming = false;
    this.player.flyMode = false;
    this.player.verticalVel = 0;
    this.audio?.playToggle(true);
    return true;
  }

  exitCar() {
    if (!this.activeCar) return false;
    const c = this.activeCar;
    // Step cleanly out onto the driver-side (left) of the car
    const leftX = -Math.cos(c.headingRad) * 1.9;
    const leftZ = -Math.sin(c.headingRad) * 1.9;
    this.player.localPos.set(c.mesh.position.x + leftX, c.mesh.position.y + 0.1, c.mesh.position.z + leftZ);
    this.player.verticalVel = 0;
    this.player.isGrounded = true;
    this.activeCar = null;
    this.enterAnim = null;
    this.audio?.playToggle(false);
    return true;
  }

  update(dt, input) {
    const safeDt = Math.min(dt, 0.05);
    if (!this.activeCar) {
      // Keep parked cars flush on street elevation & anchored accurately to floating origin!
      const nowMs = performance.now();
      for (const c of this.cars) {
        this.engine.geodeticToLocal(c.lat, c.lon, c.alt, this._tmpVec);
        if (nowMs < (c.refineUntilMs || 0)) {
          const gY = this.engine.pickGroundLocalY(this._tmpVec.x, this._tmpVec.z, this._tmpVec.y + 18, 90);
          if (Number.isFinite(gY) && Math.abs(gY - this.player.localPos.y) < 35) {
            c.alt = gY;
            this._tmpVec.y = gY;
          }
        }
        c.mesh.position.copy(this._tmpVec);
      }
      this.maybeSpawnRoadsideCars(this.player.latDeg, this.player.lonDeg);
      return false;
    }

    const car = this.activeCar;
    const throttle = input.forward || 0; // +1 = W (FORWARD!), -1 = S (BRAKE/REVERSE!)
    const steerIn = input.right || 0;    // +1 = D (RIGHT), -1 = A (LEFT)

    // Smooth Ackermann car acceleration, braking & drag (top speed ~115 km/h = 32 m/s, reverse ~18 km/h = -5 m/s)
    const maxFwd = 32.0;
    const maxRev = -6.0;
    if (throttle > 0.05) {
      const accel = car.speedMs < 0 ? 26.0 : 12.5;
      car.speedMs = Math.min(maxFwd, car.speedMs + throttle * accel * safeDt);
    } else if (throttle < -0.05) {
      const brake = car.speedMs > 0.5 ? 24.0 : 7.5;
      car.speedMs = Math.max(maxRev, car.speedMs + throttle * brake * safeDt);
    } else {
      // Natural rolling resistance
      car.speedMs *= Math.pow(0.28, safeDt);
      if (Math.abs(car.speedMs) < 0.08) car.speedMs = 0;
    }

    // Steering angle (progressively tightened at high speed for stable handling)
    const speedFactor = 1 / (1 + Math.abs(car.speedMs) * 0.045);
    const targetSteer = steerIn * 0.52 * speedFactor;
    car.steerRad = THREE.MathUtils.lerp(car.steerRad, targetSteer, Math.min(1, safeDt * 10));

    // Bicycle model yaw rate: headingRad increases clockwise (North 0 -> East +90)
    // When moving forward (speedMs > 0) and steering RIGHT (steerRad > 0), headingRad INCREASES!
    const wheelBase = 2.56;
    if (Math.abs(car.speedMs) > 0.05) {
      const yawRate = (car.speedMs / wheelBase) * Math.tan(car.steerRad);
      car.headingRad += yawRate * safeDt;
    }

    // Advance car forward along its exact nose direction (+X = sin(h), -Z = cos(h))
    const sinH = Math.sin(car.headingRad);
    const cosH = Math.cos(car.headingRad);
    const dx = sinH * car.speedMs * safeDt;
    const dz = -cosH * car.speedMs * safeDt;
    const nextX = car.mesh.position.x + dx;
    const nextZ = car.mesh.position.z + dz;

    // Prevent driving into deep water!
    const nextGeo = this.engine.localToGeodetic(nextX, car.mesh.position.y, nextZ);
    const nextSf = this.mapData.sampleSurface(nextGeo.latDeg, nextGeo.lonDeg);
    if (nextSf.isWater && !nextSf.isRoad) {
      car.speedMs *= -0.25;
    } else {
      car.mesh.position.x = nextX;
      car.mesh.position.z = nextZ;
    }

    // CRITICAL: Low-clearance ground raycast right under wheel hubs (+1.35 m max!)
    // so driving UNDER trees, branches & bridges NEVER teleports the car onto the canopy/roof!
    const probeTop = car.mesh.position.y + 1.35;
    const gY = this.engine.pickGroundLocalY(car.mesh.position.x, car.mesh.position.z, probeTop, 6.5);
    if (Number.isFinite(gY) && Math.abs(gY - car.mesh.position.y) < 1.8) {
      car.mesh.position.y = THREE.MathUtils.lerp(car.mesh.position.y, gY, Math.min(1, safeDt * 18));
    }

    // Re-anchor floating origin smoothly if driving > 450 m from origin!
    if (Math.hypot(car.mesh.position.x, car.mesh.position.z) > 450) {
      const geoNow = this.engine.localToGeodetic(car.mesh.position.x, car.mesh.position.y, car.mesh.position.z);
      this.engine.recenterOrigin(geoNow.latDeg, geoNow.lonDeg, 0);
      car.mesh.position.set(0, geoNow.height, 0);
    }

    const curGeo = this.engine.localToGeodetic(car.mesh.position.x, car.mesh.position.y, car.mesh.position.z);
    car.lat = curGeo.latDeg;
    car.lon = curGeo.lonDeg;
    car.alt = curGeo.height;

    // Suspension pitch & cornering roll
    const targetRoll = -car.steerRad * Math.min(1, Math.abs(car.speedMs) / 16) * 0.12;
    const targetPitch = -throttle * 0.035;
    car.rollRad = THREE.MathUtils.lerp(car.rollRad, targetRoll, Math.min(1, safeDt * 8));
    car.pitchRad = THREE.MathUtils.lerp(car.pitchRad, targetPitch, Math.min(1, safeDt * 8));
    car.mesh.rotation.set(car.pitchRad, -car.headingRad, car.rollRad);

    // Spin & steer 4 wheels!
    for (const w of car.mesh.userData.wheels || []) {
      if (w.isFront) w.pivot.rotation.y = -car.steerRad;
      w.spin.rotation.x -= (car.speedMs * safeDt) / 0.32;
    }

    // Seat player inside driver seat (with smooth enter slide animation!)
    const seatLocalX = car.mesh.position.x - cosH * 0.36 + sinH * 0.05;
    const seatLocalZ = car.mesh.position.z - sinH * 0.36 - cosH * 0.05;
    const seatLocalY = car.mesh.position.y + 0.34;
    if (this.enterAnim) {
      this.enterAnim.t = Math.min(1, this.enterAnim.t + safeDt / 0.42);
      const u = this.enterAnim.t;
      const ease = u * u * (3 - 2 * u);
      this.player.localPos.set(
        THREE.MathUtils.lerp(this.enterAnim.startPos.x, seatLocalX, ease),
        THREE.MathUtils.lerp(this.enterAnim.startPos.y, seatLocalY, ease) + Math.sin(u * Math.PI) * 0.28,
        THREE.MathUtils.lerp(this.enterAnim.startPos.z, seatLocalZ, ease)
      );
      if (u >= 1) this.enterAnim = null;
    } else {
      this.player.localPos.set(seatLocalX, seatLocalY, seatLocalZ);
    }

    this.player.latDeg = car.lat;
    this.player.lonDeg = car.lon;
    this.player.elevationM = car.alt;
    this.player.headingRad = car.headingRad;
    this.player.currentSpeedMs = Math.abs(car.speedMs);
    this.player.currentSurface = this.mapData.sampleSurface(car.lat, car.lon);
    this.player.avatar.update({
      position: this.player.localPos,
      headingRad: car.headingRad,
      scale: 1.0,
      seated: true,
    });

    // Smooth chase camera right behind the car (1P dashboard view when V toggled!)
    if (this.player.viewMode === '1p') {
      this._camPos.set(seatLocalX + sinH * 0.12, car.mesh.position.y + 1.24, seatLocalZ - cosH * 0.12);
      this._camTarget.set(this._camPos.x + sinH * 20, this._camPos.y - 0.5, this._camPos.z - cosH * 20);
    } else {
      const dist = 6.2;
      this._camPos.set(car.mesh.position.x - sinH * dist, car.mesh.position.y + 2.65, car.mesh.position.z + cosH * dist);
      this._camTarget.set(car.mesh.position.x + sinH * 3.0, car.mesh.position.y + 1.15, car.mesh.position.z - cosH * 3.0);
    }
    this.engine.camera.position.lerp(this._camPos, Math.min(1, safeDt * 12));
    this.engine.camera.up.set(0, 1, 0);
    this.engine.camera.lookAt(this._camTarget);
    return true;
  }
}
