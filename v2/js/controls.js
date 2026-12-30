/**
 * WalkTheWorld V2 — Unified Desktop, Mobile Touch & Vehicle/Combat Input System
 *
 *   - Look Sensitivity slider scaling (0.2x..3.0x)
 *   - Backpack-centric tools: B/Tab opens 3D Backpack, R reloads, E interacts (car/boat/door/shelf),
 *     T opens chat (Esc closes), V toggles 1P/3P, M map, J quests (NO old U/F/Y/H/1-5 hotkeys!)
 *   - Automatic Mobile Steering Arrows when driving a car/boat (replaces walking joystick cleanly!)
 *   - Stuck-pointer-proof mobile joystick & hold-to-grow / hold-to-shrink mobile buttons
 */

export class InputControllerV2 {
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas;
    this.callbacks = callbacks;

    this.keys = new Set();
    this.jumpQueued = false;
    this.lookSensitivity = 1.0;
    this.isPointerLocked = false;
    this._pointerLockTime = 0;
    this.isMouseDragging = false;
    this.lastMouseX = 0;
    this.lastMouseY = 0;
    this.fireHeld = false;
    this.mouseDeltaFrame = { dx: 0, dy: 0 };

    const coarseNoHover = window.matchMedia('(pointer: coarse) and (hover: none)').matches;
    const mobileUA = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    this.isTouchDevice = coarseNoHover || mobileUA;
    this.forceTouch = false;
    this.paused = true;
    this.drivingUi = false;

    this.joyPointerId = null;
    this.joyOriginX = 0;
    this.joyOriginY = 0;
    this.joyMaxRadius = 46;
    this.joyX = 0;
    this.joyY = 0;
    this.joyAutoSprint = false;

    this.mobSteerLeft = false;
    this.mobSteerRight = false;
    this.mobGas = false;
    this.mobBrake = false;

    this.lookPointerId = null;
    this.lastLookX = 0;
    this.lastLookY = 0;
    this.mobileSprint = false;
    this.mobileJumpHeld = false;
    this._scaleHoldTimer = null;

