/**
 * WalkTheWorld V2 — Real-World Maps POI Quest System
 *
 * Connected directly to WorldMapDataEngine (OpenFreeMap live Planet POIs):
 *   - Discovers real cafes, parks, restaurants, landmarks & shops around your actual location!
 *   - Lets you launch instant real-world exploration quests (e.g. "☕ Visit Nearest Cafe")
 *   - Renders a glowing 3D beacon beam, pulsing ground capture ring & floating diamond crystal
 *     anchored directly at the real-world building/park coordinates!
 *   - Awards Sheckles (+1 🪙) on arrival and tracks completed real-world quests!
 */

import * as THREE from 'three';
import { STORAGE_KEYS } from './config.js';
import { bearingDeg, haversineMeters } from './geo.js';

export class QuestSystem {
  constructor(engine, mapData, audio = null, callbacks = {}) {
    this.engine = engine;
    this.mapData = mapData;
    this.audio = audio;
    this.callbacks = callbacks;

    this.activeQuest = null; // { id, name, icon, label, category, lat, lon, distM }
    this.sheckles = this._loadInt(STORAGE_KEYS.SHECKLES, 0);
    this.questsDone = this._loadInt(STORAGE_KEYS.QUESTS_DONE, 0);
    this._completedIds = new Set();
    this._pulse = 0;

    // 3D Glowing Sky Beacon + Ground Ring + Floating Crystal!
    this.beaconGroup = new THREE.Group();
    this.beaconGroup.visible = false;

    const beamGeo = new THREE.CylinderGeometry(0.35, 1.15, 220, 16, 1, true);
    beamGeo.translate(0, 110, 0);
    this.beamMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.beamMesh = new THREE.Mesh(beamGeo, this.beamMat);
    this.beaconGroup.add(this.beamMesh);

    const ringGeo = new THREE.RingGeometry(4.2, 5.2, 36);
    ringGeo.rotateX(-Math.PI / 2);
    this.ringMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.ringMesh = new THREE.Mesh(ringGeo, this.ringMat);
    this.ringMesh.position.y = 0.25;
    this.beaconGroup.add(this.ringMesh);

    this.crystalMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(1.1, 0),
      new THREE.MeshStandardMaterial({
        color: 0xfacc15,
        emissive: 0xd97706,
        emissiveIntensity: 0.75,
        roughness: 0.2,
        metalness: 0.5,
      })
    );
    this.crystalMesh.position.y = 8.5;
    this.beaconGroup.add(this.crystalMesh);

    this.engine.scene.add(this.beaconGroup);
    this._localPosScratch = new THREE.Vector3();
  }

  _loadInt(key, fallback) {
    try {
      const v = parseInt(localStorage.getItem(key), 10);
      return Number.isFinite(v) ? v : fallback;
    } catch {
      return fallback;
    }
  }

  _saveStats() {
    try {
      localStorage.setItem(STORAGE_KEYS.SHECKLES, String(this.sheckles));
      localStorage.setItem(STORAGE_KEYS.QUESTS_DONE, String(this.questsDone));
    } catch {}
  }

  /**
   * Start a real-world quest to visit the nearest POI of a given category ('cafe', 'park', 'restaurant', 'landmark', or any).
   */
  startNearestQuest(playerLat, playerLon, category = null) {
    const candidates = this.mapData.getNearbyPOIs(playerLat, playerLon, category, 3800)
      .filter((p) => !this._completedIds.has(p.id) && p.distM >= 18);

    const target = candidates[0] || this.mapData.findNearestPOI(playerLat, playerLon, category, 12);
    if (!target) {
      this.callbacks.onFeedback?.(
        category
          ? `🗺️ No nearby ${category} found in this area — try Any Place or explore a town!`
          : '🗺️ Still streaming nearby map places — try again in a second!'
      );
      return null;
    }
    return this.setQuestTarget(target, playerLat, playerLon);
  }

  setQuestTarget(poi, playerLat, playerLon) {
    if (!poi) return null;
    this.activeQuest = {
      ...poi,
      distM: haversineMeters(playerLat, playerLon, poi.lat, poi.lon),
      bearingDeg: bearingDeg(playerLat, playerLon, poi.lat, poi.lon),
    };
    this.beaconGroup.visible = true;
    this.audio?.playToggle(true);
    this.callbacks.onQuestChange?.(this.activeQuest);
    this.callbacks.onFeedback?.(
      `🎯 Quest Started: Visit ${poi.icon} ${poi.name} (${Math.round(this.activeQuest.distM)} m away)!`
    );
    return this.activeQuest;
  }

  clearQuest() {
    this.activeQuest = null;
    this.beaconGroup.visible = false;
    this.callbacks.onQuestChange?.(null);
  }

  update(dt, playerLat, playerLon, playerAltM, playerScale = 1.0) {
    if (!this.activeQuest) {
      this.beaconGroup.visible = false;
      return;
    }

    this._pulse += Math.min(dt, 0.05) * 3.0;
    const distM = haversineMeters(playerLat, playerLon, this.activeQuest.lat, this.activeQuest.lon);
    this.activeQuest.distM = distM;
    this.activeQuest.bearingDeg = bearingDeg(playerLat, playerLon, this.activeQuest.lat, this.activeQuest.lon);

    // Position 3D Quest Beacon at the real-world target POI!
    this.engine.geodeticToLocal(
      this.activeQuest.lat,
      this.activeQuest.lon,
      playerAltM,
      this._localPosScratch
    );
    // Keep ring & beacon cleanly snapped near ground height if nearby
    if (distM < 220) {
      const gY = this.engine.pickGroundLocalY(this._localPosScratch.x, this._localPosScratch.z, this._localPosScratch.y + 80, 180);
      if (Number.isFinite(gY)) this._localPosScratch.y = gY;
    }

    this.beaconGroup.visible = true;
    this.beaconGroup.position.copy(this._localPosScratch);
    const beaconScale = Math.max(1.0, Math.min(80, playerScale * 0.9));
    this.beaconGroup.scale.setScalar(beaconScale);
    this.crystalMesh.rotation.y = this._pulse * 0.9;
    this.crystalMesh.position.y = 7.5 + Math.sin(this._pulse * 1.4) * 1.0;
    const rScale = 1.0 + Math.sin(this._pulse * 2.0) * 0.12;
    this.ringMesh.scale.set(rScale, rScale, 1);

    // Complete quest on arrival (within 22 m at human scale, or proportionally scaled)
    const arriveRadius = Math.max(22, playerScale * 8);
    if (distM <= arriveRadius) {
      const done = this.activeQuest;
      this._completedIds.add(done.id);
      this.sheckles += 1;
      this.questsDone += 1;
      this._saveStats();
      this.activeQuest = null;
      this.beaconGroup.visible = false;
      this.audio?.playQuestComplete?.();
      this.callbacks.onQuestComplete?.(done, this.sheckles);
      this.callbacks.onQuestChange?.(null);
    }
  }
}
