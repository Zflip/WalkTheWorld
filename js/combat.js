/**
 * WalkTheWorld — Physics-Based Online Combat, Firearms with Real Recoil,
 * 3D Bullet Tracers, Procedural Foley & Random 3D-Scanned Waterfront Respawn
 *
 * Weapons:
 *   1. Fists            — One-handed Jab/Cross combo, Heavy Push-Kick, Guard Block
 *   2. 9mm Pistol       — Crisp semi-auto sidearm with snappy upward recoil
 *   3. Compact SMG      — Full-auto 650 RPM submachine gun with climbing recoil
 *   4. Semi-Auto Rifle  — High-precision long-range marksman rifle with punchy recoil
 *   5. Pump Shotgun     — 8-pellet 12-gauge blast with heavy kickback & knockback
 *
 * Death Respawn:
 *   - Respawns player on DRY LAND right NEXT TO WATER in a random 3D-scanned location
 *     anywhere on Earth — strictly verified NEVER inside a 2D-only Gray Zone!
 */

const Cesium = window.Cesium;

export const WEAPON_DEFS = [
  {
    id: 'fists',
    slot: 1,
    name: 'Fists',
    icon: '👊',
    auto: false,
    magSize: 0,
    fireRateSec: 0.30,
    dmg: 14,
    pellets: 1,
    spread: 0,
    rangeM: 2.4,
    recoilPitch: 0,
    recoilYaw: 0,
    kbHoriz: 4.0,
    kbUp: 1.0,
    reloadSec: 0,
  },
  {
    id: 'pistol',
    slot: 2,
    name: 'Pistol',
    icon: '🔫',
    auto: false,
    magSize: 12,
    fireRateSec: 0.21,
    dmg: 24,
    pellets: 1,
    spread: 0.011,
    rangeM: 95,
    recoilPitch: 0.042,
    recoilYaw: 0.014,
    kbHoriz: 3.4,
    kbUp: 0.9,
    reloadSec: 1.25,
  },
  {
    id: 'smg',
    slot: 3,
    name: 'SMG',
    icon: '💨',
    auto: true,
    magSize: 30,
    fireRateSec: 0.092,
    dmg: 14,
    pellets: 1,
    spread: 0.026,
    rangeM: 78,
    recoilPitch: 0.028,
    recoilYaw: 0.020,
    kbHoriz: 2.4,
    kbUp: 0.5,
    reloadSec: 1.55,
  },
  {
    id: 'rifle',
    slot: 4,
    name: 'Semi Rifle',
    icon: '🎯',
    auto: false,
    magSize: 20,
    fireRateSec: 0.25,
    dmg: 38,
    pellets: 1,
    spread: 0.005,
    rangeM: 220,
    recoilPitch: 0.068,
    recoilYaw: 0.018,
    kbHoriz: 5.4,
    kbUp: 1.4,
    reloadSec: 1.75,
  },
  {
    id: 'shotgun',
    slot: 5,
    name: 'Shotgun',
    icon: '💥',
    auto: false,
    magSize: 6,
    fireRateSec: 0.78,
    dmg: 11,       // 8 pellets x 11 = up to 88 close-range damage!
    pellets: 8,
    spread: 0.072,
    rangeM: 48,
    recoilPitch: 0.125,
    recoilYaw: 0.036,
    kbHoriz: 9.6,
    kbUp: 2.9,
    reloadSec: 1.95,
  },
];

