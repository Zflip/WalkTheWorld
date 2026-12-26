/**
 * WalkTheWorld — World Photoscan & 3D Interior Detail Engine + Free-Tier Supabase Cloud Backend
 *
 * Lets explorers scan & add real-world detail (such as the inside of a house, murals, or rooms)
 * directly onto the shared 3D Earth map:
 *   1. Built-In Live Camera Photo-Wall Scanner:
 *      - Captures live camera frames in AR mode (or from any phone photo) and places them as
 *        real 3D world-anchored textured panels right where your camera is pointing!
 *   2. 3D Model Scan Uploader (`.glb` / `.gltf` from Scaniverse, Polycam, Luma AI, KIRI Engine):
 *      - Places full photorealistic 3D room/building scans at your exact GPS + AR-calibrated pose
 *        with live scale, height, distance & heading fine-tuning!
 *   3. Free-Tier Cloud Backend (Supabase Postgres + Storage) + Local IndexedDB + Live Peer Sync:
 *      - When configured with a free Supabase project URL & Anon Key (in config.js or Settings),
 *        every uploaded `.glb` and captured photo-wall saves permanently to Supabase Storage
 *        (`world-scans` bucket) + `world_scans` table so ALL players worldwide see it automatically!
 *      - Also persists locally in IndexedDB and shares live photo scans over MQTT multiplayer
 *        so scanning works immediately even before cloud keys are added!
 */

import { DEFAULT_SUPABASE_URL, DEFAULT_SUPABASE_ANON_KEY, STORAGE_KEYS } from './config.js?v=53';

const Cesium = window.Cesium;

const IDB_NAME = 'wtw_world_scans_db';
const IDB_STORE = 'scans';

export const SUPABASE_SETUP_SQL = `-- Run once in your free Supabase SQL Editor:
create table if not exists public.world_scans (
  id text primary key,
  type text not null,
  title text not null,
  author text default 'Explorer',
  lat double precision not null,
  lon double precision not null,
  height double precision not null,
  heading_deg double precision default 0,
  pitch_deg double precision default 0,
  scale double precision default 1,
  width_m double precision default 2.6,
  height_m double precision default 1.95,
  asset_url text not null,
  created_at timestamptz default now()
);
alter table public.world_scans enable row level security;
create policy "Public read scans" on public.world_scans for select using (true);
create policy "Public insert scans" on public.world_scans for insert with check (true);
-- Also create a public Storage bucket named: world-scans`;

export class WorldScanManager {
  constructor(viewer, world, arCamera, callbacks = {}) {
    this.viewer = viewer;
    this.world = world;
    this.arCamera = arCamera;
    this.callbacks = callbacks;

    this.scans = new Map(); // id -> { meta, primitive, objectUrl }
    this.selectedScanId = null;

    this.supabaseUrl = '';
    this.supabaseAnonKey = '';
    this._loadSupabaseConfig();

    this._dbPromise = this._openIndexedDb();
    this._lastCloudQueryLat = null;
    this._lastCloudQueryLon = null;
    this._lastCloudQueryMs = 0;

    // Load locally saved scans immediately on startup
    this._hydrateLocalScans();
  }

  _loadSupabaseConfig() {
    let savedUrl = '';
    let savedKey = '';
    try {
      savedUrl = (localStorage.getItem(STORAGE_KEYS.SUPABASE_URL) || '').trim();
      savedKey = (localStorage.getItem(STORAGE_KEYS.SUPABASE_ANON_KEY) || '').trim();
    } catch {}
    this.supabaseUrl = (savedUrl || DEFAULT_SUPABASE_URL || '').replace(/\/+$/, '');
    this.supabaseAnonKey = savedKey || DEFAULT_SUPABASE_ANON_KEY || '';
  }

  setSupabaseConfig(url, anonKey) {
    this.supabaseUrl = (url || '').trim().replace(/\/+$/, '');
    this.supabaseAnonKey = (anonKey || '').trim();
    try {
      localStorage.setItem(STORAGE_KEYS.SUPABASE_URL, this.supabaseUrl);
      localStorage.setItem(STORAGE_KEYS.SUPABASE_ANON_KEY, this.supabaseAnonKey);
    } catch {}
    this._lastCloudQueryMs = 0;
    this.callbacks.onChange?.();
  }

  isCloudConfigured() {
    return Boolean(this.supabaseUrl && this.supabaseAnonKey);
  }

  getCloudStatusText() {
    return this.isCloudConfigured()
      ? '🟢 Cloud Sync Active (Supabase Free Tier)'
      : '🟡 Local + Live Peer Mode (Add Free Supabase Keys to Save Globally)';
  }

