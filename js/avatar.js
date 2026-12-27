/**
 * WalkTheWorld — Realistic 180 cm Sculpted & Articulated 3D Human Avatar
 * Built with smooth GPU-accelerated Cesium.Primitive limbs (Ellipsoid & Cylinder
 * sub-meshes with real smooth normals, zero external GLB shader/404 failure risk,
 * zero entity-worker flicker) and hierarchical forward kinematics (hips -> knees ->
 * ankles, shoulders -> elbows -> hands, torso -> head) with Idle, Walk, Run, Jump,
 * and Crouch animations + real soft sun shadows + pole-safe ECEF math.
 *
 * Exact 180 cm anthropometric landmarks (local +X right, +Y forward, +Z up):
 *  - Sneaker soles:  0.00 m
 *  - Ankles:         0.08 m
 *  - Knee joints:    0.49 m
 *  - Hip joints:     0.92 m
 *  - Shoulders:      1.43 m
 *  - Eye line:       1.68 m
 *  - Crown of hair:  1.80 m
 */

const Cesium = window.Cesium;

export class HumanAvatar {
  constructor(viewer, options = {}) {
    this.viewer = viewer;
    this.visible = false;
    this.firstPersonMode = false;
    this.hideFeet = false;
    this.hideShins = false;
    this.equippedWeapon = 'fists';
    this.muzzleFlashActive = false;
    this.showFpvGear = false;
    this.showCarriedDrone = false;
    this.hasFacePhoto = false;
    this.facePhotoUrl = '';
    this.facePhotoPrim = null;
    this.limbs = {};
    this.weapons = {};
    this.muzzlePrim = null;
    this.primitives = [];
    this._idleTime = 0;

    this.jacketColor = options.jacketColor || '#2c4257';
    this.jacketDark = options.jacketDark || this._darkenHex(this.jacketColor, 0.24);
    this.enableShadows = options.enableShadows ?? true;

    this._scratchOrigin = new Cesium.Cartesian3();
    this._scratchRight = new Cesium.Cartesian3();
    this._scratchFwd = new Cesium.Cartesian3();
    this._scratchUp = new Cesium.Cartesian3();
    this._scratchWorld = new Cesium.Matrix4();
    this._scratchLocal = new Cesium.Matrix4();

    this._buildHuman();
    this.setVisible(false);
  }

