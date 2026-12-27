/**
 * WalkTheWorld — Unified Full-Game Controller & Stick Calibration Manager
 *
 * Supports Xbox, PlayStation (DualSense/DualShock USB & Bluetooth), Nintendo Switch Pro,
 * DirectInput / generic USB HID gamepads, AND USB FPV Radio Transmitters across EVERY mode:
 *   - Smart Auto-Detection of non-standard right-stick axis mappings (fixes PS4/PS5/DirectInput
 *     controllers where axes[3] is a resting analog trigger at -1.0 causing camera to look straight up!)
 *   - Unmoved pegged-axis guard so resting -1.0 / +1.0 triggers NEVER spin the camera on plug-in
 *   - Full-range Neutral Recenter (-0.98..+0.98), Full-Circle Min/Max Range Calibration,
 *     1-click Right-Stick Axis Preset / Live Axis Auto-Detect, Deadzone, Sensitivity, Invert Y,
 *     and FPV Radio Uncentered Throttle mode.
 */

import { STORAGE_KEYS } from './config.js?v=70';

const DEFAULT_CAL = {
  deadzone: 0.08,
  lookSensitivity: 1.0,
  invertY: false,
  radioThrottleMode: 'auto', // 'auto' | 'radio' | 'gamepad'
  rStickPreset: 'auto',      // 'auto' | '2_3' | '2_5' | '3_4' | '4_5' | 'custom'
  axisMap: { lx: 0, ly: 1, rx: 2, ry: 3 },
  axes: {
    lx: { center: 0, min: -1, max: 1 },
    ly: { center: 0, min: -1, max: 1 },
    rx: { center: 0, min: -1, max: 1 },
    ry: { center: 0, min: -1, max: 1 },
  },
};

