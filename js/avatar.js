/**
 * WalkTheWorld — True-to-Scale 180 cm Articulated 3D Human Avatar
 * Visible in 3rd-person mode so you can visually feel 180 cm scale against
 * real-world cars, doorways, sidewalks, and buildings.
 *
 * Exact anthropometric proportions summing to 1.80 m (180 cm):
 *  - Shoes/Feet:  0.00 m → 0.09 m
 *  - Legs:        0.09 m → 0.90 m (0.81 m)
 *  - Pelvis/Torso:0.90 m → 1.48 m (0.58 m)
 *  - Neck:        1.48 m → 1.56 m (0.08 m)
 *  - Head:        1.56 m → 1.80 m (0.24 m; eye line at 1.68 m)
 */

const Cesium = window.Cesium;

export class HumanAvatar {
  constructor(viewer) {
    this.viewer = viewer;
    this.visible = false;
    this.parts = {};
    this.baseDims = {};
    this.entities = [];
    this._lastScale = 1.0;

    this._scratchOrigin = new Cesium.Cartesian3();
    this._scratchRight = new Cesium.Cartesian3();
    this._scratchFwd = new Cesium.Cartesian3();
    this._scratchUp = new Cesium.Cartesian3();
    this._scratchRotFwd = new Cesium.Cartesian3();
    this._scratchRotUp = new Cesium.Cartesian3();
    this._scratchMat3 = new Cesium.Matrix3();

    this._buildAvatar();
    this.setVisible(false);
  }

  _addPart(key, dimensions, colorCss) {
    // Must use a valid WGS84 surface point — Cartesian3.ZERO (Earth's center)
    // produces an undefined cartographic and crashes Cesium's renderer.
    const safePos = Cesium.Cartesian3.fromDegrees(0, 0, 0);
    const safeOrientation = Cesium.Transforms.headingPitchRollQuaternion(
      safePos,
      new Cesium.HeadingPitchRoll(0, 0, 0)
    );

    const entity = this.viewer.entities.add({
      show: false,
      position: safePos,
      orientation: safeOrientation,
      box: {
        dimensions: new Cesium.Cartesian3(dimensions[0], dimensions[1], dimensions[2]),
        material: Cesium.Color.fromCssColorString(colorCss),
        shadows: Cesium.ShadowMode.ENABLED,
        outline: true,
        outlineColor: Cesium.Color.fromCssColorString('rgba(15, 23, 42, 0.45)'),
      },
    });
    this.parts[key] = entity;
    this.baseDims[key] = dimensions;
    this.entities.push(entity);
  }

  _buildAvatar() {
    // [width (X right), depth (Y forward), height (Z up)] in meters
    this._addPart('head', [0.18, 0.21, 0.24], '#f1c27d');
    this._addPart('visor', [0.16, 0.05, 0.05], '#0f172a'); // Eyes / sunglasses at 168 cm!
    this._addPart('neck', [0.10, 0.10, 0.08], '#e0ac69');
    this._addPart('torso', [0.42, 0.22, 0.58], '#2563eb');
    this._addPart('backpack', [0.30, 0.14, 0.40], '#1e293b');
    this._addPart('armL', [0.11, 0.11, 0.64], '#1d4ed8');
    this._addPart('armR', [0.11, 0.11, 0.64], '#1d4ed8');
    this._addPart('legL', [0.15, 0.16, 0.81], '#1e293b');
    this._addPart('legR', [0.15, 0.16, 0.81], '#1e293b');
    this._addPart('shoeL', [0.14, 0.28, 0.09], '#f8fafc');
    this._addPart('shoeR', [0.14, 0.28, 0.09], '#f8fafc');
  }

  setVisible(visible) {
    this.visible = visible;
    for (const e of this.entities) {
      e.show = visible;
    }
  }

  getExcludedObjects() {
    return this.entities;
  }