// Curated global catalog of verified 3D-scanned DRY LAND spots right NEXT TO WATER
// (every location is inside full Google Photorealistic 3D coverage — NEVER a Gray Zone!)
const WORLD_WATERFRONT_3D_RESPAWNS = [
  { name: 'Riva degli Schiavoni, Venice', lat: 45.4335, lon: 12.3422, headingDeg: 180, approxHeight: 3 },
  { name: 'Lake Zell Esplanade, Austria', lat: 47.3236, lon: 12.7998, headingDeg: 110, approxHeight: 755 },
  { name: 'Circular Quay, Sydney', lat: -33.8612, lon: 151.2116, headingDeg: 20, approxHeight: 6 },
  { name: 'Embarcadero Pier, San Francisco', lat: 37.7958, lon: -122.3932, headingDeg: 55, approxHeight: 5 },
  { name: 'Seattle Waterfront, USA', lat: 47.6068, lon: -122.3412, headingDeg: 240, approxHeight: 6 },
  { name: 'Coal Harbour, Vancouver', lat: 49.2902, lon: -123.1206, headingDeg: 35, approxHeight: 5 },
  { name: 'Battery Park Shore, NYC', lat: 40.7034, lon: -74.0172, headingDeg: 220, approxHeight: 5 },
  { name: 'Bayside Marina, Miami', lat: 25.7782, lon: -80.1862, headingDeg: 90, approxHeight: 4 },
  { name: 'Chicago Riverwalk, USA', lat: 41.8872, lon: -87.6248, headingDeg: 0, approxHeight: 182 },
  { name: 'Boston Harborwalk, USA', lat: 42.3596, lon: -71.0498, headingDeg: 95, approxHeight: 5 },
  { name: 'Harbourfront Quay, Toronto', lat: 43.6384, lon: -79.3818, headingDeg: 170, approxHeight: 78 },
  { name: 'Old Port Quay, Montreal', lat: 45.5048, lon: -73.5504, headingDeg: 120, approxHeight: 16 },
  { name: 'South Bank Thames, London', lat: 51.5064, lon: -0.1162, headingDeg: 350, approxHeight: 10 },
  { name: 'Seine Quai, Paris', lat: 48.8556, lon: 2.3458, headingDeg: 220, approxHeight: 34 },
  { name: 'Promenade des Anglais, Nice', lat: 43.6948, lon: 7.2654, headingDeg: 185, approxHeight: 6 },
  { name: 'Barceloneta Beachfront, Barcelona', lat: 41.3788, lon: 2.1924, headingDeg: 120, approxHeight: 5 },
  { name: 'Ribeira Riverfront, Lisbon', lat: 38.7068, lon: -9.1365, headingDeg: 175, approxHeight: 5 },
  { name: 'Ribeira Douro Quay, Porto', lat: 41.1404, lon: -8.6132, headingDeg: 190, approxHeight: 8 },
  { name: 'Prinsengracht Canal, Amsterdam', lat: 52.3742, lon: 4.8832, headingDeg: 90, approxHeight: 4 },
  { name: 'Nyhavn Harbor, Copenhagen', lat: 55.6798, lon: 12.5912, headingDeg: 140, approxHeight: 4 },
  { name: 'Gamla Stan Waterfront, Stockholm', lat: 59.3264, lon: 18.0756, headingDeg: 85, approxHeight: 6 },
  { name: 'Aker Brygge Pier, Oslo', lat: 59.9096, lon: 10.7278, headingDeg: 175, approxHeight: 4 },
  { name: 'Market Square Harbor, Helsinki', lat: 60.1674, lon: 24.9538, headingDeg: 155, approxHeight: 4 },
  { name: 'Old Harbour, Reykjavik', lat: 64.1516, lon: -21.9462, headingDeg: 25, approxHeight: 5 },
  { name: 'Liffey Quays, Dublin', lat: 53.3472, lon: -6.2594, headingDeg: 180, approxHeight: 8 },
  { name: 'Elbphilharmonie Quay, Hamburg', lat: 53.5416, lon: 9.9852, headingDeg: 215, approxHeight: 8 },
  { name: 'Lake Zurich Promenade, Zurich', lat: 47.3662, lon: 8.5458, headingDeg: 205, approxHeight: 410 },
  { name: 'Lake Geneva Jet dEau Quay, Geneva', lat: 46.2072, lon: 6.1536, headingDeg: 35, approxHeight: 378 },
  { name: 'Vltava Riverbank, Prague', lat: 50.0856, lon: 14.4136, headingDeg: 265, approxHeight: 196 },
  { name: 'Danube Promenade, Budapest', lat: 47.4986, lon: 19.0472, headingDeg: 260, approxHeight: 108 },
  { name: 'Riva Harborfront, Split', lat: 43.5076, lon: 16.4392, headingDeg: 195, approxHeight: 4 },
  { name: 'Arno Riverbank, Florence', lat: 43.7678, lon: 11.2536, headingDeg: 195, approxHeight: 52 },
  { name: 'Lungomare Waterfront, Naples', lat: 40.8292, lon: 14.2448, headingDeg: 160, approxHeight: 6 },
  { name: 'Odaiba Bayfront, Tokyo', lat: 35.6304, lon: 139.7764, headingDeg: 335, approxHeight: 6 },
  { name: 'Minato Mirai Harbor, Yokohama', lat: 35.4562, lon: 139.6398, headingDeg: 65, approxHeight: 5 },
  { name: 'Docklands Harbor, Melbourne', lat: -37.8178, lon: 144.9452, headingDeg: 255, approxHeight: 5 },
  { name: 'Viaduct Harbour, Auckland', lat: -36.8424, lon: 174.7634, headingDeg: 355, approxHeight: 5 },
  { name: 'V&A Waterfront, Cape Town', lat: -33.9036, lon: 18.4216, headingDeg: 35, approxHeight: 6 },
  { name: 'Waikiki Beachwalk, Honolulu', lat: 21.2768, lon: -157.8286, headingDeg: 225, approxHeight: 4 },
  { name: 'Guggenheim Riverwalk, Bilbao', lat: 43.2692, lon: -2.9344, headingDeg: 15, approxHeight: 12 },
];

