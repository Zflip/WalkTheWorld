/**
 * WalkTheWorld — Unified Desktop & Mobile Input Controller
 * - Desktop: Pointer Lock mouse look + click-drag fallback + WASD/Arrows/Shift/Space/C/V/F/G/M
 * - Mobile: Independent multi-touch virtual joystick (left) + drag-to-look (right)
 *           + Jump/Crouch/Run/Ground buttons + optional DeviceOrientation Gyroscope Look
 */

export class InputController {
  constructor(canvas, callbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks || {};

    // Keyboard state
    this.keys = new Set();
    this.jumpQueued = false;
    this.punchQueued = false;
    this.kickQueued = false;
    this.reloadQueued = false;
    this.mouseFireHeld = false;
    this.mobileFireHeld = false;

    // Desktop mouse look
    this.isPointerLocked = false;
    this._pointerLockTime = 0;
    this.isMouseDragging = false;
    this.lastMouseX = 0;
    this.lastMouseY = 0;

    // Touch / Mobile detection:
    // Only default to touch UI on genuine mobile/coarse-primary devices so
    // Windows touchscreen laptops still get full desktop mouse look.
    const coarseNoHover = window.matchMedia('(pointer: coarse) and (hover: none)').matches;
    const mobileUA = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    this.isTouchDevice = coarseNoHover || mobileUA;
    this.forceTouch = false;

    this.joyPointerId = null;
    this.joyOriginX = 0;
    this.joyOriginY = 0;
    this.joyMaxRadius = 46;
    this.joyX = 0; // -1..1 (right)
    this.joyY = 0; // -1..1 (forward)
    this.joyAutoSprint = false;

    this.lookPointerId = null;
    this.lastLookX = 0;
    this.lastLookY = 0;

    // Mobile button states
    this.mobileSprint = false;
    this.mobileJumpHeld = false;
    this.mobileGasHeld = false;
    this.mobileBrakeHeld = false;
    this.mobileDriftHeld = false;
    this.mobileSteerLeftHeld = false;
    this.mobileSteerRightHeld = false;
    this.mobileBlockHeld = false;
    this.inVehicle = false;
    this.inBoat = false;
    this.graffitiMode = false;
    this.graffitiPaintMode = false;
    this._scaleHoldTimer = null;

    // Pause input when a modal is open
    this.paused = true;

    this._bindDomElements();
    this._bindDesktopEvents();
    this._bindMobileEvents();
  }

  _bindDomElements() {
    this.elCrosshair = document.getElementById('crosshair');
    this.elDesktopHint = document.getElementById('desktopHint');
    this.elMobileControls = document.getElementById('mobileControls');

    this.elJoystickZone = document.getElementById('joystickZone');
    this.elJoystickBase = document.getElementById('joystickBase');
    this.elJoystickKnob = document.getElementById('joystickKnob');
    this.elSteerControls = document.getElementById('steerControls');
    this.btnMobSteerLeft = document.getElementById('mobBtnSteerLeft');
    this.btnMobSteerRight = document.getElementById('mobBtnSteerRight');
    this.elLookZone = document.getElementById('lookZone');
    this.elLookHint = document.getElementById('lookHint');

    this.btnMobJump = document.getElementById('mobBtnJump');
    this.btnMobSprint = document.getElementById('mobBtnSprint');
    this.btnMobGrow = document.getElementById('mobBtnGrow');
    this.btnMobShrink = document.getElementById('mobBtnShrink');
    this.elMobileCombatRow = document.getElementById('mobileCombatRow');
    this.btnMobPunch = document.getElementById('mobBtnPunch');
    this.btnMobKick = document.getElementById('mobBtnKick');
    this.btnMobBlock = document.getElementById('mobBtnBlock');
  }

  setPaused(paused) {
    this.paused = paused;
    if (paused) {
      this.keys.clear();
      this.joyX = 0;
      this.joyY = 0;
      this.joyPointerId = null;
      this.lookPointerId = null;
      this.mobileJumpHeld = false;
      this.mobileGasHeld = false;
      this.mobileBrakeHeld = false;
      this.mobileDriftHeld = false;
      this.mobileSteerLeftHeld = false;
      this.mobileSteerRightHeld = false;
      this.mobileBlockHeld = false;
      this.mobileFireHeld = false;
      this.mouseFireHeld = false;
      this.punchQueued = false;
      this.kickQueued = false;
      this.reloadQueued = false;
      this.btnMobSteerLeft?.classList.remove('active');
      this.btnMobSteerRight?.classList.remove('active');
      this.btnMobBlock?.classList.remove('active');
      this._stopScaleHold();
      this._resetJoystickVisual();
      if (document.pointerLockElement === this.canvas) {
        document.exitPointerLock?.();
      }
    }
    this.refreshControlVisibility();
  }

