/**
 * WalkTheWorld — Real 3D Open Backpack with Live Rigid-Body Physics Collisions
 *
 * True hollow 3D Explorer Pack rendered directly in the 3D scene in front of the player:
 *   - 5-wall hollow ballistic-nylon interior cavity + open hinged 3D lid + metallic zipper rim
 *   - Real-time sub-stepped 3D rigid-body physics simulation (gravity, wall bounces, friction,
 *     angular spin, and pairwise item-vs-item impulse collisions)
 *   - Contains ONLY the 8 real interactive 3D gear & weapon models (zero decorative filler!):
 *       1. 5" Freestyle FPV Drone    (lifts out & sets on ground -> FPV Flight)
 *       2. Twin-Thruster Fly Jetpack (toggles Walk / Fly Mode)
 *       3. Graffiti Spray Paint Can  (opens Freehand Graffiti Spray Mode)
 *       4. Wooden House Door         (opens House Door & Interior Builder)
 *       5. 9mm Pistol                (equips / holsters Pistol)
 *       6. Compact Full-Auto SMG     (equips / holsters SMG)
 *       7. Semi-Auto Marksman Rifle  (equips / holsters Semi Rifle)
 *       8. 12-Gauge Pump Shotgun     (equips / holsters Shotgun)
 *   - Drag on canvas to physically tilt/shake the open backpack and watch items slide & collide!
 */

const Cesium = window.Cesium;

const CAVITY_HALF_X = 0.235;
const CAVITY_HALF_Y = 0.145;
const CAVITY_BOT_Z = -0.135;
const CAVITY_TOP_Z = 0.135;

function buildTransform(tx, ty, tz, rotZ = 0, rotX = 0, rotY = 0) {
  if (rotZ === 0 && rotX === 0 && rotY === 0) {
    return Cesium.Matrix4.fromTranslation(new Cesium.Cartesian3(tx, ty, tz));
  }
  let r = Cesium.Matrix3.IDENTITY;
  if (rotZ !== 0) r = Cesium.Matrix3.fromRotationZ(rotZ);
  if (rotX !== 0) {
    const rx = Cesium.Matrix3.fromRotationX(rotX);
    r = r === Cesium.Matrix3.IDENTITY ? rx : Cesium.Matrix3.multiply(r, rx, new Cesium.Matrix3());
  }
  if (rotY !== 0) {
    const ry = Cesium.Matrix3.fromRotationY(rotY);
    r = r === Cesium.Matrix3.IDENTITY ? ry : Cesium.Matrix3.multiply(r, ry, new Cesium.Matrix3());
  }
  return Cesium.Matrix4.fromRotationTranslation(r, new Cesium.Cartesian3(tx, ty, tz));
}

function makeBox(sx, sy, sz, tx, ty, tz, colorCss, alpha = 1.0, rotZ = 0, rotX = 0, rotY = 0) {
  const col = Cesium.Color.fromCssColorString(colorCss).withAlpha(alpha);
  return new Cesium.GeometryInstance({
    geometry: Cesium.BoxGeometry.fromDimensions({
      dimensions: new Cesium.Cartesian3(sx, sy, sz),
      vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
    }),
    modelMatrix: buildTransform(tx, ty, tz, rotZ, rotX, rotY),
    attributes: {
      color: Cesium.ColorGeometryInstanceAttribute.fromColor(col),
    },
  });
}

function makeCyl(len, rTop, rBot, tx, ty, tz, colorCss, alpha = 1.0, rotZ = 0, rotX = 0, rotY = 0) {
  const col = Cesium.Color.fromCssColorString(colorCss).withAlpha(alpha);
  return new Cesium.GeometryInstance({
    geometry: new Cesium.CylinderGeometry({
      length: len,
      topRadius: rTop,
      bottomRadius: rBot,
      slices: 14,
      vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
    }),
    modelMatrix: buildTransform(tx, ty, tz, rotZ, rotX, rotY),
    attributes: {
      color: Cesium.ColorGeometryInstanceAttribute.fromColor(col),
    },
  });
}

function makeSphere(rx, ry, rz, tx, ty, tz, colorCss, alpha = 1.0) {
  const col = Cesium.Color.fromCssColorString(colorCss).withAlpha(alpha);
  return new Cesium.GeometryInstance({
    geometry: new Cesium.EllipsoidGeometry({
      radii: new Cesium.Cartesian3(rx, ry, rz),
      stackPartitions: 10,
      slicePartitions: 12,
      vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
    }),
    modelMatrix: Cesium.Matrix4.fromTranslation(new Cesium.Cartesian3(tx, ty, tz)),
    attributes: {
      color: Cesium.ColorGeometryInstanceAttribute.fromColor(col),
    },
  });
}

export class Backpack3DManager {
  constructor(viewer, audio = null, callbacks = {}) {
    this.viewer = viewer;
    this.audio = audio;
    this.callbacks = callbacks;

    this.active = false;
    this.hoveredId = null;
    this.tiltX = 0; // Interactive roll tilt (rad) when user drags
    this.tiltY = 0; // Interactive pitch tilt (rad)
    this.targetTiltX = 0;
    this.targetTiltY = 0;
    this._dragging = false;
    this._dragMoved = false;
    this._downX = 0;
    this._downY = 0;
    this._lastX = 0;
    this._lastY = 0;
    this._savedNearPlane = 0.1;
    this._lastBumpSoundMs = 0;
    this._hoverPulse = 0;

    // World transform of the open 3D backpack cavity
    this.packMatrix = new Cesium.Matrix4();
    this.invPackMatrix = new Cesium.Matrix4();
    this.packRot3 = new Cesium.Matrix3();
    this._playerWorldFrame = new Cesium.Matrix4();
    this._scratchLocal = new Cesium.Matrix4();
    this._scratchPos = new Cesium.Cartesian3();
    this._scratchDir = new Cesium.Cartesian3();
    this._camPosScratch = new Cesium.Cartesian3();
    this._camDirScratch = new Cesium.Cartesian3();
    this._camUpScratch = new Cesium.Cartesian3();

    this.primitives = [];
    this.packShellPrim = null;
    this.packLidPrim = null;
    this.hoverGlowPrim = null;
    this.items = []; // All 8 clickable rigid-body 3D items inside the open backpack
    this.storedIds = new Set(); // Items currently stored on a house storage shelf (hidden from backpack!)

    this._buildPrimitives();
    this._bindPointerEvents();
  }

  setStoredItems(idsIterable) {
    this.storedIds = new Set(idsIterable || []);
    for (const it of this.items) {
      it.carried = !this.storedIds.has(it.id);
      if (this.active && it.prim) {
        it.prim.show = it.carried;
      }
    }
  }

  getCarriedItemIds() {
    return this.items.filter((it) => !this.storedIds.has(it.id)).map((it) => it.id);
  }

