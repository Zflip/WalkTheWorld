/**
 * WalkTheWorld — Realistic 180 cm Animated 3D Human Avatar
 * Uses Cesium.Model (glTF) with GPU modelMatrix updates (zero entity-worker flicker),
 * stride-synced skeletal walk animation, real sun shadows, and pole-safe ECEF orientation.
 */

const Cesium = window.Cesium;

// Official Khronos glTF-Sample-Assets textured & rigged walking human (native height ~1.75 m -> 1.80 m)
const AVATAR_MODEL_URLS = [
  'https://cdn.jsdelivr.net/gh/KhronosGroup/glTF-Sample-Assets@main/Models/CesiumMan/glTF-Binary/CesiumMan.glb',
  'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/CesiumMan/glTF-Binary/CesiumMan.glb',
  'https://cdn.jsdelivr.net/gh/KhronosGroup/glTF-Sample-Models@master/2.0/CesiumMan/glTF-Binary/CesiumMan.glb',
  'https://cdn.jsdelivr.net/gh/mrdoob/three.js@r170/examples/models/gltf/Michelle.glb',
];
const MODEL_BASE_SCALE = 1.80 / 1.75; // Exact 180 cm standing height

export class HumanAvatar {
  constructor(viewer) {
    this.viewer = viewer;
    this.visible = false;
    this.model = null;
    this.isReady = false;
    this._animCycleFraction = 0.0; // 0..1 normalized walk cycle phase

    this._scratchOrigin = new Cesium.Cartesian3();
    this._scratchRight = new Cesium.Cartesian3();
    this._scratchFwd = new Cesium.Cartesian3();
    this._scratchUp = new Cesium.Cartesian3();
    this._scratchMatrix = new Cesium.Matrix4();

    this._loadModel();
  }

  async _loadModel() {
    const initialPos = Cesium.Cartesian3.fromDegrees(0, 0, 0);
    const initialMatrix = Cesium.Transforms.eastNorthUpToFixedFrame(initialPos);

    for (const url of AVATAR_MODEL_URLS) {
      try {
        const model = await Cesium.Model.fromGltfAsync({
          url,
          modelMatrix: initialMatrix,
          scale: MODEL_BASE_SCALE,
          shadows: Cesium.ShadowMode.ENABLED,
          show: this.visible,
          // Keep model crisp and brightly lit alongside Google Photorealistic 3D Tiles
          colorBlendMode: Cesium.ColorBlendMode.HIGHLIGHT,
        });

        this.model = this.viewer.scene.primitives.add(model);

        const attachAnim = () => {
          this.isReady = true;
          this.model.show = this.visible;
          try {
            this.model.activeAnimations.animateWhilePaused = true;
            this.model.activeAnimations.add({
              index: 0,
              loop: Cesium.ModelAnimationLoop.REPEAT,
              // Drive skeletal walk directly from the player's actual stride phase!
              animationTime: (duration) => {
                if (!duration || duration <= 0) return 0;
                return (this._animCycleFraction % 1) * duration;
              },
            });
          } catch {
            // Model loaded cleanly even if animation index differs
          }
        };

        if (model.ready) {
          attachAnim();
        } else {
          model.readyEvent.addEventListener(attachAnim);
        }
        return;
      } catch (err) {
        console.warn('Avatar model URL failed, trying fallback:', url, err);
      }
    }
  }

  setVisible(visible) {
    this.visible = Boolean(visible);
    if (this.model && !this.model.isDestroyed()) {
      this.model.show = this.visible;
    }
  }

  getExcludedObjects() {
    return this.model && !this.model.isDestroyed() ? [this.model] : [];
  }

  /**
   * Update realistic human model world transform, scale, & stride-synced walk animation.
   * Uses a singularity-free ECEF orthonormal basis so walking over North/South Poles is smooth.
   * @param {number} lonRad
   * @param {number} latRad
   * @param {number} feetHeight
   * @param {Cesium.Cartesian3} forwardEcef - Unit forward vector tangent to surface
   * @param {Cesium.Cartesian3} upEcef - Unit geodetic surface normal
   * @param {number} walkPhase - Stride phase (PI per step, 2*PI per full left+right cycle)
   * @param {number} speedRatio - 0 (idle) to 1+ (walking/running)
   * @param {number} crouchAmount - 0 (standing 180 cm) to 1 (crouching)
   * @param {number} scale - Player scale multiplier (1.0 = 180 cm)
   */
  update(lonRad, latRad, feetHeight, forwardEcef, upEcef, walkPhase, speedRatio, crouchAmount, scale = 1.0) {
    if (!this.model || this.model.isDestroyed()) return;
    if (this.model.show !== this.visible) {
      this.model.show = this.visible;
    }
    if (!this.visible) return;

    const s = Math.max(1.0, scale) * MODEL_BASE_SCALE;
    const heightScale = s * (1.0 - crouchAmount * 0.28);

    // Sync skeletal walk animation to real stride; ease to neutral standing pose when stopped
    if (speedRatio > 0.05) {
      const targetFrac = ((walkPhase / (Math.PI * 2)) % 1 + 1) % 1;
      this._animCycleFraction = targetFrac;
    } else {
      // Neutral upright standing stance in Cesium_Man walk cycle (~0.25 / 0.75 mid-pass)
      const nearestStand = this._animCycleFraction < 0.5 ? 0.25 : 0.75;
      this._animCycleFraction += (nearestStand - this._animCycleFraction) * 0.18;
    }

    Cesium.Cartesian3.fromRadians(lonRad, latRad, feetHeight, undefined, this._scratchOrigin);
    Cesium.Cartesian3.normalize(upEcef, this._scratchUp);

    // Ensure forward is strictly tangent to up
    const dotFU = Cesium.Cartesian3.dot(forwardEcef, this._scratchUp);
    this._scratchFwd.x = forwardEcef.x - this._scratchUp.x * dotFU;
    this._scratchFwd.y = forwardEcef.y - this._scratchUp.y * dotFU;
    this._scratchFwd.z = forwardEcef.z - this._scratchUp.z * dotFU;
    Cesium.Cartesian3.normalize(this._scratchFwd, this._scratchFwd);

    // right = forward x up -> left = -right; right-handed Cesium model basis [X=fwd, Y=left, Z=up]
    Cesium.Cartesian3.cross(this._scratchFwd, this._scratchUp, this._scratchRight);
    Cesium.Cartesian3.normalize(this._scratchRight, this._scratchRight);

    const F = this._scratchFwd;
    const R = this._scratchRight;
    const U = this._scratchUp;
    const O = this._scratchOrigin;

    // Column-major 4x4 transform matrix:
    // Col 0 (+X model forward) = F * s
    // Col 1 (+Y model left)    = -R * s
    // Col 2 (+Z model up)      = U * heightScale
    // Col 3 (translation)      = O (feet planted on ground)
    const m = this._scratchMatrix;
    m[0]  = F.x * s;           m[1]  = F.y * s;           m[2]  = F.z * s;           m[3]  = 0;
    m[4]  = -R.x * s;          m[5]  = -R.y * s;          m[6]  = -R.z * s;          m[7]  = 0;
    m[8]  = U.x * heightScale; m[9]  = U.y * heightScale; m[10] = U.z * heightScale; m[11] = 0;
    m[12] = O.x;               m[13] = O.y;               m[14] = O.z;               m[15] = 1;

    this.model.scale = 1.0; // Scale is already baked into modelMatrix columns for smooth crouch & giant scaling
    Cesium.Matrix4.clone(m, this.model.modelMatrix);
  }
}