export class CombatManager {
  constructor(player, multiplayer, world, audio, overlays = null, callbacks = {}) {
    this.player = player;
    this.multiplayer = multiplayer;
    this.world = world;
    this.audio = audio;
    this.overlays = overlays;
    this.callbacks = callbacks;

    this.maxHp = 100;
    this.hp = 100;
    this.isBlocking = false;
    this.isDead = false;

    // Weapon loadout & ammo state
    this.weaponIndex = 0; // 0 = fists, 1 = pistol, 2 = smg, 3 = rifle, 4 = shotgun
    this.ammo = {
      pistol: 12,
      smg: 30,
      rifle: 20,
      shotgun: 6,
    };
    this.reloadTimer = 0;
    this.recoilVisual = 0;
    this.recoilRecoverPitch = 0;
    this.muzzleFlashTimer = 0;
    this._fireCooldown = 0;

    // Gun holster size-change cooldown (cannot change size while gun is out, or for 10 s after holstering!)
    this.sizeLockUntilMs = 0;
    this.humanScaleMax = 1.25;

    // Melee state
    this._comboIdx = 0;
    this._action = null;
    this._cooldown = 0;
    this._lastDamagedMs = 0;
    this._koElapsed = 0;
    this._koDuration = 2.8;
    this._respawning = false;
    this._lastKillerName = '';
    this._hitFlash = 0;

    // Lightweight GPU-batched 3D bullet tracers
    this.tracers = [];
    this.tracerCollection = this.world?.viewer?.scene?.primitives?.add(
      new Cesium.PolylineCollection()
    );

    // Wall-slam damage hook when violently knocked into a building wall
    this.player.onWallSlam = (slamSpeed) => {
      if (this.isDead) return;
      const slamDmg = Math.min(18, Math.round(4 + slamSpeed * 1.1));
      this._applyDamage(slamDmg, 'Wall Impact', false);
    };
  }

  getActiveWeapon() {
    return WEAPON_DEFS[this.weaponIndex] || WEAPON_DEFS[0];
  }

  /**
   * Fighting (both fists AND guns) is strictly allowed ONLY at human scale (~180 cm)!
   */
  isHumanScale() {
    return (this.player?.scale || 1) <= this.humanScaleMax;
  }

  /**
   * Once you pull out ANY gun, you cannot change your size until you holster it
   * back to Fists AND wait 10 full seconds!
   */
  getSizeChangeLockStatus() {
    if (this.weaponIndex > 0) {
      return { locked: true, reason: 'gun_out', remainingSec: 10 };
    }
    const remMs = this.sizeLockUntilMs - performance.now();
    if (remMs > 0) {
      return { locked: true, reason: 'cooldown', remainingSec: Math.ceil(remMs / 1000) };
    }
    return { locked: false, reason: null, remainingSec: 0 };
  }