  _addPrim(instances, translucent = false) {
    const prim = this.viewer.scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: instances,
        appearance: new Cesium.PerInstanceColorAppearance({
          translucent,
          closed: !translucent,
        }),
        modelMatrix: Cesium.Matrix4.clone(Cesium.Matrix4.IDENTITY),
        shadows: Cesium.ShadowMode.DISABLED,
        allowPicking: false,
        asynchronous: false,
        show: false,
      })
    );
    this.primitives.push(prim);
    return prim;
  }

  _buildPrimitives() {
    const outerCol = '#243247';
    const outerAccent = '#3b4d66';
    const innerWallCol = '#182334';
    const innerFloorCol = '#1f2d42';
    const rimCol = '#cbd5e1';
    const cyanTrim = '#38bdf8';

    // 1. TRUE HOLLOW 5-WALL 3D BACKPACK CONTAINER (open top + ergonomic low front lip)
    const W = CAVITY_HALF_X * 2; // 0.47 m
    const D = CAVITY_HALF_Y * 2; // 0.29 m
    const H = CAVITY_TOP_Z - CAVITY_BOT_Z; // 0.27 m
    const t = 0.018; // Wall thickness

    const shellParts = [
      // Padded bottom floor (outer + quilted inner pad + center divider stitch)
      makeBox(W + t * 2, D + t * 2, t, 0, 0, CAVITY_BOT_Z - t * 0.5, outerCol),
      makeBox(W - 0.004, D - 0.004, 0.008, 0, 0, CAVITY_BOT_Z + 0.004, innerFloorCol),
      makeBox(W - 0.03, 0.006, 0.004, 0, 0, CAVITY_BOT_Z + 0.009, '#2b3b54'),
      // Back wall (+Y side, facing away from camera / toward lid hinge) + elastic organizer band
      makeBox(W + t * 2, t, H + t, 0, CAVITY_HALF_Y + t * 0.5, 0, outerCol),
      makeBox(W - 0.004, 0.008, H - 0.01, 0, CAVITY_HALF_Y - 0.004, 0, innerWallCol),
      makeBox(W - 0.06, 0.008, 0.022, 0, CAVITY_HALF_Y - 0.009, 0.045, '#1e3a5f'),
      // Front wall (-Y side, closest to viewer — low lip so every 3D item is unobstructed!)
      makeBox(W + t * 2, t, H * 0.72, 0, -CAVITY_HALF_Y - t * 0.5, -H * 0.14, outerCol),
      makeBox(W - 0.004, 0.008, H * 0.70, 0, -CAVITY_HALF_Y + 0.004, -H * 0.14, innerWallCol),
      // Front exterior zipped pocket & cyan accent stripe
      makeBox(W * 0.78, 0.032, H * 0.48, 0, -CAVITY_HALF_Y - t - 0.016, -0.048, outerAccent),
      makeBox(W * 0.68, 0.010, 0.010, 0, -CAVITY_HALF_Y - t - 0.032, 0.004, cyanTrim),
      // Left & Right sidewalls (ballistic nylon exterior + dark padded liner + outer side pockets)
      makeBox(t, D + t * 2, H + t, -CAVITY_HALF_X - t * 0.5, 0, 0, outerCol),
      makeBox(0.008, D - 0.004, H - 0.01, -CAVITY_HALF_X + 0.004, 0, 0, innerWallCol),
      makeBox(0.018, D * 0.65, H * 0.52, -CAVITY_HALF_X - t - 0.009, 0, -0.04, '#253346'),
      makeBox(t, D + t * 2, H + t, CAVITY_HALF_X + t * 0.5, 0, 0, outerCol),
      makeBox(0.008, D - 0.004, H - 0.01, CAVITY_HALF_X - 0.004, 0, 0, innerWallCol),
      makeBox(0.018, D * 0.65, H * 0.52, CAVITY_HALF_X + t + 0.009, 0, -0.04, '#253346'),
      // Brushed metallic open zipper tracks crowning the entire mouth rim
      makeBox(W + t * 1.4, 0.014, 0.012, 0, CAVITY_HALF_Y + 0.006, CAVITY_TOP_Z + 0.006, rimCol),
      makeBox(0.014, D + t * 1.4, 0.012, -CAVITY_HALF_X - 0.006, 0, CAVITY_TOP_Z + 0.006, rimCol),
      makeBox(0.014, D + t * 1.4, 0.012, CAVITY_HALF_X + 0.006, 0, CAVITY_TOP_Z + 0.006, rimCol),
      makeBox(W + t * 1.4, 0.014, 0.012, 0, -CAVITY_HALF_Y - 0.006, H * 0.22, rimCol),
      // Twin chrome zipper slider pulls parked on left/right corners
      makeBox(0.020, 0.028, 0.016, -CAVITY_HALF_X - 0.012, -CAVITY_HALF_Y + 0.02, H * 0.23, '#e2e8f0'),
      makeBox(0.020, 0.028, 0.016, CAVITY_HALF_X + 0.012, -CAVITY_HALF_Y + 0.02, H * 0.23, '#e2e8f0'),
    ];
    this.packShellPrim = this._addPrim(shellParts, false);

    // 2. HINGED OPEN 3D TOP FLAP LID (pivoted at back-top edge, flipped wide open behind cavity!)
    const lidParts = [
      makeBox(W + t * 1.8, D + t * 1.2, 0.024, 0, -D * 0.5, 0.012, '#243247'),
      makeBox(W - 0.04, D - 0.04, 0.008, 0, -D * 0.5, -0.002, '#131d2e'),
      makeBox(W - 0.08, 0.010, 0.008, 0, -D * 0.36, -0.006, '#38bdf8'),
      makeBox(0.110, 0.024, 0.020, 0, -D * 0.25, 0.032, '#0f172a'),
    ];
    this.packLidPrim = this._addPrim(lidParts, false);

    // Universal translucent cyan hover highlight disc (scaled dynamically to whichever 3D item is hovered!)
    this.hoverGlowPrim = this._addPrim(
      [makeCyl(0.005, 1.0, 1.0, 0, 0, -0.008, '#38bdf8', 0.34)],
      true
    );

    // =========================================================================
    // 3. ALL 8 CLICKABLE 3D TOOL & WEAPON MODELS INSIDE THE BACKPACK
    //    (Zero non-interactive filler items!)
    // =========================================================================

    // [1] 5" Carbon-Fiber Freestyle FPV Drone
    const armLen = 0.114;
    const mOff = 0.041;
    const droneParts = [
      makeBox(armLen, 0.013, 0.005, 0, 0, 0, '#1e293b', 1.0, Math.PI * 0.25),
      makeBox(armLen, 0.013, 0.005, 0, 0, 0, '#1e293b', 1.0, -Math.PI * 0.25),
      makeBox(0.036, 0.056, 0.015, 0, 0, 0.005, '#0f172a'),
      // Yellow 6S LiPo strapped on top
      makeBox(0.028, 0.042, 0.017, 0, -0.003, 0.020, '#eab308'),
      makeBox(0.031, 0.012, 0.019, 0, -0.003, 0.020, '#111827'),
      // FPV Camera + cyan glass lens
      makeBox(0.023, 0.018, 0.018, 0, 0.026, 0.017, '#1e293b'),
      makeCyl(0.009, 0.007, 0.007, 0, 0.036, 0.018, '#0ea5e9', 1.0, 0, Math.PI * 0.5),
      // 4 Red brushless motors + chrome nuts
      makeCyl(0.014, 0.009, 0.009, -mOff,  mOff, 0.007, '#dc2626'),
      makeCyl(0.014, 0.009, 0.009,  mOff,  mOff, 0.007, '#dc2626'),
      makeCyl(0.014, 0.009, 0.009, -mOff, -mOff, 0.007, '#dc2626'),
      makeCyl(0.014, 0.009, 0.009,  mOff, -mOff, 0.007, '#dc2626'),
      makeCyl(0.004, 0.0035, 0.0035, -mOff,  mOff, 0.016, '#e2e8f0'),
      makeCyl(0.004, 0.0035, 0.0035,  mOff,  mOff, 0.016, '#e2e8f0'),
      makeCyl(0.004, 0.0035, 0.0035, -mOff, -mOff, 0.016, '#e2e8f0'),
      makeCyl(0.004, 0.0035, 0.0035,  mOff, -mOff, 0.016, '#e2e8f0'),
      // 4 Cyan props
      makeBox(0.056, 0.008, 0.003, -mOff,  mOff, 0.014, '#38bdf8'),
      makeBox(0.008, 0.056, 0.003, -mOff,  mOff, 0.014, '#38bdf8'),
      makeBox(0.056, 0.008, 0.003,  mOff,  mOff, 0.014, '#38bdf8'),
      makeBox(0.008, 0.056, 0.003,  mOff,  mOff, 0.014, '#38bdf8'),
      makeBox(0.056, 0.008, 0.003, -mOff, -mOff, 0.014, '#38bdf8'),
      makeBox(0.008, 0.056, 0.003, -mOff, -mOff, 0.014, '#38bdf8'),
      makeBox(0.056, 0.008, 0.003,  mOff, -mOff, 0.014, '#38bdf8'),
      makeBox(0.008, 0.056, 0.003,  mOff, -mOff, 0.014, '#38bdf8'),
      // Rear VTX antenna + red lollipop tip
      makeCyl(0.028, 0.0025, 0.0025, 0, -0.034, 0.018, '#334155'),
      makeSphere(0.007, 0.007, 0.007, 0, -0.034, 0.034, '#ef4444'),
    ];
    const dronePrim = this._addPrim(droneParts, false);

    // [2] Twin-Thruster Fly Jetpack (Replaces F Fly Mode)
    const jetpackParts = [
      // Dark central harness plate & stabilizer wings
      makeBox(0.068, 0.064, 0.016, 0, 0, 0, '#1e293b'),
      makeBox(0.088, 0.024, 0.006, 0, 0.006, 0.004, '#334155'),
      // Twin brushed-silver thruster cylinders (lying horizontally along Y axis)
      makeCyl(0.072, 0.017, 0.017, -0.022, 0, 0.010, '#cbd5e1', 1.0, 0, Math.PI * 0.5),
      makeCyl(0.072, 0.017, 0.017,  0.022, 0, 0.010, '#cbd5e1', 1.0, 0, Math.PI * 0.5),
      // Yellow hazard bands around cylinders
      makeCyl(0.014, 0.0185, 0.0185, -0.022, 0.010, 0.010, '#f59e0b', 1.0, 0, Math.PI * 0.5),
      makeCyl(0.014, 0.0185, 0.0185,  0.022, 0.010, 0.010, '#f59e0b', 1.0, 0, Math.PI * 0.5),
      // Top intake domes (front +Y)
      makeSphere(0.017, 0.014, 0.017, -0.022, 0.036, 0.010, '#38bdf8'),
      makeSphere(0.017, 0.014, 0.017,  0.022, 0.036, 0.010, '#38bdf8'),
      // Rear exhaust thruster nozzles + glowing cyan/orange plasma cores (-Y)
      makeCyl(0.018, 0.011, 0.018, -0.022, -0.042, 0.010, '#0f172a', 1.0, 0, Math.PI * 0.5),
      makeCyl(0.018, 0.011, 0.018,  0.022, -0.042, 0.010, '#0f172a', 1.0, 0, Math.PI * 0.5),
      makeCyl(0.008, 0.011, 0.011, -0.022, -0.048, 0.010, '#38bdf8', 1.0, 0, Math.PI * 0.5),
      makeCyl(0.008, 0.011, 0.011,  0.022, -0.048, 0.010, '#38bdf8', 1.0, 0, Math.PI * 0.5),
      // Center power core LED
      makeBox(0.016, 0.024, 0.014, 0, 0, 0.016, '#0ea5e9'),
    ];
    const jetpackPrim = this._addPrim(jetpackParts, false);

    // [3] Graffiti Aerosol Spray Paint Can (Replaces Y Graffiti Mode)
    const sprayParts = [
      // Metallic silver base & main can cylinder (lying along Y axis so label & nozzle pop clearly!)
      makeCyl(0.074, 0.022, 0.022, 0, -0.004, 0.004, '#e2e8f0', 1.0, 0, Math.PI * 0.5),
      // Vibrant neon magenta graffiti body wrap
      makeCyl(0.052, 0.0228, 0.0228, 0, -0.004, 0.004, '#ec4899', 1.0, 0, Math.PI * 0.5),
      // Electric cyan & yellow graffiti stripe accents on wrap
      makeCyl(0.014, 0.0233, 0.0233, 0,  0.008, 0.004, '#22d3ee', 1.0, 0, Math.PI * 0.5),
      makeCyl(0.008, 0.0233, 0.0233, 0, -0.016, 0.004, '#facc15', 1.0, 0, Math.PI * 0.5),
      // Tapered metallic shoulder dome (+Y end)
      makeCyl(0.014, 0.010, 0.022, 0, 0.039, 0.004, '#cbd5e1', 1.0, 0, Math.PI * 0.5),
      // White spray cap nozzle + tiny black spray dot
      makeCyl(0.012, 0.007, 0.007, 0, 0.051, 0.004, '#f8fafc', 1.0, 0, Math.PI * 0.5),
      makeBox(0.005, 0.005, 0.006, 0, 0.052, 0.010, '#111827'),
      // Bottom rim ring (-Y)
      makeCyl(0.006, 0.023, 0.021, 0, -0.042, 0.004, '#94a3b8', 1.0, 0, Math.PI * 0.5),
    ];
    const sprayPrim = this._addPrim(sprayParts, false);

    // [4] Miniature Wooden House Door & Brass Handle (Replaces H House Door Mode)
    const doorParts = [
      // Dark walnut outer frame (jambs + threshold + lintel)
      makeBox(0.068, 0.104, 0.016, 0, 0, 0, '#3e2723'),
      // Warm honey-oak main door slab
      makeBox(0.056, 0.092, 0.018, 0, 0, 0.002, '#8d5524'),
      // Recessed upper & lower carved wooden door panels
      makeBox(0.038, 0.030, 0.005, 0,  0.022, 0.011, '#a66b38'),
      makeBox(0.038, 0.030, 0.005, 0, -0.022, 0.011, '#a66b38'),
      makeBox(0.028, 0.020, 0.004, 0,  0.022, 0.013, '#734218'),
      makeBox(0.028, 0.020, 0.004, 0, -0.022, 0.013, '#734218'),
      // Twin brass hinges on left edge
      makeBox(0.005, 0.012, 0.006, -0.028,  0.028, 0.010, '#eab308'),
      makeBox(0.005, 0.012, 0.006, -0.028, -0.028, 0.010, '#eab308'),
      // Gleaming gold brass door handle & escutcheon plate on right edge
      makeBox(0.008, 0.016, 0.005, 0.021, -0.002, 0.012, '#d97706'),
      makeSphere(0.006, 0.006, 0.006, 0.021, -0.002, 0.018, '#facc15'),
      makeBox(0.014, 0.005, 0.005, 0.015, -0.002, 0.018, '#fde047'),
    ];
    const doorPrim = this._addPrim(doorParts, false);

    // [5] 9mm Pistol (Weapon Slot 1 — replaces Key 2)
    const pistolParts = [
      // Matte-black upper slide (pointing +X)
      makeBox(0.072, 0.018, 0.022, 0.006, 0.014, 0.006, '#334155'),
      // Brushed steel ejection port & barrel tip
      makeBox(0.018, 0.012, 0.012, 0.004, 0.019, 0.008, '#94a3b8'),
      makeCyl(0.014, 0.005, 0.005, 0.044, 0.015, 0.006, '#cbd5e1', 1.0, 0, 0, Math.PI * 0.5),
      // Polymer lower frame
      makeBox(0.068, 0.012, 0.018, 0.004, 0.002, 0.006, '#0f172a'),
      // Angled textured pistol grip
      makeBox(0.024, 0.044, 0.017, -0.022, -0.020, 0.006, '#1e293b', 1.0, -0.22),
      // Trigger guard & trigger
      makeBox(0.022, 0.004, 0.012, 0.002, -0.013, 0.006, '#0f172a'),
      makeBox(0.004, 0.014, 0.012, 0.012, -0.007, 0.006, '#0f172a'),
      // Bright green tritium iron sights
      makeBox(0.005, 0.005, 0.006, 0.038, 0.025, 0.006, '#22c55e'),
      makeBox(0.005, 0.005, 0.010, -0.026, 0.025, 0.006, '#22c55e'),
    ];
    const pistolPrim = this._addPrim(pistolParts, false);

    // [6] Compact Full-Auto SMG (Weapon Slot 2 — replaces Key 3)
    const smgParts = [
      // Tactical square receiver body
      makeBox(0.074, 0.026, 0.022, 0, 0.012, 0.006, '#1e293b'),
      makeBox(0.056, 0.008, 0.014, 0, 0.026, 0.006, '#475569'), // top rail
      // Suppressor / stubby barrel (+X)
      makeCyl(0.032, 0.007, 0.007, 0.050, 0.014, 0.006, '#334155', 1.0, 0, 0, Math.PI * 0.5),
      // Long extended vertical stick magazine
      makeBox(0.015, 0.048, 0.014, 0.016, -0.022, 0.006, '#0f172a', 1.0, 0.12),
      makeBox(0.017, 0.008, 0.016, 0.019, -0.045, 0.006, '#f97316'), // orange basepad
      // Pistol grip
      makeBox(0.018, 0.034, 0.015, -0.022, -0.014, 0.006, '#111827', 1.0, -0.22),
      // Compact collapsible wire stock (-X)
      makeBox(0.026, 0.005, 0.016, -0.046, 0.018, 0.006, '#64748b'),
      makeBox(0.006, 0.024, 0.018, -0.058, 0.010, 0.006, '#334155'),
      // Cyan holo sight dot
      makeBox(0.014, 0.012, 0.012, 0.002, 0.032, 0.006, '#0ea5e9'),
    ];
    const smgPrim = this._addPrim(smgParts, false);

    // [7] Semi-Auto Marksman Rifle (Weapon Slot 3 — replaces Key 4)
    const rifleParts = [
      // Upper/lower tactical receiver (olive/gunmetal)
      makeBox(0.054, 0.022, 0.020, -0.006, 0.008, 0.006, '#334155'),
      // Railed aluminum handguard (+X)
      makeBox(0.048, 0.017, 0.018, 0.042, 0.011, 0.006, '#475569'),
      // Long precision barrel + muzzle brake
      makeCyl(0.038, 0.0045, 0.0045, 0.078, 0.012, 0.006, '#1e293b', 1.0, 0, 0, Math.PI * 0.5),
      makeBox(0.012, 0.009, 0.009, 0.095, 0.012, 0.006, '#94a3b8'),
      // Marksman optic scope mounted on top rail
      makeCyl(0.042, 0.008, 0.007, 0.002, 0.028, 0.006, '#0f172a', 1.0, 0, 0, Math.PI * 0.5),
      makeCyl(0.005, 0.009, 0.009, 0.022, 0.028, 0.006, '#ef4444', 1.0, 0, 0, Math.PI * 0.5), // ruby optic lens
      // Curved rifle magazine
      makeBox(0.018, 0.036, 0.014, 0.010, -0.018, 0.006, '#1e293b', 1.0, 0.20),
      // Pistol grip
      makeBox(0.015, 0.030, 0.014, -0.020, -0.014, 0.006, '#0f172a', 1.0, -0.25),
      // Tactical shoulder buttstock (-X)
      makeBox(0.044, 0.012, 0.016, -0.052, 0.012, 0.006, '#1e293b'),
      makeBox(0.014, 0.030, 0.017, -0.072, 0.004, 0.006, '#0f172a'),
    ];
    const riflePrim = this._addPrim(rifleParts, false);

    // [8] 12-Gauge Pump Shotgun (Weapon Slot 4 — replaces Key 5)
    const shotgunParts = [
      // Dark steel receiver
      makeBox(0.046, 0.020, 0.020, -0.010, 0.006, 0.006, '#1e293b'),
      // Long upper 12-gauge barrel (+X)
      makeCyl(0.088, 0.006, 0.006, 0.052, 0.013, 0.006, '#334155', 1.0, 0, 0, Math.PI * 0.5),
      // Lower tubular shell magazine (+X)
      makeCyl(0.074, 0.0055, 0.0055, 0.046, 0.002, 0.006, '#475569', 1.0, 0, 0, Math.PI * 0.5),
      // Classic warm walnut wooden pump-action forend
      makeCyl(0.038, 0.010, 0.010, 0.042, 0.001, 0.006, '#92400e', 1.0, 0, 0, Math.PI * 0.5),
      // Classic walnut wooden shoulder stock (-X, sloped cleanly)
      makeBox(0.054, 0.018, 0.016, -0.052, -0.002, 0.006, '#78350f', 1.0, 0.16),
      makeBox(0.012, 0.028, 0.017, -0.078, -0.008, 0.006, '#111827'), // rubber recoil pad
      // Red 12-gauge shell holder accent on side of receiver!
      makeBox(0.024, 0.010, 0.005, -0.010, 0.007, 0.018, '#dc2626'),
      // Brass bead front sight
      makeSphere(0.003, 0.003, 0.003, 0.094, 0.020, 0.006, '#facc15'),
    ];
    const shotgunPrim = this._addPrim(shotgunParts, false);

    // Register all 8 interactive rigid-body items (2 neat rows of 4!)
    this.items = [
      // Back row: Exploration & Building Tools
      {
        id: 'drone',
        icon: '🛸',
        label: '5" Freestyle FPV Drone',
        actionHint: 'Click to take out & fly FPV Drone!',
        clickable: true,
        prim: dronePrim,
        r: 0.058,
        rz: 0.026,
        pickRadius: 0.068,
        mass: 1.05,
        init: { x: -0.155, y: 0.068, z: 0.015, rz: 0.15 },
        pos: { x: -0.155, y: 0.068, z: 0 },
        vel: { x: 0, y: 0, z: 0 },
        rot: { x: 0, y: 0, z: 0.15 },
        angVel: { x: 0, y: 0, z: 0 },
      },
      {
        id: 'jetpack',
        icon: '🚀',
        label: 'Fly Jetpack',
        actionHint: 'Click to toggle Fly Mode',
        clickable: true,
        prim: jetpackPrim,
        r: 0.048,
        rz: 0.024,
        pickRadius: 0.058,
        mass: 1.15,
        init: { x: -0.050, y: 0.068, z: 0.005, rz: -0.10 },
        pos: { x: -0.050, y: 0.068, z: 0 },
        vel: { x: 0, y: 0, z: 0 },
        rot: { x: 0, y: 0, z: -0.10 },
        angVel: { x: 0, y: 0, z: 0 },
      },
      {
        id: 'spraycan',
        icon: '🎨',
        label: 'Graffiti Spray Can',
        actionHint: 'Click to spray freehand Graffiti',
        clickable: true,
        prim: sprayPrim,
        r: 0.044,
        rz: 0.024,
        pickRadius: 0.056,
        mass: 0.65,
        init: { x: 0.055, y: 0.068, z: 0.010, rz: 0.25 },
        pos: { x: 0.055, y: 0.068, z: 0 },
        vel: { x: 0, y: 0, z: 0 },
        rot: { x: 0, y: 0, z: 0.25 },
        angVel: { x: 0, y: 0, z: 0 },
      },
      {
        id: 'door',
        icon: '🚪',
        label: 'Wooden House Door',
        actionHint: 'Click to place Doors & House Interiors',
        clickable: true,
        prim: doorPrim,
        r: 0.050,
        rz: 0.018,
        pickRadius: 0.060,
        mass: 0.95,
        init: { x: 0.160, y: 0.068, z: 0.008, rz: -0.12 },
        pos: { x: 0.160, y: 0.068, z: 0 },
        vel: { x: 0, y: 0, z: 0 },
        rot: { x: 0, y: 0, z: -0.12 },
        angVel: { x: 0, y: 0, z: 0 },
      },

      // Front row: Firearms (Pistol, SMG, Semi Rifle, Shotgun)
      {
        id: 'pistol',
        icon: '🔫',
        label: '9mm Pistol',
        actionHint: 'Click to equip Pistol (R to reload)',
        clickable: true,
        prim: pistolPrim,
        r: 0.044,
        rz: 0.018,
        pickRadius: 0.054,
        mass: 0.70,
        init: { x: -0.165, y: -0.068, z: 0.004, rz: 0.18 },
        pos: { x: -0.165, y: -0.068, z: 0 },
        vel: { x: 0, y: 0, z: 0 },
        rot: { x: 0, y: 0, z: 0.18 },
        angVel: { x: 0, y: 0, z: 0 },
      },
      {
        id: 'smg',
        icon: '💨',
        label: 'Full-Auto SMG',
        actionHint: 'Click to equip SMG (R to reload)',
        clickable: true,
        prim: smgPrim,
        r: 0.048,
        rz: 0.019,
        pickRadius: 0.058,
        mass: 0.85,
        init: { x: -0.058, y: -0.068, z: 0.012, rz: -0.14 },
        pos: { x: -0.058, y: -0.068, z: 0 },
        vel: { x: 0, y: 0, z: 0 },
        rot: { x: 0, y: 0, z: -0.14 },
        angVel: { x: 0, y: 0, z: 0 },
      },
      {
        id: 'rifle',
        icon: '🎯',
        label: 'Semi-Auto Rifle',
        actionHint: 'Click to equip Semi Rifle (R to reload)',
        clickable: true,
        prim: riflePrim,
        r: 0.052,
        rz: 0.019,
        pickRadius: 0.062,
        mass: 1.00,
        init: { x: 0.055, y: -0.068, z: 0.008, rz: 0.10 },
        pos: { x: 0.055, y: -0.068, z: 0 },
        vel: { x: 0, y: 0, z: 0 },
        rot: { x: 0, y: 0, z: 0.10 },
        angVel: { x: 0, y: 0, z: 0 },
      },
      {
        id: 'shotgun',
        icon: '💥',
        label: 'Pump Shotgun',
        actionHint: 'Click to equip Shotgun (R to reload)',
        clickable: true,
        prim: shotgunPrim,
        r: 0.052,
        rz: 0.019,
        pickRadius: 0.062,
        mass: 1.05,
        init: { x: 0.165, y: -0.068, z: 0.014, rz: -0.16 },
        pos: { x: 0.165, y: -0.068, z: 0 },
        vel: { x: 0, y: 0, z: 0 },
        rot: { x: 0, y: 0, z: -0.16 },
        angVel: { x: 0, y: 0, z: 0 },
      },
    ];
  }

  _bindPointerEvents() {
    const isUiTarget = (el) =>
      Boolean(
        el &&
        el.closest &&
        el.closest(
          'button, input, select, textarea, a, .modal-card, .modal-backdrop, .bp3d-bar, .top-hud, .hud-subbar, .telemetry-card, .house-builder-bar, .graffiti-bar, .chat-container'
        )
      );

    window.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
      if (isUiTarget(e.target)) return;
      if (e.pointerType === 'touch') e.preventDefault();
      this._dragging = true;
      this._dragMoved = false;
      this._downX = e.clientX;
      this._downY = e.clientY;
      this._lastX = e.clientX;
      this._lastY = e.clientY;
      this._updateHoverFromPointer(e.clientX, e.clientY);
    }, { passive: false });

    window.addEventListener('pointermove', (e) => {
      if (!this.active) return;
      if (this._dragging) {
        const dx = e.clientX - this._lastX;
        const dy = e.clientY - this._lastY;
        this._lastX = e.clientX;
        this._lastY = e.clientY;
        if (!this._dragMoved && Math.hypot(e.clientX - this._downX, e.clientY - this._downY) > 16) {
          this._dragMoved = true;
        }
        // Only tilt & shake the backpack once the user has clearly started dragging (> 16 px),
        // so normal clicks/taps NEVER jostle items out from under the cursor before pointerup!
        if (this._dragMoved) {
          this.targetTiltX = Cesium.Math.clamp(this.targetTiltX + dx * 0.0045, -0.44, 0.44);
          this.targetTiltY = Cesium.Math.clamp(this.targetTiltY + dy * 0.0045, -0.34, 0.34);
          const impX = Cesium.Math.clamp(-dx * 0.012, -0.35, 0.35);
          const impY = Cesium.Math.clamp(dy * 0.012, -0.35, 0.35);
          for (const it of this.items) {
            it.vel.x += impX;
            it.vel.y += impY;
          }
        }
      } else if (!isUiTarget(e.target)) {
        this._updateHoverFromPointer(e.clientX, e.clientY);
      }
    });

    window.addEventListener('pointerup', (e) => {
      if (!this.active || !this._dragging) return;
      const wasClick = !this._dragMoved;
      const downX = this._downX;
      const downY = this._downY;
      this._dragging = false;
      this._dragMoved = false;
      this.targetTiltX = 0;
      this.targetTiltY = 0;
      if (wasClick) {
        // Check exact release spot first, falling back to pointerdown spot so micro-drift never misses!
        if (!this._handleClickPick(e.clientX, e.clientY)) {
          this._handleClickPick(downX, downY);
        }
      }
    });

    window.addEventListener('pointercancel', () => {
      this._dragging = false;
      this._dragMoved = false;
      this.targetTiltX = 0;
      this.targetTiltY = 0;
    });
  }

  isActive() {
    return this.active;
  }

  getExcludedObjects() {
    return this.primitives;
  }

  /**
   * Open the real 3D hollow backpack right in front of the player's camera with live tumbling physics!
   */
  open(player) {
    if (!player || this.active) return;
    this.active = true;
    this.hoveredId = null;
    this.tiltX = 0;
    this.tiltY = 0;
    this.targetTiltX = 0;
    this.targetTiltY = 0;
    this._dragging = false;

    // Lower near plane cleanly while inspecting close-up 3D backpack so nothing clips!
    this._savedNearPlane = this.viewer.camera.frustum.near;
    this.viewer.camera.frustum.near = Math.max(0.025, 0.025 * Math.max(1.0, player.scale || 1.0));

    // Drop all carried 3D items neatly into the cavity with a gentle lively settle bounce!
    let carriedCount = 0;
    for (const it of this.items) {
      it.carried = !this.storedIds.has(it.id);
      if (it.carried) carriedCount++;
      it.pos.x = it.init.x;
      it.pos.y = it.init.y;
      it.pos.z = it.init.z;
      it.vel.x = (Math.random() - 0.5) * 0.05;
      it.vel.y = (Math.random() - 0.5) * 0.05;
      it.vel.z = -0.18 - Math.random() * 0.08;
      it.rot.x = (Math.random() - 0.5) * 0.16;
      it.rot.y = (Math.random() - 0.5) * 0.16;
      it.rot.z = it.init.rz;
      it.angVel.x = (Math.random() - 0.5) * 0.8;
      it.angVel.y = (Math.random() - 0.5) * 0.8;
      it.angVel.z = (Math.random() - 0.5) * 0.9;
    }

    if (this.packShellPrim) this.packShellPrim.show = true;
    if (this.packLidPrim) this.packLidPrim.show = true;
    if (this.hoverGlowPrim) this.hoverGlowPrim.show = false;
    for (const it of this.items) {
      if (it.prim) it.prim.show = Boolean(it.carried);
    }

    this.update(0.016, player);
    this.callbacks.onHintChange?.(
      carriedCount > 0
        ? '🎒 Click any 3D item inside your backpack · Drag to tilt & shake'
        : '🎒 Your backpack is empty — take items back from your Storage Shelf!'
    );
  }

  close() {
    if (!this.active) return;
    this.active = false;
    this.hoveredId = null;
    this._dragging = false;
    for (const p of this.primitives) p.show = false;
    this.viewer.camera.frustum.near = this._savedNearPlane || 0.1;
    if (this.viewer.scene.canvas) {
      this.viewer.scene.canvas.style.cursor = '';
    }
  }

  /**
   * Compute exact local player-space pose of the 3D FPV Drone right when clicked so
   * the drone take-out & ground set-down animation lifts it straight from its exact physics spot!
   */
  getDroneStartPoseInPlayerSpace(player) {
    const drone = this.items.find((i) => i.id === 'drone');
    if (!drone || !player) return null;
    const invPlayer = Cesium.Matrix4.inverseTransformation(this._playerWorldFrame, new Cesium.Matrix4());
    const worldPt = Cesium.Matrix4.multiplyByPoint(
      this.packMatrix,
      new Cesium.Cartesian3(drone.pos.x, drone.pos.y, drone.pos.z),
      new Cesium.Cartesian3()
    );
    const localPt = Cesium.Matrix4.multiplyByPoint(invPlayer, worldPt, new Cesium.Cartesian3());
    const s = Math.max(1.0, player.scale || 1.0);
    return {
      x: localPt.x / s,
      y: localPt.y / s,
      z: localPt.z / s,
      pitch: drone.rot.x,
      yaw: drone.rot.z,
    };
  }

  /**
   * Project an item's 3D world center into screen coordinates (useful for testing/debugging).
   */
  getItemScreenPosition(itemId) {
    const it = this.items.find((x) => x.id === itemId);
    if (!it || !this.active) return null;
    const worldPt = Cesium.Matrix4.multiplyByPoint(
      this.packMatrix,
      new Cesium.Cartesian3(it.pos.x, it.pos.y, it.pos.z),
      new Cesium.Cartesian3()
    );
    const win = Cesium.SceneTransforms.worldToWindowCoordinates(this.viewer.scene, worldPt);
    return win ? { x: win.x, y: win.y } : null;
  }

  _raycastItems(clientX, clientY) {
    const canvas = this.viewer.scene.canvas;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;
    if (lx < 0 || ly < 0 || lx > rect.width || ly > rect.height) return null;

    // Stage 1: Exact 3D raycast in backpack-local space (uses TRUE Matrix4.inverse so it works at ANY player scale!)
    const winPos = new Cesium.Cartesian2(lx, ly);
    const ray = this.viewer.camera.getPickRay(winPos);
    let bestItem = null;
    let bestT = Infinity;

    if (ray) {
      const ro = Cesium.Matrix4.multiplyByPoint(this.invPackMatrix, ray.origin, this._scratchPos);
      const rotInv = Cesium.Matrix4.getMatrix3(this.invPackMatrix, new Cesium.Matrix3());
      const rd = Cesium.Matrix3.multiplyByVector(rotInv, ray.direction, this._scratchDir);
      const rdLen = Cesium.Cartesian3.magnitude(rd);
      if (rdLen > 1e-8) {
        Cesium.Cartesian3.divideByScalar(rd, rdLen, rd);
        for (const it of this.items) {
          if (it.carried === false) continue;
          const rPick = it.pickRadius * 1.25;
          const ocx = ro.x - it.pos.x;
          const ocy = ro.y - it.pos.y;
          const ocz = ro.z - it.pos.z;
          const b = ocx * rd.x + ocy * rd.y + ocz * rd.z;
          const c = ocx * ocx + ocy * ocy + ocz * ocz - rPick * rPick;
          const disc = b * b - c;
          if (disc >= 0) {
            const tHit = -b - Math.sqrt(disc);
            if (tHit > 0.005 && tHit < bestT) {
              bestT = tHit;
              bestItem = it;
            }
          }
        }
      }
    }

    if (bestItem) return bestItem;

    // Stage 2: Exact screen-space projection fallback (immune to elongated gun barrels, DPR, FOV, or mobile finger taps!)
    const maxPx = Math.max(46, Math.min(80, Math.min(rect.width, rect.height) * 0.095));
    let bestPx = maxPx;
    const worldPt = new Cesium.Cartesian3();
    for (const it of this.items) {
      if (it.carried === false) continue;
      Cesium.Matrix4.multiplyByPoint(
        this.packMatrix,
        new Cesium.Cartesian3(it.pos.x, it.pos.y, it.pos.z),
        worldPt
      );
      const win = Cesium.SceneTransforms.worldToWindowCoordinates(this.viewer.scene, worldPt);
      if (!win) continue;
      const dPx = Math.hypot(win.x - lx, win.y - ly);
      if (dPx < bestPx) {
        bestPx = dPx;
        bestItem = it;
      }
    }
    return bestItem;
  }

  _updateHoverFromPointer(clientX, clientY) {
    const hit = this._raycastItems(clientX, clientY);
    const nextId = hit ? hit.id : null;
    if (nextId !== this.hoveredId) {
      this.hoveredId = nextId;
      const canvas = this.viewer.scene.canvas;
      if (canvas) {
        canvas.style.cursor = hit ? 'pointer' : '';
      }
      if (hit) {
        const customStatus = this.callbacks.getItemHint?.(hit.id);
        this.callbacks.onHintChange?.(
          customStatus || `${hit.icon} ${hit.label} — ${hit.actionHint}`
        );
      } else {
        this.callbacks.onHintChange?.(
          '🎒 Click any 3D item: Drone · Jetpack · Spray Can · Door · Pistol · SMG · Rifle · Shotgun · Drag to shake'
        );
      }
    }
  }

  _handleClickPick(clientX, clientY) {
    const hit = this._raycastItems(clientX, clientY);
    if (!hit || !hit.clickable) return false;

    this.audio?.playToggle(true);
    if (this.callbacks.onSelectItem) {
      this.callbacks.onSelectItem(hit.id, hit);
    } else if (hit.id === 'drone') {
      this.callbacks.onSelectDrone?.(hit);
    }
    return true;
  }

  _playSoftThud(intensity = 0.35) {
    const now = performance.now();
    if (now - this._lastBumpSoundMs < 95) return;
    this._lastBumpSoundMs = now;
    if (intensity > 0.18) {
      this.audio?.playLand?.(Math.min(0.65, intensity * 0.45));
    }
  }

  /**
   * 3-substep 3D rigid-body physics inside the hollow backpack cavity:
   *   - World gravity projected into tilted backpack space
   *   - 6-plane hollow cavity wall collisions (floor, 4 walls, rim lip)
   *   - Pairwise 3D item-vs-item elastic impulse & angular spin collisions!
   */
  _stepPhysics(dt, packTiltPitch, packTiltRoll) {
    const safeDt = Math.min(dt, 0.04);
    const subSteps = 3;
    const h = safeDt / subSteps;

    const G = 6.2;
    const gx = Math.sin(packTiltRoll) * G;
    const gy = -Math.sin(packTiltPitch) * G;
    const gz = -Math.cos(packTiltPitch) * Math.cos(packTiltRoll) * G;

    const restWall = 0.34;
    const restItem = 0.44;
    const items = this.items;

    for (let step = 0; step < subSteps; step++) {
      // 1. Integrate linear & angular motion
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.carried === false) continue;
        it.vel.x += gx * h;
        it.vel.y += gy * h;
        it.vel.z += gz * h;

        const drag = Math.exp(-1.3 * h);
        it.vel.x *= drag;
        it.vel.y *= drag;
        it.vel.z *= drag;

        it.pos.x += it.vel.x * h;
        it.pos.y += it.vel.y * h;
        it.pos.z += it.vel.z * h;

        it.rot.x += it.angVel.x * h;
        it.rot.y += it.angVel.y * h;
        it.rot.z += it.angVel.z * h;

        // Self-righting angular damping so items stay upright & legible on the padded floor
        const angDrag = Math.exp(-5.5 * h);
        it.angVel.x = (it.angVel.x - it.rot.x * 6.5 * h) * angDrag;
        it.angVel.y = (it.angVel.y - it.rot.y * 6.5 * h) * angDrag;
        it.angVel.z *= Math.exp(-4.0 * h);

        // 2. Collide against all 5 hollow interior backpack walls + top lip!
        const maxX = CAVITY_HALF_X - it.r;
        const maxY = CAVITY_HALF_Y - it.r;
        const minZ = CAVITY_BOT_Z + it.rz;
        const maxZ = CAVITY_TOP_Z - it.rz;

        if (it.pos.z < minZ) {
          const impact = -it.vel.z;
          it.pos.z = minZ;
          if (it.vel.z < 0) it.vel.z = -it.vel.z * restWall;
          it.vel.x *= 0.88;
          it.vel.y *= 0.88;
          it.angVel.y += it.vel.x * 1.2 * h;
          it.angVel.x -= it.vel.y * 1.2 * h;
          if (impact > 0.35) this._playSoftThud(impact);
        } else if (it.pos.z > maxZ) {
          it.pos.z = maxZ;
          if (it.vel.z > 0) it.vel.z = -it.vel.z * 0.25;
        }

        if (it.pos.x < -maxX) {
          const impact = -it.vel.x;
          it.pos.x = -maxX;
          if (it.vel.x < 0) it.vel.x = -it.vel.x * restWall;
          it.vel.y *= 0.90;
          it.angVel.z += it.vel.y * 2.5 * h;
          if (impact > 0.30) this._playSoftThud(impact);
        } else if (it.pos.x > maxX) {
          const impact = it.vel.x;
          it.pos.x = maxX;
          if (it.vel.x > 0) it.vel.x = -it.vel.x * restWall;
          it.vel.y *= 0.90;
          it.angVel.z -= it.vel.y * 2.5 * h;
          if (impact > 0.30) this._playSoftThud(impact);
        }

        if (it.pos.y < -maxY) {
          const impact = -it.vel.y;
          it.pos.y = -maxY;
          if (it.vel.y < 0) it.vel.y = -it.vel.y * restWall;
          it.vel.x *= 0.90;
          it.angVel.z -= it.vel.x * 2.5 * h;
          if (impact > 0.30) this._playSoftThud(impact);
        } else if (it.pos.y > maxY) {
          const impact = it.vel.y;
          it.pos.y = maxY;
          if (it.vel.y > 0) it.vel.y = -it.vel.y * restWall;
          it.vel.x *= 0.90;
          it.angVel.z += it.vel.x * 2.5 * h;
          if (impact > 0.30) this._playSoftThud(impact);
        }
      }

      // 3. Pairwise 3D item-vs-item rigid-body collisions!
      for (let i = 0; i < items.length; i++) {
        const a = items[i];
        if (a.carried === false) continue;
        for (let j = i + 1; j < items.length; j++) {
          const b = items[j];
          if (b.carried === false) continue;
          const dx = b.pos.x - a.pos.x;
          const dy = b.pos.y - a.pos.y;
          const dz = b.pos.z - a.pos.z;
          const minHoriz = (a.r + b.r) * 0.92;
          const minVert = (a.rz + b.rz) * 0.95;
          const sx = dx / minHoriz;
          const sy = dy / minHoriz;
          const sz = dz / minVert;
          const normDistSq = sx * sx + sy * sy + sz * sz;
          if (normDistSq >= 1.0 || normDistSq < 1e-8) continue;

          const normDist = Math.sqrt(normDistSq);
          const dist = Math.hypot(dx, dy, dz) || 1e-5;
          const nx = dx / dist;
          const ny = dy / dist;
          const nz = dz / dist;
          const pen = ((1.0 - normDist) / Math.max(0.25, normDist)) * dist * 0.55;

          const invMa = 1.0 / a.mass;
          const invMb = 1.0 / b.mass;
          const invSum = invMa + invMb;

          a.pos.x -= nx * pen * (invMa / invSum);
          a.pos.y -= ny * pen * (invMa / invSum);
          a.pos.z -= nz * pen * (invMa / invSum);
          b.pos.x += nx * pen * (invMb / invSum);
          b.pos.y += ny * pen * (invMb / invSum);
          b.pos.z += nz * pen * (invMb / invSum);

          const rvx = b.vel.x - a.vel.x;
          const rvy = b.vel.y - a.vel.y;
          const rvz = b.vel.z - a.vel.z;
          const vn = rvx * nx + rvy * ny + rvz * nz;
          if (vn < 0) {
            const jImp = (-(1 + restItem) * vn) / invSum;
            a.vel.x -= jImp * nx * invMa;
            a.vel.y -= jImp * ny * invMa;
            a.vel.z -= jImp * nz * invMa;
            b.vel.x += jImp * nx * invMb;
            b.vel.y += jImp * ny * invMb;
            b.vel.z += jImp * nz * invMb;

            const spinBoost = Math.min(3.0, Math.abs(vn) * 3.5);
            a.angVel.z -= (nx * rvy - ny * rvx) * spinBoost;
            b.angVel.z += (nx * rvy - ny * rvx) * spinBoost;
            if (Math.abs(vn) > 0.25) this._playSoftThud(Math.abs(vn));
          }
        }
      }
    }
  }

  update(dt, player) {
    if (!this.active || !player) return;

    const safeDt = Math.min(dt, 0.05);
    this._hoverPulse += safeDt * 5.0;

    // Smooth interactive backpack tilt
    const kTilt = Math.min(1, safeDt * 9.0);
    this.tiltX += (this.targetTiltX - this.tiltX) * kTilt;
    this.tiltY += (this.targetTiltY - this.tiltY) * kTilt;

    // 1. Anchor player orthonormal ECEF world frame
    const s = Math.max(1.0, player.scale || 1.0);
    const { origin, up, forward, right } = player._getSurfaceFrame();
    const wf = this._playerWorldFrame;
    wf[0]  = right.x;   wf[1]  = right.y;   wf[2]  = right.z;   wf[3]  = 0;
    wf[4]  = forward.x; wf[5]  = forward.y; wf[6]  = forward.z; wf[7]  = 0;
    wf[8]  = up.x;      wf[9]  = up.y;      wf[10] = up.z;      wf[11] = 0;
    wf[12] = origin.x;  wf[13] = origin.y;  wf[14] = origin.z;  wf[15] = 1;

    // Hide avatar head/forearms/worn pack so nothing ever clips into the zoomed-in 3D open cavity!
    player.avatar.setFirstPersonMode(true);
    player.avatar.setVisible(true);
    player.avatar.update(
      player.lonRad,
      player.latRad,
      player.feetHeight,
      forward,
      up,
      player.walkPhase,
      0,
      0,
      s,
      null,
      null,
      null,
      { type: 'backpack_open', u: 1.0 }
    );
    if (player.avatar.limbs.backpack) player.avatar.limbs.backpack.show = false;
    if (player.avatar.limbs.backpackLid) player.avatar.limbs.backpackLid.show = false;
    if (player.avatar.limbs.forearmL) player.avatar.limbs.forearmL.show = false;
    if (player.avatar.limbs.forearmR) player.avatar.limbs.forearmR.show = false;

    // 2. Position the real hollow 3D backpack cleanly in front of the player & camera!
    const packPitch = 0.40 + this.tiltY;
    const packRoll = this.tiltX;
    const packRot = Cesium.Matrix3.multiply(
      Cesium.Matrix3.fromRotationX(packPitch),
      Cesium.Matrix3.fromRotationY(packRoll),
      this.packRot3
    );

    const bpX = 0;
    const bpY = 0.48 * s;
    const bpZ = 1.24 * s;
    const m = this._scratchLocal;
    m[0]  = packRot[0] * s; m[1]  = packRot[1] * s; m[2]  = packRot[2] * s; m[3]  = 0;
    m[4]  = packRot[3] * s; m[5]  = packRot[4] * s; m[6]  = packRot[5] * s; m[7]  = 0;
    m[8]  = packRot[6] * s; m[9]  = packRot[7] * s; m[10] = packRot[8] * s; m[11] = 0;
    m[12] = bpX;            m[13] = bpY;            m[14] = bpZ;            m[15] = 1;

    Cesium.Matrix4.multiply(wf, m, this.packMatrix);
    // MUST use full Matrix4.inverse (NOT inverseTransformation) because packMatrix includes player scale `s`!
    Cesium.Matrix4.inverse(this.packMatrix, this.invPackMatrix);
    Cesium.Matrix4.clone(this.packMatrix, this.packShellPrim.modelMatrix);

    // Hinged open lid along back-top edge (+Y = +CAVITY_HALF_Y, +Z = +CAVITY_TOP_Z), folded wide open!
    const lidLocal = Cesium.Matrix4.fromRotationTranslation(
      Cesium.Matrix3.fromRotationX(-2.22),
      new Cesium.Cartesian3(0, CAVITY_HALF_Y + 0.012, CAVITY_TOP_Z + 0.008)
    );
    Cesium.Matrix4.multiply(this.packMatrix, lidLocal, this.packLidPrim.modelMatrix);

    // 3. Step live 3D rigid-body physics inside the hollow backpack!
    // Use interactive drag tilt (this.tiltY / this.tiltX) for sliding gravity so items stay neatly
    // distributed across the entire backpack floor until you actively tilt or shake the bag!
    this._stepPhysics(safeDt, this.tiltY, this.tiltX);

    // 4. Sync all carried 3D item transforms & universal hover glow ring!
    let hoveredItem = null;
    for (const it of this.items) {
      if (it.carried === false) continue;
      let r = Cesium.Matrix3.fromRotationZ(it.rot.z);
      if (it.rot.x !== 0) r = Cesium.Matrix3.multiply(r, Cesium.Matrix3.fromRotationX(it.rot.x), new Cesium.Matrix3());
      if (it.rot.y !== 0) r = Cesium.Matrix3.multiply(r, Cesium.Matrix3.fromRotationY(it.rot.y), new Cesium.Matrix3());
      const itemMat = Cesium.Matrix4.fromRotationTranslation(
        r,
        new Cesium.Cartesian3(it.pos.x, it.pos.y, it.pos.z)
      );
      Cesium.Matrix4.multiply(this.packMatrix, itemMat, it.prim.modelMatrix);
      if (it.id === this.hoveredId) hoveredItem = it;
    }

    if (this.hoverGlowPrim) {
      this.hoverGlowPrim.show = Boolean(hoveredItem);
      if (hoveredItem) {
        const pulse = (hoveredItem.r * 1.18) * (1.0 + Math.sin(this._hoverPulse) * 0.06);
        const gm = Cesium.Matrix4.fromScale(new Cesium.Cartesian3(pulse, pulse, 1.0));
        Cesium.Matrix4.multiply(hoveredItem.prim.modelMatrix, gm, this.hoverGlowPrim.modelMatrix);
      }
    }

    // 5. Frame camera looking cleanly down into the wider 8-item 3D backpack cavity!
    const cX = 0;
    const cY = 0.14 * s;
    const cZ = 1.78 * s;
    const tX = 0;
    const tY = 0.49 * s;
    const tZ = 1.22 * s;

    this._camPosScratch.x = origin.x + right.x * cX + forward.x * cY + up.x * cZ;
    this._camPosScratch.y = origin.y + right.y * cX + forward.y * cY + up.y * cZ;
    this._camPosScratch.z = origin.z + right.z * cX + forward.z * cY + up.z * cZ;

    const tx = origin.x + right.x * tX + forward.x * tY + up.x * tZ;
    const ty = origin.y + right.y * tX + forward.y * tY + up.y * tZ;
    const tz = origin.z + right.z * tX + forward.z * tY + up.z * tZ;

    this._camDirScratch.x = tx - this._camPosScratch.x;
    this._camDirScratch.y = ty - this._camPosScratch.y;
    this._camDirScratch.z = tz - this._camPosScratch.z;
    Cesium.Cartesian3.normalize(this._camDirScratch, this._camDirScratch);

    const side = Cesium.Cartesian3.cross(this._camDirScratch, up, new Cesium.Cartesian3());
    Cesium.Cartesian3.normalize(side, side);
    Cesium.Cartesian3.cross(side, this._camDirScratch, this._camUpScratch);
    Cesium.Cartesian3.normalize(this._camUpScratch, this._camUpScratch);

    this.viewer.camera.setView({
      destination: this._camPosScratch,
      orientation: {
        direction: this._camDirScratch,
        up: this._camUpScratch,
      },
    });
  }
}
