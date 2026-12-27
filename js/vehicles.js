/**
 * WalkTheWorld — Rough Everyday Drivable Cars, Authentic Clunker Physics & Roadside Spawner
 *
 * - Queries OpenStreetMap Overpass API (with highway & lanes tags) so cars park
 *   right NEXT TO the road (true road half-width + curb offset, never in the middle
 *   of driving lanes and never clipped into buildings).
 * - Sculpted rough 1990s–2000s everyday beater/junker cars: faded paint, mismatched
 *   salvage-yard doors/fenders/hoods, rust patches, scuffed plastic bumpers, bare
 *   black steelie rims, yellowish halogen headlights, sagging exhausts & worn shocks.
 * - Rock-solid vehicle physics:
 *     * Automatic hill-hold & zero-velocity lock on entry (never rolls backward!)
 *     * Smooth photogrammetry bump tolerance (no reverse-bounce on street ridges)
 *     * Sluggish realistic 4-cyl torque, 4/5-speed clunky gearbox, bouncy worn struts
 *     * Speed-sensitive Ackermann steering, handbrake drifting, active brake lights
 */

const Cesium = window.Cesium;

const OVERPASS_URLS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

const BEATER_PRESETS = [
  {
    type: 'hatch',
    label: "'94 Rusty Hatchback",
    color: '#9b917c',       // Sun-faded beige
    accent: '#7a7261',
    mismatchColor: '#525b66', // Primer-grey salvage fender/hood
    mismatchPart: 'hood',
    rustColor: '#6e371f',
    mass: 1120,
    maxAccel: 3.9,
    topSpeedMs: 36.5,       // ~131 km/h
    wheelbase: 2.52,
    trackHalf: 0.78,
    wheelR: 0.30,
    bodyLift: 0.0,
    roofHeight: 1.38,
    gears: 5,
  },
  {
    type: 'sedan',
    label: "'97 Beat-Up Sedan",
    color: '#88919a',       // Dull oxidized silver
    accent: '#68717a',
    mismatchColor: '#6d2e33', // Salvage-yard maroon door
    mismatchPart: 'doorL',
    rustColor: '#69341d',
    mass: 1290,
    maxAccel: 3.7,
    topSpeedMs: 38.0,       // ~137 km/h
    wheelbase: 2.66,
    trackHalf: 0.80,
    wheelR: 0.31,
    bodyLift: 0.01,
    roofHeight: 1.40,
    gears: 4,
  },
  {
    type: 'wagon',
    label: "'92 Old Station Wagon",
    color: '#4c5e4f',       // Weathered dull green
    accent: '#39473b',
    mismatchColor: '#8d8774', // Faded tan tailgate
    mismatchPart: 'trunk',
    rustColor: '#753b21',
    mass: 1460,
    maxAccel: 3.4,
    topSpeedMs: 34.5,       // ~124 km/h
    wheelbase: 2.74,
    trackHalf: 0.82,
    wheelR: 0.32,
    bodyLift: 0.02,
    roofHeight: 1.46,
    gears: 4,
  },
  {
    type: 'pickup',
    label: "'95 Clunker Pickup",
    color: '#556a7d',       // Dusty work-truck blue
    accent: '#3e4f5e',
    mismatchColor: '#787e85', // Bare primer hood
    mismatchPart: 'hood',
    rustColor: '#7c3d20',
    mass: 1680,
    maxAccel: 3.5,
    topSpeedMs: 33.5,       // ~121 km/h
    wheelbase: 2.90,
    trackHalf: 0.85,
    wheelR: 0.36,
    bodyLift: 0.10,
    roofHeight: 1.62,
    gears: 5,
  },
  {
    type: 'van',
    label: "'99 Faded Minivan",
    color: '#6e3f45',       // Sun-peeled maroon
    accent: '#542e33',
    mismatchColor: '#948d88', // Peeling clearcoat roof
    mismatchPart: 'roof',
    rustColor: '#6b351e',
    mass: 1620,
    maxAccel: 3.2,
    topSpeedMs: 33.0,       // ~119 km/h
    wheelbase: 2.84,
    trackHalf: 0.84,
    wheelR: 0.33,
    bodyLift: 0.04,
    roofHeight: 1.68,
    gears: 4,
  },
  {
    type: 'sedan',
    label: "'93 Boxy Junk Sedan",
    color: '#99864c',       // Faded mustard ochre
    accent: '#786838',
    mismatchColor: '#bfc6ce', // Mismatched white trunk
    mismatchPart: 'trunk',
    rustColor: '#6d351d',
    mass: 1240,
    maxAccel: 3.6,
    topSpeedMs: 35.5,       // ~128 km/h
    wheelbase: 2.62,
    trackHalf: 0.79,
    wheelR: 0.30,
    bodyLift: 0.0,
    roofHeight: 1.39,
    gears: 4,
  },
];

// Old 4/5-speed everyday automatic gearbox bands (m/s)
const GEAR_MAX_MS = [0, 10.5, 18.5, 27.5, 35.5, 42.0];

