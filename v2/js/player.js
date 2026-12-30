/**
 * WalkTheWorld V2 — Pole-Safe 180 cm <-> 1,500 km Player Controller
 *
 *   - Floating-origin local ENU movement with automatic seamless re-anchoring every 550 m
 *   - True great-circle transport (`transportOnGlobe`) so giant-scale walking over North/South
 *     poles goes dead-straight with ZERO polar veering or spinning!
 *   - Wall bump + step-up (<= 1/3 height) + jump + automatic smooth ledge vaulting!
 *   - Instant pixel-accurate land <-> swimming transitions driven by OpenFreeMap Vector MapData!
 *   - 3rd-person default view (V toggles 1P with full body visible looking down!)
 */

import * as THREE from 'three';
import { HUMAN, SIZE_LIMITS, formatLength, formatSpeedKmh } from './config.js';
import { buildEnuBasis, transportOnGlobe, WGS84_A } from './geo.js?v=3';

export class PlayerControllerV2 {
  constructor(engine, avatar, mapData, water, audio = null) {
    this.engine = engine;
    this.avatar = avatar;
    this.mapData = mapData;
    this.water = water;
    this.audio = audio;

    // Geodetic coordinates
    this.latDeg = 37.7955;
    this.lonDeg = -122.3937;
    this.elevationM = 8;

    // Pole-safe ECEF forward unit vector + local pitch
    this.fwdEcef = { x: 0, y: 0, z: 1 };
    this.headingRad = 0; // Derived clockwise from North for HUD/avatar
    this.pitchRad = THREE.MathUtils.degToRad(-8);

    // Local Three.js position relative to engine floating origin
    this.localPos = new THREE.Vector3(0, 0, 0);

    // Scale (1.0 = 180 cm human -> up to 833,333x = 1,500 km giant!)
    this.scale = 1.0;
    this.targetScale = 1.0;
    this.speedMultiplier = 1.0;
    this.viewMode = '3p'; // Default 3P view!
    this.flyMode = false;
    this.headBobEnabled = true;

    // Kinematics
    this.verticalVel = 0;
    this.isGrounded = false;
    this.hasGroundLock = false;
    this.crouchAmount = 0;
    this.currentSpeedMs = 0;
    this.walkPhase = 0;
    this.steps = 0;
    this._stepDistAccum = 0;
    this._lastStepHalf = 0;

    // Smooth swimming & ledge vault state
    this.isSwimming = false;
    this.swimBlend = 0;
    this.swimPhase = 0;
    this.vaultState = null;

    // Current real-world surface from OpenFreeMap Vector MapData!
    this.currentSurface = {
      ready: false,
      type: 'land',
      label: 'Land',
      icon: '🌍',
      isWater: false,
      isForest: false,
      isRoad: false,
      isBuilding: false,
      isLand: true,
    };

    this._groundProbeTimer = 0;
    this._landingTimer = 0;
    this._postLandingRefineUntil = 0;
    this._scaleRefineUntil = 0;
    this._lastValidGroundY = undefined;
    this._camPosScratch = new THREE.Vector3();
    this._camTargetScratch = new THREE.Vector3();
    this._rayOrigin = new THREE.Vector3();
    this._rayDir = new THREE.Vector3();
    this._setHeadingFromDeg(0);
  }

  _setHeadingFromDeg(deg) {
    const rad = THREE.MathUtils.degToRad(deg);
    const { east, north } = buildEnuBasis(this.latDeg, this.lonDeg);
    const s = Math.sin(rad);
    const c = Math.cos(rad);
    this.fwdEcef = {
      x: east.x * s + north.x * c,
      y: east.y * s + north.y * c,
      z: east.z * s + north.z * c,
    };
    this.headingRad = rad;
  }