  setForceTouch(force) {
    this.forceTouch = Boolean(force);
    this.refreshControlVisibility();
  }

  setGraffitiMode(active, paintMode = true) {
    this.graffitiMode = Boolean(active);
    this.graffitiPaintMode = Boolean(active && paintMode);
    if (this.graffitiMode && document.pointerLockElement === this.canvas) {
      document.exitPointerLock?.();
    }
    this.isMouseDragging = false;
    // On mobile, let finger touches pass straight through lookZone to the 3D canvas while painting!
    if (this.elLookZone) {
      this.elLookZone.style.pointerEvents = this.graffitiPaintMode ? 'none' : '';
    }
    this.refreshControlVisibility();
  }

  shouldShowTouchUI() {
    return this.isTouchDevice || this.forceTouch;
  }

  setDrivingMode(inVehicle, isBoat = false) {
    this.inVehicle = Boolean(inVehicle);
    this.inBoat = Boolean(inVehicle && isBoat);
    this.mobileJumpHeld = false;
    this.mobileGasHeld = false;
    this.mobileBrakeHeld = false;
    this.mobileDriftHeld = false;
    this.mobileSteerLeftHeld = false;
    this.mobileSteerRightHeld = false;
    this.mobileBlockHeld = false;
    this.btnMobSteerLeft?.classList.remove('active');
    this.btnMobSteerRight?.classList.remove('active');
    this.btnMobBlock?.classList.remove('active');
    this.joyX = 0;
    this.joyY = 0;
    this.joyPointerId = null;
    this._resetJoystickVisual();
    this._stopScaleHold();

    // Swap left-side touch joystick for crisp Left / Right steering arrows while driving/boating
    this.elJoystickZone?.classList.toggle('hidden', this.inVehicle);
    this.elSteerControls?.classList.toggle('hidden', !this.inVehicle);
    this.elMobileCombatRow?.classList.toggle('hidden', this.inVehicle);

    if (this.inVehicle) {
      this.btnMobShrink.innerHTML = '<span>🚪</span><small>Exit</small>';
      this.btnMobGrow.innerHTML = this.inBoat
        ? '<span>🎥</span><small>Cam</small>'
        : '<span>💨</span><small>Drift</small>';
      this.btnMobSprint.innerHTML = this.inBoat
        ? '<span>⏪</span><small>Rev</small>'
        : '<span>🛑</span><small>Brake</small>';
      this.btnMobJump.innerHTML = this.inBoat
        ? '<span>🚤</span><small>Gas</small>'
        : '<span>🔥</span><small>Gas</small>';
      this.btnMobSprint.classList.remove('active');
    } else {
      this.btnMobShrink.innerHTML = '<span>➖</span><small>Smaller</small>';
      this.btnMobGrow.innerHTML = '<span>➕</span><small>Larger</small>';
      this.btnMobSprint.innerHTML = '<span>⚡</span><small>Run</small>';
      this.btnMobJump.innerHTML = '<span>⬆️</span><small>Jump</small>';
      this.btnMobSprint.classList.toggle('active', this.mobileSprint);
    }
    this.refreshControlVisibility();
  }

  refreshControlVisibility() {
    const showTouch = !this.paused && this.shouldShowTouchUI();
    const showDesktop = !this.paused && !this.shouldShowTouchUI();

    this.elMobileControls.classList.toggle('hidden', !showTouch);
    this.elDesktopHint.classList.toggle('hidden', !showDesktop || this.isPointerLocked || this.inVehicle || this.graffitiMode);
    this.elCrosshair.classList.toggle('hidden', !this.isPointerLocked || this.paused || this.inVehicle || this.graffitiMode);
  }

