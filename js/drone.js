/**
 * WalkTheWorld — Realistic 5-Inch Freestyle / Racing FPV Quadcopter Simulator
 *
 * True 6-DOF Rigid-Body Quadcopter Physics + Gamepad/FPV Radio Controller Support:
 *   - Singularity-free 3D Quaternion attitude (full Powerloops, Split-S, Barrel Rolls, Inverted dives!)
 *   - Two authentic Betaflight-inspired flight modes:
 *       * ANGLE (Stabilized): self-levels up to ±52° tilt with smooth hover assist — super easy on phone/KB
 *       * ACRO  (Freestyle):  uncapped 3D angular rates with Betaflight RC Expo/SuperRate + Air Mode!
 *   - Realistic 5-inch 6S quadcopter thrust-to-weight (~5.5:1 TWR, > 155 km/h sprints), quadratic drag,
 *     propwash oscillation on steep descents, adjustable FPV camera uptilt (0°..45°), and 3D Tiles collision
 *   - HTML5 Gamepad API support for real FPV Radios (RadioMaster, TBS Tango 2, BetaFPV, FrSky USB HID)
 *     AND standard Xbox / PlayStation controllers (Mode 2 sticks + mode/cam/reset buttons!)
 *   - Sculpted 3D carbon-fiber 5-inch quadcopter model with spinning prop discs for 3P Chase / LOS view
 */

const Cesium = window.Cesium;

// Betaflight-style RC Rate curve: silky smooth around center, snappy flips at full stick!
function applyBetaflightRates(stick, maxDegPerSec = 660, expo = 0.42) {
  const s = Cesium.Math.clamp(stick, -1, 1);
  const absS = Math.abs(s);
  const curved = s * (1 - expo) + (s * absS * absS) * expo;
  return Cesium.Math.toRadians(curved * maxDegPerSec);
}

function makeDroneBox(sx, sy, sz, tx, ty, tz, colorCss, rotX = 0, rotY = 0, rotZ = 0) {
  let m = Cesium.Matrix4.fromTranslation(new Cesium.Cartesian3(tx, ty, tz));
  if (rotX !== 0 || rotY !== 0 || rotZ !== 0) {
    let r = Cesium.Matrix3.IDENTITY;
    if (rotZ !== 0) r = Cesium.Matrix3.fromRotationZ(rotZ);
    if (rotX !== 0) {
      const rx = Cesium.Matrix3.fromRotationX(rotX);
      r = rotZ !== 0 ? Cesium.Matrix3.multiply(r, rx, new Cesium.Matrix3()) : rx;
    }
    if (rotY !== 0) {
      const ry = Cesium.Matrix3.fromRotationY(rotY);
      r = Cesium.Matrix3.multiply(r, ry, new Cesium.Matrix3());
    }
    m = Cesium.Matrix4.multiply(m, Cesium.Matrix4.fromRotationTranslation(r), new Cesium.Matrix4());
  }
  return new Cesium.GeometryInstance({
    geometry: Cesium.BoxGeometry.fromDimensions({
      dimensions: new Cesium.Cartesian3(sx, sy, sz),
      vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
    }),
    modelMatrix: m,
    attributes: {
      color: Cesium.ColorGeometryInstanceAttribute.fromColor(
        Cesium.Color.fromCssColorString(colorCss)
      ),
    },
  });
}

function makeDroneCyl(len, rTop, rBot, tx, ty, tz, colorCss) {
  return new Cesium.GeometryInstance({
    geometry: new Cesium.CylinderGeometry({
      length: len,
      topRadius: rTop,
      bottomRadius: rBot,
      slices: 16,
      vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
    }),
    modelMatrix: Cesium.Matrix4.fromTranslation(new Cesium.Cartesian3(tx, ty, tz)),
    attributes: {
      color: Cesium.ColorGeometryInstanceAttribute.fromColor(
        Cesium.Color.fromCssColorString(colorCss)
      ),
    },
  });
}

/**
 * Shared 3D 5-inch carbon-fiber FPV quadcopter primitive builder (used for BOTH local & remote players' drones!).
 */
