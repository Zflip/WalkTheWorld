/**
 * WalkTheWorld — 180 cm First-Person & Third-Person Human Physics Controller
 * Manages WGS84 ENU movement, ground clamping on Google 3D Tiles, wall sliding,
 * realistic jump gravity, crouch, stride head-bob, step counter, and landing flow.
 */

import { HUMAN, SIZE_LIMITS, formatLength, formatSpeedKmh } from './config.js';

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

    // Look orientation
    this.headingRad = 0;  // 0 = North, PI/2 = East
    this.pitchRad = 0;    // Radians, clamped [-80°, +80°]

    // Physics state
    this.verticalVelocity = 0;
    this.isGrounded = true;
    this.crouchAmount = 0;     // Smoothly interpolated 0..1
    this.walkPhase = 0;
    this.currentSpeedMs = 0;
    this.distanceWalked = 0;
    this.steps = 0;

    // Modes & Settings
    this.viewMode = '1p';      // '1p' | '3p'
    this.flyMode = false;
    this.speedMultiplier = 1.0;
    this.headBobEnabled = true;

    // Dynamic Player Size Scaling (1.0 = 180 cm, up to 833,333× = 1,500 km planetary giant)
    this.scale = 1.0;
    this.targetScale = 1.0;
    this.onScaleChange = null;

    // Streaming/Landing state (when teleporting to a new Google 3D location)
    this.landingState = null;
    this.postLandingRefineUntil = 0;
    this._teleportToken = 0;
    this.onStatusChange = null;

    // Frame throttling for scene.sampleHeight
    this._sampleFrameCounter = 0;
    this._enuScratch = new Cesium.Matrix4();
    this._originScratch = new Cesium.Cartesian3();
  }

  /**
   * Teleport to a target lat/lon (degrees).
   * In Google 3D Maps mode, hovers above the street while highest-LOD 3D tiles stream in,
   * continuously tracks refining street height during descent, and keeps clamping for
   * several seconds after touchdown so you never end up underground as detail loads in.
   */
  teleport(latDeg, lonDeg, headingDeg = 0, approxHeight = 15) {
    this._teleportToken++;
    const token = this._teleportToken;

    this.latRad = Cesium.Math.toRadians(latDeg);
    this.lonRad = Cesium.Math.toRadians(lonDeg);
    this.headingRad = Cesium.Math.toRadians(headingDeg);
    this.pitchRad = Cesium.Math.toRadians(-6);
    this.verticalVelocity = 0;
    this.crouchAmount = 0;
    this.flyMode = false;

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
    this.avatar.setVisible(mode === '3p');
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
      const headingDeg = Cesium.Math.toDegrees(this.headingRad);
      this.teleport(latDeg, lonDeg, headingDeg, Math.max(0, this.feetHeight));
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
    this.headingRad = (this.headingRad + deltaYawRad) % (Math.PI * 2);
    if (this.headingRad < 0) this.headingRad += Math.PI * 2;

    const maxPitch = Cesium.Math.toRadians(80);
    this.pitchRad = Cesium.Math.clamp(this.pitchRad + deltaPitchRad, -maxPitch, maxPitch);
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

    const sinH = Math.sin(this.headingRad);
    const cosH = Math.cos(this.headingRad);

    // Local ENU horizontal step (meters)
    const dEast = (moveFwd * sinH + moveRight * cosH) * maxSpeed * safeDt;
    const dNorth = (moveFwd * cosH - moveRight * sinH) * maxSpeed * safeDt;

    if (this.flyMode) {
      this._updateFlyMovement(safeDt, dEast, dNorth, input, maxSpeed);
    } else {
      this._updateWalkMovement(safeDt, dEast, dNorth, input, mag);
    }

    // Update proportionally scaled 3D Avatar (for 3rd-person view)
    const scaledWalk = HUMAN.WALK_SPEED * s;
    const speedRatio = this.flyMode ? 0 : Math.min(this.currentSpeedMs / Math.max(scaledWalk, 0.01), 1.5);
    this.avatar.update(
      this.lonRad,
      this.latRad,
      this.feetHeight,
      this.headingRad,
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

  _updateFlyMovement(dt, dEast, dNorth, input, maxSpeed) {
    const vertInput = (input.jumpHeld ? 1 : 0) - (input.crouch ? 1 : 0);
    const dUp = vertInput * maxSpeed * 0.75 * dt;

    const moved = this._offsetPositionENU(dEast, dNorth, dUp);
    this.lonRad = moved.longitude;
    this.latRad = moved.latitude;
    this.feetHeight = moved.height;
    this.currentSpeedMs = Math.hypot(dEast, dNorth, dUp) / Math.max(dt, 0.001);
  }

  _updateWalkMovement(dt, dEast, dNorth, input, inputMag) {
    const s = this.scale;
    const movingHorizontally = Math.hypot(dEast, dNorth) > 0.0001;
    let actualStepMeters = 0;

    if (movingHorizontally) {
      // At regional/planetary giant scale (> 150×), stride effortlessly across Earth's surface
      // without being blocked by buildings/mountains or slow per-frame depth picks.
      if (s > 150) {
        const nextCarto = this._offsetPositionENU(dEast, dNorth, 0);
        this.lonRad = nextCarto.longitude;
        this.latRad = nextCarto.latitude;
        actualStepMeters = Math.hypot(dEast, dNorth);
        // Settle gently toward sea-level ellipsoid when striding across oceans/continents
        this._sampleFrameCounter++;
        if (this._sampleFrameCounter >= 8) {
          this._sampleFrameCounter = 0;
          const h = this.world.sampleGroundHeight(nextCarto, this.avatar.getExcludedObjects(), this.feetHeight);
          this.targetGroundHeight = Number.isFinite(h) ? Math.max(0, h) : 0;
          this.hasGroundLock = true;
        }
      } else {
        const res = this._tryMoveWithWallSlide(dEast, dNorth);
        this.lonRad = res.lonRad;
        this.latRad = res.latRad;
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
      // Continuously re-check ground while standing (more frequently right after landing/shrinking)
      // so newly streamed high-LOD 3D tiles never leave the player underground.
      const isRefining = performance.now() < this.postLandingRefineUntil;
      const checkInterval = isRefining ? 6 : 12;
      this._sampleFrameCounter++;
      if (this._sampleFrameCounter >= checkInterval) {
        this._sampleFrameCounter = 0;
        const carto = new Cesium.Cartographic(this.lonRad, this.latRad, 0);
        const h = this.world.sampleGroundHeight(carto, this.avatar.getExcludedObjects(), this.feetHeight);
        if (Number.isFinite(h)) {
          const delta = h - this.feetHeight;
          const maxUpLift = Math.max(45, 45 * s);
          // If higher-LOD street tile loaded ABOVE our feet (underground), always lift back onto surface!
          if (delta > 0.05 && delta < maxUpLift) {
            this.targetGroundHeight = h;
            this.hasGroundLock = true;
            if (delta > 1.5 * s && this.isGrounded) {
              this.feetHeight = h;
            }
          } else if (delta < -0.05 && (isRefining || s > 2 ? delta > -Math.max(30, 30 * s) : delta > -3.5)) {
            this.targetGroundHeight = h;
            this.hasGroundLock = true;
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
   * Attempts horizontal movement in ENU meters.
   * Samples the target ground height; if there's a steep wall (> MAX_STEP_UP * scale),
   * tries sliding along East-only or North-only so walking along buildings feels smooth.
   */
  _tryMoveWithWallSlide(dEast, dNorth) {
    const exclude = this.avatar.getExcludedObjects();
    const maxStep = HUMAN.MAX_STEP_UP * this.scale;

    const tryCandidate = (eOff, nOff) => {
      const nextCarto = this._offsetPositionENU(eOff, nOff, 0);
      const sampled = this.world.sampleGroundHeight(nextCarto, exclude, this.feetHeight);

      if (!Number.isFinite(sampled)) {
        // Tile hasn't loaded yet under target point: allow walking safely at current height
        return { ok: true, lonRad: nextCarto.longitude, latRad: nextCarto.latitude, groundHeight: undefined };
      }

      const deltaH = sampled - this.feetHeight;
      // Allow climbing steps/curbs/buildings up to maxStep (scales with player height!)
      if (deltaH > maxStep) {
        return { ok: false };
      }

      return { ok: true, lonRad: nextCarto.longitude, latRad: nextCarto.latitude, groundHeight: sampled };
    };

    // 1. Try full diagonal move
    const full = tryCandidate(dEast, dNorth);
    if (full.ok) {
      return { ...full, movedDist: Math.hypot(dEast, dNorth) };
    }

    // 2. Slide along East axis
    const slideE = tryCandidate(dEast, 0);
    if (slideE.ok && Math.abs(dEast) > 0.0001) {
      return { ...slideE, movedDist: Math.abs(dEast) };
    }

    // 3. Slide along North axis
    const slideN = tryCandidate(0, dNorth);
    if (slideN.ok && Math.abs(dNorth) > 0.0001) {
      return { ...slideN, movedDist: Math.abs(dNorth) };
    }

    // Blocked on both axes
    return { lonRad: this.lonRad, latRad: this.latRad, groundHeight: undefined, movedDist: 0 };
  }

  _offsetPositionENU(dEast, dNorth, dUp) {
    Cesium.Cartesian3.fromRadians(
      this.lonRad,
      this.latRad,
      this.feetHeight,
      undefined,
      this._originScratch
    );
    Cesium.Transforms.eastNorthUpToFixedFrame(this._originScratch, undefined, this._enuScratch);

    const localOffset = new Cesium.Cartesian3(dEast, dNorth, dUp);
    const nextCartesian = Cesium.Matrix4.multiplyByPoint(
      this._enuScratch,
      localOffset,
      new Cesium.Cartesian3()
    );
    const carto = Cesium.Cartographic.fromCartesian(nextCartesian);
    if (!carto) {
      return new Cesium.Cartographic(this.lonRad, this.latRad, this.feetHeight + dUp);
    }
    // Preserve feetHeight along Earth's curved surface so giant steps wrap smoothly around the globe
    carto.height = this.feetHeight + dUp;
    return carto;
  }

  getCurrentEyeHeightMeters() {
    return Cesium.Math.lerp(HUMAN.EYE_HEIGHT, HUMAN.CROUCH_EYE_HEIGHT, this.crouchAmount) * this.scale;
  }

  _applyCamera(bobX, bobY) {
    const s = this.scale;
    const eyeHeight = this.getCurrentEyeHeightMeters();
    const sinH = Math.sin(this.headingRad);
    const cosH = Math.cos(this.headingRad);

    // Dynamically adjust frustum clip planes & fog so both 180 cm curbs and 1,500 km planetary views stay crisp
    const frustum = this.viewer.camera.frustum;
    frustum.near = Math.max(0.1, eyeHeight * 0.045);
    frustum.far = Math.max(150000, eyeHeight * 400);
    if (this.viewer.scene.fog) {
      this.viewer.scene.fog.density = 0.00018 / Math.max(1, Math.pow(s, 0.85));
    }

    let camEast = 0;
    let camNorth = 0;
    let camUp = eyeHeight + bobY;

    if (this.viewMode === '1p') {
      // Right vector in ENU is (cosH, -sinH)
      camEast = bobX * cosH;
      camNorth = -bobX * sinH;
    } else {
      // 3rd-person over-the-shoulder / behind proportionally scaled avatar
      const dist = HUMAN.THIRD_PERSON_DIST * s;
      const horizBack = dist * Math.cos(this.pitchRad * 0.65);
      const vertBack = -dist * Math.sin(this.pitchRad * 0.65);

      camEast = -sinH * horizBack;
      camNorth = -cosH * horizBack;
      camUp = eyeHeight + HUMAN.THIRD_PERSON_LIFT * s + Math.max(-0.9 * s, vertBack);
    }

    Cesium.Cartesian3.fromRadians(
      this.lonRad,
      this.latRad,
      this.feetHeight,
      undefined,
      this._originScratch
    );
    Cesium.Transforms.eastNorthUpToFixedFrame(this._originScratch, undefined, this._enuScratch);

    const camPos = Cesium.Matrix4.multiplyByPoint(
      this._enuScratch,
      new Cesium.Cartesian3(camEast, camNorth, camUp),
      new Cesium.Cartesian3()
    );

    this.viewer.camera.setView({
      destination: camPos,
      orientation: {
        heading: this.headingRad,
        pitch: this.pitchRad,
        roll: 0.0,
      },
    });
  }

  getTelemetry() {
    const headingDeg = ((Cesium.Math.toDegrees(this.headingRad) % 360) + 360) % 360;
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const dir = dirs[Math.round(headingDeg / 45) % 8];

    return {
      heightText: formatLength(this.getHeightMeters()),
      eyeHeightText: formatLength(this.getCurrentEyeHeightMeters()),
      speedText: formatSpeedKmh(this.currentSpeedMs * 3.6),
      scale: this.scale,
      steps: this.steps,
      elevationM: Math.round(this.feetHeight),
      headingDeg: Math.round(headingDeg).toString().padStart(3, '0'),
      headingDir: dir,
      latDeg: Cesium.Math.toDegrees(this.latRad),
      lonDeg: Cesium.Math.toDegrees(this.lonRad),
    };
  }
}
