/**
 * WalkTheWorld — Realistic Physics-Based Online Melee Combat & Global Random House Respawn
 *
 * Features:
 *  - Momentum-driven melee strikes: Left Jab, Right Cross, and High-Impulse Push-Kick
 *    where running speed & jumping kinetic energy amplify impact damage and 3D knockback!
 *  - Defensive Guard/Block (absorbs 75% damage & knockback) + wall-slam impact crunch
 *  - Real-time MQTT peer-to-peer hit delivery & synchronized avatar combat animations
 *  - Procedural WebAudio impact foley (punch thud, heavy kick boom, guard block, KO tone)
 *  - On KO (0 HP): dramatic collapse animation -> teleports & respawns player with 100 HP
 *    at a real residential house anywhere in the world!
 */

const Cesium = window.Cesium;

// Diverse worldwide catalog of real residential houses across all 6 inhabited continents
const WORLD_RANDOM_HOUSES = [
  { name: 'House in Kyoto, Japan', lat: 35.0024, lon: 135.7785, approxHeight: 62 },
  { name: 'House in Shimokitazawa, Tokyo', lat: 35.6619, lon: 139.6668, approxHeight: 45 },
  { name: 'House in Reykjavik, Iceland', lat: 64.1449, lon: -21.9308, approxHeight: 28 },
  { name: 'Timber House in Bergen, Norway', lat: 60.3988, lon: 5.3258, approxHeight: 42 },
  { name: 'Canal House in Amsterdam, Netherlands', lat: 52.3712, lon: 4.8834, approxHeight: 5 },
  { name: 'House in Alfama, Lisbon', lat: 38.7118, lon: -9.1294, approxHeight: 48 },
  { name: 'Whitewashed House in Oia, Santorini', lat: 36.4618, lon: 25.3756, approxHeight: 130 },
  { name: 'Alpine Chalet in Grindelwald, Switzerland', lat: 46.6242, lon: 8.0365, approxHeight: 1050 },
  { name: 'Townhouse in Dublin, Ireland', lat: 53.3324, lon: -6.2655, approxHeight: 22 },
  { name: 'Cottage in Edinburgh, Scotland', lat: 55.9519, lon: -3.2178, approxHeight: 65 },
  { name: 'Stone Villa in Siena, Italy', lat: 43.3186, lon: 11.3342, approxHeight: 315 },
  { name: 'House in Mala Strana, Prague', lat: 50.0882, lon: 14.4036, approxHeight: 215 },
  { name: 'House in Kazimierz, Krakow', lat: 50.0518, lon: 19.9448, approxHeight: 218 },
  { name: 'Wooden House in Kalamaja, Tallinn', lat: 59.4438, lon: 24.7362, approxHeight: 18 },
  { name: 'Stone House in Split, Croatia', lat: 43.5094, lon: 16.4368, approxHeight: 25 },
  { name: 'Bungalow in South Congress, Austin', lat: 30.2468, lon: -97.7524, approxHeight: 162 },
  { name: 'Victorian House in San Francisco, USA', lat: 37.7763, lon: -122.4328, approxHeight: 55 },
  { name: 'Historic House in Savannah, USA', lat: 32.0725, lon: -81.0938, approxHeight: 14 },
  { name: 'Mountain House in Banff, Canada', lat: 51.1784, lon: -115.5655, approxHeight: 1390 },
  { name: 'House in Old Quebec, Canada', lat: 46.8112, lon: -71.2098, approxHeight: 65 },
  { name: 'Adobe House in Oaxaca, Mexico', lat: 17.0654, lon: -96.7232, approxHeight: 1560 },
  { name: 'Townhouse in Palermo, Buenos Aires', lat: -34.5882, lon: -58.4265, approxHeight: 24 },
  { name: 'Hillside House in Valparaiso, Chile', lat: -33.0442, lon: -71.6284, approxHeight: 92 },
  { name: 'Courtyard House in Cusco, Peru', lat: -13.5146, lon: -71.9762, approxHeight: 3420 },
  { name: 'Colorful House in Bo-Kaap, Cape Town', lat: -33.9212, lon: 18.4148, approxHeight: 68 },
  { name: 'Riad House in Marrakech, Morocco', lat: 31.6302, lon: -7.9862, approxHeight: 465 },
  { name: 'Blue House in Chefchaouen, Morocco', lat: 35.1688, lon: -5.2636, approxHeight: 585 },
  { name: 'Lake House in Queenstown, New Zealand', lat: -45.0324, lon: 168.6542, approxHeight: 325 },
  { name: 'Terrace House in Paddington, Sydney', lat: -33.8842, lon: 151.2268, approxHeight: 62 },
  { name: 'Cottage in Battery Point, Hobart', lat: -42.8884, lon: 147.3345, approxHeight: 28 },
  { name: 'Victorian House in Fitzroy, Melbourne', lat: -37.7986, lon: 144.9788, approxHeight: 38 },
  { name: 'Hanok House in Bukchon, Seoul', lat: 37.5826, lon: 126.9830, approxHeight: 74 },
  { name: 'Townhouse in Dadaocheng, Taipei', lat: 25.0568, lon: 121.5104, approxHeight: 18 },
  { name: 'Teak House in Chiang Mai, Thailand', lat: 18.7892, lon: 98.9854, approxHeight: 315 },
  { name: 'House in Hoi An, Vietnam', lat: 15.8778, lon: 108.3274, approxHeight: 8 },
  { name: 'House in Sololaki, Tbilisi', lat: 41.6904, lon: 44.7988, approxHeight: 445 },
  { name: 'Craftsman House in Portland, USA', lat: 45.5182, lon: -122.6348, approxHeight: 58 },
  { name: 'House in Plateau, Montreal', lat: 45.5228, lon: -73.5812, approxHeight: 54 },
  { name: 'Beach House in Kailua, Hawaii', lat: 21.3976, lon: -157.7342, approxHeight: 8 },
  { name: 'Chalet House in Zell am See, Austria', lat: 47.3248, lon: 12.7962, approxHeight: 775 },
  { name: 'House in Bruges, Belgium', lat: 51.2088, lon: 3.2264, approxHeight: 14 },
  { name: 'Townhouse in Cartagena, Colombia', lat: 10.4238, lon: -75.5484, approxHeight: 6 },
];