  _syncHeadingFromEcef() {
    const { east, north } = buildEnuBasis(this.latDeg, this.lonDeg);
    const eDot = this.fwdEcef.x * east.x + this.fwdEcef.y * east.y + this.fwdEcef.z * east.z;
    const nDot = this.fwdEcef.x * north.x + this.fwdEcef.y * north.y + this.fwdEcef.z * north.z;
    if (Math.hypot(eDot, nDot) > 1e-6) {
      this.headingRad = Math.atan2(eDot, nDot);
    }
  }

  teleport(latDeg, lonDeg, headingDeg = 0) {
    this.latDeg = Math.max(-89.99, Math.min(89.99, latDeg));
    this.lonDeg = ((lonDeg + 180) % 360 + 360) % 360 - 180;
    this.elevationM = 20;
    this.scale = 1.0;
    this.targetScale = 1.0;
    this.flyMode = false;
    this.verticalVel = 0;
    this.isGrounded = false;
    this.hasGroundLock = false;
    this.vaultState = null;
    this.isSwimming = false;
    this.swimBlend = 0;
    this._landingTimer = 6.0;
    this._postLandingRefineUntil = performance.now() + 5500;
    this._scaleRefineUntil = 0;
    this._cachedGroundY = undefined;
    this._lastValidGroundY = undefined;
    this.pitchRad = THREE.MathUtils.degToRad(-14);

    this.water?.resetWaterLevel();
    this.engine.recenterOrigin(this.latDeg, this.lonDeg, 0);
    this.localPos.set(0, 120, 0); // Elevated hover while detailed street 3D tiles stream directly underneath!
    this._setHeadingFromDeg(headingDeg);
    this.mapData.updateForLocation(this.latDeg, this.lonDeg, true);
  }

  scaleBy(factor) {
    const nextH = THREE.MathUtils.clamp(
      this.targetScale * HUMAN.TOTAL_HEIGHT * factor,
      SIZE_LIMITS.MIN_HEIGHT_M,
      SIZE_LIMITS.MAX_HEIGHT_M
    );
    this.targetScale = nextH / HUMAN.TOTAL_HEIGHT;
    // Keep high-altitude ground lock active while Google 3D Tiles transitions LODs (longer when scaling down!)
    this._scaleRefineUntil = Math.max(this._scaleRefineUntil, performance.now() + (factor < 1 ? 4500 : 2800));
  }

  resetToHumanSize() {
    this.targetScale = 1.0;
    this._scaleRefineUntil = Math.max(this._scaleRefineUntil, performance.now() + 4500);
  }

  toggleViewMode() {
    this.viewMode = this.viewMode === '3p' ? '1p' : '3p';
    this.avatar.setFirstPersonMode(this.viewMode === '1p');
    return this.viewMode;
  }

  toggleFlyMode() {
    this.flyMode = !this.flyMode;
    this.verticalVel = 0;
    return this.flyMode;
  }

  snapToGround() {
    const probeTop = Math.max(this.localPos.y + 400, 9500);
    const gY = this.engine.pickGroundLocalY(this.localPos.x, this.localPos.z, probeTop, probeTop + 12000);
    if (Number.isFinite(gY)) {
      this.localPos.y = gY;
      this._cachedGroundY = gY;
      this._lastValidGroundY = gY;
      this.verticalVel = 0;
      this.isGrounded = true;
      this.hasGroundLock = true;
      this._landingTimer = 0;
      return true;
    }
    return false;
  }

