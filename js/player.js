/**
 * WalkTheWorld — 180 cm First-Person & Third-Person Human Physics Controller
 * Manages WGS84 ENU movement, ground clamping on Google 3D Tiles, wall sliding,
 * realistic jump gravity, crouch, stride head-bob, step counter, and landing flow.
 */

import { HUMAN, SIZE_LIMITS, formatLength, formatSpeedKmh } from './config.js?v=35';

const Cesium = window.Cesium;

export class PlayerController {
  constructor(world, avatar) {
    this.world = world;
    this.avatar = avatar;
    this.viewer = world.viewer;

    // Geographic position (radians) & feet elevation (meters above WGS84 ellipsoid)
    this.lonRad = 0;
    this.latRad = 0;
    this.feetHeight = 0;
    this.targetGroundHeight = 0;
    this.hasGroundLock = false;

    // Look orientation (singularity-free 3D ECEF forward tangent vector + vertical pitch)
    this.forwardEcef = new Cesium.Cartesian3(0, 0, 1);
    this.pitchRad = 0;    // Radians, clamped [-80°, +80°]

    // Physics state
    this.verticalVelocity = 0;
    this.isGrounded = true;
    this.crouchAmount = 0;     // Smoothly interpolated 0..1
    this.walkPhase = 0;
    this.currentSpeedMs = 0;
    this.distanceWalked = 0;
    this.steps = 0;

    // Modes & Settings (default to 3rd-person view on join)
    this.viewMode = '3p';      // '1p' | '3p'
    this.flyMode = false;
    this.speedMultiplier = 1.0;
    this.headBobEnabled = true;

    this.avatar.setFirstPersonMode(false);
    this.avatar.setVisible(true);

    // Dynamic Player Size Scaling (1.0 = 180 cm, up to 833,333× = 1,500 km planetary giant)
    this.scale = 1.0;
    this.targetScale = 1.0;
    this.onScaleChange = null;

    // Streaming/Landing state (when teleporting to a new Google 3D location)
    this.landingState = null;
    this.postLandingRefineUntil = 0;
    this._teleportToken = 0;
    this.onStatusChange = null;

    // Frame throttling & reusable ECEF scratch vectors (zero per-frame GC churn)
    this._sampleFrameCounter = 0;
    this._walkSampleCounter = 0;
    this._originScratch = new Cesium.Cartesian3();
    this._upScratch = new Cesium.Cartesian3();
    this._rightScratch = new Cesium.Cartesian3();
    this._camPosScratch = new Cesium.Cartesian3();
    this._camDirScratch = new Cesium.Cartesian3();
    this._camUpScratch = new Cesium.Cartesian3();
    this._moveDirScratch = new Cesium.Cartesian3();
    this._rotAxisScratch = new Cesium.Cartesian3();
    this._quatScratch = new Cesium.Quaternion();
    this._rotMatScratch = new Cesium.Matrix3();
    this._nextOriginScratch = new Cesium.Cartesian3();
    this._nextUpScratch = new Cesium.Cartesian3();
    this._cartoScratch = new Cesium.Cartographic();
    this._viewDestOptions = {
      destination: this._camPosScratch,
      orientation: {
        direction: this._camDirScratch,
        up: this._camUpScratch,
      },
    };
  }

  /**
   * Compute orthonormal local surface basis { origin, up, forward, right } in ECEF.
   * Works identically at the Equator, Antimeridian, and directly on the North/South Poles.
   */
  _getSurfaceFrame() {
    const origin = Cesium.Cartesian3.fromRadians(
      this.lonRad,
      this.latRad,
      this.feetHeight,
      undefined,
      this._originScratch
    );
    const up = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(origin, this._upScratch);

    // Project forwardEcef onto the tangent plane perpendicular to up
    const dotFU = Cesium.Cartesian3.dot(this.forwardEcef, up);
    this.forwardEcef.x -= up.x * dotFU;
    this.forwardEcef.y -= up.y * dotFU;
    this.forwardEcef.z -= up.z * dotFU;

    if (Cesium.Cartesian3.magnitudeSquared(this.forwardEcef) < 1e-10) {
      // Fallback arbitrary tangent vector if ever degenerate
      const ref = Math.abs(up.z) < 0.9 ? Cesium.Cartesian3.UNIT_Z : Cesium.Cartesian3.UNIT_X;
      Cesium.Cartesian3.cross(ref, up, this.forwardEcef);
    }
    Cesium.Cartesian3.normalize(this.forwardEcef, this.forwardEcef);

    // right = forward x up (right-handed ECEF frame)
    const right = Cesium.Cartesian3.cross(this.forwardEcef, up, this._rightScratch);
    Cesium.Cartesian3.normalize(right, right);

    return { origin, up, forward: this.forwardEcef, right };
  }

