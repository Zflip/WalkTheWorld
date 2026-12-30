/**
 * WalkTheWorld V2 — Human-Scale Physics Combat, 4 Recoil Weapons, Right-Hook Punch & Respawn
 *
 *   - Combat (fists + all 4 firearms) ONLY active at human scale (scale <= 1.5)
 *   - 10-second holster size lock: pulling out any firearm locks size scaling until 10s AFTER holstering!
 *   - Health bar & fists/weapon HUD ONLY appear when close to another player (or when holding a gun)
 *   - Slow natural health recovery (+2.2 HP/s after 5s out of combat)
 *   - Realistic single-arm Right-Hook punch + 4 recoil firearms (Pistol, SMG, Semi Rifle, Shotgun) + R to reload
 *   - Death Respawn: respawns at your placed House Respawn Bed if set, else dry land right next to water!
 */

import * as THREE from 'three';
import { haversineMeters } from './geo.js?v=3';

export const WEAPONS = {
  fists:   { id: 'fists',   name: 'Fists (Right Hook)', icon: '🥊', dmg: 18, rpm: 140, mag: Infinity, reloadSec: 0,    recoilPitch: 0.015, spread: 0,     pellets: 1, range: 2.8, auto: false },
  pistol:  { id: 'pistol',  name: 'Pistol',             icon: '🔫', dmg: 24, rpm: 320, mag: 12,       reloadSec: 1.35, recoilPitch: 0.048, spread: 0.012, pellets: 1, range: 95,  auto: false },
  smg:     { id: 'smg',     name: 'SMG',                icon: '🔫', dmg: 14, rpm: 760, mag: 30,       reloadSec: 1.75, recoilPitch: 0.028, spread: 0.032, pellets: 1, range: 85,  auto: true  },
  rifle:   { id: 'rifle',   name: 'Semi-Auto Rifle',    icon: '🎯', dmg: 38, rpm: 220, mag: 18,       reloadSec: 2.05, recoilPitch: 0.068, spread: 0.005, pellets: 1, range: 220, auto: false },
  shotgun: { id: 'shotgun', name: 'Pump Shotgun',       icon: '💥', dmg: 14, rpm: 78,  mag: 6,        reloadSec: 2.35, recoilPitch: 0.115, spread: 0.072, pellets: 7, range: 45,  auto: false },
};

const WATERFRONT_FALLBACKS = [
  { name: 'Embarcadero Waterfront', lat: 37.7955, lon: -122.3937 },
  { name: 'Daugava Riverfront, Riga', lat: 56.9496, lon: 24.1018 },
  { name: 'Seine Riverbank, Paris', lat: 48.8592, lon: 2.2935 },
  { name: 'Venice Grand Canal', lat: 45.4371, lon: 12.3326 },
  { name: 'Sydney Harbour', lat: -33.8588, lon: 151.2148 },
];

export class CombatSystemV2 {
  constructor(engine, player, mp, mapData, audio = null, callbacks = {}) {
    this.engine = engine;
    this.player = player;
    this.mp = mp;
    this.mapData = mapData;
    this.audio = audio;
    this.callbacks = callbacks;

    this.hp = 100;
    this.maxHp = 100;
    this.weaponId = 'fists';
    this.ammo = { pistol: 12, smg: 30, rifle: 18, shotgun: 6 };
    this.reloadingUntil = 0;
    this.nextFireMs = 0;
    this.lastDamageMs = 0;
    this.sizeLockUntilMs = 0; // Active while holding a gun + 10 seconds AFTER holstering!

    this.punchT = 0;
    this.recoilT = 0;
    this.justPunched = false;
    this._tracers = [];
    this._tmpOrigin = new THREE.Vector3();
    this._tmpDir = new THREE.Vector3();
    this._tmpEnd = new THREE.Vector3();

    this.elHud = document.getElementById('combatHud');
    this.elHpBar = document.getElementById('combatHpFill');
    this.elHpText = document.getElementById('combatHpText');
    this.elWeaponPill = document.getElementById('combatWeaponPill');
    this.elLockPill = document.getElementById('combatSizeLockPill');
    this.btnHolster = document.getElementById('btnHolsterWeapon');
    this.btnHolster?.addEventListener('click', () => this.equipWeapon('fists'));
  }

