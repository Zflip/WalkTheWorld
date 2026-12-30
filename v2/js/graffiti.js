/**
 * WalkTheWorld V2 — 3D Freehand Surface Graffiti System
 *
 *   - Paint freehand neon/matte 3D spray strokes directly onto ANY wall, street, bridge or roof!
 *   - Snaps cleanly to real 3D geometry normals (+0.025 m offset so zero Z-fighting!)
 *   - Color palette + brush width selector + Clear button + real-time Multiplayer stroke sync!
 */

import * as THREE from 'three';

export const GRAFFITI_COLORS = [
  '#ec4899', '#38bdf8', '#22c55e', '#facc15', '#f97316', '#a855f7', '#ef4444', '#ffffff', '#0f172a',
];

export class GraffitiSystemV2 {
  constructor(engine, mp, audio = null, callbacks = {}) {
    this.engine = engine;
    this.mp = mp;
    this.audio = audio;
    this.callbacks = callbacks;

    this.active = false;
    this.isSpraying = false;
    this.color = GRAFFITI_COLORS[0];
    this.brushRadius = 0.14;
    this._currentStroke = null;
    this._lastPt = null;
    this._strokes = [];

    this.group = new THREE.Group();
    this.engine.scene.add(this.group);

    this._rayOrigin = new THREE.Vector3();
    this._rayDir = new THREE.Vector3();
    this._geoCache = new THREE.SphereGeometry(1, 7, 6);

    this.elHud = document.getElementById('graffitiHud');
    this._bindUi();
  }

  _bindUi() {
    const swatches = document.getElementById('graffitiSwatches');
    if (swatches) {
      swatches.innerHTML = '';
      for (const hex of GRAFFITI_COLORS) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'color-swatch' + (hex === this.color ? ' active' : '');
        b.style.background = hex;
        b.addEventListener('click', () => {
          this.color = hex;
          for (const el of swatches.children) el.classList.remove('active');
          b.classList.add('active');
        });
        swatches.appendChild(b);
      }
    }
    document.getElementById('btnExitGraffiti')?.addEventListener('click', () => this.setActive(false));
    document.getElementById('btnClearGraffiti')?.addEventListener('click', () => this.clearAll());
  }

  setActive(on) {
    this.active = Boolean(on);
    this.isSpraying = false;
    this._lastPt = null;
    this.elHud?.classList.toggle('hidden', !this.active);
    this.callbacks.onStateChange?.(this.active);
  }

  clearAll() {
    for (const s of this._strokes) {
      this.group.remove(s.group);
    }
    this._strokes.length = 0;
  }

  handleRemoteStroke(data) {
    if (!data || !Array.isArray(data.pts) || data.pts.length === 0) return;
    const mat = new THREE.MeshBasicMaterial({ color: data.color || '#ec4899' });
    const g = new THREE.Group();
    const r = Math.max(0.06, Math.min(0.45, Number(data.r) || 0.14));
    for (const p of data.pts) {
      const local = this.engine.geodeticToLocal(p[0], p[1], p[2], new THREE.Vector3());
      const dot = new THREE.Mesh(this._geoCache, mat);
      dot.position.copy(local);
      dot.scale.setScalar(r);
      g.add(dot);
    }
    this.group.add(g);
    this._strokes.push({ group: g });
  }

  setSpraying(down) {
    if (!this.active) {
      this.isSpraying = false;
      return;
    }
    if (down && !this.isSpraying) {
      this.isSpraying = true;
      this._lastPt = null;
      this._currentStroke = { color: this.color, r: this.brushRadius, pts: [] };
    } else if (!down && this.isSpraying) {
      this.isSpraying = false;
      if (this._currentStroke && this._currentStroke.pts.length > 0) {
        this.mp?.sendGraffitiStroke(this._currentStroke);
      }
      this._currentStroke = null;
      this._lastPt = null;
    }
  }

  update() {
    if (!this.active || !this.isSpraying) return;
    this.engine.camera.getWorldPosition(this._rayOrigin);
    this.engine.camera.getWorldDirection(this._rayDir);
    const hit = this.engine.pickRay3D(this._rayOrigin, this._rayDir, 18);
    if (!hit) return;

    const normal = hit.face?.normal
      ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize()
      : this._rayDir.clone().negate();
    const pt = hit.point.clone().addScaledVector(normal, 0.025);

    if (this._lastPt && this._lastPt.distanceTo(pt) < this.brushRadius * 0.65) return;
    this._lastPt = pt;

    const mat = new THREE.MeshBasicMaterial({ color: this.color });
    const dot = new THREE.Mesh(this._geoCache, mat);
    dot.position.copy(pt);
    dot.scale.setScalar(this.brushRadius);
    const wrap = new THREE.Group();
    wrap.add(dot);
    this.group.add(wrap);
    this._strokes.push({ group: wrap });

    if (this._currentStroke && this._currentStroke.pts.length < 160) {
      const geo = this.engine.localToGeodetic(pt.x, pt.y, pt.z);
      this._currentStroke.pts.push([
        Number(geo.latDeg.toFixed(6)),
        Number(geo.lonDeg.toFixed(6)),
        Number(geo.height.toFixed(2)),
      ]);
    }
  }
}