export function createQuadcopterPrimitives(viewer, accentColorHex = '#eab308', scaleMult = 1.0) {
  const s = scaleMult;
  const carbon = '#181c22';
  const alumRed = '#dc2626';
  const lipo = accentColorHex || '#eab308';
  const lens = '#0ea5e9';
  const ledFront = '#22c55e';
  const ledRear = '#ef4444';

  const frameParts = [
    // Central carbon-fiber top & bottom plates
    makeDroneBox(0.11 * s, 0.28 * s, 0.018 * s, 0, 0, -0.025 * s, carbon),
    makeDroneBox(0.10 * s, 0.24 * s, 0.014 * s, 0, 0,  0.032 * s, carbon),
    // Red anodized aluminum standoffs
    makeDroneCyl(0.056 * s, 0.008 * s, 0.008 * s, -0.04 * s,  0.10 * s, 0.004 * s, alumRed),
    makeDroneCyl(0.056 * s, 0.008 * s, 0.008 * s,  0.04 * s,  0.10 * s, 0.004 * s, alumRed),
    makeDroneCyl(0.056 * s, 0.008 * s, 0.008 * s, -0.04 * s, -0.10 * s, 0.004 * s, alumRed),
    makeDroneCyl(0.056 * s, 0.008 * s, 0.008 * s,  0.04 * s, -0.10 * s, 0.004 * s, alumRed),
    // 4 Carbon-fiber X-arms
    makeDroneBox(0.034 * s, 0.44 * s, 0.016 * s, 0, 0, -0.024 * s, carbon, 0, 0,  Math.PI * 0.25),
    makeDroneBox(0.034 * s, 0.44 * s, 0.016 * s, 0, 0, -0.024 * s, carbon, 0, 0, -Math.PI * 0.25),
    // 4 Brushless Motor bells (2207 motors at arm tips)
    makeDroneCyl(0.038 * s, 0.026 * s, 0.026 * s, -0.155 * s,  0.155 * s, 0.004 * s, alumRed),
    makeDroneCyl(0.038 * s, 0.026 * s, 0.026 * s,  0.155 * s,  0.155 * s, 0.004 * s, alumRed),
    makeDroneCyl(0.038 * s, 0.026 * s, 0.026 * s, -0.155 * s, -0.155 * s, 0.004 * s, alumRed),
    makeDroneCyl(0.038 * s, 0.026 * s, 0.026 * s,  0.155 * s, -0.155 * s, 0.004 * s, alumRed),
    // Top-mounted 6S LiPo battery pack (pilot-colored accent!) + black strap
    makeDroneBox(0.072 * s, 0.145 * s, 0.056 * s, 0, -0.02 * s, 0.068 * s, lipo),
    makeDroneBox(0.078 * s, 0.032 * s, 0.062 * s, 0, -0.02 * s, 0.068 * s, '#111827'),
    // Tilted front FPV action camera + glowing lens
    makeDroneBox(0.068 * s, 0.048 * s, 0.058 * s, 0, 0.115 * s, 0.066 * s, '#1f2937', -0.42, 0, 0),
    makeDroneBox(0.034 * s, 0.022 * s, 0.034 * s, 0, 0.142 * s, 0.074 * s, lens, -0.42, 0, 0),
    // Rear VTX lollipop antenna & bright orientation LEDs
    makeDroneCyl(0.11 * s, 0.006 * s, 0.006 * s, 0, -0.155 * s, 0.065 * s, '#334155'),
    makeDroneBox(0.08 * s, 0.014 * s, 0.014 * s, 0,  0.14 * s, -0.02 * s, ledFront),
    makeDroneBox(0.08 * s, 0.014 * s, 0.014 * s, 0, -0.14 * s, -0.02 * s, ledRear),
  ];

  const safeOrigin = Cesium.Cartesian3.fromDegrees(0, 0, 0);
  const framePrim = viewer.scene.primitives.add(
    new Cesium.Primitive({
      geometryInstances: frameParts,
      appearance: new Cesium.PerInstanceColorAppearance({ translucent: false, closed: true }),
      modelMatrix: Cesium.Transforms.eastNorthUpToFixedFrame(safeOrigin),
      shadows: Cesium.ShadowMode.DISABLED,
      allowPicking: false,
      asynchronous: false,
      show: false,
    })
  );

  // Translucent high-RPM spinning 5-inch prop discs
  const propColor = 'rgba(186, 230, 253, 0.44)';
  const propParts = [
    makeDroneCyl(0.006 * s, 0.115 * s, 0.115 * s, -0.155 * s,  0.155 * s, 0.028 * s, propColor),
    makeDroneCyl(0.006 * s, 0.115 * s, 0.115 * s,  0.155 * s,  0.155 * s, 0.028 * s, propColor),
    makeDroneCyl(0.006 * s, 0.115 * s, 0.115 * s, -0.155 * s, -0.155 * s, 0.028 * s, propColor),
    makeDroneCyl(0.006 * s, 0.115 * s, 0.115 * s,  0.155 * s, -0.155 * s, 0.028 * s, propColor),
  ];
  const propsPrim = viewer.scene.primitives.add(
    new Cesium.Primitive({
      geometryInstances: propParts,
      appearance: new Cesium.PerInstanceColorAppearance({ translucent: true, closed: false }),
      modelMatrix: Cesium.Transforms.eastNorthUpToFixedFrame(safeOrigin),
      shadows: Cesium.ShadowMode.DISABLED,
      allowPicking: false,
      asynchronous: false,
      show: false,
    })
  );

  return { framePrim, propsPrim };
}

/**
 * Smooth GPU-batched 4-stage fading 3D smoke/vapor sky trail behind any FPV drone (local or remote!).
 * Uses a single Cesium.PolylineCollection with zero per-frame primitive recreation!
 */
export class DroneTrailRenderer {
  constructor(viewer, colorHex = '#38bdf8', maxPoints = 56) {
    this.viewer = viewer;
    this.maxPoints = maxPoints;
    this.points = []; // Array<{ pos: Cesium.Cartesian3, ts: number }>
    this._colorHex = colorHex || '#38bdf8';
    this._lastSampleMs = 0;
    this._collection = viewer.scene.primitives.add(new Cesium.PolylineCollection());
    this._segments = []; // 4 fading tail-to-head segments (soft translucent tail -> bright glowing head!)

    const segSpecs = [
      { width: 3.5, alpha: 0.18, glow: 0.25 },
      { width: 5.0, alpha: 0.38, glow: 0.30 },
      { width: 6.5, alpha: 0.62, glow: 0.35 },
      { width: 8.0, alpha: 0.88, glow: 0.40 },
    ];
    for (const sp of segSpecs) {
      const col = Cesium.Color.fromCssColorString(this._colorHex).withAlpha(sp.alpha);
      const pl = this._collection.add({
        positions: [],
        width: sp.width,
        show: false,
        material: Cesium.Material.fromType('PolylineGlow', {
          glowPower: sp.glow,
          color: col,
        }),
      });
      this._segments.push({ pl, alpha: sp.alpha, glow: sp.glow });
    }
  }

