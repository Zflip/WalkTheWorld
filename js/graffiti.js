/**
 * WalkTheWorld — 3D Freehand Spray-Paint Graffiti Engine
 *
 * Lets players freehand spray-paint directly onto ANY 3D surface on Earth (building walls,
 * sidewalks, bridges, monuments, roofs, cars, rocks) using mouse drag or finger touch:
 *   - Exact 3D surface raycasting (`pickFromRay3D`) hugs corners, curved pillars & uneven walls
 *   - Pulls each paint vertex cleanly off the surface toward the camera (+4 cm) for zero Z-fighting
 *   - 8 vibrant spray-can colors, 3 nozzle caps (Fine / Medium / Fat Cap), Aerosol Glow & Solid styles
 *   - Smooth Undo, Clear, IndexedDB local persistence, live stroke-by-stroke MQTT multiplayer sync,
 *     and optional Supabase Free-Tier Cloud persistence!
 */

const Cesium = window.Cesium;

const IDB_NAME = 'wtw_graffiti_db';
const IDB_STORE = 'strokes';

export const GRAFFITI_COLORS = [
  { name: 'Hot Pink', hex: '#ff2e88' },
  { name: 'Neon Cyan', hex: '#00e5ff' },
  { name: 'Acid Lime', hex: '#a3e635' },
  { name: 'Spray Yellow', hex: '#facc15' },
  { name: 'Sunset Orange', hex: '#fb923c' },
  { name: 'Crimson', hex: '#ef4444' },
  { name: 'White', hex: '#ffffff' },
  { name: 'Black', hex: '#111827' },
];

export const GRAFFITI_NOZZLES = [
  { id: 'fine', label: 'Fine', widthPx: 5 },
  { id: 'med', label: 'Med', widthPx: 11 },
  { id: 'fat', label: 'Fat Cap', widthPx: 20 },
];

export class GraffitiManager {
  constructor(viewer, world, audio = null, callbacks = {}) {
    this.viewer = viewer;
    this.world = world;
    this.audio = audio;
    this.callbacks = callbacks;

    this.active = false;          // Graffiti mode toggled on
    this.paintToolActive = true;  // true = drag paints; false = drag looks around while keeping bar open
    this.colorHex = GRAFFITI_COLORS[0].hex;
    this.nozzleIdx = 1;           // Default: Medium nozzle
    this.aerosolGlow = true;      // Soft glowing spray-paint aerosol mist vs solid paint marker

    // Single GPU-batched PolylineCollection for silky-smooth 60 FPS rendering of hundreds of strokes
    this.collection = this.viewer.scene.primitives.add(new Cesium.PolylineCollection());
    this.strokes = new Map();     // id -> { data, lines: Polyline[] }
    this.myStrokeOrder = [];      // Ordered list of local user's stroke IDs for Undo

    // Active live drawing state
    this._drawingPointerId = null;
    this._isRightDragging = false;
    this._lastLookX = 0;
    this._lastLookY = 0;
    this._activeStroke = null;    // { id, color, widthPx, glow, pts: [{lat, lon, h}], cartesians: [], lines: [] }
    this._lastPointCartesian = null;

    this._dbPromise = this._openIndexedDb();
    this._bindCanvasEvents();
    this._hydrateLocalStrokes();
  }

  isActive() {
    return this.active;
  }

  isInterceptingDrag() {
    return this.active && this.paintToolActive;
  }

  toggle() {
    this.setActive(!this.active);
    return this.active;
  }

  setActive(active) {
    const next = Boolean(active);
    if (this.active === next) return;
    this.active = next;
    this.paintToolActive = true;
    this._finishActiveStroke();
    this.audio?.setSpraySound(false);
    if (next) {
      this.audio?.playSprayRattle();
      if (document.pointerLockElement === this.viewer.canvas) {
        document.exitPointerLock?.();
      }
    }
    this.viewer.canvas.style.cursor = next ? 'crosshair' : '';
    this.callbacks.onStateChange?.(this.active);
  }

  setPaintToolActive(paintMode) {
    this.paintToolActive = Boolean(paintMode);
    if (!this.paintToolActive) {
      this._finishActiveStroke();
    }
    this.viewer.canvas.style.cursor = this.active && this.paintToolActive ? 'crosshair' : '';
  }

  setColor(hex) {
    if (!hex) return;
    this.colorHex = hex;
    this.audio?.playSprayRattle();
  }

  setNozzle(idx) {
    this.nozzleIdx = Math.max(0, Math.min(GRAFFITI_NOZZLES.length - 1, idx));
    this.audio?.playToggle(true);
  }

  toggleStyle() {
    this.aerosolGlow = !this.aerosolGlow;
    this.audio?.playToggle(this.aerosolGlow);
    return this.aerosolGlow;
  }

  // ── Canvas Pointer Event Capture (Desktop Mouse & Mobile Touch Freehand Drawing!) ──

