/**
 * WalkTheWorld — 180 cm First-Person & Third-Person Human Physics Controller
 * Manages WGS84 ENU movement, ground clamping on Google 3D Tiles, wall sliding,
 * realistic jump gravity, crouch, stride head-bob, step counter, and landing flow.
 */

import { HUMAN, SIZE_LIMITS, formatLength, formatSpeedKmh } from './config.js?v=59';

const Cesium = window.Cesium;

export class PlayerController {
  constructor(world, avatar, water = null, audio = null) {
    this.world = world;
    this.avatar = avatar;
    this.water = water;
    this.audio = audio;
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

    // Active ledge vault / pull-up animation state
    this.vaultState = null;

    // Active cinematic Backpack Take-Off / Open / Close / Drone Set-Down animation
    this.backpackAnim = null;

    // Swimming & smooth land <-> water transition state
    this.isSwimming = false;
    this.swimBlend = 0;         // 0 = on land, 1 = full swimming (smoothly eased!)
    this.swimPhase = 0;         // Continuous stroke & flutter-kick phase
    this.swimMoveBlend = 0;     // 0 = treading water, 1 = stroking forward
    this.swimSprintBlend = 0;   // 0 = breaststroke, 1 = freestyle crawl sprint
    this.swimVelFwd = 0;
    this.swimVelRight = 0;
    this.waterSplash = 0;       // 0..1 concentric water ripple & wake foam intensity
    this.waterSurfaceH = 0;
    this.swimExitCooldown = 0;  // Prevents oscillating back into swim right after stepping onto land

    // Physics-based combat knockback, stagger & camera impact shake state
    this.knockVelE = 0;
    this.knockVelN = 0;
    this.cameraShake = 0;
    this.isKnockedOut = false;
    this.combatPose = null;
    this.onWallSlam = null;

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
  teleport(latDeg, lonDeg, headingDeg = 0, approxHeight = 15, { preserveForward = false, exactFloor = false } = {}) {
    this._teleportToken++;
    const token = this._teleportToken;

    this.latRad = Cesium.Math.toRadians(Cesium.Math.clamp(latDeg, -89.9999, 89.9999));
    this.lonRad = Cesium.Math.toRadians(lonDeg);
    this.world.updateRealWorldSun(this.latRad, this.lonRad, this.scale, true);
    this.pitchRad = Cesium.Math.toRadians(-6);
    this.verticalVelocity = 0;
    this.crouchAmount = 0;
    this.flyMode = false;
    this.vaultState = null;
    this._resetSwimState();

    if (!preserveForward) {
      this._setForwardFromHeading(Cesium.Math.toRadians(headingDeg));
    } else {
      this._getSurfaceFrame();
    }

    // Reset to 180 cm human scale on explicit world teleport
    this.scale = 1.0;
    this.targetScale = 1.0;
    this.onScaleChange?.(this.getHeightMeters(), this.scale);

    if (this.world.mode === 'demo' || exactFloor) {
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
  _resetSwimState() {
    this.isSwimming = false;
    this.swimBlend = 0;
    this.swimMoveBlend = 0;
    this.swimSprintBlend = 0;
    this.swimVelFwd = 0;
    this.swimVelRight = 0;
    this.waterSplash = 0;
    this.swimExitCooldown = 0;
  }

  /**
   * Apply real 3D physical knockback velocity (m/s East, North, Up) from combat impacts.
   */
  applyKnockback(eastMs, northMs, upMs = 0, shake = 0.55) {
    this.vaultState = null;
    this.knockVelE += eastMs;
    this.knockVelN += northMs;
    if (upMs > 0.1) {
      this.verticalVelocity = Math.max(this.verticalVelocity, upMs * this.scale);
      if (!this.isSwimming) {
        this.isGrounded = false;
      }
    }
    this.cameraShake = Math.min(1.0, Math.max(this.cameraShake, shake));
  }

  resetCombatPhysics() {
    this.knockVelE = 0;
    this.knockVelN = 0;
    this.cameraShake = 0;
    this.isKnockedOut = false;
    this.combatPose = null;
  }

  getWaterInteractionState() {
    if (this.waterSplash <= 0.01 && !this.isSwimming) return null;
    return {
      latDeg: Cesium.Math.toDegrees(this.latRad),
      lonDeg: Cesium.Math.toDegrees(this.lonRad),
      splash: this.waterSplash,
      isSwimming: this.isSwimming,
    };
  }

  snapToGround() {
    this.vaultState = null;
    this._resetSwimState();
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
    this.vaultState = null;
    if (this.flyMode) {
      this._resetSwimState();
    } else {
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

    if (this.vaultState) {
      this._stepVault(safeDt);
      return;
    }

    if (this.backpackAnim) {
      this._stepBackpackAnim(safeDt);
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
    if (this.swimExitCooldown > 0) {
      this.swimExitCooldown = Math.max(0, this.swimExitCooldown - safeDt);
    }
    if (this.cameraShake > 0) {
      this.cameraShake = Math.max(0, this.cameraShake - safeDt * 3.2);
    }

    // Smooth crouch interpolation
    const targetCrouch = !this.isKnockedOut && input.crouch && !this.flyMode ? 1.0 : 0.0;
    this.crouchAmount = Cesium.Math.lerp(this.crouchAmount, targetCrouch, Math.min(1, safeDt * 12));

    // Normalize movement vector (preserving analog joystick magnitude <= 1); locked while KO'd
    let moveFwd = this.isKnockedOut ? 0 : (input.forward || 0);
    let moveRight = this.isKnockedOut ? 0 : (input.right || 0);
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
    // Slight movement slow while guarding/blocking
    const blockSlow = (this.combatPose && this.combatPose.type === 'block') ? 0.52 : 1.0;
    const maxSpeed = baseSpeed * this.speedMultiplier * blockSlow;

    // Local camera-relative step distances (meters) — completely pole-safe!
    let dForward = moveFwd * maxSpeed * safeDt;
    let dRight = moveRight * maxSpeed * safeDt;

    // Integrate physical 3D combat knockback momentum (projected cleanly onto camera frame)
    const knockMag = Math.hypot(this.knockVelE, this.knockVelN);
    let hadKnockPush = false;
    if (knockMag > 0.08 && !this.flyMode) {
      hadKnockPush = true;
      const { origin, forward, right } = this._getSurfaceFrame();
      const enu = Cesium.Transforms.eastNorthUpToFixedFrame(origin);
      const kx = (enu[0] * this.knockVelE + enu[4] * this.knockVelN) * s;
      const ky = (enu[1] * this.knockVelE + enu[5] * this.knockVelN) * s;
      const kz = (enu[2] * this.knockVelE + enu[6] * this.knockVelN) * s;
      const kFwd = kx * forward.x + ky * forward.y + kz * forward.z;
      const kRight = kx * right.x + ky * right.y + kz * right.z;
      dForward += kFwd * safeDt;
      dRight += kRight * safeDt;

      // Ground/water friction slows knockback realistically (less drag while airborne)
      const friction = this.isGrounded ? 6.5 : this.isSwimming ? 4.2 : 1.6;
      const decay = Math.exp(-safeDt * friction);
      this.knockVelE *= decay;
      this.knockVelN *= decay;
      if (Math.hypot(this.knockVelE, this.knockVelN) < 0.08) {
        this.knockVelE = 0;
        this.knockVelN = 0;
      }
    }

    // Check real-time local water surface for seamless Walk <-> Wade <-> Swim transitions!
    let waterInfo = null;
    if (!this.flyMode && this.water && s <= 2.6) {
      waterInfo = this.water.getWaterInfoAt(
        Cesium.Math.toDegrees(this.latRad),
        Cesium.Math.toDegrees(this.lonRad)
      );
    }

    if (this.flyMode) {
      this._resetSwimState();
      this._updateFlyMovement(safeDt, dForward, dRight, input, maxSpeed);
    } else {
      // If player scaled up into a giant while swimming, exit swimming smoothly
      if (this.isSwimming && (s > 2.6 || !waterInfo)) {
        if (s > 2.6) {
          this.isSwimming = false;
        }
      }

      // Smooth automatic transition INTO swimming (no snagging on shoreline lips — no jump needed!)
      if (!this.isSwimming && this.swimExitCooldown <= 0 && waterInfo && Number.isFinite(waterInfo.surfaceHeight)) {
        const surfH = waterInfo.surfaceHeight;
        const submerge = surfH - this.feetHeight;

        if (!this.isGrounded && submerge >= -0.22 * s) {
          // Splashed into water from a walk-off, jump, or fall!
          this.isSwimming = true;
          this.waterSurfaceH = surfH;
          this.verticalVelocity *= 0.28;
          this.waterSplash = 1.0;
          this.postLandingRefineUntil = 0;
          this.audio?.playWaterSplash(1.0);
        } else if (this.isGrounded && submerge >= -0.35 * s) {
          // Wading at shoreline: smoothly transition to swimming as soon as past the dry bank
          this.waterSplash = Math.max(this.waterSplash, 0.36 + 0.36 * mag);
          if (submerge >= 0.04 * s || waterInfo.shoreProx < 0.86) {
            this.isSwimming = true;
            this.waterSurfaceH = surfH;
            this.verticalVelocity = 0;
            this.isGrounded = false;
            this.waterSplash = Math.max(this.waterSplash, 0.82);
            this.postLandingRefineUntil = 0;
            this.audio?.playWaterSplash(0.72);
          }
        }
      }

      if (this.isSwimming) {
        this._updateSwimMovement(safeDt, moveFwd, moveRight, input, mag, waterInfo);
      } else {
        // Gentle slow-down while wading ankle/knee-deep at water's edge
        const wading = waterInfo && Number.isFinite(waterInfo.surfaceHeight) && (waterInfo.surfaceHeight - this.feetHeight) > -0.20 * s;
        const wadeFactor = wading ? 0.78 : 1.0;
        const beforeDist = Math.hypot(dForward * wadeFactor, dRight * wadeFactor);
        const movedDist = this._updateWalkMovement(safeDt, dForward * wadeFactor, dRight * wadeFactor, input, mag);
        // Wall-slam impact when violently knocked back into a solid wall!
        if (hadKnockPush && knockMag > 5.0 && beforeDist > 0.03 * s && movedDist < beforeDist * 0.15) {
          const slamSpeed = knockMag;
          this.knockVelE *= -0.18;
          this.knockVelN *= -0.18;
          this.cameraShake = Math.min(1.0, this.cameraShake + 0.45);
          this.onWallSlam?.(slamSpeed);
        }
      }
    }

    // If a climb-out vault started during swimming, hand off cleanly on next frame
    if (this.vaultState) {
      return;
    }

    // Smooth land <-> swim transition blend & stroke kinematics
    const targetSwimBlend = this.isSwimming ? 1.0 : 0.0;
    this.swimBlend = Cesium.Math.lerp(this.swimBlend, targetSwimBlend, Math.min(1, safeDt * 4.8));
    if (this.swimBlend < 0.004 && !this.isSwimming) this.swimBlend = 0;

    const targetSwimMove = this.isSwimming ? Math.min(1, Math.hypot(this.swimVelFwd, this.swimVelRight) / Math.max(0.8 * s, 0.01)) : 0;
    const targetSwimSprint = (this.isSwimming && input.sprint && targetSwimMove > 0.25) ? 1.0 : 0.0;
    this.swimMoveBlend = Cesium.Math.lerp(this.swimMoveBlend, targetSwimMove, Math.min(1, safeDt * 5.2));
    this.swimSprintBlend = Cesium.Math.lerp(this.swimSprintBlend, targetSwimSprint, Math.min(1, safeDt * 4.8));

    if (this.swimBlend > 0.01) {
      const strokeRate = this.swimMoveBlend > 0.18
        ? Cesium.Math.lerp(3.8, 6.4, this.swimSprintBlend)
        : 2.5;
      this.swimPhase = (this.swimPhase + safeDt * strokeRate) % (Math.PI * 200);
      if (this.isSwimming && this.swimMoveBlend > 0.22) {
        this.audio?.playSwimStroke(this.swimSprintBlend > 0.45);
      }
      const minWake = 0.28 + 0.45 * this.swimMoveBlend + 0.25 * this.swimSprintBlend;
      this.waterSplash = Math.max(minWake, this.waterSplash - safeDt * 0.75);
    } else {
      this.waterSplash = Math.max(0, this.waterSplash - safeDt * 1.1);
    }

    // Update proportionally scaled 3D Avatar (visible in BOTH 3P and full-body 1P!)
    this.avatar.setFirstPersonMode(this.viewMode === '1p');
    this.avatar.setVisible(true);
    const { up, forward } = this._getSurfaceFrame();
    const scaledWalk = HUMAN.WALK_SPEED * s;
    const speedRatio = (this.flyMode || this.isSwimming)
      ? 0
      : Math.min(this.currentSpeedMs / Math.max(scaledWalk, 0.01), 1.5);
    const swimPose = this.swimBlend > 0.004
      ? {
          blend: this.swimBlend,
          phase: this.swimPhase,
          moveBlend: this.swimMoveBlend,
          sprintBlend: this.swimSprintBlend,
        }
      : null;

    this.avatar.update(
      this.lonRad,
      this.latRad,
      this.feetHeight,
      forward,
      up,
      this.walkPhase,
      speedRatio,
      this.isSwimming ? 0 : this.crouchAmount,
      s,
      null,
      swimPose,
      this.combatPose
    );

    // Subtle stride head-bob in 1st-person when walking on ground (scaled to height)
    let bobY = 0;
    let bobX = 0;
    if (this.headBobEnabled && this.viewMode === '1p' && !this.flyMode && !this.isSwimming && this.isGrounded && this.currentSpeedMs > 0.15 * s) {
      const intensity = Math.min(this.currentSpeedMs / Math.max(scaledWalk, 0.01), 1.4);
      bobY = Math.sin(this.walkPhase * 2) * HUMAN.HEAD_BOB_AMP_Y * s * intensity;
      bobX = Math.cos(this.walkPhase) * HUMAN.HEAD_BOB_AMP_X * s * intensity;
    }

    this._applyCamera(bobX, bobY);
  }

  /**
   * Buoyant swimming physics with smooth water momentum/drag, Breaststroke & Freestyle speeds,
   * gentle downwind wave drift, automatic beach/ramp exit, and Spacebar pier/seawall climb-out!
   */
  _updateSwimMovement(dt, moveFwd, moveRight, input, inputMag, waterInfo) {
    const s = this.scale;
    const surfH = (waterInfo && Number.isFinite(waterInfo.surfaceHeight))
      ? waterInfo.surfaceHeight
      : this.waterSurfaceH;
    this.waterSurfaceH = surfH;

    // 1. Spacebar / Jump: automatically climb out onto nearby pier/seawall/shore, OR surface hop!
    if (input.jumpPressed) {
      if (this._tryClimbOutOfWater(surfH)) {
        this.audio?.playWaterSplash(0.75);
        this.audio?.playVault();
        return;
      }
      this.verticalVelocity = 2.6 * s;
      this.waterSplash = 1.0;
      this.audio?.playWaterSplash(0.65);
    }

    // 2. Smooth buoyant vertical spring keeps head & shoulders riding naturally on the waves
    const targetSwimFeet = surfH - 1.46 * s;
    const depthErr = targetSwimFeet - this.feetHeight;
    this.verticalVelocity += (depthErr * 15.0 - this.verticalVelocity * 5.0) * dt;
    this.feetHeight += this.verticalVelocity * dt;
    this.targetGroundHeight = targetSwimFeet;
    this.isGrounded = false;

    // 3. Smooth swimming acceleration & water drag (Breaststroke ~5.4 km/h, Freestyle Sprint ~9.6 km/h)
    const swimMaxSpeed = (input.sprint ? 2.68 : 1.50) * s * Math.min(this.speedMultiplier, 4.0);
    const targetVF = moveFwd * swimMaxSpeed;
    const targetVR = moveRight * swimMaxSpeed;

    if (inputMag > 0.05) {
      const accelRate = Math.min(1, dt * 4.4);
      this.swimVelFwd = Cesium.Math.lerp(this.swimVelFwd, targetVF, accelRate);
      this.swimVelRight = Cesium.Math.lerp(this.swimVelRight, targetVR, accelRate);
    } else {
      const drag = Math.exp(-dt * 2.8);
      this.swimVelFwd *= drag;
      this.swimVelRight *= drag;
      if (Math.hypot(this.swimVelFwd, this.swimVelRight) < 0.03 * s) {
        this.swimVelFwd = 0;
        this.swimVelRight = 0;
      }
    }

    let stepFwd = this.swimVelFwd * dt;
    let stepRight = this.swimVelRight * dt;

    // Subtle live downwind wave current drift when floating/swimming
    if (waterInfo && waterInfo.windSpeedMs > 1.5) {
      const { forward, right } = this._getSurfaceFrame();
      const origin = Cesium.Cartesian3.fromRadians(this.lonRad, this.latRad, this.feetHeight, undefined, this._originScratch);
      const enu = Cesium.Transforms.eastNorthUpToFixedFrame(origin);
      const driftSpeed = Math.min(0.45, waterInfo.windSpeedMs * 0.025) * s;
      const driftEcefX = (enu[0] * waterInfo.downwindEast + enu[4] * waterInfo.downwindNorth) * driftSpeed;
      const driftEcefY = (enu[1] * waterInfo.downwindEast + enu[5] * waterInfo.downwindNorth) * driftSpeed;
      const driftEcefZ = (enu[2] * waterInfo.downwindEast + enu[6] * waterInfo.downwindNorth) * driftSpeed;
      stepFwd += (driftEcefX * forward.x + driftEcefY * forward.y + driftEcefZ * forward.z) * dt;
      stepRight += (driftEcefX * right.x + driftEcefY * right.y + driftEcefZ * right.z) * dt;
    }

    const stepDist = Math.hypot(stepFwd, stepRight);
    this.currentSpeedMs = Math.hypot(this.swimVelFwd, this.swimVelRight);

    if (stepDist > 1e-5) {
      const exclude = this.avatar.getExcludedObjects();
      const bodyRadius = HUMAN.BODY_RADIUS * s;
      const dirF = stepFwd / stepDist;
      const dirR = stepRight / stepDist;

      const probeStep = this._stepGeodesic(stepFwd + dirF * bodyRadius, stepRight + dirR * bodyRadius, 0);
      const probeLon = probeStep.carto.longitude;
      const probeLat = probeStep.carto.latitude;
      const probeCarto = new Cesium.Cartographic(probeLon, probeLat, 0);
      const probeGroundH = this.world.sampleGroundHeight(probeCarto, exclude, surfH);
      const probeWater = this.water
        ? this.water.getWaterInfoAt(Cesium.Math.toDegrees(probeLat), Cesium.Math.toDegrees(probeLon))
        : null;

      // Did the swimmer reach dry ground / beach / shoreline slope / low dock?
      const isDryGround = !probeWater || (Number.isFinite(probeGroundH) && probeGroundH >= surfH - 0.10 * s);
      if (isDryGround && Number.isFinite(probeGroundH)) {
        const riseAboveWater = probeGroundH - surfH;
        // Also check slightly further inland (+0.85 m) so shallow banks/beaches smoothly pull you onto land!
        const inlandStep = this._stepGeodesic(stepFwd + dirF * (bodyRadius + 0.85 * s), stepRight + dirR * (bodyRadius + 0.85 * s), 0);
        const inlandH = this.world.sampleGroundHeight(new Cesium.Cartographic(inlandStep.carto.longitude, inlandStep.carto.latitude, 0), exclude, probeGroundH);
        const exitH = Number.isFinite(inlandH) && (inlandH - surfH) <= 1.45 * s && (inlandH - probeGroundH) < 0.75 * s
          ? Math.max(probeGroundH, inlandH)
          : probeGroundH;

        if (riseAboveWater <= 1.40 * s) {
          // Smooth walk-out from water onto beach/bank/low dock — zero jumping required!
          const moveStep = this._stepGeodesic(stepFwd + dirF * 0.42 * s, stepRight + dirR * 0.42 * s, 0);
          this.lonRad = moveStep.carto.longitude;
          this.latRad = moveStep.carto.latitude;
          Cesium.Cartesian3.clone(moveStep.nextForward, this.forwardEcef);
          this.isSwimming = false;
          this.swimExitCooldown = 0.60;
          this.swimVelFwd = 0;
          this.swimVelRight = 0;
          this.targetGroundHeight = exitH;
          this.feetHeight = Math.max(this.feetHeight, exitH - 0.35 * s);
          this.verticalVelocity = 0;
          this.isGrounded = true;
          this.hasGroundLock = true;
          this.waterSplash = 0.85;
          return;
        } else {
          // Blocked by a tall seawall/pier > 1.4 m -> stop cleanly (press Space to climb out!)
          this.swimVelFwd *= 0.2;
          this.swimVelRight *= 0.2;
          return;
        }
      }

      // Open water -> glide smoothly!
      const moveStep = this._stepGeodesic(stepFwd, stepRight, 0);
      this.lonRad = moveStep.carto.longitude;
      this.latRad = moveStep.carto.latitude;
      Cesium.Cartesian3.clone(moveStep.nextForward, this.forwardEcef);
    } else if (!waterInfo) {
      // Drifted onto dry land while idle -> stand up cleanly
      const hereCarto = new Cesium.Cartographic(this.lonRad, this.latRad, 0);
      const hereH = this.world.sampleGroundHeight(hereCarto, this.avatar.getExcludedObjects(), surfH);
      if (Number.isFinite(hereH) && hereH >= surfH - 0.25 * s && hereH <= surfH + 1.0 * s) {
        this.isSwimming = false;
        this.targetGroundHeight = hereH;
        this.feetHeight = hereH;
        this.isGrounded = true;
        this.hasGroundLock = true;
      }
    }
  }

  /**
   * When swimming near a pier, seawall, dock, or shoreline, pressing Space / Jump
   * automatically pulls the swimmer cleanly out of the water using our 3-phase vault!
   */
  _tryClimbOutOfWater(surfH) {
    if (this.vaultState || this.scale > 2.6) return false;
    const s = this.scale;
    const exclude = this.avatar.getExcludedObjects();

    const probeAt = (dist) => {
      const step = this._stepGeodesic(dist, 0, 0);
      const lon = step.carto.longitude;
      const lat = step.carto.latitude;
      const carto = new Cesium.Cartographic(lon, lat, 0);
      const h = this.world.sampleGroundHeight(carto, exclude, surfH);
      return { lon, lat, h };
    };

    const p1 = probeAt(0.65 * s);
    const p2 = probeAt(1.15 * s);
    const p3 = probeAt(1.60 * s);

    const minLedge = surfH - 0.10 * s;
    const maxLedge = surfH + 2.65 * s;

    const validatePair = (nearP, farP) => {
      if (!Number.isFinite(nearP.h) || !Number.isFinite(farP.h)) return null;
      if (nearP.h < minLedge || nearP.h > maxLedge) return null;
      if (Math.abs(farP.h - nearP.h) > 0.65 * s) return null;
      const topH = Math.max(nearP.h, farP.h);
      if (topH > maxLedge + 0.20 * s) return null;
      return { lon: farP.lon, lat: farP.lat, ledgeH: topH };
    };

    let target = validatePair(p1, p2) || validatePair(p2, p3);
    if (!target) return false;

    const rise = Math.max(0.8 * s, target.ledgeH - (surfH - 1.25 * s));
    const duration = Cesium.Math.clamp(0.72 + (rise / Math.max(s, 0.01) - 1.1) * 0.12, 0.72, 1.02);
    const hangHeight = Math.max(this.feetHeight + 0.25 * s, target.ledgeH - 1.24 * s);

    this.isSwimming = false;
    this.swimBlend = 0;
    this.swimVelFwd = 0;
    this.swimVelRight = 0;
    this.waterSplash = 1.0;

    this.vaultState = {
      startLon: this.lonRad,
      startLat: this.latRad,
      endLon: target.lon,
      endLat: target.lat,
      startHeight: this.feetHeight,
      hangHeight,
      ledgeHeight: target.ledgeH,
      duration,
      elapsed: 0,
      u: 0,
    };
    this.verticalVelocity = 0;
    this.isGrounded = false;
    return true;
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
        if (actualStepMeters > 0.08 * s || actualStepMeters === 0) {
          // Once the player begins walking or bumps into a wall, disable post-landing roof-rescue
          // so bumping into a building facade NEVER teleports you onto its roof!
          this.postLandingRefineUntil = 0;
        }
        if (Number.isFinite(res.groundHeight)) {
          this.targetGroundHeight = res.groundHeight;
          this.hasGroundLock = true;
        }
      }
    } else {
      // Continuously re-check ground while standing (primarily during post-landing refinement)
      // without snapping onto overhead ledges, walls, or rooftops.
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
              // Right after landing/shrinking (before moving): lift out if street popped in above feet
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
            } else if (Math.abs(delta) < HUMAN.MAX_STEP_UP * s) {
              // Once settled, only allow subtle pavement adjustments (<= 1/3 height, never walls!)
              this.targetGroundHeight = h;
              this.hasGroundLock = true;
            }
          }
        }
      }
    }

