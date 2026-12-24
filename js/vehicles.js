/**
 * WalkTheWorld — Realistic Drivable Cars, Vehicle Dynamics & OSM Roadside Spawner
 *
 * - Queries OpenStreetMap Overpass API for real drivable roads around the player
 *   and spawns realistic sculpted 3D cars parked curbside parallel to real streets
 *   (with instant smart fallback in Demo Plaza or if Overpass is rate-limited).
 * - Authentic vehicle physics simulation:
 *     * 6-speed automatic gearbox + live RPM + aerodynamic drag + rolling resistance
 *     * Speed-sensitive Ackermann steering + caster self-centering
 *     * Pacejka-inspired lateral tire slip + Handbrake drifting
 *     * Spring-damper weight-transfer suspension (acceleration squat, brake dive, body roll)
 *     * Real road slope gravity, 4-wheel spin & front wheel steering, active brake lights
 *     * Pole-safe ECEF geodesic movement + building wall slide collision
 * - Supports both PC (WASD/Arrows + Space Drift + E Enter/Exit + V Chase/Hood Cam)
 *   and Mobile (left joystick steering + Gas/Brake/Drift/Exit buttons).
 */

const Cesium = window.Cesium;

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

const CAR_PRESETS = [
  {
    type: 'coupe',
    label: 'GT Sports Coupe',
    color: '#dc2626',
    accent: '#991b1b',
    mass: 1460,
    maxAccel: 7.4,
    topSpeedMs: 60.0, // ~216 km/h
    wheelbase: 2.74,
    trackHalf: 0.84,
    wheelR: 0.34,
    bodyLift: 0.0,
    roofHeight: 1.32,
  },
  {
    type: 'sedan',
    label: 'Executive Sedan',
    color: '#1d4ed8',
    accent: '#1e3a8a',
    mass: 1640,
    maxAccel: 6.3,
    topSpeedMs: 54.0, // ~194 km/h
    wheelbase: 2.82,
    trackHalf: 0.84,
    wheelR: 0.34,
    bodyLift: 0.02,
    roofHeight: 1.44,
  },
  {
    type: 'coupe',
    label: 'Pearl GT Coupe',
    color: '#e2e8f0',
    accent: '#94a3b8',
    mass: 1480,
    maxAccel: 7.2,
    topSpeedMs: 59.0,
    wheelbase: 2.74,
    trackHalf: 0.84,
    wheelR: 0.34,
    bodyLift: 0.0,
    roofHeight: 1.32,
  },
  {
    type: 'suv',
    label: 'Urban SUV',
    color: '#047857',
    accent: '#065f46',
    mass: 1920,
    maxAccel: 5.7,
    topSpeedMs: 50.0, // ~180 km/h
    wheelbase: 2.86,
    trackHalf: 0.88,
    wheelR: 0.38,
    bodyLift: 0.11,
    roofHeight: 1.66,
  },
  {
    type: 'coupe',
    label: 'Solar GT Coupe',
    color: '#eab308',
    accent: '#a16207',
    mass: 1450,
    maxAccel: 7.5,
    topSpeedMs: 61.0,
    wheelbase: 2.74,
    trackHalf: 0.84,
    wheelR: 0.34,
    bodyLift: 0.0,
    roofHeight: 1.32,
  },
  {
    type: 'sedan',
    label: 'Graphite Sedan',
    color: '#334155',
    accent: '#1e293b',
    mass: 1620,
    maxAccel: 6.4,
    topSpeedMs: 55.0,
    wheelbase: 2.82,
    trackHalf: 0.84,
    wheelR: 0.34,
    bodyLift: 0.02,
    roofHeight: 1.44,
  },
];

// Automatic 6-speed gearbox speed bands (m/s)
const GEAR_MAX_MS = [0, 12.5, 21.5, 31.0, 41.5, 51.5, 65.0];