function makeBoxInstance(sx, sy, sz, tx, ty, tz, colorCss, rotXRad = 0, rotZRad = 0) {
  let m = Cesium.Matrix4.fromTranslation(new Cesium.Cartesian3(tx, ty, tz));
  if (rotXRad !== 0 || rotZRad !== 0) {
    let r = Cesium.Matrix3.IDENTITY;
    if (rotZRad !== 0) r = Cesium.Matrix3.fromRotationZ(rotZRad);
    if (rotXRad !== 0) {
      const rx = Cesium.Matrix3.fromRotationX(rotXRad);
      r = rotZRad !== 0 ? Cesium.Matrix3.multiply(r, rx, new Cesium.Matrix3()) : rx;
    }
    const rm = Cesium.Matrix4.fromRotationTranslation(r);
    m = Cesium.Matrix4.multiply(m, rm, new Cesium.Matrix4());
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

function makeWheelCylinder(length, radius, tx, colorCss) {
  const rotY = Cesium.Matrix3.fromRotationY(Math.PI * 0.5);
  const m = Cesium.Matrix4.fromRotationTranslation(rotY, new Cesium.Cartesian3(tx, 0, 0));
  return new Cesium.GeometryInstance({
    geometry: new Cesium.CylinderGeometry({
      length,
      topRadius: radius,
      bottomRadius: radius,
      slices: 16,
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
 * Single rough 1990s everyday beater car with worn bouncy suspension & realistic physics.
 */
class DrivableCar {
  constructor(viewer, world, preset, latRad, lonRad, groundH, headingRad, seedIdx = 0) {
    this.viewer = viewer;
    this.world = world;
    this.preset = preset;
    this.seedIdx = seedIdx;
    this.isMobile = world.isMobile;

    this.latRad = latRad;
    this.lonRad = lonRad;
    this.groundH = groundH;
    this.hasGroundLock = false;
    this.settleTimer = 10.0;

    // Singularity-free ECEF forward tangent vector
    this.forwardEcef = new Cesium.Cartesian3(0, 0, 1);
    this._initForwardFromHeading(headingRad);

    // Physics state (always starts strictly stationary!)
    this.vFwd = 0;
    this.vLat = 0;
    this.steerAngle = 0;
    this.wheelSpin = 0;
    this.slopePitch = 0;
    this.suspPitch = 0;
    this.suspPitchVel = 0;
    this.suspRoll = 0;
    this.suspRollVel = 0;
    this.idleRattlePhase = Math.random() * Math.PI * 2;
    this.gear = 'N';
    this.rpm = 820;
    this.isBraking = false;
    this.isDrifting = false;

    this._sampleTick = 0;

    // Reusable scratch math objects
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
    this.wheels = [];

    this._buildRoughBeaterMeshes();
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
      shadows: this.world?.quality === 'high' ? Cesium.ShadowMode.ENABLED : Cesium.ShadowMode.DISABLED,
      allowPicking: false,
      asynchronous: false,
      show,
    });
    this.viewer.scene.primitives.add(p);
    this.primitives.push(p);
    return p;
  }

  /**
   * Build a rough, boxy, weathered 1990s everyday junker car with mismatched panels,
   * rust spots, scuffed unpainted bumpers, dim yellow halogen headlights & bare steel wheels.
   */
  _buildRoughBeaterMeshes() {
    const p = this.preset;
    const paint = p.color;
    const paintDark = p.accent;
    const mismatch = p.mismatchColor;
    const rust = p.rustColor;
    const z0 = p.bodyLift;

    const plasticBumper = '#2b2f36';
    const dustyGlass = '#1e2733';
    const rustDark = '#4f2616';
    const halogen = '#fef08a'; // Warm dim old yellowish halogen headlights
    const oldRed = '#8f2424';
    const amber = '#b45309';

    const isHatch = p.type === 'hatch';
    const isWagon = p.type === 'wagon';
    const isPickup = p.type === 'pickup';
    const isVan = p.type === 'van';

    const bodyLen = isHatch ? 3.92 : isPickup ? 4.65 : isVan ? 4.55 : isWagon ? 4.48 : 4.28;
    const halfLen = bodyLen * 0.5;
    const bodyW = isPickup || isVan ? 1.78 : 1.70;

    const bodyParts = [
      // Rusty dark underbody frame & scuffed rocker sills
      makeBoxInstance(bodyW - 0.08, bodyLen - 0.12, 0.14, 0, 0, 0.25 + z0, '#1e2024'),
      // Scuffed matte unpainted black/grey front & rear plastic bumpers (slightly crooked/rough!)
      makeBoxInstance(bodyW + 0.04, 0.22, 0.24, 0, halfLen + 0.04, 0.38 + z0, plasticBumper),
      makeBoxInstance(bodyW + 0.04, 0.22, 0.24, 0, -halfLen - 0.04, 0.39 + z0, plasticBumper, 0, 0.015),
      // Rub-strips along both doors (classic 90s everyday economy car trim)
      makeBoxInstance(bodyW + 0.05, bodyLen * 0.62, 0.055, 0, -0.05, 0.50 + z0, plasticBumper),

      // Boxy lower body tub
      makeBoxInstance(bodyW, bodyLen, 0.46, 0, 0, 0.56 + z0, paint),

      // Front hood panel (sometimes mismatched salvage-yard primer!)
      makeBoxInstance(
        bodyW - 0.04,
        isVan ? 0.88 : 1.24,
        0.12,
        0,
        halfLen - (isVan ? 0.46 : 0.64),
        0.79 + z0,
        p.mismatchPart === 'hood' ? mismatch : paint,
        -0.06
      ),
      // Old horizontal slatted front grille
      makeBoxInstance(bodyW * 0.52, 0.06, 0.16, 0, halfLen + 0.01, 0.60 + z0, '#17191d'),

      // Rusty lower fender / rocker patches (gives genuine rough junker patina!)
      makeBoxInstance(0.05, 0.64, 0.16, -bodyW * 0.5 - 0.005, -0.78, 0.38 + z0, rust),
      makeBoxInstance(0.05, 0.48, 0.14,  bodyW * 0.5 + 0.005,  0.72, 0.39 + z0, rust),
      makeBoxInstance(0.05, 0.36, 0.12, -bodyW * 0.5 - 0.005,  0.96, 0.46 + z0, rustDark),
      makeBoxInstance(0.42, 0.28, 0.04,  0.38, halfLen - 0.34, 0.85 + z0, rust),

      // Mismatched driver door panel on beaten sedans
      ...(p.mismatchPart === 'doorL'
        ? [makeBoxInstance(0.06, 1.08, 0.42, -bodyW * 0.5 - 0.005, 0.08, 0.57 + z0, mismatch)]
        : []),

      // Old boxy side mirrors (cheap black plastic)
      makeBoxInstance(0.18, 0.11, 0.10, -bodyW * 0.5 - 0.09, 0.48, 0.89 + z0, plasticBumper),
      makeBoxInstance(0.18, 0.11, 0.10,  bodyW * 0.5 + 0.09, 0.48, 0.89 + z0, plasticBumper),

      // Slightly sagging single rusted exhaust pipe hanging at back-right
      makeBoxInstance(0.07, 0.26, 0.07, 0.52, -halfLen - 0.08, 0.24 + z0, '#5c4b42', 0.12),

      // Boxy 1990s yellowish halogen headlights + amber corner blinkers
      makeBoxInstance(0.28, 0.06, 0.14, -bodyW * 0.33, halfLen + 0.01, 0.62 + z0, halogen),
      makeBoxInstance(0.28, 0.06, 0.14,  bodyW * 0.33, halfLen + 0.01, 0.62 + z0, halogen),
      makeBoxInstance(0.10, 0.06, 0.14, -bodyW * 0.46, halfLen + 0.005, 0.62 + z0, amber),
      makeBoxInstance(0.10, 0.06, 0.14,  bodyW * 0.46, halfLen + 0.005, 0.62 + z0, amber),

      // Rectangular old-school taillights & bent white license plate
      makeBoxInstance(0.32, 0.06, 0.15, -bodyW * 0.34, -halfLen - 0.01, 0.64 + z0, oldRed),
      makeBoxInstance(0.32, 0.06, 0.15,  bodyW * 0.34, -halfLen - 0.01, 0.64 + z0, oldRed),
      makeBoxInstance(0.36, 0.04, 0.15, 0, -halfLen - 0.02, 0.56 + z0, '#d8dee6', 0, -0.04),
    ];

    if (isPickup) {
      // Pickup truck: boxy 2-door cab + open rusty flatbed cargo walls!
      bodyParts.push(
        // Cab glass & boxy roof
        makeBoxInstance(bodyW - 0.14, 1.32, 0.62, 0, 0.36, 1.12 + z0, dustyGlass),
        makeBoxInstance(bodyW - 0.10, 1.24, 0.10, 0, 0.32, 1.46 + z0, paint),
        makeBoxInstance(bodyW - 0.16, 0.54, 0.06, 0, 1.04, 1.08 + z0, dustyGlass, -0.62),
        // Open pickup cargo bed floor (dark rusted steel) & bed side walls + tailgate
        makeBoxInstance(bodyW - 0.14, 1.88, 0.08, 0, -1.32, 0.56 + z0, '#2a2422'),
        makeBoxInstance(0.12, 1.94, 0.44, -bodyW * 0.5 + 0.06, -1.34, 0.78 + z0, paint),
        makeBoxInstance(0.12, 1.94, 0.44,  bodyW * 0.5 - 0.06, -1.34, 0.78 + z0, paint),
        makeBoxInstance(bodyW - 0.04, 0.10, 0.44, 0, -halfLen + 0.05, 0.78 + z0, paintDark),
        // Rust patch on tailgate
        makeBoxInstance(0.62, 0.04, 0.16, -0.22, -halfLen - 0.01, 0.76 + z0, rust)
      );
    } else if (isVan) {
      // Boxy 1990s Minivan
      bodyParts.push(
        makeBoxInstance(bodyW - 0.12, 3.24, 0.66, 0, -0.46, 1.16 + z0, dustyGlass),
        makeBoxInstance(bodyW - 0.08, 3.06, 0.12, 0, -0.52, 1.52 + z0, p.mismatchPart === 'roof' ? mismatch : paint),
        makeBoxInstance(bodyW - 0.14, 0.76, 0.07, 0, 1.26, 1.14 + z0, dustyGlass, -0.68),
        // Sun-peeled oxidized roof blotch
        makeBoxInstance(0.95, 1.35, 0.03, 0.12, -0.40, 1.59 + z0, '#9c8b89')
      );
    } else {
      // Boxy 90s Hatchback, Sedan, or Station Wagon greenhouse
      const cabLen = isWagon ? 2.52 : isHatch ? 2.02 : 1.86;
      const cabY = isWagon ? -0.56 : isHatch ? -0.44 : -0.24;
      const cabH = isWagon ? 0.58 : 0.54;
      bodyParts.push(
        makeBoxInstance(bodyW - 0.18, cabLen, cabH, 0, cabY, 1.07 + z0, dustyGlass),
        // Flat boxy 90s roof + sun-faded oxidized patch
        makeBoxInstance(bodyW - 0.14, cabLen - 0.16, 0.09, 0, cabY - 0.04, 1.35 + z0, paint),
        makeBoxInstance(0.82, 0.92, 0.025, -0.10, cabY, 1.40 + z0, '#8a867c'),
        // Sloped windshield
        makeBoxInstance(bodyW - 0.20, 0.68, 0.07, 0, cabY + cabLen * 0.5 + 0.12, 1.04 + z0, dustyGlass, -0.58),
        // Rear glass
        makeBoxInstance(
          bodyW - 0.20,
          isWagon || isHatch ? 0.56 : 0.66,
          0.07,
          0,
          cabY - cabLen * 0.5 - 0.08,
          1.04 + z0,
          dustyGlass,
          isWagon || isHatch ? 0.78 : 0.52
        )
      );

      // Trunk lid (for sedans/wagons — sometimes mismatched salvage lid!)
      if (!isHatch) {
        bodyParts.push(
          makeBoxInstance(
            bodyW - 0.06,
            isWagon ? 0.14 : 0.88,
            isWagon ? 0.44 : 0.12,
            0,
            isWagon ? -halfLen + 0.06 : -halfLen + 0.46,
            isWagon ? 0.72 + z0 : 0.81 + z0,
            p.mismatchPart === 'trunk' ? mismatch : paint
          )
        );
      }

      // Old rusty roof rack on station wagon
      if (isWagon) {
        bodyParts.push(
          makeBoxInstance(0.05, 1.9, 0.06, -0.58, -0.6, 1.43 + z0, '#3a3d42'),
          makeBoxInstance(0.05, 1.9, 0.06,  0.58, -0.6, 1.43 + z0, '#3a3d42'),
          makeBoxInstance(1.22, 0.06, 0.05, 0, -0.15, 1.45 + z0, '#3a3d42'),
          makeBoxInstance(1.22, 0.06, 0.05, 0, -1.05, 1.45 + z0, '#3a3d42')
        );
      }
    }

    this.bodyPrim = this._createPrimitive(bodyParts, true);

    // Active Bright Red Brake Lights (only illuminated when braking / reversing)
    this.brakePrim = this._createPrimitive(
      [
        makeBoxInstance(0.35, 0.05, 0.16, -bodyW * 0.34, -halfLen - 0.025, 0.64 + z0, '#ff2626'),
        makeBoxInstance(0.35, 0.05, 0.16,  bodyW * 0.34, -halfLen - 0.025, 0.64 + z0, '#ff2626'),
      ],
      false
    );

    // 4 Rough Everyday Wheels: cheap bare black steelies (with 1 missing silver hubcap for authenticity!)
    const wheelR = p.wheelR;
    const halfWB = p.wheelbase * 0.5;
    const trackX = p.trackHalf;
    const wheelCoords = [
      { x: -trackX, y:  halfWB, z: wheelR, isFront: true,  hasHubcap: (this.seedIdx % 2 === 0) },
      { x:  trackX, y:  halfWB, z: wheelR, isFront: true,  hasHubcap: true },
      { x: -trackX, y: -halfWB, z: wheelR, isFront: false, hasHubcap: true },
      { x:  trackX, y: -halfWB, z: wheelR, isFront: false, hasHubcap: false }, // Missing rear hubcap!
    ];

    for (const wc of wheelCoords) {
      const sign = wc.x < 0 ? -1 : 1;
      const rimCol = wc.hasHubcap ? '#9ca3af' : '#1b1f26';
      const wheelInstances = [
        makeWheelCylinder(0.21, wheelR, 0, '#14171c'),
        makeWheelCylinder(0.225, wheelR * 0.60, sign * 0.008, rimCol),
        // Crossed steelie cutout bars so wheel spin is clearly visible
        makeBoxInstance(0.235, wheelR * 0.96, 0.042, sign * 0.01, 0, 0, '#2c313a'),
        makeBoxInstance(0.235, 0.042, wheelR * 0.96, sign * 0.01, 0, 0, '#2c313a'),
        // Slightly rusty center lug nut cap
        makeWheelCylinder(0.24, wheelR * 0.16, sign * 0.012, '#5c3c28'),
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

  _applyYaw(yawRad) {
    if (Math.abs(yawRad) < 1e-7) return;
    const { up, forward } = this._getSurfaceFrame();
    const q = Cesium.Quaternion.fromAxisAngle(up, -yawRad, this._quatScratch);
    const rotMat = Cesium.Matrix3.fromQuaternion(q, this._rotScratch);
    Cesium.Matrix3.multiplyByVector(rotMat, forward, forward);
    Cesium.Cartesian3.normalize(forward, forward);
  }

  updateParked(dt) {
    if (this.settleTimer > 0) {
      this.settleTimer -= dt;
      this._sampleTick++;
      if (this._sampleTick >= 14) {
        this._sampleTick = 0;
        this._sampleAndAlignGround(false);
      }
    }

    if (Math.abs(this.vFwd) > 0.08) {
      this.stepPhysics(dt, { throttle: 0, brake: 0.75, steer: 0, handbrake: true });
    } else if (
      Math.abs(this.suspPitch) > 0.001 ||
      Math.abs(this.suspRoll) > 0.001 ||
      this.isBraking
    ) {
      this.vFwd = 0;
      this.vLat = 0;
      this.isBraking = false;
      this.suspPitch *= Math.max(0, 1 - dt * 6);
      this.suspRoll *= Math.max(0, 1 - dt * 6);
      this._syncVisualMatrices();
    }
  }

  _sampleAndAlignGround(isDriving) {
    const stepFront = this._stepGeodesic(this.preset.wheelbase * 0.5, 0);
    const hFrontRaw = this.world.sampleGroundHeight(stepFront.carto, [], this.groundH);
    const stepRear = this._stepGeodesic(-this.preset.wheelbase * 0.5, 0);
    const hRearRaw = this.world.sampleGroundHeight(stepRear.carto, [], this.groundH);

    // If a parked/settling car is under a tree canopy, prefer the road below the canopy!
    const resolveHeight = (carto, rawH) => {
      if (this.hasGroundLock && Number.isFinite(rawH) && (rawH - this.groundH) > 1.1) {
        const under = this.world.sampleGroundBelow(carto, this.groundH + 1.65);
        if (Number.isFinite(under) && Math.abs(under - this.groundH) < 1.5) return under;
        return undefined; // Ignore overhead tree canopy
      }
      return rawH;
    };

    const hFront = resolveHeight(stepFront.carto, hFrontRaw);
    const hRear = resolveHeight(stepRear.carto, hRearRaw);

    if (Number.isFinite(hFront) && Number.isFinite(hRear)) {
      const avgH = (hFront + hRear) * 0.5;
      const maxJump = isDriving ? 1.0 : 80.0;
      if (!this.hasGroundLock || Math.abs(avgH - this.groundH) < maxJump) {
        this.groundH = this.hasGroundLock
          ? Cesium.Math.lerp(this.groundH, avgH, isDriving ? 0.45 : 0.65)
          : avgH;
        this.hasGroundLock = true;
      }
      if (Math.abs(hFront - hRear) < 1.3) {
        const slope = Math.atan2(hFront - hRear, this.preset.wheelbase);
        const clampedSlope = Cesium.Math.clamp(slope, -0.18, 0.18);
        this.slopePitch = Cesium.Math.lerp(this.slopePitch, clampedSlope, 0.30);
      }
      this._syncVisualMatrices();
    } else if (Number.isFinite(hFront)) {
      if (!this.hasGroundLock || Math.abs(hFront - this.groundH) < (isDriving ? 1.0 : 80.0)) {
        this.groundH = hFront;
        this.hasGroundLock = true;
        this._syncVisualMatrices();
      }
    }
  }

  /**
   * Rough everyday-car physics with automatic hill-hold (never rolls backward on entry!),
   * bouncy worn struts, subtle old-engine idle rattle, Ackermann steering & handbrake drift.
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

    // 1. Speed-sensitive Ackermann steering + caster return
    const maxSteer = Cesium.Math.lerp(
      Cesium.Math.toRadians(34),
      Cesium.Math.toRadians(11),
      Cesium.Math.clamp(speedAbs / 34, 0, 1)
    );
    const targetSteer = steerInput * maxSteer;
    const steerRate = Math.abs(steerInput) > 0.05 ? 5.8 : 7.8;
    this.steerAngle = Cesium.Math.lerp(this.steerAngle, targetSteer, Math.min(1, safeDt * steerRate));

    // 2. Automatic hill-hold when stopped with no pedals pressed -> NEVER rolls backward!
    const noPedals = throttle < 0.02 && brakeInput < 0.02;
    this.isBraking = false;

    if (noPedals && speedAbs < 0.75) {
      this.vFwd = 0;
      this.vLat = 0;
    } else {
      let aFwd = 0;

      if (throttle > 0.02) {
        if (this.vFwd < -0.5) {
          aFwd += 11.0 * throttle;
          this.isBraking = true;
        } else {
          const speedFrac = Math.max(0, this.vFwd / p.topSpeedMs);
          const torqueCurve = Math.max(0.06, 1.0 - Math.pow(speedFrac, 1.45));
          aFwd += p.maxAccel * torqueCurve * throttle;
        }
      }

      if (brakeInput > 0.02) {
        if (this.vFwd > 0.5) {
          // Slightly softer older-car brakes
          aFwd -= 10.8 * brakeInput;
          this.isBraking = true;
        } else {
          // Reverse gear (up to ~28 km/h = 7.8 m/s)
          const revFrac = Math.max(0, -this.vFwd / 7.8);
          aFwd -= 3.2 * Math.max(0.05, 1 - revFrac) * brakeInput;
          this.isBraking = true;
        }
      }

      if (handbrake) {
        this.isBraking = true;
        if (speedAbs > 0.4) {
          aFwd -= Math.sign(this.vFwd) * 4.8;
        }
      }

      // Higher aero drag & rolling resistance on an old boxy junker
      const aeroDecel = 0.00072 * this.vFwd * speedAbs;
      const rollDecel = speedAbs > 0.05 ? Math.sign(this.vFwd) * (0.45 + (throttle < 0.02 ? 0.65 : 0)) : 0;
      // Gentle real hill slope effect (only applies when moving so photogrammetry lumps never push you backward)
      const slopeGravity = speedAbs > 0.8 ? -3.2 * Math.sin(this.slopePitch) : 0;

      aFwd += slopeGravity - aeroDecel - rollDecel;
      this.vFwd += aFwd * safeDt;

      if (noPedals && Math.abs(this.vFwd) < 0.25) {
        this.vFwd = 0;
      }
      this.vFwd = Cesium.Math.clamp(this.vFwd, -8.0, p.topSpeedMs);
    }

    // 3. Bicycle Yaw & Tire Lateral Slip / Handbrake Drift
    let yawRate = 0;
    if (Math.abs(this.vFwd) > 0.14) {
      const bicycleYaw = (this.vFwd / p.wheelbase) * Math.tan(this.steerAngle);
      const driftBoost = handbrake && speedAbs > 5.0 ? 1.35 : 1.0;
      yawRate = bicycleYaw * driftBoost;
      this._applyYaw(yawRate * safeDt);
    }

    const centrifugal = this.vFwd * yawRate;
    const lateralGrip = handbrake ? 1.85 : (speedAbs > 20 ? 5.4 : 7.6);
    this.vLat += (centrifugal * (handbrake ? 0.32 : 0.14)) * safeDt;
    this.vLat *= Math.exp(-lateralGrip * safeDt);
    this.vLat = Cesium.Math.clamp(this.vLat, -14, 14);
    this.isDrifting = Math.abs(this.vLat) > 1.7 && speedAbs > 5.5;

    // 4. Advance position on WGS84 with smooth bump handling & clean stop on building walls
    const dFwd = this.vFwd * safeDt;
    const dRight = this.vLat * safeDt;
    const step = this._stepGeodesic(dFwd, dRight);
    // Copy target coordinates immediately BEFORE any secondary _stepGeodesic() call
    // (rear axle slope sampling reuses _cartoScratch — copying prevents overwriting!)
    const nextLon = step.carto.longitude;
    const nextLat = step.carto.latitude;
    const nextFwd = step.nextForward;

    this._sampleTick++;
    const sampleStride = 2;
    let blocked = false;

    if ((Math.abs(dFwd) > 0.0005 || !this.hasGroundLock) && (this._sampleTick >= sampleStride || !this.hasGroundLock)) {
      this._sampleTick = 0;
      const aheadH = this.world.sampleGroundHeight(step.carto, [], this.groundH);

      if (Number.isFinite(aheadH)) {
        const deltaH = aheadH - this.groundH;

        if (!this.hasGroundLock) {
          this.groundH = aheadH;
          this.hasGroundLock = true;
        } else if (deltaH > 0.70) {
          // Top-down sampleHeight hit something elevated: either an OVERHEAD tree canopy / bridge /
          // awning (open air at car height -> drive right under!) OR a solid wall / trunk (stop cleanly!).
          // NEVER lift/teleport the car onto an overhead canopy, awning, or window!
          let solidWallAhead = false;
          let underRoadH = undefined;

          if (this.world.mode === 'demo') {
            solidWallAhead = true;
          } else {
            const { origin, up, forward } = this._getSurfaceFrame();
            const dirSign = dFwd >= 0 ? 1 : -1;
            const moveRayDir = new Cesium.Cartesian3(
              forward.x * dirSign,
              forward.y * dirSign,
              forward.z * dirSign
            );
            const bumperLimit = p.length * 0.5 + 0.45;

            // Cast horizontal bumper-height ray (+0.78 m above road) to detect real walls/trunks
            const rayOrigin = new Cesium.Cartesian3(
              origin.x + up.x * 0.78,
              origin.y + up.y * 0.78,
              origin.z + up.z * 0.78
            );
            const hit = this.world.pickFromRay3D(rayOrigin, moveRayDir);
            if (hit && hit.distance < bumperLimit) {
              solidWallAhead = true;
            } else {
              // Open space at bumper height -> driving under a tree canopy, bridge, or awning!
              // Cast downward ray from car-roof level (+1.60 m) to follow the real road underneath.
              underRoadH = this.world.sampleGroundBelow(
                new Cesium.Cartographic(nextLon, nextLat, 0),
                this.groundH + 1.60
              );
            }
          }

          if (solidWallAhead) {
            blocked = true;
            this.vFwd = 0;
            this.vLat *= 0.25;
          } else if (Number.isFinite(underRoadH)) {
            const underDelta = underRoadH - this.groundH;
            if (underDelta >= -1.8 && underDelta <= 0.55) {
              this.groundH = Cesium.Math.lerp(this.groundH, underRoadH, 0.45);
            }
          }
          // If underRoadH is undefined (hollow photogrammetry under foliage), smoothly hold road level!
        } else if (deltaH >= -2.5) {
          // Clean drivable road / gentle slope / curb (never snap up > 0.70 m!)
          this.groundH = Cesium.Math.lerp(this.groundH, aheadH, 0.50);

          const rearStep = this._stepGeodesic(-p.wheelbase * 0.5, 0);
          let rearH = this.world.sampleGroundHeight(rearStep.carto, [], this.groundH);
          // Ignore overhead tree branches above rear axle so slope never spikes!
          if (Number.isFinite(rearH) && (rearH - this.groundH) > 1.0) {
            rearH = this.world.sampleGroundBelow(
              new Cesium.Cartographic(rearStep.carto.longitude, rearStep.carto.latitude, 0),
              this.groundH + 1.60
            );
          }
          if (Number.isFinite(rearH) && Math.abs(aheadH - rearH) < 1.35) {
            const rawSlope = Math.atan2(aheadH - rearH, p.wheelbase * 0.5 + Math.abs(dFwd));
            this.slopePitch = Cesium.Math.lerp(
              this.slopePitch,
              Cesium.Math.clamp(rawSlope, -0.18, 0.18),
              0.22
            );
          }
        }
      }
    }

    if (!blocked && (Math.abs(dFwd) > 1e-5 || Math.abs(dRight) > 1e-5)) {
      this.lonRad = nextLon;
      this.latRad = nextLat;
      Cesium.Cartesian3.clone(nextFwd, this.forwardEcef);
    }

    // 5. Soft, bouncy worn-out junker suspension (noticeable dive, squat, roll & rough idle vibration!)
    const realAccel = (this.vFwd - prevVFwd) / safeDt;
    this.idleRattlePhase += safeDt * 28.0;
    const rattle = speedAbs < 1.0 ? Math.sin(this.idleRattlePhase) * 0.0025 : 0;

    const targetPitch = Cesium.Math.clamp(realAccel * 0.011, -0.085, 0.070) + rattle;
    const targetRoll = Cesium.Math.clamp(-centrifugal * 0.012, -0.12, 0.12) + rattle * 0.7;

    const kSpring = 24.0; // Softer old springs
    const cDamp = 4.9;    // Worn shocks for authentic bouncy feel!
    this.suspPitchVel += ((targetPitch - this.suspPitch) * kSpring - this.suspPitchVel * cDamp) * safeDt;
    this.suspPitch += this.suspPitchVel * safeDt;

    this.suspRollVel += ((targetRoll - this.suspRoll) * kSpring - this.suspRollVel * cDamp) * safeDt;
    this.suspRoll += this.suspRollVel * safeDt;

    // 6. Wheel rotation & 4/5-speed automatic gearbox
    this.wheelSpin += (this.vFwd / p.wheelR) * safeDt;
    this._updateTransmission(throttle);

    // 7. Sync visual matrices
    this._syncVisualMatrices();
  }

  _updateTransmission(throttle) {
    const v = this.vFwd;
    if (v < -0.2) {
      this.gear = 'R';
      this.rpm = Math.round(1050 + Math.min(1, Math.abs(v) / 7.8) * 3800);
      return;
    }
    if (v < 0.2 && throttle < 0.05) {
      this.gear = 'N';
      this.rpm = 820;
      return;
    }

    const maxG = this.preset.gears || 4;
    let g = 1;
    for (let i = 1; i <= maxG; i++) {
      if (v <= GEAR_MAX_MS[i] || i === maxG) {
        g = i;
        break;
      }
    }
    this.gear = String(g);
    const gMin = g === 1 ? 0 : GEAR_MAX_MS[g - 1] * 0.72;
    const gMax = GEAR_MAX_MS[g];
    const frac = Cesium.Math.clamp((v - gMin) / Math.max(1, gMax - gMin), 0, 1);
    const targetRpm = 1250 + frac * 4400 + throttle * 350;
    this.rpm = Math.round(Cesium.Math.lerp(this.rpm, Math.min(6000, targetRpm), 0.24));
  }

  _syncVisualMatrices() {
    const { origin, up, forward, right } = this._getSurfaceFrame();

    const wf = this._worldFrame;
    wf[0]  = right.x;   wf[1]  = right.y;   wf[2]  = right.z;   wf[3]  = 0;
    wf[4]  = forward.x; wf[5]  = forward.y; wf[6]  = forward.z; wf[7]  = 0;
    wf[8]  = up.x;      wf[9]  = up.y;      wf[10] = up.z;      wf[11] = 0;
    wf[12] = origin.x;  wf[13] = origin.y;  wf[14] = origin.z;  wf[15] = 1;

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
 * Manages roadside junker car spawning (parked right NEXT to real OSM roads,
 * offset by true road width so they sit beside the curb instead of in traffic lanes!).
 */
export class VehicleManager {
  constructor(viewer, world, water = null, callbacks = {}) {
    this.viewer = viewer;
    this.world = world;
    this.water = water;
    this.callbacks = callbacks;

    this.cars = [];
    this.activeCar = null;
    this.nearbyCar = null;
    this.transition = null; // { mode: 'entering' | 'exiting', car, t, duration, startPos, doorPos, seatPos, ... }
    this.cameraMode = 'chase';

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

  isTransitioning() {
    return this.transition !== null;
  }

  isControllingPlayer() {
    return this.activeCar !== null || this.transition !== null;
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

    // Parked right next to the Demo street curb (not in the middle of the lane!)
    const demoSpots = [
      { e: -4.5, n: -10.8, hdg: Math.PI * 0.5 },
      { e: 7.5,  n: -19.2, hdg: -Math.PI * 0.5 },
      { e: -16.0, n: -10.8, hdg: Math.PI * 0.5 },
    ];

    for (const s of demoSpots) {
      const [la, lo] = toLatLon(s.e, s.n);
      this._createCarAt(la, lo, groundH, s.hdg);
    }
    this._syncWorldExclusions();
  }

  _isSpotInOrNearWater(latDeg, lonDeg) {
    if (!this.water || typeof this.water.isPointInWater !== 'function') return false;
    if (this.water.isPointInWater(latDeg, lonDeg)) return true;
    // Check a 4.5 m safety perimeter around the car so tires never dip into a river, lake, or ocean!
    const dLat = 4.5 / 111320;
    const dLon = 4.5 / (111320 * Math.max(0.2, Math.cos((latDeg * Math.PI) / 180)));
    return (
      this.water.isPointInWater(latDeg + dLat, lonDeg) ||
      this.water.isPointInWater(latDeg - dLat, lonDeg) ||
      this.water.isPointInWater(latDeg, lonDeg + dLon) ||
      this.water.isPointInWater(latDeg, lonDeg - dLon)
    );
  }

  async _fetchRoadSpotsAndSpawn(seq, centerLat, centerLon, groundH) {
    const maxCars = this.world.isMobile ? 3 : 4;
    let spots = null;

    // Fetch ONLY ground-level roads (exclude bridges over water, tunnels & fords!)
    const query =
      `[out:json][timeout:7];` +
      `way(around:220,${centerLat.toFixed(5)},${centerLon.toFixed(5)})` +
      `["highway"~"^(primary|secondary|tertiary|residential|unclassified|living_street)$"]` +
      `[!"bridge"][!"tunnel"][!"ford"];` +
      `out body geom 24;`;

    for (const url of OVERPASS_URLS) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5500);
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
          body: `data=${encodeURIComponent(query)}`,
          signal: ctrl.signal,
        });
        clearTimeout(timer);
        if (res.ok) {
          const data = await res.json();
          if (seq !== this._spawnSeq) return;
          spots = this._extractRoadsideSpots(data?.elements || [], centerLat, centerLon, groundH, maxCars);
          break;
        }
      } catch {
        clearTimeout(timer);
      }
    }

    if (seq !== this._spawnSeq) return;

    this._clearNonActiveCars();
    // STRICT ROADSIDE ONLY: if there are no real dry ground-level roads nearby, spawn 0 cars
    // (NEVER fall back to dumping cars in lakes, oceans, forests, or cliffs!)
    if (!spots || spots.length === 0) return;

    for (const s of spots) {
      if (this.cars.length >= maxCars) break;
      this._createCarAt(s.lat, s.lon, s.groundH ?? groundH, s.headingRad);
    }
    this._syncWorldExclusions();
  }

  /**
   * Estimate true road half-width + roadside shoulder offset from OSM highway & lanes tags
   * so cars park right NEXT TO the road instead of sitting in the driving lanes!
   */
  _getRoadsideOffsetMeters(tags) {
    const hw = tags?.highway || 'residential';
    const lanes = parseInt(tags?.lanes, 10);
    if (Number.isFinite(lanes) && lanes >= 1 && lanes <= 8) {
      // Half of total lane width + 1.5 m roadside shoulder/parking bay
      return Math.min(11.5, lanes * 1.65 + 1.5);
    }

    switch (hw) {
      case 'primary':
      case 'trunk':
        return 7.6;
      case 'secondary':
        return 6.2;
      case 'tertiary':
        return 5.2;
      case 'residential':
      case 'unclassified':
        return 4.5;
      case 'living_street':
      case 'service':
      default:
        return 3.7;
    }
  }

  /**
   * Extract curbside parking spots RIGHT NEXT TO real OSM roads, verifying against
   * sampled 3D elevation so cars avoid sitting in driving lanes AND avoid buildings!
   */
  _extractRoadsideSpots(elements, centerLat, centerLon, approxH, maxCount) {
    const cosLat = Math.max(0.15, Math.cos((centerLat * Math.PI) / 180));
    const candidates = [];

    for (const el of elements) {
      const geom = el?.geometry;
      if (!Array.isArray(geom) || geom.length < 2) continue;

      const baseOffset = this._getRoadsideOffsetMeters(el.tags);

      for (let i = 0; i < geom.length - 1; i++) {
        const p1 = geom[i];
        const p2 = geom[i + 1];
        const segN = (p2.lat - p1.lat) * 111320;
        const segE = (p2.lon - p1.lon) * 111320 * cosLat;
        const segLen = Math.hypot(segE, segN);
        if (segLen < 7) continue;

        const midLat = (p1.lat + p2.lat) * 0.5;
        const midLon = (p1.lon + p2.lon) * 0.5;
        const headingRad = Math.atan2(segE, segN);

        // Pick right roadside (+1) or left roadside (-1) verified not to jump onto a building roof!
        const roadH = this.world.sampleGroundHeight(
          new Cesium.Cartographic(Cesium.Math.toRadians(midLon), Cesium.Math.toRadians(midLat), 0),
          [],
          approxH
        );

        let chosenLat = null;
        let chosenLon = null;
        let chosenH = roadH;
        let chosenHdg = headingRad;

        const tryOffsets = [
          { side: 1, off: baseOffset },
          { side: -1, off: baseOffset },
          { side: 1, off: Math.max(3.2, baseOffset - 1.5) },
          { side: -1, off: Math.max(3.2, baseOffset - 1.5) },
        ];

        for (const t of tryOffsets) {
          const rightE = Math.cos(headingRad) * t.off * t.side;
          const rightN = -Math.sin(headingRad) * t.off * t.side;
          const cLat = midLat + rightN / 111320;
          const cLon = midLon + rightE / (111320 * cosLat);

          // Strictly reject any spot in or within 4.5 m of water (rivers, lakes, oceans, harbors!)
          if (this._isSpotInOrNearWater(cLat, cLon)) {
            continue;
          }

          const sideH = this.world.sampleGroundHeight(
            new Cesium.Cartographic(Cesium.Math.toRadians(cLon), Cesium.Math.toRadians(cLat), 0),
            [],
            null
          );

          // Reject spots with steep height jump (building walls/roofs, cliffs, riverbanks)
          if (Number.isFinite(roadH) && Number.isFinite(sideH) && Math.abs(sideH - roadH) > 1.35) {
            continue;
          }
          // Reject submerged/sea-level spots
          if (Number.isFinite(sideH) && sideH < 0.35 && this.water?.waterLevelM !== undefined && sideH <= this.water.waterLevelM + 0.5) {
            continue;
          }

          chosenLat = cLat;
          chosenLon = cLon;
          chosenH = Number.isFinite(sideH) ? sideH : roadH;
          chosenHdg = t.side === 1 ? headingRad : headingRad + Math.PI;
          break;
        }

        if (chosenLat === null) continue;

        const distM = Math.hypot(
          (chosenLat - centerLat) * 111320,
          (chosenLon - centerLon) * 111320 * cosLat
        );

        if (distM >= 8 && distM <= 215) {
          candidates.push({ lat: chosenLat, lon: chosenLon, groundH: chosenH, headingRad: chosenHdg, distM });
        }
      }
    }

    if (candidates.length === 0) return [];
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

  _createCarAt(latDeg, lonDeg, approxH, headingRad) {
    const idx = this._presetIdx++;
    const preset = BEATER_PRESETS[idx % BEATER_PRESETS.length];
    const latRad = Cesium.Math.toRadians(latDeg);
    const lonRad = Cesium.Math.toRadians(lonDeg);
    const sampled = this.world.sampleGroundHeight(
      new Cesium.Cartographic(lonRad, latRad, 0),
      [],
      approxH
    );
    const h = Number.isFinite(sampled) ? sampled : approxH;
    const car = new DrivableCar(this.viewer, this.world, preset, latRad, lonRad, h, headingRad, idx);
    this.cars.push(car);
    return car;
  }

  spawnCarInFrontOfPlayer(player) {
    const { origin, up, forward, right } = player._getSurfaceFrame();
    const pos = new Cesium.Cartesian3(
      origin.x + forward.x * 6.5 + right.x * 3.8,
      origin.y + forward.y * 6.5 + right.y * 3.8,
      origin.z + forward.z * 6.5 + right.z * 3.8
    );
    const carto = Cesium.Cartographic.fromCartesian(pos);
    if (!carto) return null;

    const latDeg = Cesium.Math.toDegrees(carto.latitude);
    const lonDeg = Cesium.Math.toDegrees(carto.longitude);
    if (this._isSpotInOrNearWater(latDeg, lonDeg) || player.isSwimming) {
      return null;
    }

    const north = new Cesium.Cartesian3(-up.x * up.z, -up.y * up.z, 1 - up.z * up.z);
    Cesium.Cartesian3.normalize(north, north);
    const east = Cesium.Cartesian3.cross(north, up, new Cesium.Cartesian3());
    Cesium.Cartesian3.normalize(east, east);
    const headingRad = Math.atan2(
      Cesium.Cartesian3.dot(forward, east),
      Cesium.Cartesian3.dot(forward, north)
    );

    const car = this._createCarAt(
      latDeg,
      lonDeg,
      player.feetHeight,
      headingRad
    );
    this._syncWorldExclusions();
    return car;
  }

  toggleEnterExit(player) {
    // Ignore double-taps while an enter/exit animation is already playing
    if (this.transition) return null;

    if (this.activeCar) {
      // Begin smooth animated exit from driver's seat out the left door!
      const car = this.activeCar;
      car.vFwd = 0;
      car.vLat = 0;
      car.isBraking = false;
      this.activeCar = null;

      const { origin, up, forward, right } = car._getSurfaceFrame();
      const seatPos = new Cesium.Cartesian3(
        origin.x - right.x * 0.36 + forward.x * 0.02,
        origin.y - right.y * 0.36 + forward.y * 0.02,
        origin.z - right.z * 0.36 + forward.z * 0.02
      );
      const doorPos = new Cesium.Cartesian3(
        origin.x - right.x * 1.95 - forward.x * 0.05,
        origin.y - right.y * 1.95 - forward.y * 0.05,
        origin.z - right.z * 1.95 - forward.z * 0.05
      );

      player.avatar.setFirstPersonMode(false);
      player.avatar.setVisible(true);

      this.transition = {
        mode: 'exiting',
        car,
        t: 0,
        duration: 0.58,
        seatPos,
        doorPos,
        carForward: Cesium.Cartesian3.clone(forward),
        carRight: Cesium.Cartesian3.clone(right),
        carUp: Cesium.Cartesian3.clone(up),
        walkPhase: 0,
      };
      this.callbacks.onStateChange?.('exiting', car);
      return { action: 'exiting', car };
    }

    if (this.nearbyCar && player.scale <= 3.0) {
      player.resetToHumanSize();
      player.flyMode = false;
      player.landingState = null;

      const car = this.nearbyCar;
      car.vFwd = 0;
      car.vLat = 0;
      car.steerAngle = 0;
      car.suspPitch = 0;
      car.suspPitchVel = 0;
      car.suspRoll = 0;
      car.suspRollVel = 0;
      car.isBraking = false;
      car.gear = 'N';
      car.rpm = 820;

      const { origin, up, forward, right } = car._getSurfaceFrame();
      const startPos = Cesium.Cartesian3.fromRadians(player.lonRad, player.latRad, player.feetHeight);
      const doorPos = new Cesium.Cartesian3(
        origin.x - right.x * 1.55 - forward.x * 0.05,
        origin.y - right.y * 1.55 - forward.y * 0.05,
        origin.z - right.z * 1.55 - forward.z * 0.05
      );
      const seatPos = new Cesium.Cartesian3(
        origin.x - right.x * 0.36 + forward.x * 0.02,
        origin.y - right.y * 0.36 + forward.y * 0.02,
        origin.z - right.z * 0.36 + forward.z * 0.02
      );

      // Show full 3D human body during the enter animation (even if player was in 1P!)
      player.avatar.setFirstPersonMode(false);
      player.avatar.setVisible(true);

      this.transition = {
        mode: 'entering',
        car,
        t: 0,
        duration: 0.85,
        startPos,
        doorPos,
        seatPos,
        carForward: Cesium.Cartesian3.clone(forward),
        carRight: Cesium.Cartesian3.clone(right),
        carUp: Cesium.Cartesian3.clone(up),
        walkPhase: player.walkPhase || 0,
      };
      this.nearbyCar = null;
      this.camYawOffset = 0;
      this.camPitchOffset = this.cameraMode === 'chase' ? -0.16 : -0.03;
      this._lastLookTime = 0;
      this.callbacks.onStateChange?.('entering', car);
      return { action: 'entering', car };
    }

    return null;
  }

  forceExit(player = null) {
    this.activeCar = null;
    this.transition = null;
    if (player) {
      player.avatar.setFirstPersonMode(player.viewMode === '1p');
      player.avatar.setVisible(true);
    }
  }

  _stepTransition(dt, player) {
    const tr = this.transition;
    if (!tr) return;

    const safeDt = Math.min(dt, 0.05);
    tr.t = Math.min(1, tr.t + safeDt / tr.duration);
    const p = tr.t;
    const smooth = (x) => x * x * (3 - 2 * x);

    const pos = new Cesium.Cartesian3();
    const faceDir = new Cesium.Cartesian3();
    let crouch = 0;
    let speedRatio = 0;
    let seatSink = 0;

    if (tr.mode === 'entering') {
      if (p < 0.48) {
        // Phase 1: Walk briskly from standing spot to the driver's door
        const k = smooth(p / 0.48);
        Cesium.Cartesian3.lerp(tr.startPos, tr.doorPos, k, pos);
        Cesium.Cartesian3.subtract(tr.doorPos, tr.startPos, faceDir);
        if (Cesium.Cartesian3.magnitudeSquared(faceDir) < 0.04) {
          Cesium.Cartesian3.clone(tr.carRight, faceDir);
        }
        Cesium.Cartesian3.normalize(faceDir, faceDir);
        tr.walkPhase += safeDt * 9.5;
        speedRatio = 0.85;
        crouch = 0;
      } else {
        // Phase 2: Duck down & slide cleanly through the driver's door into the seat!
        const k = smooth((p - 0.48) / 0.52);
        Cesium.Cartesian3.lerp(tr.doorPos, tr.seatPos, k, pos);
        // Pivot smoothly from facing into the door (+carRight) to facing forward (+carForward)
        faceDir.x = Cesium.Math.lerp(tr.carRight.x, tr.carForward.x, k);
        faceDir.y = Cesium.Math.lerp(tr.carRight.y, tr.carForward.y, k);
        faceDir.z = Cesium.Math.lerp(tr.carRight.z, tr.carForward.z, k);
        Cesium.Cartesian3.normalize(faceDir, faceDir);
        crouch = Math.sin(k * Math.PI * 0.5) * 0.92;
        seatSink = k * 0.24;
        speedRatio = 0.25 * (1 - k);
      }

      const carto = Cesium.Cartographic.fromCartesian(pos);
      if (carto) {
        player.avatar.setFirstPersonMode(false);
        player.avatar.setVisible(true);
        player.avatar.update(
          carto.longitude,
          carto.latitude,
          tr.car.groundH - seatSink,
          faceDir,
          tr.carUp,
          tr.walkPhase,
          speedRatio,
          crouch,
          1.0
        );
      }

      // Smoothly swing chase camera into position behind the car during entry
      this._applyCarCamera(tr.car);

      if (tr.t >= 1) {
        // Seated inside the cabin — hide standing avatar so it is NEVER left outside!
        player.avatar.setVisible(false);
        this.activeCar = tr.car;
        this.transition = null;
        this.callbacks.onStateChange?.('entered', tr.car);
      }
    } else {
      // Exiting: slide out of driver's seat & stand cleanly beside the left door
      const k = smooth(p);
      Cesium.Cartesian3.lerp(tr.seatPos, tr.doorPos, k, pos);
      faceDir.x = Cesium.Math.lerp(-tr.carRight.x, tr.carForward.x, k);
      faceDir.y = Cesium.Math.lerp(-tr.carRight.y, tr.carForward.y, k);
      faceDir.z = Cesium.Math.lerp(-tr.carRight.z, tr.carForward.z, k);
      Cesium.Cartesian3.normalize(faceDir, faceDir);
      crouch = (1 - k) * 0.90;
      seatSink = (1 - k) * 0.24;
      tr.walkPhase += safeDt * 6.0;

      const carto = Cesium.Cartographic.fromCartesian(pos);
      if (carto) {
        player.lonRad = carto.longitude;
        player.latRad = carto.latitude;
        player.feetHeight = tr.car.groundH;
        player.targetGroundHeight = tr.car.groundH;
        player.avatar.setFirstPersonMode(false);
        player.avatar.setVisible(true);
        player.avatar.update(
          carto.longitude,
          carto.latitude,
          tr.car.groundH - seatSink,
          faceDir,
          tr.carUp,
          tr.walkPhase,
          0.45 * (1 - k),
          crouch,
          1.0
        );
      }

      this._applyCarCamera(tr.car);

      if (tr.t >= 1) {
        const finalCarto = Cesium.Cartographic.fromCartesian(tr.doorPos);
        if (finalCarto) {
          player.lonRad = finalCarto.longitude;
          player.latRad = finalCarto.latitude;
        }
        player.feetHeight = tr.car.groundH;
        player.targetGroundHeight = tr.car.groundH;
        player.hasGroundLock = true;
        player.isGrounded = true;
        player.verticalVelocity = 0;
        Cesium.Cartesian3.clone(tr.carForward, player.forwardEcef);
        player.pitchRad = 0;
        player.avatar.setFirstPersonMode(player.viewMode === '1p');
        player.avatar.setVisible(true);

        const exitedCar = tr.car;
        this.transition = null;
        this.callbacks.onStateChange?.('exited', exitedCar);
      }
    }
  }

  update(dt, input, player) {
    for (const car of this.cars) {
      if (car !== this.activeCar) {
        car.updateParked(dt);
      }
    }

    // 1. Handle animated enter/exit transition cleanly
    if (this.transition) {
      this._stepTransition(dt, player);
      return;
    }

    if (this.activeCar) {
      this.nearbyCar = null;
      // Guarantee standing avatar stays hidden while seated inside the driving car!
      if (player.avatar.visible) {
        player.avatar.setVisible(false);
      }
      const car = this.activeCar;
      car.stepPhysics(dt, {
        throttle: input.driveThrottle,
        brake: input.driveBrake,
        steer: input.right,
        handbrake: input.jumpHeld,
      });

      player.latRad = car.latRad;
      player.lonRad = car.lonRad;
      player.feetHeight = car.groundH;
      player.targetGroundHeight = car.groundH;
      player.currentSpeedMs = Math.abs(car.vFwd);
      Cesium.Cartesian3.clone(car.forwardEcef, player.forwardEcef);

      if (Math.abs(car.vFwd) > 1.5 && performance.now() - this._lastLookTime > 2200) {
        const recenter = Math.min(1, dt * 2.4);
        this.camYawOffset = Cesium.Math.lerp(this.camYawOffset, 0, recenter);
        const defPitch = this.cameraMode === 'chase' ? -0.16 : -0.03;
        this.camPitchOffset = Cesium.Math.lerp(this.camPitchOffset, defPitch, recenter);
      }

      this._applyCarCamera(car);
      return;
    }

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

    const cosY = Math.cos(this.camYawOffset);
    const sinY = Math.sin(this.camYawOffset);
    const lookFwdX = forward.x * cosY + right.x * sinY;
    const lookFwdY = forward.y * cosY + right.y * sinY;
    const lookFwdZ = forward.z * cosY + right.z * sinY;

    const camPos = this._camPosScratch;
    const camDir = this._camDirScratch;
    const camUp = this._camUpScratch;

    if (this.cameraMode === 'hood') {
      const lift = 1.24 + car.preset.bodyLift;
      const fwdOff = 0.24;
      camPos.x = origin.x + forward.x * fwdOff + up.x * lift;
      camPos.y = origin.y + forward.y * fwdOff + up.y * lift;
      camPos.z = origin.z + forward.z * fwdOff + up.z * lift;

      const pitch = this.camPitchOffset + car.slopePitch + car.suspPitch * 0.55;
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
      const speedPull = Math.min(1.4, Math.abs(car.vFwd) * 0.032);
      const distBack = 6.6 + speedPull;
      const heightUp = 2.30 + car.preset.bodyLift + Math.max(0, -this.camPitchOffset * 2.4);

      camPos.x = origin.x - lookFwdX * distBack + up.x * heightUp;
      camPos.y = origin.y - lookFwdY * distBack + up.y * heightUp;
      camPos.z = origin.z - lookFwdZ * distBack + up.z * heightUp;

      const targetX = origin.x + forward.x * 1.2 + up.x * (1.05 + car.preset.bodyLift);
      const targetY = origin.y + forward.y * 1.2 + up.y * (1.05 + car.preset.bodyLift);
      const targetZ = origin.z + forward.z * 1.2 + up.z * (1.05 + car.preset.bodyLift);

      camDir.x = targetX - camPos.x;
      camDir.y = targetY - camPos.y;
      camDir.z = targetZ - camPos.z;
      Cesium.Cartesian3.normalize(camDir, camDir);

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
      rpmFrac: Cesium.Math.clamp((c.rpm - 750) / 5250, 0, 1),
      isDrifting: c.isDrifting,
      camMode: this.cameraMode,
    };
  }
}