  _bindCanvasEvents() {
    const canvas = this.viewer.canvas;

    // Capture phase ensures freehand drawing intercepts before normal drag-to-look!
    canvas.addEventListener('pointerdown', (e) => {
      if (!this.active) return;

      // Desktop Right-Click drag still rotates camera effortlessly while in Graffiti Mode!
      if (e.pointerType === 'mouse' && e.button === 2) {
        this._isRightDragging = true;
        this._lastLookX = e.clientX;
        this._lastLookY = e.clientY;
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      if (!this.paintToolActive) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (this._drawingPointerId !== null) return;

      e.preventDefault();
      e.stopPropagation();
      this._drawingPointerId = e.pointerId;
      try { canvas.setPointerCapture(e.pointerId); } catch {}
      this._startStrokeAtScreen(e.clientX, e.clientY);
    }, { capture: true });

    canvas.addEventListener('pointermove', (e) => {
      if (!this.active) return;

      if (this._isRightDragging) {
        const dx = e.clientX - this._lastLookX;
        const dy = e.clientY - this._lastLookY;
        this._lastLookX = e.clientX;
        this._lastLookY = e.clientY;
        this.callbacks.onLook?.(dx * 0.0036, -dy * 0.0036);
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      if (e.pointerId !== this._drawingPointerId || !this._activeStroke) return;
      e.preventDefault();
      e.stopPropagation();
      this._extendStrokeAtScreen(e.clientX, e.clientY);
    }, { capture: true });

    const endHandler = (e) => {
      if (e.button === 2) {
        this._isRightDragging = false;
      }
      if (e.pointerId === this._drawingPointerId) {
        this._drawingPointerId = null;
        this._finishActiveStroke();
      }
    };

    window.addEventListener('pointerup', endHandler, { capture: true });
    window.addEventListener('pointercancel', endHandler, { capture: true });
    canvas.addEventListener('contextmenu', (e) => {
      if (this.active) e.preventDefault();
    });
  }

  /**
   * Raycast a screen pixel (clientX, clientY) onto any real 3D building wall, sidewalk,
   * bridge, or terrain surface in Google 3D Tiles — pulling it 4.5 cm toward the camera
   * so paint hugs the exact 3D geometry with zero Z-fighting!
   */
  _pick3DSurfaceAtScreen(clientX, clientY) {
    const canvas = this.viewer.canvas;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    if (x < 0 || y < 0 || x > rect.width || y > rect.height) return null;

    const ray = this.viewer.camera.getPickRay(new Cesium.Cartesian2(x, y));
    if (!ray) return null;

    const exclude = this.callbacks.getExcludedObjects ? this.callbacks.getExcludedObjects() : [];
    const hit = this.world.pickFromRay3D(ray.origin, ray.direction, exclude);

    let pos = null;
    if (hit && hit.position && hit.distance > 0.25 && hit.distance < 180) {
      // Pull paint slightly off the 3D surface toward the camera so it never clips into triangles!
      const pullOff = Math.min(0.18, Math.max(0.035, hit.distance * 0.0055));
      pos = new Cesium.Cartesian3(
        hit.position.x - ray.direction.x * pullOff,
        hit.position.y - ray.direction.y * pullOff,
        hit.position.z - ray.direction.z * pullOff
      );
    } else if (this.world.mode === 'demo') {
      // Demo Plaza fallback: project onto ground plane or 3.5 m ahead so drawing works even in Demo Mode
      const dist = 3.5;
      pos = new Cesium.Cartesian3(
        ray.origin.x + ray.direction.x * dist,
        ray.origin.y + ray.direction.y * dist,
        ray.origin.z + ray.direction.z * dist
      );
    }

    if (!pos) return null;
    const carto = Cesium.Cartographic.fromCartesian(pos);
    if (!carto || !Number.isFinite(carto.latitude)) return null;

    return {
      cartesian: pos,
      lat: Number(Cesium.Math.toDegrees(carto.latitude).toFixed(7)),
      lon: Number(Cesium.Math.toDegrees(carto.longitude).toFixed(7)),
      h: Number(carto.height.toFixed(3)),
    };
  }

  _startStrokeAtScreen(clientX, clientY) {
    const pt = this._pick3DSurfaceAtScreen(clientX, clientY);
    if (!pt) return;

    const nozzle = GRAFFITI_NOZZLES[this.nozzleIdx] || GRAFFITI_NOZZLES[1];
    const id = `graf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    // Start with a tiny spray dot (2 closely spaced points) so single taps paint clean dots!
    const nudgePos = new Cesium.Cartesian3(pt.cartesian.x + 0.015, pt.cartesian.y + 0.015, pt.cartesian.z + 0.015);
    const cartesians = [pt.cartesian, nudgePos];
    const lines = this._createPolylineVisual(cartesians, this.colorHex, nozzle.widthPx, this.aerosolGlow);

    this._activeStroke = {
      id,
      color: this.colorHex,
      widthPx: nozzle.widthPx,
      glow: this.aerosolGlow,
      pts: [[pt.lat, pt.lon, pt.h]],
      cartesians,
      lines,
    };
    this._lastPointCartesian = pt.cartesian;
    this.audio?.setSpraySound(true);
  }

  _extendStrokeAtScreen(clientX, clientY) {
    const st = this._activeStroke;
    if (!st || st.pts.length >= 220) return;

    const pt = this._pick3DSurfaceAtScreen(clientX, clientY);
    if (!pt) return;

    const dist = Cesium.Cartesian3.distance(this._lastPointCartesian, pt.cartesian);
    // Reject tiny jitter (< 4 cm) and huge depth-jump spikes (> 4.5 m across sky gap!)
    if (dist < 0.045 || dist > 4.5) return;

    // Replace initial tap-dot placeholder when stroke actually moves
    if (st.pts.length === 1 && st.cartesians.length === 2) {
      st.cartesians[1] = pt.cartesian;
    } else {
      st.cartesians.push(pt.cartesian);
    }
    st.pts.push([pt.lat, pt.lon, pt.h]);
    this._lastPointCartesian = pt.cartesian;

    for (const line of st.lines) {
      line.positions = st.cartesians;
    }
  }

  _finishActiveStroke() {
    this.audio?.setSpraySound(false);
    const st = this._activeStroke;
    this._activeStroke = null;
    this._lastPointCartesian = null;
    if (!st) return;

    const data = {
      id: st.id,
      color: st.color,
      widthPx: st.widthPx,
      glow: st.glow,
      pts: st.pts,
      createdAt: Date.now(),
    };

    this.strokes.set(st.id, { data, lines: st.lines });
    this.myStrokeOrder.push(st.id);

    this._saveLocalStroke(data);
    this.callbacks.onStrokeCreated?.(data);
    this.callbacks.onCountChange?.(this.strokes.size);
  }

  _createPolylineVisual(cartesians, colorHex, widthPx, glow = true) {
    const lines = [];
    const baseCol = Cesium.Color.fromCssColorString(colorHex);

    if (glow) {
      // Realistic soft aerosol overspray mist halo around the paint core!
      const halo = this.collection.add({
        positions: cartesians,
        width: Math.round(widthPx * 1.95),
        material: Cesium.Material.fromType('PolylineGlow', {
          glowPower: 0.38,
          color: baseCol.withAlpha(0.78),
        }),
      });
      lines.push(halo);
    }

    // Crisp opaque spray-paint pigment core
    const core = this.collection.add({
      positions: cartesians,
      width: widthPx,
      material: Cesium.Material.fromType('Color', {
        color: baseCol.withAlpha(0.96),
      }),
    });
    lines.push(core);
    return lines;
  }

  /**
   * Mount a stroke received from IndexedDB, Supabase Cloud, or a live MQTT multiplayer friend!
   */
  mountExternalStroke(data) {
    if (!data || !data.id || this.strokes.has(data.id)) return false;
    if (!Array.isArray(data.pts) || data.pts.length === 0) return false;

    const cartesians = [];
    for (const p of data.pts) {
      if (!Array.isArray(p) || p.length < 3) continue;
      cartesians.push(Cesium.Cartesian3.fromDegrees(p[1], p[0], p[2]));
    }
    if (cartesians.length === 0) return false;
    if (cartesians.length === 1) {
      const c0 = cartesians[0];
      cartesians.push(new Cesium.Cartesian3(c0.x + 0.015, c0.y + 0.015, c0.z + 0.015));
    }

    const color = typeof data.color === 'string' && /^#[0-9a-f]{6}$/i.test(data.color) ? data.color : '#ff2e88';
    const widthPx = Number.isFinite(data.widthPx) ? Math.max(2, Math.min(28, data.widthPx)) : 10;
    const glow = data.glow !== false;

    const lines = this._createPolylineVisual(cartesians, color, widthPx, glow);
    this.strokes.set(data.id, { data, lines });
    this.callbacks.onCountChange?.(this.strokes.size);
    return true;
  }

  async undoLastStroke() {
    const id = this.myStrokeOrder.pop();
    if (!id) return false;
    await this._removeStrokeById(id);
    this.audio?.playToggle(false);
    return true;
  }

  async clearMyStrokes() {
    const ids = [...this.myStrokeOrder];
    this.myStrokeOrder = [];
    for (const id of ids) {
      await this._removeStrokeById(id);
    }
    this.audio?.playToggle(false);
  }

  async _removeStrokeById(id) {
    const entry = this.strokes.get(id);
    if (!entry) return;
    for (const line of entry.lines) {
      try { this.collection.remove(line); } catch {}
    }
    this.strokes.delete(id);
    await this._deleteLocalStroke(id);
    this.callbacks.onCountChange?.(this.strokes.size);
  }

  // ── IndexedDB Local Persistence ──

  _openIndexedDb() {
    return new Promise((resolve) => {
      if (!window.indexedDB) { resolve(null); return; }
      try {
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async _saveLocalStroke(data) {
    const db = await this._dbPromise;
    if (!db) return;
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(data);
    } catch {}
  }

  async _deleteLocalStroke(id) {
    const db = await this._dbPromise;
    if (!db) return;
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(id);
    } catch {}
  }

  async _hydrateLocalStrokes() {
    const db = await this._dbPromise;
    if (!db) return;
    try {
      const records = await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => resolve([]);
      });
      for (const rec of records) {
        if (this.mountExternalStroke(rec)) {
          this.myStrokeOrder.push(rec.id);
        }
      }
    } catch {}
  }
}