  addLookDelta(dYawRad, dPitchRad) {
    // Rotate pole-safe fwdEcef around local surface normal (zero pole snapping!)
    const { east, north, up } = buildEnuBasis(this.latDeg, this.lonDeg);
    const cosY = Math.cos(dYawRad);
    const sinY = Math.sin(dYawRad);
    // Right vector = fwd x up
    const fx = this.fwdEcef.x, fy = this.fwdEcef.y, fz = this.fwdEcef.z;
    const rx = fy * up.z - fz * up.y;
    const ry = fz * up.x - fx * up.z;
    const rz = fx * up.y - fy * up.x;
    let nx = fx * cosY + rx * sinY;
    let ny = fy * cosY + ry * sinY;
    let nz = fz * cosY + rz * sinY;
    const len = Math.hypot(nx, ny, nz) || 1;
    this.fwdEcef = { x: nx / len, y: ny / len, z: nz / len };

    const eDot = this.fwdEcef.x * east.x + this.fwdEcef.y * east.y + this.fwdEcef.z * east.z;
    const nDot = this.fwdEcef.x * north.x + this.fwdEcef.y * north.y + this.fwdEcef.z * north.z;
    if (Math.hypot(eDot, nDot) > 1e-6) this.headingRad = Math.atan2(eDot, nDot);

    const maxDown = this.viewMode === '1p' ? THREE.MathUtils.degToRad(88) : THREE.MathUtils.degToRad(78);
    this.pitchRad = THREE.MathUtils.clamp(this.pitchRad + dPitchRad, -maxDown, THREE.MathUtils.degToRad(80));
  }

