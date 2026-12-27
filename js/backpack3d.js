/**
 * WalkTheWorld — Real 3D Open Backpack with Live Rigid-Body Physics Collisions
 *
 * Replaces any 2D HTML inventory UI with a true hollow 3D Explorer Pack rendered directly
 * in the 3D scene in front of the player:
 *   - True 5-wall hollow ballistic-nylon interior cavity + open hinged 3D lid + metallic zipper rim
 *   - Real-time sub-stepped 3D rigid-body physics simulation (gravity, wall bounces, friction,
 *     angular spin, and pairwise item-vs-item impulse collisions!)
 *   - Full 3D clickable 5" Carbon-Fiber FPV Drone inside the pack alongside colliding 3D gear
 *     (spare 6S LiPo battery, FPV goggles, field tool pouch)
 *   - Drag on canvas to physically tilt/shake the open backpack and watch items slide & collide!
 *   - Click/tap directly on the 3D FPV Drone model inside the backpack to pick it up out of its
 *     exact 3D physics spot and play the full take-out & ground set-down deployment animation!
 */

const Cesium = window.Cesium;

const CAVITY_HALF_X = 0.165;
const CAVITY_HALF_Y = 0.105;
const CAVITY_BOT_Z = -0.135;
const CAVITY_TOP_Z = 0.135;

function makeBox(sx, sy, sz, tx, ty, tz, colorCss, alpha = 1.0, rotZ = 0, rotX = 0) {
  let m = Cesium.Matrix4.fromTranslation(new Cesium.Cartesian3(tx, ty, tz));
  if (rotZ !== 0 || rotX !== 0) {
    let r = Cesium.Matrix3.IDENTITY;
    if (rotZ !== 0) r = Cesium.Matrix3.fromRotationZ(rotZ);
    if (rotX !== 0) {
      const rx = Cesium.Matrix3.fromRotationX(rotX);
      r = rotZ !== 0 ? Cesium.Matrix3.multiply(r, rx, new Cesium.Matrix3()) : rx;
    }
    m = Cesium.Matrix4.fromRotationTranslation(r, new Cesium.Cartesian3(tx, ty, tz));
  }
  const col = Cesium.Color.fromCssColorString(colorCss).withAlpha(alpha);
  return new Cesium.GeometryInstance({
    geometry: Cesium.BoxGeometry.fromDimensions({
      dimensions: new Cesium.Cartesian3(sx, sy, sz),
      vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
    }),
    modelMatrix: m,
    attributes: {
      color: Cesium.ColorGeometryInstanceAttribute.fromColor(col),
    },
  });
}

