/**
 * WalkTheWorld V2 — 100% Full-Acro FPV Drone Simulator + Glowing 4-Stage Sky Trail
 *
 *   - True Acro (Rate Mode — ZERO self-leveling!) 6-DOF quaternion physics
 *   - NO artificial horizon (aviohorizon) clutter — pure authentic FPV feed
 *   - Flies cleanly UNDER bridges, trees & overhangs (3D obstacle raycast, NEVER teleports to roof!)
 *   - Glowing 4-stage fading 3D trail behind your drone + live multiplayer broadcast!
 *   - Player stays visible in the world wearing FPV goggles & holding the radio controller!
 *   - Gamepad controller support (including D-pad Up/Down camera tilt!) + Mobile dual-thumb Acro sticks
 */

import * as THREE from 'three';
import { buildDroneMeshV2, DroneTrailV2 } from './multiplayer.js?v=6';

export class FpvDroneV2 {
  constructor(engine, player, audio = null, callbacks = {}) {
    this.engine = engine;
    this.player = player;
    this.audio = audio;
    this.callbacks = callbacks;

    this.active = false;
    this.camTiltDeg = 22; // Adjustable via Q/E or Controller D-pad Up/Down!
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.quat = new THREE.Quaternion();
    this.angVel = new THREE.Vector3(); // (pitchRate, yawRate, rollRate) in body frame
    this.throttle = 0.28;
    this.latDeg = 0;
    this.lonDeg = 0;
    this.altM = 0;

    this.mesh = buildDroneMeshV2('#38bdf8');
    this.mesh.visible = false;
    this.engine.scene.add(this.mesh);
    this.trail = new DroneTrailV2(this.engine.scene, '#38bdf8', 56);

    // Scratch vectors
    this._bodyUp = new THREE.Vector3();
    this._bodyFwd = new THREE.Vector3();
    this._dq = new THREE.Quaternion();
    this._euler = new THREE.Euler(0, 0, 0, 'YXZ');
    this._rayDir = new THREE.Vector3();
    this._camOffset = new THREE.Vector3();
    this._camQuat = new THREE.Quaternion();
    this._tiltQ = new THREE.Quaternion();

    // Mobile dual-thumb Acro stick values (-1..1)
    this.mobLeftX = 0;  // Yaw
    this.mobLeftY = 0;  // Throttle (-1..1 -> 0..1)
    this.mobRightX = 0; // Roll
    this.mobRightY = 0; // Pitch
    this._bindMobileAcroUi();
  }

