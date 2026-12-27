/**
 * WalkTheWorld — Comprehensive Procedural WebAudio Sound & Foley Engine
 *
 * Zero-dependency WebAudio synthesizer producing crisp, volume-balanced sounds for
 * EVERY player, vehicle, boat, water, weapon, combat, and UI action:
 *   - Footsteps (walk, run, crouch, giant bass step), Jump, Landing thud, Ledge Vault
 *   - Water entry splash, rhythmic swim strokes, wading splash, climb-out splash
 *   - Car ignition, continuous RPM-modulated engine purr, tire drift screech, door slam
 *   - Soviet Progress-2 Vikhr-30 2-stroke outboard engine hum & water wake rush
 *   - Weapons: Pistol crack, SMG rapid pop, Semi-Auto Rifle crack, Shotgun boom + pump rack,
 *     reload mag click, dry-fire click, weapon switch click, bullet impact/ricochet
 *   - Combat: punch swing, meaty impact, heavy kick boom, guard block, wall slam, KO & respawn
 *   - UI/World: size grow/shrink whoosh, teleport chime, fly mode toggle
 */

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.muted = false;
    this._noiseBuf = null;

    // Continuous engine oscillator nodes (lazily created & smoothly modulated)
    this._engineOsc = null;
    this._engineSub = null;
    this._engineGain = null;
    this._engineFilter = null;
    this._engineMode = 'none'; // 'none' | 'car' | 'boat'

    // Continuous tire screech / water rush noise loop
    this._rushSrc = null;
    this._rushFilter = null;
    this._rushGain = null;

    // Continuous aerosol spray-paint hiss loop
    this._spraySrc = null;
    this._sprayFilter = null;
    this._sprayGain = null;

    // Continuous 4-motor brushless FPV drone prop whine nodes
    this._droneOsc1 = null;
    this._droneOsc2 = null;
    this._droneFilter = null;
    this._droneGain = null;
    this._droneAirSrc = null;
    this._droneAirFilter = null;
    this._droneAirGain = null;

    this._lastStepMs = 0;
    this._lastSwimSplashMs = 0;

    // Unlock WebAudio cleanly on first user gesture
    const unlock = () => this._ensureContext();
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.65, this.ctx.currentTime, 0.04);
    }
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  _ensureContext() {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        this.ctx = new AC();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : 0.65;
        this.masterGain.connect(this.ctx.destination);
        this._buildNoiseBuffer();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  _buildNoiseBuffer() {
    const ctx = this.ctx;
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this._noiseBuf = buf;
  }

  _playNoiseBurst(duration, { filterType = 'bandpass', freq = 1000, endFreq = null, q = 1.2, vol = 0.25, delay = 0 } = {}) {
    const ctx = this._ensureContext();
    if (!ctx || !this._noiseBuf || this.muted) return;
    const t0 = ctx.currentTime + delay;

    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuf;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freq, t0);
    if (endFreq !== null) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), t0 + duration);
    }
    filter.Q.value = q;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, t0);
    gain.gain.linearRampToValueAtTime(vol, t0 + Math.min(0.015, duration * 0.2));
    gain.gain.exponentialRampToValueAtTime(0.0008, t0 + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(t0, Math.random() * 1.2, duration + 0.02);
  }

  _playTone(type, startFreq, endFreq, duration, vol = 0.2, delay = 0) {
    const ctx = this._ensureContext();
    if (!ctx || this.muted) return;
    const t0 = ctx.currentTime + delay;

    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + duration);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, t0);
    gain.gain.linearRampToValueAtTime(vol, t0 + Math.min(0.012, duration * 0.2));
    gain.gain.exponentialRampToValueAtTime(0.0008, t0 + duration);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
  }

  // ── Movement & Locomotion Foley ──────────────────────────────────────────

  playFootstep(scale = 1.0, isRunning = false, isCrouching = false) {
    const now = performance.now();
    if (now - this._lastStepMs < 130) return;
    this._lastStepMs = now;

    if (scale > 12) {
      // Deep seismic giant footstep thud!
      this._playTone('sine', 72, 26, 0.28, 0.24);
      this._playNoiseBurst(0.20, { filterType: 'lowpass', freq: 240, vol: 0.16 });
      return;
    }

    const vol = isCrouching ? 0.06 : isRunning ? 0.16 : 0.11;
    const pitchJitter = 0.88 + Math.random() * 0.26;
    this._playNoiseBurst(0.065, { filterType: 'bandpass', freq: 720 * pitchJitter, q: 1.4, vol });
    this._playTone('triangle', 115 * pitchJitter, 55, 0.055, vol * 0.7);
  }

  playJump(scale = 1.0) {
    const pitch = scale > 10 ? 0.6 : 1.0;
    this._playTone('sine', 140 * pitch, 260 * pitch, 0.12, 0.14);
    this._playNoiseBurst(0.11, { filterType: 'highpass', freq: 650, vol: 0.10 });
  }

  playLand(impactSpeed = 4.0) {
    const k = Math.min(1.5, Math.max(0.35, impactSpeed / 7.5));
    this._playTone('sine', 110, 38, 0.14, 0.22 * k);
    this._playNoiseBurst(0.10, { filterType: 'lowpass', freq: 480, vol: 0.18 * k });
  }

  playVault() {
    this._playNoiseBurst(0.14, { filterType: 'bandpass', freq: 900, endFreq: 420, vol: 0.14 });
    this._playTone('triangle', 160, 230, 0.15, 0.10, 0.12);
    this._playNoiseBurst(0.12, { filterType: 'bandpass', freq: 600, vol: 0.13, delay: 0.28 });
  }

  // ── Water & Swimming Foley ───────────────────────────────────────────────

  playWaterSplash(intensity = 0.8) {
    const k = Math.min(1.3, Math.max(0.25, intensity));
    this._playNoiseBurst(0.36 * k, {
      filterType: 'bandpass',
      freq: 1450,
      endFreq: 380,
      q: 0.7,
      vol: 0.28 * k,
    });
    this._playTone('sine', 240, 85, 0.18, 0.12 * k);
  }

  playSwimStroke(isSprint = false) {
    const now = performance.now();
    const minGap = isSprint ? 340 : 520;
    if (now - this._lastSwimSplashMs < minGap) return;
    this._lastSwimSplashMs = now;
    const j = 0.88 + Math.random() * 0.24;
    this._playNoiseBurst(isSprint ? 0.22 : 0.28, {
      filterType: 'bandpass',
      freq: (isSprint ? 1180 : 880) * j,
      endFreq: 320,
      q: 0.9,
      vol: isSprint ? 0.18 : 0.12,
    });
  }

  // ── Vehicles & Boats Engine Synthesis ────────────────────────────────────

  playDoorSlam() {
    this._playTone('sine', 135, 42, 0.11, 0.26);
    this._playNoiseBurst(0.08, { filterType: 'lowpass', freq: 520, vol: 0.20 });
  }

  playEngineStart(isBoat = false) {
    if (isBoat) {
      // Soviet Vikhr-30 pull-cord crank + 2-stroke sputter catch!
      this._playNoiseBurst(0.22, { filterType: 'bandpass', freq: 1100, endFreq: 500, vol: 0.16 });
      this._playTone('sawtooth', 58, 125, 0.34, 0.16, 0.16);
    } else {
      // Old clunker 4-cylinder starter crank + rumble catch
      this._playTone('sawtooth', 62, 74, 0.14, 0.14);
      this._playTone('sawtooth', 64, 78, 0.14, 0.14, 0.16);
      this._playTone('sawtooth', 75, 118, 0.26, 0.18, 0.32);
    }
  }

  playCrash(intensity = 0.6) {
    const k = Math.min(1.2, Math.max(0.2, intensity));
    this._playTone('sawtooth', 120, 32, 0.22, 0.26 * k);
    this._playNoiseBurst(0.24, { filterType: 'bandpass', freq: 620, endFreq: 180, vol: 0.28 * k });
  }

  /**
   * Smoothly modulate continuous car or boat engine + drift/wake sound every frame.
   */
  updateContinuousVehicleAudio(mode, rpmFrac = 0, speedKmh = 0, isDrifting = false) {
    if (mode === 'none' || this.muted || !this.ctx) {
      if (this._engineGain && this.ctx) {
        this._engineGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.08);
      }
      if (this._rushGain && this.ctx) {
        this._rushGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.08);
      }
      this._engineMode = 'none';
      return;
    }

    const ctx = this.ctx;
    if (!this._engineOsc) {
      this._engineOsc = ctx.createOscillator();
      this._engineSub = ctx.createOscillator();
      this._engineFilter = ctx.createBiquadFilter();
      this._engineGain = ctx.createGain();

      this._engineOsc.type = 'sawtooth';
      this._engineSub.type = 'triangle';
      this._engineFilter.type = 'lowpass';
      this._engineGain.gain.value = 0.0001;

      this._engineOsc.connect(this._engineFilter);
      this._engineSub.connect(this._engineFilter);
      this._engineFilter.connect(this._engineGain);
      this._engineGain.connect(this.masterGain);
      this._engineOsc.start();
      this._engineSub.start();

      // Secondary noise channel for boat water wake rush OR car tire drift screech
      if (this._noiseBuf) {
        this._rushSrc = ctx.createBufferSource();
        this._rushSrc.buffer = this._noiseBuf;
        this._rushSrc.loop = true;
        this._rushFilter = ctx.createBiquadFilter();
        this._rushGain = ctx.createGain();
        this._rushGain.gain.value = 0.0001;
        this._rushSrc.connect(this._rushFilter);
        this._rushFilter.connect(this._rushGain);
        this._rushGain.connect(this.masterGain);
        this._rushSrc.start();
      }
    }

    const now = ctx.currentTime;
    const r = Math.max(0, Math.min(1, rpmFrac));
    this._engineMode = mode;

    if (mode === 'boat') {
      // Classic Soviet Vikhr-30 2-stroke outboard buzz + rushing wake water!
      this._engineOsc.type = 'sawtooth';
      const baseHz = 44 + r * 145;
      this._engineOsc.frequency.setTargetAtTime(baseHz, now, 0.06);
      this._engineSub.frequency.setTargetAtTime(baseHz * 0.5, now, 0.06);
      this._engineFilter.frequency.setTargetAtTime(240 + r * 820, now, 0.06);
      this._engineGain.gain.setTargetAtTime(0.055 + r * 0.085, now, 0.08);

      if (this._rushGain && this._rushFilter) {
        const wakeFrac = Math.min(1, speedKmh / 70);
        this._rushFilter.type = 'bandpass';
        this._rushFilter.frequency.setTargetAtTime(480 + wakeFrac * 1100, now, 0.08);
        this._rushFilter.Q.value = 0.7;
        this._rushGain.gain.setTargetAtTime(wakeFrac * 0.14, now, 0.08);
      }
    } else {
      // Rough everyday beater car 4-cyl engine hum + tire screech on drift!
      this._engineOsc.type = 'sawtooth';
      const baseHz = 36 + r * 110;
      this._engineOsc.frequency.setTargetAtTime(baseHz, now, 0.06);
      this._engineSub.frequency.setTargetAtTime(baseHz * 0.5, now, 0.06);
      this._engineFilter.frequency.setTargetAtTime(170 + r * 540, now, 0.06);
      this._engineGain.gain.setTargetAtTime(0.048 + r * 0.068, now, 0.08);

      if (this._rushGain && this._rushFilter) {
        if (isDrifting && speedKmh > 18) {
          this._rushFilter.type = 'bandpass';
          this._rushFilter.frequency.setTargetAtTime(1550, now, 0.05);
          this._rushFilter.Q.value = 4.2;
          this._rushGain.gain.setTargetAtTime(0.11, now, 0.05);
        } else {
          this._rushGain.gain.setTargetAtTime(0.0001, now, 0.08);
        }
      }
    }
  }

  // ── Firearms & Ballistics Audio ──────────────────────────────────────────

  playGunshot(weaponId) {
    if (weaponId === 'pistol') {
      // Crisp 9mm pistol crack
      this._playNoiseBurst(0.14, { filterType: 'bandpass', freq: 1850, endFreq: 320, q: 0.65, vol: 0.36 });
      this._playTone('triangle', 290, 58, 0.11, 0.32);
    } else if (weaponId === 'smg') {
      // Fast punchy submachine gun staccato pop
      this._playNoiseBurst(0.095, { filterType: 'bandpass', freq: 2150, endFreq: 420, q: 0.8, vol: 0.30 });
      this._playTone('square', 240, 68, 0.075, 0.22);
    } else if (weaponId === 'rifle') {
      // Deep supersonic semi-automatic battle rifle crack + tail
      this._playNoiseBurst(0.24, { filterType: 'bandpass', freq: 1550, endFreq: 210, q: 0.55, vol: 0.44 });
      this._playTone('sawtooth', 220, 42, 0.18, 0.38);
      this._playNoiseBurst(0.26, { filterType: 'lowpass', freq: 650, endFreq: 160, vol: 0.24, delay: 0.04 });
    } else if (weaponId === 'shotgun') {
      // Massive 12-gauge shotgun boom + metallic pump-action chk-chk rack!
      this._playNoiseBurst(0.32, { filterType: 'lowpass', freq: 1400, endFreq: 140, vol: 0.52 });
      this._playTone('sawtooth', 165, 28, 0.26, 0.44);
      // Pump rack back & forward
      this._playNoiseBurst(0.07, { filterType: 'highpass', freq: 1800, vol: 0.14, delay: 0.34 });
      this._playTone('square', 640, 420, 0.05, 0.10, 0.34);
      this._playNoiseBurst(0.07, { filterType: 'highpass', freq: 2100, vol: 0.15, delay: 0.46 });
      this._playTone('square', 780, 520, 0.05, 0.11, 0.46);
    }
  }

  playDryFire() {
    this._playTone('square', 1100, 620, 0.03, 0.14);
  }

  playReload() {
    // Magazine eject -> mag click in -> bolt rack
    this._playTone('square', 520, 300, 0.05, 0.12, 0.0);
    this._playNoiseBurst(0.06, { filterType: 'highpass', freq: 1600, vol: 0.10, delay: 0.05 });
    this._playTone('square', 680, 460, 0.06, 0.14, 0.42);
    this._playNoiseBurst(0.08, { filterType: 'bandpass', freq: 2200, vol: 0.14, delay: 0.72 });
    this._playTone('triangle', 840, 560, 0.05, 0.12, 0.76);
  }

  playWeaponSwitch() {
    this._playNoiseBurst(0.05, { filterType: 'highpass', freq: 1500, vol: 0.10 });
    this._playTone('triangle', 460, 640, 0.055, 0.09);
  }

  playBulletImpact() {
    this._playNoiseBurst(0.07, { filterType: 'bandpass', freq: 2400, endFreq: 700, vol: 0.18 });
    this._playTone('sine', 920, 260, 0.06, 0.12);
  }

  // ── Melee Combat & World UI Audio ────────────────────────────────────────

  playMelee(kind) {
    if (kind === 'swing') {
      this._playNoiseBurst(0.11, { filterType: 'bandpass', freq: 920, endFreq: 300, vol: 0.16 });
      this._playTone('sine', 230, 88, 0.09, 0.09);
    } else if (kind === 'punch') {
      this._playTone('triangle', 165, 42, 0.14, 0.30);
      this._playNoiseBurst(0.09, { filterType: 'lowpass', freq: 640, vol: 0.24 });
    } else if (kind === 'kick') {
      this._playTone('sawtooth', 128, 30, 0.22, 0.34);
      this._playNoiseBurst(0.16, { filterType: 'lowpass', freq: 520, vol: 0.28 });
    } else if (kind === 'block') {
      this._playTone('square', 360, 145, 0.08, 0.18);
      this._playNoiseBurst(0.07, { filterType: 'bandpass', freq: 1400, vol: 0.15 });
    } else if (kind === 'ko') {
      this._playTone('sawtooth', 140, 26, 0.52, 0.36);
      this._playNoiseBurst(0.32, { filterType: 'lowpass', freq: 380, vol: 0.26 });
    }
  }

  playScaleShift(growing = true) {
    this._playTone('sine', growing ? 220 : 420, growing ? 380 : 220, 0.08, 0.06);
  }

  playTeleport() {
    this._playTone('sine', 330, 660, 0.18, 0.14);
    this._playTone('triangle', 495, 990, 0.22, 0.10, 0.07);
  }

  playToggle(on = true) {
    this._playTone('sine', on ? 420 : 580, on ? 620 : 380, 0.08, 0.09);
  }

  // ── Aerosol Spray-Paint Can Foley (Rattle + Continuous Nozzle Hiss) ──────

  playSprayRattle() {
    // Classic spray-paint mixing ball rattle: chicka-chicka!
    this._playNoiseBurst(0.04, { filterType: 'highpass', freq: 2600, vol: 0.12, delay: 0.0 });
    this._playTone('triangle', 1450, 980, 0.03, 0.09, 0.0);
    this._playNoiseBurst(0.04, { filterType: 'highpass', freq: 2900, vol: 0.13, delay: 0.08 });
    this._playTone('triangle', 1620, 1120, 0.03, 0.09, 0.08);
  }

  setSpraySound(spraying) {
    const ctx = spraying ? this._ensureContext() : this.ctx;
    if (!ctx || !this._noiseBuf) return;

    if (!this._sprayGain) {
      this._spraySrc = ctx.createBufferSource();
      this._spraySrc.buffer = this._noiseBuf;
      this._spraySrc.loop = true;

      this._sprayFilter = ctx.createBiquadFilter();
      this._sprayFilter.type = 'bandpass';
      this._sprayFilter.frequency.value = 3400;
      this._sprayFilter.Q.value = 0.85;

      this._sprayGain = ctx.createGain();
      this._sprayGain.gain.value = 0.0001;

      this._spraySrc.connect(this._sprayFilter);
      this._sprayFilter.connect(this._sprayGain);
      this._sprayGain.connect(this.masterGain);
      this._spraySrc.start();
    }

    const target = spraying && !this.muted ? 0.15 : 0.0001;
    this._sprayGain.gain.setTargetAtTime(target, ctx.currentTime, 0.025);
  }

  // ── FPV Brushless Quadcopter ESC Chime & Dynamic Prop Whine ──────────────

  playDroneArmChime() {
    // Classic BLHeli / Betaflight 5-tone ESC arming chime: do-re-mi ... LOW-HIGH!
    this._playTone('square', 988, 988, 0.08, 0.08, 0.00);
    this._playTone('square', 1175, 1175, 0.08, 0.08, 0.09);
    this._playTone('square', 1480, 1480, 0.08, 0.08, 0.18);
    this._playTone('square', 1109, 1109, 0.12, 0.09, 0.30);
    this._playTone('square', 1661, 1661, 0.18, 0.10, 0.44);
  }

  updateFpvDroneAudio(active, throttle01 = 0, speedKmh = 0, propwash = 0) {
    if (!active || this.muted || !this.ctx) {
      if (this._droneGain && this.ctx) {
        this._droneGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.06);
      }
      if (this._droneAirGain && this.ctx) {
        this._droneAirGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.06);
      }
      return;
    }

    const ctx = this.ctx;
    if (!this._droneOsc1) {
      this._droneOsc1 = ctx.createOscillator();
      this._droneOsc2 = ctx.createOscillator();
      this._droneFilter = ctx.createBiquadFilter();
      this._droneGain = ctx.createGain();

      this._droneOsc1.type = 'sawtooth';
      this._droneOsc2.type = 'triangle';
      this._droneFilter.type = 'bandpass';
      this._droneFilter.Q.value = 1.6;
      this._droneGain.gain.value = 0.0001;

      this._droneOsc1.connect(this._droneFilter);
      this._droneOsc2.connect(this._droneFilter);
      this._droneFilter.connect(this._droneGain);
      this._droneGain.connect(this.masterGain);
      this._droneOsc1.start();
      this._droneOsc2.start();

      if (this._noiseBuf) {
        this._droneAirSrc = ctx.createBufferSource();
        this._droneAirSrc.buffer = this._noiseBuf;
        this._droneAirSrc.loop = true;
        this._droneAirFilter = ctx.createBiquadFilter();
        this._droneAirFilter.type = 'bandpass';
        this._droneAirFilter.Q.value = 0.9;
        this._droneAirGain = ctx.createGain();
        this._droneAirGain.gain.value = 0.0001;
        this._droneAirSrc.connect(this._droneAirFilter);
        this._droneAirFilter.connect(this._droneAirGain);
        this._droneAirGain.connect(this.masterGain);
        this._droneAirSrc.start();
      }
    }

    const now = ctx.currentTime;
    const thr = Math.max(0.04, Math.min(1, throttle01));
    const spd = Math.min(1, speedKmh / 140);
    const pw = Math.min(1, propwash);

    // Authentic 5-inch 6S prop RPM pitch sweep (260 Hz idle -> 1480 Hz full punch!)
    const baseHz = 250 + Math.pow(thr, 0.85) * 1120 + spd * 180 + pw * 140;
    this._droneOsc1.frequency.setTargetAtTime(baseHz, now, 0.025);
    this._droneOsc2.frequency.setTargetAtTime(baseHz * 1.508, now, 0.025);
    this._droneFilter.frequency.setTargetAtTime(baseHz * 1.35, now, 0.03);
    this._droneGain.gain.setTargetAtTime(0.032 + thr * 0.075 + pw * 0.025, now, 0.03);

    if (this._droneAirGain && this._droneAirFilter) {
      this._droneAirFilter.frequency.setTargetAtTime(650 + thr * 2100 + spd * 1400, now, 0.04);
      this._droneAirGain.gain.setTargetAtTime(0.022 + thr * 0.065 + spd * 0.055 + pw * 0.04, now, 0.04);
    }
  }

  /**
   * Realistic crisp nylon backpack zipper sweep sound (opening or zipping shut).
   */
  playZipper(opening = true) {
    if (this.muted) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const steps = 16;
    const dur = 0.34;
    for (let i = 0; i < steps; i++) {
      const t = now + (i / steps) * dur;
      const frac = opening ? i / steps : 1 - i / steps;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1600 + frac * 1450 + (i % 2) * 180, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.032, t + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.018);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.02);
    }
  }
}