  setColor(colorHex) {
    if (!colorHex || colorHex === this._colorHex) return;
    this._colorHex = colorHex;
    for (const seg of this._segments) {
      seg.pl.material.uniforms.color = Cesium.Color.fromCssColorString(this._colorHex).withAlpha(seg.alpha);
    }
  }

  pushPoint(worldCartesian, nowMs = performance.now()) {
    if (!worldCartesian) return;
    const n = this.points.length;
    if (n > 0) {
      const last = this.points[n - 1].pos;
      const dist = Cesium.Cartesian3.distance(last, worldCartesian);
      // If drone teleported/reset > 80 m in one tick, start a fresh trail cleanly
      if (dist > 80) {
        this.points.length = 0;
      } else if (dist < 0.35 && nowMs - this._lastSampleMs < 85) {
        // Still update the live head tip so trail stays connected seamlessly to the quadcopter tail!
        Cesium.Cartesian3.clone(worldCartesian, this.points[n - 1].pos);
        this.points[n - 1].ts = nowMs;
        this._syncPolylines(nowMs);
        return;
      }
    }
    this._lastSampleMs = nowMs;
    this.points.push({ pos: Cesium.Cartesian3.clone(worldCartesian), ts: nowMs });
    if (this.points.length > this.maxPoints) {
      this.points.shift();
    }
    this._syncPolylines(nowMs);
  }

  fadeStep(nowMs = performance.now()) {
    if (this.points.length === 0) return;
    this._syncPolylines(nowMs);
  }

  _syncPolylines(nowMs) {
    // Expire trail points older than 6.5 seconds so trails drift away cleanly!
    const cutoff = nowMs - 6500;
    while (this.points.length > 0 && this.points[0].ts < cutoff) {
      this.points.shift();
    }
    const n = this.points.length;
    if (n < 2) {
      for (const seg of this._segments) seg.pl.show = false;
      return;
    }

    const segCount = this._segments.length;
    for (let s = 0; s < segCount; s++) {
      const i0 = Math.floor((s / segCount) * (n - 1));
      const i1 = s === segCount - 1 ? n - 1 : Math.floor(((s + 1) / segCount) * (n - 1));
      if (i1 - i0 < 1) {
        this._segments[s].pl.show = false;
        continue;
      }
      const pts = [];
      for (let k = i0; k <= i1; k++) pts.push(this.points[k].pos);
      this._segments[s].pl.positions = pts;
      this._segments[s].pl.show = true;
    }
  }

  clear() {
    this.points.length = 0;
    for (const seg of this._segments) seg.pl.show = false;
  }

  destroy() {
    this.clear();
    if (this._collection && !this._collection.isDestroyed()) {
      this.viewer.scene.primitives.remove(this._collection);
    }
    this._collection = null;
    this._segments = [];
  }
}

export class FpvDroneManager {
  constructor(viewer, world, audio = null, callbacks = {}) {
    this.viewer = viewer;
    this.world = world;
    this.audio = audio;
    this.callbacks = callbacks;

    this.active = false;
    this.flightMode = 'ACRO';    // Pure 100% Real ACRO mode — ZERO stabilization or self-leveling!
    this.cameraMode = 'fpv';     // 'fpv' (goggles 1P) | 'chase' (3P behind quadcopter)
    this.camTiltDeg = 24;        // Authentic 24° FPV action-cam uptilt (0°..45°)

    // World anchor (local ENU coordinate frame anchored at launch point for precision 6-DOF physics!)
    this.homeLatRad = 0;
    this.homeLonRad = 0;
    this.homeAltM = 0;
    this.homeOrigin = new Cesium.Cartesian3();
    this.homeEnu = Cesium.Matrix4.clone(Cesium.Matrix4.IDENTITY);

    // Local ENU meters relative to homeOrigin (+X East, +Y North, +Z Up)
    this.posX = 0;
    this.posY = 0;
    this.posZ = 1.6;
    this.velX = 0;
    this.velY = 0;
    this.velZ = 0;

    // 3D Quaternion attitude mapping Quad-Local (+X right, +Y nose forward, +Z thrust up) -> Home ENU
    this.attitude = new Cesium.Quaternion(0, 0, 0, 1);
    this.angVelPitch = 0; // rad/s around local +X (nose up/down)
    this.angVelRoll = 0;  // rad/s around local +Y (right wing down/up)
    this.angVelYaw = 0;   // rad/s around local +Z (left/right yaw)

    // Flight telemetry & battery state
    this.throttle01 = 0.22;
    this.batteryV = 25.2; // 6S LiPo (25.2V full -> 21.0V low)
    this.propwash = 0;
    this.crashed = false;
    this.crashTimer = 0;
    this.propSpin = 0;

    // Last live sticks for OSD stick-box visualizers (-1..1, throttle 0..1)
    this.sticks = { throttle: 0.22, yaw: 0, pitch: 0, roll: 0 };

    // Gamepad / FPV Radio Controller state
    this.gamepadName = '';
    this.gamepadConnected = false;
    this.isRadioThrottleMode = false; // Auto-detected uncentered throttle (RadioMaster / TBS / BetaFPV)
    this._prevGpButtons = [];

    // 3D Quadcopter primitives + live glowing 3D vapor sky trail
    this.framePrim = null;
    this.propsPrim = null;
    this.primitives = [];
    this._buildQuadcopterMesh();
    this.trail = new DroneTrailRenderer(this.viewer, '#38bdf8', 60);
    this._worldPosScratch = new Cesium.Cartesian3();
    this._cartoScratch = new Cesium.Cartographic();

    // Reusable scratch objects
    this._rotMat = new Cesium.Matrix3();
    this._camPos = new Cesium.Cartesian3();
    this._camDir = new Cesium.Cartesian3();
    this._camUp = new Cesium.Cartesian3();
    this._viewOpts = {
      destination: this._camPos,
      orientation: { direction: this._camDir, up: this._camUp },
    };

    window.addEventListener('gamepadconnected', (e) => {
      this.gamepadConnected = true;
      this.gamepadName = e.gamepad?.id || 'Controller';
      this._detectRadioController(this.gamepadName);
    });
    window.addEventListener('gamepaddisconnected', () => {
      this._refreshGamepadStatus();
    });
  }