  update(dt, input) {
    const safeDt = Math.min(dt, 0.05);

    // 1. Smooth logarithmic scale interpolation (180 cm <-> 1,500 km)
    const logCur = Math.log(Math.max(1, this.scale));
    const logTgt = Math.log(Math.max(1, this.targetScale));
    const isScalingNow = Math.abs(logCur - logTgt) > 0.008;
    if (isScalingNow) {
      this._scaleRefineUntil = Math.max(this._scaleRefineUntil, performance.now() + 1800);
    }
    this.scale = Math.exp(THREE.MathUtils.lerp(logCur, logTgt, Math.min(1, safeDt * 9.5)));
    const s = this.scale;

    // When entering giant scale (> 25x), immediately center floating origin cleanly at player's lat/lon
    // so horizontal offset never shifts ground rays or Earth curvature calculations!
    if (s > 25 && (Math.abs(this.localPos.x) > 1.0 || Math.abs(this.localPos.z) > 1.0)) {
      const geoNow = this.engine.localToGeodetic(this.localPos.x, this.localPos.y, this.localPos.z);
      this.latDeg = geoNow.latDeg;
      this.lonDeg = geoNow.lonDeg;
      this.elevationM = geoNow.height;
      this.engine.recenterOrigin(this.latDeg, this.lonDeg, 0);
      this.localPos.set(0, Math.max(-450, geoNow.height), 0);
      this._cachedGroundY = undefined;
    }

    // 2. Sample pixel-accurate real-world surface at player's exact lat/lon!
    this.currentSurface = this.mapData.sampleSurface(this.latDeg, this.lonDeg);

    // 3. Smooth crouch interpolation
    const wantCrouch = !this.flyMode && !this.isSwimming && Boolean(input.crouch);
    this.crouchAmount = THREE.MathUtils.lerp(this.crouchAmount, wantCrouch ? 1 : 0, Math.min(1, safeDt * 12));

    // 4. Active Ledge Vault Animation
    if (this.vaultState) {
      this.vaultState.t += safeDt / this.vaultState.dur;
      const u = Math.min(1, this.vaultState.t);
      const ease = u * u * (3 - 2 * u);
      this.localPos.lerpVectors(this.vaultState.start, this.vaultState.end, ease);
      this.localPos.y += Math.sin(u * Math.PI) * 0.35 * s;
      if (u >= 1) {
        this.localPos.copy(this.vaultState.end);
        this.vaultState = null;
        this.isGrounded = true;
        this.verticalVel = 0;
      }
      this._syncGeodeticAndCamera(safeDt);
      return;
    }

    // 5. Horizontal movement
    const fwdIn = input.forward || 0;
    const rightIn = input.right || 0;
    const moveMag = Math.min(1, Math.hypot(fwdIn, rightIn));
    let baseSpeed = this.flyMode
      ? (input.sprint ? HUMAN.FLY_SPRINT_SPEED : HUMAN.FLY_SPEED)
      : this.isSwimming
        ? (input.sprint ? HUMAN.SWIM_SPRINT_SPEED : HUMAN.SWIM_SPEED)
        : wantCrouch
          ? HUMAN.CROUCH_SPEED
          : (input.sprint ? HUMAN.SPRINT_SPEED : HUMAN.WALK_SPEED);

    const targetSpeed = moveMag * baseSpeed * s * this.speedMultiplier;
    this.currentSpeedMs = THREE.MathUtils.lerp(this.currentSpeedMs, targetSpeed, Math.min(1, safeDt * 12));

    // Direction vectors in Three.js local space (+X East, +Y Up, -Z North)
    const sinH = Math.sin(this.headingRad);
    const cosH = Math.cos(this.headingRad);
    const fwdX = sinH, fwdZ = -cosH;
    const rightX = cosH, rightZ = sinH;

    if (moveMag > 0.01 && this.currentSpeedMs > 0.001) {
      let mx = (fwdX * fwdIn + rightX * rightIn) / Math.max(1e-4, Math.hypot(fwdIn, rightIn));
      let mz = (fwdZ * fwdIn + rightZ * rightIn) / Math.max(1e-4, Math.hypot(fwdIn, rightIn));
      const stepDist = this.currentSpeedMs * safeDt;

      if (s > 25) {
        // Pole-safe great-circle planetary transport at large scale (ZERO flattening drift, ZERO polar spin!)
        const { east, north } = buildEnuBasis(this.latDeg, this.lonDeg);
        // Local horizontal move vector (+X East, -Z North) -> ECEF tangent
        const moveE = mx;
        const moveN = -mz;
        const moveEcef = {
          x: east.x * moveE + north.x * moveN,
          y: east.y * moveE + north.y * moveN,
          z: east.z * moveE + north.z * moveN,
        };
        const tr = transportOnGlobe(this.latDeg, this.lonDeg, moveEcef, stepDist, this.fwdEcef);
        this.latDeg = tr.latDeg;
        this.lonDeg = tr.lonDeg;
        this.fwdEcef = tr.fwdEcef;
        this._syncHeadingFromEcef();
        this.engine.recenterOrigin(this.latDeg, this.lonDeg, 0);
        this.localPos.x = 0;
        this.localPos.z = 0;
      } else {
        // Human / neighborhood scale: wall-bump check (<= 1/3 height auto step-up, taller blocks & allows jump/vault!)
        let blocked = false;
        if (!this.flyMode && this.hasGroundLock && s <= 4.0) {
          const chestY = this.localPos.y + HUMAN.MAX_STEP_UP * s + 0.14 * s;
          this._rayOrigin.set(this.localPos.x, chestY, this.localPos.z);
          this._rayDir.set(mx, 0, mz);
          const wallHit = this.engine.pickRay3D(this._rayOrigin, this._rayDir, HUMAN.BODY_RADIUS * s + stepDist + 0.18 * s);
          if (wallHit && wallHit.distance < HUMAN.BODY_RADIUS * s + stepDist + 0.05 * s) {
            blocked = true;
            // Slide smoothly along wall normal!
            const n = wallHit.face?.normal;
            if (n) {
              const wn = n.clone().transformDirection(wallHit.object.matrixWorld);
              wn.y = 0;
              if (wn.lengthSq() > 0.01) {
                wn.normalize();
                const into = mx * wn.x + mz * wn.z;
                if (into < 0) {
                  mx -= wn.x * into;
                  mz -= wn.z * into;
                  const sl = Math.hypot(mx, mz);
                  if (sl > 0.25) {
                    this.localPos.x += mx * stepDist * 0.75;
                    this.localPos.z += mz * stepDist * 0.75;
                  }
                }
              }
            }
          }
        }

        if (!blocked) {
          this.localPos.x += mx * stepDist;
          this.localPos.z += mz * stepDist;
        }
      }

      // Stride phase & surface-aware footsteps!
      if (!this.flyMode && !this.isSwimming && this.isGrounded) {
        const strideLen = HUMAN.STRIDE_LENGTH * s;
        this.walkPhase += (stepDist / Math.max(0.1, strideLen)) * Math.PI;
        this._stepDistAccum += stepDist;
        const halfSteps = Math.floor(this.walkPhase / Math.PI);
        if (halfSteps !== this._lastStepHalf) {
          this._lastStepHalf = halfSteps;
          this.steps++;
          if (s <= 4.0) {
            this.audio?.playFootstep(this.currentSurface.type, input.sprint);
          }
        }
      }
    }

    // 6. Jump & Automatic Smooth Ledge Vaulting!
    if (input.jumpPressed && !this.flyMode) {
      if (this.isSwimming) {
        this.verticalVel = HUMAN.JUMP_VELOCITY * 0.8 * s;
        this.isSwimming = false;
      } else if (this.isGrounded) {
        // Check if facing a climbable ledge (between 1.05 m and 3.05 m tall) -> smooth Vault!
        const vaulted = s <= 2.5 ? this._tryStartLedgeVault(fwdX, fwdZ, s) : false;
        if (!vaulted) {
          this.verticalVel = HUMAN.JUMP_VELOCITY * Math.sqrt(s);
          this.isGrounded = false;
          this.audio?.playJump();
        }
      }
    }

    // 7. Vertical Physics, Ground Collision & Pixel-Exact Water Swimming Transition!
    if (this.flyMode) {
      const climb = (input.jumpHeld ? 1 : 0) - (input.crouch ? 1 : 0);
      this.localPos.y += climb * (input.sprint ? HUMAN.FLY_SPRINT_SPEED : HUMAN.FLY_SPEED) * s * safeDt;
      this.isGrounded = false;
      this.isSwimming = false;
    } else {
      const nowMs = performance.now();
      this._groundProbeTimer += safeDt;
      const refining = nowMs < this._postLandingRefineUntil;
      const scaleRefining = isScalingNow || nowMs < this._scaleRefineUntil;
      const probeInterval = !this.hasGroundLock
        ? 0.10
        : (s > 500 ? 0.14 : (scaleRefining ? 0.04 : (refining ? 0.08 : 0.05)));
      let groundY;
      if (this._groundProbeTimer >= probeInterval || !this.hasGroundLock) {
        this._groundProbeTimer = 0;
        if (!this.hasGroundLock || refining || scaleRefining || s > 4.0) {
          // High-altitude top-down probe: ALWAYS stays above merging city-block / mountain LOD tiles!
          const probeTop = Math.max(this.localPos.y + Math.max(250, 4.5 * s), 9500);
          groundY = this.engine.pickGroundLocalY(this.localPos.x, this.localPos.z, probeTop, probeTop + 14000);
        } else {
          // Human-scale walking: start just above head height so you can walk cleanly under trees & bridges!
          const localTop = this.localPos.y + Math.max(3.2, HUMAN.MAX_STEP_UP * s + 1.8 * s);
          groundY = this.engine.pickGroundLocalY(this.localPos.x, this.localPos.z, localTop, localTop + 600);
          // Safety rescue: if local ray missed (e.g. sudden tile LOD rise put ground above head), probe from sky!
          if (!Number.isFinite(groundY)) {
            const skyTop = Math.max(this.localPos.y + 300, 9500);
            groundY = this.engine.pickGroundLocalY(this.localPos.x, this.localPos.z, skyTop, skyTop + 14000);
          }
        }

        // Reject impossible underground / outer-skirt ray artifacts (Earth dry surface is [-430 m, +8850 m])
        if (Number.isFinite(groundY) && groundY >= -480 && groundY <= 9500) {
          this._cachedGroundY = groundY;
          this._lastValidGroundY = groundY;
          this.water?.calibrateWaterElevation(groundY, this.currentSurface);
          // During post-landing or scale LOD transition, rise smoothly ON TOP of newly streamed tiles!
          if ((refining || scaleRefining) && this.hasGroundLock && groundY > this.localPos.y + 0.15) {
            this.localPos.y = groundY;
            this.verticalVel = 0;
            this.isGrounded = true;
          }
        } else {
          groundY = undefined;
        }
      } else {
        groundY = this._cachedGroundY;
      }

      if (!this.hasGroundLock) {
        this._landingTimer -= safeDt;
        if (Number.isFinite(groundY) && this.engine.tilesLoadedCount >= 2) {
          this.localPos.y = groundY;
          this.verticalVel = 0;
          this.isGrounded = true;
          this.hasGroundLock = true;
          this._landingTimer = 0;
        } else if (this._landingTimer <= 0) {
          this.localPos.y = Number.isFinite(groundY) ? groundY : 0;
          this.hasGroundLock = true;
          this.isGrounded = true;
        }
      } else if (s > 12.0) {
        // Giant / continental / planetary scale: ride solidly ON TOP of Earth's surface (ZERO falling through tiles!)
        this.isSwimming = false;
        const targetGroundY = Number.isFinite(groundY)
          ? Math.max(-150, groundY)
          : Math.max(0, Number.isFinite(this._lastValidGroundY) ? this._lastValidGroundY : 0);

        if (this.verticalVel > 0 || (!this.isGrounded && this.localPos.y > targetGroundY + 0.15 * s)) {
          // Support giant jumps cleanly without ever sinking below ground
          this.verticalVel -= HUMAN.GRAVITY * s * safeDt;
          this.localPos.y += this.verticalVel * safeDt;
          if (this.localPos.y <= targetGroundY) {
            this.localPos.y = targetGroundY;
            this.verticalVel = 0;
            this.isGrounded = true;
          }
        } else {
          // Smoothly track terrain elevation changes during scale & giant walking (never glitch under!)
          if (targetGroundY > this.localPos.y) {
            this.localPos.y = targetGroundY;
          } else {
            this.localPos.y = THREE.MathUtils.lerp(this.localPos.y, targetGroundY, Math.min(1, safeDt * 14));
          }
          this.verticalVel = 0;
          this.isGrounded = true;
        }
      } else {
        // Human / neighborhood scale (1x .. 12x)
        const inWaterPixel = this.currentSurface.isWater && s <= 4.0 && this.water?.hasWaterLevel;
        const waterSurfaceY = this.water?.localWaterY ?? -9999;

        if (inWaterPixel && this.localPos.y <= waterSurfaceY - 0.55 * s) {
          if (!this.isSwimming) {
            this.isSwimming = true;
            this.audio?.playSplash();
          }
          const targetSwimY = waterSurfaceY - 1.15 * s;
          this.localPos.y = THREE.MathUtils.lerp(this.localPos.y, targetSwimY, Math.min(1, safeDt * 7.5));
          this.verticalVel = 0;
          this.isGrounded = false;
          this.swimPhase += safeDt * (moveMag > 0.1 ? (input.sprint ? 7.2 : 5.0) : 2.2);
        } else {
          // Smoothly exit swimming back onto land/riverbank without getting stuck!
          if (this.isSwimming && (!inWaterPixel || (Number.isFinite(groundY) && groundY > waterSurfaceY - 0.50 * s))) {
            this.isSwimming = false;
          }

          if (Number.isFinite(groundY)) {
            this.verticalVel -= HUMAN.GRAVITY * s * safeDt;
            this.localPos.y += this.verticalVel * safeDt;

            const stepDiff = groundY - this.localPos.y;
            if (stepDiff >= -0.25 * s && stepDiff <= HUMAN.MAX_STEP_UP * s && this.verticalVel <= 0) {
              if (!this.isGrounded && this.verticalVel < -3.5 * Math.sqrt(s)) {
                this.audio?.playLand();
              }
              this.localPos.y = groundY;
              this.verticalVel = 0;
              this.isGrounded = true;
            } else if (this.localPos.y < groundY) {
              this.localPos.y = groundY;
              this.verticalVel = 0;
              this.isGrounded = true;
            } else {
              this.isGrounded = false;
            }
          } else {
            // Tile LOD swap temporarily returned no mesh under player: HOLD elevation safely — NEVER fall through Earth!
            this.verticalVel = 0;
            if (Number.isFinite(this._lastValidGroundY) && this.localPos.y < this._lastValidGroundY - 2) {
              this.localPos.y = this._lastValidGroundY;
            }
            this.isGrounded = true;
          }
        }
      }
    }

    this.swimBlend = THREE.MathUtils.lerp(this.swimBlend, this.isSwimming ? 1 : 0, Math.min(1, safeDt * 8));

    // 8. Re-anchor Floating Origin smoothly every 550 m of horizontal travel at human/neighborhood scale!
    if (s <= 25 && Math.hypot(this.localPos.x, this.localPos.z) > 550) {
      const geoNow = this.engine.localToGeodetic(this.localPos.x, this.localPos.y, this.localPos.z);
      this.latDeg = geoNow.latDeg;
      this.lonDeg = geoNow.lonDeg;
      this.elevationM = geoNow.height;
      // Keep fwdEcef cleanly tangent to the new surface normal
      const { up: newUp } = buildEnuBasis(this.latDeg, this.lonDeg);
      const dotU = this.fwdEcef.x * newUp.x + this.fwdEcef.y * newUp.y + this.fwdEcef.z * newUp.z;
      const fx = this.fwdEcef.x - newUp.x * dotU;
      const fy = this.fwdEcef.y - newUp.y * dotU;
      const fz = this.fwdEcef.z - newUp.z * dotU;
      const fl = Math.hypot(fx, fy, fz) || 1;
      this.fwdEcef = { x: fx / fl, y: fy / fl, z: fz / fl };
      this._syncHeadingFromEcef();
      this.engine.recenterOrigin(this.latDeg, this.lonDeg, 0);
      this.localPos.x = 0;
      this.localPos.z = 0;
      this.localPos.y = geoNow.height;
      this._cachedGroundY = geoNow.height;
    }

    this._syncGeodeticAndCamera(safeDt);
  }

