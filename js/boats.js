/**
 * WalkTheWorld — Vintage Soviet "Progress-2" (Прогресс-2) Drivable Aluminum Motorboats
 *
 * Modeled after the iconic 1966 Soviet riveted duralumin motorboat (4.65 m × 1.70 m):
 *   - Weathered peeling Soviet paint over bare oxidized aluminum hull with rust streaks
 *   - Flared pointed bow, flat foredeck with hinged bow hatch (люк) & mooring cleat
 *   - Panoramic wrap-around aluminum-framed plexiglass windshield
 *   - Open cockpit with wooden-slat bench seats, dashboard & vintage steering wheel
 *   - Stern-mounted Soviet "Vikhr-30" (Вихрь-30) outboard motor with swiveling leg & wake foam
 *
 * Spawning & Physics guarantees:
 *   - Spawns ONLY in water right next to shorelines (NEVER in deep open sea, NEVER on land)
 *   - Strict 5-point hull water boundary + 3D pier/rock collision: CANNOT drive onto land!
 *   - Boardable both from nearby shoreline AND while swimming; smooth 3P chase & 1P helm views
 */

const Cesium = window.Cesium;

const PROGRESS_PRESETS = [
  {
    label: "'68 Progress-2 (Seafoam)",
    hullTop: '#4e7a78',      // Faded Soviet seafoam turquoise
    hullSide: '#7e8c92',     // Oxidized bare duralumin lower sides
    hullBottom: '#5a3a2c',   // Worn anti-fouling red-brown oxide
    deck: '#5c8582',
    trim: '#cfd6dc',         // Bright riveted aluminum rub-rail & frame
    rust: '#74391f',
    motorCowl: '#a6382e',    // Classic faded red Vikhr-30 cowling
    wood: '#7c5a38',
    maxSpeedMs: 27.8,        // ~100 km/h!
  },
  {
    label: "'71 Progress-2 (Soviet Grey)",
    hullTop: '#64727d',      // Utilitarian battleship grey
    hullSide: '#8c949b',     // Bare weathered duralumin
    hullBottom: '#4e3429',
    deck: '#707d87',
    trim: '#d2d8de',
    rust: '#6e371d',
    motorCowl: '#355c7d',    // Vintage blue-grey Vikhr cowling
    wood: '#85623d',
    maxSpeedMs: 27.8,        // ~100 km/h!
  },
  {
    label: "'69 Progress-2 (Sky Blue)",
    hullTop: '#496e8c',      // Peeling Soviet light navy/sky blue
    hullSide: '#9ba3aa',
    hullBottom: '#5c3b2c',
    deck: '#5b7e99',
    trim: '#d6dce2',
    rust: '#7a3c20',
    motorCowl: '#c2b99b',    // Sun-yellowed cream Vikhr cowling
    wood: '#765434',
    maxSpeedMs: 27.8,        // ~100 km/h!
  },
  {
    label: "'74 Progress-2 (Olive)",
    hullTop: '#536148',      // Weathered Soviet olive utility paint
    hullSide: '#868d85',
    hullBottom: '#4b3326',
    deck: '#5f6d54',
    trim: '#c9d0d6',
    rust: '#73381e',
    motorCowl: '#9e3b2e',
    wood: '#735334',
    maxSpeedMs: 27.8,        // ~100 km/h!
  },
];

