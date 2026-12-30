/**
 * WalkTheWorld V2 — King of the Hill (KOTH) 10-Minute World Events
 *
 *   - Hosts a new KOTH event every 10 minutes on the clock (:00, :10, :20, :30, :40, :50)
 *     ONLY when at least 2 players are online!
 *   - 10 m capture radius with a clean GROUND-LEVEL glowing ring (NO walls, NO floating plane!)
 *     + tall golden sky beacon visible from global/planetary scale
 *   - Capturable ONLY at human scale (scale <= 1.5)
 *   - Instant early clinch if no other player can mathematically overtake the leader
 *   - Timer stops cleanly when finished; HUD hidden when solo OR > 2 km away from the KOTH zone!
 *   - Winner earns +1 Sheckle!
 */

import * as THREE from 'three';
import { haversineMeters, bearingDeg } from './geo.js?v=3';

const KOTH_ANCHORS = [
  { name: 'San Francisco Downtown', lat: 37.7897, lon: -122.4014 },
  { name: 'Riga Old Town', lat: 56.9496, lon: 24.1052 },
  { name: 'Paris Champ de Mars', lat: 48.8584, lon: 2.2945 },
  { name: 'Midtown Manhattan', lat: 40.7580, lon: -73.9855 },
  { name: 'Shibuya, Tokyo', lat: 35.6595, lon: 139.7004 },
  { name: 'London Westminster', lat: 51.5007, lon: -0.1246 },
  { name: 'Kaprun Village, Austria', lat: 47.2725, lon: 12.7592 },
  { name: 'Barcelona Eixample', lat: 41.3917, lon: 2.1649 },
];