  /**
   * Initialize forwardEcef from a compass heading (radians, 0 = North, +PI/2 = East).
   */
  _setForwardFromHeading(headingRad) {
    const origin = Cesium.Cartesian3.fromRadians(
      this.lonRad,
      this.latRad,
      this.feetHeight,
      undefined,
      this._originScratch
    );
    const up = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(origin, this._upScratch);

    // Local North tangent = project +Z onto tangent plane
    const north = new Cesium.Cartesian3(-up.x * up.z, -up.y * up.z, 1 - up.z * up.z);
    if (Cesium.Cartesian3.magnitudeSquared(north) < 1e-10) {
      // Exactly at North/South Pole: use prime meridian direction
      north.x = 1;
      north.y = 0;
      north.z = 0;
    }
    Cesium.Cartesian3.normalize(north, north);

    // Local East = north x up
    const east = Cesium.Cartesian3.cross(north, up, new Cesium.Cartesian3());
    Cesium.Cartesian3.normalize(east, east);

    const sinH = Math.sin(headingRad);
    const cosH = Math.cos(headingRad);
    this.forwardEcef.x = north.x * cosH + east.x * sinH;
    this.forwardEcef.y = north.y * cosH + east.y * sinH;
    this.forwardEcef.z = north.z * cosH + east.z * sinH;
    Cesium.Cartesian3.normalize(this.forwardEcef, this.forwardEcef);
  }

  /**
   * Teleport to a target lat/lon (degrees).
   * In Google 3D Maps mode, hovers above the street while highest-LOD 3D tiles stream in,
   * continuously tracks refining street height during descent, and keeps clamping for
   * several seconds after touchdown so you never end up underground as detail loads in.
   */
  teleport(latDeg, lonDeg, headingDeg = 0, approxHeight = 15, { preserveForward = false } = {}) {
    this._teleportToken++;
    const token = this._teleportToken;

    this.latRad = Cesium.Math.toRadians(Cesium.Math.clamp(latDeg, -89.9999, 89.9999));
    this.lonRad = Cesium.Math.toRadians(lonDeg);
    this.world.updateRealWorldSun(this.latRad, this.lonRad, this.scale, true);
    this.pitchRad = Cesium.Math.toRadians(-6);
    this.verticalVelocity = 0;
    this.crouchAmount = 0;
    this.flyMode = false;

    if (!preserveForward) {
      this._setForwardFromHeading(Cesium.Math.toRadians(headingDeg));
    } else {
      this._getSurfaceFrame();
    }

    // Reset to 180 cm human scale on explicit world teleport
    this.scale = 1.0;
    this.targetScale = 1.0;
    this.onScaleChange?.(this.getHeightMeters(), this.scale);

    if (this.world.mode === 'demo') {
      this.feetHeight = approxHeight;
      this.targetGroundHeight = approxHeight;
      this.isGrounded = true;
      this.hasGroundLock = true;
      this.landingState = null;
      this.postLandingRefineUntil = 0;
      this._emitStatus(null);
      this._applyCamera(0, 0);
      return;
    }

    // Start high enough to avoid spawning underground even in elevated cities
    const hoverHeight = Math.max(approxHeight + 140, 160);
    this.hasGroundLock = false;
    this.isGrounded = false;
    this.feetHeight = hoverHeight;
    this.targetGroundHeight = approxHeight;
    this.postLandingRefineUntil = 0;
    this.landingState = {
      token,
      startTime: performance.now(),
      approxHeight,
      phase: 'streaming', // 'streaming' | 'descending'
      bestSample: null,
      mostDetailedSample: null,
      mostDetailedDone: false,
      sampleTick: 0,
    };

    // Look down steeply while hovering so Cesium prioritizes high-LOD street tiles below us
    this.pitchRad = Cesium.Math.toRadians(-58);
    this._applyCamera(0, 0);
    this._emitStatus('Loading detailed Google 3D street level...', true);

    // Kick off async highest-detail height query in parallel
    const targetCarto = new Cesium.Cartographic(this.lonRad, this.latRad, 0);
    this.world.sampleMostDetailedHeight(targetCarto, this.avatar.getExcludedObjects()).then((h) => {
      if (this._teleportToken !== token || !this.landingState) return;
      this.landingState.mostDetailedDone = true;
      if (Number.isFinite(h)) {
        this.landingState.mostDetailedSample = h;
        this.landingState.bestSample = h;
        // Ensure hover altitude is safely above the real ground
        if (this.landingState.phase === 'streaming' && this.feetHeight < h + 60) {
          this.feetHeight = h + 100;
        }
      }
    });
  }