function makeBoxInstance(sx, sy, sz, tx, ty, tz, colorCss, rotXRad = 0) {
  let m = Cesium.Matrix4.fromTranslation(new Cesium.Cartesian3(tx, ty, tz));
  if (rotXRad !== 0) {
    const r = Cesium.Matrix4.fromRotationTranslation(Cesium.Matrix3.fromRotationX(rotXRad));
    m = Cesium.Matrix4.multiply(m, r, new Cesium.Matrix4());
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

function makeEllipsoidInstance(rx, ry, rz, tx, ty, tz, colorCss) {
  const m = Cesium.Matrix4.fromTranslation(new Cesium.Cartesian3(tx, ty, tz));
  return new Cesium.GeometryInstance({
    geometry: new Cesium.EllipsoidGeometry({
      radii: new Cesium.Cartesian3(rx, ry, rz),
      stackPartitions: 10,
      slicePartitions: 14,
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

function makeWheelCylinder(length, radius, tx, colorCss) {
  // Rotate cylinder Z-axis to X-axis (axle direction)
  const rotY = Cesium.Matrix3.fromRotationY(Math.PI * 0.5);
  const m = Cesium.Matrix4.fromRotationTranslation(rotY, new Cesium.Cartesian3(tx, 0, 0));
  return new Cesium.GeometryInstance({
    geometry: new Cesium.CylinderGeometry({
      length,
      topRadius: radius,
      bottomRadius: radius,
      slices: 18,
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

/**
 * Single sculpted 3D drivable car with articulated wheels, suspension dynamics, and physics.
 */
class DrivableCar {
  constructor(viewer, world, preset, latRad, lonRad, groundH, headingRad) {
    this.viewer = viewer;
    this.world = world;
    this.preset = preset;
    this.isMobile = world.isMobile;

    this.latRad = latRad;
    this.lonRad = lonRad;
    this.groundH = groundH;
    this.hasGroundLock = false;
    this.settleTimer = 10.0; // Re-settle parked car onto streaming Google 3D street tiles

    // Singularity-free ECEF forward tangent vector
    this.forwardEcef = new Cesium.Cartesian3(0, 0, 1);
    this._initForwardFromHeading(headingRad);

    // Physics state
    this.vFwd = 0;        // Longitudinal speed (m/s)
    this.vLat = 0;        // Lateral slip speed (m/s)
    this.steerAngle = 0;  // Front wheel angle (radians, + = right)
    this.wheelSpin = 0;   // Cumulative tire rotation (radians)
    this.slopePitch = 0;  // Real road incline pitch (radians)
    this.suspPitch = 0;   // Dynamic accel squat / brake dive (radians)
    this.suspPitchVel = 0;
    this.suspRoll = 0;    // Dynamic cornering body roll (radians)
    this.suspRollVel = 0;
    this.gear = 'N';
    this.rpm = 900;
    this.isBraking = false;
    this.isDrifting = false;

    this._sampleTick = 0;

    // Reusable scratch objects (zero per-frame GC churn)
    this._originScratch = new Cesium.Cartesian3();
    this._upScratch = new Cesium.Cartesian3();
    this._rightScratch = new Cesium.Cartesian3();
    this._worldFrame = new Cesium.Matrix4();
    this._localMat = new Cesium.Matrix4();
    this._rotScratch = new Cesium.Matrix3();
    this._rotTmp = new Cesium.Matrix3();
    this._rotTmp2 = new Cesium.Matrix3();
    this._moveDirScratch = new Cesium.Cartesian3();
    this._rotAxisScratch = new Cesium.Cartesian3();
    this._quatScratch = new Cesium.Quaternion();
    this._nextOriginScratch = new Cesium.Cartesian3();
    this._nextUpScratch = new Cesium.Cartesian3();
    this._cartoScratch = new Cesium.Cartographic();

    this.primitives = [];
    this.bodyPrim = null;
    this.brakePrim = null;
    this.wheels = []; // { prim, x, y, z, isFront }

    this._buildMeshes();
    this._syncVisualMatrices();
  }

  _initForwardFromHeading(headingRad) {
    const origin = Cesium.Cartesian3.fromRadians(
      this.lonRad,
      this.latRad,
      this.groundH,
      undefined,
      this._originScratch
    );
    const up = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(origin, this._upScratch);
    const north = new Cesium.Cartesian3(-up.x * up.z, -up.y * up.z, 1 - up.z * up.z);
    if (Cesium.Cartesian3.magnitudeSquared(north) < 1e-10) {
      north.x = 1; north.y = 0; north.z = 0;
    }
    Cesium.Cartesian3.normalize(north, north);
    const east = Cesium.Cartesian3.cross(north, up, new Cesium.Cartesian3());
    Cesium.Cartesian3.normalize(east, east);

    const sinH = Math.sin(headingRad);
    const cosH = Math.cos(headingRad);
    this.forwardEcef.x = north.x * cosH + east.x * sinH;
    this.forwardEcef.y = north.y * cosH + east.y * sinH;
    this.forwardEcef.z = north.z * cosH + east.z * sinH;
    Cesium.Cartesian3.normalize(this.forwardEcef, this.forwardEcef);
  }

  _createPrimitive(instances, show = true) {
    const safeOrigin = Cesium.Cartesian3.fromDegrees(0, 0, 0);
    const p = new Cesium.Primitive({
      geometryInstances: instances,
      appearance: new Cesium.PerInstanceColorAppearance({
        translucent: false,
        closed: true,
      }),
      modelMatrix: Cesium.Transforms.eastNorthUpToFixedFrame(safeOrigin),
      shadows: !this.isMobile ? Cesium.ShadowMode.ENABLED : Cesium.ShadowMode.DISABLED,
      allowPicking: false,
      asynchronous: false,
      show,
    });
    this.viewer.scene.primitives.add(p);
    this.primitives.push(p);
    return p;
  }

  _buildMeshes() {
    const p = this.preset;
    const paint = p.color;
    const paintDark = p.accent;
    const z0 = p.bodyLift;
    const glass = '#0f172a';
    const trim = '#181c24';
    const chrome = '#cbd5e1';
    const headlight = '#f8fafc';
    const taillight = '#991b1b';
    const isSuv = p.type === 'suv';
    const isCoupe = p.type === 'coupe';

    // 1. Sculpted Car Body & Cabin
    const bodyParts = [
      // Underbody & side skirts / front splitter / rear diffuser
      makeBoxInstance(1.80, 4.46, 0.14, 0, 0.0, 0.25 + z0, trim),
      makeBoxInstance(1.76, 0.28, 0.12, 0, 2.20, 0.24 + z0, trim),
      makeBoxInstance(1.74, 0.26, 0.16, 0, -2.18, 0.27 + z0, trim),

      // Main lower body beltline
      makeBoxInstance(1.86, 4.38, 0.44, 0, 0.0, 0.54 + z0, paint),
      // Tapered aerodynamic front hood & curved fenders
      makeEllipsoidInstance(0.92, 1.35, 0.25, 0, 1.05, 0.66 + z0, paint),
      makeEllipsoidInstance(0.92, 1.25, 0.26, 0, -1.05, 0.72 + z0, paint),
      // Front bumper & recessed intake grille
      makeBoxInstance(1.82, 0.22, 0.34, 0, 2.16, 0.46 + z0, paintDark),
      makeBoxInstance(1.16, 0.08, 0.20, 0, 2.26, 0.44 + z0, '#0b0f17'),
      makeBoxInstance(1.18, 0.05, 0.03, 0, 2.28, 0.52 + z0, chrome),
      // Rear bumper & dual chrome exhaust tips
      makeBoxInstance(1.82, 0.20, 0.34, 0, -2.16, 0.50 + z0, paintDark),
      makeBoxInstance(0.14, 0.14, 0.08, -0.52, -2.26, 0.26 + z0, chrome),
      makeBoxInstance(0.14, 0.14, 0.08,  0.52, -2.26, 0.26 + z0, chrome),

      // Sculpted greenhouse cabin (windshield, roof, side glass, rear window)
      makeBoxInstance(
        1.54,
        isSuv ? 2.42 : isCoupe ? 1.88 : 2.16,
        isSuv ? 0.66 : isCoupe ? 0.48 : 0.54,
        0,
        isSuv ? -0.34 : -0.22,
        (isSuv ? 1.12 : isCoupe ? 0.98 : 1.04) + z0,
        glass
      ),
      // Painted roof cap
      makeEllipsoidInstance(
        0.74,
        isSuv ? 1.18 : isCoupe ? 0.88 : 1.04,
        0.13,
        0,
        isSuv ? -0.36 : -0.26,
        (isSuv ? 1.44 : isCoupe ? 1.20 : 1.29) + z0,
        paint
      ),
      // Sloped front windshield glass
      makeBoxInstance(
        1.50,
        0.82,
        0.08,
        0,
        isSuv ? 0.96 : 0.78,
        (isSuv ? 1.10 : 0.96) + z0,
        glass,
        isSuv ? -0.68 : -0.56
      ),
      // Sloped rear fastback window
      makeBoxInstance(
        1.48,
        isSuv ? 0.52 : 0.88,
        0.08,
        0,
        isSuv ? -1.64 : -1.32,
        (isSuv ? 1.12 : 0.98) + z0,
        glass,
        isSuv ? 0.85 : 0.46
      ),

      // Left & right side mirrors
      makeBoxInstance(0.22, 0.14, 0.10, -0.98, 0.58, 0.88 + z0, paintDark),
      makeBoxInstance(0.22, 0.14, 0.10,  0.98, 0.58, 0.88 + z0, paintDark),

      // Crisp LED Headlights (front left & right)
      makeBoxInstance(0.36, 0.08, 0.11, -0.64, 2.24, 0.62 + z0, headlight),
      makeBoxInstance(0.36, 0.08, 0.11,  0.64, 2.24, 0.62 + z0, headlight),
      // Taillights (resting dark-red; bright brake bar illuminates on top when braking!)
      makeBoxInstance(0.42, 0.08, 0.11, -0.62, -2.23, 0.68 + z0, taillight),
      makeBoxInstance(0.42, 0.08, 0.11,  0.62, -2.23, 0.68 + z0, taillight),
      // Rear license plate
      makeBoxInstance(0.42, 0.04, 0.14, 0, -2.25, 0.48 + z0, '#f1f5f9'),
    ];

    // Sports rear lip spoiler or SUV roof rails
    if (isCoupe) {
      bodyParts.push(
        makeBoxInstance(1.66, 0.24, 0.05, 0, -2.06, 0.92 + z0, trim),
        makeBoxInstance(0.08, 0.14, 0.12, -0.56, -2.04, 0.84 + z0, trim),
        makeBoxInstance(0.08, 0.14, 0.12,  0.56, -2.04, 0.84 + z0, trim)
      );
    } else if (isSuv) {
      bodyParts.push(
        makeBoxInstance(0.06, 2.1, 0.06, -0.66, -0.35, 1.54 + z0, trim),
        makeBoxInstance(0.06, 2.1, 0.06,  0.66, -0.35, 1.54 + z0, trim)
      );
    }

    this.bodyPrim = this._createPrimitive(bodyParts, true);

    // 2. Active Bright LED Brake Light Strip (illuminates when braking/reversing!)
    this.brakePrim = this._createPrimitive(
      [
        makeBoxInstance(0.46, 0.06, 0.13, -0.62, -2.25, 0.68 + z0, '#ff2424'),
        makeBoxInstance(0.46, 0.06, 0.13,  0.62, -2.25, 0.68 + z0, '#ff2424'),
        makeBoxInstance(0.56, 0.04, 0.05,  0.00, -1.78, (isSuv ? 1.40 : 1.18) + z0, '#ff2424'),
      ],
      false
    );

    // 3. Four Independent Articulated Wheels (Rubber Tire + Alloy Rim + Visible Spinning Spokes)
    const wheelR = p.wheelR;
    const halfWB = p.wheelbase * 0.5;
    const trackX = p.trackHalf;
    const wheelCoords = [
      { x: -trackX, y:  halfWB, z: wheelR, isFront: true },
      { x:  trackX, y:  halfWB, z: wheelR, isFront: true },
      { x: -trackX, y: -halfWB, z: wheelR, isFront: false },
      { x:  trackX, y: -halfWB, z: wheelR, isFront: false },
    ];

    for (const wc of wheelCoords) {
      const sign = wc.x < 0 ? -1 : 1;
      const wheelInstances = [
        makeWheelCylinder(0.25, wheelR, 0, '#11161f'),
        makeWheelCylinder(0.265, wheelR * 0.64, sign * 0.008, '#cbd5e1'),
        // Crossed alloy spokes so wheel rotation is crisp and unmistakable!
        makeBoxInstance(0.275, wheelR * 1.18, 0.048, sign * 0.01, 0, 0, '#334155'),
        makeBoxInstance(0.275, 0.048, wheelR * 1.18, sign * 0.01, 0, 0, '#334155'),
        makeWheelCylinder(0.28, wheelR * 0.18, sign * 0.012, '#0f172a'),
      ];
      const prim = this._createPrimitive(wheelInstances, true);
      this.wheels.push({ prim, ...wc });
    }
  }

  _getSurfaceFrame() {
    const origin = Cesium.Cartesian3.fromRadians(
      this.lonRad,
      this.latRad,
      this.groundH,
      undefined,
      this._originScratch
    );
    const up = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(origin, this._upScratch);

    const dotFU = Cesium.Cartesian3.dot(this.forwardEcef, up);
    this.forwardEcef.x -= up.x * dotFU;
    this.forwardEcef.y -= up.y * dotFU;
    this.forwardEcef.z -= up.z * dotFU;
    if (Cesium.Cartesian3.magnitudeSquared(this.forwardEcef) < 1e-10) {
      const ref = Math.abs(up.z) < 0.9 ? Cesium.Cartesian3.UNIT_Z : Cesium.Cartesian3.UNIT_X;
      Cesium.Cartesian3.cross(ref, up, this.forwardEcef);
    }
    Cesium.Cartesian3.normalize(this.forwardEcef, this.forwardEcef);

    const right = Cesium.Cartesian3.cross(this.forwardEcef, up, this._rightScratch);
    Cesium.Cartesian3.normalize(right, right);
    return { origin, up, forward: this.forwardEcef, right };
  }

  /**
   * Geodesic step in car-local meters (dForward, dRight) with exact parallel transport.
   */
  _stepGeodesic(dForward, dRight) {
    const { origin, up, forward, right } = this._getSurfaceFrame();
    const dist = Math.hypot(dForward, dRight);
    if (dist < 1e-7) {
      this._cartoScratch.longitude = this.lonRad;
      this._cartoScratch.latitude = this.latRad;
      this._cartoScratch.height = this.groundH;
      return { carto: this._cartoScratch, nextForward: forward };
    }

    const md = this._moveDirScratch;
    md.x = (forward.x * dForward + right.x * dRight) / dist;
    md.y = (forward.y * dForward + right.y * dRight) / dist;
    md.z = (forward.z * dForward + right.z * dRight) / dist;

    const axis = Cesium.Cartesian3.cross(up, md, this._rotAxisScratch);
    Cesium.Cartesian3.normalize(axis, axis);

    const radius = Cesium.Cartesian3.magnitude(origin);
    const theta = dist / Math.max(radius, 1);

    const q = Cesium.Quaternion.fromAxisAngle(axis, theta, this._quatScratch);
    const rotMat = Cesium.Matrix3.fromQuaternion(q, this._rotScratch);

    const nextOrigin = Cesium.Matrix3.multiplyByVector(rotMat, origin, this._nextOriginScratch);
    const nextFwd = Cesium.Matrix3.multiplyByVector(rotMat, forward, new Cesium.Cartesian3());
    const nextUp = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(nextOrigin, this._nextUpScratch);
    const dotFU = Cesium.Cartesian3.dot(nextFwd, nextUp);
    nextFwd.x -= nextUp.x * dotFU;
    nextFwd.y -= nextUp.y * dotFU;
    nextFwd.z -= nextUp.z * dotFU;
    Cesium.Cartesian3.normalize(nextFwd, nextFwd);

    const carto = Cesium.Cartographic.fromCartesian(nextOrigin, undefined, this._cartoScratch) ||
      this._cartoScratch;
    carto.height = this.groundH;
    return { carto, nextForward: nextFwd };
  }

  /**
   * Rotate car forward direction around local Up axis by yawRad (+yawRad = turn right).
   */
  _applyYaw(yawRad) {
    if (Math.abs(yawRad) < 1e-7) return;
    const { up, forward } = this._getSurfaceFrame();
    // Right-hand rotation around -up turns +forward toward +right!
    const q = Cesium.Quaternion.fromAxisAngle(up, -yawRad, this._quatScratch);
    const rotMat = Cesium.Matrix3.fromQuaternion(q, this._rotScratch);
    Cesium.Matrix3.multiplyByVector(rotMat, forward, forward);
    Cesium.Cartesian3.normalize(forward, forward);
  }

  /**
   * Parked car update: gently settles onto real Google 3D street tiles as LOD streams in.
   */
  updateParked(dt) {
    if (this.settleTimer > 0) {
      this.settleTimer -= dt;
      this._sampleTick++;
      if (this._sampleTick >= 14) {
        this._sampleTick = 0;
        this._sampleAndAlignGround(false);
      }
    }

    // Gently damp any residual roll/pitch/speed after player exits
    if (Math.abs(this.vFwd) > 0.05) {
      this.stepPhysics(dt, { throttle: 0, brake: 0.7, steer: 0, handbrake: true });
    } else if (
      Math.abs(this.suspPitch) > 0.001 ||
      Math.abs(this.suspRoll) > 0.001 ||
      this.isBraking
    ) {
      this.vFwd = 0;
      this.vLat = 0;
      this.isBraking = false;
      this.suspPitch *= Math.max(0, 1 - dt * 8);
      this.suspRoll *= Math.max(0, 1 - dt * 8);
      this._syncVisualMatrices();
    }
  }

  _sampleAndAlignGround(isDriving) {
    const stepFront = this._stepGeodesic(this.preset.wheelbase * 0.5, 0);
    const hFront = this.world.sampleGroundHeight(stepFront.carto, [], this.groundH);
    const stepRear = this._stepGeodesic(-this.preset.wheelbase * 0.5, 0);
    const hRear = this.world.sampleGroundHeight(stepRear.carto, [], this.groundH);

    if (Number.isFinite(hFront) && Number.isFinite(hRear)) {
      const avgH = (hFront + hRear) * 0.5;
      const maxJump = isDriving ? 2.5 : 80.0;
      if (!this.hasGroundLock || Math.abs(avgH - this.groundH) < maxJump) {
        this.groundH = this.hasGroundLock
          ? Cesium.Math.lerp(this.groundH, avgH, isDriving ? 0.45 : 0.65)
          : avgH;
        this.hasGroundLock = true;
      }
      const slope = Math.atan2(hFront - hRear, this.preset.wheelbase);
      const clampedSlope = Cesium.Math.clamp(slope, -0.34, 0.34);
      this.slopePitch = Cesium.Math.lerp(this.slopePitch, clampedSlope, 0.35);
      this._syncVisualMatrices();
    } else if (Number.isFinite(hFront)) {
      if (!this.hasGroundLock || Math.abs(hFront - this.groundH) < (isDriving ? 2.5 : 80.0)) {
        this.groundH = hFront;
        this.hasGroundLock = true;
        this._syncVisualMatrices();
      }
    }
  }

  /**
   * Full vehicle dynamics step: engine torque, gearbox, aero drag, slope gravity,
   * Ackermann steering, lateral grip / handbrake drift, suspension weight transfer,
   * and building wall collision.
   */
  stepPhysics(dt, ctrl) {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);
    const p = this.preset;

    const throttle = Cesium.Math.clamp(ctrl.throttle || 0, 0, 1);
    const brakeInput = Cesium.Math.clamp(ctrl.brake || 0, 0, 1);
    const steerInput = Cesium.Math.clamp(ctrl.steer || 0, -1, 1);
    const handbrake = Boolean(ctrl.handbrake);

    const prevVFwd = this.vFwd;
    const speedAbs = Math.abs(this.vFwd);

    // 1. Speed-sensitive Ackermann steering + natural caster self-centering
    const maxSteer = Cesium.Math.lerp(
      Cesium.Math.toRadians(34),
      Cesium.Math.toRadians(9),
      Cesium.Math.clamp(speedAbs / 50, 0, 1)
    );
    const targetSteer = steerInput * maxSteer;
    const steerRate = Math.abs(steerInput) > 0.05 ? 6.5 : 8.5;
    this.steerAngle = Cesium.Math.lerp(this.steerAngle, targetSteer, Math.min(1, safeDt * steerRate));

    // 2. Longitudinal forces (Engine + Brakes + Reverse + Aero Drag + Rolling Resistance + Slope Gravity)
    let aFwd = 0;
    this.isBraking = false;

    if (throttle > 0.02) {
      if (this.vFwd < -0.6) {
        // Braking out of reverse
        aFwd += 13.0 * throttle;
        this.isBraking = true;
      } else {
        // Realistic torque curve tapering gently toward top speed
        const speedFrac = Math.max(0, this.vFwd / p.topSpeedMs);
        const torqueCurve = Math.max(0.08, 1.0 - Math.pow(speedFrac, 1.65));
        aFwd += p.maxAccel * torqueCurve * throttle;
      }
    }

    if (brakeInput > 0.02) {
      if (this.vFwd > 0.6) {
        // Firm hydraulic disc brakes
        aFwd -= 13.5 * brakeInput;
        this.isBraking = true;
      } else {
        // Reverse gear (up to ~34 km/h = 9.5 m/s)
        const revFrac = Math.max(0, -this.vFwd / 9.5);
        aFwd -= 4.2 * Math.max(0.05, 1 - revFrac) * brakeInput;
        this.isBraking = true;
      }
    }

    if (handbrake) {
      this.isBraking = true;
      if (speedAbs > 0.4) {
        aFwd -= Math.sign(this.vFwd) * 5.2;
      }
    }

    // Real aerodynamic drag (0.5 * rho * Cd * A * v^2 / m) + rolling resistance + engine braking
    const aeroDecel = (0.00048 * this.vFwd * speedAbs);
    const rollDecel = speedAbs > 0.05 ? Math.sign(this.vFwd) * (0.32 + (throttle < 0.02 ? 0.55 : 0)) : 0;
    // Real hill slope gravity (-g * sin(slopePitch))
    const slopeGravity = -9.81 * Math.sin(this.slopePitch);

    aFwd += slopeGravity - aeroDecel - rollDecel;
    this.vFwd += aFwd * safeDt;

    // Clean stop deadzone when neither gas nor reverse is pressed
    if (throttle < 0.02 && brakeInput < 0.02 && Math.abs(this.vFwd) < 0.16) {
      this.vFwd = 0;
    }
    this.vFwd = Cesium.Math.clamp(this.vFwd, -10.0, p.topSpeedMs);

    // 3. Bicycle Yaw & Pacejka-Inspired Lateral Slip / Handbrake Drifting
    let yawRate = 0;
    if (Math.abs(this.vFwd) > 0.12) {
      const bicycleYaw = (this.vFwd / p.wheelbase) * Math.tan(this.steerAngle);
      const driftBoost = handbrake && speedAbs > 6.0 ? 1.38 : 1.0;
      yawRate = bicycleYaw * driftBoost;
      this._applyYaw(yawRate * safeDt);
    }

    // Lateral velocity transfer & tire grip recovery
    const centrifugal = this.vFwd * yawRate;
    const lateralGrip = handbrake ? 1.75 : (speedAbs > 24 ? 6.2 : 8.5);
    this.vLat += (centrifugal * (handbrake ? 0.34 : 0.12)) * safeDt;
    this.vLat *= Math.exp(-lateralGrip * safeDt);
    this.vLat = Cesium.Math.clamp(this.vLat, -16, 16);
    this.isDrifting = Math.abs(this.vLat) > 1.8 && speedAbs > 6.0;

    // 4. Advance position on WGS84 with wall/building collision check
    const dFwd = this.vFwd * safeDt;
    const dRight = this.vLat * safeDt;
    const step = this._stepGeodesic(dFwd, dRight);

    this._sampleTick++;
    const sampleStride = this.isMobile ? 4 : 3;
    let blocked = false;

    if (this._sampleTick >= sampleStride || !this.hasGroundLock) {
      this._sampleTick = 0;
      const aheadH = this.world.sampleGroundHeight(step.carto, [], this.groundH);
      if (Number.isFinite(aheadH)) {
        const deltaH = aheadH - this.groundH;
        if (this.hasGroundLock && deltaH > 1.45 && Math.abs(dFwd) > 0.01) {
          // Hit a building wall or tall obstacle -> bounce/damp smoothly instead of clipping inside!
          blocked = true;
          this.vFwd *= -0.22;
          this.vLat *= 0.4;
        } else {
          // Smooth road height & pitch tracking
          this.groundH = this.hasGroundLock
            ? Cesium.Math.lerp(this.groundH, aheadH, 0.55)
            : aheadH;
          this.hasGroundLock = true;

          // Estimate road slope from front vs rear axle
          const rearStep = this._stepGeodesic(-p.wheelbase * 0.5, 0);
          const rearH = this.world.sampleGroundHeight(rearStep.carto, [], this.groundH);
          if (Number.isFinite(rearH)) {
            const rawSlope = Math.atan2(aheadH - rearH, p.wheelbase * 0.5 + Math.abs(dFwd));
            this.slopePitch = Cesium.Math.lerp(
              this.slopePitch,
              Cesium.Math.clamp(rawSlope, -0.32, 0.32),
              0.28
            );
          }
        }
      }
    }

    if (!blocked) {
      this.lonRad = step.carto.longitude;
      this.latRad = step.carto.latitude;
      Cesium.Cartesian3.clone(step.nextForward, this.forwardEcef);
    }

    // 5. Realistic Weight-Transfer Suspension Spring-Damper (Squat, Dive & Body Roll)
    const realAccel = (this.vFwd - prevVFwd) / safeDt;
    const targetPitch = Cesium.Math.clamp(realAccel * 0.0068, -0.065, 0.055);
    const targetRoll = Cesium.Math.clamp(-centrifugal * 0.0075, -0.09, 0.09);

    const kSpring = 42.0;
    const cDamp = 9.5;
    this.suspPitchVel += ((targetPitch - this.suspPitch) * kSpring - this.suspPitchVel * cDamp) * safeDt;
    this.suspPitch += this.suspPitchVel * safeDt;

    this.suspRollVel += ((targetRoll - this.suspRoll) * kSpring - this.suspRollVel * cDamp) * safeDt;
    this.suspRoll += this.suspRollVel * safeDt;

    // 6. Wheel rotation, automatic 6-speed gearbox & RPM calculation
    this.wheelSpin += (this.vFwd / p.wheelR) * safeDt;
    this._updateTransmission(throttle);

    // 7. Sync all GPU primitive transforms
    this._syncVisualMatrices();
  }

  _updateTransmission(throttle) {
    const v = this.vFwd;
    if (v < -0.2) {
      this.gear = 'R';
      this.rpm = Math.round(1100 + Math.min(1, Math.abs(v) / 9.5) * 4600);
      return;
    }
    if (v < 0.2 && throttle < 0.05) {
      this.gear = 'N';
      this.rpm = 880;
      return;
    }

    let g = 1;
    for (let i = 1; i <= 6; i++) {
      if (v <= GEAR_MAX_MS[i] || i === 6) {
        g = i;
        break;
      }
    }
    this.gear = String(g);
    const gMin = g === 1 ? 0 : GEAR_MAX_MS[g - 1] * 0.72;
    const gMax = GEAR_MAX_MS[g];
    const frac = Cesium.Math.clamp((v - gMin) / Math.max(1, gMax - gMin), 0, 1);
    const targetRpm = 1400 + frac * 5500 + throttle * 350;
    this.rpm = Math.round(Cesium.Math.lerp(this.rpm, Math.min(7200, targetRpm), 0.28));
  }

  _syncVisualMatrices() {
    const { origin, up, forward, right } = this._getSurfaceFrame();

    const wf = this._worldFrame;
    wf[0]  = right.x;   wf[1]  = right.y;   wf[2]  = right.z;   wf[3]  = 0;
    wf[4]  = forward.x; wf[5]  = forward.y; wf[6]  = forward.z; wf[7]  = 0;
    wf[8]  = up.x;      wf[9]  = up.y;      wf[10] = up.z;      wf[11] = 0;
    wf[12] = origin.x;  wf[13] = origin.y;  wf[14] = origin.z;  wf[15] = 1;

    // Body matrix with road slope pitch + dynamic weight-transfer pitch & cornering roll
    const totalPitch = this.slopePitch + this.suspPitch;
    const rotPitch = Cesium.Matrix3.fromRotationX(totalPitch, this._rotTmp);
    const rotRoll = Cesium.Matrix3.fromRotationY(this.suspRoll, this._rotTmp2);
    const bodyRot = Cesium.Matrix3.multiply(rotPitch, rotRoll, this._rotScratch);

    const lm = this._localMat;
    lm[0]  = bodyRot[0]; lm[1]  = bodyRot[1]; lm[2]  = bodyRot[2]; lm[3]  = 0;
    lm[4]  = bodyRot[3]; lm[5]  = bodyRot[4]; lm[6]  = bodyRot[5]; lm[7]  = 0;
    lm[8]  = bodyRot[6]; lm[9]  = bodyRot[7]; lm[10] = bodyRot[8]; lm[11] = 0;
    lm[12] = 0;          lm[13] = 0;          lm[14] = 0;          lm[15] = 1;

    Cesium.Matrix4.multiply(wf, lm, this.bodyPrim.modelMatrix);
    if (this.brakePrim) {
      this.brakePrim.show = this.isBraking;
      if (this.isBraking) {
        Cesium.Matrix4.clone(this.bodyPrim.modelMatrix, this.brakePrim.modelMatrix);
      }
    }

    // Road slope pitch matrix for axle plane
    const slopeMat = Cesium.Matrix3.fromRotationX(this.slopePitch, this._rotTmp);
    const spinMat = Cesium.Matrix3.fromRotationX(-this.wheelSpin, this._rotTmp2);

    for (const w of this.wheels) {
      let wRot;
      if (w.isFront) {
        const steerMat = Cesium.Matrix3.fromRotationZ(-this.steerAngle, this._rotScratch);
        const steerSpin = Cesium.Matrix3.multiply(steerMat, spinMat, new Cesium.Matrix3());
        wRot = Cesium.Matrix3.multiply(slopeMat, steerSpin, this._rotScratch);
      } else {
        wRot = Cesium.Matrix3.multiply(slopeMat, spinMat, this._rotScratch);
      }

      const wy = w.y * Math.cos(this.slopePitch);
      const wz = w.z + w.y * Math.sin(this.slopePitch);

      lm[0]  = wRot[0]; lm[1]  = wRot[1]; lm[2]  = wRot[2]; lm[3]  = 0;
      lm[4]  = wRot[3]; lm[5]  = wRot[4]; lm[6]  = wRot[5]; lm[7]  = 0;
      lm[8]  = wRot[6]; lm[9]  = wRot[7]; lm[10] = wRot[8]; lm[11] = 0;
      lm[12] = w.x;     lm[13] = wy;      lm[14] = wz;      lm[15] = 1;

      Cesium.Matrix4.multiply(wf, lm, w.prim.modelMatrix);
    }
  }

  getSpeedKmh() {
    return Math.abs(this.vFwd) * 3.6;
  }

  destroy() {
    for (const p of this.primitives) {
      if (p && !p.isDestroyed()) {
        this.viewer.scene.primitives.remove(p);
      }
    }
    this.primitives = [];
    this.wheels = [];
  }
}

/**
 * Manages roadside vehicle spawning (via OpenStreetMap Overpass API),
 * nearby enter prompts, driving state, and smooth Chase / Hood camera.
 */
export class VehicleManager {
  constructor(viewer, world) {
    this.viewer = viewer;
    this.world = world;

    this.cars = [];
    this.activeCar = null;
    this.nearbyCar = null;
    this.cameraMode = 'chase'; // 'chase' | 'hood'

    this.camYawOffset = 0;
    this.camPitchOffset = -0.16;
    this._lastLookTime = 0;

    this._lastSpawnLat = null;
    this._lastSpawnLon = null;
    this._spawnSeq = 0;
    this._presetIdx = 0;

    this._camPosScratch = new Cesium.Cartesian3();
    this._camDirScratch = new Cesium.Cartesian3();
    this._camUpScratch = new Cesium.Cartesian3();
    this._camOptions = {
      destination: this._camPosScratch,
      orientation: {
        direction: this._camDirScratch,
        up: this._camUpScratch,
      },
    };
  }

  isDriving() {
    return this.activeCar !== null;
  }

  toggleCameraMode() {
    this.cameraMode = this.cameraMode === 'chase' ? 'hood' : 'chase';
    this.camYawOffset = 0;
    this.camPitchOffset = this.cameraMode === 'chase' ? -0.16 : -0.03;
    return this.cameraMode;
  }

  addLookDelta(dYaw, dPitch) {
    this.camYawOffset = Cesium.Math.clamp(this.camYawOffset + dYaw, -Math.PI, Math.PI);
    this.camPitchOffset = Cesium.Math.clamp(this.camPitchOffset + dPitch, -0.75, 0.55);
    this._lastLookTime = performance.now();
  }

  /**
   * Spawn realistic drivable cars parked next to real roads around (latDeg, lonDeg).
   */
  maybeSpawnNear(latDeg, lonDeg, groundH = 15, force = false) {
    if (!Number.isFinite(latDeg) || !Number.isFinite(lonDeg)) return;

    if (!force && this._lastSpawnLat !== null && this._lastSpawnLon !== null) {
      const dLat = (latDeg - this._lastSpawnLat) * 111320;
      const dLon = (lonDeg - this._lastSpawnLon) * 111320 * Math.cos((latDeg * Math.PI) / 180);
      if (Math.hypot(dLat, dLon) < 280) return;
    }

    this._lastSpawnLat = latDeg;
    this._lastSpawnLon = lonDeg;
    const seq = ++this._spawnSeq;

    if (this.world.mode === 'demo') {
      this._spawnDemoRoadCars(latDeg, lonDeg, groundH);
      return;
    }

    this._fetchRoadSpotsAndSpawn(seq, latDeg, lonDeg, groundH);
  }

  _clearNonActiveCars() {
    const keep = [];
    for (const c of this.cars) {
      if (c === this.activeCar) {
        keep.push(c);
      } else {
        c.destroy();
      }
    }
    this.cars = keep;
    this._syncWorldExclusions();
  }

  _syncWorldExclusions() {
    if (this.world && typeof this.world.addExtraHeightExclusions === 'function') {
      const list = [];
      for (const c of this.cars) {
        for (const p of c.primitives) list.push(p);
      }
      this.world.addExtraHeightExclusions(list);
    }
  }

  _spawnDemoRoadCars(centerLat, centerLon, groundH) {
    this._clearNonActiveCars();
    const cosLat = Math.max(0.15, Math.cos((centerLat * Math.PI) / 180));
    const toLatLon = (eastM, northM) => [
      centerLat + northM / 111320,
      centerLon + eastM / (111320 * cosLat),
    ];

    const demoSpots = [
      { e: -4.5, n: -12.6, hdg: Math.PI * 0.5 },
      { e: 7.5,  n: -17.2, hdg: -Math.PI * 0.5 },
      { e: -16.0, n: -12.6, hdg: Math.PI * 0.5 },
    ];

    for (const s of demoSpots) {
      const [la, lo] = toLatLon(s.e, s.n);
      this._createCarAt(la, lo, groundH, s.hdg);
    }
    this._syncWorldExclusions();
  }

  async _fetchRoadSpotsAndSpawn(seq, centerLat, centerLon, groundH) {
    const maxCars = this.world.isMobile ? 4 : 5;
    let spots = null;

    const query =
      `[out:json][timeout:7];` +
      `way(around:220,${centerLat.toFixed(5)},${centerLon.toFixed(5)})` +
      `["highway"~"^(primary|secondary|tertiary|residential|unclassified|living_street|service)$"];` +
      `out geom 18;`;

    for (const endpoint of OVERPASS_ENDPOINTS) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
          body: `data=${encodeURIComponent(query)}`,
        });
        if (!res.ok) continue;
        const data = await res.json();
        if (seq !== this._spawnSeq) return;
        spots = this._extractCurbsideSpots(data?.elements || [], centerLat, centerLon, maxCars);
        if (spots && spots.length > 0) break;
      } catch {
        // Try next mirror or fallback
      }
    }

    if (seq !== this._spawnSeq) return;

    // Fallback: spawn cars neatly near the player if no roads found / Overpass rate-limited
    if (!spots || spots.length === 0) {
      spots = this._buildFallbackSpots(centerLat, centerLon, maxCars);
    }

    this._clearNonActiveCars();
    for (const s of spots) {
      if (this.cars.length >= maxCars) break;
      this._createCarAt(s.lat, s.lon, groundH, s.headingRad);
    }
    this._syncWorldExclusions();
  }

  /**
   * Extract curbside parking spots parallel to real OSM road segments, always
   * prioritizing one convenient spot close to the player (~10–45 m away) plus
   * well-spaced cars along surrounding streets!
   */
  _extractCurbsideSpots(elements, centerLat, centerLon, maxCount) {
    const cosLat = Math.max(0.15, Math.cos((centerLat * Math.PI) / 180));
    const candidates = [];

    for (const el of elements) {
      const geom = el?.geometry;
      if (!Array.isArray(geom) || geom.length < 2) continue;

      for (let i = 0; i < geom.length - 1; i++) {
        const p1 = geom[i];
        const p2 = geom[i + 1];
        const segN = (p2.lat - p1.lat) * 111320;
        const segE = (p2.lon - p1.lon) * 111320 * cosLat;
        const segLen = Math.hypot(segE, segN);
        if (segLen < 6) continue;

        // Midpoint of road segment
        const midLat = (p1.lat + p2.lat) * 0.5;
        const midLon = (p1.lon + p2.lon) * 0.5;

        const headingRad = Math.atan2(segE, segN); // 0 = North, +PI/2 = East
        // Curbside right offset (~2.6 m right of road centerline so parked beside road!)
        const rightE = Math.cos(headingRad) * 2.6;
        const rightN = -Math.sin(headingRad) * 2.6;
        const curbLat = midLat + rightN / 111320;
        const curbLon = midLon + rightE / (111320 * cosLat);

        const distM = Math.hypot(
          (curbLat - centerLat) * 111320,
          (curbLon - centerLon) * 111320 * cosLat
        );

        if (distM >= 7 && distM <= 215) {
          candidates.push({ lat: curbLat, lon: curbLon, headingRad, distM });
        }
      }
    }

    if (candidates.length === 0) return [];
    // Sort nearest first so there's always a drivable car right on the nearest street!
    candidates.sort((a, b) => a.distM - b.distM);

    const chosen = [];
    for (const c of candidates) {
      if (chosen.length >= maxCount) break;
      let tooClose = false;
      for (const prev of chosen) {
        const d = Math.hypot(
          (c.lat - prev.lat) * 111320,
          (c.lon - prev.lon) * 111320 * cosLat
        );
        if (d < 34) {
          tooClose = true;
          break;
        }
      }
      if (!tooClose) chosen.push(c);
    }

    return chosen;
  }

  _buildFallbackSpots(centerLat, centerLon, maxCount) {
    const cosLat = Math.max(0.15, Math.cos((centerLat * Math.PI) / 180));
    const offsets = [
      { e: 5.5, n: 10.0, hdg: 0 },
      { e: -7.5, n: 28.0, hdg: Math.PI },
      { e: 18.0, n: -14.0, hdg: Math.PI * 0.5 },
      { e: -22.0, n: -24.0, hdg: -Math.PI * 0.5 },
    ];
    return offsets.slice(0, maxCount).map((o) => ({
      lat: centerLat + o.n / 111320,
      lon: centerLon + o.e / (111320 * cosLat),
      headingRad: o.hdg,
    }));
  }

  _createCarAt(latDeg, lonDeg, approxH, headingRad) {
    const preset = CAR_PRESETS[this._presetIdx++ % CAR_PRESETS.length];
    const latRad = Cesium.Math.toRadians(latDeg);
    const lonRad = Cesium.Math.toRadians(lonDeg);
    const sampled = this.world.sampleGroundHeight(
      new Cesium.Cartographic(lonRad, latRad, 0),
      [],
      approxH
    );
    const h = Number.isFinite(sampled) ? sampled : approxH;
    const car = new DrivableCar(this.viewer, this.world, preset, latRad, lonRad, h, headingRad);
    this.cars.push(car);
    return car;
  }

  /**
   * Spawn a fresh drivable car directly ~7 m ahead of the player (for Teleport/Quick-Spawn button).
   */
  spawnCarInFrontOfPlayer(player) {
    const { origin, up, forward, right } = player._getSurfaceFrame();
    const pos = new Cesium.Cartesian3(
      origin.x + forward.x * 6.5 + right.x * 2.2,
      origin.y + forward.y * 6.5 + right.y * 2.2,
      origin.z + forward.z * 6.5 + right.z * 2.2
    );
    const carto = Cesium.Cartographic.fromCartesian(pos);
    if (!carto) return null;

    // Derive compass heading of player's forward vector
    const north = new Cesium.Cartesian3(-up.x * up.z, -up.y * up.z, 1 - up.z * up.z);
    Cesium.Cartesian3.normalize(north, north);
    const east = Cesium.Cartesian3.cross(north, up, new Cesium.Cartesian3());
    Cesium.Cartesian3.normalize(east, east);
    const headingRad = Math.atan2(
      Cesium.Cartesian3.dot(forward, east),
      Cesium.Cartesian3.dot(forward, north)
    );

    const car = this._createCarAt(
      Cesium.Math.toDegrees(carto.latitude),
      Cesium.Math.toDegrees(carto.longitude),
      player.feetHeight,
      headingRad
    );
    this._syncWorldExclusions();
    return car;
  }

  /**
   * Enter the nearest car (within 6.5 m) or exit the currently driven car.
   */
  toggleEnterExit(player) {
    if (this.activeCar) {
      // Exit car cleanly right beside the driver's left door
      const car = this.activeCar;
      const { origin, right, forward } = car._getSurfaceFrame();
      const exitPos = new Cesium.Cartesian3(
        origin.x - right.x * 2.1,
        origin.y - right.y * 2.1,
        origin.z - right.z * 2.1
      );
      const exitCarto = Cesium.Cartographic.fromCartesian(exitPos);
      if (exitCarto) {
        player.lonRad = exitCarto.longitude;
        player.latRad = exitCarto.latitude;
        player.feetHeight = car.groundH;
        player.targetGroundHeight = car.groundH;
        player.hasGroundLock = true;
        player.isGrounded = true;
        player.verticalVelocity = 0;
        Cesium.Cartesian3.clone(forward, player.forwardEcef);
        player.pitchRad = 0;
      }
      this.activeCar = null;
      return { action: 'exited', car };
    }

    if (this.nearbyCar && player.scale <= 3.0) {
      // Reset player cleanly to 180 cm scale and enter the car!
      player.resetToHumanSize();
      player.flyMode = false;
      player.landingState = null;
      player.avatar.setVisible(false);
      this.activeCar = this.nearbyCar;
      this.camYawOffset = 0;
      this.camPitchOffset = this.cameraMode === 'chase' ? -0.16 : -0.03;
      this._lastLookTime = 0;
      return { action: 'entered', car: this.activeCar };
    }

    return null;
  }

  /**
   * Force exit when teleporting away to a new city.
   */
  forceExit() {
    this.activeCar = null;
  }

  /**
   * Per-frame update for driving physics, parked car ground settling, nearby prompt detection,
   * and smooth Chase / Hood camera tracking.
   */
  update(dt, input, player) {
    // 1. Update parked cars
    for (const car of this.cars) {
      if (car !== this.activeCar) {
        car.updateParked(dt);
      }
    }

    // 2. If driving, run active car physics, sync player telemetry, and apply car camera!
    if (this.activeCar) {
      this.nearbyCar = null;
      const car = this.activeCar;
      car.stepPhysics(dt, {
        throttle: input.driveThrottle,
        brake: input.driveBrake,
        steer: input.right,
        handbrake: input.jumpHeld,
      });

      // Keep player synced to the car so weather, sun/moon, compass & multiplayer track seamlessly!
      player.latRad = car.latRad;
      player.lonRad = car.lonRad;
      player.feetHeight = car.groundH;
      player.targetGroundHeight = car.groundH;
      player.currentSpeedMs = Math.abs(car.vFwd);
      Cesium.Cartesian3.clone(car.forwardEcef, player.forwardEcef);

      // Gently re-center free camera look behind the car after 2.2s while driving
      if (Math.abs(car.vFwd) > 1.5 && performance.now() - this._lastLookTime > 2200) {
        const recenter = Math.min(1, dt * 2.4);
        this.camYawOffset = Cesium.Math.lerp(this.camYawOffset, 0, recenter);
        const defPitch = this.cameraMode === 'chase' ? -0.16 : -0.03;
        this.camPitchOffset = Cesium.Math.lerp(this.camPitchOffset, defPitch, recenter);
      }

      this._applyCarCamera(car);
      return;
    }

    // 3. On foot (at normal human scale): detect closest car within 6.5 m for "Drive" prompt
    let closest = null;
    let closestDist = 6.5;
    if (player.scale <= 3.0) {
      const cosLat = Math.max(0.15, Math.cos(player.latRad));
      for (const car of this.cars) {
        const dN = (car.latRad - player.latRad) * 6371000;
        const dE = (car.lonRad - player.lonRad) * 6371000 * cosLat;
        const dist = Math.hypot(dN, dE);
        if (dist < closestDist) {
          closestDist = dist;
          closest = car;
        }
      }
    }
    this.nearbyCar = closest;
  }

  _applyCarCamera(car) {
    const { origin, up, forward, right } = car._getSurfaceFrame();
    const frustum = this.viewer.camera.frustum;
    frustum.near = 0.25;
    frustum.far = 180000;
    if (this.viewer.scene.fog) {
      this.viewer.scene.fog.density = 0.000024;
    }
    this.world.updateRealWorldSun(car.latRad, car.lonRad, 1.0);

    // Rotate view direction by user's free-look yaw & pitch offsets
    const cosY = Math.cos(this.camYawOffset);
    const sinY = Math.sin(this.camYawOffset);
    const lookFwdX = forward.x * cosY + right.x * sinY;
    const lookFwdY = forward.y * cosY + right.y * sinY;
    const lookFwdZ = forward.z * cosY + right.z * sinY;

    const camPos = this._camPosScratch;
    const camDir = this._camDirScratch;
    const camUp = this._camUpScratch;

    if (this.cameraMode === 'hood') {
      // First-person driver view right over the hood & windshield!
      const lift = 1.24 + car.preset.bodyLift;
      const fwdOff = 0.28;
      camPos.x = origin.x + forward.x * fwdOff + up.x * lift;
      camPos.y = origin.y + forward.y * fwdOff + up.y * lift;
      camPos.z = origin.z + forward.z * fwdOff + up.z * lift;

      const pitch = this.camPitchOffset + car.slopePitch + car.suspPitch * 0.5;
      const cosP = Math.cos(pitch);
      const sinP = Math.sin(pitch);
      camDir.x = lookFwdX * cosP + up.x * sinP;
      camDir.y = lookFwdY * cosP + up.y * sinP;
      camDir.z = lookFwdZ * cosP + up.z * sinP;
      Cesium.Cartesian3.normalize(camDir, camDir);

      camUp.x = up.x * cosP - lookFwdX * sinP;
      camUp.y = up.y * cosP - lookFwdY * sinP;
      camUp.z = up.z * cosP - lookFwdZ * sinP;
      Cesium.Cartesian3.normalize(camUp, camUp);
    } else {
      // Cinematic Chase Cam behind the car (slight dynamic pull-back at high speed!)
      const speedPull = Math.min(1.6, Math.abs(car.vFwd) * 0.032);
      const distBack = 6.9 + speedPull;
      const heightUp = 2.35 + car.preset.bodyLift + Math.max(0, -this.camPitchOffset * 2.5);

      camPos.x = origin.x - lookFwdX * distBack + up.x * heightUp;
      camPos.y = origin.y - lookFwdY * distBack + up.y * heightUp;
      camPos.z = origin.z - lookFwdZ * distBack + up.z * heightUp;

      // Aim smoothly at the car's roof/hood ahead
      const targetX = origin.x + forward.x * 1.4 + up.x * (1.05 + car.preset.bodyLift);
      const targetY = origin.y + forward.y * 1.4 + up.y * (1.05 + car.preset.bodyLift);
      const targetZ = origin.z + forward.z * 1.4 + up.z * (1.05 + car.preset.bodyLift);

      camDir.x = targetX - camPos.x;
      camDir.y = targetY - camPos.y;
      camDir.z = targetZ - camPos.z;
      Cesium.Cartesian3.normalize(camDir, camDir);

      // Orthonormalize camUp perpendicular to camDir
      const dotUD = up.x * camDir.x + up.y * camDir.y + up.z * camDir.z;
      camUp.x = up.x - camDir.x * dotUD;
      camUp.y = up.y - camDir.y * dotUD;
      camUp.z = up.z - camDir.z * dotUD;
      Cesium.Cartesian3.normalize(camUp, camUp);
    }

    this.viewer.camera.setView(this._camOptions);
  }

  getDriveTelemetry() {
    if (!this.activeCar) return null;
    const c = this.activeCar;
    return {
      label: c.preset.label,
      speedKmh: Math.round(c.getSpeedKmh()),
      gear: c.gear,
      rpm: c.rpm,
      rpmFrac: Cesium.Math.clamp((c.rpm - 800) / 6400, 0, 1),
      isDrifting: c.isDrifting,
      camMode: this.cameraMode,
    };
  }
}
