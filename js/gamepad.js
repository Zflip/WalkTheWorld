/**
 * WalkTheWorld — Unified Full-Game Controller & Stick Calibration Manager
 *
 * Supports Xbox, PlayStation (DualSense/DualShock), Nintendo Switch Pro, generic USB/Bluetooth
 * controllers, AND USB FPV Radio Transmitters (RadioMaster, TBS Tango 2, BetaFPV, FrSky) across
 * EVERY mode in WalkTheWorld:
 *   - On Foot / Swimming / Combat: Left Stick move, Right Stick look, A jump/vault, B crouch,
 *     RT punch/fire, LT block, RB heavy kick, X reload, Y enter/exit vehicle, LB fly toggle,
 *     D-Pad Up/Down scale size, D-Pad Left/Right cycle weapons, L3 sprint, R3 1P/3P,
 *     View/Share reset 180 cm, Start/Menu launch/land FPV drone!
 *   - Driving Cars & Piloting Boats: Left Stick X steer, Right Stick free-look, RT gas, LT brake/rev,
 *     A/B drift/handbrake, Y exit, R3 chase/hood camera!
 *   - Pure ACRO FPV Drone: Calibrated Mode-2 sticks (Throttle/Yaw/Pitch/Roll), Y FPV/3P,
 *     B reset at pilot, LB/RB camera tilt, Start/Menu land!
 *   - Built-in persistent Stick Calibration (Neutral Recenter, Full-Circle Range Min/Max,
 *     Deadzone slider, Look Sensitivity slider, Invert Y, and Radio Uncentered Throttle toggle).
 */

import { STORAGE_KEYS } from './config.js?v=68';

