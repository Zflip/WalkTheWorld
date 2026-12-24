/**
 * WalkTheWorld — Realistic 180 cm Animated 3D Human Avatar
 * Uses Three.js's rigged realistic human model (Soldier.glb) with separate
 * Idle, Walk, and Run skeletal animations, direct GPU modelMatrix updates,
 * soft sun shadows, and singularity-free ECEF orientation (pole-safe).
 */

const Cesium = window.Cesium;

// Official realistic rigged 3D human with Idle / Walk / Run animations (~1.73 m -> 1.80 m)
const AVATAR_MODEL_URLS = [
  'https://cdn.jsdelivr.net/gh/mrdoob/three.js@r170/examples/models/gltf/Soldier.glb',
  'https://raw.githubusercontent.com/mrdoob/three.js/r170/examples/models/gltf/Soldier.glb',
  'https://cdn.jsdelivr.net/gh/KhronosGroup/glTF-Sample-Assets@main/Models/CesiumMan/glTF-Binary/CesiumMan.glb',
];
const MODEL_BASE_SCALE = 1.80 / 1.73; // Exact 180 cm standing height

export class HumanAvatar {
  constructor(viewer) {
    this.viewer = viewer;
    this.visible = false;
    this.model = null;
    this.isReady = false;
    this.isSoldierModel = true;
    this.currentAnimName = '';
    this._activeAnim = null;
    this._animStartMs = performance.now();
    this._animSpeedMult = 1.0;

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
        });

        this.isSoldierModel = url.includes('Soldier.glb');
        this.model = this.viewer.scene.primitives.add(model);

        const onReady = () => {
          this.isReady = true;
          this.model.show = this.visible;
          try {
            this.model.activeAnimations.animateWhilePaused = true;
            this._playAnimation('Idle', 1.0);
          } catch {
            // Ignore if fallback model uses index-only animations
          }
        };

        if (model.ready) {
          onReady();
        } else {
          model.readyEvent.addEventListener(onReady);
        }
        return;
      } catch (err) {
        console.warn('Avatar model URL failed, trying fallback:', url, err);
      }
    }
  }

  _playAnimation(name, speedMult = 1.0) {
    if (!this.model || !this.isReady || this.model.isDestroyed()) return;
    this._animSpeedMult = speedMult;

    if (this.currentAnimName === name && this._activeAnim) return;

    this.currentAnimName = name;
    this._animStartMs = performance.now();

    try {
      this.model.activeAnimations.removeAll();
      const opts = {
        loop: Cesium.ModelAnimationLoop.REPEAT,
        animationTime: (duration) => {
          if (!duration || duration <= 0) return 0;
          const elapsedSec = ((performance.now() - this._animStartMs) / 1000) * this._animSpeedMult;
          return ((elapsedSec % duration) + duration) % duration;
        },
      };

      if (this.isSoldierModel) {
        opts.name = name; // 'Idle', 'Walk', or 'Run'
      } else {
        opts.index = 0;
      }

      this._activeAnim = this.model.activeAnimations.add(opts);
    } catch {
      // Fallback to index 0 if named clip is missing
      try {
        this._activeAnim = this.model.activeAnimations.add({
          index: 0,
          loop: Cesium.ModelAnimationLoop.REPEAT,
        });
      } catch {}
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
   * Update realistic human model transform, scale, and Idle/Walk/Run animation.
   * Uses a singularity-free ECEF orthonormal basis so walking over North/South Poles is smooth.
   */
  update(lonRad, latRad, feetHeight, forwardEcef, upEcef, walkPhase, speedRatio, crouchAmount, scale = 1.0) {
    if (!this.model || this.model.isDestroyed()) return;
    if (this.model.show !== this.visible) {
      this.model.show = this.visible;
    }
    if (!this.visible) return;

    const s = Math.max(1.0, scale) * MODEL_BASE_SCALE;
    const heightScale = s * (1.0 - crouchAmount * 0.28);

    // Switch cleanly between Idle, Walk, and Run skeletal clips
    if (this.isReady) {
      if (speedRatio > 1.25) {
        this._playAnimation('Run', 1.15);
      } else if (speedRatio > 0.08) {
        this._playAnimation('Walk', Math.max(0.7, Math.min(1.45, speedRatio * 1.1)));
      } else {
        this._playAnimation('Idle', 1.0);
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

    // right = forward x up
    Cesium.Cartesian3.cross(this._scratchFwd, this._scratchUp, this._scratchRight);
    Cesium.Cartesian3.normalize(this._scratchRight, this._scratchRight);

    const F = this._scratchFwd;
    const R = this._scratchRight;
    const U = this._scratchUp;
    const O = this._scratchOrigin;

    // Column-major 4x4 transform matrix:
    // Soldier.glb faces -Z in glTF Y-up -> +Y in Cesium Z-up, so mapping:
    //   Col 0 (+X model) = +R (right)
    //   Col 1 (+Y model) = +F (forward down the street!)
    //   Col 2 (+Z model) = +U (up)
    // Right-handed check: R x F = +U (det = +1)
    // Fallback CesiumMan.glb faces +Z in glTF Y-up -> -Y in Cesium Z-up -> use (-R, -F, +U)
    const dirSign = this.isSoldierModel ? 1 : -1;
    const m = this._scratchMatrix;
    m[0]  = dirSign * R.x * s;  m[1]  = dirSign * R.y * s;  m[2]  = dirSign * R.z * s;  m[3]  = 0;
    m[4]  = dirSign * F.x * s;  m[5]  = dirSign * F.y * s;  m[6]  = dirSign * F.z * s;  m[7]  = 0;
    m[8]  = U.x * heightScale;  m[9]  = U.y * heightScale;  m[10] = U.z * heightScale;  m[11] = 0;
    m[12] = O.x;                m[13] = O.y;                m[14] = O.z;                m[15] = 1;

    this.model.scale = 1.0;
    Cesium.Matrix4.clone(m, this.model.modelMatrix);
  }
}