  _bindDesktopEvents() {
    window.addEventListener('keydown', (e) => {
      if (this.paused) return;
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      const code = e.code;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(code)) {
        e.preventDefault();
      }

      if (!this.keys.has(code)) {
        if (code === 'Space') this.jumpQueued = true;
        if (code === 'KeyQ' && !this.inVehicle) this.punchQueued = true;
        if (code === 'KeyK' && !this.inVehicle) this.kickQueued = true;
        if (code === 'KeyT' && !this.inVehicle) this.reloadQueued = true;
        if (!this.inVehicle) {
          if (code === 'Digit1') this.callbacks.onSelectWeapon?.(0);
          else if (code === 'Digit2') this.callbacks.onSelectWeapon?.(1);
          else if (code === 'Digit3') this.callbacks.onSelectWeapon?.(2);
          else if (code === 'Digit4') this.callbacks.onSelectWeapon?.(3);
          else if (code === 'Digit5') this.callbacks.onSelectWeapon?.(4);
        }
        if (code === 'KeyE') this.callbacks.onInteractVehicle?.();
        if (code === 'KeyY' && !this.inVehicle) this.callbacks.onToggleGraffiti?.();
        if (code === 'KeyV') this.callbacks.onToggleView?.();
        if (code === 'KeyF') this.callbacks.onToggleFly?.();
        if (code === 'KeyG') this.callbacks.onSnapGround?.();
        if (code === 'KeyM') this.callbacks.onOpenTeleport?.();
        if (code === 'KeyR') this.callbacks.onResetSize?.();
      }

      // Allow holding or tapping [ / - to shrink and ] / = to grow (on foot only)
      if (!this.inVehicle) {
        if (code === 'BracketRight' || code === 'Equal' || code === 'NumpadAdd') {
          this.callbacks.onScaleStep?.(1.6);
        } else if (code === 'BracketLeft' || code === 'Minus' || code === 'NumpadSubtract') {
          this.callbacks.onScaleStep?.(1 / 1.6);
        }
      }

      this.keys.add(code);
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.isMouseDragging = false;
    });

    // Auto-adapt if user switches between mouse and touch on hybrid devices
    window.addEventListener('pointerdown', (e) => {
      if (this.paused) return;
      if (e.pointerType === 'touch' && !this.isTouchDevice) {
        this.isTouchDevice = true;
        this.refreshControlVisibility();
      } else if (e.pointerType === 'mouse' && this.isTouchDevice && !this.forceTouch) {
        this.isTouchDevice = false;
        this.refreshControlVisibility();
      }
    }, { capture: true });

    // Desktop mouse look: BOTH click-to-lock AND immediate click-and-drag fallback
    let downX = 0;
    let downY = 0;

    this.canvas.addEventListener('pointerdown', (e) => {
      if (this.paused || e.pointerType !== 'mouse' || this.graffitiPaintMode) return;

      if (this.isPointerLocked && !this.inVehicle) {
        if (e.button === 0) {
          this.punchQueued = true;
          this.mouseFireHeld = true;
        } else if (e.button === 2) {
          this.kickQueued = true;
        }
        return;
      }

      if (!this.isPointerLocked && e.button === 0) {
        this.isMouseDragging = true;
        downX = e.clientX;
        downY = e.clientY;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
      }
    });

    window.addEventListener('pointerup', (e) => {
      if (e.button === 0) this.mouseFireHeld = false;
      this.isMouseDragging = false;
    });

    this.canvas.addEventListener('contextmenu', (e) => {
      if (this.isPointerLocked) e.preventDefault();
    });