  // ── IndexedDB Local Persistence (Handles Large .GLB & High-Res Photos!) ──

  _openIndexedDb() {
    return new Promise((resolve) => {
      if (!window.indexedDB) {
        resolve(null);
        return;
      }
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

  async _saveLocalRecord(record) {
    const db = await this._dbPromise;
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(record);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  async _deleteLocalRecord(id) {
    const db = await this._dbPromise;
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(id);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  async _hydrateLocalScans() {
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
        await this._mountScan(rec);
      }
      if (records.length > 0) this.callbacks.onChange?.();
    } catch {}
  }

  // ── Supabase Free-Tier Cloud Backend (Storage + Postgres REST API) ──

  async maybeFetchCloudScansNear(latDeg, lonDeg, force = false) {
    if (!this.isCloudConfigured() || !Number.isFinite(latDeg) || !Number.isFinite(lonDeg)) return;
    const now = Date.now();
    let distKm = Infinity;
    if (this._lastCloudQueryLat !== null && this._lastCloudQueryLon !== null) {
      distKm = Math.hypot(
        (latDeg - this._lastCloudQueryLat) * 111.32,
        (lonDeg - this._lastCloudQueryLon) * 111.32 * Math.cos((latDeg * Math.PI) / 180)
      );
    }
    if (!force && distKm < 1.2 && now - this._lastCloudQueryMs < 90000) return;

    this._lastCloudQueryLat = latDeg;
    this._lastCloudQueryLon = lonDeg;
    this._lastCloudQueryMs = now;

    // Fetch all scans within ~10 km bounding box
    const dLat = 0.09;
    const dLon = 0.09 / Math.max(0.2, Math.cos((latDeg * Math.PI) / 180));
    const url =
      `${this.supabaseUrl}/rest/v1/world_scans` +
      `?select=*` +
      `&lat=gte.${(latDeg - dLat).toFixed(5)}&lat=lte.${(latDeg + dLat).toFixed(5)}` +
      `&lon=gte.${(lonDeg - dLon).toFixed(5)}&lon=lte.${(lonDeg + dLon).toFixed(5)}` +
      `&limit=60`;

    try {
      const res = await fetch(url, {
        headers: {
          apikey: this.supabaseAnonKey,
          Authorization: `Bearer ${this.supabaseAnonKey}`,
        },
      });
      if (!res.ok) return;
      const rows = await res.json();
      if (!Array.isArray(rows)) return;

      let added = 0;
      for (const row of rows) {
        if (!row?.id || this.scans.has(row.id)) continue;
        const meta = {
          id: row.id,
          type: row.type === 'glb' ? 'glb' : 'photo',
          title: row.title || 'World Scan',
          author: row.author || 'Explorer',
          lat: Number(row.lat),
          lon: Number(row.lon),
          height: Number(row.height),
          headingDeg: Number(row.heading_deg) || 0,
          pitchDeg: Number(row.pitch_deg) || 0,
          scale: Number(row.scale) || 1.0,
          widthM: Number(row.width_m) || 2.6,
          heightM: Number(row.height_m) || 1.95,
          assetUrl: row.asset_url,
          syncedToCloud: true,
        };
        await this._mountScan(meta);
        added++;
      }
      if (added > 0) this.callbacks.onChange?.();
    } catch {
      // Offline / transient network error — keep local scans seamlessly
    }
  }

  async _uploadToSupabase(meta, blob, ext) {
    if (!this.isCloudConfigured()) return { ok: false, reason: 'not_configured' };
    try {
      const filePath = `${meta.id}.${ext}`;
      const uploadUrl = `${this.supabaseUrl}/storage/v1/object/world-scans/${filePath}`;
      const upRes = await fetch(uploadUrl, {
        method: 'POST',
        headers: {
          apikey: this.supabaseAnonKey,
          Authorization: `Bearer ${this.supabaseAnonKey}`,
          'Content-Type': ext === 'glb' ? 'model/gltf-binary' : 'image/jpeg',
          'x-upsert': 'true',
        },
        body: blob,
      });
      if (!upRes.ok) {
        return { ok: false, reason: `Storage HTTP ${upRes.status}` };
      }

      const publicUrl = `${this.supabaseUrl}/storage/v1/object/public/world-scans/${filePath}`;
      const row = {
        id: meta.id,
        type: meta.type,
        title: meta.title,
        author: meta.author,
        lat: meta.lat,
        lon: meta.lon,
        height: meta.height,
        heading_deg: meta.headingDeg,
        pitch_deg: meta.pitchDeg,
        scale: meta.scale,
        width_m: meta.widthM,
        height_m: meta.heightM,
        asset_url: publicUrl,
      };

      const dbRes = await fetch(`${this.supabaseUrl}/rest/v1/world_scans`, {
        method: 'POST',
        headers: {
          apikey: this.supabaseAnonKey,
          Authorization: `Bearer ${this.supabaseAnonKey}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates',
        },
        body: JSON.stringify(row),
      });
      if (!dbRes.ok) {
        return { ok: false, reason: `DB HTTP ${dbRes.status}` };
      }

      meta.assetUrl = publicUrl;
      meta.syncedToCloud = true;
      return { ok: true, publicUrl };
    } catch (err) {
      return { ok: false, reason: err?.message || 'Upload failed' };
    }
  }

  // ── Creating Scans (Built-In Camera Photo-Wall + .GLB 3D Scan Upload) ──

  /**
   * Stamp a live phone camera frame (or uploaded photo) directly into the 3D world
   * right in front of the player at their GPS + AR-aligned camera pose!
   */
  async captureCameraPhotoPanel(player, authorName = 'Explorer', customDataUrl = null, title = '') {
    let dataUrl = customDataUrl;
    let aspect = 4 / 3;

    if (!dataUrl) {
      const cap = this.arCamera?.captureFrameDataUrl(720, 0.76);
      if (!cap) {
        return { ok: false, error: 'Turn on AR Camera Mode first (or upload a photo/3D scan below).' };
      }
      dataUrl = cap.dataUrl;
      aspect = cap.aspect;
    }

    const pose = this._computeFrontAnchorPose(player, 2.8);
    const id = `scan_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const widthM = 2.6;
    const heightM = Number((widthM / Math.max(0.5, Math.min(2.2, aspect))).toFixed(2));

    const meta = {
      id,
      type: 'photo',
      title: (title || '').trim() || `Room Wall ${this.scans.size + 1}`,
      author: authorName,
      lat: pose.lat,
      lon: pose.lon,
      height: pose.height,
      headingDeg: pose.headingDeg,
      pitchDeg: pose.pitchDeg,
      scale: 1.0,
      widthM,
      heightM,
      assetUrl: dataUrl,
      syncedToCloud: false,
    };

    await this._mountScan(meta);
    this.selectedScanId = id;

    // Upload to free-tier Supabase backend if connected
    let cloudStatus = 'Saved locally';
    if (this.isCloudConfigured()) {
      const blob = await (await fetch(dataUrl)).blob();
      const res = await this._uploadToSupabase(meta, blob, 'jpg');
      cloudStatus = res.ok ? 'Saved globally to Cloud!' : `Saved locally (${res.reason})`;
    }

    await this._saveLocalRecord(meta);
    this.callbacks.onBroadcastScan?.(meta);
    this.callbacks.onChange?.();
    return { ok: true, meta, cloudStatus };
  }

  /**
   * Place a real 3D room/object scan (`.glb` / `.gltf` exported from Scaniverse, Polycam,
   * Luma AI, or KIRI Engine) right at your GPS + AR-aligned world coordinates!
   */
  async placeGlbScanFile(file, player, authorName = 'Explorer', title = '') {
    if (!file) return { ok: false, error: 'No .glb file selected.' };
    if (file.size > 48 * 1024 * 1024) {
      return { ok: false, error: 'Model exceeds 48 MB free-tier upload limit. Export a lighter GLB (e.g. 5–20 MB).' };
    }

    const pose = this._computeFrontAnchorPose(player, 3.5);
    const id = `glb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const cleanName = (title || file.name.replace(/\.(glb|gltf)$/i, '')).trim().slice(0, 32) || '3D Scan';

    const meta = {
      id,
      type: 'glb',
      title: cleanName,
      author: authorName,
      lat: pose.lat,
      lon: pose.lon,
      height: player.feetHeight, // Sit flush on floor/ground!
      headingDeg: pose.headingDeg,
      pitchDeg: 0,
      scale: 1.0,
      widthM: 3.0,
      heightM: 3.0,
      blob: file,
      assetUrl: '',
      syncedToCloud: false,
    };

    const mounted = await this._mountScan(meta);
    if (!mounted) {
      return { ok: false, error: 'Could not load this 3D file. Make sure it is a valid binary .glb model.' };
    }

    this.selectedScanId = id;

    let cloudStatus = 'Saved locally';
    if (this.isCloudConfigured()) {
      const res = await this._uploadToSupabase(meta, file, 'glb');
      cloudStatus = res.ok ? 'Uploaded globally to Cloud!' : `Saved locally (${res.reason})`;
    }

    await this._saveLocalRecord(meta);
    this.callbacks.onChange?.();
    return { ok: true, meta, cloudStatus };
  }

  /**
   * Mount a live photo scan received from a nearby multiplayer friend!
   */
  async receivePeerScan(meta) {
    if (!meta || !meta.id || this.scans.has(meta.id)) return;
    if (meta.type === 'photo' && typeof meta.assetUrl === 'string') {
      await this._mountScan(meta);
      this.callbacks.onChange?.();
    }
  }

  /**
   * Fine-tune the currently selected scan's alignment (scale, rotate, raise/lower, push/pull)
   * so an interior scan fits like a glove inside the Google 3D house!
   */
  adjustSelectedScan({ dScale = 1.0, dHeadingDeg = 0, dHeightM = 0, dNorthM = 0, dEastM = 0 }) {
    const entry = this.scans.get(this.selectedScanId);
    if (!entry) return null;
    const m = entry.meta;
    m.scale = Cesium.Math.clamp((m.scale || 1.0) * dScale, 0.15, 25.0);
    m.headingDeg = (m.headingDeg + dHeadingDeg + 360) % 360;
    m.height += dHeightM;
    const cosLat = Math.max(0.15, Math.cos((m.lat * Math.PI) / 180));
    m.lat += dNorthM / 111320;
    m.lon += dEastM / (111320 * cosLat);

    this._applyScanTransform(entry);
    this._saveLocalRecord(m);
    if (this.isCloudConfigured() && m.syncedToCloud) {
      this._patchCloudTransform(m);
    }
    this.callbacks.onChange?.();
    return m;
  }

  async _patchCloudTransform(m) {
    try {
      await fetch(`${this.supabaseUrl}/rest/v1/world_scans?id=eq.${encodeURIComponent(m.id)}`, {
        method: 'PATCH',
        headers: {
          apikey: this.supabaseAnonKey,
          Authorization: `Bearer ${this.supabaseAnonKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          lat: m.lat,
          lon: m.lon,
          height: m.height,
          heading_deg: m.headingDeg,
          pitch_deg: m.pitchDeg,
          scale: m.scale,
        }),
      });
    } catch {}
  }

  async deleteScan(id) {
    const entry = this.scans.get(id);
    if (!entry) return;
    if (entry.primitive && !entry.primitive.isDestroyed()) {
      this.viewer.scene.primitives.remove(entry.primitive);
    }
    if (entry.objectUrl) {
      try { URL.revokeObjectURL(entry.objectUrl); } catch {}
    }
    this.scans.delete(id);
    if (this.selectedScanId === id) {
      this.selectedScanId = this.scans.size > 0 ? Array.from(this.scans.keys()).pop() : null;
    }
    await this._deleteLocalRecord(id);
    this.callbacks.onChange?.();
  }

  // ── 3D Cesium Mounting & Transforms ──

  _computeFrontAnchorPose(player, distAheadM = 2.8) {
    const origin = Cesium.Cartesian3.fromRadians(player.lonRad, player.latRad, player.feetHeight + 1.55);
    const up = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(origin, new Cesium.Cartesian3());
    const fwd = Cesium.Cartesian3.clone(player.forwardEcef);
    const dot = Cesium.Cartesian3.dot(fwd, up);
    fwd.x -= up.x * dot; fwd.y -= up.y * dot; fwd.z -= up.z * dot;
    Cesium.Cartesian3.normalize(fwd, fwd);

    const cosP = Math.cos(player.pitchRad);
    const sinP = Math.sin(player.pitchRad);
    const target = new Cesium.Cartesian3(
      origin.x + (fwd.x * cosP + up.x * sinP) * distAheadM,
      origin.y + (fwd.y * cosP + up.y * sinP) * distAheadM,
      origin.z + (fwd.z * cosP + up.z * sinP) * distAheadM
    );
    const carto = Cesium.Cartographic.fromCartesian(target);

    // Heading in degrees (0 = North, 90 = East)
    const north = new Cesium.Cartesian3(-up.x * up.z, -up.y * up.z, 1 - up.z * up.z);
    Cesium.Cartesian3.normalize(north, north);
    const east = Cesium.Cartesian3.cross(north, up, new Cesium.Cartesian3());
    Cesium.Cartesian3.normalize(east, east);
    const headingDeg = ((Cesium.Math.toDegrees(Math.atan2(Cesium.Cartesian3.dot(fwd, east), Cesium.Cartesian3.dot(fwd, north))) % 360) + 360) % 360;

    return {
      lat: Cesium.Math.toDegrees(carto.latitude),
      lon: Cesium.Math.toDegrees(carto.longitude),
      height: carto.height,
      headingDeg,
      pitchDeg: Cesium.Math.toDegrees(player.pitchRad),
    };
  }

  async _mountScan(meta) {
    if (this.scans.has(meta.id)) return true;

    if (meta.type === 'glb') {
      try {
        let srcUrl = meta.assetUrl;
        let objectUrl = null;
        if (meta.blob instanceof Blob) {
          objectUrl = URL.createObjectURL(meta.blob);
          srcUrl = objectUrl;
        }
        if (!srcUrl) return false;

        const modelMatrix = this._buildModelMatrix(meta);
        const model = await Cesium.Model.fromGltfAsync({
          url: srcUrl,
          modelMatrix,
          allowPicking: false,
          shadows: Cesium.ShadowMode.ENABLED,
        });
        this.viewer.scene.primitives.add(model);
        this.scans.set(meta.id, { meta, primitive: model, objectUrl });
        return true;
      } catch (err) {
        console.warn('Failed to load GLB scan:', err);
        return false;
      }
    }

    // Photo-Wall 3D textured quad primitive (instant, razor-sharp, zero external deps!)
    const w = (meta.widthM || 2.6) * 0.5;
    const h = (meta.heightM || 1.95) * 0.5;
    const positions = new Float64Array([
      -w, 0, -h,
       w, 0, -h,
       w, 0,  h,
      -w, 0,  h,
    ]);
    const normals = new Float32Array([
      0, -1, 0,
      0, -1, 0,
      0, -1, 0,
      0, -1, 0,
    ]);
    const sts = new Float32Array([
      0, 0,
      1, 0,
      1, 1,
      0, 1,
    ]);
    const indices = new Uint16Array([0, 1, 2, 0, 2, 3]);

    const geometry = new Cesium.Geometry({
      attributes: {
        position: new Cesium.GeometryAttribute({
          componentDatatype: Cesium.ComponentDatatype.DOUBLE,
          componentsPerAttribute: 3,
          values: positions,
        }),
        normal: new Cesium.GeometryAttribute({
          componentDatatype: Cesium.ComponentDatatype.FLOAT,
          componentsPerAttribute: 3,
          values: normals,
        }),
        st: new Cesium.GeometryAttribute({
          componentDatatype: Cesium.ComponentDatatype.FLOAT,
          componentsPerAttribute: 2,
          values: sts,
        }),
      },
      indices,
      primitiveType: Cesium.PrimitiveType.TRIANGLES,
      boundingSphere: Cesium.BoundingSphere.fromVertices(positions),
    });

    const material = Cesium.Material.fromType('Image', {
      image: meta.assetUrl,
    });

    const primitive = this.viewer.scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({ geometry }),
        appearance: new Cesium.MaterialAppearance({
          material,
          flat: true,
          faceForward: false,
          closed: false,
          translucent: false,
          renderState: {
            depthTest: { enabled: true },
            cull: { enabled: false },
          },
        }),
        modelMatrix: this._buildModelMatrix(meta),
        allowPicking: false,
        asynchronous: false,
        releaseGeometryInstances: true,
      })
    );

    this.scans.set(meta.id, { meta, primitive, objectUrl: null });
    return true;
  }