  _bindMobileAcroUi() {
    this.elHud = document.getElementById('droneHud');
    this.elSpeed = document.getElementById('droneHudSpeed');
    this.elAlt = document.getElementById('droneHudAlt');
    this.elTilt = document.getElementById('droneHudTilt');
    this.elThrBar = document.getElementById('droneThrBar');
    this.btnExit = document.getElementById('btnExitDrone');
    this.btnTiltUp = document.getElementById('btnDroneTiltUp');
    this.btnTiltDown = document.getElementById('btnDroneTiltDown');
    this.elMobSticks = document.getElementById('droneMobSticks');

    this.btnExit?.addEventListener('click', () => this.stop());
    this.btnTiltUp?.addEventListener('click', () => this.adjustTilt(5));
    this.btnTiltDown?.addEventListener('click', () => this.adjustTilt(-5));

    const bindStick = (zoneId, knobId, onMove, springY = true) => {
      const zone = document.getElementById(zoneId);
      const knob = document.getElementById(knobId);
      if (!zone || !knob) return;
      let pid = null, ox = 0, oy = 0, maxR = 42;
      const update = (cx, cy) => {
        let dx = cx - ox, dy = cy - oy;
        const d = Math.hypot(dx, dy);
        if (d > maxR) { dx = (dx / d) * maxR; dy = (dy / d) * maxR; }
        knob.style.transform = `translate3d(${dx.toFixed(1)}px,${dy.toFixed(1)}px,0)`;
        onMove(dx / maxR, -dy / maxR);
      };
      zone.addEventListener('pointerdown', (e) => {
        if (!this.active || pid !== null) return;
        e.preventDefault(); e.stopPropagation();
        pid = e.pointerId;
        zone.setPointerCapture?.(e.pointerId);
        const r = zone.getBoundingClientRect();
        ox = r.left + r.width / 2;
        oy = r.top + r.height / 2;
        maxR = r.width * 0.36;
        update(e.clientX, e.clientY);
      });
      window.addEventListener('pointermove', (e) => {
        if (e.pointerId !== pid) return;
        e.preventDefault();
        update(e.clientX, e.clientY);
      }, { passive: false });
      const end = (e) => {
        if (e.pointerId !== pid) return;
        pid = null;
        if (springY) {
          knob.style.transform = 'translate3d(0,0,0)';
          onMove(0, 0);
        } else {
          // Left stick throttle holds gently at hover when released, yaw recenters
          knob.style.transform = 'translate3d(0,0,0)';
          onMove(0, -0.35);
        }
      };
      window.addEventListener('pointerup', end);
      window.addEventListener('pointercancel', end);
    };

    bindStick('droneStickLeft', 'droneKnobLeft', (x, y) => { this.mobLeftX = x; this.mobLeftY = y; }, false);
    bindStick('droneStickRight', 'droneKnobRight', (x, y) => { this.mobRightX = x; this.mobRightY = y; }, true);
  }

  adjustTilt(deltaDeg) {
    this.camTiltDeg = Math.max(-15, Math.min(60, Math.round(this.camTiltDeg + deltaDeg)));
    if (this.elTilt) this.elTilt.textContent = `${this.camTiltDeg}°`;
  }

  start(spawnLocalPos = null, showTouch = false) {
    if (this.active) return;
    this.active = true;
    const sinH = Math.sin(this.player.headingRad);
    const cosH = Math.cos(this.player.headingRad);
    if (spawnLocalPos) {
      this.pos.copy(spawnLocalPos);
      this.pos.y += 0.25;
    } else {
      this.pos.set(
        this.player.localPos.x + sinH * 1.4,
        this.player.localPos.y + 0.5,
        this.player.localPos.z - cosH * 1.4
      );
    }
    this.vel.set(0, 0, 0);
    this.angVel.set(0, 0, 0);
    this.throttle = 0.30;
    this._euler.set(0, -this.player.headingRad, 0, 'YXZ');
    this.quat.setFromEuler(this._euler);
    this.mesh.position.copy(this.pos);
    this.mesh.quaternion.copy(this.quat);
    this.mesh.visible = true;
    this.trail.clear();

    // Keep player VISIBLE wearing FPV goggles & holding radio controller!
    this.player.avatar.setFirstPersonMode(false);
    this.player.avatar.setVisible(true);
    this.player.avatar.setFpvPilotMode(true);

    this.elHud?.classList.remove('hidden');
    this.elMobSticks?.classList.toggle('hidden', !showTouch);
    if (this.elTilt) this.elTilt.textContent = `${this.camTiltDeg}°`;
    this.callbacks.onStateChange?.(true);
  }

  stop() {
    if (!this.active) return;
    this.active = false;
    this.mesh.visible = false;
    this.trail.clear();
    this.player.avatar.setFpvPilotMode(false);
    this.player.avatar.setFirstPersonMode(this.player.viewMode === '1p');
    this.elHud?.classList.add('hidden');
    this.elMobSticks?.classList.add('hidden');
    this.callbacks.onStateChange?.(false);
  }

  getNetworkState() {
    if (!this.active) return null;
    return {
      active: true,
      latDeg: this.latDeg,
      lonDeg: this.lonDeg,
      altM: this.altM,
      quat: [this.quat.x, this.quat.y, this.quat.z, this.quat.w],
    };
  }