const DEFAULT_CAL = {
  deadzone: 0.08,
  lookSensitivity: 1.0,
  invertY: false,
  radioThrottleMode: 'auto', // 'auto' | 'radio' | 'gamepad'
  axes: {
    lx: { center: 0, min: -1, max: 1 },
    ly: { center: 0, min: -1, max: 1 },
    rx: { center: 0, min: -1, max: 1 },
    ry: { center: 0, min: -1, max: 1 },
  },
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export class GamepadManager {
  constructor() {
    this.cal = this._loadCalibration();
    this.connected = false;
    this.name = '';
    this.autoDetectedRadio = false;

    // Live raw & calibrated stick snapshots (used by Settings live stick monitors!)
    this.rawAxes = { lx: 0, ly: 0, rx: 0, ry: 0 };
    this.calAxes = { lx: 0, ly: 0, rx: 0, ry: 0 };

    // Interactive full-circle range calibration recording state
    this.calibratingRange = false;
    this._recRange = null;

    // Edge-detection & hold timers
    this._prevButtons = [];
    this._scaleRepeatTimer = 0;

    window.addEventListener('gamepadconnected', (e) => {
      this._syncConnectedInfo(e.gamepad);
    });
    window.addEventListener('gamepaddisconnected', () => {
      this._findActiveGamepad();
    });
  }

  _loadCalibration() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.GAMEPAD_CAL);
      if (!raw) return structuredClone(DEFAULT_CAL);
      const parsed = JSON.parse(raw);
      return {
        deadzone: clamp(Number(parsed.deadzone) || 0.08, 0, 0.30),
        lookSensitivity: clamp(Number(parsed.lookSensitivity) || 1.0, 0.4, 2.5),
        invertY: Boolean(parsed.invertY),
        radioThrottleMode: ['auto', 'radio', 'gamepad'].includes(parsed.radioThrottleMode)
          ? parsed.radioThrottleMode
          : 'auto',
        axes: {
          lx: this._sanitizeAxisCal(parsed.axes?.lx),
          ly: this._sanitizeAxisCal(parsed.axes?.ly),
          rx: this._sanitizeAxisCal(parsed.axes?.rx),
          ry: this._sanitizeAxisCal(parsed.axes?.ry),
        },
      };
    } catch {
      return structuredClone(DEFAULT_CAL);
    }
  }

  _sanitizeAxisCal(a) {
    return {
      center: clamp(Number(a?.center) || 0, -0.5, 0.5),
      min: clamp(Number(a?.min ?? -1), -1.0, -0.25),
      max: clamp(Number(a?.max ?? 1), 0.25, 1.0),
    };
  }

  saveCalibration() {
    try {
      localStorage.setItem(STORAGE_KEYS.GAMEPAD_CAL, JSON.stringify(this.cal));
    } catch {}
  }

  resetCalibration() {
    this.cal = structuredClone(DEFAULT_CAL);
    this.calibratingRange = false;
    this._recRange = null;
    this.saveCalibration();
  }

  setDeadzone(dz) {
    this.cal.deadzone = clamp(Number(dz) || 0, 0, 0.30);
    this.saveCalibration();
  }

  setLookSensitivity(sens) {
    this.cal.lookSensitivity = clamp(Number(sens) || 1.0, 0.4, 2.5);
    this.saveCalibration();
  }

  setInvertY(inv) {
    this.cal.invertY = Boolean(inv);
    this.saveCalibration();
  }

  setRadioThrottleMode(mode) {
    if (['auto', 'radio', 'gamepad'].includes(mode)) {
      this.cal.radioThrottleMode = mode;
      this.saveCalibration();
    }
  }

  isRadioThrottle() {
    if (this.cal.radioThrottleMode === 'radio') return true;
    if (this.cal.radioThrottleMode === 'gamepad') return false;
    return this.autoDetectedRadio;
  }

  /**
   * Capture current resting neutral stick centers to eliminate stick drift!
   */
  recenterNeutral() {
    this._findActiveGamepad();
    if (!this.connected) return false;
    this.cal.axes.lx.center = clamp(this.rawAxes.lx, -0.45, 0.45);
    this.cal.axes.ly.center = clamp(this.rawAxes.ly, -0.45, 0.45);
    this.cal.axes.rx.center = clamp(this.rawAxes.rx, -0.45, 0.45);
    this.cal.axes.ry.center = clamp(this.rawAxes.ry, -0.45, 0.45);
    this.saveCalibration();
    return true;
  }

  startRangeCalibration() {
    this.calibratingRange = true;
    this._recRange = {
      lx: { min: this.rawAxes.lx, max: this.rawAxes.lx },
      ly: { min: this.rawAxes.ly, max: this.rawAxes.ly },
      rx: { min: this.rawAxes.rx, max: this.rawAxes.rx },
      ry: { min: this.rawAxes.ry, max: this.rawAxes.ry },
    };
  }

  finishRangeCalibration() {
    if (!this.calibratingRange || !this._recRange) return false;
    this.calibratingRange = false;
    for (const k of ['lx', 'ly', 'rx', 'ry']) {
      const r = this._recRange[k];
      if (r.max - r.min >= 0.45) {
        this.cal.axes[k].min = clamp(r.min, -1.0, -0.25);
        this.cal.axes[k].max = clamp(r.max, 0.25, 1.0);
      }
    }
    this._recRange = null;
    this.saveCalibration();
    return true;
  }

  _syncConnectedInfo(gp) {
    if (!gp || !gp.connected) {
      this.connected = false;
      this.name = '';
      this.autoDetectedRadio = false;
      return;
    }
    this.connected = true;
    this.name = gp.id || 'Game Controller';
    const low = this.name.toLowerCase();
    this.autoDetectedRadio =
      /radiomaster|edgetx|opentx|tango|frsky|betafpv|jumper|tbs|spektrum|dji fpv|flysky|elrs/.test(low);
  }

  _findActiveGamepad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of pads) {
      if (gp && gp.connected) {
        this._syncConnectedInfo(gp);
        const ax = gp.axes || [];
        this.rawAxes.lx = Number(ax[0]) || 0;
        this.rawAxes.ly = Number(ax[1]) || 0;
        this.rawAxes.rx = Number(ax[2]) || 0;
        this.rawAxes.ry = Number(ax[3]) || 0;
        return gp;
      }
    }
    this.connected = false;
    this.name = '';
    this.autoDetectedRadio = false;
    this.rawAxes.lx = 0;
    this.rawAxes.ly = 0;
    this.rawAxes.rx = 0;
    this.rawAxes.ry = 0;
    this.calAxes.lx = 0;
    this.calAxes.ly = 0;
    this.calAxes.rx = 0;
    this.calAxes.ry = 0;
    return null;
  }

  _applyAxisCal(raw, axisCal, dz, uncentered = false) {
    if (uncentered) {
      const span = Math.max(0.35, axisCal.max - axisCal.min);
      return clamp(((raw - axisCal.min) / span) * 2 - 1, -1, 1);
    }
    const delta = raw - axisCal.center;
    let norm = delta >= 0
      ? delta / Math.max(0.25, axisCal.max - axisCal.center)
      : delta / Math.max(0.25, axisCal.center - axisCal.min);
    norm = clamp(norm, -1, 1);
    if (Math.abs(norm) <= dz) return 0;
    return ((Math.abs(norm) - dz) / Math.max(0.05, 1 - dz)) * Math.sign(norm);
  }

  /**
   * Poll controller every animation frame (also updates live stick monitors while Settings is open!).
   */
  poll(dt = 0.016, paused = false) {
    const gp = this._findActiveGamepad();
    if (!gp) {
      this._prevButtons = [];
      return null;
    }

    // Record live min/max during interactive full-circle range calibration
    if (this.calibratingRange && this._recRange) {
      for (const k of ['lx', 'ly', 'rx', 'ry']) {
        const v = this.rawAxes[k];
        if (v < this._recRange[k].min) this._recRange[k].min = v;
        if (v > this._recRange[k].max) this._recRange[k].max = v;
      }
    }

    const dz = this.cal.deadzone;
    const radioMode = this.isRadioThrottle();
    const lx = this._applyAxisCal(this.rawAxes.lx, this.cal.axes.lx, dz, false);
    const lyRawCal = this._applyAxisCal(this.rawAxes.ly, this.cal.axes.ly, dz, radioMode);
    const rx = this._applyAxisCal(this.rawAxes.rx, this.cal.axes.rx, dz, false);
    const ryRawCal = this._applyAxisCal(this.rawAxes.ry, this.cal.axes.ry, dz, false);

    // Up on stick is negative in standard HTML5 Gamepad API -> invert so +1 = Forward / Up!
    const ly = -lyRawCal;
    const ry = this.cal.invertY ? ryRawCal : -ryRawCal;

    this.calAxes.lx = lx;
    this.calAxes.ly = ly;
    this.calAxes.rx = rx;
    this.calAxes.ry = ry;

    const btns = gp.buttons || [];
    const isDown = (i) => Boolean(btns[i]?.pressed);
    const val = (i) => Number(btns[i]?.value) || (isDown(i) ? 1 : 0);
    const pressed = (i) => isDown(i) && !this._prevButtons[i];

    const state = {
      connected: true,
      name: this.name,
      isRadio: radioMode,
      lx,
      ly,
      rx,
      ry,
      // Smooth curved analog look speed (rad/frame)
      lookYawDelta: 0,
      lookPitchDelta: 0,
      // Analog triggers (0..1)
      lt: val(6),
      rt: val(7),
      // Buttons (edge-triggered & held)
      jumpPressed: !paused && pressed(0),          // A / Cross
      jumpHeld: !paused && isDown(0),
      crouchHeld: !paused && isDown(1),            // B / Circle
      bPressed: !paused && pressed(1),
      reloadPressed: !paused && pressed(2),        // X / Square
      interactPressed: !paused && pressed(3),      // Y / Triangle
      toggleFlyPressed: !paused && pressed(4),     // LB
      kickPressed: !paused && pressed(5),          // RB
      lbPressed: !paused && pressed(4),
      rbPressed: !paused && pressed(5),
      blockHeld: !paused && val(6) > 0.25,         // LT
      fireHeld: !paused && val(7) > 0.25,          // RT
      firePressed: !paused && val(7) > 0.35 && !(this._prevButtons[7]),
      resetSizePressed: !paused && pressed(8),     // View / Share
      toggleDronePressed: !paused && pressed(9),   // Start / Menu
      sprintHeld: !paused && isDown(10),           // L3
      toggleViewPressed: !paused && pressed(11),   // R3
      weaponCycleDelta: !paused ? (pressed(15) ? 1 : pressed(14) ? -1 : 0) : 0, // D-Pad Right / Left
      scaleFactor: 1.0,
      // Direct FPV Mode-2 calibrated values
      fpvThrottle: radioMode
        ? clamp((ly + 1) * 0.5, 0.04, 1.0)
        : clamp(0.195 + ly * (ly >= 0 ? 0.805 : 0.175), 0.04, 1.0),
      fpvYaw: lx,
      fpvPitch: ry,
      fpvRoll: rx,
      fpvActive:
        Math.abs(lx) > 0 ||
        Math.abs(rx) > 0 ||
        Math.abs(ry) > 0 ||
        Math.abs(ly) > 0.05 ||
        radioMode,
    };

    if (!paused) {
      // Nonlinear response curve on right stick: precise slow aim + fast turns!
      const lookScale = 2.45 * this.cal.lookSensitivity * Math.min(dt, 0.05);
      const curve = (v) => Math.sign(v) * (0.45 * Math.abs(v) + 0.55 * v * v);
      state.lookYawDelta = curve(rx) * lookScale;
      state.lookPitchDelta = curve(ry) * lookScale * 0.82;

      // D-Pad Up (12) / Down (13): smooth hold-to-grow / shrink player scale
      const dUp = isDown(12);
      const dDown = isDown(13);
      if (dUp || dDown) {
        this._scaleRepeatTimer -= dt;
        if (pressed(12) || pressed(13)) {
          state.scaleFactor = dUp ? 1.55 : 1 / 1.55;
          this._scaleRepeatTimer = 0.24;
        } else if (this._scaleRepeatTimer <= 0) {
          state.scaleFactor = dUp ? 1.24 : 1 / 1.24;
          this._scaleRepeatTimer = 0.11;
        }
      } else {
        this._scaleRepeatTimer = 0;
      }
    }

    this._prevButtons = btns.map((b, idx) => (idx === 7 ? val(7) > 0.35 : Boolean(b?.pressed)));
    return state;
  }
}