function makeCyl(len, rTop, rBot, tx, ty, tz, colorCss, alpha = 1.0) {
  const col = Cesium.Color.fromCssColorString(colorCss).withAlpha(alpha);
  return new Cesium.GeometryInstance({
    geometry: new Cesium.CylinderGeometry({
      length: len,
      topRadius: rTop,
      bottomRadius: rBot,
      slices: 14,
      vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
    }),
    modelMatrix: Cesium.Matrix4.fromTranslation(new Cesium.Cartesian3(tx, ty, tz)),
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
    this.tiltX = 0; // Interactive roll tilt (rad) when user drags/moves mouse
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
    this.droneGlowPrim = null;
    this.items = []; // Rigid-body 3D items inside the open backpack

    this._buildPrimitives();
    this._bindPointerEvents();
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

    // 1. TRUE HOLLOW 5-WALL 3D BACKPACK CONTAINER (open top + slightly cutaway front lip for deep visibility!)
    const W = CAVITY_HALF_X * 2; // 0.33 m
    const D = CAVITY_HALF_Y * 2; // 0.21 m
    const H = CAVITY_TOP_Z - CAVITY_BOT_Z; // 0.27 m
    const t = 0.018; // Wall thickness

    const shellParts = [
      // Padded bottom floor (outer + quilted inner pad + cyan divider stitch)
      makeBox(W + t * 2, D + t * 2, t, 0, 0, CAVITY_BOT_Z - t * 0.5, outerCol),
      makeBox(W - 0.004, D - 0.004, 0.008, 0, 0, CAVITY_BOT_Z + 0.004, innerFloorCol),
      makeBox(W - 0.03, 0.006, 0.004, 0, 0.01, CAVITY_BOT_Z + 0.009, '#243247'),
      // Back wall (+Y side, facing away from camera / toward lid hinge) + padded ribs & elastic organizer band
      makeBox(W + t * 2, t, H + t, 0, CAVITY_HALF_Y + t * 0.5, 0, outerCol),
      makeBox(W - 0.004, 0.008, H - 0.01, 0, CAVITY_HALF_Y - 0.004, 0, innerWallCol),
      makeBox(W - 0.06, 0.008, 0.022, 0, CAVITY_HALF_Y - 0.009, 0.045, '#1e3a5f'),
      // Front wall (-Y side, closest to viewer — low ergonomic lip so you see straight down into the cavity!)
      makeBox(W + t * 2, t, H * 0.80, 0, -CAVITY_HALF_Y - t * 0.5, -H * 0.10, outerCol),
      makeBox(W - 0.004, 0.008, H * 0.78, 0, -CAVITY_HALF_Y + 0.004, -H * 0.10, innerWallCol),
      // Front exterior zipped organizer pocket & cyan accent stripe
      makeBox(W * 0.78, 0.032, H * 0.54, 0, -CAVITY_HALF_Y - t - 0.016, -0.04, outerAccent),
      makeBox(W * 0.68, 0.010, 0.010, 0, -CAVITY_HALF_Y - t - 0.032, 0.015, cyanTrim),
      // Left & Right sidewalls (ballistic nylon exterior + dark padded liner + outer mesh side pockets)
      makeBox(t, D + t * 2, H + t, -CAVITY_HALF_X - t * 0.5, 0, 0, outerCol),
      makeBox(0.008, D - 0.004, H - 0.01, -CAVITY_HALF_X + 0.004, 0, 0, innerWallCol),
      makeBox(0.018, D * 0.65, H * 0.52, -CAVITY_HALF_X - t - 0.009, 0, -0.04, '#253346'),
      makeBox(t, D + t * 2, H + t, CAVITY_HALF_X + t * 0.5, 0, 0, outerCol),
      makeBox(0.008, D - 0.004, H - 0.01, CAVITY_HALF_X - 0.004, 0, 0, innerWallCol),
      makeBox(0.018, D * 0.65, H * 0.52, CAVITY_HALF_X + t + 0.009, 0, -0.04, '#253346'),
      // Brushed metallic open zipper tracks crowning the entire mouth rim!
      makeBox(W + t * 1.4, 0.014, 0.012, 0, CAVITY_HALF_Y + 0.006, CAVITY_TOP_Z + 0.006, rimCol),
      makeBox(0.014, D + t * 1.4, 0.012, -CAVITY_HALF_X - 0.006, 0, CAVITY_TOP_Z + 0.006, rimCol),
      makeBox(0.014, D + t * 1.4, 0.012, CAVITY_HALF_X + 0.006, 0, CAVITY_TOP_Z + 0.006, rimCol),
      makeBox(W + t * 1.4, 0.014, 0.012, 0, -CAVITY_HALF_Y - 0.006, H * 0.30, rimCol),
      // Twin chrome zipper slider pulls parked on left/right corners
      makeBox(0.020, 0.028, 0.016, -CAVITY_HALF_X - 0.012, -CAVITY_HALF_Y + 0.02, H * 0.31, '#e2e8f0'),
      makeBox(0.020, 0.028, 0.016, CAVITY_HALF_X + 0.012, -CAVITY_HALF_Y + 0.02, H * 0.31, '#e2e8f0'),
    ];
    this.packShellPrim = this._addPrim(shellParts, false);

    // 2. HINGED OPEN 3D TOP FLAP LID (pivoted at back-top edge, flipped wide open behind cavity!)
    const lidParts = [
      // Padded top flap shell
      makeBox(W + t * 1.8, D + t * 1.2, 0.024, 0, -D * 0.5, 0.012, '#243247'),
      // Dark inner mesh pocket lining visible on open underside
      makeBox(W - 0.04, D - 0.04, 0.008, 0, -D * 0.5, -0.002, '#131d2e'),
      makeBox(W - 0.08, 0.010, 0.008, 0, -D * 0.36, -0.006, '#38bdf8'),
      // Top nylon haul handle on outside of lid
      makeBox(0.095, 0.024, 0.020, 0, -D * 0.25, 0.032, '#0f172a'),
    ];
    this.packLidPrim = this._addPrim(lidParts, false);

    // 3. REAL 3D ITEMS INSIDE THE BACKPACK (with full rigid-body collision properties!)
    // Hero Item: 5" Carbon-Fiber Freestyle FPV Quadcopter (clickable!)
    const armLen = 0.145;
    const mOff = 0.052;
    const droneParts = [
      // Carbon fiber X-arms (45 deg & -45 deg)
      makeBox(armLen, 0.016, 0.006, 0, 0, 0, '#1e293b', 1.0, Math.PI * 0.25),
      makeBox(armLen, 0.016, 0.006, 0, 0, 0, '#1e293b', 1.0, -Math.PI * 0.25),
      // Central carbon stack & matte frame plates
      makeBox(0.044, 0.068, 0.018, 0, 0, 0.006, '#0f172a'),
      // Bright yellow 6S LiPo battery strapped on top + black Velcro strap
      makeBox(0.034, 0.052, 0.020, 0, -0.004, 0.024, '#eab308'),
      makeBox(0.038, 0.014, 0.023, 0, -0.004, 0.024, '#111827'),
      // Front FPV action camera housing & cyan glass lens
      makeBox(0.028, 0.022, 0.022, 0, 0.032, 0.020, '#1e293b'),
      makeCyl(0.010, 0.008, 0.008, 0, 0.044, 0.022, '#0ea5e9'),
      // 4 Red 2207 Brushless Motors + chrome prop nuts
      makeCyl(0.016, 0.011, 0.011, -mOff,  mOff, 0.008, '#dc2626'),
      makeCyl(0.016, 0.011, 0.011,  mOff,  mOff, 0.008, '#dc2626'),
      makeCyl(0.016, 0.011, 0.011, -mOff, -mOff, 0.008, '#dc2626'),
      makeCyl(0.016, 0.011, 0.011,  mOff, -mOff, 0.008, '#dc2626'),
      makeCyl(0.005, 0.004, 0.004, -mOff,  mOff, 0.019, '#e2e8f0'),
      makeCyl(0.005, 0.004, 0.004,  mOff,  mOff, 0.019, '#e2e8f0'),
      makeCyl(0.005, 0.004, 0.004, -mOff, -mOff, 0.019, '#e2e8f0'),
      makeCyl(0.005, 0.004, 0.004,  mOff, -mOff, 0.019, '#e2e8f0'),
      // 4 Crisp 5" tri-blade props (cross blades on each motor!)
      makeBox(0.072, 0.010, 0.003, -mOff,  mOff, 0.017, '#38bdf8'),
      makeBox(0.010, 0.072, 0.003, -mOff,  mOff, 0.017, '#38bdf8'),
      makeBox(0.072, 0.010, 0.003,  mOff,  mOff, 0.017, '#38bdf8'),
      makeBox(0.010, 0.072, 0.003,  mOff,  mOff, 0.017, '#38bdf8'),
      makeBox(0.072, 0.010, 0.003, -mOff, -mOff, 0.017, '#38bdf8'),
      makeBox(0.010, 0.072, 0.003, -mOff, -mOff, 0.017, '#38bdf8'),
      makeBox(0.072, 0.010, 0.003,  mOff, -mOff, 0.017, '#38bdf8'),
      makeBox(0.010, 0.072, 0.003,  mOff, -mOff, 0.017, '#38bdf8'),
      // Rear VTX antenna stalk + crimson lollipop tip
      makeCyl(0.036, 0.003, 0.003, 0, -0.042, 0.022, '#334155'),
      makeSphere(0.008, 0.008, 0.008, 0, -0.042, 0.042, '#ef4444'),
    ];
    const dronePrim = this._addPrim(droneParts, false);

    // Subtle translucent cyan selection ring around the 3D drone on hover!
    this.droneGlowPrim = this._addPrim(
      [makeCyl(0.006, 0.095, 0.095, 0, 0, -0.004, '#38bdf8', 0.28)],
      true
    );

    // Companion Physical Item 2: Spare Yellow 6S LiPo Battery Pack (collides with drone & walls!)
    const lipoParts = [
      makeBox(0.068, 0.034, 0.030, 0, 0, 0, '#facc15'),
      makeBox(0.020, 0.036, 0.032, 0, 0, 0, '#18181b'),
      makeBox(0.014, 0.014, 0.012, 0.040, 0.004, 0.004, '#eab308'), // XT60 plug
      makeBox(0.012, 0.006, 0.006, 0.036, -0.008, -0.004, '#ef4444'),
    ];
    const lipoPrim = this._addPrim(lipoParts, false);

    // Companion Physical Item 3: Compact FPV Goggles (collides inside backpack!)
    const gogglesParts = [
      makeBox(0.092, 0.046, 0.044, 0, 0, 0, '#111827'),
      makeBox(0.080, 0.010, 0.028, 0, 0.024, 0, '#0ea5e9'),
      makeBox(0.088, 0.016, 0.040, 0, -0.024, 0, '#1f2937'),
      makeCyl(0.032, 0.004, 0.004, 0.036, 0.012, 0.032, '#475569'),
      makeSphere(0.008, 0.008, 0.008, 0.036, 0.012, 0.050, '#dc2626'),
    ];
    const gogglesPrim = this._addPrim(gogglesParts, false);

    // Companion Physical Item 4: Rugged Field Tool & Spare Props Pouch
    const pouchParts = [
      makeBox(0.084, 0.050, 0.032, 0, 0, 0, '#475569'),
      makeBox(0.086, 0.052, 0.006, 0, 0, 0.006, '#cbd5e1'),
      makeBox(0.014, 0.014, 0.010, 0.045, 0, 0.006, '#f97316'),
    ];
    const pouchPrim = this._addPrim(pouchParts, false);

    this.items = [
      {
        id: 'drone',
        label: '5" Freestyle FPV Drone',
        clickable: true,
        prim: dronePrim,
        r: 0.084,
        rz: 0.030,
        pickRadius: 0.110,
        mass: 1.15,
        pos: { x: -0.02, y: 0.005, z: -0.02 },
        vel: { x: 0, y: 0, z: 0 },
        rot: { x: 0, y: 0, z: 0.18 },
        angVel: { x: 0, y: 0, z: 0 },
      },
      {
        id: 'lipo',
        label: 'Spare 6S LiPo Battery',
        clickable: false,
        prim: lipoPrim,
        r: 0.042,
        rz: 0.020,
        pickRadius: 0.050,
        mass: 0.55,
        pos: { x: 0.105, y: -0.045, z: -0.05 },
        vel: { x: 0, y: 0, z: 0 },
        rot: { x: 0, y: 0, z: -0.4 },
        angVel: { x: 0, y: 0, z: 0 },
      },
      {
        id: 'goggles',
        label: 'FPV Goggles',
        clickable: false,
        prim: gogglesPrim,
        r: 0.056,
        rz: 0.028,
        pickRadius: 0.065,
        mass: 0.65,
        pos: { x: 0.095, y: 0.048, z: -0.04 },
        vel: { x: 0, y: 0, z: 0 },
        rot: { x: 0, y: 0, z: 0.55 },
        angVel: { x: 0, y: 0, z: 0 },
      },
      {
        id: 'pouch',
        label: 'Field Tool Pouch',
        clickable: false,
        prim: pouchPrim,
        r: 0.048,
        rz: 0.020,
        pickRadius: 0.056,
        mass: 0.45,
        pos: { x: -0.108, y: -0.048, z: -0.03 },
        vel: { x: 0, y: 0, z: 0 },
        rot: { x: 0, y: 0, z: 0.25 },
        angVel: { x: 0, y: 0, z: 0 },
      },
    ];
  }

  _bindPointerEvents() {
    const canvas = this.viewer.scene.canvas;
    if (!canvas) return;

    canvas.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      this._dragging = true;
      this._dragMoved = false;
      this._downX = e.clientX;
      this._downY = e.clientY;
      this._lastX = e.clientX;
      this._lastY = e.clientY;
    });

    window.addEventListener('pointermove', (e) => {
      if (!this.active) return;
      if (this._dragging) {
        const dx = e.clientX - this._lastX;
        const dy = e.clientY - this._lastY;
        this._lastX = e.clientX;
        this._lastY = e.clientY;
        if (Math.hypot(e.clientX - this._downX, e.clientY - this._downY) > 7) {
          this._dragMoved = true;
        }
        // Physically tilt & jiggle the open 3D backpack so items slide & collide inside!
        this.targetTiltX = Cesium.Math.clamp(this.targetTiltX + dx * 0.0045, -0.44, 0.44);
        this.targetTiltY = Cesium.Math.clamp(this.targetTiltY + dy * 0.0045, -0.34, 0.34);
        // Transfer gentle inertial shake impulse to items inside the bag!
        const impX = Cesium.Math.clamp(-dx * 0.012, -0.35, 0.35);
        const impY = Cesium.Math.clamp(dy * 0.012, -0.35, 0.35);
        for (const it of this.items) {
          it.vel.x += impX;
          it.vel.y += impY;
        }
      } else {
        this._updateHoverFromPointer(e.clientX, e.clientY);
      }
    });

    window.addEventListener('pointerup', (e) => {
      if (!this.active || !this._dragging) return;
      const wasClick = !this._dragMoved;
      this._dragging = false;
      this.targetTiltX = 0;
      this.targetTiltY = 0;
      if (wasClick) {
        this._handleClickPick(e.clientX, e.clientY);
      }
    });

    window.addEventListener('pointercancel', () => {
      this._dragging = false;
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

    // Give items a natural lively settle-drop inside the newly swung-open backpack!
    const initStates = [
      { x: -0.022, y:  0.006, z:  0.020, vx:  0.04, vy: -0.05, vz: -0.18, rz:  0.18 }, // 5" FPV Drone
      { x:  0.105, y: -0.046, z: -0.010, vx: -0.08, vy:  0.06, vz: -0.22, rz: -0.45 }, // 6S LiPo
      { x:  0.095, y:  0.044, z:  0.005, vx: -0.06, vy: -0.08, vz: -0.20, rz:  0.55 }, // Goggles
      { x: -0.106, y: -0.052, z:  0.000, vx:  0.07, vy:  0.07, vz: -0.24, rz:  0.25 }, // Tool Pouch
    ];
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      const st = initStates[i] || initStates[0];
      it.pos.x = st.x; it.pos.y = st.y; it.pos.z = st.z;
      it.vel.x = st.vx; it.vel.y = st.vy; it.vel.z = st.vz;
      it.rot.x = (Math.random() - 0.5) * 0.25;
      it.rot.y = (Math.random() - 0.5) * 0.25;
      it.rot.z = st.rz;
      it.angVel.x = (Math.random() - 0.5) * 1.4;
      it.angVel.y = (Math.random() - 0.5) * 1.4;
      it.angVel.z = (Math.random() - 0.5) * 1.6;
    }

    for (const p of this.primitives) p.show = true;
    if (this.droneGlowPrim) this.droneGlowPrim.show = false;

    this.update(0.016, player);
    this.callbacks.onHintChange?.('🎒 Click the 3D FPV Drone inside your backpack to take it out · Drag to tilt & shake');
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

  _raycastItems(clientX, clientY) {
    const canvas = this.viewer.scene.canvas;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const winPos = new Cesium.Cartesian2(clientX - rect.left, clientY - rect.top);
    const ray = this.viewer.camera.getPickRay(winPos);
    if (!ray) return null;

    // Transform 3D ray cleanly into backpack-local coordinates!
    const ro = Cesium.Matrix4.multiplyByPoint(this.invPackMatrix, ray.origin, this._scratchPos);
    const rotInv = Cesium.Matrix4.getMatrix3(this.invPackMatrix, new Cesium.Matrix3());
    const rd = Cesium.Matrix3.multiplyByVector(rotInv, ray.direction, this._scratchDir);
    Cesium.Cartesian3.normalize(rd, rd);

    let bestItem = null;
    let bestT = Infinity;

    for (const it of this.items) {
      const ocx = ro.x - it.pos.x;
      const ocy = ro.y - it.pos.y;
      const ocz = ro.z - it.pos.z;
      const b = ocx * rd.x + ocy * rd.y + ocz * rd.z;
      const c = ocx * ocx + ocy * ocy + ocz * ocz - it.pickRadius * it.pickRadius;
      const disc = b * b - c;
      if (disc >= 0) {
        const tHit = -b - Math.sqrt(disc);
        if (tHit > 0.01 && tHit < bestT) {
          bestT = tHit;
          bestItem = it;
        }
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
        canvas.style.cursor = nextId === 'drone' ? 'pointer' : nextId ? 'grab' : '';
      }
      if (nextId === 'drone') {
        this.callbacks.onHintChange?.('🛸 Click the 3D 5" FPV Drone to lift it out & place on the ground!');
      } else if (hit) {
        this.callbacks.onHintChange?.(`📦 ${hit.label} — Click to nudge · Click the 3D FPV Drone to fly!`);
      } else {
        this.callbacks.onHintChange?.('🎒 Click the 3D FPV Drone inside your backpack to take it out · Drag to tilt & shake');
      }
    }
  }

  _handleClickPick(clientX, clientY) {
    const hit = this._raycastItems(clientX, clientY);
    if (!hit) return;

    if (hit.id === 'drone') {
      this.audio?.playToggle(true);
      this.callbacks.onSelectDrone?.(hit);
      return;
    }

    // Playful physical poke on companion items so they hop & collide with the drone & walls!
    hit.vel.z += 0.55;
    hit.vel.x += (Math.random() - 0.5) * 0.45;
    hit.vel.y += (Math.random() - 0.5) * 0.45;
    hit.angVel.x += (Math.random() - 0.5) * 4.5;
    hit.angVel.y += (Math.random() - 0.5) * 4.5;
    hit.angVel.z += (Math.random() - 0.5) * 5.0;
    this._playSoftThud(0.5);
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

    // Gravity vector in backpack-local space (g = 6.2 m/s² feels weighty & responsive at 35 cm scale!)
    const G = 6.2;
    const gx = Math.sin(packTiltRoll) * G;
    const gy = -Math.sin(packTiltPitch) * G;
    const gz = -Math.cos(packTiltPitch) * Math.cos(packTiltRoll) * G;

    const restWall = 0.36;
    const restItem = 0.48;
    const items = this.items;

    for (let step = 0; step < subSteps; step++) {
      // 1. Integrate linear & angular motion
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        it.vel.x += gx * h;
        it.vel.y += gy * h;
        it.vel.z += gz * h;

        // Gentle air drag
        const drag = Math.exp(-1.1 * h);
        it.vel.x *= drag;
        it.vel.y *= drag;
        it.vel.z *= drag;

        it.pos.x += it.vel.x * h;
        it.pos.y += it.vel.y * h;
        it.pos.z += it.vel.z * h;

        it.rot.x += it.angVel.x * h;
        it.rot.y += it.angVel.y * h;
        it.rot.z += it.angVel.z * h;

        // Self-righting gentle angular damping so flat items settle cleanly on floor/walls
        const angDrag = Math.exp(-5.2 * h);
        it.angVel.x = (it.angVel.x - it.rot.x * 6.0 * h) * angDrag;
        it.angVel.y = (it.angVel.y - it.rot.y * 6.0 * h) * angDrag;
        it.angVel.z *= Math.exp(-3.6 * h);

        // 2. Collide against all 5 hollow interior backpack walls + top lip!
        const maxX = CAVITY_HALF_X - it.r;
        const maxY = CAVITY_HALF_Y - it.r;
        const minZ = CAVITY_BOT_Z + it.rz;
        const maxZ = CAVITY_TOP_Z - it.rz;

        if (it.pos.z < minZ) {
          const impact = -it.vel.z;
          it.pos.z = minZ;
          if (it.vel.z < 0) it.vel.z = -it.vel.z * restWall;
          // Floor friction + rolling spin
          it.vel.x *= 0.90;
          it.vel.y *= 0.90;
          it.angVel.y += it.vel.x * 1.4 * h;
          it.angVel.x -= it.vel.y * 1.4 * h;
          if (impact > 0.35) this._playSoftThud(impact);
        } else if (it.pos.z > maxZ) {
          it.pos.z = maxZ;
          if (it.vel.z > 0) it.vel.z = -it.vel.z * 0.25;
        }

        if (it.pos.x < -maxX) {
          const impact = -it.vel.x;
          it.pos.x = -maxX;
          if (it.vel.x < 0) it.vel.x = -it.vel.x * restWall;
          it.vel.y *= 0.92;
          it.angVel.z += it.vel.y * 3.0 * h;
          if (impact > 0.30) this._playSoftThud(impact);
        } else if (it.pos.x > maxX) {
          const impact = it.vel.x;
          it.pos.x = maxX;
          if (it.vel.x > 0) it.vel.x = -it.vel.x * restWall;
          it.vel.y *= 0.92;
          it.angVel.z -= it.vel.y * 3.0 * h;
          if (impact > 0.30) this._playSoftThud(impact);
        }

        if (it.pos.y < -maxY) {
          const impact = -it.vel.y;
          it.pos.y = -maxY;
          if (it.vel.y < 0) it.vel.y = -it.vel.y * restWall;
          it.vel.x *= 0.92;
          it.angVel.z -= it.vel.x * 3.0 * h;
          if (impact > 0.30) this._playSoftThud(impact);
        } else if (it.pos.y > maxY) {
          const impact = it.vel.y;
          it.pos.y = maxY;
          if (it.vel.y > 0) it.vel.y = -it.vel.y * restWall;
          it.vel.x *= 0.92;
          it.angVel.z += it.vel.x * 3.0 * h;
          if (impact > 0.30) this._playSoftThud(impact);
        }
      }

      // 3. Pairwise 3D item-vs-item rigid-body collisions!
      for (let i = 0; i < items.length; i++) {
        const a = items[i];
        for (let j = i + 1; j < items.length; j++) {
          const b = items[j];
          const dx = b.pos.x - a.pos.x;
          const dy = b.pos.y - a.pos.y;
          const dz = b.pos.z - a.pos.z;
          // Ellipsoid-aware distance (horizontal r, vertical rz) so flat items bump realistically!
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

          // Positional separation
          a.pos.x -= nx * pen * (invMa / invSum);
          a.pos.y -= ny * pen * (invMa / invSum);
          a.pos.z -= nz * pen * (invMa / invSum);
          b.pos.x += nx * pen * (invMb / invSum);
          b.pos.y += ny * pen * (invMb / invSum);
          b.pos.z += nz * pen * (invMb / invSum);

          // Elastic normal impulse + rotational spin transfer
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

            const spinBoost = Math.min(3.5, Math.abs(vn) * 4.0);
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

    // Keep avatar body visible holding the pack, hiding ONLY the avatar's head/neck & worn backpack
    // so the back of the head NEVER clips into the top of the open 3D backpack in 3P view!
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
    // Hide forearms while zoomed straight into the open 3D cavity so sleeves never poke through the inner walls!
    if (player.avatar.limbs.forearmL) player.avatar.limbs.forearmL.show = false;
    if (player.avatar.limbs.forearmR) player.avatar.limbs.forearmR.show = false;

    // 2. Position the real hollow 3D backpack cleanly in front of the player & camera!
    // Base pitch tilts open mouth ~26° toward the viewer (+ interactive drag tilt)
    const packPitch = 0.44 + this.tiltY;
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
    Cesium.Matrix4.inverseTransformation(this.packMatrix, this.invPackMatrix);
    Cesium.Matrix4.clone(this.packMatrix, this.packShellPrim.modelMatrix);

    // Position hinged open lid along back-top edge (+Y = +CAVITY_HALF_Y, +Z = +CAVITY_TOP_Z), folded UP & BACK 125° open!
    const lidLocal = Cesium.Matrix4.fromRotationTranslation(
      Cesium.Matrix3.fromRotationX(-2.18),
      new Cesium.Cartesian3(0, CAVITY_HALF_Y + 0.012, CAVITY_TOP_Z + 0.008)
    );
    Cesium.Matrix4.multiply(this.packMatrix, lidLocal, this.packLidPrim.modelMatrix);

    // 3. Step live 3D rigid-body physics inside the hollow backpack!
    this._stepPhysics(safeDt, packPitch, packRoll);

    // 4. Sync all 3D item transforms inside the backpack!
    for (const it of this.items) {
      let r = Cesium.Matrix3.fromRotationZ(it.rot.z);
      if (it.rot.x !== 0) r = Cesium.Matrix3.multiply(r, Cesium.Matrix3.fromRotationX(it.rot.x), new Cesium.Matrix3());
      if (it.rot.y !== 0) r = Cesium.Matrix3.multiply(r, Cesium.Matrix3.fromRotationY(it.rot.y), new Cesium.Matrix3());
      const itemMat = Cesium.Matrix4.fromRotationTranslation(
        r,
        new Cesium.Cartesian3(it.pos.x, it.pos.y, it.pos.z)
      );
      Cesium.Matrix4.multiply(this.packMatrix, itemMat, it.prim.modelMatrix);

      if (it.id === 'drone' && this.droneGlowPrim) {
        const showGlow = this.hoveredId === 'drone';
        this.droneGlowPrim.show = showGlow;
        if (showGlow) {
          const pulse = 1.0 + Math.sin(this._hoverPulse) * 0.06;
          const gm = Cesium.Matrix4.fromUniformScale(pulse);
          Cesium.Matrix4.multiply(it.prim.modelMatrix, gm, this.droneGlowPrim.modelMatrix);
        }
      }
    }

    // 5. Frame camera straight down into the real 3D hollow backpack so it fills ~72% of the screen cleanly!
    const cX = 0;
    const cY = 0.22 * s;
    const cZ = 1.62 * s;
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