  /**
   * Immediately drop to whatever ground is currently loaded, or snap feet to highest-LOD mesh.
   */
  snapToGround() {
    const token = this._teleportToken;
    const carto = new Cesium.Cartographic(this.lonRad, this.latRad, 0);
    const sampled = this.world.sampleGroundHeight(
      carto,
      this.avatar.getExcludedObjects(),
      this.feetHeight
    );

    if (Number.isFinite(sampled)) {
      this.feetHeight = sampled;
      this.targetGroundHeight = sampled;
      this.verticalVelocity = 0;
      this.isGrounded = true;
      this.hasGroundLock = true;
      this.landingState = null;
      this.postLandingRefineUntil = performance.now() + 10000;
      this.pitchRad = Cesium.Math.clamp(this.pitchRad, Cesium.Math.toRadians(-35), Cesium.Math.toRadians(35));
      this._emitStatus(null);
    } else if (this.landingState) {
      const fallback = this.landingState.mostDetailedSample ?? this.landingState.bestSample ?? this.landingState.approxHeight;
      this.feetHeight = fallback;
      this.targetGroundHeight = fallback;
      this.verticalVelocity = 0;
      this.isGrounded = true;
      this.landingState = null;
      this.postLandingRefineUntil = performance.now() + 12000;
      this.pitchRad = Cesium.Math.toRadians(-4);
      this._emitStatus(null);
    }

    // Also asynchronously double-check against highest-LOD tiles so user never stays underground
    if (this.world.mode !== 'demo') {
      this.world.sampleMostDetailedHeight(carto, this.avatar.getExcludedObjects()).then((h) => {
        if (this._teleportToken !== token || this.flyMode) return;
        if (Number.isFinite(h)) {
          this.targetGroundHeight = h;
          this.hasGroundLock = true;
          if (h > this.feetHeight || Math.abs(h - this.feetHeight) > 1.5) {
            this.feetHeight = h;
            this.verticalVelocity = 0;
            this.isGrounded = true;
          }
        }
      });
    }

    return Number.isFinite(sampled);
  }

  setViewMode(mode) {
    this.viewMode = mode;
    this.avatar.setFirstPersonMode(mode === '1p');
    this.avatar.setVisible(true);
  }

  toggleViewMode() {
    this.setViewMode(this.viewMode === '1p' ? '3p' : '1p');
    return this.viewMode;
  }

  toggleFlyMode() {
    this.flyMode = !this.flyMode;
    this.verticalVelocity = 0;
    if (!this.flyMode) {
      this.snapToGround();
    }
    return this.flyMode;
  }

  getHeightMeters() {
    return HUMAN.TOTAL_HEIGHT * this.scale;
  }

  getTargetHeightMeters() {
    return HUMAN.TOTAL_HEIGHT * this.targetScale;
  }

  /**
   * Set desired player height in meters (from 1.8 m to 1,500,000 m).
   * Smoothly scales eye height, stride speed, jump height, step-over height,
   * and 3rd-person avatar size. Shrinking back toward human size automatically
   * triggers street-level ground refinement so you land cleanly on the pavement.
   */
  setTargetHeightMeters(heightMeters, { landIfShrinking = false } = {}) {
    const clamped = Cesium.Math.clamp(
      heightMeters,
      SIZE_LIMITS.MIN_HEIGHT_M,
      SIZE_LIMITS.MAX_HEIGHT_M
    );
    const prevTarget = this.targetScale;
    this.targetScale = clamped / HUMAN.TOTAL_HEIGHT;

    if (this.targetScale < prevTarget) {
      // Extend ground refinement window whenever shrinking down toward street level
      this.postLandingRefineUntil = performance.now() + 12000;
    }

    // If jumping dramatically from giant scale right back down to human street scale,
    // use our safe high-detail landing sequence at the current coordinates!
    if (
      landIfShrinking &&
      this.world.mode !== 'demo' &&
      this.scale > 25 &&
      this.targetScale <= 2.5
    ) {
      const latDeg = Cesium.Math.toDegrees(this.latRad);
      const lonDeg = Cesium.Math.toDegrees(this.lonRad);
      this.teleport(latDeg, lonDeg, 0, Math.max(0, this.feetHeight), { preserveForward: true });
      return;
    }

    this.onScaleChange?.(this.getTargetHeightMeters(), this.targetScale);
  }

  scaleBy(factor) {
    this.setTargetHeightMeters(this.getTargetHeightMeters() * factor);
  }

  resetToHumanSize() {
    this.setTargetHeightMeters(HUMAN.TOTAL_HEIGHT, { landIfShrinking: true });
    if (!this.landingState && !this.flyMode) {
      this.snapToGround();
    }
  }

  addLookDelta(deltaYawRad, deltaPitchRad) {
    // Rotate forwardEcef smoothly around the local surface normal (pole-safe!)
    const { forward, right } = this._getSurfaceFrame();
    const cosY = Math.cos(deltaYawRad);
    const sinY = Math.sin(deltaYawRad);
    const nx = forward.x * cosY + right.x * sinY;
    const ny = forward.y * cosY + right.y * sinY;
    const nz = forward.z * cosY + right.z * sinY;
    this.forwardEcef.x = nx;
    this.forwardEcef.y = ny;
    this.forwardEcef.z = nz;
    Cesium.Cartesian3.normalize(this.forwardEcef, this.forwardEcef);

    const maxUpPitch = Cesium.Math.toRadians(80);
    const maxDownPitch = this.viewMode === '1p' ? Cesium.Math.toRadians(89) : Cesium.Math.toRadians(80);
    this.pitchRad = Cesium.Math.clamp(this.pitchRad + deltaPitchRad, -maxDownPitch, maxUpPitch);
  }