function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export class KothSystemV2 {
  constructor(engine, player, mp, audio = null, callbacks = {}) {
    this.engine = engine;
    this.player = player;
    this.mp = mp;
    this.audio = audio;
    this.callbacks = callbacks;

    this.slotId = -1;
    this.active = false;
    this.finished = false;
    this.winnerName = '';
    this.zone = null; // { lat, lon, name, localY }
    this.holdScores = new Map(); // playerId -> { name, sec }
    this._lastBroadcastMs = 0;

    // 3D Ground-Level Ring (NO walls, NO horizontal platform!) + Tall Golden Sky Beacon
    this.group = new THREE.Group();
    this.group.visible = false;
    this.engine.scene.add(this.group);

    // 10 m radius ground line loop
    const pts = [];
    for (let i = 0; i <= 64; i++) {
      const a = (i / 64) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * 10, 0.25, Math.sin(a) * 10));
    }
    const ringGeo = new THREE.BufferGeometry().setFromPoints(pts);
    this.ringMat = new THREE.LineBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.95 });
    this.ringLine = new THREE.Line(ringGeo, this.ringMat);
    this.group.add(this.ringLine);

    // Tall golden sky beacon visible at planetary scale
    const beamGeo = new THREE.CylinderGeometry(0.65, 1.8, 12000, 12, 1, true);
    beamGeo.translate(0, 6000, 0);
    this.beamMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.26,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.beam = new THREE.Mesh(beamGeo, this.beamMat);
    this.group.add(this.beam);

    this.elHud = document.getElementById('kothHud');
    this.elTitle = document.getElementById('kothHudTitle');
    this.elSub = document.getElementById('kothHudSub');
    this.elTimer = document.getElementById('kothHudTimer');
    this._tmpPos = new THREE.Vector3();
  }

  handleRemoteEvent(evt) {
    if (!evt || evt.slotId !== this.slotId || this.finished) return;
    if (evt.type === 'score' && evt.from) {
      const prev = this.holdScores.get(evt.from) || { name: evt.fromName || 'Player', sec: 0 };
      prev.name = evt.fromName || prev.name;
      prev.sec = Math.max(prev.sec, Number(evt.sec) || 0);
      this.holdScores.set(evt.from, prev);
    } else if (evt.type === 'win') {
      this.finished = true;
      this.winnerName = evt.winnerName || 'Player';
    }
  }

  _startSlot(slotId) {
    this.slotId = slotId;
    this.active = true;
    this.finished = false;
    this.winnerName = '';
    this.holdScores.clear();

    const rand = seededRand(slotId * 2654435761);
    const anchor = KOTH_ANCHORS[Math.floor(rand() * KOTH_ANCHORS.length)];
    // Random offset within 500 m radius
    const ang = rand() * Math.PI * 2;
    const r = Math.sqrt(rand()) * 420;
    const cosLat = Math.max(0.2, Math.cos((anchor.lat * Math.PI) / 180));
    this.zone = {
      name: anchor.name,
      lat: anchor.lat + (Math.cos(ang) * r) / 111320,
      lon: anchor.lon + (Math.sin(ang) * r) / (111320 * cosLat),
      localY: null,
    };
  }

  update(dt) {
    const safeDt = Math.min(dt, 0.05);
    const online = this.mp ? this.mp.getOnlineCount() : 1;

    // KOTH ONLY runs when 2+ players are online!
    if (online < 2) {
      this.group.visible = false;
      this.elHud?.classList.add('hidden');
      return;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const slotId = Math.floor(nowSec / 600); // Every 10 minutes on the clock!
    const elapsedInSlot = nowSec % 600;
    const remainingSec = Math.max(0, 600 - elapsedInSlot);

    if (slotId !== this.slotId) {
      this._startSlot(slotId);
    }
    if (!this.zone) return;

    const distM = haversineMeters(this.player.latDeg, this.player.lonDeg, this.zone.lat, this.zone.lon);

    // Position 3D ground ring & planetary sky beacon
    this.group.visible = !this.finished;
    if (!this.finished) {
      this.engine.geodeticToLocal(this.zone.lat, this.zone.lon, 0, this._tmpPos);
      if (distM < 1200 && this.engine.tilesReady) {
        const gY = this.engine.pickGroundLocalY(this._tmpPos.x, this._tmpPos.z, 600, 1200);
        if (Number.isFinite(gY)) this.zone.localY = gY;
      }
      const y = Number.isFinite(this.zone.localY) ? this.zone.localY : this.player.elevationM;
      this.group.position.set(this._tmpPos.x, y, this._tmpPos.z);
      const beamScale = Math.max(1, Math.min(1800, this.player.scale * 0.28));
      this.beam.scale.set(beamScale, Math.max(1, beamScale * 0.15), beamScale);
    }

    // Capture logic: ONLY capturable at human scale (scale <= 1.5) inside 10 m radius!
    if (!this.finished && distM <= 10.0 && this.player.scale <= 1.5) {
      const myId = this.mp.localId;
      const rec = this.holdScores.get(myId) || { name: this.mp.playerName, sec: 0 };
      rec.name = this.mp.playerName;
      rec.sec += safeDt;
      this.holdScores.set(myId, rec);

      const nowMs = performance.now();
      if (nowMs - this._lastBroadcastMs > 900) {
        this._lastBroadcastMs = nowMs;
        this.mp.sendKothEvent({ type: 'score', slotId: this.slotId, sec: Number(rec.sec.toFixed(1)) });
      }
    }

    // Check instant mathematical early clinch OR natural 10-minute end!
    if (!this.finished) {
      const sorted = [...this.holdScores.entries()].sort((a, b) => b[1].sec - a[1].sec);
      const leader = sorted[0];
      const runnerUpSec = sorted[1]?.[1]?.sec || 0;
      const clinched = leader && leader[1].sec > runnerUpSec + remainingSec + 0.5;

      if (clinched || remainingSec <= 0) {
        this.finished = true;
        if (leader) {
          this.winnerName = leader[1].name;
          if (leader[0] === this.mp.localId) {
            this.mp.sendKothEvent({ type: 'win', slotId: this.slotId, winnerName: this.winnerName });
            this.callbacks.onWinSheckle?.(this.zone.name);
            this.audio?.playQuestComplete?.();
          }
        }
      }
    }

    // HUD ONLY shown when 2+ players online AND within 2 km of the KOTH event!
    const showHud = online >= 2 && distM <= 2000;
    if (this.elHud) {
      this.elHud.classList.toggle('hidden', !showHud);
      if (showHud) {
        const sorted = [...this.holdScores.entries()].sort((a, b) => b[1].sec - a[1].sec);
        const lead = sorted[0]?.[1];
        if (this.elTitle) {
          this.elTitle.textContent = this.finished
            ? `👑 KOTH Won by ${this.winnerName || 'No one'}`
            : `👑 KOTH · ${this.zone.name}`;
        }
        if (this.elTimer) {
          if (this.finished) {
            this.elTimer.textContent = 'ENDED';
          } else {
            const mm = String(Math.floor(remainingSec / 60)).padStart(2, '0');
            const ss = String(remainingSec % 60).padStart(2, '0');
            this.elTimer.textContent = `${mm}:${ss}`;
          }
        }
        if (this.elSub) {
          const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
          const dir = dirs[Math.round(bearingDeg(this.player.latDeg, this.player.lonDeg, this.zone.lat, this.zone.lon) / 45) % 8];
          const holdTxt = lead ? `Leader: ${lead.name} (${Math.round(lead.sec)}s)` : 'Unclaimed (10m human-scale zone)';
          this.elSub.textContent = `${Math.round(distM)}m ${dir} · ${holdTxt}`;
        }
      }
    }
  }
}