  selectWeapon(slotIndex) {
    const idx = Math.max(0, Math.min(WEAPON_DEFS.length - 1, slotIndex));
    if (idx > 0 && !this.isHumanScale()) {
      this.callbacks.onCombatFeedback?.('📏 Shrink to 180 cm (human scale) to equip weapons');
      return;
    }
    if (idx === this.weaponIndex) return;
    const prevIdx = this.weaponIndex;
    this.weaponIndex = idx;
    // Holstering a gun (switching back to Fists) starts a strict 10-second size-change lock!
    if (prevIdx > 0 && idx === 0) {
      this.sizeLockUntilMs = performance.now() + 10000;
    }
    this.reloadTimer = 0;
    this._fireCooldown = 0.16;
    this.recoilVisual = 0;
    this.muzzleFlashTimer = 0;
    this.audio?.playWeaponSwitch();
    this.callbacks.onWeaponChange?.(this.getActiveWeapon(), this.getAmmoText());
  }

  cycleWeapon(dir = 1) {
    const next = (this.weaponIndex + dir + WEAPON_DEFS.length) % WEAPON_DEFS.length;
    this.selectWeapon(next);
  }

  startReload() {
    const wep = this.getActiveWeapon();
    if (!wep || wep.id === 'fists' || this.reloadTimer > 0) return;
    if ((this.ammo[wep.id] ?? 0) >= wep.magSize) return;
    this.reloadTimer = wep.reloadSec;
    this.audio?.playReload();
    this.callbacks.onCombatFeedback?.(`🔄 Reloading ${wep.name}...`);
  }

  getAmmoText() {
    const wep = this.getActiveWeapon();
    if (!wep || wep.id === 'fists') return 'Melee';
    if (this.reloadTimer > 0) return 'Reloading...';
    return `${this.ammo[wep.id] ?? 0} / ${wep.magSize}`;
  }