export class CombatManager {
  constructor(player, multiplayer, callbacks = {}) {
    this.player = player;
    this.multiplayer = multiplayer;
    this.callbacks = callbacks;

    this.maxHp = 100;
    this.hp = 100;
    this.isBlocking = false;
    this.isDead = false;

    this._comboIdx = 0;
    this._action = null;       // { type, elapsed, duration, hitApplied, dmg, kbHoriz, kbUp, reach }
    this._cooldown = 0;
    this._lastDamagedMs = 0;
    this._koElapsed = 0;
    this._koDuration = 2.8;
    this._respawning = false;
    this._lastKillerName = '';
    this._hitFlash = 0;        // 0..1 red screen edge impact flash
    this._audioCtx = null;

    // Wall-slam damage hook when violently knocked into a building wall
    this.player.onWallSlam = (slamSpeed) => {
      if (this.isDead) return;
      const slamDmg = Math.min(18, Math.round(4 + slamSpeed * 1.1));
      this._applyDamage(slamDmg, 'Wall Impact', false);
    };
  }

  _playImpactSound(kind) {
    try {
      if (!this._audioCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this._audioCtx = new AC();
      }
      const ctx = this._audioCtx;
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});

      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);

      if (kind === 'swing') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(240, now);
        osc.frequency.exponentialRampToValueAtTime(90, now + 0.09);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
        osc.start(now);
        osc.stop(now + 0.1);
      } else if (kind === 'punch') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(165, now);
        osc.frequency.exponentialRampToValueAtTime(42, now + 0.13);
        gain.gain.setValueAtTime(0.28, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
        osc.start(now);
        osc.stop(now + 0.15);
      } else if (kind === 'kick') {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(125, now);
        osc.frequency.exponentialRampToValueAtTime(32, now + 0.22);
        gain.gain.setValueAtTime(0.32, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.23);
        osc.start(now);
        osc.stop(now + 0.24);
      } else if (kind === 'block') {
        osc.type = 'square';
        osc.frequency.setValueAtTime(340, now);
        osc.frequency.exponentialRampToValueAtTime(140, now + 0.08);
        gain.gain.setValueAtTime(0.14, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
        osc.start(now);
        osc.stop(now + 0.1);
      } else if (kind === 'ko') {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(140, now);
        osc.frequency.exponentialRampToValueAtTime(28, now + 0.45);
        gain.gain.setValueAtTime(0.34, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.46);
        osc.start(now);
        osc.stop(now + 0.48);
      }
    } catch {
      // Ignore WebAudio autoplay restrictions cleanly
    }
  }

  /**
   * Trigger a quick alternating Jab / Cross punch or heavy physics Push-Kick.
   */
  triggerAttack(style = 'punch') {
    if (this.isDead || this._cooldown > 0 || this.player.flyMode || this.player.isSwimming || this.player.vaultState) {
      return false;
    }

    const s = this.player.scale;
    const speedBonus = Math.min(0.55, (this.player.currentSpeedMs / Math.max(1, 5.5 * s)) * 0.45);
    const airBonus = !this.player.isGrounded ? 0.25 : 0.0;
    const momentumMult = 1.0 + speedBonus + airBonus;

    if (style === 'kick') {
      this._action = {
        type: 'kick',
        elapsed: 0,
        duration: 0.50,
        hitWindowStart: 0.14,
        hitApplied: false,
        dmg: Math.round(26 * momentumMult),
        kbHoriz: 8.6 * momentumMult,
        kbUp: 3.3 * Math.min(1.35, momentumMult),
        reach: 2.75,
      };
      this._cooldown = 0.56;
      this._playImpactSound('swing');
    } else {
      const isRightCross = this._comboIdx % 2 === 1;
      this._comboIdx++;
      this._action = {
        type: isRightCross ? 'crossR' : 'jabL',
        elapsed: 0,
        duration: isRightCross ? 0.38 : 0.32,
        hitWindowStart: 0.09,
        hitApplied: false,
        dmg: Math.round((isRightCross ? 19 : 13) * momentumMult),
        kbHoriz: (isRightCross ? 5.6 : 3.4) * momentumMult,
        kbUp: (isRightCross ? 1.8 : 0.7) * Math.min(1.25, momentumMult),
        reach: 2.35,
      };
      this._cooldown = isRightCross ? 0.40 : 0.30;
      this._playImpactSound('swing');
    }

    return true;
  }

  /**
   * Handle an incoming MQTT combat hit delivered by another online player.
   */
  receiveNetworkHit(data) {
    if (this.isDead || !data) return;

    const rawDmg = Number.isFinite(data.d) ? Math.max(1, Math.min(60, data.d)) : 15;
    const ke = Number.isFinite(data.ke) ? Math.max(-22, Math.min(22, data.ke)) : 0;
    const kn = Number.isFinite(data.kn) ? Math.max(-22, Math.min(22, data.kn)) : 0;
    const ku = Number.isFinite(data.ku) ? Math.max(0, Math.min(9, data.ku)) : 1.0;
    const attackerName = typeof data.fromName === 'string' && data.fromName ? data.fromName : 'Player';
    const isKick = data.k === 'kick';

    const blocked = this.isBlocking && !this._action;
    const mult = blocked ? 0.25 : 1.0;
    const finalDmg = Math.max(1, Math.round(rawDmg * mult));

    // Apply real 3D physical knockback impulse!
    this.player.applyKnockback(ke * mult, kn * mult, ku * mult, blocked ? 0.22 : isKick ? 0.85 : 0.52);
    this._playImpactSound(blocked ? 'block' : isKick ? 'kick' : 'punch');

    if (!blocked) {
      this._action = {
        type: 'hit',
        elapsed: 0,
        duration: 0.34,
        hitWindowStart: 9,
        hitApplied: true,
      };
    }

    this._applyDamage(finalDmg, attackerName, blocked);
  }

  _applyDamage(dmg, sourceName, blocked = false) {
    if (this.isDead) return;
    this.hp = Math.max(0, this.hp - dmg);
    this._lastDamagedMs = performance.now();
    this._hitFlash = blocked ? 0.25 : Math.min(1.0, 0.45 + dmg / 40);
    this._lastKillerName = sourceName;

    this.callbacks.onCombatFeedback?.(
      blocked
        ? `🛡 Blocked ${sourceName} (-${dmg} HP)`
        : `💥 Hit by ${sourceName} (-${dmg} HP)`
    );

    if (this.hp <= 0) {
      this._triggerKnockout(sourceName);
    }
  }

  _triggerKnockout(killerName) {
    if (this.isDead) return;
    this.isDead = true;
    this._koElapsed = 0;
    this._respawning = false;
    this._action = null;
    this.isBlocking = false;
    this.player.isKnockedOut = true;
    this._playImpactSound('ko');
    this.callbacks.onKnockoutStart?.(killerName || 'Combat');
  }

  /**
   * Pick a real residential house anywhere in the world (with optional fast OSM house lookup
   * around the seed + guaranteed instant fallback to our 42-house worldwide catalog).
   */
  async _pickRandomWorldHouse() {
    const seed = WORLD_RANDOM_HOUSES[Math.floor(Math.random() * WORLD_RANDOM_HOUSES.length)];

    // Try a quick 1.4 s Overpass lookup for a random residential building right inside that neighborhood
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1400);
      const q = `[out:json][timeout:2];way["building"~"house|residential|detached"](around:280,${seed.lat.toFixed(5)},${seed.lon.toFixed(5)});out center 12;`;
      const res = await fetch('https://overpass-api.de/api/interpreter', {
        method: 'POST',
        body: `data=${encodeURIComponent(q)}`,
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.ok) {
        const json = await res.json();
        const ways = (json?.elements || []).filter((e) => e.center && Number.isFinite(e.center.lat));
        if (ways.length > 0) {
          const pick = ways[Math.floor(Math.random() * ways.length)];
          return {
            name: seed.name,
            lat: pick.center.lat,
            lon: pick.center.lon,
            headingDeg: Math.floor(Math.random() * 360),
            approxHeight: seed.approxHeight,
          };
        }
      }
    } catch {
      // Fall through instantly to the exact curated residential house coordinates
    }

    return {
      name: seed.name,
      lat: seed.lat,
      lon: seed.lon,
      headingDeg: Math.floor(Math.random() * 360),
      approxHeight: seed.approxHeight,
    };
  }

  async _completeRespawn() {
    if (this._respawning) return;
    this._respawning = true;
    const house = await this._pickRandomWorldHouse();

    this.hp = this.maxHp;
    this.isDead = false;
    this._koElapsed = 0;
    this._action = null;
    this._cooldown = 0;
    this._hitFlash = 0;
    this.player.resetCombatPhysics();
    this.player.setTargetHeightMeters(1.8);
    this.player.scale = 1.0;

    this.callbacks.onRespawnAtHouse?.(house);
    this._respawning = false;
  }

  _checkMeleeHit(act) {
    if (!this.multiplayer || !this.multiplayer.remotes || this.multiplayer.remotes.size === 0) return;

    const p = this.player;
    const s = p.scale;
    const pLat = Cesium.Math.toDegrees(p.latRad);
    const pLon = Cesium.Math.toDegrees(p.lonRad);
    const cosLat = Math.max(0.15, Math.cos(p.latRad));

    // Local player's horizontal forward vector in local ENU (east, north)
    const origin = Cesium.Cartesian3.fromRadians(p.lonRad, p.latRad, p.feetHeight);
    const enu = Cesium.Transforms.eastNorthUpToFixedFrame(origin);
    const fwdE = p.forwardEcef.x * enu[0] + p.forwardEcef.y * enu[1] + p.forwardEcef.z * enu[2];
    const fwdN = p.forwardEcef.x * enu[4] + p.forwardEcef.y * enu[5] + p.forwardEcef.z * enu[6];
    const fLen = Math.hypot(fwdE, fwdN) || 1;
    const uFwdE = fwdE / fLen;
    const uFwdN = fwdN / fLen;

    const maxReach = act.reach * s;
    let bestTarget = null;
    let bestDist = maxReach;
    let hitDirE = uFwdE;
    let hitDirN = uFwdN;

    for (const remote of this.multiplayer.remotes.values()) {
      if (remote.hp <= 0) continue;
      // Only physically fight players of comparable scale (giants can't stomp-kill tiny players)
      const ratio = remote.scale / Math.max(1.0, s);
      if (ratio < 0.45 || ratio > 2.2) continue;

      const rLat = Cesium.Math.toDegrees(remote.latRad);
      const rLon = Cesium.Math.toDegrees(remote.lonRad);
      const dE = (rLon - pLon) * 111320 * cosLat;
      const dN = (rLat - pLat) * 111320;
      const dH = Math.abs(remote.feetHeight - p.feetHeight);
      if (dH > 2.2 * s) continue;

      const dist = Math.hypot(dE, dN);
      if (dist > bestDist || dist < 0.01) continue;

      // Must be within front ~110° strike cone
      const dot = (dE * uFwdE + dN * uFwdN) / dist;
      if (dot < 0.35) continue;

      bestDist = dist;
      bestTarget = remote;
      hitDirE = dE / dist;
      hitDirN = dN / dist;
    }

    if (bestTarget) {
      this._playImpactSound(act.type === 'kick' ? 'kick' : 'punch');
      this.player.cameraShake = Math.min(1.0, Math.max(this.player.cameraShake, act.type === 'kick' ? 0.35 : 0.2));

      const ke = Number((hitDirE * act.kbHoriz).toFixed(2));
      const kn = Number((hitDirN * act.kbHoriz).toFixed(2));
      const ku = Number(act.kbUp.toFixed(2));

      this.multiplayer.sendCombatHit(bestTarget.id, {
        k: act.type,
        d: act.dmg,
        ke,
        kn,
        ku,
      });

      this.callbacks.onCombatFeedback?.(
        act.type === 'kick'
          ? `🦵 Heavy Kick landed on ${bestTarget.name}! (-${act.dmg} HP)`
          : `👊 Hit ${bestTarget.name}! (-${act.dmg} HP)`
      );
    }
  }

  update(dt, input, isInVehicle = false) {
    const safeDt = Math.min(dt, 0.05);

    if (this._cooldown > 0) this._cooldown = Math.max(0, this._cooldown - safeDt);
    if (this._hitFlash > 0) this._hitFlash = Math.max(0, this._hitFlash - safeDt * 2.4);

    if (isInVehicle) {
      this.isBlocking = false;
      this.player.combatPose = null;
      return;
    }

    // Handle active KO collapse -> automatic random-house respawn anywhere in the world!
    if (this.isDead) {
      this._koElapsed += safeDt;
      const koU = Math.min(1, this._koElapsed / this._koDuration);
      this.player.combatPose = { type: 'ko', u: koU };
      if (this._koElapsed >= this._koDuration && !this._respawning) {
        this._completeRespawn();
      }
      return;
    }

    // Natural health regeneration after 8 seconds out of combat
    if (this.hp < this.maxHp && performance.now() - this._lastDamagedMs > 8000) {
      this.hp = Math.min(this.maxHp, this.hp + safeDt * 5.0);
    }

    // Process combat inputs
    if (input.attackPunchPressed) {
      this.triggerAttack('punch');
    } else if (input.attackKickPressed) {
      this.triggerAttack('kick');
    }
    this.isBlocking = Boolean(input.blockHeld) && !this._action && !this.player.isSwimming && !this.player.flyMode;

    // Advance active melee animation & check physics impact at peak extension
    if (this._action) {
      this._action.elapsed += safeDt;
      const u = Math.min(1, this._action.elapsed / this._action.duration);

      if (!this._action.hitApplied && this._action.elapsed >= this._action.hitWindowStart) {
        this._action.hitApplied = true;
        this._checkMeleeHit(this._action);
      }

      this.player.combatPose = { type: this._action.type, u };
      if (u >= 1) {
        this._action = null;
      }
    } else if (this.isBlocking) {
      this.player.combatPose = { type: 'block', u: 1.0 };
    } else {
      this.player.combatPose = null;
    }
  }

  getNetworkState() {
    return {
      hp: this.hp,
      animType: this.player.combatPose?.type || '',
      animU: this.player.combatPose?.u || 0,
    };
  }

  getHudState() {
    return {
      hp: Math.round(this.hp),
      maxHp: this.maxHp,
      isDead: this.isDead,
      isBlocking: this.isBlocking,
      hitFlash: this._hitFlash,
      showBar: this.hp < this.maxHp || this.isBlocking || Boolean(this._action) || this.isDead || (this.multiplayer?.remotes?.size > 0),
    };
  }
}