  _emitStatus(text, showDropBtn = false) {
    if (typeof this.onStatusChange === 'function') {
      this.onStatusChange(text, showDropBtn);
    }
  }

  _stepLanding(dt) {
    const ls = this.landingState;
    if (!ls) return;

    const elapsed = (performance.now() - ls.startTime) / 1000;
    ls.sampleTick++;

    // Sample rendered tiles periodically (every 3 frames) to track refining street height
    if (ls.sampleTick % 3 === 1) {
      const carto = new Cesium.Cartographic(this.lonRad, this.latRad, 0);
      const sampled = this.world.sampleGroundHeight(carto, this.avatar.getExcludedObjects(), this.feetHeight);
      if (Number.isFinite(sampled)) {
        ls.bestSample = sampled;
        // If hovering below/too close to terrain in high-altitude cities, climb safely above it
        if (ls.phase === 'streaming' && this.feetHeight < sampled + 40) {
          this.feetHeight = sampled + 100;
        }
      }
    }

    const tilesReady = this.world.areTilesLoaded();

    if (ls.phase === 'streaming') {
      // Wait until detailed tiles actually load (minimum 1.2s so Cesium has queued street LODs)
      const hasHeight = ls.mostDetailedSample !== null || ls.bestSample !== null;
      const readyToDescend =
        (ls.mostDetailedDone && ls.mostDetailedSample !== null && (tilesReady || elapsed > 1.8)) ||
        (hasHeight && tilesReady && elapsed > 1.4) ||
        (hasHeight && elapsed > 4.2) ||
        elapsed > 7.5;

      if (readyToDescend) {
        ls.phase = 'descending';
        this._emitStatus('Landing at 180 cm eye level...', false);
      }
    }

    if (ls.phase === 'descending') {
      // Always prefer live refined tile sample as we descend closer to street level
      const groundH = ls.bestSample ?? ls.mostDetailedSample ?? ls.approxHeight;
      this.targetGroundHeight = groundH;

      // Never let feet dip below the latest sampled ground during descent
      if (this.feetHeight < groundH) {
        this.feetHeight = groundH;
      } else {
        this.feetHeight = Cesium.Math.lerp(this.feetHeight, groundH, Math.min(1, dt * 4.5));
      }

      // Smoothly level gaze as we approach street level
      const altAboveGround = this.feetHeight - groundH;
      if (altAboveGround < 18) {
        this.pitchRad = Cesium.Math.lerp(this.pitchRad, Cesium.Math.toRadians(-4), Math.min(1, dt * 4.5));
      }

      if (altAboveGround < 0.35) {
        this.feetHeight = groundH;
        this.targetGroundHeight = groundH;
        this.verticalVelocity = 0;
        this.isGrounded = true;
        this.hasGroundLock = true;
        this.landingState = null;
        this.pitchRad = Cesium.Math.toRadians(-4);
        // Keep refining ground lock for 12s after landing while final street-level LODs load
        this.postLandingRefineUntil = performance.now() + 12000;
        this._emitStatus(null);
      }
    }

    // Keep 3D human avatar aligned cleanly even during initial landing sequence
    const { up: landUp, forward: landFwd } = this._getSurfaceFrame();
    this.avatar.setFirstPersonMode(this.viewMode === '1p');
    this.avatar.setVisible(true);
    this.avatar.update(
      this.lonRad,
      this.latRad,
      this.feetHeight,
      landFwd,
      landUp,
      this.walkPhase,
      0,
      0,
      this.scale
    );

    this._applyCamera(0, 0);
  }