  _darkenHex(hex, amount = 0.24) {
    const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex || '');
    if (!m) return '#213344';
    const f = Math.max(0, 1 - amount);
    const r = Math.round(parseInt(m[1], 16) * f);
    const g = Math.round(parseInt(m[2], 16) * f);
    const b = Math.round(parseInt(m[3], 16) * f);
    return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
  }

  /**
   * Helper: create a GeometryInstance for an Ellipsoid positioned in limb-local space.
   */
  _ellipsoid(rx, ry, rz, tx, ty, tz, colorCss, rotXRad = 0) {
    let m = Cesium.Matrix4.fromTranslation(new Cesium.Cartesian3(tx, ty, tz));
    if (rotXRad !== 0) {
      const r = Cesium.Matrix4.fromRotationTranslation(Cesium.Matrix3.fromRotationX(rotXRad));
      m = Cesium.Matrix4.multiply(m, r, new Cesium.Matrix4());
    }
    return new Cesium.GeometryInstance({
      geometry: new Cesium.EllipsoidGeometry({
        radii: new Cesium.Cartesian3(rx, ry, rz),
        stackPartitions: 14,
        slicePartitions: 16,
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
   * Helper: create a GeometryInstance for a tapered Cylinder in limb-local space.
   */
  _cylinder(length, topR, bottomR, tx, ty, tz, colorCss, rotXRad = 0) {
    let m = Cesium.Matrix4.fromTranslation(new Cesium.Cartesian3(tx, ty, tz));
    if (rotXRad !== 0) {
      const r = Cesium.Matrix4.fromRotationTranslation(Cesium.Matrix3.fromRotationX(rotXRad));
      m = Cesium.Matrix4.multiply(m, r, new Cesium.Matrix4());
    }
    return new Cesium.GeometryInstance({
      geometry: new Cesium.CylinderGeometry({
        length,
        topRadius: topR,
        bottomRadius: bottomR,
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
   * Bake multiple sculpted sub-shapes into a single GPU-accelerated Primitive limb
   * whose modelMatrix updates synchronously every frame with zero flicker.
   */
  _createLimb(name, instances) {
    const safeOrigin = Cesium.Cartesian3.fromDegrees(0, 0, 0);
    const initialMatrix = Cesium.Transforms.eastNorthUpToFixedFrame(safeOrigin);

    const primitive = new Cesium.Primitive({
      geometryInstances: instances,
      appearance: new Cesium.PerInstanceColorAppearance({
        translucent: false,
        closed: true,
      }),
      modelMatrix: initialMatrix,
      shadows: this.enableShadows ? Cesium.ShadowMode.ENABLED : Cesium.ShadowMode.DISABLED,
      allowPicking: false,
      asynchronous: false,
      show: false,
    });

    this.viewer.scene.primitives.add(primitive);
    this.limbs[name] = primitive;
    this.primitives.push(primitive);
  }

  _buildHuman() {
    const skin = '#dfb294';
    const skinShadow = '#cfa081';
    const hair = '#261b14';
    const jacket = this.jacketColor;
    const jacketDark = this.jacketDark;
    const shirt = '#d8dee9';        // Subtle inner collar
    const jeans = '#273952';        // Dark denim trousers
    const jeansLower = '#22334a';
    const pack = '#1c2430';         // Sleek dark commuter backpack
    const packAccent = '#334155';
    const shoeUpper = '#1f2937';
    const shoeSole = '#e2e8f0';

    // 1. HEAD & NECK (pivot at neck base z = 0 -> crown at +0.30 m => world 1.50..1.80 m)
    this._createLimb('head', [
      // Neck
      this._cylinder(0.09, 0.052, 0.058, 0, 0.005, 0.04, skinShadow),
      // Main cranium
      this._ellipsoid(0.084, 0.098, 0.112, 0, 0.008, 0.178, skin),
      // Chin / lower jaw
      this._ellipsoid(0.064, 0.072, 0.064, 0, 0.024, 0.128, skin),
      // Layered dark hair (top + back + sides)
      this._ellipsoid(0.090, 0.104, 0.092, 0, -0.006, 0.212, hair),
      this._ellipsoid(0.084, 0.088, 0.086, 0, -0.024, 0.175, hair),
      // Ears
      this._ellipsoid(0.018, 0.022, 0.032, -0.084, 0.002, 0.170, skinShadow),
      this._ellipsoid(0.018, 0.022, 0.032,  0.084, 0.002, 0.170, skinShadow),
    ]);

    // 1b. Sculpted front facial features (nose & sunglasses) — automatically hidden when a Google profile photo is mounted
    // so NO nose or brow features EVER poke through the player's profile picture!
    this._createLimb('faceFeatures', [
      this._ellipsoid(0.016, 0.026, 0.024, 0, 0.102, 0.164, skinShadow),
      this._ellipsoid(0.068, 0.024, 0.019, 0, 0.094, 0.184, '#111827'),
    ]);

    // 2. TORSO, PELVIS & DAYPACK (pivot at waist/hips z = 0 -> shoulders at +0.50 m => world 0.94..1.49 m)
    this._createLimb('torso', [
      // Pelvis / hips
      this._ellipsoid(0.168, 0.118, 0.115, 0, 0, 0.02, jeans),
      // Belt
      this._cylinder(0.042, 0.158, 0.164, 0, 0, 0.095, '#18181b'),
      // Lower torso / waist
      this._cylinder(0.22, 0.176, 0.152, 0, 0, 0.21, jacket),
      // Upper chest (broad athletic shoulders)
      this._ellipsoid(0.218, 0.132, 0.178, 0, 0.005, 0.38, jacket),
      // Rounded shoulder caps
      this._ellipsoid(0.072, 0.074, 0.072, -0.205, 0, 0.45, jacket),
      this._ellipsoid(0.072, 0.074, 0.072,  0.205, 0, 0.45, jacket),
      // Jacket collar & inner shirt
      this._cylinder(0.065, 0.082, 0.105, 0, -0.004, 0.515, jacketDark),
      this._cylinder(0.045, 0.068, 0.074, 0, 0.015, 0.525, shirt),
      // Backpack shoulder strap harness accents across chest
      this._ellipsoid(0.024, 0.085, 0.155, -0.135, 0.035, 0.36, '#141b24'),
      this._ellipsoid(0.024, 0.085, 0.155,  0.135, 0.035, 0.36, '#141b24'),
    ]);

    const box = (sx, sy, sz, tx, ty, tz, col) =>
      new Cesium.GeometryInstance({
        geometry: new Cesium.BoxGeometry.fromDimensions({
          dimensions: new Cesium.Cartesian3(sx, sy, sz),
          vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
        }),
        modelMatrix: Cesium.Matrix4.fromTranslation(new Cesium.Cartesian3(tx, ty, tz)),
        attributes: {
          color: Cesium.ColorGeometryInstanceAttribute.fromColor(Cesium.Color.fromCssColorString(col)),
        },
      });

    // 2b. ARTICULATED DETACHABLE HOLLOW 3D BACKPACK BODY (true 5-wall hollow interior!)
    this._createLimb('backpack', [
      // Bottom floor + back wall + front wall + left & right sidewalls (true hollow interior cavity!)
      box(0.28, 0.15, 0.025, 0, 0, -0.168, pack),
      box(0.28, 0.024, 0.36, 0,  0.063, 0, pack),
      box(0.28, 0.024, 0.34, 0, -0.063, -0.01, pack),
      box(0.024, 0.15, 0.36, -0.128, 0, 0, pack),
      box(0.024, 0.15, 0.36,  0.128, 0, 0, pack),
      // Dark padded interior floor & inner rim visible as lid swings open!
      box(0.23, 0.10, 0.014, 0, 0, -0.150, '#0b1220'),
      box(0.26, 0.012, 0.012, 0, -0.068, 0.160, '#94a3b8'),
      box(0.26, 0.012, 0.012, 0,  0.068, 0.172, '#94a3b8'),
      // Front zipped organizer pocket
      box(0.22, 0.045, 0.18, 0, -0.092, -0.06, packAccent),
      // Metallic zipper track & cyan reflective trim stripe
      box(0.24, 0.018, 0.016, 0, -0.112, 0.025, '#94a3b8'),
      box(0.20, 0.012, 0.012, 0, -0.115, -0.12, '#38bdf8'),
      // Side water-bottle mesh pockets
      box(0.025, 0.09, 0.14, -0.148, -0.01, -0.09, '#253142'),
      box(0.025, 0.09, 0.14,  0.148, -0.01, -0.09, '#253142'),
    ]);

    // 2c. HINGED 3D BACKPACK TOP FLAP LID (pivoted along rear-top edge so it swings wide open 0° -> 132°!)
    this._createLimb('backpackLid', [
      // Curved padded top lid flap
      box(0.285, 0.155, 0.042, 0, -0.075, 0.022, '#243042'),
      // Top nylon carry haul-loop handle
      box(0.09, 0.024, 0.028, 0, -0.035, 0.052, '#0f172a'),
      // Bright metallic zipper slider tab on front lip
      box(0.032, 0.022, 0.028, 0.04, -0.156, 0.008, '#cbd5e1'),
    ]);

    // 2d. 3D FPV GOGGLES (worn over pilot's eyes whenever flying the FPV drone!)
    this._createLimb('fpvGoggles', [
      // Matte black visor chassis right over the eye line (+0.184 m above neck pivot)
      box(0.175, 0.078, 0.074, 0, 0.108, 0.184, '#111827'),
      // Glowing cyan-blue dual-optics faceplate
      box(0.152, 0.016, 0.046, 0, 0.148, 0.184, '#0ea5e9'),
      // Soft black foam face cushion
      box(0.168, 0.026, 0.068, 0, 0.072, 0.184, '#1f2937'),
      // Elastic head strap wrapping cleanly around sides & back of head
      box(0.188, 0.185, 0.028, 0, 0.004, 0.186, '#0f172a'),
      // Twin 5.8 GHz FPV antennas (left patch + right red lollipop!)
      this._cylinder(0.085, 0.007, 0.007, 0.068, 0.118, 0.255, '#334155'),
      this._ellipsoid(0.017, 0.017, 0.017, 0.068, 0.118, 0.302, '#dc2626'),
      this._cylinder(0.072, 0.006, 0.006, -0.068, 0.118, 0.248, '#334155'),
      box(0.034, 0.014, 0.034, -0.068, 0.122, 0.285, '#1e293b'),
    ]);

    // 2e. 3D FPV RADIO CONTROLLER (held cleanly in both hands while flying the FPV drone!)
    this._createLimb('fpvController', [
      // Ergonomic charcoal transmitter body (local +Y forward away from chest, +Z up)
      box(0.21, 0.125, 0.048, 0, 0, 0, '#1e293b'),
      // Left & right contoured palm grips
      box(0.052, 0.115, 0.058, -0.088, -0.008, -0.008, '#0f172a'),
      box(0.052, 0.115, 0.058,  0.088, -0.008, -0.008, '#0f172a'),
      // Backlit cyan telemetry LCD display
      box(0.074, 0.042, 0.010, 0, 0.028, 0.026, '#38bdf8'),
      // Twin Mode-2 stick gimbal rings + red anodized thumb sticks
      this._cylinder(0.016, 0.026, 0.026, -0.058, -0.008, 0.028, '#475569'),
      this._cylinder(0.016, 0.026, 0.026,  0.058, -0.008, 0.028, '#475569'),
      this._cylinder(0.032, 0.006, 0.005, -0.058, -0.008, 0.046, '#ef4444'),
      this._cylinder(0.032, 0.006, 0.005,  0.058, -0.008, 0.046, '#ef4444'),
      // Front-mounted ELRS T-antenna
      this._cylinder(0.055, 0.006, 0.006, 0, 0.085, 0.005, '#0f172a', Math.PI * 0.5),
      box(0.115, 0.012, 0.012, 0, 0.115, 0.005, '#0f172a'),
    ]);

    // 2f. 3D CARRIED 5" CARBON-FIBER FPV QUADCOPTER (lifted out of open backpack & set down on ground!)
    const rotArm = (ang) => {
      const m = Cesium.Matrix4.fromRotationTranslation(Cesium.Matrix3.fromRotationZ(ang));
      return new Cesium.GeometryInstance({
        geometry: new Cesium.BoxGeometry.fromDimensions({
          dimensions: new Cesium.Cartesian3(0.032, 0.36, 0.014),
          vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
        }),
        modelMatrix: m,
        attributes: {
          color: Cesium.ColorGeometryInstanceAttribute.fromColor(Cesium.Color.fromCssColorString('#181c22')),
        },
      });
    };
    this._createLimb('carriedDrone', [
      box(0.095, 0.22, 0.022, 0, 0, 0, '#181c22'),
      rotArm(Math.PI * 0.25),
      rotArm(-Math.PI * 0.25),
      // 4 red 2207 motors
      this._cylinder(0.032, 0.022, 0.022, -0.125,  0.125, 0.018, '#dc2626'),
      this._cylinder(0.032, 0.022, 0.022,  0.125,  0.125, 0.018, '#dc2626'),
      this._cylinder(0.032, 0.022, 0.022, -0.125, -0.125, 0.018, '#dc2626'),
      this._cylinder(0.032, 0.022, 0.022,  0.125, -0.125, 0.018, '#dc2626'),
      // Yellow 6S LiPo pack + blue FPV nose camera lens
      box(0.062, 0.125, 0.048, 0, -0.015, 0.046, '#eab308'),
      box(0.056, 0.042, 0.048, 0, 0.092, 0.044, '#1f2937'),
      box(0.028, 0.018, 0.028, 0, 0.116, 0.048, '#0ea5e9'),
      // Stationary folded/ready 5-inch prop blades
      box(0.18, 0.018, 0.005, -0.125,  0.125, 0.036, '#38bdf8'),
      box(0.18, 0.018, 0.005,  0.125,  0.125, 0.036, '#38bdf8'),
      box(0.18, 0.018, 0.005, -0.125, -0.125, 0.036, '#38bdf8'),
      box(0.18, 0.018, 0.005,  0.125, -0.125, 0.036, '#38bdf8'),
    ]);

    // 3. UPPER ARMS (pivot at shoulder z = 0 -> elbow at z = -0.30 m)
    const upperArmParts = [
      this._ellipsoid(0.056, 0.056, 0.056, 0, 0, 0, jacket),
      this._cylinder(0.30, 0.055, 0.046, 0, 0, -0.15, jacket),
      this._ellipsoid(0.045, 0.045, 0.045, 0, 0, -0.30, jacketDark),
    ];
    this._createLimb('upperArmL', upperArmParts);
    this._createLimb('upperArmR', upperArmParts);

    // 4. FOREARMS & HANDS (pivot at elbow z = 0 -> fingertips at z = -0.34 m)
    const forearmParts = [
      this._cylinder(0.25, 0.045, 0.036, 0, 0, -0.125, jacket),
      this._cylinder(0.035, 0.038, 0.038, 0, 0, -0.245, jacketDark),
      // Wrist & sculpted hand
      this._ellipsoid(0.028, 0.042, 0.058, 0, 0.006, -0.295, skin),
    ];
    this._createLimb('forearmL', forearmParts);
    this._createLimb('forearmR', forearmParts);

    // 5. THIGHS (pivot at hip z = 0 -> knee at z = -0.43 m)
    const thighParts = [
      this._ellipsoid(0.082, 0.084, 0.082, 0, 0, 0, jeans),
      this._cylinder(0.43, 0.082, 0.062, 0, 0, -0.215, jeans),
      this._ellipsoid(0.061, 0.063, 0.061, 0, 0, -0.43, jeansLower),
    ];
    this._createLimb('thighL', thighParts);
    this._createLimb('thighR', thighParts);

    // 6. SHINS (pivot at knee z = 0 -> ankle at z = -0.43 m)
    const shinParts = [
      this._cylinder(0.41, 0.060, 0.044, 0, 0, -0.205, jeansLower),
      // Ankle / sock cuff
      this._cylinder(0.05, 0.042, 0.040, 0, 0, -0.415, '#334155'),
    ];
    this._createLimb('shinL', shinParts);
    this._createLimb('shinR', shinParts);

    // 7. FEET / SNEAKERS (separate limbs so giant players' feet can be hidden for smaller players!)
    const footParts = [
      // Sneaker upper + toe box facing +Y forward (pivoted at ankle z = 0 -> sole at -0.06 m)
      this._ellipsoid(0.052, 0.118, 0.042, 0, 0.046, -0.022, shoeUpper),
      // White athletic midsole (bottom reaches exactly -0.06 m below ankle => 0.00 m ground!)
      this._ellipsoid(0.054, 0.124, 0.018, 0, 0.048, -0.046, shoeSole),
    ];
    this._createLimb('footL', footParts);
    this._createLimb('footR', footParts);

    // 8. 3D SCULPTED FIREARMS (attached to right hand when equipped; +Y = barrel forward, +Z = up)
    const addWeapon = (id, instances) => {
      const safeOrigin = Cesium.Cartesian3.fromDegrees(0, 0, 0);
      const p = new Cesium.Primitive({
        geometryInstances: instances,
        appearance: new Cesium.PerInstanceColorAppearance({ translucent: false, closed: true }),
        modelMatrix: Cesium.Transforms.eastNorthUpToFixedFrame(safeOrigin),
        shadows: this.enableShadows ? Cesium.ShadowMode.ENABLED : Cesium.ShadowMode.DISABLED,
        allowPicking: false,
        asynchronous: false,
        show: false,
      });
      this.viewer.scene.primitives.add(p);
      this.weapons[id] = p;
      this.primitives.push(p);
    };

    // Pistol (9mm compact slide + grip)
    addWeapon('pistol', [
      box(0.036, 0.22, 0.044, 0, 0.08, 0.04, '#1f2937'),
      box(0.034, 0.055, 0.115, 0, -0.005, -0.02, '#111827'),
      box(0.022, 0.04, 0.022, 0, 0.19, 0.045, '#475569'),
    ]);

    // SMG (compact receiver + curved extended mag + folded stock + suppressor/barrel)
    addWeapon('smg', [
      box(0.050, 0.34, 0.072, 0, 0.10, 0.04, '#1e242c'),
      box(0.026, 0.14, 0.026, 0, 0.32, 0.045, '#334155'),
      box(0.034, 0.055, 0.12, 0, -0.01, -0.03, '#111827'),
      box(0.030, 0.048, 0.19, 0, 0.14, -0.07, '#0f172a'),
      box(0.038, 0.18, 0.035, 0, -0.14, 0.035, '#2b333d'),
    ]);

    // Semi-Automatic Rifle (long barrel + upper receiver + rail/optic + stock + mag)
    addWeapon('rifle', [
      box(0.052, 0.44, 0.078, 0, 0.16, 0.04, '#272c33'),
      box(0.024, 0.34, 0.024, 0, 0.52, 0.05, '#3b424c'),
      box(0.046, 0.26, 0.055, 0, 0.34, 0.038, '#3f362c'),
      box(0.042, 0.28, 0.092, 0, -0.18, 0.02, '#4a3728'),
      box(0.034, 0.055, 0.12, 0, -0.01, -0.03, '#18181b'),
      box(0.034, 0.068, 0.15, 0, 0.16, -0.055, '#1e242c'),
      box(0.034, 0.14, 0.036, 0, 0.12, 0.105, '#111827'),
    ]);

    // Pump-Action Shotgun (heavy wood stock + matte receiver + twin barrel/tube + wood pump)
    addWeapon('shotgun', [
      box(0.054, 0.30, 0.076, 0, 0.10, 0.04, '#22262c'),
      box(0.028, 0.52, 0.028, 0, 0.48, 0.062, '#374151'),
      box(0.024, 0.42, 0.024, 0, 0.43, 0.028, '#1f2937'),
      box(0.056, 0.22, 0.054, 0, 0.38, 0.022, '#6b4226'),
      box(0.048, 0.34, 0.105, 0, -0.20, 0.00, '#6b4226'),
    ]);

    // Bright yellow-orange 3D muzzle flash burst
    const flashOrigin = Cesium.Cartesian3.fromDegrees(0, 0, 0);
    this.muzzlePrim = new Cesium.Primitive({
      geometryInstances: [
        this._ellipsoid(0.055, 0.16, 0.055, 0, 0.08, 0, '#fef08a'),
        this._ellipsoid(0.11, 0.05, 0.04, 0, 0.03, 0, '#fb923c'),
        this._ellipsoid(0.04, 0.05, 0.11, 0, 0.03, 0, '#fb923c'),
      ],
      appearance: new Cesium.PerInstanceColorAppearance({ translucent: false, closed: true }),
      modelMatrix: Cesium.Transforms.eastNorthUpToFixedFrame(flashOrigin),
      shadows: Cesium.ShadowMode.DISABLED,
      allowPicking: false,
      asynchronous: false,
      show: false,
    });
    this.viewer.scene.primitives.add(this.muzzlePrim);
    this.primitives.push(this.muzzlePrim);
  }

  setWeapon(weaponId) {
    const id = weaponId || 'fists';
    if (this.equippedWeapon === id) return;
    this.equippedWeapon = id;
    this._syncLimbVisibility();
  }

  setVisible(visible) {
    this.visible = Boolean(visible);
    this._syncLimbVisibility();
  }

  /**
   * In 1st-person view, keep torso, arms, legs & sneakers visible so you can see
   * your entire body when looking down, while hiding only the head to avoid clipping!
   */
  setFirstPersonMode(isFirstPerson) {
    this.firstPersonMode = Boolean(isFirstPerson);
    this._syncLimbVisibility();
  }

  /**
   * Hide big players' feet (and optionally lower shins when colossal & overhead)
   * for smaller players so giants aren't visually stomping on them!
   */
  setHideFeet(hideFeet, hideShins = false) {
    const hf = Boolean(hideFeet);
    const hs = Boolean(hideShins);
    if (this.hideFeet === hf && this.hideShins === hs) return;
    this.hideFeet = hf;
    this.hideShins = hs;
    this._syncLimbVisibility();
  }

  _syncLimbVisibility() {
    for (const [name, p] of Object.entries(this.limbs)) {
      if (!p) continue;
      if (name === 'fpvGoggles' || name === 'fpvController') {
        p.show = this.visible && this.showFpvGear && !(this.firstPersonMode && name === 'fpvGoggles');
      } else if (name === 'carriedDrone') {
        p.show = this.visible && this.showCarriedDrone;
      } else if (name === 'faceFeatures') {
        // Hide sculpted nose & sunglasses whenever a Google profile photo is active (or in 1P) so nothing pokes out!
        p.show = this.visible && !this.firstPersonMode && !this.hasFacePhoto;
      } else if (this.firstPersonMode && name === 'head') {
        p.show = false;
      } else if (this.hideFeet && (name === 'footL' || name === 'footR')) {
        p.show = false;
      } else if (this.hideShins && (name === 'shinL' || name === 'shinR')) {
        p.show = false;
      } else {
        p.show = this.visible;
      }
    }
    for (const [id, p] of Object.entries(this.weapons)) {
      if (p) p.show = this.visible && !this.showFpvGear && !this.showCarriedDrone && this.equippedWeapon === id;
    }
    if (this.muzzlePrim && (!this.visible || this.equippedWeapon === 'fists' || this.showFpvGear)) {
      this.muzzlePrim.show = false;
    }
    if (this.facePhotoPrim) {
      this.facePhotoPrim.show = this.visible && this.hasFacePhoto && !this.firstPersonMode;
    }
  }

  /**
   * Mount the player's Google profile picture cleanly onto the front of their 3D avatar's face!
   */
  setFacePhoto(url) {
    const clean = typeof url === 'string' ? url.trim() : '';
    if (clean === this.facePhotoUrl && Boolean(clean) === this.hasFacePhoto) return;
    this.facePhotoUrl = clean;

    if (!clean) {
      this.hasFacePhoto = false;
      if (this.facePhotoPrim) this.facePhotoPrim.show = false;
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (this.facePhotoUrl !== clean) return;
      try {
        const size = 256;
        const c = document.createElement('canvas');
        c.width = size;
        c.height = size;
        const ctx = c.getContext('2d');
        ctx.clearRect(0, 0, size, size);

        ctx.save();
        ctx.beginPath();
        ctx.arc(size * 0.5, size * 0.5, size * 0.47, 0, Math.PI * 2);
        ctx.closePath();
        ctx.clip();
        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) * 0.5;
        const sy = (img.height - minSide) * 0.5;
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
        ctx.restore();

        ctx.strokeStyle = 'rgba(223, 178, 148, 0.80)';
        ctx.lineWidth = 8;
        ctx.beginPath();
        ctx.arc(size * 0.5, size * 0.5, size * 0.46, 0, Math.PI * 2);
        ctx.stroke();

        this._mountFacePhotoCanvas(c);
      } catch {
        this._mountFacePhotoCanvas(clean);
      }
    };
    img.onerror = () => {};
    img.src = clean;
  }

  _mountFacePhotoCanvas(imageSource) {
    if (this.facePhotoPrim && !this.facePhotoPrim.isDestroyed()) {
      this.viewer.scene.primitives.remove(this.facePhotoPrim);
      const idx = this.primitives.indexOf(this.facePhotoPrim);
      if (idx >= 0) this.primitives.splice(idx, 1);
      this.facePhotoPrim = null;
    }

    // Front-of-head vertical quad facing +Y forward cleanly in front of the smooth cranium (zero poking features!)
    const hw = 0.076;
    const hh = 0.080;
    const fy = 0.112;
    const fz = 0.178;
    const positions = new Float64Array([
      -hw, fy, fz - hh,
       hw, fy, fz - hh,
       hw, fy, fz + hh,
      -hw, fy, fz + hh,
    ]);
    const normals = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
    const sts = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
    const indices = new Uint16Array([0, 1, 2, 0, 2, 3]);

    const geom = new Cesium.Geometry({
      attributes: {
        position: new Cesium.GeometryAttribute({
          componentDatatype: Cesium.ComponentDatatype.DOUBLE,
          componentsPerAttribute: 3,
          values: positions,
        }),
        normal: new Cesium.GeometryAttribute({
          componentDatatype: Cesium.ComponentDatatype.FLOAT,
          componentsPerAttribute: 3,
          values: normals,
        }),
        st: new Cesium.GeometryAttribute({
          componentDatatype: Cesium.ComponentDatatype.FLOAT,
          componentsPerAttribute: 2,
          values: sts,
        }),
      },
      indices,
      primitiveType: Cesium.PrimitiveType.TRIANGLES,
      boundingSphere: Cesium.BoundingSphere.fromVertices(positions),
    });

    const mat = Cesium.Material.fromType('Image', {
      image: imageSource,
      repeat: new Cesium.Cartesian2(1, 1),
    });

    const safeOrigin = Cesium.Cartesian3.fromDegrees(0, 0, 0);
    this.facePhotoPrim = this.viewer.scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({ geometry: geom }),
        appearance: new Cesium.MaterialAppearance({
          material: mat,
          flat: true,
          translucent: true,
          faceForward: false,
        }),
        modelMatrix: this.limbs.head
          ? Cesium.Matrix4.clone(this.limbs.head.modelMatrix)
          : Cesium.Transforms.eastNorthUpToFixedFrame(safeOrigin),
        shadows: Cesium.ShadowMode.DISABLED,
        allowPicking: false,
        asynchronous: false,
        show: this.visible && !this.firstPersonMode,
      })
    );
    this.primitives.push(this.facePhotoPrim);
    this.hasFacePhoto = true;
    this._syncLimbVisibility();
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
    this.limbs = {};
    this.visible = false;
  }

  /**
   * Transform a limb from human-local space (pivot [px,py,pz], pitch around +X, yaw around +Z)
   * directly into the player's pole-safe ECEF world frame.
   */
  _setLimbTransform(name, worldFrame, px, py, pz, pitchX = 0, yawZ = 0, rollY = 0, scale = 1.0) {
    const p = this.limbs[name];
    if (!p) return;

    // Build local limb rotation (Yaw Z * Pitch X * Roll Y)
    let rot = Cesium.Matrix3.fromRotationX(pitchX);
    if (yawZ !== 0) {
      rot = Cesium.Matrix3.multiply(Cesium.Matrix3.fromRotationZ(yawZ), rot, new Cesium.Matrix3());
    }
    if (rollY !== 0) {
      rot = Cesium.Matrix3.multiply(rot, Cesium.Matrix3.fromRotationY(rollY), new Cesium.Matrix3());
    }

    // Apply uniform scale to rotation columns
    const m = this._scratchLocal;
    m[0]  = rot[0] * scale; m[1]  = rot[1] * scale; m[2]  = rot[2] * scale; m[3]  = 0;
    m[4]  = rot[3] * scale; m[5]  = rot[4] * scale; m[6]  = rot[5] * scale; m[7]  = 0;
    m[8]  = rot[6] * scale; m[9]  = rot[7] * scale; m[10] = rot[8] * scale; m[11] = 0;
    m[12] = px * scale;     m[13] = py * scale;     m[14] = pz * scale;     m[15] = 1;

    Cesium.Matrix4.multiply(worldFrame, m, p.modelMatrix);
    if (name === 'head') {
      if (this.limbs.faceFeatures) {
        Cesium.Matrix4.clone(p.modelMatrix, this.limbs.faceFeatures.modelMatrix);
      }
      if (this.facePhotoPrim && this.hasFacePhoto) {
        Cesium.Matrix4.clone(p.modelMatrix, this.facePhotoPrim.modelMatrix);
      }
    }
  }

  /**
   * Update realistic human avatar kinematics, scale, and smooth walking/running/idle/vault/swim/combat animation.
   * @param {object|null} vaultPose  - Optional { u: 0..1 } when performing a ledge pull-up / vault
   * @param {object|null} swimPose   - Optional { blend: 0..1, phase, moveBlend: 0..1, sprintBlend: 0..1 }
   * @param {object|null} combatPose - Optional { type: 'jabL'|'crossR'|'kick'|'block'|'hit'|'ko', u: 0..1 }
   */
  update(lonRad, latRad, feetHeight, forwardEcef, upEcef, walkPhase, speedRatio, crouchAmount, scale = 1.0, vaultPose = null, swimPose = null, combatPose = null, specialPose = null) {
    if (!this.visible) return;

    const s = Math.max(1.0, scale);
    this._idleTime += 0.016;

    Cesium.Cartesian3.fromRadians(lonRad, latRad, feetHeight, undefined, this._scratchOrigin);
    Cesium.Cartesian3.normalize(upEcef, this._scratchUp);

    const dotFU = Cesium.Cartesian3.dot(forwardEcef, this._scratchUp);
    this._scratchFwd.x = forwardEcef.x - this._scratchUp.x * dotFU;
    this._scratchFwd.y = forwardEcef.y - this._scratchUp.y * dotFU;
    this._scratchFwd.z = forwardEcef.z - this._scratchUp.z * dotFU;
    Cesium.Cartesian3.normalize(this._scratchFwd, this._scratchFwd);

    // right = forward x up -> right-handed basis [X=R, Y=F, Z=U] (det = +1, pole-safe!)
    Cesium.Cartesian3.cross(this._scratchFwd, this._scratchUp, this._scratchRight);
    Cesium.Cartesian3.normalize(this._scratchRight, this._scratchRight);

    const R = this._scratchRight;
    const F = this._scratchFwd;
    const U = this._scratchUp;
    const O = this._scratchOrigin;

    const wf = this._scratchWorld;
    wf[0]  = R.x; wf[1]  = R.y; wf[2]  = R.z; wf[3]  = 0;
    wf[4]  = F.x; wf[5]  = F.y; wf[6]  = F.z; wf[7]  = 0;
    wf[8]  = U.x; wf[9]  = U.y; wf[10] = U.z; wf[11] = 0;
    wf[12] = O.x; wf[13] = O.y; wf[14] = O.z; wf[15] = 1;

    // ── Special Cinematic Poses (Backpack Take-Off/Open, Drone Take-Out & Set-Down, FPV Pilot!) ──
    if (specialPose && specialPose.type) {
      this._applySpecialPose(wf, specialPose, s);
      return;
    }

    // Clear special gear visibility during normal movement
    if (this.showFpvGear || this.showCarriedDrone) {
      this.showFpvGear = false;
      this.showCarriedDrone = false;
      this._syncLimbVisibility();
    }

    // ── Smooth Parkour Ledge Vault / Pull-Up Animation ──
    if (vaultPose && Number.isFinite(vaultPose.u)) {
      this._applyVaultPose(wf, Cesium.Math.clamp(vaultPose.u, 0, 1), s);
      return;
    }

    // Blend smoothly between Idle (0), Walk (1), and Run (1.5+)
    const moveBlend = Math.min(speedRatio, 1.0);
    const runBlend = Math.max(0, Math.min(1, (speedRatio - 1.0) * 1.4));

    // Natural subtle breathing when standing still
    const breath = Math.sin(this._idleTime * 2.1) * 0.008 * (1 - moveBlend);
    const strideBounce = Math.abs(Math.cos(walkPhase)) * (0.025 + 0.03 * runBlend) * moveBlend;

    // Exact 2-bone analytical leg kinematics for crouching so feet STAY 100% PLANTED ON THE GROUND (never sink!)
    const legAmp = (0.48 + 0.34 * runBlend) * moveBlend * (1 - 0.35 * crouchAmount);
    const crouchHipFlex = crouchAmount * 1.12;   // Thighs angle forward cleanly (~64°)
    const crouchKneeFlex = crouchAmount * 2.15;  // Shins angle back cleanly (~59°)
    const baseThighL = Math.sin(walkPhase) * legAmp + crouchHipFlex;
    const baseThighR = -Math.sin(walkPhase) * legAmp + crouchHipFlex;

    const kneeSwingL = Math.max(0, Math.cos(walkPhase)) * (0.58 + 0.45 * runBlend) * moveBlend * (1 - 0.5 * crouchAmount);
    const kneeSwingR = Math.max(0, -Math.cos(walkPhase)) * (0.58 + 0.45 * runBlend) * moveBlend * (1 - 0.5 * crouchAmount);
    let thighPitchL = baseThighL;
    let thighPitchR = baseThighR;
    let shinPitchL = thighPitchL - (kneeSwingL + crouchKneeFlex);
    let shinPitchR = thighPitchR - (kneeSwingR + crouchKneeFlex);

    // Compute exact hip height above ground from exact cosine leg reach so soles sit at Z = 0.000 m!
    const reachL = (Math.cos(thighPitchL) + Math.cos(shinPitchL)) * 0.43;
    const reachR = (Math.cos(thighPitchR) + Math.cos(shinPitchR)) * 0.43;
    const standLegH = Math.max(reachL, reachR);
    const exactCrouchPelvisZ = 0.06 + standLegH;
    // Blend seamlessly between standing stride pelvisZ (0.92) and exact crouch IK height!
    let pelvisZ = Cesium.Math.lerp(0.92, exactCrouchPelvisZ, crouchAmount) + strideBounce + breath;
    let torsoLean = -(0.04 * moveBlend + 0.14 * runBlend + 0.34 * crouchAmount);
    let torsoTwist = Math.sin(walkPhase) * (0.07 + 0.06 * runBlend) * moveBlend;
    let torsoRoll = 0;
    let headPitch = -0.02 * moveBlend + 0.18 * crouchAmount;

    const armAmp = (0.42 + 0.38 * runBlend) * moveBlend;
    let armPitchL = -Math.sin(walkPhase) * armAmp;
    let armPitchR = Math.sin(walkPhase) * armAmp;

    const baseElbowBend = 0.16 + 0.30 * moveBlend + 0.72 * runBlend;
    let forearmPitchL = armPitchL + baseElbowBend + Math.max(0, -Math.sin(walkPhase)) * 0.28 * moveBlend;
    let forearmPitchR = armPitchR + baseElbowBend + Math.max(0, Math.sin(walkPhase)) * 0.28 * moveBlend;
    let armRollL = 0.08;
    let armRollR = -0.08;

    // ── Seamless Land <-> Swimming Animation Blend (Treading / Breaststroke / Freestyle Crawl) ──
    const sbRaw = swimPose && Number.isFinite(swimPose.blend) ? Cesium.Math.clamp(swimPose.blend, 0, 1) : 0;
    if (sbRaw > 0.004) {
      const sb = sbRaw * sbRaw * (3 - 2 * sbRaw); // Smooth ease for land <-> swim transition
      const lerp = Cesium.Math.lerp;
      const ph = swimPose.phase || 0;
      const sm = Cesium.Math.clamp(swimPose.moveBlend || 0, 0, 1);
      const sp = Cesium.Math.clamp(swimPose.sprintBlend || 0, 0, 1);

      // 1. Treading water (idle float with rhythmic sculling & bicycle kick)
      const trPelvisZ = 0.88 + Math.sin(ph * 1.3) * 0.03;
      const trTorsoLean = -0.18;
      const trHeadPitch = 0.14;
      const trArmL = 0.72 + Math.sin(ph) * 0.28;
      const trArmR = 0.72 - Math.sin(ph) * 0.28;
      const trForeL = trArmL + 0.74;
      const trForeR = trArmR + 0.74;
      const trRollL = 0.56 + Math.cos(ph) * 0.26;
      const trRollR = -(0.56 - Math.cos(ph) * 0.26);
      const trThighL = 0.36 + Math.sin(ph * 1.45) * 0.34;
      const trThighR = 0.36 - Math.sin(ph * 1.45) * 0.34;
      const trShinL = trThighL - 0.90;
      const trShinR = trThighR - 0.90;

      // 2. Breaststroke (normal forward swim: narrow reach forward -> wide backward sweep + frog kick)
      const sBr = Math.sin(ph);
      const cBr = Math.cos(ph);
      const brPelvisZ = 1.38 + sBr * 0.035;
      const brTorsoLean = -1.24 + sBr * 0.08;
      const brHeadPitch = 1.02 - sBr * 0.06;
      const brArm = 0.98 + 0.72 * cBr;
      const brFore = brArm + 0.35 + 0.45 * Math.max(0, sBr);
      const brRoll = 0.22 + 0.88 * Math.max(0, sBr);
      const brThigh = -1.04 + 0.56 * Math.max(0, -cBr);
      const brShin = brThigh - (0.20 + 0.96 * Math.max(0, -cBr));

      // 3. Freestyle front crawl (sprint FORWARD swim: overhand reach forward -> pull DOWN & BACK underwater!)
      // NOTE: Decreasing pitchX (-ph) rotates hand UP -> FORWARD (+Y) -> DOWN (-Z) -> BACK (-Y) = true forward crawl!
      const frPelvisZ = 1.43 + Math.sin(ph * 2.0) * 0.025;
      const frTorsoLean = -1.36;
      const frTorsoRoll = -Math.sin(ph) * 0.22;
      const frHeadPitch = 1.12;
      const frArmL = -ph;
      const frArmR = -ph + Math.PI;
      const frForeL = frArmL + 0.26 + Math.max(0, -Math.cos(frArmL)) * 0.62;
      const frForeR = frArmR + 0.26 + Math.max(0, -Math.cos(frArmR)) * 0.62;
      const frThighL = -1.32 + Math.sin(ph * 3.0) * 0.26;
      const frThighR = -1.32 - Math.sin(ph * 3.0) * 0.26;
      const frShinL = frThighL - (0.14 + Math.max(0, Math.cos(ph * 3.0)) * 0.22);
      const frShinR = frThighR - (0.14 + Math.max(0, -Math.cos(ph * 3.0)) * 0.22);

      // Blend Breaststroke -> Freestyle by sprintBlend
      const activePelvisZ = lerp(brPelvisZ, frPelvisZ, sp);
      const activeTorsoLean = lerp(brTorsoLean, frTorsoLean, sp);
      const activeTorsoRoll = lerp(0, frTorsoRoll, sp);
      const activeHeadPitch = lerp(brHeadPitch, frHeadPitch, sp);
      const activeArmL = lerp(brArm, frArmL, sp);
      const activeArmR = lerp(brArm, frArmR, sp);
      const activeForeL = lerp(brFore, frForeL, sp);
      const activeForeR = lerp(brFore, frForeR, sp);
      const activeRollL = lerp(brRoll, 0.22, sp);
      const activeRollR = lerp(-brRoll, -0.22, sp);
      const activeThighL = lerp(brThigh, frThighL, sp);
      const activeThighR = lerp(brThigh, frThighR, sp);
      const activeShinL = lerp(brShin, frShinL, sp);
      const activeShinR = lerp(brShin, frShinR, sp);

      // Blend Treading -> Active Stroke by swim moveBlend
      const swPelvisZ = lerp(trPelvisZ, activePelvisZ, sm);
      const swTorsoLean = lerp(trTorsoLean, activeTorsoLean, sm);
      const swTorsoRoll = lerp(0, activeTorsoRoll, sm);
      const swHeadPitch = lerp(trHeadPitch, activeHeadPitch, sm);
      const swArmL = lerp(trArmL, activeArmL, sm);
      const swArmR = lerp(trArmR, activeArmR, sm);
      const swForeL = lerp(trForeL, activeForeL, sm);
      const swForeR = lerp(trForeR, activeForeR, sm);
      const swRollL = lerp(trRollL, activeRollL, sm);
      const swRollR = lerp(trRollR, activeRollR, sm);
      const swThighL = lerp(trThighL, activeThighL, sm);
      const swThighR = lerp(trThighR, activeThighR, sm);
      const swShinL = lerp(trShinL, activeShinL, sm);
      const swShinR = lerp(trShinR, activeShinR, sm);

      // Final smooth transition blend from Walk/Stand -> Swim!
      pelvisZ = lerp(pelvisZ, swPelvisZ, sb);
      torsoLean = lerp(torsoLean, swTorsoLean, sb);
      torsoTwist = lerp(torsoTwist, 0, sb);
      torsoRoll = lerp(0, swTorsoRoll, sb);
      headPitch = lerp(headPitch, swHeadPitch, sb);
      thighPitchL = lerp(thighPitchL, swThighL, sb);
      thighPitchR = lerp(thighPitchR, swThighR, sb);
      shinPitchL = lerp(shinPitchL, swShinL, sb);
      shinPitchR = lerp(shinPitchR, swShinR, sb);
      armPitchL = lerp(armPitchL, swArmL, sb);
      armPitchR = lerp(armPitchR, swArmR, sb);
      forearmPitchL = lerp(forearmPitchL, swForeL, sb);
      forearmPitchR = lerp(forearmPitchR, swForeR, sb);
      armRollL = lerp(armRollL, swRollL, sb);
      armRollR = lerp(armRollR, swRollR, sb);
    }

    // Sync equipped weapon visibility
    const activeWep = (combatPose && combatPose.weaponId) ? combatPose.weaponId : this.equippedWeapon;
    if (activeWep !== this.equippedWeapon) {
      this.setWeapon(activeWep);
    }
    const aimPitch = (combatPose && Number.isFinite(combatPose.aimPitch)) ? combatPose.aimPitch : 0;
    const recoilKick = (combatPose && Number.isFinite(combatPose.recoil)) ? combatPose.recoil : 0;
    const isFlash = Boolean(combatPose && combatPose.muzzleFlash);

    // ── Equipped Firearm Aiming & Recoil Stance (when holding pistol, smg, rifle, or shotgun) ──
    const holdingGun = activeWep && activeWep !== 'fists' && sbRaw < 0.35 && (!combatPose || (combatPose.type !== 'ko' && combatPose.type !== 'hit'));
    if (holdingGun) {
      const isTwoHand = activeWep !== 'pistol';
      const aimX = Cesium.Math.clamp(1.48 + aimPitch * 0.85 + recoilKick * 0.34, 0.55, 2.35);
      torsoTwist = isTwoHand ? -0.22 : -0.10;
      armPitchR = aimX;
      forearmPitchR = aimX + 0.05 + recoilKick * 0.14;
      armRollR = -0.06;
      if (isTwoHand) {
        // Left hand supports the barrel/foregrip cleanly
        armPitchL = aimX - 0.18;
        forearmPitchL = aimX + 0.12;
        armRollL = -0.34;
      } else {
        // One-handed pistol stance: left arm stays naturally relaxed at side/chest
        armPitchL = 0.22;
        forearmPitchL = 0.72;
        armRollL = 0.08;
      }
    }

    let armYawL = 0;
    let armYawR = 0;
    let forearmYawL = 0;
    let forearmYawR = 0;

    // ── Physics-Based Combat Animations (Explosive Boxing Right Hook, Left Hook, Push-Kick, Guard, Hit, KO) ──
    if (combatPose && combatPose.type && sbRaw < 0.35) {
      const cu = Cesium.Math.clamp(combatPose.u ?? 0.5, 0, 1);
      const snap = Math.sin(cu * Math.PI);
      const lerp = Cesium.Math.lerp;
      const smooth = (t) => {
        const c = Math.max(0, Math.min(1, t));
        return c * c * (3 - 2 * c);
      };

      if (combatPose.type === 'crossR') {
        // Authentic 3-Phase Boxing RIGHT HOOK:
        //   0.00..0.22: Coil torso right, flare right elbow out wide at shoulder height (~90° bend), left hand guards cheek
        //   0.22..0.56: Explosive counter-clockwise hip/torso whip + horizontal hook sweep across the jaw!
        //   0.56..1.00: Smooth follow-through & recovery back into stance
        if (cu < 0.22) {
          const w = smooth(cu / 0.22);
          pelvisZ -= 0.04 * w;
          torsoLean = lerp(torsoLean, -0.10, w);
          torsoTwist = lerp(torsoTwist, -0.48, w);
          torsoRoll = lerp(torsoRoll, 0.08, w);
          armPitchR = lerp(armPitchR, 1.38, w);
          armYawR = lerp(0, -1.25, w);
          armRollR = lerp(armRollR, -0.18, w);
          forearmPitchR = lerp(forearmPitchR, 1.48, w);
          forearmYawR = lerp(0, -0.12, w);
          // Left hand up guarding chin/cheek
          armPitchL = lerp(armPitchL, 0.62, w);
          forearmPitchL = lerp(forearmPitchL, 1.82, w);
          armYawL = lerp(0, -0.22, w);
        } else if (cu < 0.56) {
          const sHook = smooth((cu - 0.22) / 0.34);
          pelvisZ -= 0.04;
          torsoLean = lerp(-0.10, -0.18, sHook);
          torsoTwist = lerp(-0.48, 0.72, sHook);
          torsoRoll = lerp(0.08, -0.12, sHook);
          // Right upper arm whips horizontally from wide right (-1.25 rad) across front (+0.34 rad)!
          armPitchR = lerp(1.38, 1.50, sHook);
          armYawR = lerp(-1.25, 0.34, sHook);
          armRollR = lerp(-0.18, 0.14, sHook);
          // Forearm stays bent ~85° horizontally inward across the target's jaw!
          forearmPitchR = lerp(1.48, 1.54, sHook);
          forearmYawR = lerp(-0.12, 1.48, sHook);
          // Left guard stays tight by cheek
          armPitchL = 0.62;
          forearmPitchL = 1.82;
          armYawL = -0.22;
        } else {
          const r = smooth((cu - 0.56) / 0.44);
          pelvisZ -= 0.04 * (1 - r);
          torsoLean = lerp(-0.18, torsoLean, r);
          torsoTwist = lerp(0.72, torsoTwist, r);
          torsoRoll = lerp(-0.12, 0, r);
          armPitchR = lerp(1.50, armPitchR, r);
          armYawR = lerp(0.34, 0, r);
          armRollR = lerp(0.14, armRollR, r);
          forearmPitchR = lerp(1.54, forearmPitchR, r);
          forearmYawR = lerp(1.48, 0, r);
          armPitchL = lerp(0.62, armPitchL, r);
          forearmPitchL = lerp(1.82, forearmPitchL, r);
          armYawL = lerp(-0.22, 0, r);
        }
      } else if (combatPose.type === 'jabL') {
        // Snappy 3-Phase Boxing LEFT HOOK (mirrored horizontal whip, right hand guarding chin!)
        if (cu < 0.20) {
          const w = smooth(cu / 0.20);
          pelvisZ -= 0.03 * w;
          torsoLean = lerp(torsoLean, -0.09, w);
          torsoTwist = lerp(torsoTwist, 0.42, w);
          armPitchL = lerp(armPitchL, 1.36, w);
          armYawL = lerp(0, 1.15, w);
          forearmPitchL = lerp(forearmPitchL, 1.48, w);
          forearmYawL = lerp(0, 0.12, w);
          armPitchR = lerp(armPitchR, 0.62, w);
          forearmPitchR = lerp(forearmPitchR, 1.82, w);
          armYawR = lerp(0, 0.22, w);
        } else if (cu < 0.54) {
          const sHook = smooth((cu - 0.20) / 0.34);
          pelvisZ -= 0.03;
          torsoLean = lerp(-0.09, -0.16, sHook);
          torsoTwist = lerp(0.42, -0.66, sHook);
          armPitchL = lerp(1.36, 1.48, sHook);
          armYawL = lerp(1.15, -0.32, sHook);
          forearmPitchL = lerp(1.48, 1.54, sHook);
          forearmYawL = lerp(0.12, -1.42, sHook);
          armPitchR = 0.62;
          forearmPitchR = 1.82;
          armYawR = 0.22;
        } else {
          const r = smooth((cu - 0.54) / 0.46);
          pelvisZ -= 0.03 * (1 - r);
          torsoLean = lerp(-0.16, torsoLean, r);
          torsoTwist = lerp(-0.66, torsoTwist, r);
          armPitchL = lerp(1.48, armPitchL, r);
          armYawL = lerp(-0.32, 0, r);
          forearmPitchL = lerp(1.54, forearmPitchL, r);
          forearmYawL = lerp(-1.42, 0, r);
          armPitchR = lerp(0.62, armPitchR, r);
          forearmPitchR = lerp(1.82, forearmPitchR, r);
          armYawR = lerp(0.22, 0, r);
        }
      } else if (combatPose.type === 'kick') {
        // High-impulse front push-kick with dynamic back-lean & counter-balanced arms
        const kickArc = Math.sin(Math.pow(cu, 0.75) * Math.PI);
        torsoLean = lerp(torsoLean, 0.24, kickArc);
        torsoTwist = lerp(torsoTwist, -0.28, kickArc);
        thighPitchR = lerp(thighPitchR, 1.52, kickArc);
        shinPitchR = lerp(shinPitchR, 1.44, kickArc);
        thighPitchL = lerp(thighPitchL, -0.14, kickArc);
        shinPitchL = lerp(shinPitchL, -0.28, kickArc);
        armPitchL = lerp(armPitchL, 0.35, kickArc);
        forearmPitchL = lerp(forearmPitchL, 1.05, kickArc);
        armPitchR = lerp(armPitchR, -0.30, kickArc);
        forearmPitchR = lerp(forearmPitchR, 0.45, kickArc);
      } else if (combatPose.type === 'block') {
        // Tight defensive boxing guard (forearms compact in front of chest/chin)
        pelvisZ -= 0.08 * cu;
        torsoLean = lerp(torsoLean, -0.14, cu);
        armPitchL = lerp(armPitchL, 0.68, cu);
        armPitchR = lerp(armPitchR, 0.68, cu);
        forearmPitchL = lerp(forearmPitchL, 1.72, cu);
        forearmPitchR = lerp(forearmPitchR, 1.72, cu);
        armRollL = lerp(armRollL, -0.22, cu);
        armRollR = lerp(armRollR, 0.22, cu);
      } else if (combatPose.type === 'hit') {
        // Physical hit stagger recoil
        torsoLean = lerp(torsoLean, 0.36, snap);
        headPitch = lerp(headPitch, 0.42, snap);
        torsoRoll = lerp(torsoRoll, 0.18, snap);
        armPitchL = lerp(armPitchL, 0.35, snap);
        armPitchR = lerp(armPitchR, 0.35, snap);
        armRollL = lerp(armRollL, 0.55, snap);
        armRollR = lerp(armRollR, -0.55, snap);
      } else if (combatPose.type === 'ko') {
        // Dramatic knockdown collapse flat onto ground
        const f = Math.min(1, cu * 2.2);
        const fall = f * f * (3 - 2 * f);
        pelvisZ = lerp(0.92, 0.18, fall);
        torsoLean = lerp(0.0, 1.46, fall);
        torsoRoll = lerp(0.0, 0.18, fall);
        headPitch = lerp(0.0, 1.38, fall);
        thighPitchL = lerp(0.0, 1.42, fall);
        thighPitchR = lerp(0.0, 1.36, fall);
        shinPitchL = lerp(0.0, 1.28, fall);
        shinPitchR = lerp(0.0, 1.18, fall);
        armPitchL = lerp(0.0, 1.35, fall);
        armPitchR = lerp(0.0, 1.25, fall);
        forearmPitchL = lerp(0.2, 1.45, fall);
        forearmPitchR = lerp(0.2, 1.38, fall);
        armRollL = lerp(0.08, 0.65, fall);
        armRollR = lerp(-0.08, -0.55, fall);
      }
    }

    // 1. Torso & Attached Backpack on Back (during normal walk/run/swim/combat)
    this._setLimbTransform('torso', wf, 0, 0, pelvisZ, torsoLean, torsoTwist, torsoRoll, s);
    this._attachBackpackToTorso(wf, pelvisZ, torsoLean, torsoTwist, torsoRoll, s, 0);

    // 2. Head (attached to top of leaning torso at local offset +0.56 m along torso spine)
    const spineLen = 0.56;
    const headY = -Math.sin(torsoLean) * spineLen;
    const headZ = pelvisZ + Math.cos(torsoLean) * spineLen;
    this._setLimbTransform('head', wf, 0, headY, headZ, headPitch, -torsoTwist * 0.4, 0, s);

    // 3. Legs (Hips -> Thighs -> Knees -> Shins -> Ankles -> Feet/Sneakers)
    const hipX = 0.098;
    const thighLen = 0.43;
    const shinLen = 0.43;

    // Left Leg (keep foot flat on ground during crouch & stance instead of tilting sneaker into terrain!)
    this._setLimbTransform('thighL', wf, -hipX, 0, pelvisZ, thighPitchL, 0, 0, s);
    const kneeLY = Math.sin(thighPitchL) * thighLen;
    const kneeLZ = pelvisZ - Math.cos(thighPitchL) * thighLen;
    this._setLimbTransform('shinL', wf, -hipX, kneeLY, kneeLZ, shinPitchL, 0, 0, s);
    const ankleLY = kneeLY + Math.sin(shinPitchL) * shinLen;
    const ankleLZ = Math.max(0.055, kneeLZ - Math.cos(shinPitchL) * shinLen);
    const footPitchL = sbRaw > 0.2 ? shinPitchL : shinPitchL * (1 - crouchAmount) * 0.35;
    this._setLimbTransform('footL', wf, -hipX, ankleLY, ankleLZ, footPitchL, 0, 0, s);

    // Right Leg
    this._setLimbTransform('thighR', wf, hipX, 0, pelvisZ, thighPitchR, 0, 0, s);
    const kneeRY = Math.sin(thighPitchR) * thighLen;
    const kneeRZ = pelvisZ - Math.cos(thighPitchR) * thighLen;
    this._setLimbTransform('shinR', wf, hipX, kneeRY, kneeRZ, shinPitchR, 0, 0, s);
    const ankleRY = kneeRY + Math.sin(shinPitchR) * shinLen;
    const ankleRZ = Math.max(0.055, kneeRZ - Math.cos(shinPitchR) * shinLen);
    const footPitchR = sbRaw > 0.2 ? shinPitchR : shinPitchR * (1 - crouchAmount) * 0.35;
    this._setLimbTransform('footR', wf, hipX, ankleRY, ankleRZ, footPitchR, 0, 0, s);

    // 4. Arms (Shoulders -> Upper Arms -> Elbows -> Forearms+Hands)
    const shoulderOffsetZ = 0.47;
    const shoulderYBase = -Math.sin(torsoLean) * shoulderOffsetZ;
    const shoulderZ = pelvisZ + Math.cos(torsoLean) * shoulderOffsetZ;
    const shoulderX = 0.215;
    const upperArmLen = 0.30;
    const shTwistY = Math.sin(torsoTwist) * shoulderX;

    // Left Arm (supports full 3D yaw + pitch + roll for horizontal boxing hooks!)
    this._setLimbTransform('upperArmL', wf, -shoulderX, shoulderYBase - shTwistY, shoulderZ, armPitchL, armYawL, armRollL, s);
    const elbowLX = -shoulderX - Math.sin(armYawL) * Math.sin(armPitchL) * upperArmLen - Math.sin(armRollL) * 0.14;
    const elbowLY = (shoulderYBase - shTwistY) + Math.cos(armYawL) * Math.sin(armPitchL) * upperArmLen;
    const elbowLZ = shoulderZ - Math.cos(armPitchL) * upperArmLen;
    this._setLimbTransform('forearmL', wf, elbowLX - 0.015, elbowLY, elbowLZ, forearmPitchL, forearmYawL, armRollL * 0.45, s);

    // Right Arm (supports full 3D yaw + pitch + roll for explosive Right Hook!)
    this._setLimbTransform('upperArmR', wf, shoulderX, shoulderYBase + shTwistY, shoulderZ, armPitchR, armYawR, armRollR, s);
    const elbowRX = shoulderX - Math.sin(armYawR) * Math.sin(armPitchR) * upperArmLen - Math.sin(armRollR) * 0.14;
    const elbowRY = (shoulderYBase + shTwistY) + Math.cos(armYawR) * Math.sin(armPitchR) * upperArmLen;
    const elbowRZ = shoulderZ - Math.cos(armPitchR) * upperArmLen;
    const forearmRX = elbowRX + 0.015;
    this._setLimbTransform('forearmR', wf, forearmRX, elbowRY, elbowRZ, forearmPitchR, forearmYawR, armRollR * 0.45, s);

    // 5. Attached 3D Weapon & Muzzle Flash in Right Hand
    if (this.equippedWeapon !== 'fists' && this.weapons[this.equippedWeapon]) {
      const wepPrim = this.weapons[this.equippedWeapon];
      const foreLen = 0.28;
      const handX = forearmRX;
      const handY = elbowRY + Math.sin(forearmPitchR) * foreLen - recoilKick * 0.06;
      const handZ = elbowRZ - Math.cos(forearmPitchR) * foreLen;
      const gunPitch = Cesium.Math.clamp(aimPitch + recoilKick * 0.28, -1.1, 1.1);

      const gRot = Cesium.Matrix3.fromRotationX(gunPitch);
      const gm = this._scratchLocal;
      gm[0]  = gRot[0] * s; gm[1]  = gRot[1] * s; gm[2]  = gRot[2] * s; gm[3]  = 0;
      gm[4]  = gRot[3] * s; gm[5]  = gRot[4] * s; gm[6]  = gRot[5] * s; gm[7]  = 0;
      gm[8]  = gRot[6] * s; gm[9]  = gRot[7] * s; gm[10] = gRot[8] * s; gm[11] = 0;
      gm[12] = handX * s;   gm[13] = handY * s;   gm[14] = handZ * s;   gm[15] = 1;
      Cesium.Matrix4.multiply(wf, gm, wepPrim.modelMatrix);

      if (this.muzzlePrim) {
        this.muzzlePrim.show = this.visible && isFlash;
        if (isFlash) {
          const barrelLen = this.equippedWeapon === 'pistol' ? 0.24 : this.equippedWeapon === 'smg' ? 0.42 : 0.74;
          const mY = handY + Math.cos(gunPitch) * barrelLen;
          const mZ = handZ + 0.05 + Math.sin(gunPitch) * barrelLen;
          gm[12] = handX * s;
          gm[13] = mY * s;
          gm[14] = mZ * s;
          Cesium.Matrix4.multiply(wf, gm, this.muzzlePrim.modelMatrix);
        }
      }
    } else if (this.muzzlePrim) {
      this.muzzlePrim.show = false;
    }
  }

  /**
   * 3-phase articulated parkour ledge pull-up / vault pose:
   *  - 0.00..0.28: Hop & reach overhead with both hands to grab the ledge edge
   *  - 0.28..0.72: Strong pull-up, lean chest over edge, press hands down, drive knee up
   *  - 0.72..1.00: Push off ledge & stand up cleanly into ready stance
   */
  _applyVaultPose(wf, u, s) {
    const smoothstep = (t) => {
      const c = Math.max(0, Math.min(1, t));
      return c * c * (3 - 2 * c);
    };
    const lerp = Cesium.Math.lerp;

    let pelvisZ = 0.92;
    let torsoLean = 0;
    let torsoTwist = 0;
    let armPitchL = 0;
    let armPitchR = 0;
    let forearmPitchL = 0.16;
    let forearmPitchR = 0.16;
    let armFlare = 0.12;
    let thighPitchL = 0;
    let thighPitchR = 0;
    let shinPitchL = 0;
    let shinPitchR = 0;

    if (u < 0.28) {
      // Phase 1: Hop & reach overhead to grab ledge with both hands
      const k = smoothstep(u / 0.28);
      pelvisZ = lerp(0.92, 0.88, k);
      torsoLean = lerp(0.0, -0.10, k);
      armPitchL = lerp(0.2, 2.55, k);
      armPitchR = lerp(0.2, 2.60, k);
      forearmPitchL = lerp(0.35, 2.15, k);
      forearmPitchR = lerp(0.35, 2.20, k);
      armFlare = lerp(0.08, 0.22, k);
      thighPitchL = lerp(0.0, 0.35, k);
      thighPitchR = lerp(0.0, 0.65, k);
      shinPitchL = lerp(0.0, -0.55, k);
      shinPitchR = lerp(0.0, -0.45, k);
    } else if (u < 0.72) {
      // Phase 2: Pull chest over the ledge, press hands down, drive right knee then left leg up
      const k = smoothstep((u - 0.28) / 0.44);
      const midArc = Math.sin(k * Math.PI);
      pelvisZ = lerp(0.88, 0.68, k) - midArc * 0.06;
      torsoLean = lerp(-0.10, -0.56, k);
      torsoTwist = midArc * 0.14;

      // Arms pull down from overhead grab -> chest pull -> press down on ledge surface
      armPitchL = lerp(2.55, 0.10, k);
      armPitchR = lerp(2.60, 0.05, k);
      forearmPitchL = lerp(2.15, 0.52, k) + midArc * 0.35;
      forearmPitchR = lerp(2.20, 0.48, k) + midArc * 0.35;
      armFlare = 0.22 + midArc * 0.14;

      // Staggered parkour mantle: right leg steps up high first, left leg swings behind
      thighPitchR = lerp(0.65, 1.32, Math.min(1, k * 1.35));
      shinPitchR = lerp(-0.45, -0.18, k);
      thighPitchL = lerp(0.35, -0.25, Math.min(1, k * 1.6)) + Math.max(0, (k - 0.5) * 2) * 1.15;
      shinPitchL = thighPitchL - lerp(0.90, 1.15, k);
    } else {
      // Phase 3: Push off ledge and straighten cleanly onto both feet
      const k = smoothstep((u - 0.72) / 0.28);
      pelvisZ = lerp(0.68, 0.92, k);
      torsoLean = lerp(-0.56, 0.0, k);
      torsoTwist = lerp(0.06, 0.0, k);

      armPitchL = lerp(0.10, 0.0, k);
      armPitchR = lerp(0.05, 0.0, k);
      forearmPitchL = lerp(0.52, 0.16, k);
      forearmPitchR = lerp(0.48, 0.16, k);
      armFlare = lerp(0.22, 0.08, k);

      thighPitchR = lerp(1.32, 0.0, k);
      shinPitchR = lerp(-0.18, 0.0, k);
      thighPitchL = lerp(0.90, 0.0, k);
      shinPitchL = lerp(-0.25, 0.0, k);
    }

    // 1. Torso & Head
    this._setLimbTransform('torso', wf, 0, 0, pelvisZ, torsoLean, torsoTwist, 0, s);
    this._attachBackpackToTorso(wf, pelvisZ, torsoLean, torsoTwist, 0, s, 0);
    const spineLen = 0.56;
    const headY = -Math.sin(torsoLean) * spineLen;
    const headZ = pelvisZ + Math.cos(torsoLean) * spineLen;
    this._setLimbTransform('head', wf, 0, headY, headZ, -torsoLean * 0.45, -torsoTwist * 0.5, 0, s);

    // 2. Legs
    const hipX = 0.098;
    const thighLen = 0.43;
    const shinLen = 0.43;
    this._setLimbTransform('thighL', wf, -hipX, 0, pelvisZ, thighPitchL, 0, 0, s);
    const vKneeLY = Math.sin(thighPitchL) * thighLen;
    const vKneeLZ = pelvisZ - Math.cos(thighPitchL) * thighLen;
    this._setLimbTransform('shinL', wf, -hipX, vKneeLY, vKneeLZ, shinPitchL, 0, 0, s);
    this._setLimbTransform('footL', wf, -hipX, vKneeLY + Math.sin(shinPitchL) * shinLen, vKneeLZ - Math.cos(shinPitchL) * shinLen, shinPitchL, 0, 0, s);

    this._setLimbTransform('thighR', wf, hipX, 0, pelvisZ, thighPitchR, 0, 0, s);
    const vKneeRY = Math.sin(thighPitchR) * thighLen;
    const vKneeRZ = pelvisZ - Math.cos(thighPitchR) * thighLen;
    this._setLimbTransform('shinR', wf, hipX, vKneeRY, vKneeRZ, shinPitchR, 0, 0, s);
    this._setLimbTransform('footR', wf, hipX, vKneeRY + Math.sin(shinPitchR) * shinLen, vKneeRZ - Math.cos(shinPitchR) * shinLen, shinPitchR, 0, 0, s);

    // 3. Arms
    const shoulderOffsetZ = 0.47;
    const shoulderYBase = -Math.sin(torsoLean) * shoulderOffsetZ;
    const shoulderZ = pelvisZ + Math.cos(torsoLean) * shoulderOffsetZ;
    const shoulderX = 0.215;
    const upperArmLen = 0.30;
    const shTwistY = Math.sin(torsoTwist) * shoulderX;

    this._setLimbTransform('upperArmL', wf, -shoulderX, shoulderYBase - shTwistY, shoulderZ, armPitchL, 0, armFlare, s);
    const elbowLY = (shoulderYBase - shTwistY) + Math.sin(armPitchL) * upperArmLen;
    const elbowLZ = shoulderZ - Math.cos(armPitchL) * upperArmLen;
    this._setLimbTransform('forearmL', wf, -shoulderX - 0.03, elbowLY, elbowLZ, forearmPitchL, 0, armFlare * 0.5, s);

    this._setLimbTransform('upperArmR', wf, shoulderX, shoulderYBase + shTwistY, shoulderZ, armPitchR, 0, -armFlare, s);
    const elbowRY = (shoulderYBase + shTwistY) + Math.sin(armPitchR) * upperArmLen;
    const elbowRZ = shoulderZ - Math.cos(armPitchR) * upperArmLen;
    this._setLimbTransform('forearmR', wf, shoulderX + 0.03, elbowRY, elbowRZ, forearmPitchR, 0, -armFlare * 0.5, s);
  }

  /**
   * Position the articulated backpack & closed top lid neatly on the avatar's back following torso lean/twist!
   */
  _attachBackpackToTorso(wf, pelvisZ, torsoLean, torsoTwist, torsoRoll, s, lidOpenRad = 0) {
    const bpLocalY = -0.175;
    const bpLocalZ = 0.31;
    const cosL = Math.cos(torsoLean);
    const sinL = Math.sin(torsoLean);
    const py = bpLocalY * cosL - bpLocalZ * sinL;
    const pz = pelvisZ + bpLocalY * sinL + bpLocalZ * cosL;
    const px = -Math.sin(torsoTwist) * bpLocalY;
    this._setBackpackAndLid(wf, px, py, pz, torsoLean, torsoTwist, torsoRoll, lidOpenRad, s);
  }

  /**
   * Position the 3D backpack body AND its independently hinged top flap lid (swings open 0 -> 2.3 rad!).
   */
  _setBackpackAndLid(wf, px, py, pz, pitchX, yawZ, rollY, lidOpenRad, s) {
    this._setLimbTransform('backpack', wf, px, py, pz, pitchX, yawZ, rollY, s);

    // Compute exact world-space hinge point on rear-top edge of backpack (local 0, +0.075, +0.165)
    let rot = Cesium.Matrix3.fromRotationX(pitchX);
    if (yawZ !== 0) rot = Cesium.Matrix3.multiply(Cesium.Matrix3.fromRotationZ(yawZ), rot, new Cesium.Matrix3());
    if (rollY !== 0) rot = Cesium.Matrix3.multiply(rot, Cesium.Matrix3.fromRotationY(rollY), new Cesium.Matrix3());

    const hingeLocal = Cesium.Matrix3.multiplyByVector(
      rot,
      new Cesium.Cartesian3(0, 0.075, 0.165),
      new Cesium.Cartesian3()
    );
    const lidRot = Cesium.Matrix3.multiply(rot, Cesium.Matrix3.fromRotationX(-lidOpenRad), new Cesium.Matrix3());
    const m = this._scratchLocal;
    m[0]  = lidRot[0] * s; m[1]  = lidRot[1] * s; m[2]  = lidRot[2] * s; m[3]  = 0;
    m[4]  = lidRot[3] * s; m[5]  = lidRot[4] * s; m[6]  = lidRot[5] * s; m[7]  = 0;
    m[8]  = lidRot[6] * s; m[9]  = lidRot[7] * s; m[10] = lidRot[8] * s; m[11] = 0;
    m[12] = (px + hingeLocal.x) * s;
    m[13] = (py + hingeLocal.y) * s;
    m[14] = (pz + hingeLocal.z) * s;
    m[15] = 1;
    if (this.limbs.backpackLid) {
      Cesium.Matrix4.multiply(wf, m, this.limbs.backpackLid.modelMatrix);
    }
  }

  /**
   * Cinematic 3D Articulated Poses for:
   *   1. 'backpack_open' / 'backpack_close' — Reach back, swing backpack off shoulder into hands, unzip flap wide open!
   *   2. 'drone_deploy' — Lift 3D FPV quadcopter out of open backpack, crouch & set down on ground, put on FPV Goggles & Radio!
   *   3. 'fpv_pilot' — Standing fully visible pilot wearing FPV Goggles and holding dual-stick FPV Radio Controller!
   */
  _applySpecialPose(wf, sp, s) {
    const lerp = Cesium.Math.lerp;
    const smooth = (t) => {
      const c = Math.max(0, Math.min(1, t));
      return c * c * (3 - 2 * c);
    };

    const wantGoggles = sp.type === 'fpv_pilot' || (sp.type === 'drone_deploy' && sp.u >= 0.72);
    const wantDrone = sp.type === 'drone_deploy';
    if (this.showFpvGear !== wantGoggles || this.showCarriedDrone !== wantDrone) {
      this.showFpvGear = wantGoggles;
      this.showCarriedDrone = wantDrone;
      this._syncLimbVisibility();
    }

    const breath = Math.sin(this._idleTime * 2.1) * 0.007;
    let pelvisZ = 0.92 + breath;
    let torsoLean = 0;
    let torsoTwist = 0;
    let headPitch = 0;
    let headYaw = 0;
    let thighPitchL = 0, thighPitchR = 0;
    let shinPitchL = 0, shinPitchR = 0;
    let armPitchL = 0.12, armPitchR = 0.12;
    let armYawL = 0, armYawR = 0;
    let armRollL = 0.08, armRollR = -0.08;
    let forearmPitchL = 0.30, forearmPitchR = 0.30;
    let forearmYawL = 0, forearmYawR = 0;

    // Backpack transform (default worn on back)
    let bpAttached = true;
    let bpX = 0, bpY = -0.175, bpZ = 1.23;
    let bpPitch = 0, bpYaw = 0, bpRoll = 0, lidOpen = 0;

    // Carried 3D drone transform
    let drX = 0, drY = 0.42, drZ = 1.18, drPitch = 0, drYaw = 0;

    if (sp.type === 'backpack_open' || sp.type === 'backpack_close') {
      const uRaw = Cesium.Math.clamp(sp.u ?? 0, 0, 1);
      const u = sp.type === 'backpack_close' ? 1 - uRaw : uRaw;
      bpAttached = false;

      if (u < 0.40) {
        // Phase 1: Reach back right hand onto strap, slip backpack off shoulders & swing around right side!
        const k = smooth(u / 0.40);
        const arc = Math.sin(k * Math.PI);
        torsoLean = lerp(0, -0.12, k);
        torsoTwist = -0.34 * arc;
        headPitch = lerp(0, -0.22, k);
        armPitchR = lerp(0.15, 0.78, k) - 0.55 * arc;
        armYawR = -0.45 * arc;
        forearmPitchR = lerp(0.35, 1.55, k);
        armPitchL = lerp(0.15, 0.72, k);
        forearmPitchL = lerp(0.35, 1.48, k);
        armRollL = lerp(0.08, -0.20, k);
        armRollR = lerp(-0.08, 0.20, k);

        // Smooth curved swing of backpack from back (0, -0.18, 1.23) around right hip -> front chest (0, 0.40, 1.18)
        bpX = arc * 0.34;
        bpY = lerp(-0.175, 0.40, k);
        bpZ = lerp(1.23, 1.18, k) - arc * 0.08;
        bpYaw = lerp(0, Math.PI, k); // Rotates so front/top of backpack faces player cleanly!
        bpPitch = lerp(0, 0.42, k);
        lidOpen = 0;
      } else if (u < 0.78) {
        // Phase 2: Hold backpack steady with left hand; right hand sweeps across zipper & flips lid wide open!
        const k = smooth((u - 0.40) / 0.38);
        const zipSweep = Math.sin(k * Math.PI);
        torsoLean = -0.14;
        headPitch = lerp(-0.22, -0.42, k);
        armPitchL = 0.75;
        forearmPitchL = 1.54;
        armRollL = -0.26;
        // Right hand traces zipper arc across top of bag -> flips flap up!
        armPitchR = 0.85 + zipSweep * 0.35;
        armYawR = lerp(-0.25, 0.38, k);
        forearmPitchR = 1.62 + zipSweep * 0.25;
        armRollR = 0.22;

        bpX = 0;
        bpY = lerp(0.40, 0.38, k);
        bpZ = lerp(1.18, 1.24, k);
        bpYaw = Math.PI;
        bpPitch = lerp(0.42, 0.58, k);
        lidOpen = lerp(0, 2.25, k); // Lid swings 129° wide open!
      } else {
        // Phase 3: Bring wide-open backpack smoothly closer to view contents inside!
        const k = smooth((u - 0.78) / 0.22);
        torsoLean = -0.16;
        headPitch = -0.46;
        armPitchL = lerp(0.75, 0.88, k);
        forearmPitchL = lerp(1.54, 1.68, k);
        armRollL = -0.28;
        armPitchR = lerp(0.85, 0.88, k);
        forearmPitchR = lerp(1.62, 1.68, k);
        armRollR = 0.28;

        bpX = 0;
        bpY = lerp(0.38, 0.34, k);
        bpZ = lerp(1.24, 1.32, k);
        bpYaw = Math.PI;
        bpPitch = lerp(0.58, 0.76, k);
        lidOpen = 2.25;
      }
    } else if (sp.type === 'drone_deploy') {
      const u = Cesium.Math.clamp(sp.u ?? 0, 0, 1);

      if (u < 0.34) {
        // Sub-phase A: Both hands reach into the open 3D backpack & lift the 3D FPV quadcopter straight out
        // starting from its EXACT 3D physics resting position inside the bag!
        const k = smooth(u / 0.34);
        const startDr = sp.startDroneLocal || { x: 0, y: 0.42, z: 1.22, pitch: -0.25, yaw: 0.25 };
        bpAttached = false;
        torsoLean = -0.15;
        headPitch = lerp(-0.42, -0.22, k);
        armPitchL = lerp(0.88, 1.05, k);
        armPitchR = lerp(0.88, 1.05, k);
        forearmPitchL = lerp(1.65, 1.72, k);
        forearmPitchR = lerp(1.65, 1.72, k);
        armRollL = -0.24;
        armRollR = 0.24;

        bpX = 0; bpY = 0.40; bpZ = 1.22; bpYaw = Math.PI; bpPitch = 0.50; lidOpen = 2.2;
        // Drone lifts smoothly from its exact clicked 3D physics coordinates straight out of the pack!
        drX = lerp(startDr.x, 0, k);
        drY = lerp(startDr.y, 0.48, k);
        drZ = lerp(startDr.z, 1.44, k);
        drPitch = lerp(startDr.pitch || -0.25, 0.08, k);
        drYaw = lerp(startDr.yaw || 0.25, 0, k);
      } else if (u < 0.76) {
        // Sub-phase B: Backpack slings smoothly back onto shoulders while player crouches & sets drone gently on the ground!
        const k = smooth((u - 0.34) / 0.42);
        const bpK = smooth(Math.min(1, k * 1.6));
        const bpArc = Math.sin(bpK * Math.PI);
        bpAttached = false;
        bpX = bpArc * 0.30;
        bpY = lerp(0.36, -0.175, bpK);
        bpZ = lerp(1.18, pelvisZ + 0.31, bpK);
        bpYaw = lerp(Math.PI, 0, bpK);
        bpPitch = lerp(0.55, torsoLean, bpK);
        lidOpen = lerp(2.2, 0, bpK);

        // Deep smooth athletic kneel/crouch to set drone down 1.35 m ahead on the ground!
        pelvisZ = lerp(0.92, 0.54, k);
        torsoLean = lerp(-0.15, -0.68, k);
        headPitch = lerp(-0.22, -0.45, k);
        thighPitchL = lerp(0, 0.92, k);
        thighPitchR = lerp(0, 0.76, k);
        shinPitchL = thighPitchL - lerp(0, 1.65, k);
        shinPitchR = thighPitchR - lerp(0, 1.48, k);

        armPitchL = lerp(1.05, 0.78, k);
        armPitchR = lerp(1.05, 0.78, k);
        forearmPitchL = lerp(1.72, 0.92, k);
        forearmPitchR = lerp(1.72, 0.92, k);
        armRollL = -0.16;
        armRollR = 0.16;

        drX = 0;
        drY = lerp(0.46, 1.35, k);
        drZ = lerp(1.42, 0.06, k * k);
        drPitch = lerp(0.08, 0, k);
        drYaw = 0;
      } else {
        // Sub-phase C: Stand smoothly back up, flip FPV goggles down over eyes & grip FPV controller!
        const k = smooth((u - 0.76) / 0.24);
        bpAttached = true;
        pelvisZ = lerp(0.54, 0.92, k);
        torsoLean = lerp(-0.68, -0.04, k);
        headPitch = lerp(-0.45, -0.14, k);
        thighPitchL = lerp(0.92, 0, k);
        thighPitchR = lerp(0.76, 0, k);
        shinPitchL = thighPitchL - lerp(1.65, 0, k);
        shinPitchR = thighPitchR - lerp(1.48, 0, k);

        armPitchL = lerp(0.78, 0.42, k);
        armPitchR = lerp(0.78, 0.42, k);
        forearmPitchL = lerp(0.92, 1.42, k);
        forearmPitchR = lerp(0.92, 1.42, k);
        armRollL = lerp(-0.16, -0.26, k);
        armRollR = lerp(0.16, 0.26, k);

        // Drone rests solidly on the ground 1.35 m ahead, ready for camera dive & takeoff!
        drX = 0; drY = 1.35; drZ = 0.06; drPitch = 0; drYaw = 0;
      }
    } else if (sp.type === 'fpv_pilot') {
      // Standing fully visible pilot wearing FPV goggles & holding dual-stick FPV radio controller!
      const st = sp.sticks || { yaw: 0, pitch: 0, roll: 0, throttle: 0.22 };
      bpAttached = true;
      torsoLean = -0.04;
      torsoTwist = (st.yaw || 0) * 0.06;
      headPitch = -0.12 + (st.pitch || 0) * 0.08;
      headYaw = -(st.yaw || 0) * 0.10;

      // Natural two-handed FPV transmitter stance at lower chest / waist height
      armPitchL = 0.40 + ((st.throttle || 0.22) - 0.3) * 0.08;
      armPitchR = 0.40 + (st.pitch || 0) * 0.06;
      forearmPitchL = 1.42;
      forearmPitchR = 1.42;
      armRollL = -0.28;
      armRollR = 0.28;
    }

    // Apply all articulated body limbs
    this._setLimbTransform('torso', wf, 0, 0, pelvisZ, torsoLean, torsoTwist, 0, s);
    if (bpAttached) {
      this._attachBackpackToTorso(wf, pelvisZ, torsoLean, torsoTwist, 0, s, 0);
    } else {
      this._setBackpackAndLid(wf, bpX, bpY, bpZ, bpPitch, bpYaw, bpRoll, lidOpen, s);
    }

    const spineLen = 0.56;
    const headY = -Math.sin(torsoLean) * spineLen;
    const headZ = pelvisZ + Math.cos(torsoLean) * spineLen;
    this._setLimbTransform('head', wf, 0, headY, headZ, headPitch, headYaw - torsoTwist * 0.35, 0, s);

    if (this.showFpvGear) {
      // Mount FPV Goggles snugly onto the avatar's head!
      this._setLimbTransform('fpvGoggles', wf, 0, headY, headZ, headPitch, headYaw - torsoTwist * 0.35, 0, s);
      // Mount FPV Radio Controller squarely between both hands!
      const ctrlY = 0.34 - Math.sin(torsoLean) * 0.18;
      const ctrlZ = pelvisZ + 0.26;
      this._setLimbTransform('fpvController', wf, 0, ctrlY, ctrlZ, 0.22, torsoTwist * 0.5, 0, s);
    }

    if (this.showCarriedDrone) {
      this._setLimbTransform('carriedDrone', wf, drX, drY, drZ, drPitch, drYaw, 0, s);
    }

    // Legs
    const hipX = 0.098, thighLen = 0.43, shinLen = 0.43;
    this._setLimbTransform('thighL', wf, -hipX, 0, pelvisZ, thighPitchL, 0, 0, s);
    const kLY = Math.sin(thighPitchL) * thighLen;
    const kLZ = pelvisZ - Math.cos(thighPitchL) * thighLen;
    this._setLimbTransform('shinL', wf, -hipX, kLY, kLZ, shinPitchL, 0, 0, s);
    this._setLimbTransform('footL', wf, -hipX, kLY + Math.sin(shinPitchL) * shinLen, kLZ - Math.cos(shinPitchL) * shinLen, shinPitchL, 0, 0, s);

    this._setLimbTransform('thighR', wf, hipX, 0, pelvisZ, thighPitchR, 0, 0, s);
    const kRY = Math.sin(thighPitchR) * thighLen;
    const kRZ = pelvisZ - Math.cos(thighPitchR) * thighLen;
    this._setLimbTransform('shinR', wf, hipX, kRY, kRZ, shinPitchR, 0, 0, s);
    this._setLimbTransform('footR', wf, hipX, kRY + Math.sin(shinPitchR) * shinLen, kRZ - Math.cos(shinPitchR) * shinLen, shinPitchR, 0, 0, s);

    // Arms
    const shOffZ = 0.47;
    const shY = -Math.sin(torsoLean) * shOffZ;
    const shZ = pelvisZ + Math.cos(torsoLean) * shOffZ;
    const shX = 0.215, uLen = 0.30;
    const shTwY = Math.sin(torsoTwist) * shX;

    this._setLimbTransform('upperArmL', wf, -shX, shY - shTwY, shZ, armPitchL, armYawL, armRollL, s);
    const eLX = -shX - Math.sin(armYawL) * Math.sin(armPitchL) * uLen - Math.sin(armRollL) * 0.14;
    const eLY = (shY - shTwY) + Math.cos(armYawL) * Math.sin(armPitchL) * uLen;
    const eLZ = shZ - Math.cos(armPitchL) * uLen;
    this._setLimbTransform('forearmL', wf, eLX - 0.015, eLY, eLZ, forearmPitchL, forearmYawL, armRollL * 0.45, s);

    this._setLimbTransform('upperArmR', wf, shX, shY + shTwY, shZ, armPitchR, armYawR, armRollR, s);
    const eRX = shX - Math.sin(armYawR) * Math.sin(armPitchR) * uLen - Math.sin(armRollR) * 0.14;
    const eRY = (shY + shTwY) + Math.cos(armYawR) * Math.sin(armPitchR) * uLen;
    const eRZ = shZ - Math.cos(armPitchR) * uLen;
    this._setLimbTransform('forearmR', wf, eRX + 0.015, eRY, eRZ, forearmPitchR, forearmYawR, armRollR * 0.45, s);
  }
}