  /**
   * Full 6-DOF Acro (Rate-Mode, ZERO stabilization) FPV Quadcopter Physics!
   */
  update(dt, keys, gamepadState = null, mouseDelta = null) {
    if (!this.active) return false;
    const safeDt = Math.min(dt, 0.04);

    // 1. Gather Acro controls (Keyboard + Gamepad Mode-2 + Mobile Dual-Thumb!)
    // Mode-2 standard FPV:
    //   Throttle: W/S (or Gamepad Left Stick Y, or Mobile Left Y)
    //   Yaw:      A/D (or Gamepad Left Stick X, or Mobile Left X)
    //   Pitch:    ArrowUp/ArrowDown or Mouse Y (or Gamepad Right Stick Y, or Mobile Right Y)
    //   Roll:     ArrowLeft/ArrowRight or Mouse X (or Gamepad Right Stick X, or Mobile Right X)
    let thrDelta = ((keys.has('KeyW') || keys.has('Space') ? 1 : 0) - (keys.has('KeyS') || keys.has('ShiftLeft') ? 1 : 0));
    let yawCmd = ((keys.has('KeyA') ? 1 : 0) - (keys.has('KeyD') ? 1 : 0)); // +Y CCW = left
    let pitchCmd = ((keys.has('ArrowDown') ? 1 : 0) - (keys.has('ArrowUp') ? 1 : 0));
    let rollCmd = ((keys.has('ArrowLeft') ? 1 : 0) - (keys.has('ArrowRight') ? 1 : 0));

    // Camera tilt via Q/E or Controller D-Pad Up/Down!
    if (keys.has('KeyE')) this.adjustTilt(45 * safeDt);
    if (keys.has('KeyQ')) this.adjustTilt(-45 * safeDt);
    if (gamepadState?.dpadUpPressed) this.adjustTilt(5);
    if (gamepadState?.dpadDownPressed) this.adjustTilt(-5);

    if (gamepadState?.connected) {
      // Direct absolute throttle on Left Stick Y (-1 bottom -> +1 top)
      this.throttle = THREE.MathUtils.clamp((gamepadState.leftY + 1) * 0.5, 0, 1);
      yawCmd -= gamepadState.leftX;
      pitchCmd -= gamepadState.rightY;
      rollCmd -= gamepadState.rightX;
    } else if (Math.abs(this.mobLeftY) > 0.01 || Math.abs(this.mobLeftX) > 0.01 || Math.abs(this.mobRightX) > 0.01 || Math.abs(this.mobRightY) > 0.01) {
      this.throttle = THREE.MathUtils.clamp((this.mobLeftY + 1) * 0.5, 0, 1);
      yawCmd -= this.mobLeftX;
      pitchCmd -= this.mobRightY;
      rollCmd -= this.mobRightX;
    } else {
      this.throttle = THREE.MathUtils.clamp(this.throttle + thrDelta * 0.95 * safeDt, 0, 1);
    }

    if (mouseDelta) {
      rollCmd -= THREE.MathUtils.clamp(mouseDelta.dx * 8, -1, 1);
      pitchCmd -= THREE.MathUtils.clamp(mouseDelta.dy * 8, -1, 1);
    }

    // Betaflight-style Acro Super-Rates (rad/s) — 100% manual attitude, ZERO auto-level!
    const expo = (v) => v * (0.45 + 0.55 * v * v);
    const maxPitchRoll = 5.4; // ~310 deg/s snappy freestyle flips & rolls
    const maxYaw = 4.2;
    this.angVel.set(
      expo(THREE.MathUtils.clamp(pitchCmd, -1, 1)) * maxPitchRoll,
      expo(THREE.MathUtils.clamp(yawCmd, -1, 1)) * maxYaw,
      expo(THREE.MathUtils.clamp(rollCmd, -1, 1)) * maxPitchRoll
    );

    // Integrate body-frame angular velocity into 6-DOF quaternion (ZERO gimbal lock!)
    const wx = this.angVel.x * safeDt;
    const wy = this.angVel.y * safeDt;
    const wz = this.angVel.z * safeDt;
    this._dq.set(wx * 0.5, wy * 0.5, wz * 0.5, 1).normalize();
    this.quat.multiply(this._dq).normalize();

    // Thrust along drone's local +Y axis (5" 6S freestyle quad: ~4.6:1 thrust-to-weight ratio!)
    this._bodyUp.set(0, 1, 0).applyQuaternion(this.quat);
    const maxThrustAccel = 45.0; // m/s^2
    const thrustAccel = Math.pow(this.throttle, 1.35) * maxThrustAccel;

    this.vel.addScaledVector(this._bodyUp, thrustAccel * safeDt);
    this.vel.y -= 9.81 * safeDt; // True gravity

    // Realistic quadratic aerodynamic drag
    const speed = this.vel.length();
    const dragFactor = Math.max(0, 1 - (0.28 + speed * 0.018) * safeDt);
    this.vel.multiplyScalar(dragFactor);

    // 3D Sphere-Cast Obstacle Collision (flies cleanly UNDER bridges, trees & overhangs — NEVER teleports to roof!)
    const stepLen = this.vel.length() * safeDt;
    if (stepLen > 0.002) {
      this._rayDir.copy(this.vel).normalize();
      const hit = this.engine.pickRay3D(this.pos, this._rayDir, stepLen + 0.28);
      if (hit && hit.distance < stepLen + 0.24) {
        // Gentle elastic bump off wall/underside/floor instead of teleporting above it!
        const n = hit.face?.normal ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize() : this._rayDir.clone().negate();
        const vn = this.vel.dot(n);
        if (vn < 0) this.vel.addScaledVector(n, -1.35 * vn);
        this.vel.multiplyScalar(0.55);
        this.pos.addScaledVector(n, 0.06);
      } else {
        this.pos.addScaledVector(this.vel, safeDt);
      }
    }

    // Update 3D mesh, spinning props & glowing 4-stage sky trail!
    this.mesh.position.copy(this.pos);
    this.mesh.quaternion.copy(this.quat);
    for (const prop of this.mesh.userData.props || []) {
      prop.rotation.z += safeDt * (18 + this.throttle * 60);
    }
    this.trail.pushLocalPoint(this.pos);

    const geo = this.engine.localToGeodetic(this.pos.x, this.pos.y, this.pos.z);
    this.latDeg = geo.latDeg;
    this.lonDeg = geo.lonDeg;
    this.altM = geo.height;

    // Keep pilot avatar visible on ground wearing FPV goggles + controller!
    this.player.avatar.update({
      position: this.player.localPos,
      headingRad: this.player.headingRad,
      scale: this.player.scale,
      isGrounded: true,
    });

    // Mount FPV camera right on the drone nose with adjustable camera uptilt (`camTiltDeg`)!
    this._camOffset.set(0, 0.045, -0.10).applyQuaternion(this.quat);
    this.engine.camera.position.copy(this.pos).add(this._camOffset);
    this._tiltQ.setFromAxisAngle(new THREE.Vector3(1, 0, 0), THREE.MathUtils.degToRad(this.camTiltDeg));
    this._camQuat.copy(this.quat).multiply(this._tiltQ);
    this.engine.camera.quaternion.copy(this._camQuat);

    // Update minimal OSD (speed, AGL altitude, camera tilt, throttle — NO aviohorizon!)
    if (this.elSpeed) this.elSpeed.textContent = `${Math.round(this.vel.length() * 3.6)} km/h`;
    if (this.elAlt) this.elAlt.textContent = `${Math.max(0, Math.round(this.pos.y - this.player.localPos.y))} m`;
    if (this.elThrBar) this.elThrBar.style.width = `${Math.round(this.throttle * 100)}%`;

    return true;
  }
}