  /**
   * Main per-frame update.
   * @param {number} dt - Delta seconds
   * @param {object} input - { forward, right, sprint, crouch, jumpPressed, up, down }
   */
  update(dt, input) {
    const safeDt = Math.min(dt, 0.05);

    if (this.landingState) {
      this._stepLanding(safeDt);
      return;
    }

    // Smooth log-space player size interpolation (constant visual zoom feel from 180 cm to 1,500 km)
    if (Math.abs(this.scale - this.targetScale) / Math.max(this.scale, 1) > 0.001) {
      const logCur = Math.log(this.scale);
      const logTarget = Math.log(this.targetScale);
      const nextLog = Cesium.Math.lerp(logCur, logTarget, Math.min(1, safeDt * 9));
      this.scale = Math.exp(nextLog);
      if (Math.abs(nextLog - logTarget) < 0.004) {
        this.scale = this.targetScale;
      }
    }

    const s = this.scale;

    // Smooth crouch interpolation
    const targetCrouch = input.crouch && !this.flyMode ? 1.0 : 0.0;
    this.crouchAmount = Cesium.Math.lerp(this.crouchAmount, targetCrouch, Math.min(1, safeDt * 12));

    // Normalize movement vector (preserving analog joystick magnitude <= 1)
    let moveFwd = input.forward || 0;
    let moveRight = input.right || 0;
    const mag = Math.hypot(moveFwd, moveRight);
    if (mag > 1.0) {
      moveFwd /= mag;
      moveRight /= mag;
    }

    // Determine speed in m/s — scales proportionally with player height!
    let baseSpeed;
    if (this.flyMode) {
      baseSpeed = (input.sprint ? HUMAN.FLY_SPRINT_SPEED : HUMAN.FLY_SPEED) * s;
    } else if (this.crouchAmount > 0.5) {
      baseSpeed = HUMAN.CROUCH_SPEED * s;
    } else if (input.sprint) {
      baseSpeed = HUMAN.SPRINT_SPEED * s;
    } else {
      baseSpeed = HUMAN.WALK_SPEED * s;
    }
    const maxSpeed = baseSpeed * this.speedMultiplier;

    // Local camera-relative step distances (meters) — completely pole-safe!
    const dForward = moveFwd * maxSpeed * safeDt;
    const dRight = moveRight * maxSpeed * safeDt;

    if (this.flyMode) {
      this._updateFlyMovement(safeDt, dForward, dRight, input, maxSpeed);
    } else {
      this._updateWalkMovement(safeDt, dForward, dRight, input, mag);
    }

    // Update proportionally scaled 3D Avatar (visible in BOTH 3P and full-body 1P!)
    this.avatar.setFirstPersonMode(this.viewMode === '1p');
    this.avatar.setVisible(true);
    const { up, forward } = this._getSurfaceFrame();
    const scaledWalk = HUMAN.WALK_SPEED * s;
    const speedRatio = this.flyMode ? 0 : Math.min(this.currentSpeedMs / Math.max(scaledWalk, 0.01), 1.5);
    this.avatar.update(
      this.lonRad,
      this.latRad,
      this.feetHeight,
      forward,
      up,
      this.walkPhase,
      speedRatio,
      this.crouchAmount,
      s
    );

    // Subtle stride head-bob in 1st-person when walking on ground (scaled to height)
    let bobY = 0;
    let bobX = 0;
    if (this.headBobEnabled && this.viewMode === '1p' && !this.flyMode && this.isGrounded && this.currentSpeedMs > 0.15 * s) {
      const intensity = Math.min(this.currentSpeedMs / Math.max(scaledWalk, 0.01), 1.4);
      bobY = Math.sin(this.walkPhase * 2) * HUMAN.HEAD_BOB_AMP_Y * s * intensity;
      bobX = Math.cos(this.walkPhase) * HUMAN.HEAD_BOB_AMP_X * s * intensity;
    }

    this._applyCamera(bobX, bobY);
  }

  _updateFlyMovement(dt, dForward, dRight, input, maxSpeed) {
    const vertInput = (input.jumpHeld ? 1 : 0) - (input.crouch ? 1 : 0);
    const dUp = vertInput * maxSpeed * 0.75 * dt;

    const step = this._stepGeodesic(dForward, dRight, dUp);
    this.lonRad = step.carto.longitude;
    this.latRad = step.carto.latitude;
    this.feetHeight = step.carto.height;
    Cesium.Cartesian3.clone(step.nextForward, this.forwardEcef);
    this.currentSpeedMs = Math.hypot(dForward, dRight, dUp) / Math.max(dt, 0.001);
  }