    // Jump impulse OR automatic ledge vault/pull-up when facing a higher climbable ledge
    if (input.jumpPressed && this.isGrounded) {
      if (this._tryStartVault(false)) {
        this.audio?.playVault();
        return 0;
      }
      this.verticalVelocity = HUMAN.JUMP_VELOCITY * s;
      this.isGrounded = false;
      this.audio?.playJump(s);
    } else if (!this.isGrounded && movingHorizontally && actualStepMeters === 0 && (input.forward || 0) > 0.15) {
      // Running jump into a taller ledge: automatically catch the ledge mid-air and pull up!
      if (this._tryStartVault(true)) {
        this.audio?.playVault();
        return 0;
      }
    }

    // Vertical physics (gravity + smooth step-clamping)
    if (!this.isGrounded) {
      this.verticalVelocity -= HUMAN.GRAVITY * s * dt;
      this.feetHeight += this.verticalVelocity * dt;

      if (this.hasGroundLock && this.feetHeight <= this.targetGroundHeight) {
        const impactSpd = Math.abs(this.verticalVelocity) / Math.max(1, s);
        this.feetHeight = this.targetGroundHeight;
        this.verticalVelocity = 0;
        this.isGrounded = true;
        if (impactSpd > 2.0) {
          this.audio?.playLand(impactSpd);
        }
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

    // Speed & Stride counter + realistic footstep audio!
    const strideLen = HUMAN.STRIDE_LENGTH * s;
    this.currentSpeedMs = actualStepMeters / Math.max(dt, 0.001);
    if (this.isGrounded && actualStepMeters > 0.0005 * s && inputMag > 0.05) {
      this.distanceWalked += actualStepMeters;
      this.walkPhase += (actualStepMeters / strideLen) * Math.PI;
      const nextSteps = Math.floor(this.walkPhase / Math.PI);
      if (nextSteps > this.steps) {
        this.audio?.playFootstep(s, Boolean(input.sprint), this.crouchAmount > 0.5);
      }
      this.steps = nextSteps;
    }
    return actualStepMeters;
  }

  /**
   * Probe directly ahead for a climbable ledge that is too tall for a default jump
   * (between VAULT_MIN_HEIGHT and VAULT_MAX_HEIGHT) with a flat/standable top surface.
   * Starts a smooth 3-phase ledge pull-up / vault animation if found.
   */
  _tryStartVault(isAirCatch = false) {
    if (this.flyMode || this.vaultState || this.scale > 50) return false;
    const s = this.scale;
    const exclude = this.avatar.getExcludedObjects();

    const probeAt = (dist) => {
      const step = this._stepGeodesic(dist, 0, 0);
      const lon = step.carto.longitude;
      const lat = step.carto.latitude;
      const carto = new Cesium.Cartographic(lon, lat, 0);
      const h = this.world.sampleGroundHeight(carto, exclude, this.feetHeight);
      return { lon, lat, h };
    };

    const p1 = probeAt(0.55 * s);
    const p2 = probeAt(0.95 * s);
    const p3 = probeAt(1.30 * s);

    const minRise = (isAirCatch ? 0.30 : HUMAN.VAULT_MIN_HEIGHT) * s;
    const maxRise = (isAirCatch ? 1.95 : HUMAN.VAULT_MAX_HEIGHT) * s;
    const maxTopSlope = 0.55 * s;

    const validatePair = (nearP, farP) => {
      if (!Number.isFinite(nearP.h) || !Number.isFinite(farP.h)) return null;
      const riseNear = nearP.h - this.feetHeight;
      if (riseNear <= minRise || riseNear > maxRise) return null;
      // Ensure top is genuinely standable & flat-ish (reject sheer 15m skyscraper walls!)
      if (Math.abs(farP.h - nearP.h) > maxTopSlope) return null;
      const topH = Math.max(nearP.h, farP.h);
      if (topH - this.feetHeight > maxRise + 0.20 * s) return null;
      return { lon: farP.lon, lat: farP.lat, ledgeH: topH };
    };

    // Try close ledge edge first (p1 -> p2), then slight standoff edge (p2 -> p3)
    let target = validatePair(p1, p2);
    if (!target) {
      // Only check p2 -> p3 if p1 isn't already a giant impassable wall (> maxRise)
      const p1BlockedTall = Number.isFinite(p1.h) && (p1.h - this.feetHeight) > maxRise + 0.35 * s;
      if (!p1BlockedTall) {
        target = validatePair(p2, p3);
      }
    }
    if (!target) return false;

    const rise = target.ledgeH - this.feetHeight;
    const riseNorm = rise / Math.max(s, 0.01);
    const duration = Cesium.Math.clamp(0.68 + Math.max(0, riseNorm - 1.1) * 0.14, 0.68, 0.98);
    const hangHeight = Math.max(this.feetHeight + 0.28 * s, target.ledgeH - 1.26 * s);

    this.vaultState = {
      startLon: this.lonRad,
      startLat: this.latRad,
      endLon: target.lon,
      endLat: target.lat,
      startHeight: this.feetHeight,
      hangHeight,
      ledgeHeight: target.ledgeH,
      duration,
      elapsed: 0,
      u: 0,
    };

    this.verticalVelocity = 0;
    this.crouchAmount = 0;
    this.isGrounded = false;
    this.postLandingRefineUntil = 0;
    return true;
  }

  /**
   * Advance the active 3-phase ledge vault / pull-up animation smoothly.
   */
  _stepVault(dt) {
    const vs = this.vaultState;
    if (!vs) return;

    const s = this.scale;
    vs.elapsed += dt;
    const u = Math.min(1, vs.elapsed / vs.duration);
    vs.u = u;

    const smoothstep = (t) => {
      const c = Math.max(0, Math.min(1, t));
      return c * c * (3 - 2 * c);
    };

    // Horizontal progress: stay outside wall during hop/grab, glide over lip during mantle
    let tH;
    if (u < 0.28) {
      tH = 0.10 * smoothstep(u / 0.28);
    } else if (u < 0.82) {
      tH = 0.10 + 0.82 * smoothstep((u - 0.28) / 0.54);
    } else {
      tH = 0.92 + 0.08 * smoothstep((u - 0.82) / 0.18);
    }

    // Vertical progress: quick hop to grab -> smooth pull-up to ledge top -> settle solidly
    let nextHeight;
    if (u < 0.28) {
      const k = u / 0.28;
      const easeOut = 1 - (1 - k) * (1 - k);
      nextHeight = Cesium.Math.lerp(vs.startHeight, vs.hangHeight, easeOut);
    } else if (u < 0.80) {
      const k = smoothstep((u - 0.28) / 0.52);
      nextHeight = Cesium.Math.lerp(vs.hangHeight, vs.ledgeHeight, k);
    } else {
      nextHeight = vs.ledgeHeight;
    }

    // Shortest-arc longitude interpolation (antimeridian safe)
    let dLon = vs.endLon - vs.startLon;
    if (dLon > Math.PI) dLon -= Math.PI * 2;
    if (dLon < -Math.PI) dLon += Math.PI * 2;

    this.lonRad = vs.startLon + dLon * tH;
    this.latRad = Cesium.Math.lerp(vs.startLat, vs.endLat, tH);
    this.feetHeight = nextHeight;
    this.targetGroundHeight = vs.ledgeHeight;
    this.currentSpeedMs = 0;

    // Update 3D articulated avatar with smooth 3-phase parkour pull-up pose
    this.avatar.setFirstPersonMode(this.viewMode === '1p');
    this.avatar.setVisible(true);
    const { up, forward } = this._getSurfaceFrame();
    this.avatar.update(
      this.lonRad,
      this.latRad,
      this.feetHeight,
      forward,
      up,
      this.walkPhase,
      0,
      0,
      s,
      { u }
    );

    // Subtle natural 1P eye dip while leaning forward over the ledge, straightening at stand-up
    const mantleDip = this.viewMode === '1p'
      ? -0.22 * s * Math.sin(Cesium.Math.clamp((u - 0.28) / 0.68, 0, 1) * Math.PI)
      : 0;
    this._applyCamera(0, mantleDip);

    if (u >= 1) {
      this.lonRad = vs.endLon;
      this.latRad = vs.endLat;
      this.feetHeight = vs.ledgeHeight;
      this.targetGroundHeight = vs.ledgeHeight;
      this.verticalVelocity = 0;
      this.isGrounded = true;
      this.hasGroundLock = true;
      this.vaultState = null;
    }
  }

  /**
   * Attempts horizontal movement in camera-relative meters (forward, right).
   * Enforces strict wall collision with forward shoulder clearance:
   *  - Grounded: auto walk-up <= 1/3 player height (HUMAN.MAX_STEP_UP * scale = 60 cm at 180 cm)
   *  - Airborne: clear ledges up to +26 cm above mid-air feet so jumping lands cleanly on top
   *  - Taller obstacles: bump solidly and slide smoothly along wall (including angled walls)
   */
  _tryMoveWithWallSlide(dForward, dRight) {
    const s = this.scale;
    const exclude = this.avatar.getExcludedObjects();
    const maxStep = (this.isGrounded ? HUMAN.MAX_STEP_UP : 0.26) * s;
    const bodyRadius = HUMAN.BODY_RADIUS * s;

    const tryCandidate = (fOff, rOff) => {
      const dist = Math.hypot(fOff, rOff);
      if (dist < 1e-6) return { ok: false };

      // 1. Check forward shoulder/body clearance first so you bump BEFORE clipping inside walls!
      const dirF = fOff / dist;
      const dirR = rOff / dist;
      const bodyStep = this._stepGeodesic(fOff + dirF * bodyRadius, rOff + dirR * bodyRadius, 0);
      const bodyH = this.world.sampleGroundHeight(bodyStep.carto, exclude, this.feetHeight);

      // Smooth shoreline water entry: if stepping toward/into water, forgive noisy photogrammetry
      // shoreline rocks/curbs up to 1.25 m so you NEVER get stuck or forced to jump into water!
      let shoreForgive = false;
      let waterTargetH = null;
      if (this.water && s <= 2.6) {
        const wProbe = this.water.getWaterInfoAt(
          Cesium.Math.toDegrees(bodyStep.carto.latitude),
          Cesium.Math.toDegrees(bodyStep.carto.longitude)
        );
        if (wProbe && Number.isFinite(wProbe.surfaceHeight)) {
          shoreForgive = true;
          waterTargetH = wProbe.surfaceHeight;
        }
      }
      const effectiveMaxStep = shoreForgive ? Math.max(maxStep, 1.25 * s) : maxStep;

      if (Number.isFinite(bodyH) && (bodyH - this.feetHeight) > effectiveMaxStep) {
        // Only block if it's genuinely a tall solid wall/building well above the water surface
        if (!shoreForgive || bodyH > waterTargetH + 1.35 * s) {
          return { ok: false };
        }
      }

      // 2. Check exact destination foot position
      const footStep = this._stepGeodesic(fOff, rOff, 0);
      const nextLon = footStep.carto.longitude;
      const nextLat = footStep.carto.latitude;

      // Enforce solid collision on generated house walls & closed doors (walkthrough when open!)
      if (
        this.world.interiors &&
        s <= 2.2 &&
        this.world.interiors.isMoveBlocked(this.latRad, this.lonRad, nextLat, nextLon, this.feetHeight)
      ) {
        return { ok: false };
      }

      const footH = this.world.sampleGroundHeight(footStep.carto, exclude, this.feetHeight);
      if (Number.isFinite(footH) && (footH - this.feetHeight) > effectiveMaxStep) {
        if (!shoreForgive || footH > waterTargetH + 1.35 * s) {
          return { ok: false };
        }
      }

      const resolvedGroundH = shoreForgive && Number.isFinite(waterTargetH)
        ? Math.min(Number.isFinite(footH) ? footH : waterTargetH, waterTargetH)
        : (Number.isFinite(footH) ? footH : undefined);

      return {
        ok: true,
        lonRad: nextLon,
        latRad: nextLat,
        nextForward: footStep.nextForward,
        groundHeight: resolvedGroundH,
        movedDist: dist,
      };
    };

    // 1. Try full intended movement
    const full = tryCandidate(dForward, dRight);
    if (full.ok) return full;

    // 2. Slide along camera-forward axis (when moving diagonally)
    if (Math.abs(dForward) > 0.0001 && Math.abs(dRight) > 0.0001) {
      const slideF = tryCandidate(dForward, 0);
      if (slideF.ok) return slideF;
    }

    // 3. Slide along camera-right/strafe axis (when moving diagonally)
    if (Math.abs(dRight) > 0.0001 && Math.abs(dForward) > 0.0001) {
      const slideR = tryCandidate(0, dRight);
      if (slideR.ok) return slideR;
    }

    // 4. Smooth tangent wall-slide ONLY when hitting an angled wall (asymmetric sides).
    // If hitting a wall head-on (both sides equal), stop squarely so you bump cleanly!
    const speed = Math.hypot(dForward, dRight) * 0.65;
    if (speed > 0.001) {
      const baseAngle = Math.atan2(dRight, dForward);
      const rightSlide = tryCandidate(Math.cos(baseAngle + 0.85) * speed, Math.sin(baseAngle + 0.85) * speed);
      const leftSlide = tryCandidate(Math.cos(baseAngle - 0.85) * speed, Math.sin(baseAngle - 0.85) * speed);
      if (rightSlide.ok && !leftSlide.ok) return rightSlide;
      if (leftSlide.ok && !rightSlide.ok) return leftSlide;
    }

    // Solidly blocked — bump into wall cleanly without moving or teleporting!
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
      offForward = (0.14 + 0.14 * downLook + 0.14 * this.crouchAmount + 0.34 * this.swimBlend * this.swimMoveBlend) * s;
      offUp += (0.04 * downLook + 0.14 * this.swimBlend) * s;
    } else {
      // 3rd-person over-the-shoulder / behind proportionally scaled avatar
      // Smoothly pull camera closer when walking inside a house so exterior walls don't block view!
      const insideHouse = Boolean(this.world.interiors?.isPlayerInsideHouse?.(this));
      const targetDist = (insideHouse ? 1.25 : HUMAN.THIRD_PERSON_DIST) * s;
      this._smoothThirdDist = Number.isFinite(this._smoothThirdDist)
        ? Cesium.Math.lerp(this._smoothThirdDist, targetDist, 0.14)
        : targetDist;
      const dist = this._smoothThirdDist;
      const horizBack = dist * Math.cos(this.pitchRad * 0.65);
      const vertBack = -dist * Math.sin(this.pitchRad * 0.65);

      offForward = -horizBack;
      offUp = eyeHeight + HUMAN.THIRD_PERSON_LIFT * s + Math.max(-0.9 * s, vertBack);
      // Keep 3P camera cleanly above the water waves while swimming!
      if (this.swimBlend > 0.05) {
        const minCamUp = (this.waterSurfaceH - this.feetHeight) + 0.55 * s;
        if (offUp < minCamUp) {
          offUp = Cesium.Math.lerp(offUp, minCamUp, this.swimBlend);
        }
      }
    }

    const camPos = this._camPosScratch;
    // Subtle physical camera shake during combat impacts
    let shakeR = 0;
    let shakeU = 0;
    if (this.cameraShake > 0.01) {
      const amp = this.cameraShake * this.cameraShake * 0.14 * s;
      const t = performance.now() * 0.045;
      shakeR = Math.sin(t * 2.3) * amp;
      shakeU = Math.cos(t * 3.1) * amp * 0.85;
    }
    camPos.x = origin.x + right.x * (offRight + shakeR) + forward.x * offForward + up.x * (offUp + shakeU);
    camPos.y = origin.y + right.y * (offRight + shakeR) + forward.y * offForward + up.y * (offUp + shakeU);
    camPos.z = origin.z + right.z * (offRight + shakeR) + forward.z * offForward + up.z * (offUp + shakeU);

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

  /**
   * Launch a smooth 1P & 3P cinematic backpack animation:
   *   - 'open'         : Take off backpack -> unzip flap wide open -> zoom into bag (1.25 s)
   *   - 'close'        : Zip flap shut -> sling backpack smoothly back onto shoulders (0.72 s)
   *   - 'drone_deploy' : Lift 3D FPV quadcopter out -> crouch & set on ground -> put on FPV Goggles & Radio -> camera into drone! (1.95 s)
   */
  startBackpackAnimation(type, onComplete = null, opts = {}) {
    const durations = { open: 1.25, close: 0.72, drone_deploy: 1.95 };
    this.backpackAnim = {
      type,
      elapsed: 0,
      duration: durations[type] || 1.0,
      u: 0,
      zipPlayed: false,
      tapPlayed: false,
      startDroneLocal: opts?.startDroneLocal || null,
      onComplete,
    };
  }

  cancelBackpackAnimation() {
    this.backpackAnim = null;
  }

  /**
   * Called every frame by FpvDroneManager while flying so the standing pilot stays
   * 100% VISIBLE (even if launched from 1P!) wearing FPV Goggles & holding the FPV Radio Controller!
   */
  updatePilotAvatarForDrone(dt, sticks = null) {
    this.avatar.setFirstPersonMode(false);
    this.avatar.setVisible(true);
    const { up, forward } = this._getSurfaceFrame();
    this.avatar.update(
      this.lonRad,
      this.latRad,
      this.feetHeight,
      forward,
      up,
      this.walkPhase,
      0,
      0,
      this.scale,
      null,
      null,
      null,
      { type: 'fpv_pilot', sticks: sticks || { yaw: 0, pitch: 0, roll: 0, throttle: 0.22 } }
    );
  }

  _stepBackpackAnim(dt) {
    const anim = this.backpackAnim;
    if (!anim) return;

    anim.elapsed += dt;
    const u = Math.min(1, anim.elapsed / anim.duration);
    anim.u = u;

    // Trigger authentic foley audio at exact animation key moments
    if (anim.type === 'open' && !anim.zipPlayed && u >= 0.42) {
      anim.zipPlayed = true;
      this.audio?.playZipper(true);
    } else if (anim.type === 'close' && !anim.zipPlayed && u >= 0.08) {
      anim.zipPlayed = true;
      this.audio?.playZipper(false);
    } else if (anim.type === 'drone_deploy' && !anim.tapPlayed && u >= 0.72) {
      anim.tapPlayed = true;
      this.audio?.playLand(1.2);
    }

    const s = this.scale;
    const { origin, up, forward, right } = this._getSurfaceFrame();
    const poseType =
      anim.type === 'open' ? 'backpack_open' :
      anim.type === 'close' ? 'backpack_close' :
      'drone_deploy';

    this.avatar.setFirstPersonMode(this.viewMode === '1p');
    this.avatar.setVisible(true);
    this.avatar.update(
      this.lonRad,
      this.latRad,
      this.feetHeight,
      forward,
      up,
      this.walkPhase,
      0,
      0,
      s,
      null,
      null,
      null,
      { type: poseType, u, startDroneLocal: anim.startDroneLocal }
    );

    // ── Cinematic Camera Choreography (Looks Gorgeous in BOTH 1P AND 3P!) ──
    const lerp = Cesium.Math.lerp;
    const smooth = (t) => {
      const c = Math.max(0, Math.min(1, t));
      return c * c * (3 - 2 * c);
    };

    const camPos = this._camPosScratch;
    const camDir = this._camDirScratch;
    const camUp = this._camUpScratch;

    const setCameraLocal = (cX, cY, cZ, tX, tY, tZ) => {
      camPos.x = origin.x + right.x * (cX * s) + forward.x * (cY * s) + up.x * (cZ * s);
      camPos.y = origin.y + right.y * (cX * s) + forward.y * (cY * s) + up.y * (cZ * s);
      camPos.z = origin.z + right.z * (cX * s) + forward.z * (cY * s) + up.z * (cZ * s);

      const tx = origin.x + right.x * (tX * s) + forward.x * (tY * s) + up.x * (tZ * s);
      const ty = origin.y + right.y * (tX * s) + forward.y * (tY * s) + up.y * (tZ * s);
      const tz = origin.z + right.z * (tX * s) + forward.z * (tY * s) + up.z * (tZ * s);

      camDir.x = tx - camPos.x;
      camDir.y = ty - camPos.y;
      camDir.z = tz - camPos.z;
      Cesium.Cartesian3.normalize(camDir, camDir);

      // Build clean horizon-level orthogonal up vector
      const side = Cesium.Cartesian3.cross(camDir, up, new Cesium.Cartesian3());
      if (Cesium.Cartesian3.magnitudeSquared(side) > 1e-6) {
        Cesium.Cartesian3.normalize(side, side);
        Cesium.Cartesian3.cross(side, camDir, camUp);
        Cesium.Cartesian3.normalize(camUp, camUp);
      } else {
        Cesium.Cartesian3.clone(up, camUp);
      }
      this.viewer.camera.setView(this._viewDestOptions);
    };

    const is1P = this.viewMode === '1p';

    if (anim.type === 'open' || anim.type === 'close') {
      const p = anim.type === 'close' ? 1 - u : u;
      if (is1P) {
        // 1P: Eyes look smoothly down into your hands as you open the real 3D hollow backpack!
        const kLook = smooth(Math.min(1, p / 0.72));
        const kZoom = smooth(Math.max(0, (p - 0.72) / 0.28));
        const cY = lerp(0.14, 0.14, kZoom);
        const cZ = lerp(HUMAN.EYE_HEIGHT, 1.62, kLook);
        const tY = lerp(2.0, 0.43, kLook);
        const tZ = lerp(HUMAN.EYE_HEIGHT - 0.1, 1.22, kLook);
        setCameraLocal(0, cY, cZ, 0, tY, tZ);
      } else {
        // 3P: Smoothly orbit from behind -> directly over the open 3D hollow backpack (zero jump into physics mode!)
        const kOrb = smooth(Math.min(1, p / 0.70));
        const kZoom = smooth(Math.max(0, (p - 0.70) / 0.30));
        const ang = lerp(Math.PI, 0.42, kOrb);
        const rad = lerp(HUMAN.THIRD_PERSON_DIST, 1.65, kOrb);
        const cX = lerp(Math.sin(ang) * rad, 0.0, kZoom);
        const cY = lerp(Math.cos(ang) * rad, 0.14, kZoom);
        const cZ = lerp(lerp(1.80, 1.68, kOrb), 1.62, kZoom);
        const tY = lerp(0.0, 0.43, kOrb);
        const tZ = lerp(1.32, 1.22, kOrb);
        setCameraLocal(cX, cY, cZ, 0, tY, tZ);
      }
    } else if (anim.type === 'drone_deploy') {
      if (is1P) {
        // 1P: Watch hands lift drone from bag -> crouch down to ground -> stand up -> glide straight into drone nose FPV lens!
        if (u < 0.76) {
          const crouchK = u < 0.34 ? 0 : smooth((u - 0.34) / 0.42);
          const cZ = lerp(1.64, 1.06, crouchK);
          const tY = lerp(0.45, 1.35, crouchK);
          const tZ = lerp(1.32, 0.14, crouchK);
          setCameraLocal(0, 0.16, cZ, 0, tY, tZ);
        } else {
          const diveK = smooth((u - 0.76) / 0.24);
          const cY = lerp(0.16, 1.45, diveK);
          const cZ = lerp(1.18, 0.18, diveK);
          const tY = lerp(1.35, 6.0, diveK);
          const tZ = lerp(0.14, 1.85, diveK); // Matches 24° FPV uptilt seamlessly!
          setCameraLocal(0, cY, cZ, 0, tY, tZ);
        }
      } else {
        // 3P: Hero side-front view of taking drone out, crouching to set down, putting on goggles & controller -> fly into drone lens!
        if (u < 0.76) {
          const k = smooth(u / 0.76);
          const cX = lerp(0.95, 1.55, k);
          const cY = lerp(1.65, 1.25, k);
          const cZ = lerp(1.58, 1.12, k);
          const tY = lerp(0.40, 0.88, k);
          const tZ = lerp(1.22, 0.45, k);
          setCameraLocal(cX, cY, cZ, 0, tY, tZ);
        } else {
          const diveK = smooth((u - 0.76) / 0.24);
          const cX = lerp(1.55, 0.0, diveK);
          const cY = lerp(1.25, 1.46, diveK);
          const cZ = lerp(1.12, 0.18, diveK);
          const tY = lerp(0.88, 6.0, diveK);
          const tZ = lerp(0.45, 1.85, diveK);
          setCameraLocal(cX, cY, cZ, 0, tY, tZ);
        }
      }
    }

    if (u >= 1) {
      const cb = anim.onComplete;
      this.backpackAnim = null;
      cb?.();
    }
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