    this._bindDom();
    this._bindDesktop();
    this._bindMobile();
  }

  _bindDom() {
    this.elCrosshair = document.getElementById('crosshair');
    this.elDesktopHint = document.getElementById('desktopHint');
    this.elMobileControls = document.getElementById('mobileControls');
    this.elJoystickZone = document.getElementById('joystickZone');
    this.elJoystickBase = document.getElementById('joystickBase');
    this.elJoystickKnob = document.getElementById('joystickKnob');
    this.elSteerArrows = document.getElementById('mobSteerArrows');
    this.elLookZone = document.getElementById('lookZone');
    this.btnMobJump = document.getElementById('mobBtnJump');
    this.btnMobSprint = document.getElementById('mobBtnSprint');
    this.btnMobGrow = document.getElementById('mobBtnGrow');
    this.btnMobShrink = document.getElementById('mobBtnShrink');
    this.btnMobSteerL = document.getElementById('mobBtnSteerLeft');
    this.btnMobSteerR = document.getElementById('mobBtnSteerRight');
    this.btnMobGas = document.getElementById('mobBtnGas');
    this.btnMobBrake = document.getElementById('mobBtnBrake');
    this.elMobDrivePedals = document.getElementById('mobDrivePedals');
    this.elMobWalkActions = document.getElementById('mobWalkActions');
  }

  setDrivingUi(isDriving) {
    this.drivingUi = Boolean(isDriving);
    if (!this.drivingUi) {
      this.mobSteerLeft = this.mobSteerRight = this.mobGas = this.mobBrake = false;
    } else {
      this.joyX = this.joyY = 0;
      this.joyPointerId = null;
      this._resetJoyVisual();
    }
    this.refreshVisibility();
  }

  setLookSensitivity(mult) {
    const v = parseFloat(mult);
    this.lookSensitivity = Number.isFinite(v) ? Math.max(0.2, Math.min(3.0, v)) : 1.0;
  }

  setForceTouch(force) {
    this.forceTouch = Boolean(force);
    this.refreshVisibility();
  }

  shouldShowTouchUI() {
    return this.isTouchDevice || this.forceTouch;
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
    if (this.paused) {
      this.keys.clear();
      this.fireHeld = false;
      this.joyX = 0;
      this.joyY = 0;
      this.joyPointerId = null;
      this.lookPointerId = null;
      this.mobileJumpHeld = false;
      this.isMouseDragging = false;
      this.mobSteerLeft = this.mobSteerRight = this.mobGas = this.mobBrake = false;
      this._stopScaleHold();
      this._resetJoyVisual();
      if (document.pointerLockElement === this.canvas) {
        document.exitPointerLock?.();
      }
    }
    this.refreshVisibility();
  }

  refreshVisibility() {
    const showTouch = !this.paused && this.shouldShowTouchUI();
    const showDesktop = !this.paused && !this.shouldShowTouchUI();
    this.elMobileControls?.classList.toggle('hidden', !showTouch);
    this.elDesktopHint?.classList.toggle('hidden', !showDesktop || this.isPointerLocked);
    this.elCrosshair?.classList.toggle('hidden', !this.isPointerLocked || this.paused);

    // Swap walking joystick for Left/Right steering arrows + Gas/Brake pedals while driving!
    this.elJoystickZone?.classList.toggle('hidden', this.drivingUi);
    this.elSteerArrows?.classList.toggle('hidden', !this.drivingUi);
    this.elMobWalkActions?.classList.toggle('hidden', this.drivingUi);
    this.elMobDrivePedals?.classList.toggle('hidden', !this.drivingUi);
  }

  _bindDesktop() {
    window.addEventListener('keydown', (e) => {
      if (this.paused) return;
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const code = e.code;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(code)) {
        e.preventDefault();
      }
      if (!this.keys.has(code)) {
        if (code === 'KeyT') { e.preventDefault(); this.callbacks.onOpenChat?.(); return; }
        if (code === 'KeyB' || code === 'Tab') { this.callbacks.onToggleBackpack?.(); return; }
        if (code === 'KeyE') { this.callbacks.onInteract?.(); }
        if (code === 'KeyR') { this.callbacks.onReload?.(); }
        if (code === 'KeyQ') { this.callbacks.onPrimaryAction?.(); }
        if (code === 'Space') this.jumpQueued = true;
        if (code === 'KeyV') this.callbacks.onToggleView?.();
        if (code === 'KeyG') this.callbacks.onSnapGround?.();
        if (code === 'KeyM') this.callbacks.onOpenTeleport?.();
        if (code === 'KeyJ') this.callbacks.onOpenQuests?.();
      }
      if (code === 'BracketRight' || code === 'Equal' || code === 'NumpadAdd') {
        this.callbacks.onScaleStep?.(1.55);
      } else if (code === 'BracketLeft' || code === 'Minus' || code === 'NumpadSubtract') {
        this.callbacks.onScaleStep?.(1 / 1.55);
      }
      this.keys.add(code);
    });

    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.fireHeld = false;
      this.isMouseDragging = false;
      this.joyPointerId = null;
      this.joyX = 0;
      this.joyY = 0;
      this._resetJoyVisual();
    });

    let downX = 0, downY = 0;
    this.canvas.addEventListener('pointerdown', (e) => {
      if (this.paused || e.pointerType !== 'mouse' || e.button !== 0) return;
      if (this.isPointerLocked) {
        this.fireHeld = true;
        this.callbacks.onPrimaryDown?.();
      } else {
        this.isMouseDragging = true;
        downX = e.clientX;
        downY = e.clientY;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
      }
    });

    this.canvas.addEventListener('click', (e) => {
      if (this.paused || this.shouldShowTouchUI() || e.button !== 0 || this.isPointerLocked) return;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 8) return;
      if (this.callbacks.shouldBlockPointerLock?.()) return;
      try {
        const p = this.canvas.requestPointerLock?.({ unadjustedMovement: true });
        if (p?.catch) p.catch(() => this.canvas.requestPointerLock?.());
      } catch {
        try { this.canvas.requestPointerLock?.(); } catch {}
      }
    });

    window.addEventListener('pointerup', () => {
      this.isMouseDragging = false;
      if (this.fireHeld) {
        this.fireHeld = false;
        this.callbacks.onPrimaryUp?.();
      }
    });

    this.canvas.addEventListener('wheel', (e) => {
      if (this.paused) return;
      e.preventDefault();
      this.callbacks.onScaleStep?.(e.deltaY < 0 ? 1.32 : 1 / 1.32);
    }, { passive: false });

    document.addEventListener('pointerlockchange', () => {
      this.isPointerLocked = document.pointerLockElement === this.canvas;
      if (this.isPointerLocked) this._pointerLockTime = performance.now();
      else {
        this.isMouseDragging = false;
        if (this.fireHeld) {
          this.fireHeld = false;
          this.callbacks.onPrimaryUp?.();
        }
      }
      this.refreshVisibility();
    });

    window.addEventListener('mousemove', (e) => {
      if (this.paused) return;
      const sens = 0.0022 * this.lookSensitivity;
      if (this.isPointerLocked) {
        if (performance.now() - this._pointerLockTime < 60) return;
        const dx = e.movementX || 0;
        const dy = e.movementY || 0;
        if (Math.abs(dx) > 120 || Math.abs(dy) > 120) return;
        const rx = Math.max(-0.45, Math.min(0.45, dx * sens));
        const ry = Math.max(-0.45, Math.min(0.45, -dy * sens));
        this.mouseDeltaFrame.dx += rx;
        this.mouseDeltaFrame.dy += ry;
        this.callbacks.onLook?.(rx, ry);
      } else if (this.isMouseDragging) {
        const dx = e.clientX - this.lastMouseX;
        const dy = e.clientY - this.lastMouseY;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
        if (Math.abs(dx) > 160 || Math.abs(dy) > 160) return;
        this.callbacks.onLook?.(dx * sens * 1.6, -dy * sens * 1.6);
      }
    });
  }

  _bindMobile() {
    this.elJoystickZone?.addEventListener('pointerdown', (e) => {
      if (this.paused || this.drivingUi || this.joyPointerId !== null) return;
      e.preventDefault();
      e.stopPropagation();
      this.joyPointerId = e.pointerId;
      this.elJoystickZone.setPointerCapture?.(e.pointerId);
      const r = this.elJoystickBase.getBoundingClientRect();
      this.joyOriginX = r.left + r.width / 2;
      this.joyOriginY = r.top + r.height / 2;
      this.joyMaxRadius = r.width * 0.38;
      this.elJoystickBase.classList.add('active');
      this._updateJoy(e.clientX, e.clientY);
    });

    const onJoyMove = (e) => {
      if (e.pointerId !== this.joyPointerId) return;
      e.preventDefault();
      this._updateJoy(e.clientX, e.clientY);
    };
    const onJoyEnd = (e) => {
      if (e.pointerId !== this.joyPointerId) return;
      this.joyPointerId = null;
      this.joyX = 0;
      this.joyY = 0;
      this.joyAutoSprint = false;
      this._resetJoyVisual();
    };
    window.addEventListener('pointermove', onJoyMove, { passive: false });
    window.addEventListener('pointerup', onJoyEnd);
    window.addEventListener('pointercancel', onJoyEnd);

    // Mobile Steering Left / Right Arrows + Gas / Brake while driving!
    const bindHold = (btn, setter) => {
      if (!btn) return;
      const down = (e) => { e.preventDefault(); e.stopPropagation(); btn.classList.add('active'); setter(true); };
      const up = () => { btn.classList.remove('active'); setter(false); };
      btn.addEventListener('pointerdown', down);
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', up);
      btn.addEventListener('pointerleave', up);
    };
    bindHold(this.btnMobSteerL, (v) => { this.mobSteerLeft = v; });
    bindHold(this.btnMobSteerR, (v) => { this.mobSteerRight = v; });
    bindHold(this.btnMobGas, (v) => { this.mobGas = v; });
    bindHold(this.btnMobBrake, (v) => { this.mobBrake = v; });

    this.elLookZone?.addEventListener('pointerdown', (e) => {
      if (this.paused || this.lookPointerId !== null) return;
      e.preventDefault();
      this.lookPointerId = e.pointerId;
      this.lastLookX = e.clientX;
      this.lastLookY = e.clientY;
      this.elLookZone.setPointerCapture?.(e.pointerId);
    });
    this.elLookZone?.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.lookPointerId) return;
      e.preventDefault();
      const dx = e.clientX - this.lastLookX;
      const dy = e.clientY - this.lastLookY;
      this.lastLookX = e.clientX;
      this.lastLookY = e.clientY;
      const touchSens = 0.0052 * this.lookSensitivity;
      this.callbacks.onLook?.(dx * touchSens, -dy * touchSens);
    });
    const endLook = (e) => {
      if (e.pointerId !== this.lookPointerId) return;
      this.lookPointerId = null;
    };
    this.elLookZone?.addEventListener('pointerup', endLook);
    this.elLookZone?.addEventListener('pointercancel', endLook);

    this.btnMobJump?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.jumpQueued = true;
      this.mobileJumpHeld = true;
    });
    const endJump = () => { this.mobileJumpHeld = false; };
    this.btnMobJump?.addEventListener('pointerup', endJump);
    this.btnMobJump?.addEventListener('pointercancel', endJump);

    this.btnMobSprint?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.mobileSprint = !this.mobileSprint;
      this.btnMobSprint.classList.toggle('active', this.mobileSprint);
    });

    const bindScaleHold = (btn, factor) => {
      btn?.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this._stopScaleHold();
        btn.classList.add('active');
        this.callbacks.onScaleStep?.(factor);
        this._scaleHoldTimer = setInterval(() => this.callbacks.onScaleStep?.(factor), 120);
      });
      btn?.addEventListener('pointerup', () => this._stopScaleHold());
      btn?.addEventListener('pointercancel', () => this._stopScaleHold());
    };
    bindScaleHold(this.btnMobGrow, 1.38);
    bindScaleHold(this.btnMobShrink, 1 / 1.38);
  }

  _stopScaleHold() {
    if (this._scaleHoldTimer) {
      clearInterval(this._scaleHoldTimer);
      this._scaleHoldTimer = null;
    }
    this.btnMobGrow?.classList.remove('active');
    this.btnMobShrink?.classList.remove('active');
  }

  _updateJoy(cx, cy) {
    let dx = cx - this.joyOriginX;
    let dy = cy - this.joyOriginY;
    const dist = Math.hypot(dx, dy);
    if (dist > this.joyMaxRadius) {
      dx = (dx / dist) * this.joyMaxRadius;
      dy = (dy / dist) * this.joyMaxRadius;
    }
    if (this.elJoystickKnob) {
      this.elJoystickKnob.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
    }
    const nx = dx / this.joyMaxRadius;
    const ny = -dy / this.joyMaxRadius;
    const nd = Math.hypot(nx, ny);
    if (nd < 0.1) {
      this.joyX = 0;
      this.joyY = 0;
      this.joyAutoSprint = false;
    } else {
      this.joyX = nx;
      this.joyY = ny;
      this.joyAutoSprint = nd > 0.94 && ny > 0.5;
    }
  }

  _resetJoyVisual() {
    this.elJoystickBase?.classList.remove('active');
    if (this.elJoystickKnob) this.elJoystickKnob.style.transform = 'translate3d(0,0,0)';
  }

  consumeMouseDelta() {
    const out = { dx: this.mouseDeltaFrame.dx, dy: this.mouseDeltaFrame.dy };
    this.mouseDeltaFrame.dx = 0;
    this.mouseDeltaFrame.dy = 0;
    return out;
  }

  pollFrameInput(gp = null) {
    if (this.paused) {
      this.jumpQueued = false;
      return { forward: 0, right: 0, sprint: false, crouch: false, jumpPressed: false, jumpHeld: false, fireHeld: false };
    }
    const kbFwd = (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) - (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const kbRight = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    const mobDriveFwd = (this.mobGas ? 1 : 0) - (this.mobBrake ? 1 : 0);
    const mobDriveSteer = (this.mobSteerRight ? 1 : 0) - (this.mobSteerLeft ? 1 : 0);
    const gpFwd = gp?.connected ? gp.leftY : 0;
    const gpRight = gp?.connected ? gp.leftX : 0;

    const jumpPressed = this.jumpQueued || Boolean(gp?.jumpPressed);
    this.jumpQueued = false;
    return {
      forward: Math.max(-1, Math.min(1, kbFwd + this.joyY + mobDriveFwd + gpFwd)),
      right: Math.max(-1, Math.min(1, kbRight + this.joyX + mobDriveSteer + gpRight)),
      sprint: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.mobileSprint || this.joyAutoSprint || Boolean(gp?.sprint),
      crouch: this.keys.has('KeyC') || this.keys.has('ControlLeft') || this.keys.has('ControlRight') || Boolean(gp?.crouch),
      jumpPressed,
      jumpHeld: this.keys.has('Space') || this.mobileJumpHeld || Boolean(gp?.jumpHeld),
      fireHeld: this.fireHeld || Boolean(gp?.fireHeld),
    };
  }
}