  isHumanScale() {
    return this.player.scale <= 1.5;
  }

  isSizeChangeLocked() {
    if (this.weaponId !== 'fists') return true;
    return performance.now() < this.sizeLockUntilMs;
  }

  getSizeLockRemainingSec() {
    if (this.weaponId !== 'fists') return 10;
    return Math.max(0, Math.ceil((this.sizeLockUntilMs - performance.now()) / 1000));
  }

  equipWeapon(id) {
    const next = WEAPONS[id] ? id : 'fists';
    if (next !== 'fists' && !this.isHumanScale()) {
      this.callbacks.onToast?.('⚠️ Weapons are only available at human scale (180 cm)!', 2400);
      return false;
    }
    const wasGun = this.weaponId !== 'fists';
    const isGun = next !== 'fists';
    this.weaponId = next;
    this.reloadingUntil = 0;
    this.player.avatar.setEquippedWeapon(next);

    if (wasGun && !isGun) {
      // Holstered gun -> 10-second scale lock!
      this.sizeLockUntilMs = performance.now() + 10000;
      this.callbacks.onToast?.('🔒 Holstered weapon — size scaling locked for 10s', 2400);
    } else if (isGun) {
      this.sizeLockUntilMs = performance.now() + 10000;
      this.callbacks.onToast?.(`${WEAPONS[next].icon} Equipped ${WEAPONS[next].name} — LMB to fire · R to reload`, 2600);
    }
    this.audio?.playToggle(isGun);
    return true;
  }

  reload() {
    const w = WEAPONS[this.weaponId];
    if (!w || w.id === 'fists') return false;
    if (performance.now() < this.reloadingUntil) return false;
    if ((this.ammo[w.id] ?? 0) >= w.mag) return false;
    this.reloadingUntil = performance.now() + w.reloadSec * 1000;
    this.audio?.playReload?.();
    this.callbacks.onToast?.(`🔄 Reloading ${w.name}...`, Math.round(w.reloadSec * 1000));
    return true;
  }

  tryAttack() {
    if (!this.isHumanScale()) return false;
    const now = performance.now();
    if (now < this.nextFireMs) return false;

    const w = WEAPONS[this.weaponId] || WEAPONS.fists;
    if (w.id === 'fists') {
      // Only allow punching when near another player (or play right-hook freely at human scale)
      this.nextFireMs = now + 60000 / w.rpm;
      this.punchT = 1.0;
      this.justPunched = true;
      this.audio?.playPunch?.();
      this._checkMeleeHit(w);
      return true;
    }

    if (now < this.reloadingUntil) return false;
    if ((this.ammo[w.id] ?? 0) <= 0) {
      this.reload();
      return false;
    }

    this.ammo[w.id]--;
    this.nextFireMs = now + 60000 / w.rpm;
    this.recoilT = 1.0;

    // Realistic vertical + slight horizontal weapon recoil!
    this.player.addLookDelta((Math.random() - 0.5) * w.recoilPitch * 0.45, w.recoilPitch);
    this.audio?.playGunshot?.(w.id);

    // Fire pellets from camera/muzzle along aim ray with authentic spread + glowing 3D tracers!
    this.engine.camera.getWorldPosition(this._tmpOrigin);
    for (let p = 0; p < w.pellets; p++) {
      this.engine.camera.getWorldDirection(this._tmpDir);
      if (w.spread > 0) {
        this._tmpDir.x += (Math.random() - 0.5) * w.spread;
        this._tmpDir.y += (Math.random() - 0.5) * w.spread;
        this._tmpDir.z += (Math.random() - 0.5) * w.spread;
        this._tmpDir.normalize();
      }
      const worldHit = this.engine.pickRay3D(this._tmpOrigin, this._tmpDir, w.range);
      const maxD = worldHit ? worldHit.distance : w.range;
      this._tmpEnd.copy(this._tmpOrigin).addScaledVector(this._tmpDir, maxD);
      this._spawnTracer(this._tmpOrigin, this._tmpEnd);
      this._checkBulletPeerHit(this._tmpOrigin, this._tmpDir, maxD, w.dmg, w.id);
    }
    return true;
  }