  _updateWalkMovement(dt, dForward, dRight, input, inputMag) {
    const s = this.scale;
    const movingHorizontally = Math.hypot(dForward, dRight) > 0.0001;
    let actualStepMeters = 0;

    if (movingHorizontally) {
      // At regional/planetary giant scale (> 150×), stride effortlessly across Earth's surface
      // using exact geodesic parallel transport (smooth right over both poles!).
      if (s > 150) {
        const step = this._stepGeodesic(dForward, dRight, 0);
        this.lonRad = step.carto.longitude;
        this.latRad = step.carto.latitude;
        Cesium.Cartesian3.clone(step.nextForward, this.forwardEcef);
        actualStepMeters = Math.hypot(dForward, dRight);
        // Settle gently toward sea-level ellipsoid when striding across oceans/continents
        this._sampleFrameCounter++;
        if (this._sampleFrameCounter >= 8) {
          this._sampleFrameCounter = 0;
          const h = this.world.sampleGroundHeight(step.carto, this.avatar.getExcludedObjects(), this.feetHeight);
          this.targetGroundHeight = Number.isFinite(h) ? Math.max(0, h) : 0;
          this.hasGroundLock = true;
        }
      } else {
        const res = this._tryMoveWithWallSlide(dForward, dRight);
        this.lonRad = res.lonRad;
        this.latRad = res.latRad;
        if (res.nextForward) {
          Cesium.Cartesian3.clone(res.nextForward, this.forwardEcef);
        }
        actualStepMeters = res.movedDist;
        if (Number.isFinite(res.groundHeight)) {
          this.targetGroundHeight = res.groundHeight;
          this.hasGroundLock = true;
        } else if (actualStepMeters === 0) {
          // Blocked on all sides — check if higher-detail street tiles loaded above our feet (underground!)
          const hereCarto = new Cesium.Cartographic(this.lonRad, this.latRad, 0);
          const hereH = this.world.sampleGroundHeight(hereCarto, this.avatar.getExcludedObjects(), this.feetHeight);
          if (Number.isFinite(hereH) && hereH > this.feetHeight + 0.3 && hereH - this.feetHeight < 45 * s) {
            this.targetGroundHeight = hereH;
            this.feetHeight = hereH;
            this.isGrounded = true;
            this.hasGroundLock = true;
          }
        }
      }
    } else {
      // Continuously re-check ground while standing (primarily during post-landing refinement)
      // without snapping onto overhead trees/awnings when just turning your head.
      const isRefining = performance.now() < this.postLandingRefineUntil;
      if (isRefining || s <= 2) {
        const checkInterval = isRefining ? 6 : 18;
        this._sampleFrameCounter++;
        if (this._sampleFrameCounter >= checkInterval) {
          this._sampleFrameCounter = 0;
          const carto = new Cesium.Cartographic(this.lonRad, this.latRad, 0);
          const h = this.world.sampleGroundHeight(carto, this.avatar.getExcludedObjects(), this.feetHeight);
          if (Number.isFinite(h)) {
            const delta = h - this.feetHeight;
            if (isRefining) {
              // Right after landing/shrinking: lift out if high-LOD street popped in above feet
              if (delta > 0.05 && delta < Math.max(45, 45 * s)) {
                this.targetGroundHeight = h;
                this.hasGroundLock = true;
                if (delta > 3.0 * s && this.isGrounded) {
                  this.feetHeight = h;
                }
              } else if (delta < -0.05 && delta > -Math.max(30, 30 * s)) {
                this.targetGroundHeight = h;
                this.hasGroundLock = true;
              }
            } else if (Math.abs(delta) < 1.2 * s) {
              // Once settled, only allow subtle smooth pavement adjustments (no jarring snaps!)
              this.targetGroundHeight = h;
              this.hasGroundLock = true;
            }
          }
        }
      }
    }

    // Jump impulse & gravity scaled proportionally (same snappy ~0.7s hang time at every size!)
    if (input.jumpPressed && this.isGrounded) {
      this.verticalVelocity = HUMAN.JUMP_VELOCITY * s;
      this.isGrounded = false;
    }

    // Vertical physics (gravity + smooth step-clamping)
    if (!this.isGrounded) {
      this.verticalVelocity -= HUMAN.GRAVITY * s * dt;
      this.feetHeight += this.verticalVelocity * dt;

      if (this.hasGroundLock && this.feetHeight <= this.targetGroundHeight) {
        this.feetHeight = this.targetGroundHeight;
        this.verticalVelocity = 0;
        this.isGrounded = true;
      }
    } else if (this.hasGroundLock) {
      const diff = this.targetGroundHeight - this.feetHeight;
      if (diff < -0.55 * s && s <= 50) {
        // Walked off a ledge / tall step -> let gravity carry us down naturally
        this.isGrounded = false;
        this.verticalVelocity = 0;
      } else {
        // Smoothly follow curbs, stairs, hills, and planetary curvature
        this.feetHeight = Cesium.Math.lerp(this.feetHeight, this.targetGroundHeight, Math.min(1, dt * 14));
      }
    }

    // Speed & Stride counter
    const strideLen = HUMAN.STRIDE_LENGTH * s;
    this.currentSpeedMs = actualStepMeters / Math.max(dt, 0.001);
    if (this.isGrounded && actualStepMeters > 0.0005 * s && inputMag > 0.05) {
      this.distanceWalked += actualStepMeters;
      this.walkPhase += (actualStepMeters / strideLen) * Math.PI;
      this.steps = Math.floor(this.walkPhase / Math.PI);
    }
  }