const RSTICK_PRESETS = {
  '2_3': { rx: 2, ry: 3 },
  '2_5': { rx: 2, ry: 5 },
  '3_4': { rx: 3, ry: 4 },
  '4_5': { rx: 4, ry: 5 },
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
    this._detectedAxisMap = { lx: 0, ly: 1, rx: 2, ry: 3 };
    this._lastPadSignature = '';

    // Per-physical-axis resting/movement tracking (prevents unmoved -1.0 triggers from spinning camera!)
    this._axisInitial = [];
    this._axisMoved = [];

    // Live raw & calibrated stick snapshots (used by Settings live stick monitors!)
    this.allRawAxes = [];
    this.rawAxes = { lx: 0, ly: 0, rx: 0, ry: 0 };
    this.calAxes = { lx: 0, ly: 0, rx: 0, ry: 0 };

    // Interactive full-circle range calibration & right-stick auto-map state
    this.calibratingRange = false;
    this._recRange = null;
    this.detectingRightStick = false;
    this._detectBaseline = null;
    this._detectTravel = null;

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
      const rPreset = ['auto', '2_3', '2_5', '3_4', '4_5', 'custom'].includes(parsed.rStickPreset)
        ? parsed.rStickPreset
        : 'auto';
      const am = parsed.axisMap || DEFAULT_CAL.axisMap;
      return {
        deadzone: clamp(Number(parsed.deadzone) || 0.08, 0, 0.30),
        lookSensitivity: clamp(Number(parsed.lookSensitivity) || 1.0, 0.4, 2.5),
        invertY: Boolean(parsed.invertY),
        radioThrottleMode: ['auto', 'radio', 'gamepad'].includes(parsed.radioThrottleMode)
          ? parsed.radioThrottleMode
          : 'auto',
        rStickPreset: rPreset,
        axisMap: {
          lx: clamp(parseInt(am.lx, 10) || 0, 0, 9),
          ly: clamp(parseInt(am.ly, 10) || 1, 0, 9),
          rx: clamp(Number.isFinite(parseInt(am.rx, 10)) ? parseInt(am.rx, 10) : 2, 0, 9),
          ry: clamp(Number.isFinite(parseInt(am.ry, 10)) ? parseInt(am.ry, 10) : 3, 0, 9),
        },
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
      // Allow full -0.98..+0.98 center offset so offset/drifted sticks can ALWAYS be zeroed!
      center: clamp(Number(a?.center) || 0, -0.98, 0.98),
      min: clamp(Number(a?.min ?? -1), -1.0, -0.10),
      max: clamp(Number(a?.max ?? 1), 0.10, 1.0),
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
    this.detectingRightStick = false;
    this._detectBaseline = null;
    this._detectTravel = null;
    this._lastPadSignature = '';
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

  setRightStickPreset(preset) {
    if (!['auto', '2_3', '2_5', '3_4', '4_5', 'custom'].includes(preset)) return;
    this.cal.rStickPreset = preset;
    if (RSTICK_PRESETS[preset]) {
      this.cal.axisMap.rx = RSTICK_PRESETS[preset].rx;
      this.cal.axisMap.ry = RSTICK_PRESETS[preset].ry;
      // Reset right-stick centers cleanly when switching physical axes
      this.cal.axes.rx = { center: 0, min: -1, max: 1 };
      this.cal.axes.ry = { center: 0, min: -1, max: 1 };
    }
    this.saveCalibration();
  }

  getActiveAxisMap() {
    if (this.cal.rStickPreset === 'auto') {
      return this._detectedAxisMap;
    }
    if (RSTICK_PRESETS[this.cal.rStickPreset]) {
      return {
        lx: 0,
        ly: 1,
        rx: RSTICK_PRESETS[this.cal.rStickPreset].rx,
        ry: RSTICK_PRESETS[this.cal.rStickPreset].ry,
      };
    }
    return this.cal.axisMap;
  }

  isRadioThrottle() {
    if (this.cal.radioThrottleMode === 'radio') return true;
    if (this.cal.radioThrottleMode === 'gamepad') return false;
    return this.autoDetectedRadio;
  }

  /**
   * Auto-detect non-standard HID / DualSense / Switch / DirectInput right-stick axes!
   * Fixes the classic bug where axes[3] is L2/R2 trigger resting at -1.0 (which looks like
   * Right Stick held 100% UP!) while the real right stick is on axes[2,5] or axes[3,4].
   */
  _autoDetectAxisMap(gp) {
    const ax = gp.axes || [];
    const n = ax.length;
    const map = { lx: 0, ly: 1, rx: 2, ry: 3 };

    const isCentered = (i) => i < n && Math.abs(Number(ax[i]) || 0) < 0.35;
    const isPegged = (i) => i < n && Math.abs(Number(ax[i]) || 0) > 0.72;

    if (n >= 6) {
      // Classic DualShock / DualSense / DirectInput HID: axes[2]=RX, axes[3]=L2(-1), axes[4]=R2(-1), axes[5]=RY!
      if (isPegged(3) && isCentered(2) && isCentered(5)) {
        map.rx = 2;
        map.ry = 5;
      } else if (isPegged(2) && isCentered(3) && isCentered(4)) {
        // DirectInput Xbox/3rd-party HID: axes[2]=Triggers(-1), axes[3]=RX, axes[4]=RY!
        map.rx = 3;
        map.ry = 4;
      } else if (isPegged(2) && isPegged(3) && isCentered(4) && isCentered(5)) {
        map.rx = 4;
        map.ry = 5;
      } else if (isPegged(3) && !isPegged(4) && isCentered(4)) {
        map.rx = 2;
        map.ry = 4;
      }
    } else if (n === 5) {
      if (isPegged(2) && isCentered(3) && isCentered(4)) {
        map.rx = 3;
        map.ry = 4;
      } else if (isPegged(3) && isCentered(2) && isCentered(4)) {
        map.rx = 2;
        map.ry = 4;
      }
    }

    this._detectedAxisMap = map;
  }

  /**
   * Capture current resting neutral stick centers (supports full -0.98..+0.98 range!)
   * AND automatically remaps right-stick Y if it's currently stuck on a pegged -1.0 trigger!
   */
  recenterNeutral() {
    const gp = this._findActiveGamepad();
    if (!gp || !this.connected) return false;

    if (this.cal.rStickPreset === 'auto') {
      this._autoDetectAxisMap(gp);
    }

    const am = this.getActiveAxisMap();
    const ax = gp.axes || [];
    const rLx = Number(ax[am.lx]) || 0;
    const rLy = Number(ax[am.ly]) || 0;
    const rRx = Number(ax[am.rx]) || 0;
    const rRy = Number(ax[am.ry]) || 0;

    this.cal.axes.lx.center = clamp(rLx, -0.98, 0.98);
    this.cal.axes.ly.center = clamp(rLy, -0.98, 0.98);
    this.cal.axes.rx.center = clamp(rRx, -0.98, 0.98);
    this.cal.axes.ry.center = clamp(rRy, -0.98, 0.98);
    this.saveCalibration();
    return true;
  }

  startRangeCalibration() {
    this.calibratingRange = true;
    const ax = this.allRawAxes;
    this._recRange = {
      lx: { min: this.rawAxes.lx, max: this.rawAxes.lx },
      ly: { min: this.rawAxes.ly, max: this.rawAxes.ly },
      rx: { min: this.rawAxes.rx, max: this.rawAxes.rx },
      ry: { min: this.rawAxes.ry, max: this.rawAxes.ry },
      all: ax.map((v) => ({ min: v, max: v, start: v })),
    };
  }

  finishRangeCalibration() {
    if (!this.calibratingRange || !this._recRange) return false;
    this.calibratingRange = false;

    // Also auto-detect if Right Stick moved on different physical axes (e.g. axes 2 & 5 or 3 & 4)!
    const am = this.getActiveAxisMap();
    const all = this._recRange.all || [];
    const rxSpan = this._recRange.rx.max - this._recRange.rx.min;
    const rySpan = this._recRange.ry.max - this._recRange.ry.min;

    if ((rxSpan < 0.35 || rySpan < 0.35) && all.length > 4) {
      const movedExtra = [];
      for (let i = 0; i < all.length; i++) {
        if (i === am.lx || i === am.ly) continue;
        const span = all[i].max - all[i].min;
        if (span >= 0.45) movedExtra.push({ idx: i, span, min: all[i].min, max: all[i].max, start: all[i].start });
      }
      if (movedExtra.length >= 2) {
        // Pick the 2 axes with biggest travel and preserve ascending index order (X then Y)
        movedExtra.sort((a, b) => b.span - a.span);
        const top2 = movedExtra.slice(0, 2).sort((a, b) => a.idx - b.idx);
        this.cal.rStickPreset = 'custom';
        this.cal.axisMap.rx = top2[0].idx;
        this.cal.axisMap.ry = top2[1].idx;
        this.cal.axes.rx = {
          center: clamp(top2[0].start, -0.98, 0.98),
          min: clamp(top2[0].min, -1.0, -0.10),
          max: clamp(top2[0].max, 0.10, 1.0),
        };
        this.cal.axes.ry = {
          center: clamp(top2[1].start, -0.98, 0.98),
          min: clamp(top2[1].min, -1.0, -0.10),
          max: clamp(top2[1].max, 0.10, 1.0),
        };
      }
    }

    for (const k of ['lx', 'ly', 'rx', 'ry']) {
      const r = this._recRange[k];
      if (r.max - r.min >= 0.45) {
        this.cal.axes[k].min = clamp(r.min, -1.0, -0.10);
        this.cal.axes[k].max = clamp(r.max, 0.10, 1.0);
      }
    }
    this._recRange = null;
    this.saveCalibration();
    return true;
  }

  /**
   * 1-click Right Stick Auto-Mapper: user wiggles ONLY their Right Stick in a circle,
   * and we automatically detect & bind the exact 2 physical axes!
   */
  startRightStickDetect() {
    const gp = this._findActiveGamepad();
    if (!gp || !this.connected) return false;
    this.detectingRightStick = true;
    const ax = Array.from(gp.axes || [], (v) => Number(v) || 0);
    this._detectBaseline = ax.slice();
    this._detectTravel = ax.map((v) => ({ min: v, max: v }));
    return true;
  }

  finishRightStickDetect() {
    if (!this.detectingRightStick || !this._detectTravel) return null;
    this.detectingRightStick = false;
    const am = this.getActiveAxisMap();
    const candidates = [];
    for (let i = 0; i < this._detectTravel.length; i++) {
      if (i === am.lx || i === am.ly) continue;
      const t = this._detectTravel[i];
      const span = t.max - t.min;
      if (span >= 0.35) {
        candidates.push({ idx: i, span, min: t.min, max: t.max, base: this._detectBaseline[i] || 0 });
      }
    }
    this._detectBaseline = null;
    this._detectTravel = null;

    if (candidates.length < 2) return null;
    candidates.sort((a, b) => b.span - a.span);
    const pair = candidates.slice(0, 2).sort((a, b) => a.idx - b.idx);
    this.cal.rStickPreset = 'custom';
    this.cal.axisMap.rx = pair[0].idx;
    this.cal.axisMap.ry = pair[1].idx;
    this.cal.axes.rx = {
      center: clamp(pair[0].base, -0.98, 0.98),
      min: clamp(pair[0].min, -1.0, -0.10),
      max: clamp(pair[0].max, 0.10, 1.0),
    };
    this.cal.axes.ry = {
      center: clamp(pair[1].base, -0.98, 0.98),
      min: clamp(pair[1].min, -1.0, -0.10),
      max: clamp(pair[1].max, 0.10, 1.0),
    };
    this.saveCalibration();
    return { rx: pair[0].idx, ry: pair[1].idx };
  }

  _syncConnectedInfo(gp) {
    if (!gp || !gp.connected) {
      this.connected = false;
      this.name = '';
      this.autoDetectedRadio = false;
      this._lastPadSignature = '';
      return;
    }
    this.connected = true;
    this.name = gp.id || 'Game Controller';
    const low = this.name.toLowerCase();
    this.autoDetectedRadio =
      /radiomaster|edgetx|opentx|tango|frsky|betafpv|jumper|tbs|spektrum|dji fpv|flysky|elrs/.test(low);

    const sig = `${gp.id}|${gp.mapping}|${(gp.axes || []).length}`;
    if (sig !== this._lastPadSignature) {
      this._lastPadSignature = sig;
      const ax = gp.axes || [];
      this._axisInitial = Array.from(ax, (v) => Number(v) || 0);
      this._axisMoved = Array.from(ax, () => false);
      this._autoDetectAxisMap(gp);
    }
  }

  _findActiveGamepad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of pads) {
      if (gp && gp.connected) {
        this._syncConnectedInfo(gp);
        const ax = gp.axes || [];
        this.allRawAxes = Array.from(ax, (v) => Number(v) || 0);

        for (let i = 0; i < this.allRawAxes.length; i++) {
          if (this._axisInitial[i] === undefined) {
            this._axisInitial[i] = this.allRawAxes[i];
            this._axisMoved[i] = false;
          } else if (!this._axisMoved[i] && Math.abs(this.allRawAxes[i] - this._axisInitial[i]) > 0.08) {
            this._axisMoved[i] = true;
          }
        }

        const am = this.getActiveAxisMap();
        this.rawAxes.lx = Number(ax[am.lx]) || 0;
        this.rawAxes.ly = Number(ax[am.ly]) || 0;
        this.rawAxes.rx = Number(ax[am.rx]) || 0;
        this.rawAxes.ry = Number(ax[am.ry]) || 0;
        return gp;
      }
    }
    this.connected = false;
    this.name = '';
    this.autoDetectedRadio = false;
    this.allRawAxes = [];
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

  _applyAxisCal(raw, axisCal, dz, physIdx, uncentered = false) {
    // Guard against unmoved analog triggers resting at -1.0 or +1.0 (NEVER spin the camera!)
    if (
      !uncentered &&
      physIdx !== undefined &&
      !this._axisMoved[physIdx] &&
      Math.abs(this._axisInitial[physIdx] || 0) > 0.78 &&
      Math.abs(raw - (this._axisInitial[physIdx] || 0)) < 0.08
    ) {
      return 0;
    }

    if (uncentered) {
      const span = Math.max(0.35, axisCal.max - axisCal.min);
      return clamp(((raw - axisCal.min) / span) * 2 - 1, -1, 1);
    }

    const delta = raw - axisCal.center;
    if (Math.abs(delta) <= dz * 0.65) return 0;

    const posSpan = Math.max(0.20, axisCal.max - axisCal.center);
    const negSpan = Math.max(0.20, axisCal.center - axisCal.min);
    let norm = delta >= 0 ? delta / posSpan : delta / negSpan;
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
      if (this._recRange.all) {
        for (let i = 0; i < this.allRawAxes.length; i++) {
          const v = this.allRawAxes[i];
          if (!this._recRange.all[i]) this._recRange.all[i] = { min: v, max: v, start: v };
          if (v < this._recRange.all[i].min) this._recRange.all[i].min = v;
          if (v > this._recRange.all[i].max) this._recRange.all[i].max = v;
        }
      }
    }

    // Record travel during 1-click Right-Stick Auto-Detect
    if (this.detectingRightStick && this._detectTravel) {
      for (let i = 0; i < this.allRawAxes.length; i++) {
        const v = this.allRawAxes[i];
        if (!this._detectTravel[i]) this._detectTravel[i] = { min: v, max: v };
        if (v < this._detectTravel[i].min) this._detectTravel[i].min = v;
        if (v > this._detectTravel[i].max) this._detectTravel[i].max = v;
      }
    }

    const am = this.getActiveAxisMap();
    const dz = this.cal.deadzone;
    const radioMode = this.isRadioThrottle();
    const lx = this._applyAxisCal(this.rawAxes.lx, this.cal.axes.lx, dz, am.lx, false);
    const lyRawCal = this._applyAxisCal(this.rawAxes.ly, this.cal.axes.ly, dz, am.ly, radioMode);
    const rx = this._applyAxisCal(this.rawAxes.rx, this.cal.axes.rx, dz, am.rx, false);
    const ryRawCal = this._applyAxisCal(this.rawAxes.ry, this.cal.axes.ry, dz, am.ry, false);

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
      axisMap: am,
      allRawAxes: this.allRawAxes,
      lx,
      ly,
      rx,
      ry,
      lookYawDelta: 0,
      lookPitchDelta: 0,
      lt: val(6),
      rt: val(7),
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
      dpadUpPressed: !paused && pressed(12),       // D-Pad Up (Drone Cam Tilt +5°)
      dpadDownPressed: !paused && pressed(13),     // D-Pad Down (Drone Cam Tilt -5°)
      weaponCycleDelta: !paused ? (pressed(15) ? 1 : pressed(14) ? -1 : 0) : 0, // D-Pad Right / Left
      scaleFactor: 1.0,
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
      const lookScale = 2.45 * this.cal.lookSensitivity * Math.min(dt, 0.05);
      const curve = (v) => Math.sign(v) * (0.45 * Math.abs(v) + 0.55 * v * v);
      state.lookYawDelta = curve(rx) * lookScale;
      state.lookPitchDelta = curve(ry) * lookScale * 0.82;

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
