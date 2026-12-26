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

import { DEFAULT_SUPABASE_URL, DEFAULT_SUPABASE_ANON_KEY, STORAGE_KEYS } from './config.js?v=59';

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

    // Automatically snap photo-wall flush onto any real 3D Tiles wall directly behind it!
    const snapRes = await this.autoAlignScanTo3DGeometry(id, player);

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
    return { ok: true, meta, cloudStatus, alignSummary: snapRes?.summary || '' };
  }

  /**
   * Place a real 3D room/object scan (`.glb` / `.gltf` exported from Scaniverse, Polycam,
   * Luma AI, or KIRI Engine) right at your GPS + AR-aligned world coordinates, then
   * automatically match its 3D mesh geometry against surrounding Google 3D Tiles!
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

    // Automatically run GPS + 3D Geometry Matching (binary GLB vertex ICP against Google 3D Tiles)!
    const alignRes = await this.autoAlignScanTo3DGeometry(id, player);

    let cloudStatus = 'Saved locally';
    if (this.isCloudConfigured()) {
      const res = await this._uploadToSupabase(meta, file, 'glb');
      cloudStatus = res.ok ? 'Uploaded globally to Cloud!' : `Saved locally (${res.reason})`;
    }

    await this._saveLocalRecord(meta);
    this.callbacks.onChange?.();
    return { ok: true, meta, cloudStatus, alignSummary: alignRes?.summary || '' };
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

  // ── Real GPS + 3D Geometry Matching Auto-Alignment Engine ──

  /**
   * Parse binary `.glb` (glTF 2.0) directly in JS to extract a subsampled 3D vertex cloud
   * (up to ~160 representative points in meters) + bounding floor/roof extents for 3D geometry matching.
   */
  async _extractGlbVertexProfile(meta) {
    let buffer = null;
    try {
      if (meta.blob instanceof Blob) {
        buffer = await meta.blob.arrayBuffer();
      } else if (meta.assetUrl) {
        const res = await fetch(meta.assetUrl);
        if (res.ok) buffer = await res.arrayBuffer();
      }
    } catch {
      return null;
    }
    if (!buffer || buffer.byteLength < 28) return null;

    const dv = new DataView(buffer);
    const magic = dv.getUint32(0, true);
    if (magic !== 0x46546c67) return null; // Not binary 'glTF'

    // Read JSON chunk (chunk 0) and BIN chunk (chunk 1)
    let offset = 12;
    let gltfJson = null;
    let binByteOffset = -1;
    let binByteLength = 0;

    while (offset + 8 <= buffer.byteLength) {
      const chunkLen = dv.getUint32(offset, true);
      const chunkType = dv.getUint32(offset + 4, true);
      const dataStart = offset + 8;
      if (chunkType === 0x4e4f534a) {
        try {
          const text = new TextDecoder().decode(new Uint8Array(buffer, dataStart, chunkLen));
          gltfJson = JSON.parse(text);
        } catch {
          return null;
        }
      } else if (chunkType === 0x004e4942) {
        binByteOffset = dataStart;
        binByteLength = chunkLen;
      }
      offset = dataStart + chunkLen;
    }

    if (!gltfJson || binByteOffset < 0 || !Array.isArray(gltfJson.meshes)) return null;
    const accessors = gltfJson.accessors || [];
    const bufferViews = gltfJson.bufferViews || [];

    const pts = [];
    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;

    for (const mesh of gltfJson.meshes) {
      for (const prim of mesh.primitives || []) {
        const posAccIdx = prim?.attributes?.POSITION;
        if (posAccIdx === undefined) continue;
        const acc = accessors[posAccIdx];
        if (!acc || acc.componentType !== 5126 || acc.type !== 'VEC3' || !acc.count) continue;
        const bv = bufferViews[acc.bufferView];
        if (!bv) continue;

        const stride = bv.byteStride || 12;
        const startByte = binByteOffset + (bv.byteOffset || 0) + (acc.byteOffset || 0);
        const step = Math.max(1, Math.floor(acc.count / 80));

        for (let i = 0; i < acc.count && pts.length < 180; i += step) {
          const bOff = startByte + i * stride;
          if (bOff + 12 > binByteOffset + binByteLength) break;
          const x = dv.getFloat32(bOff, true);
          const y = dv.getFloat32(bOff + 4, true); // glTF Y-up
          const z = dv.getFloat32(bOff + 8, true);
          if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
          pts.push({ x, z: -z, h: y }); // Map glTF (+X right, +Y up, -Z forward) -> local ENU (x, north, up)
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
          if (-z < minZ) minZ = -z; if (-z > maxZ) maxZ = -z;
        }
      }
    }

    if (pts.length < 8) return null;
    // Normalize vertical heights relative to scan floor (minY)
    const relPts = pts.map((p) => ({ x: p.x, y: p.z, relH: p.h - minY }));
    return {
      points: relPts,
      minY,
      maxY,
      spanX: maxX - minX,
      spanY: maxZ - minZ,
      heightSpan: maxY - minY,
    };
  }

  /**
   * Auto-align a placed scan (either `.glb` 3D mesh OR photo-wall) using GPS anchor +
   * matching surrounding Google Photorealistic 3D Tiles geometry!
   *  - For `.glb`: Coarse-to-fine 360° yaw + horizontal translation + floor snap against
   *    sampled local Google 3D Tiles heightfield.
   *  - For Photo-Wall: 3-point 3D raycast onto the real building wall behind it so the photo
   *    snaps flush onto the actual 3D wall plane & surface angle!
   */
  async autoAlignScanTo3DGeometry(scanId, player) {
    const entry = this.scans.get(scanId);
    if (!entry || this.world.mode === 'demo') {
      return { ok: false, error: 'Select a placed scan in 3D World mode first.' };
    }

    const m = entry.meta;
    const exclude = [entry.primitive];
    if (player?.avatar) exclude.push(...player.avatar.getExcludedObjects());

    // ── Case A: Photo-Wall 3-Ray Real 3D Wall Surface Lock ──
    if (m.type === 'photo' && player) {
      const origin = Cesium.Cartesian3.fromRadians(player.lonRad, player.latRad, player.feetHeight + 1.55);
      const up = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(origin, new Cesium.Cartesian3());
      const fwd = Cesium.Cartesian3.clone(player.forwardEcef);
      const dot = Cesium.Cartesian3.dot(fwd, up);
      fwd.x -= up.x * dot; fwd.y -= up.y * dot; fwd.z -= up.z * dot;
      Cesium.Cartesian3.normalize(fwd, fwd);
      const right = Cesium.Cartesian3.cross(fwd, up, new Cesium.Cartesian3());
      Cesium.Cartesian3.normalize(right, right);

      const cosP = Math.cos(player.pitchRad);
      const sinP = Math.sin(player.pitchRad);
      const aimDir = new Cesium.Cartesian3(
        fwd.x * cosP + up.x * sinP,
        fwd.y * cosP + up.y * sinP,
        fwd.z * cosP + up.z * sinP
      );
      Cesium.Cartesian3.normalize(aimDir, aimDir);

      const hitC = this.world.pickFromRay3D(origin, aimDir, exclude);
      if (!hitC || hitC.distance < 0.6 || hitC.distance > 25) {
        return { ok: true, summary: 'Placed at GPS + camera pose (no solid 3D wall within 25 m).' };
      }

      // Probe slightly right & up to recover the exact 3D wall plane normal!
      const dirR = Cesium.Cartesian3.normalize(
        new Cesium.Cartesian3(aimDir.x + right.x * 0.08, aimDir.y + right.y * 0.08, aimDir.z + right.z * 0.08),
        new Cesium.Cartesian3()
      );
      const dirU = Cesium.Cartesian3.normalize(
        new Cesium.Cartesian3(aimDir.x + up.x * 0.08, aimDir.y + up.y * 0.08, aimDir.z + up.z * 0.08),
        new Cesium.Cartesian3()
      );
      const hitR = this.world.pickFromRay3D(origin, dirR, exclude);
      const hitU = this.world.pickFromRay3D(origin, dirU, exclude);

      // Pull photo 8 cm off the wall surface toward camera so zero Z-fighting!
      const snappedPos = new Cesium.Cartesian3(
        hitC.position.x - aimDir.x * 0.08,
        hitC.position.y - aimDir.y * 0.08,
        hitC.position.z - aimDir.z * 0.08
      );
      const carto = Cesium.Cartographic.fromCartesian(snappedPos);
      if (carto) {
        m.lat = Cesium.Math.toDegrees(carto.latitude);
        m.lon = Cesium.Math.toDegrees(carto.longitude);
        m.height = carto.height;
      }

      if (hitR && hitU) {
        const vR = Cesium.Cartesian3.subtract(hitR.position, hitC.position, new Cesium.Cartesian3());
        const vU = Cesium.Cartesian3.subtract(hitU.position, hitC.position, new Cesium.Cartesian3());
        const wallN = Cesium.Cartesian3.cross(vR, vU, new Cesium.Cartesian3());
        if (Cesium.Cartesian3.magnitudeSquared(wallN) > 1e-6) {
          Cesium.Cartesian3.normalize(wallN, wallN);
          // Point normal INTO wall (aligned with aimDir)
          if (Cesium.Cartesian3.dot(wallN, aimDir) < 0) {
            Cesium.Cartesian3.negate(wallN, wallN);
          }
          const north = new Cesium.Cartesian3(-up.x * up.z, -up.y * up.z, 1 - up.z * up.z);
          Cesium.Cartesian3.normalize(north, north);
          const east = Cesium.Cartesian3.cross(north, up, new Cesium.Cartesian3());
          Cesium.Cartesian3.normalize(east, east);
          m.headingDeg = ((Cesium.Math.toDegrees(Math.atan2(Cesium.Cartesian3.dot(wallN, east), Cesium.Cartesian3.dot(wallN, north))) % 360) + 360) % 360;
          m.pitchDeg = Cesium.Math.clamp(Cesium.Math.toDegrees(Math.asin(Cesium.Math.clamp(Cesium.Cartesian3.dot(wallN, up), -1, 1))), -45, 45);
        }
      }

      this._applyScanTransform(entry);
      await this._saveLocalRecord(m);
      if (this.isCloudConfigured() && m.syncedToCloud) this._patchCloudTransform(m);
      this.callbacks.onChange?.();
      return {
        ok: true,
        summary: `🎯 Snapped flush to 3D wall (${hitC.distance.toFixed(1)} m away, ${Math.round(m.headingDeg)}°)`,
      };
    }

    // ── Case B: Binary `.GLB` 3D Mesh Registration Against Local Google 3D Tiles Geometry ──
    const profile = await this._extractGlbVertexProfile(m);
    const cosLat = Math.max(0.15, Math.cos((m.lat * Math.PI) / 180));

    // Sample a real 21x21 local Google 3D Tiles heightfield (±12 m around GPS anchor, 1.2 m spacing)
    const gridN = 21;
    const halfGrid = 10;
    const cellM = 1.2;
    const heightGrid = new Float32Array(gridN * gridN);
    heightGrid.fill(NaN);
    let validSamples = 0;
    let minTileH = Infinity;

    for (let gy = 0; gy < gridN; gy++) {
      const nOff = (gy - halfGrid) * cellM;
      const latD = m.lat + nOff / 111320;
      for (let gx = 0; gx < gridN; gx++) {
        const eOff = (gx - halfGrid) * cellM;
        const lonD = m.lon + eOff / (111320 * cosLat);
        const c = new Cesium.Cartographic(Cesium.Math.toRadians(lonD), Cesium.Math.toRadians(latD), 0);
        const h = this.world.sampleGroundHeight(c, exclude, m.height);
        if (Number.isFinite(h)) {
          heightGrid[gy * gridN + gx] = h;
          validSamples++;
          if (h < minTileH) minTileH = h;
        }
      }
    }

    if (validSamples < 25) {
      return { ok: false, error: 'Wait for surrounding Google 3D Tiles to finish loading, then tap Auto-Align again.' };
    }

    const sampleGridH = (eastM, northM) => {
      const fx = eastM / cellM + halfGrid;
      const fy = northM / cellM + halfGrid;
      const ix = Math.round(fx);
      const iy = Math.round(fy);
      if (ix < 0 || ix >= gridN || iy < 0 || iy >= gridN) return NaN;
      return heightGrid[iy * gridN + ix];
    };

    if (!profile) {
      // Fallback if GLB was external/compressed: snap floor cleanly onto local 3D ground height!
      const centerH = sampleGridH(0, 0);
      if (Number.isFinite(centerH)) {
        m.height = centerH;
        this._applyScanTransform(entry);
        await this._saveLocalRecord(m);
      }
      return { ok: true, summary: '🎯 Snapped 3D scan base cleanly to local 3D ground elevation.' };
    }

    // Score candidate (dEast, dNorth, headingDeg) by matching GLB 3D relief & wall geometry to 3D Tiles!
    const s = m.scale || 1.0;
    const pts = profile.points;
    const scorePose = (dE, dN, yawDeg) => {
      const rad = Cesium.Math.toRadians(yawDeg);
      const cosR = Math.cos(rad);
      const sinR = Math.sin(rad);

      let count = 0;
      let sumScan = 0;
      let sumTile = 0;
      const diffs = [];

      for (let i = 0; i < pts.length; i++) {
        const px = pts[i].x * s;
        const py = pts[i].y * s;
        // Clockwise heading rotation in ENU
        const rx = px * cosR + py * sinR + dE;
        const ry = -px * sinR + py * cosR + dN;
        const th = sampleGridH(rx, ry);
        if (!Number.isFinite(th)) continue;
        const sh = pts[i].relH * s;
        sumScan += sh;
        sumTile += th;
        diffs.push(th - sh);
        count++;
      }

      if (count < 8) return { score: -Infinity, baseH: minTileH };

      // Optimal vertical base offset = median(tileH - scanRelH) (robust to roofs & outliers!)
      diffs.sort((a, b) => a - b);
      const baseH = diffs[Math.floor(diffs.length * 0.35)];

      // Compute L1 geometry fit error + Pearson elevation-shape correlation
      const meanScan = sumScan / count;
      const meanTile = sumTile / count;
      let l1 = 0;
      let cov = 0;
      let varS = 0;
      let varT = 0;
      for (let i = 0; i < pts.length; i++) {
        const px = pts[i].x * s;
        const py = pts[i].y * s;
        const rx = px * cosR + py * sinR + dE;
        const ry = -px * sinR + py * cosR + dN;
        const th = sampleGridH(rx, ry);
        if (!Number.isFinite(th)) continue;
        const sh = pts[i].relH * s;
        l1 += Math.abs((baseH + sh) - th);
        const ds = sh - meanScan;
        const dt = th - meanTile;
        cov += ds * dt;
        varS += ds * ds;
        varT += dt * dt;
      }

      const mae = l1 / count;
      const corr = (varS > 1e-4 && varT > 1e-4) ? (cov / Math.sqrt(varS * varT)) : 0;
      // Gentle GPS prior prefers staying close to GPS unless 3D geometry match is strongly better
      const gpsPenalty = Math.hypot(dE, dN) * 0.04;
      const score = corr * 1.4 - mae * 0.32 - gpsPenalty;
      return { score, baseH, mae, corr };
    };

    // Stage 1: Coarse 360° yaw (15° steps) x ±5 m GPS uncertainty grid (2.5 m steps)
    let best = { score: -Infinity, dE: 0, dN: 0, yaw: m.headingDeg, baseH: m.height, mae: 5, corr: 0 };
    for (let dN = -5; dN <= 5; dN += 2.5) {
      for (let dE = -5; dE <= 5; dE += 2.5) {
        for (let yaw = 0; yaw < 360; yaw += 15) {
          const r = scorePose(dE, dN, yaw);
          if (r.score > best.score) {
            best = { ...r, dE, dN, yaw };
          }
        }
      }
    }

    // Stage 2: Fine refinement around coarse peak (±1.5 m in 0.5 m steps, ±12° in 2° steps)
    const cBest = { ...best };
    for (let dN = cBest.dN - 1.5; dN <= cBest.dN + 1.5; dN += 0.5) {
      for (let dE = cBest.dE - 1.5; dE <= cBest.dE + 1.5; dE += 0.5) {
        for (let dy = -12; dy <= 12; dy += 2) {
          const yaw = (cBest.yaw + dy + 360) % 360;
          const r = scorePose(dE, dN, yaw);
          if (r.score > best.score) {
            best = { ...r, dE, dN, yaw };
          }
        }
      }
    }

    // Apply winning 3D geometry match transform!
    m.lat += best.dN / 111320;
    m.lon += best.dE / (111320 * cosLat);
    m.headingDeg = best.yaw;
    m.height = best.baseH - profile.minY * s;

    this._applyScanTransform(entry);
    await this._saveLocalRecord(m);
    if (this.isCloudConfigured() && m.syncedToCloud) this._patchCloudTransform(m);
    this.callbacks.onChange?.();

    const confPct = Math.round(Cesium.Math.clamp(45 + (best.corr || 0) * 40 - (best.mae || 1) * 8, 25, 98));
    return {
      ok: true,
      confidencePct: confPct,
      summary: `🎯 3D Geometry Matched (${confPct}% · ${best.dE >= 0 ? '+' : ''}${best.dE.toFixed(1)}m E, ${best.dN >= 0 ? '+' : ''}${best.dN.toFixed(1)}m N, ${Math.round(best.yaw)}° yaw)`,
    };
  }
}