  _tryStartLedgeVault(fwdX, fwdZ, s) {
    // Raycast forward at waist height to confirm a wall, then raycast down ahead to find a flat ledge top!
    this._rayOrigin.set(this.localPos.x, this.localPos.y + 0.95 * s, this.localPos.z);
    this._rayDir.set(fwdX, 0, fwdZ);
    const hit = this.engine.pickRay3D(this._rayOrigin, this._rayDir, 1.15 * s);
    if (!hit) return false;

    const topX = this.localPos.x + fwdX * (hit.distance + 0.42 * s);
    const topZ = this.localPos.z + fwdZ * (hit.distance + 0.42 * s);
    const ledgeY = this.engine.pickGroundLocalY(topX, topZ, this.localPos.y + HUMAN.VAULT_MAX_HEIGHT * s + 0.4 * s, HUMAN.VAULT_MAX_HEIGHT * s + 1.0 * s);
    if (!Number.isFinite(ledgeY)) return false;

    const dh = ledgeY - this.localPos.y;
    if (dh >= HUMAN.VAULT_MIN_HEIGHT * s && dh <= HUMAN.VAULT_MAX_HEIGHT * s) {
      this.vaultState = {
        start: this.localPos.clone(),
        end: new THREE.Vector3(topX, ledgeY, topZ),
        t: 0,
        dur: 0.42,
      };
      this.audio?.playJump();
      return true;
    }
    return false;
  }

