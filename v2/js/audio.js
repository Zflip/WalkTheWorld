/**
 * WalkTheWorld V2 — Procedural WebAudio Foley Engine
 * Surface-aware footsteps driven directly by OpenFreeMap Vector MapData (Road, Forest, Water, Land)!
 */

export class SoundEngineV2 {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this._noiseBuf = null;
    const unlock = () => {
      this._ensure();
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
  }

  _ensure() {
    if (this.muted) return null;
    if (!this.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      this.ctx = new Ctx();
      const len = this.ctx.sampleRate * 0.4;
      this._noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this._noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  setMuted(m) {
    this.muted = Boolean(m);
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  playFootstep(surfaceType = 'land', sprint = false) {
    const ctx = this._ensure();
    if (!ctx || !this._noiseBuf) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuf;
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    if (surfaceType === 'road' || surfaceType === 'building') {
      // Crisp hard pavement tap
      filter.type = 'bandpass';
      filter.frequency.value = 1150 + Math.random() * 280;
      filter.Q.value = 2.0;
      gain.gain.setValueAtTime(sprint ? 0.10 : 0.065, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    } else if (surfaceType === 'forest') {
      // Soft leafy forest crunch
      filter.type = 'highpass';
      filter.frequency.value = 1800 + Math.random() * 450;
      gain.gain.setValueAtTime(sprint ? 0.085 : 0.052, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    } else if (surfaceType === 'water') {
      // Wet shallow splash
      filter.type = 'bandpass';
      filter.frequency.value = 950 + Math.random() * 400;
      filter.Q.value = 0.8;
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    } else {
      // Warm grass/earth step
      filter.type = 'lowpass';
      filter.frequency.value = 620 + Math.random() * 180;
      gain.gain.setValueAtTime(sprint ? 0.095 : 0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    }

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.16);
  }

  playJump() {
    this._tone(180, 320, 0.12, 0.06, 'sine');
  }

  playLand() {
    this._tone(110, 52, 0.11, 0.09, 'triangle');
  }

  playSplash() {
    const ctx = this._ensure();
    if (!ctx || !this._noiseBuf) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(1400, now);
    f.frequency.exponentialRampToValueAtTime(320, now + 0.28);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.30);
    src.connect(f);
    f.connect(g);
    g.connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.32);
  }

  playScaleShift(up = true) {
    this._tone(up ? 280 : 420, up ? 440 : 240, 0.10, 0.045, 'sine');
  }

  playToggle(on = true) {
    this._tone(on ? 520 : 420, on ? 720 : 310, 0.08, 0.05, 'sine');
  }

  playTeleport() {
    this._tone(320, 880, 0.22, 0.06, 'triangle');
  }

  playQuestComplete() {
    this._tone(523.25, 523.25, 0.12, 0.08, 'triangle', 0);
    this._tone(659.25, 659.25, 0.12, 0.08, 'triangle', 0.10);
    this._tone(783.99, 783.99, 0.14, 0.09, 'triangle', 0.20);
    this._tone(1046.5, 1046.5, 0.26, 0.10, 'triangle', 0.32);
  }

  playPunch() {
    this._tone(210, 75, 0.11, 0.11, 'triangle');
  }

  playHit() {
    this._tone(140, 48, 0.14, 0.16, 'sawtooth');
  }

  playReload() {
    this._tone(620, 420, 0.06, 0.06, 'square', 0);
    this._tone(480, 760, 0.07, 0.06, 'square', 0.18);
  }

  playGunshot(weaponId = 'pistol') {
    const ctx = this._ensure();
    if (!ctx || !this._noiseBuf) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    const g = ctx.createGain();

    const cfg = {
      pistol:  { freq: 1800, dur: 0.14, vol: 0.22, punch: 150 },
      smg:     { freq: 2200, dur: 0.09, vol: 0.16, punch: 180 },
      rifle:   { freq: 2600, dur: 0.19, vol: 0.26, punch: 120 },
      shotgun: { freq: 1100, dur: 0.28, vol: 0.34, punch: 85  },
    }[weaponId] || { freq: 1800, dur: 0.14, vol: 0.22, punch: 150 };

    f.frequency.setValueAtTime(cfg.freq, now);
    f.frequency.exponentialRampToValueAtTime(180, now + cfg.dur);
    g.gain.setValueAtTime(cfg.vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + cfg.dur);
    src.connect(f);
    f.connect(g);
    g.connect(ctx.destination);
    src.start(now);
    src.stop(now + cfg.dur + 0.02);
    this._tone(cfg.punch, 35, cfg.dur * 0.7, cfg.vol * 0.65, 'triangle');
  }

  _tone(f0, f1, dur, vol, type = 'sine', delay = 0) {
    const ctx = this._ensure();
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }
}
