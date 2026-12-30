/**
 * WalkTheWorld V2 — Rapier3D WASM Rigid-Body Physics Engine Wrapper
 * Loads @dimforge/rapier3d-compat asynchronously with clean zero-crash fallback
 * so the game boots instantly at 60 FPS and upgrades to full Rapier WASM physics as soon as ready!
 */

export class PhysicsEngine {
  constructor() {
    this.RAPIER = null;
    this.world = null;
    this.ready = false;
    this._initPromise = this._init();
  }

  async _init() {
    try {
      const mod = await import('@dimforge/rapier3d-compat');
      const RAPIER = mod.default || mod;
      if (typeof RAPIER.init === 'function') {
        await RAPIER.init();
      }
      this.RAPIER = RAPIER;
      this.world = new RAPIER.World({ x: 0.0, y: -9.81, z: 0.0 });
      this.ready = true;
    } catch (err) {
      console.warn('[V2 Physics] Rapier WASM unavailable, running analytical physics fallback:', err);
      this.ready = false;
    }
  }

  step(dt) {
    if (!this.ready || !this.world) return;
    const safeDt = Math.min(dt, 0.033);
    this.world.timestep = safeDt;
    this.world.step();
  }
}