  _syncGeodeticAndCamera(safeDt) {
    // Keep geodetic lat/lon/elev strictly synced from floating-origin localPos!
    const geo = this.engine.localToGeodetic(this.localPos.x, this.localPos.y, this.localPos.z);
    if (this.scale <= 25) {
      this.latDeg = geo.latDeg;
      this.lonDeg = geo.lonDeg;
    }
    this.elevationM = geo.height;

    // Update 3D PBR Avatar
    const speedRatio = this.currentSpeedMs / Math.max(0.5, HUMAN.WALK_SPEED * this.scale);
    this.avatar.update({
      position: this.localPos,
      headingRad: this.headingRad,
      scale: this.scale,
      walkPhase: this.walkPhase,
      speedRatio,
      crouch: this.crouchAmount,
      swimBlend: this.swimBlend,
      swimPhase: this.swimPhase,
      isGrounded: this.isGrounded,
    });

    // Position Camera (3P smooth behind-the-shoulders OR 1P eye level with full body visible looking down!)
    const s = this.scale;
    const eyeH = THREE.MathUtils.lerp(HUMAN.EYE_HEIGHT, HUMAN.CROUCH_EYE_HEIGHT, this.crouchAmount) * s;
    const bobY = (this.headBobEnabled && this.isGrounded && !this.isSwimming && !this.flyMode && this.viewMode === '1p')
      ? Math.sin(this.walkPhase * 2) * 0.03 * Math.min(1, speedRatio) * s
      : 0;

    const sinH = Math.sin(this.headingRad);
    const cosH = Math.cos(this.headingRad);
    const cosP = Math.cos(this.pitchRad);
    const sinP = Math.sin(this.pitchRad);
    const lookX = sinH * cosP;
    const lookY = sinP;
    const lookZ = -cosH * cosP;

    if (this.viewMode === '1p') {
      // Slightly forward of neck so looking straight down shows your entire torso, legs & boots!
      this._camPosScratch.set(
        this.localPos.x + sinH * 0.08 * s,
        this.localPos.y + eyeH + bobY,
        this.localPos.z - cosH * 0.08 * s
      );
      this._camTargetScratch.set(
        this._camPosScratch.x + lookX * 10 * s,
        this._camPosScratch.y + lookY * 10 * s,
        this._camPosScratch.z + lookZ * 10 * s
      );
    } else {
      const dist = HUMAN.THIRD_PERSON_DIST * s;
      const anchorY = this.localPos.y + eyeH + HUMAN.THIRD_PERSON_LIFT * s;
      this._camTargetScratch.set(this.localPos.x, anchorY, this.localPos.z);
      this._camPosScratch.set(
        this.localPos.x - lookX * dist,
        anchorY - lookY * dist,
        this.localPos.z - lookZ * dist
      );
      // Prevent 3P camera from EVER clipping below Earth's surface at ANY scale (180 cm -> 1,500 km)!
      if (this.hasGroundLock) {
        if (s <= 500) {
          const minCamY = this.localPos.y + 0.35 * s;
          if (this._camPosScratch.y < minCamY) {
            this._camPosScratch.y = minCamY;
          }
        } else {
          // Planetary curvature-aware radial clamp around Earth center (0, -WGS84_A, 0)
          const cx = this._camPosScratch.x;
          const cy = this._camPosScratch.y + WGS84_A;
          const cz = this._camPosScratch.z;
          const r = Math.hypot(cx, cy, cz) || 1;
          const minR = WGS84_A + Math.max(0, this.localPos.y) + 0.38 * s;
          if (r < minR) {
            const k = minR / r;
            this._camPosScratch.set(cx * k, cy * k - WGS84_A, cz * k);
          }
        }
      }
    }

    this.engine.camera.position.copy(this._camPosScratch);
    this.engine.camera.up.set(0, 1, 0);
    this.engine.camera.lookAt(this._camTargetScratch);
  }

  getTelemetry() {
    const hDeg = ((Math.round(THREE.MathUtils.radToDeg(this.headingRad)) % 360) + 360) % 360;
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const headingDir = dirs[Math.round(hDeg / 45) % 8];
    return {
      latDeg: this.latDeg,
      lonDeg: this.lonDeg,
      elevationM: Math.round(this.elevationM),
      headingDeg: String(hDeg).padStart(3, '0'),
      headingDir,
      heightText: formatLength(this.scale * HUMAN.TOTAL_HEIGHT),
      speedText: formatSpeedKmh(this.currentSpeedMs * 3.6),
      steps: this.steps,
      surface: this.currentSurface,
    };
  }
}