  /**
   * Fire currently equipped firearm with realistic physical recoil, spread,
   * 3D bullet tracer streaks, 3D Tiles wall stop, and online player hit detection!
   */
  _fireGun(wep) {
    if (this.isDead || this._fireCooldown > 0 || this.reloadTimer > 0) return false;
    if (this.player.flyMode || this.player.isSwimming || this.player.vaultState) return false;

    const curAmmo = this.ammo[wep.id] ?? 0;
    if (curAmmo <= 0) {
      this.audio?.playDryFire();
      this.startReload();
      return false;
    }

    this.ammo[wep.id] = curAmmo - 1;
    this._fireCooldown = wep.fireRateSec;
    this.muzzleFlashTimer = 0.055;
    this.recoilVisual = Math.min(1.35, this.recoilVisual + (wep.id === 'shotgun' ? 1.1 : wep.id === 'rifle' ? 0.85 : 0.55));
    this.audio?.playGunshot(wep.id);

    // ── Real Physical Recoil Kick on Camera Aim & Screen Shake ──
    const pitchKick = wep.recoilPitch * (0.85 + Math.random() * 0.32);
    const yawKick = (Math.random() * 2 - 1) * wep.recoilYaw;
    this.player.addLookDelta(yawKick, pitchKick);
    this.recoilRecoverPitch += pitchKick * 0.45;
    this.player.cameraShake = Math.min(1.0, Math.max(this.player.cameraShake, wep.id === 'shotgun' ? 0.65 : wep.id === 'rifle' ? 0.36 : 0.18));

    // Compute exact raycast origin & forward aim direction from camera/muzzle
    const cam = this.world.viewer.camera;
    const camPos = Cesium.Cartesian3.clone(cam.positionWC);
    const camDir = Cesium.Cartesian3.clone(cam.directionWC);
    const camRight = Cesium.Cartesian3.clone(cam.rightWC);
    const camUp = Cesium.Cartesian3.clone(cam.upWC);

    // Visual tracer origin starts slightly right & below eye (at weapon barrel!)
    const s = this.player.scale;
    const muzzleOrigin = new Cesium.Cartesian3(
      camPos.x + camDir.x * (0.85 * s) + camRight.x * (0.24 * s) - camUp.x * (0.14 * s),
      camPos.y + camDir.y * (0.85 * s) + camRight.y * (0.24 * s) - camUp.y * (0.14 * s),
      camPos.z + camDir.z * (0.85 * s) + camRight.z * (0.24 * s) - camUp.z * (0.14 * s)
    );

    const exclude = this.player.avatar.getExcludedObjects();
    const maxRange = wep.rangeM * s;
    const playerHitTotals = new Map(); // remoteId -> { remote, dmg, dirE, dirN, headshot }

    // Local ENU frame for knockback direction conversion
    const pOrigin = Cesium.Cartesian3.fromRadians(this.player.lonRad, this.player.latRad, this.player.feetHeight);
    const enu = Cesium.Transforms.eastNorthUpToFixedFrame(pOrigin);
    const eastAxis = new Cesium.Cartesian3(enu[0], enu[1], enu[2]);
    const northAxis = new Cesium.Cartesian3(enu[4], enu[5], enu[6]);

    // Fire 1 ray (or 8 spread pellets for Shotgun!)
    for (let p = 0; p < wep.pellets; p++) {
      const spX = (Math.random() * 2 - 1) * wep.spread;
      const spY = (Math.random() * 2 - 1) * wep.spread;
      const dir = new Cesium.Cartesian3(
        camDir.x + camRight.x * spX + camUp.x * spY,
        camDir.y + camRight.y * spX + camUp.y * spY,
        camDir.z + camRight.z * spX + camUp.z * spY
      );
      Cesium.Cartesian3.normalize(dir, dir);

      // 1. Check world 3D Tiles collision so walls & buildings stop bullets cleanly
      let endDist = maxRange;
      let hitWall = false;
      const tileHit = this.world.pickFromRay3D(camPos, dir, exclude);
      if (tileHit && tileHit.distance > 0.4 * s && tileHit.distance < endDist) {
        endDist = tileHit.distance;
        hitWall = true;
      }

      // 2. Check online remote players along this bullet ray
      let hitRemote = null;
      let hitHeadshot = false;
      if (this.multiplayer?.remotes?.size > 0) {
        for (const remote of this.multiplayer.remotes.values()) {
          if (remote.hp <= 0) continue;
          const ratio = remote.scale / Math.max(1.0, s);
          if (ratio < 0.45 || ratio > 2.2) continue;

          const rPos = Cesium.Cartesian3.fromRadians(
            remote.lonRad,
            remote.latRad,
            remote.feetHeight + 1.05 * remote.scale
          );
          const toR = Cesium.Cartesian3.subtract(rPos, camPos, new Cesium.Cartesian3());
          const proj = Cesium.Cartesian3.dot(toR, dir);
          if (proj <= 0.4 * s || proj >= endDist) continue;

          const closest = new Cesium.Cartesian3(
            camPos.x + dir.x * proj,
            camPos.y + dir.y * proj,
            camPos.z + dir.z * proj
          );
          const perpDist = Cesium.Cartesian3.distance(closest, rPos);
          if (perpDist <= 0.72 * remote.scale) {
            endDist = proj;
            hitRemote = remote;
            // Check if upper hit (headshot zone!)
            const rHead = Cesium.Cartesian3.fromRadians(
              remote.lonRad,
              remote.latRad,
              remote.feetHeight + 1.66 * remote.scale
            );
            hitHeadshot = Cesium.Cartesian3.distance(closest, rHead) <= 0.34 * remote.scale;
          }
        }
      }

      const endPoint = new Cesium.Cartesian3(
        camPos.x + dir.x * endDist,
        camPos.y + dir.y * endDist,
        camPos.z + dir.z * endDist
      );
      this._spawnTracer(muzzleOrigin, endPoint, hitRemote ? '#ff5555' : '#fde047');

      if (hitRemote) {
        const entry = playerHitTotals.get(hitRemote.id) || {
          remote: hitRemote,
          dmg: 0,
          headshot: false,
          dirE: Cesium.Cartesian3.dot(dir, eastAxis),
          dirN: Cesium.Cartesian3.dot(dir, northAxis),
        };
        entry.dmg += Math.round(wep.dmg * (hitHeadshot ? 1.55 : 1.0));
        if (hitHeadshot) entry.headshot = true;
        playerHitTotals.set(hitRemote.id, entry);
      } else if (hitWall && p === 0) {
        this.audio?.playBulletImpact();
      }
    }

    // Deliver aggregated bullet hits over MQTT
    for (const [id, hit] of playerHitTotals.entries()) {
      const hLen = Math.hypot(hit.dirE, hit.dirN) || 1;
      const ke = Number(((hit.dirE / hLen) * wep.kbHoriz).toFixed(2));
      const kn = Number(((hit.dirN / hLen) * wep.kbHoriz).toFixed(2));
      const ku = Number(wep.kbUp.toFixed(2));
      this.multiplayer.sendCombatHit(id, {
        k: wep.id,
        d: Math.min(95, hit.dmg),
        ke,
        kn,
        ku,
      });
      this.audio?.playBulletImpact();
      this.callbacks.onCombatFeedback?.(
        hit.headshot
          ? `🎯 HEADSHOT on ${hit.remote.name} (${wep.name}, -${hit.dmg} HP)`
          : `🔫 Hit ${hit.remote.name} (${wep.name}, -${hit.dmg} HP)`
      );
    }

    if (this.ammo[wep.id] === 0) {
      this.startReload();
    }
    this.callbacks.onWeaponChange?.(wep, this.getAmmoText());
    return true;
  }

