/**
 * WalkTheWorld V2 — Full Gamepad Controller Support + Working Stick Calibration
 *
 *   - Supports walking, sprinting, jumping, crouching, camera look, scale up/down,
 *     vehicles, combat, AND Acro FPV Drone flight (including D-pad Up/Down camera tilt!)
 *   - TRUE resting-baseline calibration: captures each axis's actual resting value (fixing
 *     controllers whose Right Stick Y defaults to -1.0 / fully up!) and cleanly re-normalizes
 *     the remaining travel range + configurable deadzone!
 */

import { STORAGE_KEYS } from './config.js?v=6';

const DEFAULT_CAL = {
  offsets: [0, 0, 0, 0],
  invert: [false, false, false, false],
  deadzone: 0.12,
};

export class GamepadControllerV2 {
  constructor() {
    this.cal = this._loadCal();
    this.connected = false;
    this.name = '';
    this._prevButtons = [];
    this.state = {
      connected: false,
      leftX: 0,
      leftY: 0,
      rightX: 0,
      rightY: 0,
      jumpPressed: false,
      jumpHeld: false,
      sprint: false,
      crouch: false,
      interactPressed: false,
      fireHeld: false,
      firePressed: false,
      scaleGrow: false,
      scaleShrink: false,
      dpadUpPressed: false,
      dpadDownPressed: false,
      rawAxes: [0, 0, 0, 0],
    };
  }

  _loadCal() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.GAMEPAD_CAL) || 'null');
      if (saved && Array.isArray(saved.offsets) && saved.offsets.length >= 4) {
        return {
          offsets: saved.offsets.slice(0, 4).map((v) => Number(v) || 0),
          invert: Array.isArray(saved.invert) ? saved.invert.slice(0, 4).map(Boolean) : [false, false, false, false],
          deadzone: Math.max(0.02, Math.min(0.45, Number(saved.deadzone) || 0.12)),
        };
      }
    } catch {}
    return { offsets: [...DEFAULT_CAL.offsets], invert: [...DEFAULT_CAL.invert], deadzone: DEFAULT_CAL.deadzone };
  }

  _saveCal() {
    try { localStorage.setItem(STORAGE_KEYS.GAMEPAD_CAL, JSON.stringify(this.cal)); } catch {}
  }

  _getActivePad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (let i = 0; i < pads.length; i++) {
      if (pads[i] && pads[i].connected) return pads[i];
    }
    return null;
  }

  /**
   * Capture current resting center of ALL 4 stick axes!
   * Even if an axis rests at -1.0 (fully stuck up), subtracting its resting baseline
   * immediately zeroes it cleanly to 0.00!
   */
  calibrateCenter() {
    const pad = this._getActivePad();
    if (!pad) return false;
    for (let i = 0; i < 4; i++) {
      this.cal.offsets[i] = Number(pad.axes[i] || 0);
    }
    this._saveCal();
    return true;
  }

  resetCalibration() {
    this.cal = { offsets: [0, 0, 0, 0], invert: [false, false, false, false], deadzone: 0.12 };
    this._saveCal();
  }

  setDeadzone(dz) {
    this.cal.deadzone = Math.max(0.02, Math.min(0.45, parseFloat(dz) || 0.12));
    this._saveCal();
  }

  _normalizeAxis(raw, idx) {
    const off = this.cal.offsets[idx] || 0;
    let delta = raw - off;
    // Re-normalize remaining half-range when offset is large (e.g., resting at -1.0 -> travel [0..+2])
    const maxSpan = delta >= 0 ? Math.max(0.25, 1.0 - off) : Math.max(0.25, 1.0 + off);
    let v = Math.max(-1, Math.min(1, delta / maxSpan));
    if (this.cal.invert[idx]) v = -v;
    const dz = this.cal.deadzone;
    if (Math.abs(v) < dz) return 0;
    return Math.sign(v) * ((Math.abs(v) - dz) / Math.max(0.01, 1 - dz));
  }

  poll() {
    const pad = this._getActivePad();
    if (!pad) {
      this.connected = false;
      this.state.connected = false;
      this.state.leftX = this.state.leftY = this.state.rightX = this.state.rightY = 0;
      this.state.jumpPressed = this.state.interactPressed = this.state.firePressed = false;
      this.state.dpadUpPressed = this.state.dpadDownPressed = false;
      this.state.jumpHeld = this.state.sprint = this.state.crouch = this.state.fireHeld = false;
      this.state.scaleGrow = this.state.scaleShrink = false;
      return this.state;
    }

    this.connected = true;
    this.name = pad.id || 'Controller';
    this.state.connected = true;

    const r0 = pad.axes[0] || 0;
    const r1 = pad.axes[1] || 0;
    const r2 = pad.axes[2] || 0;
    const r3 = pad.axes[3] || 0;
    this.state.rawAxes = [r0, r1, r2, r3];

    // Standard gamepad Y axes have UP = -1, so negate for intuitive UP = +1!
    this.state.leftX = this._normalizeAxis(r0, 0);
    this.state.leftY = -this._normalizeAxis(r1, 1);
    this.state.rightX = this._normalizeAxis(r2, 2);
    this.state.rightY = -this._normalizeAxis(r3, 3);

    const btn = (i) => Boolean(pad.buttons?.[i]?.pressed || (pad.buttons?.[i]?.value || 0) > 0.5);
    const just = (i) => btn(i) && !this._prevButtons[i];

    this.state.jumpPressed = just(0);      // A / Cross
    this.state.jumpHeld = btn(0);
    this.state.crouch = btn(1);            // B / Circle
    this.state.interactPressed = just(2);  // X / Square
    this.state.sprint = btn(10) || btn(4); // L3 or LB
    this.state.scaleShrink = btn(4);       // LB
    this.state.scaleGrow = btn(5);         // RB
    this.state.fireHeld = btn(7);          // RT
    this.state.firePressed = just(7);
    this.state.dpadUpPressed = just(12);   // D-Pad Up (drone camera tilt up!)
    this.state.dpadDownPressed = just(13); // D-Pad Down (drone camera tilt down!)

    this._prevButtons = [];
    for (let i = 0; i < (pad.buttons?.length || 0); i++) {
      this._prevButtons[i] = btn(i);
    }
    return this.state;
  }
}