  /**
   * Attempts horizontal movement in camera-relative meters (forward, right).
   * Samples the target ground height; if there's a steep wall (> MAX_STEP_UP * scale),
   * slides cleanly along forward-only or right-only axes (pole-safe!).
   */
  _tryMoveWithWallSlide(dForward, dRight) {
    const exclude = this.avatar.getExcludedObjects();
    const maxStep = HUMAN.MAX_STEP_UP * this.scale;

    // At giant/planetary scales (> 150x = 270m+ tall), skip expensive GPU depth-pick
    // scene.sampleHeight() passes while walking so continental cruising stays buttery smooth!
    const isGiantCruising = this.scale > 150 && this.world.mode !== 'demo';
    const walkStride = this.world.isMobile ? 4 : 3;
    this._walkSampleCounter++;
    const shouldSampleNow =
      !isGiantCruising &&
      (!this.hasGroundLock ||
        this.world.mode === 'demo' ||
        this._walkSampleCounter >= walkStride);
    if (shouldSampleNow) {
      this._walkSampleCounter = 0;
    }

    const tryCandidate = (fOff, rOff, forceSample = false) => {
      const step = this._stepGeodesic(fOff, rOff, 0);
      const nextCarto = step.carto;
      const sampled = (shouldSampleNow || forceSample)
        ? this.world.sampleGroundHeight(nextCarto, exclude, this.feetHeight)
        : undefined;

      if (!Number.isFinite(sampled)) {
        return {
          ok: true,
          lonRad: nextCarto.longitude,
          latRad: nextCarto.latitude,
          nextForward: step.nextForward,
          groundHeight: undefined,
        };
      }

      const deltaH = sampled - this.feetHeight;
      if (deltaH > maxStep) {
        return { ok: false };
      }

      return {
        ok: true,
        lonRad: nextCarto.longitude,
        latRad: nextCarto.latitude,
        nextForward: step.nextForward,
        groundHeight: sampled,
      };
    };

    // 1. Try full diagonal move
    const full = tryCandidate(dForward, dRight, false);
    if (full.ok) {
      return { ...full, movedDist: Math.hypot(dForward, dRight) };
    }

    // 2. Slide along forward axis
    const slideF = tryCandidate(dForward, 0, true);
    if (slideF.ok && Math.abs(dForward) > 0.0001) {
      return { ...slideF, movedDist: Math.abs(dForward) };
    }

    // 3. Slide along right/strafe axis
    const slideR = tryCandidate(0, dRight, true);
    if (slideR.ok && Math.abs(dRight) > 0.0001) {
      return { ...slideR, movedDist: Math.abs(dRight) };
    }

    // Blocked on both axes
    return { lonRad: this.lonRad, latRad: this.latRad, nextForward: null, groundHeight: undefined, movedDist: 0 };
  }

  /**
   * Exact spherical parallel transport along a great circle in ECEF.
   * Rotates both position and forward direction together around (up x moveDir),
   * completely eliminating polar gimbal lock, heading flips, and meridian spazzing!
   */
  _stepGeodesic(dForward, dRight, dUp) {
    const { origin, up, forward, right } = this._getSurfaceFrame();
    const stepDist = Math.hypot(dForward, dRight);

    if (stepDist < 1e-7) {
      this._cartoScratch.longitude = this.lonRad;
      this._cartoScratch.latitude = this.latRad;
      this._cartoScratch.height = this.feetHeight + dUp;
      return {
        carto: this._cartoScratch,
        nextForward: forward,
      };
    }

    const moveDir = this._moveDirScratch;
    moveDir.x = (forward.x * dForward + right.x * dRight) / stepDist;
    moveDir.y = (forward.y * dForward + right.y * dRight) / stepDist;
    moveDir.z = (forward.z * dForward + right.z * dRight) / stepDist;

    // Axis perpendicular to both up and moveDir; positive rotation moves up -> moveDir
    const rotAxis = Cesium.Cartesian3.cross(up, moveDir, this._rotAxisScratch);
    Cesium.Cartesian3.normalize(rotAxis, rotAxis);

    const radius = Cesium.Cartesian3.magnitude(origin);
    const theta = stepDist / Math.max(radius, 1);

    const q = Cesium.Quaternion.fromAxisAngle(rotAxis, theta, this._quatScratch);
    const rotMat = Cesium.Matrix3.fromQuaternion(q, this._rotMatScratch);

    const nextOrigin = Cesium.Matrix3.multiplyByVector(rotMat, origin, this._nextOriginScratch);
    const nextForward = Cesium.Matrix3.multiplyByVector(rotMat, forward, new Cesium.Cartesian3());

    // Re-project nextForward onto the new surface tangent plane to prevent float drift
    const nextUp = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(nextOrigin, this._nextUpScratch);
    const dotFU = Cesium.Cartesian3.dot(nextForward, nextUp);
    nextForward.x -= nextUp.x * dotFU;
    nextForward.y -= nextUp.y * dotFU;
    nextForward.z -= nextUp.z * dotFU;
    Cesium.Cartesian3.normalize(nextForward, nextForward);

    const carto = Cesium.Cartographic.fromCartesian(nextOrigin, undefined, this._cartoScratch) ||
      this._cartoScratch;
    carto.height = this.feetHeight + dUp;

    return { carto, nextForward };
  }