  _buildModelMatrix(meta) {
    const pos = Cesium.Cartesian3.fromDegrees(meta.lon, meta.lat, meta.height);
    const enu = Cesium.Transforms.eastNorthUpToFixedFrame(pos);
    // Rotate by heading around local Z (+North = 0°, +East = 90° -> CCW yaw = -headingRad)
    const yaw = Cesium.Matrix3.fromRotationZ(-Cesium.Math.toRadians(meta.headingDeg || 0));
    const pitch = Cesium.Matrix3.fromRotationX(Cesium.Math.toRadians(meta.pitchDeg || 0));
    const rot = Cesium.Matrix3.multiply(yaw, pitch, new Cesium.Matrix3());
    const s = meta.scale || 1.0;

    const local = new Cesium.Matrix4(
      rot[0] * s, rot[3] * s, rot[6] * s, 0,
      rot[1] * s, rot[4] * s, rot[7] * s, 0,
      rot[2] * s, rot[5] * s, rot[8] * s, 0,
      0, 0, 0, 1
    );
    return Cesium.Matrix4.multiply(enu, local, new Cesium.Matrix4());
  }

  _applyScanTransform(entry) {
    if (!entry?.primitive) return;
    entry.primitive.modelMatrix = this._buildModelMatrix(entry.meta);
  }

  getScansList() {
    return Array.from(this.scans.values()).map((e) => e.meta);
  }
}