function boxPart(sx, sy, sz, tx, ty, tz, colorCss, rotX = 0, rotY = 0, rotZ = 0) {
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

function cylPart(len, topR, botR, tx, ty, tz, colorCss, rotX = 0, rotY = 0) {
  let m = Cesium.Matrix4.fromTranslation(new Cesium.Cartesian3(tx, ty, tz));
  if (rotX !== 0 || rotY !== 0) {
    let r = Cesium.Matrix3.IDENTITY;
    if (rotX !== 0) r = Cesium.Matrix3.fromRotationX(rotX);
    if (rotY !== 0) {
      const ry = Cesium.Matrix3.fromRotationY(rotY);
      r = rotX !== 0 ? Cesium.Matrix3.multiply(r, ry, new Cesium.Matrix3()) : ry;
    }
    m = Cesium.Matrix4.multiply(m, Cesium.Matrix4.fromRotationTranslation(r), new Cesium.Matrix4());
  }
  return new Cesium.GeometryInstance({
    geometry: new Cesium.CylinderGeometry({
      length: len,
      topRadius: topR,
      bottomRadius: botR,
      slices: 12,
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
 * Single drivable vintage Soviet Progress-2 motorboat with buoyant wave physics
 * and strict water-only boundary enforcement.
 */
class SovietProgressBoat {
  constructor(viewer, world, water, preset, latRad, lonRad, waterH, headingRad) {
    this.viewer = viewer;
    this.world = world;
    this.water = water;
    this.preset = preset;
    this.isMobile = world.isMobile;

    this.latRad = latRad;
    this.lonRad = lonRad;
    this.waterH = waterH;

    // Singularity-free ECEF forward tangent vector
    this.forwardEcef = new Cesium.Cartesian3(0, 0, 1);
    this._initForward(headingRad);

    // Boating physics state
    this.vFwd = 0;        // m/s along hull (+forward, -reverse)
    this.steerAngle = 0;  // -1..1 (rudder / outboard swivel)
    this.heelRoll = 0;    // Smooth banking roll into turns
    this.planePitch = 0;  // Bow lift when accelerating onto plane
    this.bobPhase = Math.random() * Math.PI * 2;
    this.wakeIntensity = 0;
    this.rpm = 750;
    this.gear = 'N';

    this._originScratch = new Cesium.Cartesian3();
    this._upScratch = new Cesium.Cartesian3();
    this._rightScratch = new Cesium.Cartesian3();
    this._worldFrame = new Cesium.Matrix4();
    this._localMat = new Cesium.Matrix4();
    this._rotTmp = new Cesium.Matrix3();
    this._rotTmp2 = new Cesium.Matrix3();
    this._moveDirScratch = new Cesium.Cartesian3();
    this._rotAxisScratch = new Cesium.Cartesian3();
    this._quatScratch = new Cesium.Quaternion();
    this._nextOriginScratch = new Cesium.Cartesian3();
    this._nextUpScratch = new Cesium.Cartesian3();
    this._cartoScratch = new Cesium.Cartographic();

    this.primitives = [];
    this.hullPrim = null;
    this.motorPrim = null;
    this.wakePrim = null;

    this._buildProgress2Meshes();
    this._syncVisuals(0);
  }

  _initForward(headingRad) {
    const origin = Cesium.Cartesian3.fromRadians(
      this.lonRad,
      this.latRad,
      this.waterH,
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

  _addPrim(instances, translucent = false, show = true) {
    const safeOrigin = Cesium.Cartesian3.fromDegrees(0, 0, 0);
    const p = new Cesium.Primitive({
      geometryInstances: instances,
      appearance: new Cesium.PerInstanceColorAppearance({
        translucent,
        closed: !translucent,
      }),
      modelMatrix: Cesium.Transforms.eastNorthUpToFixedFrame(safeOrigin),
      shadows: !translucent && !this.isMobile ? Cesium.ShadowMode.ENABLED : Cesium.ShadowMode.DISABLED,
      allowPicking: false,
      asynchronous: false,
      show,
    });
    this.viewer.scene.primitives.add(p);
    this.primitives.push(p);
    return p;
  }

  /**
   * Sculpt the classic weathered 1966 Soviet Progress-2 (4.65 m × 1.70 m):
   * Local axes: +X starboard (right), +Y bow (forward), +Z up (0.00 m = waterline).
   */
  _buildProgress2Meshes() {
    const p = this.preset;
    const glass = 'rgba(135, 178, 200, 0.72)';
    const darkCockpit = '#2e353b';
    const bareAlum = '#aeb6bd';
    const blackRubber = '#1c2026';

    const hullParts = [
      // ── Tapered Duralumin V-Hull Bottom & Stern (y = -2.28 .. +2.35 m) ──
      // Aft & mid flat-V hull floor
      boxPart(1.50, 2.75, 0.24, 0, -0.82, -0.02, p.hullBottom),
      // Mid-forward narrowing hull
      boxPart(1.22, 1.05, 0.26, 0,  0.96,  0.00, p.hullBottom),
      // Tapered pointed bow sections (angled flared sides)
      boxPart(0.84, 0.78, 0.28, 0,  1.68,  0.04, p.hullSide),
      boxPart(0.46, 0.54, 0.28, 0,  2.14,  0.09, p.hullSide),
      boxPart(0.18, 0.28, 0.26, 0,  2.38,  0.14, p.trim),

      // ── Port & Starboard Weathered Aluminum Freeboard Hull Sides ──
      // Aft straight gunwale sides (y = -2.25 .. +0.62)
      boxPart(0.12, 2.86, 0.50, -0.80, -0.80, 0.24, p.hullSide, 0, -0.10, 0),
      boxPart(0.12, 2.86, 0.50,  0.80, -0.80, 0.24, p.hullSide, 0,  0.10, 0),
      // Upper painted Soviet stripe along hull sides
      boxPart(0.13, 2.82, 0.22, -0.82, -0.80, 0.42, p.hullTop, 0, -0.08, 0),
      boxPart(0.13, 2.82, 0.22,  0.82, -0.80, 0.42, p.hullTop, 0,  0.08, 0),

      // Forward angled bow hull walls converging cleanly to pointed stem
      boxPart(0.11, 1.88, 0.52, -0.46, 1.46, 0.30, p.hullTop, 0, -0.12, -0.37),
      boxPart(0.11, 1.88, 0.52,  0.46, 1.46, 0.30, p.hullTop, 0,  0.12,  0.37),
      // Bare aluminum oxidized lower bow cheeks + wear streaks
      boxPart(0.10, 1.56, 0.22, -0.44, 1.42, 0.14, bareAlum, 0, -0.14, -0.37),
      boxPart(0.10, 1.56, 0.22,  0.44, 1.42, 0.14, bareAlum, 0,  0.14,  0.37),

      // Riveted aluminum rub-rail & chine trim around perimeter
      boxPart(0.06, 2.88, 0.06, -0.87, -0.80, 0.52, p.trim),
      boxPart(0.06, 2.88, 0.06,  0.87, -0.80, 0.52, p.trim),
      boxPart(0.06, 1.94, 0.06, -0.48,  1.47, 0.55, p.trim, 0, 0, -0.37),
      boxPart(0.06, 1.94, 0.06,  0.48,  1.47, 0.55, p.trim, 0, 0,  0.37),

      // Rust & weathered patina patches on duralumin hull (authentic vintage worn Progress-2!)
      boxPart(0.04, 0.62, 0.14, -0.87, -1.25, 0.24, p.rust),
      boxPart(0.04, 0.48, 0.12,  0.87, -0.35, 0.20, p.rust),
      boxPart(0.04, 0.42, 0.10, -0.86,  0.18, 0.40, bareAlum),
      // Classic Soviet white hull registration stripe on forward quarters
      boxPart(0.03, 0.54, 0.08, -0.66,  0.86, 0.44, '#e5e7eb', 0, 0, -0.34),
      boxPart(0.03, 0.54, 0.08,  0.66,  0.86, 0.44, '#e5e7eb', 0, 0,  0.34),

      // ── Flat Foredeck with Classic Progress-2 Hinged Bow Hatch (люк) & Cleats ──
      boxPart(1.52, 0.84, 0.08, 0, 0.94, 0.53, p.deck),
      boxPart(1.06, 0.72, 0.08, 0, 1.56, 0.55, p.deck),
      boxPart(0.56, 0.54, 0.08, 0, 2.04, 0.57, p.deck),
      // Recessed bow luggage hatch cover & aluminum hinges
      boxPart(0.66, 0.58, 0.05, 0, 1.38, 0.59, bareAlum),
      boxPart(0.58, 0.50, 0.03, 0, 1.38, 0.61, p.deck),
      // Bow stainless mooring cleat & tow ring
      boxPart(0.24, 0.07, 0.06, 0, 2.12, 0.63, p.trim),
      boxPart(0.14, 0.08, 0.05, 0, 2.40, 0.46, p.trim),
      // Small vintage red/green bow navigation light housing
      boxPart(0.10, 0.14, 0.08, 0, 1.92, 0.63, '#cbd5e1'),

      // ── Open Cockpit Floor, Side Coamings, Wooden-Slat Benches & Stern Transom ──
      boxPart(1.42, 2.38, 0.06, 0, -0.78, 0.12, darkCockpit),
      // Cockpit side gunwale shelves
      boxPart(0.16, 2.25, 0.06, -0.76, -0.78, 0.52, p.deck),
      boxPart(0.16, 2.25, 0.06,  0.76, -0.78, 0.52, p.deck),
      // Stern transom wall + recessed motor-well deck (рецесс)
      boxPart(1.62, 0.14, 0.52, 0, -2.20, 0.26, p.hullTop),
      boxPart(1.56, 0.42, 0.07, 0, -2.02, 0.46, p.deck),
      // Rear stern lockable fuel compartment bench
      boxPart(1.44, 0.44, 0.30, 0, -1.56, 0.28, p.wood),
      boxPart(1.44, 0.08, 0.34, 0, -1.78, 0.44, p.wood),
      // Front helm wooden-slat bench seat (driver & co-pilot)
      boxPart(1.42, 0.42, 0.10, 0, -0.32, 0.36, p.wood),
      boxPart(1.42, 0.08, 0.34, 0, -0.52, 0.50, p.wood),
      // Front dashboard bulkhead + vintage instrument panel
      boxPart(1.46, 0.18, 0.36, 0, 0.50, 0.36, darkCockpit),
      // Starboard vintage steering column & wheel (right-side helm like real Progress-2!)
      cylPart(0.28, 0.03, 0.03, 0.34, 0.32, 0.58, blackRubber, 1.15, 0),
      cylPart(0.05, 0.17, 0.17, 0.34, 0.18, 0.64, blackRubber, 1.25, 0),
      // Throttle lever on starboard gunwale
      boxPart(0.04, 0.06, 0.22, 0.72, 0.18, 0.58, p.trim, -0.35, 0, 0),

      // ── Iconic Curved Wrap-Around Panoramic Windshield (Plexiglass + Aluminum Frame) ──
      // Center angled plexiglass pane
      boxPart(1.22, 0.04, 0.42, 0, 0.64, 0.72, '#3a556a', -0.44, 0, 0),
      // Angled wrap-around left & right side windshield wings
      boxPart(0.04, 0.68, 0.38, -0.74, 0.34, 0.70, '#3a556a', -0.12, 0, -0.26),
      boxPart(0.04, 0.68, 0.38,  0.74, 0.34, 0.70, '#3a556a', -0.12, 0,  0.26),
      // Bright riveted aluminum windshield top & bottom frame rails + corner posts
      boxPart(1.30, 0.05, 0.045, 0, 0.55, 0.91, p.trim),
      boxPart(1.34, 0.05, 0.045, 0, 0.72, 0.55, p.trim),
      boxPart(0.045, 0.70, 0.045, -0.74, 0.29, 0.88, p.trim, 0, 0, -0.25),
      boxPart(0.045, 0.70, 0.045,  0.74, 0.29, 0.88, p.trim, 0, 0,  0.25),
      boxPart(0.04, 0.05, 0.42,  0.00, 0.64, 0.72, p.trim, -0.44, 0, 0),
      boxPart(0.04, 0.05, 0.42, -0.62, 0.63, 0.72, p.trim, -0.44, 0, 0),
      boxPart(0.04, 0.05, 0.42,  0.62, 0.63, 0.72, p.trim, -0.44, 0, 0),
      // Subtle weathered canvas bimini hoop folded flat on stern
      boxPart(1.56, 0.05, 0.05, 0, -1.86, 0.60, p.trim),
    ];

    this.hullPrim = this._addPrim(hullParts, false, true);

    // ── Vintage Soviet "Vikhr-30" (Вихрь-30) Outboard Motor (pivots at stern transom!) ──
    const motorParts = [
      // Transom clamp bracket
      boxPart(0.22, 0.14, 0.24, 0, 0.04, 0.04, '#363b42'),
      // Rounded Soviet cowling hood (iconic two-tone red/blue/cream + white lower pan)
      boxPart(0.28, 0.42, 0.30, 0, -0.14, 0.30, p.motorCowl),
      boxPart(0.24, 0.34, 0.08, 0, -0.14, 0.47, p.motorCowl),
      boxPart(0.29, 0.44, 0.06, 0, -0.14, 0.16, '#d9dee3'),
      // Mid exhaust leg / driveshaft housing
      boxPart(0.11, 0.18, 0.56, 0, -0.12, -0.12, '#4a525a'),
      // Anti-cavitation plate & lower gearcase torpedo + skeg
      boxPart(0.24, 0.32, 0.03, 0, -0.14, -0.34, '#363b42'),
      cylPart(0.32, 0.055, 0.045, 0, -0.16, -0.44, '#2b3036', Math.PI * 0.5, 0),
      boxPart(0.03, 0.16, 0.18, 0, -0.14, -0.54, '#2b3036'),
      // 3-blade aluminum propeller at rear of gearcase
      boxPart(0.24, 0.03, 0.06, 0, -0.34, -0.44, p.trim),
      boxPart(0.06, 0.03, 0.24, 0, -0.34, -0.44, p.trim),
    ];
    this.motorPrim = this._addPrim(motorParts, false, true);

    // ── Translucent White V-Wake & Prop Wash Foam Ribbon (visible when moving!) ──
    const wakeColor = 'rgba(232, 246, 255, 0.62)';
    const wakeSoft = 'rgba(220, 240, 255, 0.34)';
    const wakeParts = [
      // Center prop wash boil right behind outboard
      boxPart(0.68, 2.8, 0.05, 0, -3.7, 0.03, wakeColor),
      boxPart(1.05, 3.6, 0.04, 0, -6.2, 0.02, wakeSoft),
      // Port & Starboard diverging V-wake foam arms
      boxPart(0.32, 5.2, 0.04, -1.45, -4.4, 0.02, wakeColor, 0, 0, -0.32),
      boxPart(0.32, 5.2, 0.04,  1.45, -4.4, 0.02, wakeColor, 0, 0,  0.32),
    ];
    this.wakePrim = this._addPrim(wakeParts, true, false);
  }

  _getFrame() {
    const origin = Cesium.Cartesian3.fromRadians(
      this.lonRad,
      this.latRad,
      this.waterH,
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

  _stepGeodesic(dFwd, dRight) {
    const { origin, up, forward, right } = this._getFrame();
    const dist = Math.hypot(dFwd, dRight);
    if (dist < 1e-6) {
      this._cartoScratch.longitude = this.lonRad;
      this._cartoScratch.latitude = this.latRad;
      return { carto: this._cartoScratch, nextForward: forward };
    }
    const moveDir = this._moveDirScratch;
    moveDir.x = (forward.x * dFwd + right.x * dRight) / dist;
    moveDir.y = (forward.y * dFwd + right.y * dRight) / dist;
    moveDir.z = (forward.z * dFwd + right.z * dRight) / dist;

    const rotAxis = Cesium.Cartesian3.cross(up, moveDir, this._rotAxisScratch);
    Cesium.Cartesian3.normalize(rotAxis, rotAxis);
    const radius = Cesium.Cartesian3.magnitude(origin);
    const theta = dist / Math.max(radius, 1);

    const q = Cesium.Quaternion.fromAxisAngle(rotAxis, theta, this._quatScratch);
    const rotMat = Cesium.Matrix3.fromQuaternion(q, this._rotTmp);
    const nextOrigin = Cesium.Matrix3.multiplyByVector(rotMat, origin, this._nextOriginScratch);
    const nextForward = Cesium.Matrix3.multiplyByVector(rotMat, forward, new Cesium.Cartesian3());

    const nextUp = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(nextOrigin, this._nextUpScratch);
    const dotFU = Cesium.Cartesian3.dot(nextForward, nextUp);
    nextForward.x -= nextUp.x * dotFU;
    nextForward.y -= nextUp.y * dotFU;
    nextForward.z -= nextUp.z * dotFU;
    Cesium.Cartesian3.normalize(nextForward, nextForward);

    const carto = Cesium.Cartographic.fromCartesian(nextOrigin, undefined, this._cartoScratch) || this._cartoScratch;
    return { carto, nextForward };
  }

  /**
   * Check whether a probe point is open water OR directly under a bridge deck spanning water
   * (map tiles draw bridge road strips over rivers, so we look ahead across the bridge width
   * while verifying there is NO dry land below boat headroom!).
   */
  _isPointWaterOrBridge(probeStep, forwardSign, excludeObjs) {
    const latDeg = Cesium.Math.toDegrees(probeStep.carto.latitude);
    const lonDeg = Cesium.Math.toDegrees(probeStep.carto.longitude);
    if (this.water.isWaterPoint(latDeg, lonDeg)) {
      return true;
    }

    // Not marked water on 2D map tile — could be a bridge road drawn over a river/canal!
    // Require: (1) NO dry land ground below bridge headroom (waterH + 1.85 m), AND
    //          (2) real water continuing on the far side of the bridge span (10..52 m ahead)!
    if (typeof this.world.sampleGroundBelow === 'function') {
      const belowH = this.world.sampleGroundBelow(probeStep.carto, this.waterH + 1.85, excludeObjs);
      if (Number.isFinite(belowH) && belowH > this.waterH + 0.42) {
        return false; // Genuine dry land bank, seawall, or shore — block!
      }
    }

    const dir = forwardSign < 0 ? -1 : 1;
    const lookAheads = [10, 18, 28, 40, 54];
    for (let k = 0; k < lookAheads.length; k++) {
      const ahead = this._stepGeodesic(dir * lookAheads[k], 0);
      const aLat = Cesium.Math.toDegrees(ahead.carto.latitude);
      const aLon = Cesium.Math.toDegrees(ahead.carto.longitude);
      if (this.water.isWaterPoint(aLat, aLon)) {
        return true; // Confirmed bridge over navigable water!
      }
    }
    return false;
  }

  /**
   * Strict water-only + under-bridge hull footprint probe:
   *  - Allows sailing cleanly UNDER overhead bridges & viaducts (ignores bridge decks above
   *    1.85 m headroom AND passes through bridge road stripes drawn on 2D map tiles!)
   *  - Still blocks dry land, shorelines, piers, rocks, and solid bridge pillars at waterline!
   */
  _isHullPositionInWater(dFwd, dRight, excludeObjs) {
    if (!this.water) return false;

    const { origin, up, forward } = this._getFrame();

    // 1. Horizontal 3D waterline raycast (+0.65 m above water — safely BELOW overhead bridge decks!)
    //    Catches solid bridge pillars, seawalls, piers, docks, and rocks right at hull height.
    if (Math.abs(dFwd) > 0.01 && typeof this.world.pickFromRay3D === 'function') {
      const moveSign = dFwd >= 0 ? 1 : -1;
      const rayDir = new Cesium.Cartesian3(forward.x * moveSign, forward.y * moveSign, forward.z * moveSign);
      const rayOrigin = new Cesium.Cartesian3(
        origin.x + up.x * 0.65,
        origin.y + up.y * 0.65,
        origin.z + up.z * 0.65
      );
      const hit = this.world.pickFromRay3D(rayOrigin, rayDir, excludeObjs);
      if (hit && hit.distance < Math.abs(dFwd) + 2.45) {
        return false; // Solid obstacle (pillar/seawall/pier) right at hull level!
      }
    }

    // 2. Probe 5 hull points: bow tip, port bow, starboard bow, center, stern
    const probes = [
      [dFwd + 2.45, dRight],
      [dFwd + 1.45, dRight - 0.85],
      [dFwd + 1.45, dRight + 0.85],
      [dFwd,        dRight],
      [dFwd - 2.15, dRight],
    ];
    for (let i = 0; i < probes.length; i++) {
      const st = this._stepGeodesic(probes[i][0], probes[i][1]);
      if (!this._isPointWaterOrBridge(st, dFwd, excludeObjs)) {
        return false;
      }
      // Check ONLY below 1.85 m boat headroom (so overhead bridges NEVER block the boat,
      // while shallow banks, low piers, and dry ground below headroom still stop the hull!)
      if (i <= 2 && typeof this.world.sampleGroundBelow === 'function') {
        const gBelow = this.world.sampleGroundBelow(st.carto, this.waterH + 1.85, excludeObjs);
        if (Number.isFinite(gBelow) && gBelow > this.waterH + 0.45) {
          return false;
        }
      }
    }
    return true;
  }

  /**
   * Advance realistic Progress-2 outboard water physics (driven or bobbing idle at anchor).
   */
  stepPhysics(dt, input, isDriven, excludeObjs = []) {
    const safeDt = Math.min(dt, 0.05);
    this.bobPhase = (this.bobPhase + safeDt * 2.2) % (Math.PI * 200);

    // Live water surface height & wave bob from WaterManager
    const latDeg = Cesium.Math.toDegrees(this.latRad);
    const lonDeg = Cesium.Math.toDegrees(this.lonRad);
    const wInfo = this.water?.getWaterInfoAt(latDeg, lonDeg);
    if (wInfo && Number.isFinite(wInfo.surfaceHeight)) {
      this.waterH = Cesium.Math.lerp(this.waterH, wInfo.surfaceHeight, Math.min(1, safeDt * 10));
    }

    if (!isDriven) {
      // Gently decelerate & float on waves when unmanned
      this.vFwd *= Math.exp(-safeDt * 2.4);
      if (Math.abs(this.vFwd) < 0.05) this.vFwd = 0;
      this.steerAngle = Cesium.Math.lerp(this.steerAngle, 0, Math.min(1, safeDt * 4));
      this.heelRoll = Cesium.Math.lerp(this.heelRoll, 0, Math.min(1, safeDt * 4));
      this.planePitch = Cesium.Math.lerp(this.planePitch, 0, Math.min(1, safeDt * 4));
      this.wakeIntensity = Math.max(0, this.wakeIntensity - safeDt * 1.4);
      this.rpm = 750;
      this.gear = 'N';
      this._syncVisuals(safeDt);
      return;
    }

    const throttle = Math.max(0, Math.min(1, input.driveThrottle || (input.forward > 0 ? input.forward : 0)));
    const reverse = Math.max(0, Math.min(1, input.driveBrake || (input.forward < 0 ? -input.forward : 0)));
    const steerIn = Math.max(-1, Math.min(1, input.right || 0));

    // Smooth Vikhr-30 outboard steering swivel
    this.steerAngle = Cesium.Math.lerp(this.steerAngle, steerIn, Math.min(1, safeDt * 7.5));

    // Outboard propulsion & realistic hydrodynamic hull drag tuned to reach true 100 km/h!
    const maxFwd = this.preset.maxSpeedMs;
    const maxRev = 7.0;
    let thrustAccel = 0;
    if (throttle > 0.02) {
      thrustAccel = 14.2 * throttle * (1 - Math.max(0, this.vFwd / maxFwd) * 0.24);
      this.gear = 'F';
    } else if (reverse > 0.02) {
      if (this.vFwd > 0.8) {
        // Reverse thrust acts as strong water brake first
        thrustAccel = -14.5 * reverse;
        this.gear = 'F';
      } else {
        thrustAccel = -5.5 * reverse * (1 - Math.max(0, -this.vFwd / maxRev) * 0.68);
        this.gear = 'R';
      }
    } else {
      this.gear = Math.abs(this.vFwd) < 0.35 ? 'N' : (this.vFwd > 0 ? 'F' : 'R');
    }

    // At v = 27.8 m/s (100 km/h): drag = 9.7 m/s² < thrust = 10.8 m/s² -> smoothly hits & holds 100 km/h!
    const waterDrag = -this.vFwd * (0.14 + 0.0075 * Math.abs(this.vFwd));
    this.vFwd += (thrustAccel + waterDrag) * safeDt;
    this.vFwd = Cesium.Math.clamp(this.vFwd, -maxRev, maxFwd);
    if (Math.abs(this.vFwd) < 0.03 && throttle < 0.02 && reverse < 0.02) {
      this.vFwd = 0;
    }

    // Realistic outboard yaw rate: active steering even at low throttle + stable 100 km/h high-speed carving
    const speedFactor = Math.min(1.0, Math.abs(this.vFwd) / 3.8);
    const thrustTurn = (throttle > 0.05 || reverse > 0.05) ? 0.42 : 0.0;
    const turnAuthority = Math.max(speedFactor, thrustTurn);
    const turnSign = this.vFwd < -0.25 ? -1 : 1;
    const yawRate = this.steerAngle * turnSign * turnAuthority * (1.35 - 0.52 * Math.min(1, Math.abs(this.vFwd) / maxFwd));

    if (Math.abs(yawRate) > 1e-4) {
      const { up, forward, right } = this._getFrame();
      const dYaw = yawRate * safeDt;
      const cosY = Math.cos(dYaw);
      const sinY = Math.sin(dYaw);
      const nx = forward.x * cosY + right.x * sinY;
      const ny = forward.y * cosY + right.y * sinY;
      const nz = forward.z * cosY + right.z * sinY;
      this.forwardEcef.x = nx;
      this.forwardEcef.y = ny;
      this.forwardEcef.z = nz;
      Cesium.Cartesian3.normalize(this.forwardEcef, this.forwardEcef);
    }

    // Advance hull STRICTLY inside water — NEVER let boat drive onto dry land!
    const stepFwd = this.vFwd * safeDt;
    if (Math.abs(stepFwd) > 1e-5) {
      if (this._isHullPositionInWater(stepFwd, 0, excludeObjs)) {
        const st = this._stepGeodesic(stepFwd, 0);
        this.lonRad = st.carto.longitude;
        this.latRad = st.carto.latitude;
        Cesium.Cartesian3.clone(st.nextForward, this.forwardEcef);
      } else {
        // Hit shoreline or pier -> try sliding gently left/right parallel to shore, else bounce softly back!
        const slideAmt = Math.abs(stepFwd) * 0.55;
        if (this._isHullPositionInWater(stepFwd * 0.3, slideAmt, excludeObjs)) {
          const st = this._stepGeodesic(stepFwd * 0.3, slideAmt);
          this.lonRad = st.carto.longitude;
          this.latRad = st.carto.latitude;
          this.vFwd *= 0.65;
        } else if (this._isHullPositionInWater(stepFwd * 0.3, -slideAmt, excludeObjs)) {
          const st = this._stepGeodesic(stepFwd * 0.3, -slideAmt);
          this.lonRad = st.carto.longitude;
          this.latRad = st.carto.latitude;
          this.vFwd *= 0.65;
        } else {
          // Firmly stopped by shore: nudge gently away from bank if moving forward
          this.vFwd = this.vFwd > 0 ? Math.min(0, -this.vFwd * 0.18) : 0;
        }
      }
    }

    // Dynamic planing bow-lift pitch & banking heel roll into turns
    const speedFrac = Math.min(1, Math.abs(this.vFwd) / maxFwd);
    const targetPitch = (this.vFwd > 0 ? 1 : -0.35) * (0.04 + 0.095 * speedFrac + 0.04 * throttle);
    const targetRoll = -this.steerAngle * speedFrac * 0.22;
    this.planePitch = Cesium.Math.lerp(this.planePitch, targetPitch, Math.min(1, safeDt * 4.5));
    this.heelRoll = Cesium.Math.lerp(this.heelRoll, targetRoll, Math.min(1, safeDt * 5.0));

    // Engine RPM & wake foam
    this.rpm = Math.round(850 + Math.max(throttle * 0.85, speedFrac) * 4400);
    this.wakeIntensity = Cesium.Math.lerp(this.wakeIntensity, speedFrac > 0.12 ? speedFrac : 0, Math.min(1, safeDt * 4.0));

    this._syncVisuals(safeDt);
  }

  _syncVisuals() {
    const { origin, up, forward, right } = this._getFrame();

    // Gentle wave pitch & roll bobbing on water
    const waveBobZ = Math.sin(this.bobPhase) * 0.045;
    const wavePitch = Math.sin(this.bobPhase * 0.85 + 0.6) * 0.025 + this.planePitch;
    const waveRoll = Math.cos(this.bobPhase * 0.72) * 0.032 + this.heelRoll;

    const wf = this._worldFrame;
    wf[0]  = right.x;   wf[1]  = right.y;   wf[2]  = right.z;   wf[3]  = 0;
    wf[4]  = forward.x; wf[5]  = forward.y; wf[6]  = forward.z; wf[7]  = 0;
    wf[8]  = up.x;      wf[9]  = up.y;      wf[10] = up.z;      wf[11] = 0;
    wf[12] = origin.x + up.x * waveBobZ;
    wf[13] = origin.y + up.y * waveBobZ;
    wf[14] = origin.z + up.z * waveBobZ;
    wf[15] = 1;

    // Hull transform (pitch around +X, roll around +Y)
    const rPitch = Cesium.Matrix3.fromRotationX(wavePitch, this._rotTmp);
    const rRoll = Cesium.Matrix3.fromRotationY(waveRoll, this._rotTmp2);
    const hullRot = Cesium.Matrix3.multiply(rPitch, rRoll, new Cesium.Matrix3());
    const lm = this._localMat;
    lm[0]  = hullRot[0]; lm[1]  = hullRot[1]; lm[2]  = hullRot[2]; lm[3]  = 0;
    lm[4]  = hullRot[3]; lm[5]  = hullRot[4]; lm[6]  = hullRot[5]; lm[7]  = 0;
    lm[8]  = hullRot[6]; lm[9]  = hullRot[7]; lm[10] = hullRot[8]; lm[11] = 0;
    lm[12] = 0;          lm[13] = 0;          lm[14] = 0;          lm[15] = 1;

    const hullWorld = Cesium.Matrix4.multiply(wf, lm, new Cesium.Matrix4());
    if (this.hullPrim) {
      Cesium.Matrix4.clone(hullWorld, this.hullPrim.modelMatrix);
    }

    // Swiveling Vikhr-30 outboard motor attached to stern transom (y = -2.26 m, z = +0.44 m)
    if (this.motorPrim) {
      const mYaw = Cesium.Matrix3.fromRotationZ(-this.steerAngle * 0.45);
      const mMat = Cesium.Matrix4.fromRotationTranslation(mYaw, new Cesium.Cartesian3(0, -2.26, 0.44));
      Cesium.Matrix4.multiply(hullWorld, mMat, this.motorPrim.modelMatrix);
    }

    // Dynamic trailing V-wake foam behind stern
    if (this.wakePrim) {
      const showWake = this.wakeIntensity > 0.08;
      this.wakePrim.show = showWake;
      if (showWake) {
        const sLen = 0.45 + this.wakeIntensity * 1.15;
        const sWid = 0.65 + this.wakeIntensity * 0.55;
        const wMat = Cesium.Matrix4.fromScale(new Cesium.Cartesian3(sWid, sLen, 1.0));
        Cesium.Matrix4.multiply(wf, wMat, this.wakePrim.modelMatrix);
      }
    }
  }

  getSeatWorldPos() {
    const { origin, up, forward, right } = this._getFrame();
    // Starboard helm seat right behind the panoramic windshield
    return new Cesium.Cartesian3(
      origin.x + right.x * 0.34 - forward.x * 0.24 + up.x * 0.06,
      origin.y + right.y * 0.34 - forward.y * 0.24 + up.y * 0.06,
      origin.z + right.z * 0.34 - forward.z * 0.24 + up.z * 0.06
    );
  }

  getExcludedObjects() {
    return this.primitives;
  }

  destroy() {
    for (const p of this.primitives) {
      if (p && !p.isDestroyed()) {
        this.viewer.scene.primitives.remove(p);
      }
    }
    this.primitives = [];
  }
}

export class BoatManager {
  constructor(viewer, world, water, callbacks = {}) {
    this.viewer = viewer;
    this.world = world;
    this.water = water;
    this.callbacks = callbacks;
    this.isMobile = world.isMobile;

    this.boats = [];
    this.activeBoat = null;
    this.nearbyBoat = null;
    this.cameraMode = 'chase'; // 'chase' | 'helm'
    this.camYawOffset = 0;
    this.camPitchRad = -0.14;

    this._lastSpawnLat = null;
    this._lastSpawnLon = null;
    this._lastWaterSheetRef = null;
    this._presetCounter = 0;

    this.boardState = null; // { phase: 'entering' | 'exiting', boat, elapsed, duration, startLon, startLat, startH, endLon, endLat, endH }

    this._camPosScratch = new Cesium.Cartesian3();
    this._camDirScratch = new Cesium.Cartesian3();
    this._camUpScratch = new Cesium.Cartesian3();
    this._viewOpts = {
      destination: this._camPosScratch,
      orientation: {
        direction: this._camDirScratch,
        up: this._camUpScratch,
      },
    };
  }

  isPiloting() {
    return this.activeBoat !== null;
  }

  isControllingPlayer() {
    return this.activeBoat !== null || this.boardState !== null;
  }

  addLookDelta(dYaw, dPitch) {
    this.camYawOffset = Cesium.Math.clamp(this.camYawOffset + dYaw, -Math.PI * 0.95, Math.PI * 0.95);
    this.camPitchRad = Cesium.Math.clamp(this.camPitchRad + dPitch, -0.58, 0.52);
  }

  toggleCameraMode() {
    this.cameraMode = this.cameraMode === 'chase' ? 'helm' : 'chase';
    this.camYawOffset = 0;
    return this.cameraMode;
  }

  _clearBoats() {
    for (const b of this.boats) {
      if (b !== this.activeBoat) {
        b.destroy();
      }
    }
    this.boats = this.activeBoat ? [this.activeBoat] : [];
    this._syncExclusions();
  }

  _syncExclusions() {
    if (!this.world || typeof this.world.addExtraHeightExclusions !== 'function') return;
    const list = [];
    for (const b of this.boats) {
      list.push(...b.getExcludedObjects());
    }
    if (list.length > 0) {
      this.world.addExtraHeightExclusions(list);
    }
  }

  /**
   * Automatically spawn vintage Soviet Progress-2 boats right next to nearby shorelines
   * whenever local water locks height or the player travels to a new coast/lake/river.
   * Guarantees boats ONLY spawn in shallow shore water — NEVER deep open water, NEVER on land!
   */
  maybeSpawnNearShore(latDeg, lonDeg, force = false) {
    if (this.world.mode === 'demo' || !this.water) return;
    const sheet = this.water.localSheets?.[0];
    if (!sheet || !sheet.hasHeightLock) return;

    let distM = Infinity;
    if (this._lastSpawnLat !== null && this._lastSpawnLon !== null) {
      const cosLat = Math.max(0.15, Math.cos((latDeg * Math.PI) / 180));
      distM = Math.hypot(
        (latDeg - this._lastSpawnLat) * 111320,
        (lonDeg - this._lastSpawnLon) * 111320 * cosLat
      );
    }

    const sheetChanged = sheet !== this._lastWaterSheetRef;
    if (!force && !sheetChanged && distM < 450 && this.boats.length > 0) return;

    const candidates = this.water.getShorelineSpawnCandidates(latDeg, lonDeg, this.isMobile ? 3 : 5, 1100);
    if (candidates.length === 0) return;

    this._lastSpawnLat = latDeg;
    this._lastSpawnLon = lonDeg;
    this._lastWaterSheetRef = sheet;

    this._clearBoats();
    const exclude = this._getAllExcluded();

    for (const c of candidates) {
      if (this.boats.length >= (this.isMobile ? 3 : 5)) break;
      // Reject if 3D tiles show dry land/pier/bridge sticking above water at this spot
      const carto = new Cesium.Cartographic(Cesium.Math.toRadians(c.lon), Cesium.Math.toRadians(c.lat), 0);
      const gH = this.world.sampleGroundHeight(carto, exclude, c.waterH);
      if (Number.isFinite(gH) && gH > c.waterH + 0.45) continue;

      const preset = PROGRESS_PRESETS[this._presetCounter++ % PROGRESS_PRESETS.length];
      const boat = new SovietProgressBoat(
        this.viewer,
        this.world,
        this.water,
        preset,
        Cesium.Math.toRadians(c.lat),
        Cesium.Math.toRadians(c.lon),
        c.waterH,
        c.headingRad
      );

      // Final 5-point hull check: NEVER keep a boat whose bow/stern touches land!
      if (!boat._isHullPositionInWater(0, 0, exclude)) {
        boat.destroy();
        continue;
      }

      this.boats.push(boat);
    }

    this._syncExclusions();
  }

  /**
   * Manual "Spawn Boat at Shore" action: places a weathered Soviet Progress-2 strictly
   * in water right next to the closest shoreline (NEVER spawns on land!).
   */
  spawnBoatAtNearestShore(player) {
    if (!this.water || this.world.mode === 'demo') return null;
    const latDeg = Cesium.Math.toDegrees(player.latRad);
    const lonDeg = Cesium.Math.toDegrees(player.lonRad);
    const candidates = this.water.getShorelineSpawnCandidates(latDeg, lonDeg, 8, 1600);
    if (candidates.length === 0) return null;

    const exclude = this._getAllExcluded(player);
    for (const c of candidates) {
      const carto = new Cesium.Cartographic(Cesium.Math.toRadians(c.lon), Cesium.Math.toRadians(c.lat), 0);
      const gH = this.world.sampleGroundHeight(carto, exclude, c.waterH);
      if (Number.isFinite(gH) && gH > c.waterH + 0.45) continue;

      const preset = PROGRESS_PRESETS[this._presetCounter++ % PROGRESS_PRESETS.length];
      const boat = new SovietProgressBoat(
        this.viewer,
        this.world,
        this.water,
        preset,
        Cesium.Math.toRadians(c.lat),
        Cesium.Math.toRadians(c.lon),
        c.waterH,
        c.headingRad
      );
      if (!boat._isHullPositionInWater(0, 0, exclude)) {
        boat.destroy();
        continue;
      }
      this.boats.push(boat);
      this._syncExclusions();
      return boat;
    }
    return null;
  }

  _getAllExcluded(player = null) {
    const out = [];
    for (const b of this.boats) out.push(...b.getExcludedObjects());
    if (player?.avatar) out.push(...player.avatar.getExcludedObjects());
    return out;
  }

  toggleBoardExit(player) {
    if (this.boardState) return false;
    if (this.activeBoat) {
      this._startExit(player);
      return true;
    }
    if (this.nearbyBoat && player.scale <= 2.2) {
      this._startBoard(player, this.nearbyBoat);
      return true;
    }
    return false;
  }

  forceExit(player) {
    if (this.activeBoat) {
      this.activeBoat.vFwd = 0;
    }
    this.activeBoat = null;
    this.boardState = null;
    player.avatar.setVisible(true);
    this.callbacks.onStateChange?.('exited', null);
  }

  _startBoard(player, boat) {
    player.vaultState = null;
    player._resetSwimState();
    const seatCarto = Cesium.Cartographic.fromCartesian(boat.getSeatWorldPos());
    this.boardState = {
      phase: 'entering',
      boat,
      elapsed: 0,
      duration: 0.45,
      startLon: player.lonRad,
      startLat: player.latRad,
      startH: player.feetHeight,
      endLon: seatCarto.longitude,
      endLat: seatCarto.latitude,
      endH: seatCarto.height,
    };
    this.callbacks.onStateChange?.('entering', boat);
  }

  _startExit(player) {
    const boat = this.activeBoat;
    boat.vFwd *= 0.25;
    const { origin, up, forward, right } = boat._getFrame();
    const exclude = this._getAllExcluded(player);

    // Prefer stepping out onto nearby dry shore if parked beside a bank/dock; otherwise splash into water!
    let exitPos = null;
    let isDryExit = false;
    const offsets = [
      [1.8, 0], [-1.8, 0], [3.2, 0], [-3.2, 0], [0, 3.2], [0, -3.2],
    ];
    for (const [rOff, fOff] of offsets) {
      const p = new Cesium.Cartesian3(
        origin.x + right.x * rOff + forward.x * fOff,
        origin.y + right.y * rOff + forward.y * fOff,
        origin.z + right.z * rOff + forward.z * fOff
      );
      const c = Cesium.Cartographic.fromCartesian(p);
      if (!c) continue;
      const latD = Cesium.Math.toDegrees(c.latitude);
      const lonD = Cesium.Math.toDegrees(c.longitude);
      if (!this.water.isWaterPoint(latD, lonD)) {
        const gH = this.world.sampleGroundHeight(c, exclude, boat.waterH);
        if (Number.isFinite(gH) && Math.abs(gH - boat.waterH) < 2.4) {
          exitPos = { lon: c.longitude, lat: c.latitude, h: gH };
          isDryExit = true;
          break;
        }
      }
    }

    if (!exitPos) {
      // Splash cleanly into water beside starboard gunwale
      const p = new Cesium.Cartesian3(
        origin.x + right.x * 1.9,
        origin.y + right.y * 1.9,
        origin.z + right.z * 1.9
      );
      const c = Cesium.Cartographic.fromCartesian(p);
      exitPos = { lon: c.longitude, lat: c.latitude, h: boat.waterH - 1.35 };
    }

    const seatCarto = Cesium.Cartographic.fromCartesian(boat.getSeatWorldPos());
    this.activeBoat = null;
    this.boardState = {
      phase: 'exiting',
      boat,
      isDryExit,
      elapsed: 0,
      duration: 0.42,
      startLon: seatCarto.longitude,
      startLat: seatCarto.latitude,
      startH: seatCarto.height,
      endLon: exitPos.lon,
      endLat: exitPos.lat,
      endH: exitPos.h,
    };
    this.callbacks.onStateChange?.('exiting', boat);
  }

  update(dt, input, player) {
    const safeDt = Math.min(dt, 0.05);

    // Opportunistically populate shoreline boats once local water finishes height-locking
    if (!this.isPiloting() && player.scale <= 3.0 && this.water?.localSheets?.[0]?.hasHeightLock) {
      const sheet = this.water.localSheets[0];
      if (sheet !== this._lastWaterSheetRef) {
        this.maybeSpawnNearShore(
          Cesium.Math.toDegrees(player.latRad),
          Cesium.Math.toDegrees(player.lonRad),
          false
        );
      }
    }

    const exclude = this._getAllExcluded(player);

    // Update all boats (active piloted boat + bobbing moored boats)
    for (const boat of this.boats) {
      boat.stepPhysics(safeDt, input, boat === this.activeBoat, exclude);
    }

    // Handle boarding / disembarking animation
    if (this.boardState) {
      const bs = this.boardState;
      bs.elapsed += safeDt;
      const u = Math.min(1, bs.elapsed / bs.duration);
      const ease = u * u * (3 - 2 * u);

      let dLon = bs.endLon - bs.startLon;
      if (dLon > Math.PI) dLon -= Math.PI * 2;
      if (dLon < -Math.PI) dLon += Math.PI * 2;

      player.lonRad = bs.startLon + dLon * ease;
      player.latRad = Cesium.Math.lerp(bs.startLat, bs.endLat, ease);
      player.feetHeight = Cesium.Math.lerp(bs.startH, bs.endH, ease) + Math.sin(u * Math.PI) * 0.45;

      const { up, forward } = bs.boat._getFrame();
      player.avatar.setFirstPersonMode(false);
      player.avatar.setVisible(true);
      player.avatar.update(player.lonRad, player.latRad, player.feetHeight, forward, up, u * 4, 0.8, 0.35 * u, 1.0);
      this._applyBoatCamera(bs.boat, 1.0);

      if (u >= 1) {
        this.boardState = null;
        if (bs.phase === 'entering') {
          this.activeBoat = bs.boat;
          this.camYawOffset = 0;
          this.camPitchRad = -0.14;
          this.callbacks.onStateChange?.('entered', bs.boat);
        } else {
          player.lonRad = bs.endLon;
          player.latRad = bs.endLat;
          player.feetHeight = bs.endH;
          player.targetGroundHeight = bs.endH;
          player.verticalVelocity = 0;
          player.isGrounded = bs.isDryExit;
          player.isSwimming = !bs.isDryExit;
          if (!bs.isDryExit) {
            player.waterSurfaceH = bs.boat.waterH;
            player.waterSplash = 1.0;
          }
          player.avatar.setFirstPersonMode(player.viewMode === '1p');
          player.avatar.setVisible(true);
          this.callbacks.onStateChange?.('exited', bs.boat);
        }
      }
      return;
    }

    // Active piloting: seat avatar in Progress-2 helm & position chase/helm camera
    if (this.activeBoat) {
      const boat = this.activeBoat;
      const seatPos = boat.getSeatWorldPos();
      const seatCarto = Cesium.Cartographic.fromCartesian(seatPos);
      if (seatCarto) {
        player.lonRad = seatCarto.longitude;
        player.latRad = seatCarto.latitude;
        player.feetHeight = seatCarto.height;
      }
      const { up, forward } = boat._getFrame();
      Cesium.Cartesian3.clone(forward, player.forwardEcef);
      player.currentSpeedMs = Math.abs(boat.vFwd);

      player.avatar.setFirstPersonMode(this.cameraMode === 'helm');
      player.avatar.setVisible(true);
      // Seated captain pose (crouch=0.72 fits naturally on the wooden bench behind the windshield!)
      player.avatar.update(player.lonRad, player.latRad, player.feetHeight, forward, up, 0, 0, 0.72, 1.0);

      // Gentle auto-recenter chase camera when moving forward
      if (Math.abs(boat.vFwd) > 1.5 && Math.abs(this.camYawOffset) > 0.01) {
        this.camYawOffset *= Math.exp(-safeDt * 1.4);
      }

      this._applyBoatCamera(boat, 1.0);
      this.nearbyBoat = null;
      return;
    }

    // Find closest boardable shoreline boat (within 8.5 m — works from shore OR swimming!)
    this.nearbyBoat = null;
    if (player.scale <= 2.2 && !player.flyMode) {
      const pLat = Cesium.Math.toDegrees(player.latRad);
      const pLon = Cesium.Math.toDegrees(player.lonRad);
      const cosLat = Math.max(0.15, Math.cos(player.latRad));
      let bestDist = 8.5;
      for (const b of this.boats) {
        const bLat = Cesium.Math.toDegrees(b.latRad);
        const bLon = Cesium.Math.toDegrees(b.lonRad);
        const d = Math.hypot((bLat - pLat) * 111320, (bLon - pLon) * 111320 * cosLat);
        if (d < bestDist) {
          bestDist = d;
          this.nearbyBoat = b;
        }
      }
    }
  }

  _applyBoatCamera(boat) {
    const { origin, up, forward, right } = boat._getFrame();
    const cosY = Math.cos(this.camYawOffset);
    const sinY = Math.sin(this.camYawOffset);
    const lookFwdX = forward.x * cosY + right.x * sinY;
    const lookFwdY = forward.y * cosY + right.y * sinY;
    const lookFwdZ = forward.z * cosY + right.z * sinY;

    const camPos = this._camPosScratch;
    const camDir = this._camDirScratch;
    const camUp = this._camUpScratch;

    const frustum = this.viewer.camera.frustum;
    frustum.near = 0.12;
    frustum.far = 220000;

    if (this.cameraMode === 'helm') {
      // 1st-Person Captain view right behind the curved Progress-2 windshield!
      camPos.x = origin.x + right.x * 0.34 - forward.x * 0.12 + up.x * 1.24;
      camPos.y = origin.y + right.y * 0.34 - forward.y * 0.12 + up.y * 1.24;
      camPos.z = origin.z + right.z * 0.34 - forward.z * 0.12 + up.z * 1.24;
      const cosP = Math.cos(this.camPitchRad);
      const sinP = Math.sin(this.camPitchRad);
      camDir.x = lookFwdX * cosP + up.x * sinP;
      camDir.y = lookFwdY * cosP + up.y * sinP;
      camDir.z = lookFwdZ * cosP + up.z * sinP;
      Cesium.Cartesian3.normalize(camDir, camDir);
      camUp.x = up.x * cosP - lookFwdX * sinP;
      camUp.y = up.y * cosP - lookFwdY * sinP;
      camUp.z = up.z * cosP - lookFwdZ * sinP;
      Cesium.Cartesian3.normalize(camUp, camUp);
    } else {
      // Dynamic 3rd-Person Chase Camera over stern wake
      const dist = 7.4 + Math.min(2.2, Math.abs(boat.vFwd) * 0.14);
      const lift = 2.75 - Math.sin(this.camPitchRad) * 2.4;
      camPos.x = origin.x - lookFwdX * dist + up.x * Math.max(1.1, lift);
      camPos.y = origin.y - lookFwdY * dist + up.y * Math.max(1.1, lift);
      camPos.z = origin.z - lookFwdZ * dist + up.z * Math.max(1.1, lift);

      const aimX = origin.x + forward.x * 1.2 + up.x * 0.85;
      const aimY = origin.y + forward.y * 1.2 + up.y * 0.85;
      const aimZ = origin.z + forward.z * 1.2 + up.z * 0.85;
      camDir.x = aimX - camPos.x;
      camDir.y = aimY - camPos.y;
      camDir.z = aimZ - camPos.z;
      Cesium.Cartesian3.normalize(camDir, camDir);

      // Gram-Schmidt camera up perpendicular to camDir
      const dotU = camDir.x * up.x + camDir.y * up.y + camDir.z * up.z;
      camUp.x = up.x - camDir.x * dotU;
      camUp.y = up.y - camDir.y * dotU;
      camUp.z = up.z - camDir.z * dotU;
      Cesium.Cartesian3.normalize(camUp, camUp);
    }

    this.world.updateRealWorldSun(boat.latRad, boat.lonRad, 1.0);
    this.viewer.camera.setView(this._viewOpts);
  }

  getDriveTelemetry() {
    if (!this.activeBoat) return null;
    const b = this.activeBoat;
    return {
      speedKmh: Math.round(Math.abs(b.vFwd) * 3.6),
      gear: b.gear,
      rpmFrac: Math.min(1, Math.max(0, (b.rpm - 750) / 4500)),
      isDrifting: false,
      label: b.preset.label,
      isBoat: true,
    };
  }
}