  getCurrentEyeHeightMeters() {
    return Cesium.Math.lerp(HUMAN.EYE_HEIGHT, HUMAN.CROUCH_EYE_HEIGHT, this.crouchAmount) * this.scale;
  }

  _applyCamera(bobX, bobY) {
    const s = this.scale;
    const eyeHeight = this.getCurrentEyeHeightMeters();
    const { origin, up, forward, right } = this._getSurfaceFrame();

    // Keep frustum.near tight in 1P so looking straight down at chest/arms/legs never clips!
    const frustum = this.viewer.camera.frustum;
    frustum.near =
      this.viewMode === '1p'
        ? Math.min(0.10, Math.max(0.03, eyeHeight * 0.025))
        : Math.min(0.5, Math.max(0.1, eyeHeight * 0.05));
    frustum.far = Math.max(180000, eyeHeight * 400);
    if (this.viewer.scene.fog) {
      // Very light, crisp natural aerial perspective (no milky ground-level fog!)
      this.viewer.scene.fog.density = 0.000024 / Math.max(1, Math.pow(s, 0.85));
    }
    this.world.updateRealWorldSun(this.latRad, this.lonRad, s);

    let offRight = 0;
    let offForward = 0;
    let offUp = eyeHeight + bobY;

    if (this.viewMode === '1p') {
      // Smoothly shift eyes subtly forward when looking down so you get a clean,
      // unobstructed view of your entire body (jacket/chest, arms, legs & sneakers)!
      const downLook = Cesium.Math.clamp(-this.pitchRad / Cesium.Math.toRadians(72), 0, 1);
      offRight = bobX;
      offForward = (0.14 + 0.14 * downLook + 0.14 * this.crouchAmount) * s;
      offUp += 0.04 * downLook * s;
    } else {
      // 3rd-person over-the-shoulder / behind proportionally scaled avatar
      const dist = HUMAN.THIRD_PERSON_DIST * s;
      const horizBack = dist * Math.cos(this.pitchRad * 0.65);
      const vertBack = -dist * Math.sin(this.pitchRad * 0.65);

      offForward = -horizBack;
      offUp = eyeHeight + HUMAN.THIRD_PERSON_LIFT * s + Math.max(-0.9 * s, vertBack);
    }

    const camPos = this._camPosScratch;
    camPos.x = origin.x + right.x * offRight + forward.x * offForward + up.x * offUp;
    camPos.y = origin.y + right.y * offRight + forward.y * offForward + up.y * offUp;
    camPos.z = origin.z + right.z * offRight + forward.z * offForward + up.z * offUp;

    // Pitch camera directly in ECEF (direction + up) — zero Euler heading singularity at poles!
    const cosP = Math.cos(this.pitchRad);
    const sinP = Math.sin(this.pitchRad);
    const camDir = this._camDirScratch;
    camDir.x = forward.x * cosP + up.x * sinP;
    camDir.y = forward.y * cosP + up.y * sinP;
    camDir.z = forward.z * cosP + up.z * sinP;
    Cesium.Cartesian3.normalize(camDir, camDir);

    const camUp = this._camUpScratch;
    camUp.x = up.x * cosP - forward.x * sinP;
    camUp.y = up.y * cosP - forward.y * sinP;
    camUp.z = up.z * cosP - forward.z * sinP;
    Cesium.Cartesian3.normalize(camUp, camUp);

    this.viewer.camera.setView(this._viewDestOptions);
  }

  getTelemetry() {
    const { up, forward } = this._getSurfaceFrame();
    const latDeg = Cesium.Math.toDegrees(this.latRad);
    const lonDeg = Cesium.Math.toDegrees(this.lonRad);

    let dir = 'POLE';
    let headingDegStr = '---';

    if (Math.abs(latDeg) < 89.85) {
      const north = new Cesium.Cartesian3(-up.x * up.z, -up.y * up.z, 1 - up.z * up.z);
      Cesium.Cartesian3.normalize(north, north);
      const east = Cesium.Cartesian3.cross(north, up, new Cesium.Cartesian3());
      Cesium.Cartesian3.normalize(east, east);

      const headingRad = Math.atan2(
        Cesium.Cartesian3.dot(forward, east),
        Cesium.Cartesian3.dot(forward, north)
      );
      const headingDeg = ((Cesium.Math.toDegrees(headingRad) % 360) + 360) % 360;
      const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
      dir = dirs[Math.round(headingDeg / 45) % 8];
      headingDegStr = Math.round(headingDeg).toString().padStart(3, '0');
    }

    return {
      heightText: formatLength(this.getHeightMeters()),
      eyeHeightText: formatLength(this.getCurrentEyeHeightMeters()),
      speedText: formatSpeedKmh(this.currentSpeedMs * 3.6),
      scale: this.scale,
      steps: this.steps,
      elevationM: Math.round(this.feetHeight),
      headingDeg: headingDegStr,
      headingDir: dir,
      latDeg,
      lonDeg,
    };
  }
}