  _spawnTracer(start, end) {
    const startOff = start.clone().addScaledVector(this._tmpDir, 0.9);
    const geo = new THREE.BufferGeometry().setFromPoints([startOff, end.clone()]);
    const mat = new THREE.LineBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.9 });
    const line = new THREE.Line(geo, mat);
    this.engine.scene.add(line);
    this._tracers.push({ line, geo, mat, life: 0.09 });
  }

  _checkMeleeHit(w) {
    if (!this.mp) return;
    const sinH = Math.sin(this.player.headingRad);
    const cosH = Math.cos(this.player.headingRad);
    for (const peer of this.mp.peers.values()) {
      if (peer.scale > 2.0) continue;
      const d = this.player.localPos.distanceTo(peer.curPos);
      if (d <= w.range) {
        const dx = peer.curPos.x - this.player.localPos.x;
        const dz = peer.curPos.z - this.player.localPos.z;
        const dot = (dx * sinH + dz * (-cosH)) / Math.max(0.01, Math.hypot(dx, dz));
        if (dot > 0.35) {
          this.mp.sendCombatEvent({ type: 'hit', target: peer.id, dmg: w.dmg, weapon: 'fists' });
          this.audio?.playHit?.();
          this.callbacks.onToast?.(`🥊 Landed right hook on ${peer.name} (-${w.dmg} HP)`, 1600);
          break;
        }
      }
    }
  }

  _checkBulletPeerHit(origin, dir, maxDist, dmg, weaponId) {
    if (!this.mp) return;
    for (const peer of this.mp.peers.values()) {
      if (peer.scale > 2.0) continue;
      const center = peer.curPos.clone();
      center.y += 1.05;
      const toPeer = center.sub(origin);
      const t = toPeer.dot(dir);
      if (t < 0.4 || t > maxDist) continue;
      const closest = origin.clone().addScaledVector(dir, t);
      const perpDist = closest.distanceTo(new THREE.Vector3(peer.curPos.x, peer.curPos.y + 1.05, peer.curPos.z));
      if (perpDist <= 0.55) {
        this.mp.sendCombatEvent({ type: 'hit', target: peer.id, dmg, weapon: weaponId });
        this.audio?.playHit?.();
        break;
      }
    }
  }

  handleRemoteCombatEvent(evt) {
    if (!evt || evt.type !== 'hit' || evt.target !== this.mp?.localId) return;
    if (!this.isHumanScale()) return;
    const dmg = Math.max(1, Math.min(80, Number(evt.dmg) || 15));
    this.hp = Math.max(0, this.hp - dmg);
    this.lastDamageMs = performance.now();
    this.audio?.playHit?.();
    this.callbacks.onToast?.(`💥 Hit by ${evt.fromName || 'Player'} (-${dmg} HP)`, 1800);

    if (this.hp <= 0) {
      this._respawnAfterDeath(evt.fromName || 'another player');
    }
  }

  _respawnAfterDeath(killerName) {
    this.hp = this.maxHp;
    this.equipWeapon('fists');
    this.sizeLockUntilMs = 0;

    // 1. If the player placed a Respawn Bed inside a house, respawn right on their bed!
    const bed = this.callbacks.getBedSpawn?.();
    if (bed && Number.isFinite(bed.lat) && Number.isFinite(bed.lon)) {
      this.callbacks.onRespawnAt?.({ name: 'Home Bed', lat: bed.lat, lon: bed.lon, alt: bed.alt, exactFloor: true });
      this.callbacks.onToast?.(`🛏️ Knocked out by ${killerName} — respawned at your Bed!`, 3600);
      return;
    }

    // 2. Otherwise respawn on dry land right next to water (never in a grayzone!)
    const pick = WATERFRONT_FALLBACKS[Math.floor(Math.random() * WATERFRONT_FALLBACKS.length)];
    this.callbacks.onRespawnAt?.({ name: pick.name, lat: pick.lat, lon: pick.lon });
    this.callbacks.onToast?.(`🌊 Knocked out by ${killerName} — respawned by the water at ${pick.name}!`, 3800);
  }

  update(dt, fireHeld = false) {
    const safeDt = Math.min(dt, 0.05);
    const now = performance.now();
    this.justPunched = false;

    // Auto-holster weapons cleanly if scale ever exceeds human scale
    if (this.weaponId !== 'fists' && !this.isHumanScale()) {
      this.equipWeapon('fists');
    }

    // Complete reload timer
    if (this.reloadingUntil > 0 && now >= this.reloadingUntil) {
      this.reloadingUntil = 0;
      const w = WEAPONS[this.weaponId];
      if (w && w.id !== 'fists') this.ammo[w.id] = w.mag;
    }

    // Automatic fire (SMG)
    if (fireHeld && WEAPONS[this.weaponId]?.auto) {
      this.tryAttack();
    }

    // Decay punch & recoil animations
    if (this.punchT > 0) this.punchT = Math.max(0, this.punchT - safeDt * 3.0);
    if (this.recoilT > 0) this.recoilT = Math.max(0, this.recoilT - safeDt * 7.5);

    // Slow natural health recovery (+2.2 HP/s after 5s out of combat!)
    if (this.hp < this.maxHp && now - this.lastDamageMs > 5000) {
      this.hp = Math.min(this.maxHp, this.hp + 2.2 * safeDt);
    }

    // Update fading tracers
    for (let i = this._tracers.length - 1; i >= 0; i--) {
      const tr = this._tracers[i];
      tr.life -= safeDt;
      if (tr.life <= 0) {
        this.engine.scene.remove(tr.line);
        tr.geo.dispose();
        tr.mat.dispose();
        this._tracers.splice(i, 1);
      } else {
        tr.mat.opacity = tr.life / 0.09;
      }
    }

    // HUD Visibility: ONLY show healthbar & combat HUD when close to another player (< 85m) OR holding a weapon!
    const nearestPeerM = this.mp ? this.mp.getNearestPeerDistM(this.player.latDeg, this.player.lonDeg) : Infinity;
    const nearOtherPlayer = nearestPeerM < 85 && this.isHumanScale();
    const holdingGun = this.weaponId !== 'fists';
    const lockSec = this.getSizeLockRemainingSec();
    const showHud = nearOtherPlayer || holdingGun || this.hp < this.maxHp || lockSec > 0;

    if (this.elHud) {
      this.elHud.classList.toggle('hidden', !showHud);
      if (showHud) {
        if (this.elHpBar) this.elHpBar.style.width = `${Math.round((this.hp / this.maxHp) * 100)}%`;
        if (this.elHpText) this.elHpText.textContent = `${Math.round(this.hp)} HP`;
        if (this.elWeaponPill) {
          const w = WEAPONS[this.weaponId];
          const ammoTxt = w.id === 'fists'
            ? ''
            : (now < this.reloadingUntil ? ' · Reloading...' : ` · ${this.ammo[w.id]}/${w.mag} (R)`);
          this.elWeaponPill.textContent = `${w.icon} ${w.name}${ammoTxt}`;
        }
        this.btnHolster?.classList.toggle('hidden', !holdingGun);
        if (this.elLockPill) {
          const showLock = !holdingGun && lockSec > 0;
          this.elLockPill.classList.toggle('hidden', !showLock);
          if (showLock) this.elLockPill.textContent = `🔒 Size lock ${lockSec}s`;
        }
      }
    }
  }
}