    this.canvas.addEventListener('click', (e) => {
      if (this.paused || this.shouldShowTouchUI() || this.graffitiMode) return;
      if (e.button !== 0 || this.isPointerLocked) return;

      // If user just dragged to look, don't unexpectedly lock on release
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 8) return;

      if (this.canvas.requestPointerLock) {
        try {
          // Prefer unadjustedMovement to avoid Windows Chromium cursor-warp spikes
          const p = this.canvas.requestPointerLock({ unadjustedMovement: true });
          if (p && typeof p.catch === 'function') {
            p.catch(() => {
              try {
                const p2 = this.canvas.requestPointerLock();
                if (p2 && typeof p2.catch === 'function') p2.catch(() => {});
              } catch {}
            });
          }
        } catch {
          try {
            const p2 = this.canvas.requestPointerLock();
            if (p2 && typeof p2.catch === 'function') p2.catch(() => {});
          } catch {
            // Click-and-drag fallback remains active
          }
        }
      }
    });

    window.addEventListener('pointerup', () => {
      this.isMouseDragging = false;
    });

    // Mouse wheel smoothly grows (scroll up) / shrinks (scroll down) on foot
    this.canvas.addEventListener('wheel', (e) => {
      if (this.paused || this.inVehicle) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.32 : 1 / 1.32;
      this.callbacks.onScaleStep?.(factor);
    }, { passive: false });

    document.addEventListener('pointerlockchange', () => {
      this.isPointerLocked = document.pointerLockElement === this.canvas;
      if (this.isPointerLocked) {
        this._pointerLockTime = performance.now();
      } else {
        this.isMouseDragging = false;
      }
      this.refreshControlVisibility();
    });

    window.addEventListener('mousemove', (e) => {
      if (this.paused) return;

      const sensitivity = 0.0022;
      if (this.isPointerLocked) {
        // Ignore the synthetic jump event Windows Chromium often fires right on lock
        if (performance.now() - this._pointerLockTime < 60) return;

        const dx = e.movementX || 0;
        const dy = e.movementY || 0;
        // Filter out Chromium OS pointer-recenter spikes (> 120 px in a single event)
        if (Math.abs(dx) > 120 || Math.abs(dy) > 120) return;

        const dYaw = Math.max(-0.22, Math.min(0.22, dx * sensitivity));
        const dPitch = Math.max(-0.22, Math.min(0.22, -dy * sensitivity));
        this.callbacks.onLook?.(dYaw, dPitch);
      } else if (this.isMouseDragging) {
        const dx = e.clientX - this.lastMouseX;
        const dy = e.clientY - this.lastMouseY;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
        if (Math.abs(dx) > 160 || Math.abs(dy) > 160) return;
        this.callbacks.onLook?.(dx * sensitivity * 1.6, -dy * sensitivity * 1.6);
      }
    });
  }

  _bindMobileEvents() {
    // --- Left Virtual Joystick (compact circular hit area only) ---
    this.elJoystickZone.addEventListener('pointerdown', (e) => {
      if (this.paused || this.joyPointerId !== null) return;
      e.preventDefault();
      e.stopPropagation();
      this.joyPointerId = e.pointerId;
      this.elJoystickZone.setPointerCapture?.(e.pointerId);

      // Anchor joystick center cleanly to current base center
      const rect = this.elJoystickBase.getBoundingClientRect();
      this.joyOriginX = rect.left + rect.width / 2;
      this.joyOriginY = rect.top + rect.height / 2;
      this.joyMaxRadius = rect.width * 0.38;

      this.elJoystickBase.classList.add('active');
      this._updateJoystickFromPoint(e.clientX, e.clientY);
    });

    this.elJoystickZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.joyPointerId) return;
      e.preventDefault();
      e.stopPropagation();
      this._updateJoystickFromPoint(e.clientX, e.clientY);
    });

    const endJoystick = (e) => {
      if (e.pointerId !== this.joyPointerId) return;
      e.stopPropagation();
      this.joyPointerId = null;
      this.joyX = 0;
      this.joyY = 0;
      this.joyAutoSprint = false;
      this._resetJoystickVisual();
    };
    this.elJoystickZone.addEventListener('pointerup', endJoystick);
    this.elJoystickZone.addEventListener('pointercancel', endJoystick);

    // --- Left/Right Car Steering Arrows (replaces joystick while driving on mobile) ---
    const bindSteerArrow = (btn, onChange) => {
      if (!btn) return;
      let activePid = null;
      btn.addEventListener('pointerdown', (e) => {
        if (this.paused || !this.inVehicle) return;
        e.preventDefault();
        e.stopPropagation();
        activePid = e.pointerId;
        btn.setPointerCapture?.(e.pointerId);
        onChange(true);
        btn.classList.add('active');
      });
      const release = (e) => {
        if (activePid !== null && e && e.pointerId !== undefined && e.pointerId !== activePid) return;
        activePid = null;
        onChange(false);
        btn.classList.remove('active');
      };
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('lostpointercapture', release);
    };

    bindSteerArrow(this.btnMobSteerLeft, (held) => { this.mobileSteerLeftHeld = held; });
    bindSteerArrow(this.btnMobSteerRight, (held) => { this.mobileSteerRightHeld = held; });

    // --- Full-Screen Touch-Drag Look Zone (left & right sides outside joystick/buttons/HUD) ---
    this.elLookZone.addEventListener('pointerdown', (e) => {
      if (this.paused || this.lookPointerId !== null || e.pointerId === this.joyPointerId) return;
      e.preventDefault();
      this.lookPointerId = e.pointerId;
      this.lastLookX = e.clientX;
      this.lastLookY = e.clientY;
      this.elLookZone.setPointerCapture?.(e.pointerId);
      this.elLookHint.classList.add('fade');
    });

    this.elLookZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.lookPointerId) return;
      e.preventDefault();
      const dx = e.clientX - this.lastLookX;
      const dy = e.clientY - this.lastLookY;
      this.lastLookX = e.clientX;
      this.lastLookY = e.clientY;

      const touchSens = 0.0052;
      this.callbacks.onLook?.(dx * touchSens, -dy * touchSens);
    });

    const endLook = (e) => {
      if (e.pointerId !== this.lookPointerId) return;
      this.lookPointerId = null;
    };
    this.elLookZone.addEventListener('pointerup', endLook);
    this.elLookZone.addEventListener('pointercancel', endLook);

    // --- Mobile Action Buttons (adapt seamlessly between On-Foot and Driving!) ---
    this.btnMobJump.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.inVehicle) {
        this.mobileGasHeld = true;
        this.btnMobJump.classList.add('active');
      } else {
        this.jumpQueued = true;
        this.mobileJumpHeld = true;
      }
    });
    const endJump = () => {
      this.mobileJumpHeld = false;
      this.mobileGasHeld = false;
      this.btnMobJump.classList.remove('active');
    };
    this.btnMobJump.addEventListener('pointerup', endJump);
    this.btnMobJump.addEventListener('pointercancel', endJump);
    this.btnMobJump.addEventListener('pointerleave', endJump);

    this.btnMobSprint.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.inVehicle) {
        this.mobileBrakeHeld = true;
        this.btnMobSprint.classList.add('active');
      } else {
        this.mobileSprint = !this.mobileSprint;
        this.btnMobSprint.classList.toggle('active', this.mobileSprint);
      }
    });
    const endSprintBrake = () => {
      if (this.inVehicle) {
        this.mobileBrakeHeld = false;
        this.btnMobSprint.classList.remove('active');
      }
    };
    this.btnMobSprint.addEventListener('pointerup', endSprintBrake);
    this.btnMobSprint.addEventListener('pointercancel', endSprintBrake);
    this.btnMobSprint.addEventListener('pointerleave', endSprintBrake);

    // Mobile Grow/Shrink (on foot) OR Drift/Exit (when driving)
    const bindHoldScale = (btn, tapFactor, holdFactor, isGrowBtn) => {
      const start = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (this.inVehicle) {
          if (isGrowBtn) {
            if (this.inBoat) {
              this.callbacks.onToggleView?.();
            } else {
              this.mobileDriftHeld = true;
              btn.classList.add('active');
            }
          } else {
            this.callbacks.onInteractVehicle?.();
          }
          return;
        }
        this._stopScaleHold();
        btn.classList.add('active');
        this.callbacks.onScaleStep?.(tapFactor);
        this._scaleHoldTimer = setInterval(() => {
          if (this.paused || this.inVehicle) {
            this._stopScaleHold();
            return;
          }
          this.callbacks.onScaleStep?.(holdFactor);
        }, 65);
      };
      const stop = (e) => {
        if (e) e.stopPropagation();
        if (this.inVehicle && isGrowBtn) {
          this.mobileDriftHeld = false;
        }
        btn.classList.remove('active');
        this._stopScaleHold();
      };
      btn.addEventListener('pointerdown', start);
      btn.addEventListener('pointerup', stop);
      btn.addEventListener('pointercancel', stop);
      btn.addEventListener('pointerleave', stop);
    };

    bindHoldScale(this.btnMobGrow, 1.7, 1.24, true);
    bindHoldScale(this.btnMobShrink, 1 / 1.7, 1 / 1.24, false);

    // --- Mobile Combat Buttons (Punch / Hold Full-Auto Fire, Heavy Kick, Hold Block) ---
    if (this.btnMobPunch) {
      const startFire = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!this.paused && !this.inVehicle) {
          this.punchQueued = true;
          this.mobileFireHeld = true;
          this.btnMobPunch.classList.add('active');
        }
      };
      const endFire = () => {
        this.mobileFireHeld = false;
        this.btnMobPunch.classList.remove('active');
      };
      this.btnMobPunch.addEventListener('pointerdown', startFire);
      this.btnMobPunch.addEventListener('pointerup', endFire);
      this.btnMobPunch.addEventListener('pointercancel', endFire);
      this.btnMobPunch.addEventListener('pointerleave', endFire);
    }
    if (this.btnMobKick) {
      this.btnMobKick.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!this.paused && !this.inVehicle) {
          this.kickQueued = true;
          this.btnMobKick.classList.add('active');
          setTimeout(() => this.btnMobKick?.classList.remove('active'), 200);
        }
      });
    }
    if (this.btnMobBlock) {
      const startBlock = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!this.paused && !this.inVehicle) {
          this.mobileBlockHeld = true;
          this.btnMobBlock.classList.add('active');
        }
      };
      const endBlock = () => {
        this.mobileBlockHeld = false;
        this.btnMobBlock.classList.remove('active');
      };
      this.btnMobBlock.addEventListener('pointerdown', startBlock);
      this.btnMobBlock.addEventListener('pointerup', endBlock);
      this.btnMobBlock.addEventListener('pointercancel', endBlock);
      this.btnMobBlock.addEventListener('pointerleave', endBlock);
    }
  }

  _stopScaleHold() {
    if (this._scaleHoldTimer !== null) {
      clearInterval(this._scaleHoldTimer);
      this._scaleHoldTimer = null;
    }
    this.btnMobGrow?.classList.remove('active');
    this.btnMobShrink?.classList.remove('active');
  }

  _updateJoystickFromPoint(clientX, clientY) {
    let dx = clientX - this.joyOriginX;
    let dy = clientY - this.joyOriginY;
    const dist = Math.hypot(dx, dy);
    const maxR = this.joyMaxRadius;

    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }

    this.elJoystickKnob.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;

    const normX = dx / maxR;
    const normY = -dy / maxR; // Up on screen = forward (+1)
    const normDist = Math.hypot(normX, normY);

    if (normDist < 0.1) {
      this.joyX = 0;
      this.joyY = 0;
      this.joyAutoSprint = false;
    } else {
      this.joyX = normX;
      this.joyY = normY;
      // Pushing joystick all the way forward engages sprint naturally
      this.joyAutoSprint = normDist > 0.94 && normY > 0.5;
    }
  }

  _resetJoystickVisual() {
    this.elJoystickBase.classList.remove('active');
    this.elJoystickKnob.style.transform = 'translate3d(0, 0, 0)';
  }

  /**
   * Read combined frame input for PlayerController.update()
   */
  pollFrameInput() {
    if (this.paused) {
      this.jumpQueued = false;
      this.punchQueued = false;
      this.kickQueued = false;
      this.reloadQueued = false;
      return {
        forward: 0,
        right: 0,
        sprint: false,
        crouch: false,
        jumpPressed: false,
        jumpHeld: false,
        driveThrottle: 0,
        driveBrake: 0,
        attackPunchPressed: false,
        attackKickPressed: false,
        fireHeld: false,
        reloadPressed: false,
        blockHeld: false,
      };
    }

    const kbFwd =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const kbRight =
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);

    const mobileSteer = this.inVehicle
      ? (this.mobileSteerRightHeld ? 1 : 0) - (this.mobileSteerLeftHeld ? 1 : 0)
      : 0;
    const forward = Math.max(-1, Math.min(1, kbFwd + (this.inVehicle ? 0 : this.joyY)));
    const right = Math.max(-1, Math.min(1, kbRight + (this.inVehicle ? mobileSteer : this.joyX)));

    const driveThrottle = Math.max(
      0,
      Math.min(1, (kbFwd > 0 ? 1 : 0) + (this.mobileGasHeld ? 1 : 0))
    );
    const driveBrake = Math.max(
      0,
      Math.min(1, (kbFwd < 0 ? 1 : 0) + (this.mobileBrakeHeld ? 1 : 0))
    );

    const sprint =
      this.keys.has('ShiftLeft') ||
      this.keys.has('ShiftRight') ||
      this.mobileSprint ||
      this.joyAutoSprint;

    const crouch =
      this.keys.has('KeyC') ||
      this.keys.has('ControlLeft') ||
      this.keys.has('ControlRight');

    const jumpPressed = this.jumpQueued;
    this.jumpQueued = false;
    const jumpHeld = this.keys.has('Space') || this.mobileJumpHeld || this.mobileDriftHeld;

    const attackPunchPressed = this.punchQueued;
    this.punchQueued = false;
    const attackKickPressed = this.kickQueued;
    this.kickQueued = false;
    const reloadPressed = this.reloadQueued;
    this.reloadQueued = false;
    const fireHeld = this.mouseFireHeld || this.mobileFireHeld || this.keys.has('KeyQ');
    const blockHeld = this.keys.has('KeyB') || this.mobileBlockHeld;

    return {
      forward,
      right,
      sprint,
      crouch,
      jumpPressed,
      jumpHeld,
      driveThrottle,
      driveBrake,
      attackPunchPressed,
      attackKickPressed,
      fireHeld,
      reloadPressed,
      blockHeld,
    };
  }
}