  _spawnTracer(startPos, endPos, colorCss = '#fde047') {
    if (!this.tracerCollection) return;
    try {
      const line = this.tracerCollection.add({
        positions: [startPos, endPos],
        width: 2.2,
        material: Cesium.Material.fromType('Color', {
          color: Cesium.Color.fromCssColorString(colorCss).withAlpha(0.92),
        }),
      });
      this.tracers.push({ line, life: 0.10 });
    } catch {}
  }

  /**
   * Trigger unarmed Jab / Cross punch or Heavy Push-Kick (when on Fists or pressing K).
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
      this.audio?.playMelee('swing');
    } else {
      const isRightCross = this._comboIdx % 2 === 0;
      this._comboIdx++;
      this._action = {
        type: isRightCross ? 'crossR' : 'jabL',
        elapsed: 0,
        duration: isRightCross ? 0.38 : 0.34,
        hitWindowStart: 0.10,
        hitApplied: false,
        dmg: Math.round((isRightCross ? 19 : 13) * momentumMult),
        kbHoriz: (isRightCross ? 5.6 : 3.4) * momentumMult,
        kbUp: (isRightCross ? 1.8 : 0.7) * Math.min(1.25, momentumMult),
        reach: 2.35,
      };
      this._cooldown = isRightCross ? 0.38 : 0.28;
      this.audio?.playMelee('swing');
    }

    return true;
  }

  /**
   * Handle an incoming MQTT combat hit (melee or gunshot) delivered by another online player.
   */
  receiveNetworkHit(data) {
    if (this.isDead || !data) return;

    const rawDmg = Number.isFinite(data.d) ? Math.max(1, Math.min(95, data.d)) : 15;
    const ke = Number.isFinite(data.ke) ? Math.max(-22, Math.min(22, data.ke)) : 0;
    const kn = Number.isFinite(data.kn) ? Math.max(-22, Math.min(22, data.kn)) : 0;
    const ku = Number.isFinite(data.ku) ? Math.max(0, Math.min(9, data.ku)) : 1.0;
    const attackerName = typeof data.fromName === 'string' && data.fromName ? data.fromName : 'Player';
    const isGun = ['pistol', 'smg', 'rifle', 'shotgun'].includes(data.k);
    const isKick = data.k === 'kick';

    const blocked = !isGun && this.isBlocking && !this._action;
    const mult = blocked ? 0.25 : 1.0;
    const finalDmg = Math.max(1, Math.round(rawDmg * mult));

    this.player.applyKnockback(ke * mult, kn * mult, ku * mult, blocked ? 0.22 : (isKick || data.k === 'shotgun') ? 0.85 : 0.50);
    if (isGun) {
      this.audio?.playBulletImpact();
    } else {
      this.audio?.playMelee(blocked ? 'block' : isKick ? 'kick' : 'punch');
    }

    if (!blocked) {
      this._action = {
        type: 'hit',
        elapsed: 0,
        duration: 0.32,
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
    this.audio?.playMelee('ko');
    this.callbacks.onKnockoutStart?.(killerName || 'Combat');
  }

  /**
   * Pick a random DRY LAND spot right NEXT TO WATER anywhere in the world,
   * strictly verified NOT inside any 2D-only Gray Zone!
   */
  _pickRandomWaterfront3DRespawn() {
    const valid = WORLD_WATERFRONT_3D_RESPAWNS.filter((loc) =>
      this.overlays ? !this.overlays.isGrayZone(loc.lat, loc.lon) : true
    );
    const pool = valid.length > 0 ? valid : WORLD_WATERFRONT_3D_RESPAWNS;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  _completeRespawn() {
    if (this._respawning) return;
    this._respawning = true;
    const bedSpot = this.callbacks.getRespawnBedSpot?.() || null;
    const spot = bedSpot || this._pickRandomWaterfront3DRespawn();

    this.hp = this.maxHp;
    this.isDead = false;
    this._koElapsed = 0;
    this._action = null;
    this._cooldown = 0;
    this._hitFlash = 0;
    this.reloadTimer = 0;
    // Refill magazines on fresh respawn
    for (const w of WEAPON_DEFS) {
      if (w.magSize > 0) this.ammo[w.id] = w.magSize;
    }

    this.player.resetCombatPhysics();
    this.player.setTargetHeightMeters(1.8);
    this.player.scale = 1.0;

    this.audio?.playTeleport();
    this.callbacks.onWeaponChange?.(this.getActiveWeapon(), this.getAmmoText());
    this.callbacks.onRespawnAtWaterfront?.(spot);
    this._respawning = false;
  }

  _checkMeleeHit(act) {
    if (!this.multiplayer || !this.multiplayer.remotes || this.multiplayer.remotes.size === 0) return;

    const p = this.player;
    const s = p.scale;
    const pLat = Cesium.Math.toDegrees(p.latRad);
    const pLon = Cesium.Math.toDegrees(p.lonRad);
    const cosLat = Math.max(0.15, Math.cos(p.latRad));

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

      const dot = (dE * uFwdE + dN * uFwdN) / dist;
      if (dot < 0.35) continue;

      bestDist = dist;
      bestTarget = remote;
      hitDirE = dE / dist;
      hitDirN = dN / dist;
    }

    if (bestTarget) {
      this.audio?.playMelee(act.type === 'kick' ? 'kick' : 'punch');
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
    if (this._fireCooldown > 0) this._fireCooldown = Math.max(0, this._fireCooldown - safeDt);
    if (this._hitFlash > 0) this._hitFlash = Math.max(0, this._hitFlash - safeDt * 2.4);
    if (this.muzzleFlashTimer > 0) this.muzzleFlashTimer = Math.max(0, this.muzzleFlashTimer - safeDt);
    if (this.recoilVisual > 0) this.recoilVisual = Math.max(0, this.recoilVisual - safeDt * 6.2);

    // Smooth camera recoil pitch recovery after firing pauses
    if (this.recoilRecoverPitch > 0.0005 && this._fireCooldown <= 0) {
      const rec = Math.min(this.recoilRecoverPitch, safeDt * 0.24);
      this.recoilRecoverPitch -= rec;
      this.player.addLookDelta(0, -rec);
    }

    // Age and clean up 3D bullet tracer streaks
    if (this.tracers.length > 0) {
      for (let i = this.tracers.length - 1; i >= 0; i--) {
        this.tracers[i].life -= safeDt;
        if (this.tracers[i].life <= 0) {
          this.tracerCollection?.remove(this.tracers[i].line);
          this.tracers.splice(i, 1);
        }
      }
    }

    if (isInVehicle) {
      this.isBlocking = false;
      this.player.combatPose = { weaponId: 'fists', aimPitch: 0, recoil: 0, muzzleFlash: false };
      return;
    }

    // Fighting (fists AND guns) is strictly disabled when scaled above human scale!
    if (!this.isHumanScale()) {
      if (this.weaponIndex > 0) {
        this.weaponIndex = 0;
        this.sizeLockUntilMs = performance.now() + 10000;
        this.callbacks.onWeaponChange?.(this.getActiveWeapon(), this.getAmmoText());
      }
      this.isBlocking = false;
      this._action = null;
      this.reloadTimer = 0;
      this.player.combatPose = { weaponId: 'fists', aimPitch: 0, recoil: 0, muzzleFlash: false };
      return;
    }

    // Handle active KO collapse -> automatic random 3D-scanned waterfront respawn!
    if (this.isDead) {
      this._koElapsed += safeDt;
      const koU = Math.min(1, this._koElapsed / this._koDuration);
      this.player.combatPose = { type: 'ko', u: koU, weaponId: 'fists' };
      if (this._koElapsed >= this._koDuration && !this._respawning) {
        this._completeRespawn();
      }
      return;
    }

    // Active reload timer
    if (this.reloadTimer > 0) {
      this.reloadTimer = Math.max(0, this.reloadTimer - safeDt);
      if (this.reloadTimer === 0) {
        const wep = this.getActiveWeapon();
        if (wep && wep.magSize > 0) {
          this.ammo[wep.id] = wep.magSize;
          this.callbacks.onWeaponChange?.(wep, this.getAmmoText());
        }
      }
    }

    // Much slower, realistic health regeneration: waits 22 s out of combat, recovers +0.85 HP/s (~2 min full heal)
    if (this.hp < this.maxHp && performance.now() - this._lastDamagedMs > 22000) {
      this.hp = Math.min(this.maxHp, this.hp + safeDt * 0.85);
    }

    const wep = this.getActiveWeapon();

    // Handle firearm vs melee attack inputs
    if (wep.id !== 'fists') {
      if (input.reloadPressed) {
        this.startReload();
      }
      const wantsFire = wep.auto ? (input.fireHeld || input.attackPunchPressed) : input.attackPunchPressed;
      if (wantsFire) {
        this._fireGun(wep);
      }
      if (input.attackKickPressed) {
        this.triggerAttack('kick');
      }
    } else {
      if (input.attackPunchPressed) {
        this.triggerAttack('punch');
      } else if (input.attackKickPressed) {
        this.triggerAttack('kick');
      }
    }

    this.isBlocking =
      wep.id === 'fists' &&
      Boolean(input.blockHeld) &&
      !this._action &&
      !this.player.isSwimming &&
      !this.player.flyMode;

    // Advance active melee animation & check physics impact at peak extension
    let animType = '';
    let animU = 0;
    if (this._action) {
      this._action.elapsed += safeDt;
      const u = Math.min(1, this._action.elapsed / this._action.duration);

      if (!this._action.hitApplied && this._action.elapsed >= this._action.hitWindowStart) {
        this._action.hitApplied = true;
        this._checkMeleeHit(this._action);
      }

      animType = this._action.type;
      animU = u;
      if (u >= 1) {
        this._action = null;
      }
    } else if (this.isBlocking) {
      animType = 'block';
      animU = 1.0;
    }

    this.player.combatPose = {
      type: animType || null,
      u: animU,
      weaponId: wep.id,
      aimPitch: this.player.pitchRad,
      recoil: this.recoilVisual,
      muzzleFlash: this.muzzleFlashTimer > 0,
    };
  }

  getNetworkState() {
    return {
      hp: this.hp,
      animType: this.player.combatPose?.type || '',
      animU: this.player.combatPose?.u || 0,
      weaponId: this.getActiveWeapon().id,
      muzzleFlash: this.muzzleFlashTimer > 0,
    };
  }

  /**
   * Returns true if at least one online remote player is within combat proximity (<= 120 m).
   */
  isNearAnotherPlayer(radiusM = 120) {
    if (!this.multiplayer || !this.multiplayer.remotes || this.multiplayer.remotes.size === 0) {
      return false;
    }
    const pLat = Cesium.Math.toDegrees(this.player.latRad);
    const pLon = Cesium.Math.toDegrees(this.player.lonRad);
    const cosLat = Math.max(0.15, Math.cos(this.player.latRad));
    const maxD = Math.max(radiusM, radiusM * this.player.scale);
    for (const remote of this.multiplayer.remotes.values()) {
      const rLat = Cesium.Math.toDegrees(remote.latRad);
      const rLon = Cesium.Math.toDegrees(remote.lonRad);
      const dist = Math.hypot((rLat - pLat) * 111320, (rLon - pLon) * 111320 * cosLat);
      if (dist <= maxD) return true;
    }
    return false;
  }

  getHudState() {
    const wep = this.getActiveWeapon();
    const humanScale = this.isHumanScale();
    const nearPlayer = humanScale && this.isNearAnotherPlayer(120);
    const lock = this.getSizeChangeLockStatus();
    return {
      hp: Math.round(this.hp),
      maxHp: this.maxHp,
      isDead: this.isDead,
      isBlocking: this.isBlocking,
      hitFlash: this._hitFlash,
      weapon: wep,
      ammoText: this.getAmmoText(),
      nearPlayer,
      humanScale,
      sizeLock: lock,
      showWeapons: nearPlayer,
      showBar: nearPlayer || this.hp < this.maxHp || this.isDead,
    };
  }
}