  _detectRadioController(name) {
    const n = String(name || '').toLowerCase();
    // Dedicated FPV radios have uncentered full-throw throttle (-1 bottom .. +1 top)
    this.isRadioThrottleMode =
      /radiomaster|edgetx|opentx|tango|frsky|betafpv|jumper|tbs|spektrum|dji fpv|flysky|elrs/.test(n);
  }

  _refreshGamepadStatus() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of pads) {
      if (gp && gp.connected) {
        this.gamepadConnected = true;
        this.gamepadName = gp.id || 'Controller';
        this._detectRadioController(this.gamepadName);
        return gp;
      }
    }
    this.gamepadConnected = false;
    this.gamepadName = '';
    return null;
  }

  _buildQuadcopterMesh() {
    const { framePrim, propsPrim } = createQuadcopterPrimitives(this.viewer, '#eab308', 1.0);
    this.framePrim = framePrim;
    this.propsPrim = propsPrim;
    this.primitives.push(this.framePrim, this.propsPrim);
  }

  setTrailColor(colorHex) {
    this.trail?.setColor(colorHex || '#38bdf8');
  }

  isActive() {
    return this.active;
  }

  launch(player, options = {}) {
    if (!player) return;
    this.homeLatRad = player.latRad;
    this.homeLonRad = player.lonRad;
    this.homeAltM = player.feetHeight;

    Cesium.Cartesian3.fromRadians(this.homeLonRad, this.homeLatRad, this.homeAltM, undefined, this.homeOrigin);
    Cesium.Transforms.eastNorthUpToFixedFrame(this.homeOrigin, undefined, this.homeEnu);

    // Match initial drone yaw to pilot's current facing heading
    const up = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(this.homeOrigin, new Cesium.Cartesian3());
    const north = new Cesium.Cartesian3(-up.x * up.z, -up.y * up.z, 1 - up.z * up.z);
    Cesium.Cartesian3.normalize(north, north);
    const east = Cesium.Cartesian3.cross(north, up, new Cesium.Cartesian3());
    Cesium.Cartesian3.normalize(east, east);
    const headingRad = Math.atan2(
      Cesium.Cartesian3.dot(player.forwardEcef, east),
      Cesium.Cartesian3.dot(player.forwardEcef, north)
    );

    const fromGround = Boolean(options.fromGroundSetDown);
    const fwdDist = Number.isFinite(options.forwardDistM) ? options.forwardDistM : (fromGround ? 1.35 : 2.2);

    // When deployed from backpack: starts right on the ground where you set it down (idle spin ready for takeoff!)
    this.posX = Math.sin(headingRad) * fwdDist;
    this.posY = Math.cos(headingRad) * fwdDist;
    this.posZ = fromGround ? 0.16 : 1.9;
    this.velX = 0;
    this.velY = 0;
    this.velZ = 0;
    this.angVelPitch = 0;
    this.angVelRoll = 0;
    this.angVelYaw = 0;
    this.throttle01 = fromGround ? 0.10 : 0.22;
    this.batteryV = 25.2;
    this.crashed = false;
    this.crashTimer = 0;

    // Quaternion yaw: +Y nose aligned to headingRad (clockwise from +Y North = -headingRad around +Z)
    Cesium.Quaternion.fromAxisAngle(Cesium.Cartesian3.UNIT_Z, -headingRad, this.attitude);

    this.trail?.clear();
    this.active = true;
    this._syncVisibility();
    // Immediately render standing visible pilot wearing FPV Goggles & holding FPV Controller!
    player.updatePilotAvatarForDrone?.(0.016, this.sticks);
    this.audio?.playDroneArmChime();
    this.callbacks.onStateChange?.(true);
  }

  landAndExit(player) {
    if (!this.active) return;
    this.active = false;
    this._syncVisibility();
    this.audio?.updateFpvDroneAudio(false);
    // Restore player camera FOV cleanly
    this.world.updateFov();
    if (player) {
      player.avatar.setFirstPersonMode(player.viewMode === '1p');
      player.avatar.setVisible(true);
    }
    this.callbacks.onStateChange?.(false);
  }

  resetAtPilot(player) {
    if (!this.active) return;
    this.launch(player);
  }

  toggleFlightMode() {
    // Pure real FPV drone: always full ACRO with zero stabilization!
    this.flightMode = 'ACRO';
    return 'ACRO';
  }

  toggleCameraMode() {
    this.cameraMode = this.cameraMode === 'fpv' ? 'chase' : 'fpv';
    this.audio?.playToggle(this.cameraMode === 'fpv');
    this._syncVisibility();
    return this.cameraMode;
  }

  adjustCamTilt(deltaDeg) {
    this.camTiltDeg = Cesium.Math.clamp(this.camTiltDeg + deltaDeg, 0, 45);
    this.audio?.playToggle(true);
    return this.camTiltDeg;
  }

  _syncVisibility() {
    const showModel = this.active && this.cameraMode === 'chase';
    if (this.framePrim) this.framePrim.show = showModel;
    if (this.propsPrim) this.propsPrim.show = showModel;
  }

  /**
   * Poll connected HTML5 Gamepad / USB FPV Radio Controller (Mode 2):
   *   - Left Stick Y  = Throttle
   *   - Left Stick X  = Yaw
   *   - Right Stick Y = Pitch
   *   - Right Stick X = Roll
   * Returns null if no controller is connected or sticks are idle.
   */
  _pollGamepad(player) {
    const gp = this._refreshGamepadStatus();
    if (!gp) return null;

    const deadzone = (v, dz = 0.05) => (Math.abs(v) < dz ? 0 : (v - Math.sign(v) * dz) / (1 - dz));
    const axes = gp.axes || [];

    // Standard Gamepad / Mode-2 Radio axis layout
    const lx = deadzone(axes[0] || 0, 0.06);
    const ly = -(axes[1] || 0); // Up = +1
    const rx = deadzone(axes[2] || 0, 0.06);
    const ry = deadzone(-(axes[3] || 0), 0.06);

    // Handle edge-triggered gamepad buttons
    const btns = gp.buttons || [];
    const pressed = (i) => Boolean(btns[i]?.pressed) && !this._prevGpButtons[i];
    if (pressed(0)) this.toggleFlightMode();    // A / Cross -> ACRO / ANGLE
    if (pressed(3)) this.toggleCameraMode();    // Y / Triangle -> FPV / 3P Chase
    if (pressed(1)) this.resetAtPilot(player);  // B / Circle -> Reset at Pilot
    if (pressed(4)) this.adjustCamTilt(-5);     // LB -> Cam Tilt -5°
    if (pressed(5)) this.adjustCamTilt(5);      // RB -> Cam Tilt +5°
    this._prevGpButtons = btns.map((b) => Boolean(b?.pressed));

    // Convert Left Stick Y into 0..1 throttle:
    //  - FPV Radios (uncentered stick): -1 bottom = 0%, +1 top = 100%
    //  - Xbox/PS Spring-Centered sticks: center (0) = smooth hover (~0.20), push up = climb, pull down = descend!
    let throttle;
    if (this.isRadioThrottleMode) {
      throttle = Cesium.Math.clamp((ly + 1) * 0.5, 0, 1);
    } else {
      const hoverT = 0.195;
      const lyDz = deadzone(ly, 0.08);
      throttle = lyDz >= 0
        ? hoverT + lyDz * (1.0 - hoverT)
        : Math.max(0.02, hoverT + lyDz * hoverT);
    }

    return {
      throttle,
      yaw: lx,
      pitch: ry,
      roll: rx,
      active: Math.abs(lx) > 0 || Math.abs(rx) > 0 || Math.abs(ry) > 0 || Math.abs(ly) > 0.12 || this.isRadioThrottleMode,
    };
  }

  /**
   * Main 6-DOF Quadcopter physics & camera update called every frame from app.js.
   */
  update(dt, input, player) {
    if (!this.active) return;
    const safeDt = Math.min(dt, 0.04);

    // Keep the standing human pilot 100% VISIBLE wearing FPV Goggles & holding the FPV Radio Controller!
    if (player) {
      player.updatePilotAvatarForDrone?.(safeDt, this.sticks);
    }

    // 1. Merge Inputs: Calibrated GamepadManager/FPV Radio > Mobile Dual FPV Sticks > Keyboard+Mouse
    const gpState = input.gp || null;
    if (gpState && gpState.connected) {
      this.gamepadConnected = true;
      this.gamepadName = gpState.name || 'Controller';
      this.isRadioThrottleMode = Boolean(gpState.isRadio);
    } else {
      this.gamepadConnected = false;
      this.gamepadName = '';
    }

    let throttleIn = this.throttle01;
    let yawIn = 0;
    let pitchIn = 0;
    let rollIn = 0;

    if (gpState && gpState.fpvActive) {
      throttleIn = gpState.fpvThrottle;
      yawIn = gpState.fpvYaw;
      pitchIn = gpState.fpvPitch;
      rollIn = gpState.fpvRoll;
    } else if (input.fpvTouchActive) {
      // Mobile Dual-Thumb Mode-2 FPV Sticks!
      throttleIn = input.fpvThrottle;
      yawIn = input.fpvYaw;
      pitchIn = input.fpvPitch;
      rollIn = input.fpvRoll;
    } else {
      // Pure Real ACRO Desktop Controls (ZERO auto-hover / ZERO stabilization):
      //  - W/S: Direct manual throttle increase/decrease (Space = full 6S punch)
      //  - A/D: Yaw left/right
      //  - Arrow keys or Mouse: Pitch / Roll angular rates
      if (input.jumpHeld) {
        throttleIn = Cesium.Math.lerp(this.throttle01, 0.96, Math.min(1, safeDt * 9));
      } else if ((input.forward || 0) !== 0) {
        throttleIn = Cesium.Math.clamp(this.throttle01 + input.forward * safeDt * 0.90, 0.04, 1.0);
      }
      yawIn = input.right || 0;
      pitchIn = Cesium.Math.clamp((input.fpvPitch || 0), -1, 1);
      rollIn = Cesium.Math.clamp((input.fpvRoll || 0), -1, 1);
    }

    this.throttle01 = Cesium.Math.lerp(this.throttle01, Cesium.Math.clamp(throttleIn, 0.04, 1.0), Math.min(1, safeDt * 22));
    this.sticks.throttle = this.throttle01;
    this.sticks.yaw = yawIn;
    this.sticks.pitch = pitchIn;
    this.sticks.roll = rollIn;

    // 2. Pure 6-DOF ACRO Attitude Integration (NO stabilization, NO self-leveling, full Air Mode!)
    const rotMat = Cesium.Matrix3.fromQuaternion(this.attitude, this._rotMat);
    const targetPitchRate = applyBetaflightRates(-pitchIn, 660, 0.44);
    const targetRollRate  = applyBetaflightRates(rollIn, 660, 0.44);
    const targetYawRate   = applyBetaflightRates(-yawIn, 520, 0.35);

    const resp = Math.min(1, safeDt * 22);
    this.angVelPitch = Cesium.Math.lerp(this.angVelPitch, targetPitchRate, resp);
    this.angVelRoll  = Cesium.Math.lerp(this.angVelRoll, targetRollRate, resp);
    this.angVelYaw   = Cesium.Math.lerp(this.angVelYaw, targetYawRate, resp);

    // Apply incremental local-body rotation (dq = R_yaw * R_pitch * R_roll) directly to attitude quaternion
    const dqP = Cesium.Quaternion.fromAxisAngle(Cesium.Cartesian3.UNIT_X, this.angVelPitch * safeDt);
    const dqR = Cesium.Quaternion.fromAxisAngle(Cesium.Cartesian3.UNIT_Y, this.angVelRoll * safeDt);
    const dqY = Cesium.Quaternion.fromAxisAngle(Cesium.Cartesian3.UNIT_Z, this.angVelYaw * safeDt);
    const dq1 = Cesium.Quaternion.multiply(dqY, dqP, new Cesium.Quaternion());
    const dq  = Cesium.Quaternion.multiply(dq1, dqR, new Cesium.Quaternion());
    Cesium.Quaternion.multiply(this.attitude, dq, this.attitude);
    Cesium.Quaternion.normalize(this.attitude, this.attitude);

    // Recompute exact rotated thrust vector after attitude step
    Cesium.Matrix3.fromQuaternion(this.attitude, rotMat);
    const uX = rotMat[6], uY = rotMat[7], uZ = rotMat[8];

    // 3. Linear 3D Aerodynamics: Thrust + Gravity + Quadratic Air Drag + Propwash
    const GRAVITY = 9.81;
    const MAX_THRUST = 52.0; // ~5.3:1 TWR -> realistic 6S freestyle quadcopter punch!
    // Nonlinear motor thrust curve (quad thrust scales ~throttle^1.35)
    const thrustAccel = Math.pow(this.throttle01, 1.28) * MAX_THRUST;

    // Subtle propwash flutter when dropping steeply into own downwash (velZ < -6 m/s)
    this.propwash = Cesium.Math.clamp((-this.velZ - 5.5) / 14.0, 0, 1);
    const washJitter = this.propwash > 0.1 ? Math.sin(performance.now() * 0.045) * this.propwash * 0.06 : 0;

    const speed = Math.hypot(this.velX, this.velY, this.velZ);
    const dragCoeff = 0.011 + 0.0025 * Math.min(speed, 60); // Caps top sprint naturally ~150-165 km/h
    const ax = uX * thrustAccel - this.velX * (0.28 + dragCoeff * speed) + washJitter;
    const ay = uY * thrustAccel - this.velY * (0.28 + dragCoeff * speed);
    const az = uZ * thrustAccel - GRAVITY - this.velZ * (0.24 + dragCoeff * speed);

    this.velX += ax * safeDt;
    this.velY += ay * safeDt;
    this.velZ += az * safeDt;

    // 4. Advance Position with Real 3D Tiles Collision Detection!
    const nextX = this.posX + this.velX * safeDt;
    const nextY = this.posY + this.velY * safeDt;
    const nextZ = this.posZ + this.velZ * safeDt;

    const curWorld = this._localToWorld(this.posX, this.posY, this.posZ);
    const nextWorld = this._localToWorld(nextX, nextY, nextZ);
    const moveVec = Cesium.Cartesian3.subtract(nextWorld, curWorld, new Cesium.Cartesian3());
    const moveDist = Cesium.Cartesian3.magnitude(moveVec);

    let collided = false;
    const exclude = this._getAllExcluded(player);

    if (moveDist > 0.01 && typeof this.world.pickFromRay3D === 'function') {
      const moveDir = Cesium.Cartesian3.normalize(moveVec, new Cesium.Cartesian3());
      const hit = this.world.pickFromRay3D(curWorld, moveDir, exclude);
      if (hit && hit.distance < moveDist + 0.35) {
        collided = true;
      }
    }

    // True 3D local downward & upward raycasts (starting FROM the drone's own altitude, NEVER from the sky!)
    // so you can fly freely UNDER bridges, tunnels, archways, roofs & tree canopies without EVER teleporting to the top!
    if (!collided && typeof this.world.pickFromRay3D === 'function') {
      const localUp = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(nextWorld, new Cesium.Cartesian3());
      const downDir = Cesium.Cartesian3.negate(localUp, new Cesium.Cartesian3());

      // Check floor strictly beneath the drone (within 0.35 m below) for smooth ground/rooftop skidding!
      const floorHit = this.world.pickFromRay3D(nextWorld, downDir, exclude);
      if (floorHit && floorHit.distance < 0.24) {
        const liftNeeded = 0.24 - floorHit.distance;
        if (this.velZ < -8.0) {
          this.audio?.playCrash(Math.min(1, Math.abs(this.velZ) / 18));
        }
        this.posX = nextX;
        this.posY = nextY;
        this.posZ = nextZ + liftNeeded;
        this.velX *= 0.65;
        this.velY *= 0.65;
        this.velZ = Math.max(0, -this.velZ * 0.22);
      } else {
        // Check ceiling / bridge underside strictly above the drone (within 0.24 m) -> bounce gently DOWN instead of teleporting UP!
        const ceilHit = this.world.pickFromRay3D(nextWorld, localUp, exclude);
        if (ceilHit && ceilHit.distance < 0.24 && this.velZ > 0) {
          if (this.velZ > 4.0) {
            this.audio?.playCrash(Math.min(0.8, this.velZ / 16));
          }
          this.posX = nextX;
          this.posY = nextY;
          this.posZ = nextZ - (0.24 - ceilHit.distance);
          this.velZ = -this.velZ * 0.25;
        } else {
          // Safety floor fallback ONLY if ground is right near our current altitude (NEVER jump up onto a bridge deck above us!)
          const nextCarto = Cesium.Cartographic.fromCartesian(nextWorld);
          const gH = nextCarto ? this.world.sampleGroundHeight(nextCarto, exclude, this.homeAltM + this.posZ) : undefined;
          if (Number.isFinite(gH) && gH <= (nextCarto.height + 0.55) && nextCarto.height < gH + 0.20) {
            this.posX = nextX;
            this.posY = nextY;
            this.posZ = nextZ + ((gH + 0.20) - nextCarto.height);
            this.velX *= 0.72;
            this.velY *= 0.72;
            this.velZ = Math.max(0, -this.velZ * 0.22);
          } else {
            this.posX = nextX;
            this.posY = nextY;
            this.posZ = nextZ;
          }
        }
      }
    } else if (collided) {
      // Carbon-fiber bounce off building wall / tree / bridge!
      const impactSpd = Math.hypot(this.velX, this.velY, this.velZ);
      if (impactSpd > 2.5) {
        this.audio?.playCrash(Math.min(1, impactSpd / 16));
      }
      this.velX *= -0.32;
      this.velY *= -0.32;
      this.velZ = Math.max(-2.0, this.velZ * -0.25);
    } else {
      this.posX = nextX;
      this.posY = nextY;
      this.posZ = nextZ;
    }

    // Realistic slow 6S LiPo voltage sag & drain (auto-recharges on reset!)
    this.batteryV = Math.max(21.0, this.batteryV - safeDt * (0.004 + this.throttle01 * 0.018));

    // 5. Update 3D Quadcopter visual transform, live sky trail, FPV Camera & Brushless Motor Audio!
    this._syncQuadVisuals(rotMat);
    const droneWorldPos = this._localToWorld(this.posX, this.posY, this.posZ);
    this.trail?.pushPoint(droneWorldPos);
    this._applyFpvCamera(rotMat);

    const speedKmh = Math.hypot(this.velX, this.velY, this.velZ) * 3.6;
    this.audio?.updateFpvDroneAudio(true, this.throttle01, speedKmh, this.propwash);
  }

  /**
   * Fade out residual local drone trail cleanly after landing.
   */
  updateIdleTrail() {
    if (!this.active) {
      this.trail?.fadeStep();
    }
  }

  /**
   * Compact network state broadcast over multiplayer so other players see your 3D drone & sky trail in real time!
   */
  getNetworkState() {
    if (!this.active) return null;
    Cesium.Matrix4.multiplyByPoint(
      this.homeEnu,
      new Cesium.Cartesian3(this.posX, this.posY, this.posZ),
      this._worldPosScratch
    );
    const carto = Cesium.Cartographic.fromCartesian(this._worldPosScratch, undefined, this._cartoScratch);
    if (!carto) return null;
    return {
      active: true,
      lat: Cesium.Math.toDegrees(carto.latitude),
      lon: Cesium.Math.toDegrees(carto.longitude),
      alt: carto.height,
      qx: this.attitude.x,
      qy: this.attitude.y,
      qz: this.attitude.z,
      qw: this.attitude.w,
    };
  }

  _localToWorld(lx, ly, lz) {
    return Cesium.Matrix4.multiplyByPoint(
      this.homeEnu,
      new Cesium.Cartesian3(lx, ly, lz),
      new Cesium.Cartesian3()
    );
  }

  _getAllExcluded(player) {
    const out = [...this.primitives];
    if (player?.avatar) out.push(...player.avatar.getExcludedObjects());
    return out;
  }

  _syncQuadVisuals(rotMat) {
    if (!this.framePrim || !this.framePrim.show) return;
    const localMat = Cesium.Matrix4.fromRotationTranslation(
      rotMat,
      new Cesium.Cartesian3(this.posX, this.posY, this.posZ)
    );
    const worldMat = Cesium.Matrix4.multiply(this.homeEnu, localMat, new Cesium.Matrix4());
    Cesium.Matrix4.clone(worldMat, this.framePrim.modelMatrix);
    if (this.propsPrim) {
      Cesium.Matrix4.clone(worldMat, this.propsPrim.modelMatrix);
    }
  }

  _applyFpvCamera(rotMat) {
    const droneWorld = this._localToWorld(this.posX, this.posY, this.posZ);
    const enuRot = Cesium.Matrix4.getMatrix3(this.homeEnu, new Cesium.Matrix3());
    const worldRot = Cesium.Matrix3.multiply(enuRot, rotMat, new Cesium.Matrix3());

    // Quad local axes in ECEF: col 0 = Right, col 1 = Forward, col 2 = Up
    const fwdEcef = new Cesium.Cartesian3(worldRot[3], worldRot[4], worldRot[5]);
    const upEcef  = new Cesium.Cartesian3(worldRot[6], worldRot[7], worldRot[8]);

    // Apply authentic FPV Camera Uptilt (rotates camera upward around quad's local Right axis!)
    const tiltRad = Cesium.Math.toRadians(this.camTiltDeg);
    const cosT = Math.cos(tiltRad);
    const sinT = Math.sin(tiltRad);

    const camDir = this._camDir;
    camDir.x = fwdEcef.x * cosT + upEcef.x * sinT;
    camDir.y = fwdEcef.y * cosT + upEcef.y * sinT;
    camDir.z = fwdEcef.z * cosT + upEcef.z * sinT;
    Cesium.Cartesian3.normalize(camDir, camDir);

    const camUp = this._camUp;
    camUp.x = upEcef.x * cosT - fwdEcef.x * sinT;
    camUp.y = upEcef.y * cosT - fwdEcef.y * sinT;
    camUp.z = upEcef.z * cosT - fwdEcef.z * sinT;
    Cesium.Cartesian3.normalize(camUp, camUp);

    const camPos = this._camPos;
    if (this.cameraMode === 'chase') {
      // Dynamic 3rd-person chase camera hovering right behind the carbon-fiber quadcopter
      const backDist = 1.65;
      const liftUp = 0.48;
      camPos.x = droneWorld.x - fwdEcef.x * backDist + upEcef.x * liftUp;
      camPos.y = droneWorld.y - fwdEcef.y * backDist + upEcef.y * liftUp;
      camPos.z = droneWorld.z - fwdEcef.z * backDist + upEcef.z * liftUp;
    } else {
      // Authentic 1st-person FPV action-cam lens mounted on front nose
      camPos.x = droneWorld.x + fwdEcef.x * 0.14 + upEcef.x * 0.06;
      camPos.y = droneWorld.y + fwdEcef.y * 0.14 + upEcef.y * 0.06;
      camPos.z = droneWorld.z + fwdEcef.z * 0.14 + upEcef.z * 0.06;
    }

    // Wide cinematic 110° FPV GoPro lens FOV!
    const frustum = this.viewer.camera.frustum;
    frustum.near = 0.08;
    frustum.far = 220000;
    frustum.fov = Cesium.Math.toRadians(108);

    const droneCarto = Cesium.Cartographic.fromCartesian(droneWorld);
    if (droneCarto) {
      this.world.updateRealWorldSun(droneCarto.latitude, droneCarto.longitude, 1.0);
    }

    this.viewer.camera.setView(this._viewOpts);
  }

  getTelemetry() {
    const rotMat = Cesium.Matrix3.fromQuaternion(this.attitude, this._rotMat);
    const qFwdX = rotMat[3], qFwdY = rotMat[4], qFwdZ = rotMat[5];
    const qRightZ = rotMat[2];
    const qUpZ = rotMat[8];

    const pitchDeg = Cesium.Math.toDegrees(Math.asin(Cesium.Math.clamp(qFwdZ, -1, 1)));
    const rollDeg = Cesium.Math.toDegrees(Math.atan2(-qRightZ, qUpZ));
    const headingDeg = ((Cesium.Math.toDegrees(Math.atan2(qFwdX, qFwdY)) % 360) + 360) % 360;
    const speedKmh = Math.round(Math.hypot(this.velX, this.velY, this.velZ) * 3.6);
    const homeDistM = Math.round(Math.hypot(this.posX, this.posY, this.posZ));
    // Realistic 5.8 GHz / ELRS RSSI curve (-42 dBm close -> -96 dBm at 2.5 km)
    const rssiDbm = Math.max(-99, Math.round(-42 - Math.log10(Math.max(1, homeDistM)) * 16));

    return {
      flightMode: this.flightMode,
      cameraMode: this.cameraMode,
      camTiltDeg: this.camTiltDeg,
      speedKmh,
      altRelM: Math.round(this.posZ),
      throttlePct: Math.round(this.throttle01 * 100),
      batteryV: this.batteryV.toFixed(1),
      homeDistM,
      rssiDbm,
      pitchDeg,
      rollDeg,
      headingDeg: Math.round(headingDeg),
      gamepadConnected: this.gamepadConnected,
      gamepadName: this.gamepadName,
      sticks: this.sticks,
    };
  }
}