  /**
   * Update avatar world transform, scale, & walking/crouching animation.
   * Uses a singularity-free ECEF orthonormal basis (right, forward, up) so
   * walking directly over the North and South Poles never spins or glitches.
   * @param {number} lonRad
   * @param {number} latRad
   * @param {number} feetHeight
   * @param {Cesium.Cartesian3} forwardEcef - Unit forward vector tangent to surface
   * @param {Cesium.Cartesian3} upEcef - Unit geodetic surface normal
   * @param {number} walkPhase - Stride animation phase
   * @param {number} speedRatio - 0 (idle) to 1 (walking/sprinting)
   * @param {number} crouchAmount - 0 (standing) to 1 (crouching)
   * @param {number} scale - Player scale multiplier (1.0 = 180 cm)
   */
  update(lonRad, latRad, feetHeight, forwardEcef, upEcef, walkPhase, speedRatio, crouchAmount, scale = 1.0) {
    if (!this.visible) return;

    const s = Math.max(1.0, scale);
    if (Math.abs(s - this._lastScale) / s > 0.002) {
      this._lastScale = s;
      for (const key of Object.keys(this.parts)) {
        const d = this.baseDims[key];
        this.parts[key].box.dimensions = new Cesium.Cartesian3(d[0] * s, d[1] * s, d[2] * s);
      }
    }

    Cesium.Cartesian3.fromRadians(lonRad, latRad, feetHeight, undefined, this._scratchOrigin);
    Cesium.Cartesian3.normalize(upEcef, this._scratchUp);
    // Ensure forward is strictly tangent to up
    const dotFU = Cesium.Cartesian3.dot(forwardEcef, this._scratchUp);
    this._scratchFwd.x = forwardEcef.x - this._scratchUp.x * dotFU;
    this._scratchFwd.y = forwardEcef.y - this._scratchUp.y * dotFU;
    this._scratchFwd.z = forwardEcef.z - this._scratchUp.z * dotFU;
    Cesium.Cartesian3.normalize(this._scratchFwd, this._scratchFwd);
    // right = forward x up (right-handed basis: [right, forward, up])
    Cesium.Cartesian3.cross(this._scratchFwd, this._scratchUp, this._scratchRight);
    Cesium.Cartesian3.normalize(this._scratchRight, this._scratchRight);

    const R = this._scratchRight;
    const F = this._scratchFwd;
    const U = this._scratchUp;
    const O = this._scratchOrigin;

    // Place part at local (right, forward, up) in base meters * scale relative to feet
    const place = (key, right, forward, up, swingRad = 0) => {
      const r = right * s;
      const f = forward * s;
      const u = up * s;

      const worldPos = new Cesium.Cartesian3(
        O.x + R.x * r + F.x * f + U.x * u,
        O.y + R.y * r + F.y * f + U.y * u,
        O.z + R.z * r + F.z * f + U.z * u
      );

      // Rotate forward & up around right axis by swingRad for limb swing
      const c = Math.cos(swingRad);
      const sn = Math.sin(swingRad);
      const rf = this._scratchRotFwd;
      const ru = this._scratchRotUp;
      rf.x = F.x * c + U.x * sn;
      rf.y = F.y * c + U.y * sn;
      rf.z = F.z * c + U.z * sn;
      ru.x = U.x * c - F.x * sn;
      ru.y = U.y * c - F.y * sn;
      ru.z = U.z * c - F.z * sn;

      const m = this._scratchMat3;
      m[0] = R.x;  m[1] = R.y;  m[2] = R.z;
      m[3] = rf.x; m[4] = rf.y; m[5] = rf.z;
      m[6] = ru.x; m[7] = ru.y; m[8] = ru.z;

      const quat = Cesium.Quaternion.fromRotationMatrix(m);
      const entity = this.parts[key];
      entity.position = worldPos;
      entity.orientation = quat;
    };

    const swing = Math.sin(walkPhase) * Math.min(speedRatio, 1.2) * 0.45;
    const bounce = Math.abs(Math.cos(walkPhase)) * Math.min(speedRatio, 1) * 0.03;
    const crouchDrop = crouchAmount * 0.56;

    // Legs & Shoes (compress vertically slightly when crouching)
    const legSwingFwd = Math.sin(walkPhase) * Math.min(speedRatio, 1.2) * 0.16;
    const legLiftL = Math.max(0, Math.cos(walkPhase)) * Math.min(speedRatio, 1) * 0.05;
    const legLiftR = Math.max(0, -Math.cos(walkPhase)) * Math.min(speedRatio, 1) * 0.05;

    const legCenterZ = 0.495 - crouchDrop * 0.45;
    place('legL', -0.11, legSwingFwd, legCenterZ + legLiftL, -swing * 0.7);
    place('legR', 0.11, -legSwingFwd, legCenterZ + legLiftR, swing * 0.7);

    place('shoeL', -0.11, legSwingFwd + 0.04, 0.045 + legLiftL, 0);
    place('shoeR', 0.11, -legSwingFwd + 0.04, 0.045 + legLiftR, 0);

    // Torso & Backpack
    const torsoZ = 1.19 - crouchDrop + bounce;
    const torsoLean = crouchAmount * 0.18;
    place('torso', 0, 0, torsoZ, torsoLean);
    place('backpack', 0, -0.17, torsoZ + 0.03, torsoLean);

    // Arms (opposite swing to legs)
    const armZ = 1.14 - crouchDrop + bounce;
    place('armL', -0.28, -legSwingFwd * 0.8, armZ, swing * 0.85);
    place('armR', 0.28, legSwingFwd * 0.8, armZ, -swing * 0.85);

    // Neck & Head (top of head = 1.80 m when standing, visor = 1.68 m eye line!)
    const neckZ = 1.52 - crouchDrop + bounce;
    const headZ = 1.68 - crouchDrop + bounce;
    place('neck', 0, 0, neckZ, 0);
    place('head', 0, 0, headZ, 0);
    place('visor', 0, 0.105, headZ, 0);
  }
}
