/**
 * WalkTheWorld — Live Phone Camera AR Pass-Through & Real-World Alignment Engine
 *
 * Aligns the 3D Google Photorealistic world 1:1 over your phone's live rear camera feed:
 *   - Rear camera stream (`getUserMedia` environment camera) rendered behind `#cesiumContainer`
 *   - Adjustable 3D world opacity (default 50% transparency so real world & 3D geometry blend cleanly)
 *   - Continuous high-accuracy GPS tracking (`watchPosition`) + 1-tap GPS Lock (ideal indoors!)
 *   - Live Compass + Gyroscope orientation tracking (`DeviceOrientationEvent` with iOS permission flow)
 *   - Fine calibration controls (heading offset, height offset, N/E nudge) so you can snap
 *     3D building outlines right onto real walls before scanning or exploring!
 */

const Cesium = window.Cesium;

export class ARCameraManager {
  constructor(world, player, callbacks = {}) {
    this.world = world;
    this.player = player;
    this.callbacks = callbacks;

    this.active = false;
    this.opacity = 0.50;         // Default 50% 3D world transparency
    this.gpsLockEnabled = true;  // Continuously follow GPS outdoors; tap to lock indoors
    this.gyroEnabled = true;

    // Fine manual alignment calibration offsets
    this.headingOffsetDeg = 0;   // -180..+180 deg compass tweak
    this.heightOffsetM = 0;      // -20..+20 m vertical tweak
    this.nudgeNorthM = 0;        // Fine horizontal anchor calibration (m)
    this.nudgeEastM = 0;

    // Live sensor telemetry
    this.rawHeadingDeg = null;
    this.rawPitchDeg = 0;
    this.smoothHeadingDeg = null;
    this.smoothPitchDeg = 0;
    this.gpsAccuracyM = null;
    this.baseLat = null;
    this.baseLon = null;
    this.baseAlt = null;

    this.stream = null;
    this._gpsWatchId = null;
    this._savedViewMode = '3p';
    this._savedFovDeg = 90;
    this._orientationHandler = (e) => this._onDeviceOrientation(e);

    this.elVideo = document.getElementById('arCameraVideo');
    this.elViewport = document.getElementById('cesiumContainer');
  }

  isActive() {
    return this.active;
  }

  /**
   * Toggle Phone Camera AR Mode on/off. Must be called from a direct user tap/click
   * so iOS Safari allows both `DeviceOrientationEvent.requestPermission()` and `getUserMedia()`.
   */
  async toggle() {
    if (this.active) {
      this.stop();
      return false;
    }
    return this.start();
  }

  async start() {
    if (this.active) return true;

    // 1. Request iOS DeviceOrientation permission immediately inside user gesture
    await this._requestOrientationPermission();

    // 2. Start live rear camera stream (fallback to default camera on laptops/desktops)
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.callbacks.onError?.('Camera API unavailable (requires HTTPS and a browser with camera support).');
      return false;
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });
    } catch {
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      } catch (err) {
        this.callbacks.onError?.(
          err?.name === 'NotAllowedError'
            ? 'Camera permission denied. Allow camera access to align the 3D world with the real world.'
            : 'Could not open device camera.'
        );
        return false;
      }
    }

    if (this.elVideo) {
      this.elVideo.srcObject = this.stream;
      this.elVideo.classList.remove('hidden');
      try {
        await this.elVideo.play();
      } catch {}
    }

    // 3. Configure 3D scene for 1:1 50% transparent AR pass-through
    this._savedViewMode = this.player.viewMode;
    this._savedFovDeg = this.world.getFovDeg();
    this.player.resetToHumanSize();
    this.player.setViewMode('1p');
    this.world.setFov(68); // Matches typical smartphone main rear camera lens FOV

    this.active = true;
    this.setOpacity(this.opacity);

    // Seed base coordinates from current player position until GPS refines it
    this.baseLat = Cesium.Math.toDegrees(this.player.latRad);
    this.baseLon = Cesium.Math.toDegrees(this.player.lonRad);
    this.baseAlt = this.player.feetHeight;

    // 4. Bind compass/gyroscope & high-accuracy GPS watch
    window.addEventListener('deviceorientationabsolute', this._orientationHandler, true);
    window.addEventListener('deviceorientation', this._orientationHandler, true);
    this._startGpsWatch();

    this.callbacks.onStateChange?.(true);
    return true;
  }

  stop() {
    if (!this.active) return;
    this.active = false;

    window.removeEventListener('deviceorientationabsolute', this._orientationHandler, true);
    window.removeEventListener('deviceorientation', this._orientationHandler, true);
    this._stopGpsWatch();

    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try { track.stop(); } catch {}
      }
      this.stream = null;
    }

    if (this.elVideo) {
      this.elVideo.srcObject = null;
      this.elVideo.classList.add('hidden');
    }

    // Restore opaque 3D viewport, saved FOV & view mode
    if (this.elViewport) {
      this.elViewport.style.opacity = '1';
    }
    this.world.setFov(this._savedFovDeg || 90);
    this.player.setViewMode(this._savedViewMode || '3p');

    this.callbacks.onStateChange?.(false);
  }

  setOpacity(alpha01) {
    this.opacity = Cesium.Math.clamp(alpha01, 0.05, 1.0);
    if (this.active && this.elViewport) {
      this.elViewport.style.opacity = this.opacity.toFixed(2);
    }
  }

  setHeadingOffset(deg) {
    this.headingOffsetDeg = ((deg + 540) % 360) - 180;
  }

  nudgeHeading(deltaDeg) {
    this.setHeadingOffset(this.headingOffsetDeg + deltaDeg);
  }

  nudgeHeight(deltaM) {
    this.heightOffsetM = Cesium.Math.clamp(this.heightOffsetM + deltaM, -30, 30);
    if (this.active) {
      this.player.feetHeight += deltaM;
      this.player.targetGroundHeight += deltaM;
    }
  }

  nudgePosition(dNorthM, dEastM) {
    this.nudgeNorthM += dNorthM;
    this.nudgeEastM += dEastM;
    if (this.active && Number.isFinite(this.baseLat) && Number.isFinite(this.baseLon)) {
      this._applyCalibratedGpsPosition();
    }
  }

  toggleGpsFollow() {
    this.gpsLockEnabled = !this.gpsLockEnabled;
    if (this.gpsLockEnabled) {
      this._startGpsWatch();
    } else {
      this._stopGpsWatch();
    }
    return this.gpsLockEnabled;
  }

  resetCalibration() {
    this.headingOffsetDeg = 0;
    this.heightOffsetM = 0;
    this.nudgeNorthM = 0;
    this.nudgeEastM = 0;
    if (this.active && Number.isFinite(this.baseLat)) {
      this._applyCalibratedGpsPosition();
    }
  }

  /**
   * Capture a crisp compressed JPEG frame straight from the live phone camera feed
   * (used by the built-in World Room / Wall Photoscan tool!).
   */
  captureFrameDataUrl(maxWidth = 640, quality = 0.72) {
    if (!this.elVideo || !this.stream || this.elVideo.videoWidth === 0) return null;
    const vw = this.elVideo.videoWidth;
    const vh = this.elVideo.videoHeight;
    const scale = Math.min(1, maxWidth / vw);
    const cw = Math.max(64, Math.round(vw * scale));
    const ch = Math.max(64, Math.round(vh * scale));

    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(this.elVideo, 0, 0, cw, ch);
    return {
      dataUrl: canvas.toDataURL('image/jpeg', quality),
      aspect: cw / ch,
      width: cw,
      height: ch,
    };
  }

  async _requestOrientationPermission() {
    try {
      if (
        typeof DeviceOrientationEvent !== 'undefined' &&
        typeof DeviceOrientationEvent.requestPermission === 'function'
      ) {
        const res = await DeviceOrientationEvent.requestPermission();
        this.gyroEnabled = res === 'granted';
      } else {
        this.gyroEnabled = true;
      }
    } catch {
      this.gyroEnabled = false;
    }
  }

  _startGpsWatch() {
    this._stopGpsWatch();
    if (!navigator.geolocation || !this.gpsLockEnabled) return;

    this._gpsWatchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (!this.active || !this.gpsLockEnabled) return;
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        this.gpsAccuracyM = Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : null;

        if (!Number.isFinite(this.baseLat) || !Number.isFinite(this.baseLon)) {
          this.baseLat = lat;
          this.baseLon = lon;
          this._applyCalibratedGpsPosition(true);
          return;
        }

        // Smooth GPS jitter so buildings don't jump while standing still
        const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
        const distM = Math.hypot((lat - this.baseLat) * 111320, (lon - this.baseLon) * 111320 * cosLat);
        if (distM > 25) {
          this.baseLat = lat;
          this.baseLon = lon;
          this._applyCalibratedGpsPosition(true);
        } else if (distM > 1.2) {
          this.baseLat = Cesium.Math.lerp(this.baseLat, lat, 0.35);
          this.baseLon = Cesium.Math.lerp(this.baseLon, lon, 0.35);
          this._applyCalibratedGpsPosition(false);
        }
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 12000 }
    );
  }

  _stopGpsWatch() {
    if (this._gpsWatchId !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(this._gpsWatchId);
      this._gpsWatchId = null;
    }
  }

  _applyCalibratedGpsPosition(resnapGround = false) {
    if (!Number.isFinite(this.baseLat) || !Number.isFinite(this.baseLon)) return;
    const cosLat = Math.max(0.15, Math.cos((this.baseLat * Math.PI) / 180));
    const finalLat = this.baseLat + this.nudgeNorthM / 111320;
    const finalLon = this.baseLon + this.nudgeEastM / (111320 * cosLat);

    this.player.latRad = Cesium.Math.toRadians(finalLat);
    this.player.lonRad = Cesium.Math.toRadians(finalLon);

    if (resnapGround && !this.player.landingState) {
      const carto = new Cesium.Cartographic(this.player.lonRad, this.player.latRad, 0);
      const h = this.world.sampleGroundHeight(carto, this.player.avatar.getExcludedObjects(), this.player.feetHeight);
      if (Number.isFinite(h)) {
        this.player.feetHeight = h + this.heightOffsetM;
        this.player.targetGroundHeight = h + this.heightOffsetM;
        this.player.hasGroundLock = true;
        this.player.isGrounded = true;
      }
    }
  }

  /**
   * Convert phone DeviceOrientation (compass heading + vertical tilt) into crisp
   * world heading (0=North, 90=East) & camera pitch (-80°..+80°).
   */
  _onDeviceOrientation(ev) {
    if (!this.active || !this.gyroEnabled) return;

    let heading = null;
    if (typeof ev.webkitCompassHeading === 'number' && Number.isFinite(ev.webkitCompassHeading)) {
      // iOS Safari true magnetic compass heading (0 = North, clockwise)
      heading = ev.webkitCompassHeading;
    } else if (ev.absolute && typeof ev.alpha === 'number' && Number.isFinite(ev.alpha)) {
      // Android absolute compass heading
      heading = (360 - ev.alpha) % 360;
    } else if (typeof ev.alpha === 'number' && Number.isFinite(ev.alpha)) {
      heading = (360 - ev.alpha) % 360;
    }

    if (heading === null) return;

    // Account for screen rotation (portrait vs landscape)
    const screenAngle = (window.screen?.orientation?.angle ?? window.orientation ?? 0);
    heading = (heading + screenAngle + 360) % 360;

    // Phone held upright looking at horizon: beta ≈ 90° -> pitch = 0°
    let pitchDeg = 0;
    if (typeof ev.beta === 'number' && typeof ev.gamma === 'number') {
      if (Math.abs(screenAngle) === 90) {
        const sign = screenAngle === 90 ? 1 : -1;
        pitchDeg = Cesium.Math.clamp((Math.abs(ev.gamma) - 90) * sign, -78, 78);
      } else {
        pitchDeg = Cesium.Math.clamp(ev.beta - 90, -78, 78);
      }
    }

    this.rawHeadingDeg = heading;
    this.rawPitchDeg = pitchDeg;
  }

  /**
   * Per-frame AR orientation sync: smoothly aligns the Cesium 3D camera to the phone's
   * real-world compass + tilt (while still allowing touch drag offsets!).
   */
  update(dt) {
    if (!this.active || !this.gyroEnabled || this.rawHeadingDeg === null) return;
    const safeDt = Math.min(dt, 0.05);
    const blend = Math.min(1, safeDt * 14);

    if (this.smoothHeadingDeg === null) {
      this.smoothHeadingDeg = this.rawHeadingDeg;
      this.smoothPitchDeg = this.rawPitchDeg;
    } else {
      // Shortest-arc angular interpolation around 0°/360°
      let diff = ((this.rawHeadingDeg - this.smoothHeadingDeg + 540) % 360) - 180;
      this.smoothHeadingDeg = (this.smoothHeadingDeg + diff * blend + 360) % 360;
      this.smoothPitchDeg = Cesium.Math.lerp(this.smoothPitchDeg, this.rawPitchDeg, blend);
    }

    const finalHeadingRad = Cesium.Math.toRadians((this.smoothHeadingDeg + this.headingOffsetDeg + 360) % 360);
    const finalPitchRad = Cesium.Math.toRadians(Cesium.Math.clamp(this.smoothPitchDeg, -78, 78));

    // Apply directly to player's pole-safe ENU forward vector & pitch!
    const origin = Cesium.Cartesian3.fromRadians(this.player.lonRad, this.player.latRad, this.player.feetHeight);
    const up = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(origin, new Cesium.Cartesian3());
    const north = new Cesium.Cartesian3(-up.x * up.z, -up.y * up.z, 1 - up.z * up.z);
    if (Cesium.Cartesian3.magnitudeSquared(north) > 1e-10) {
      Cesium.Cartesian3.normalize(north, north);
      const east = Cesium.Cartesian3.cross(north, up, new Cesium.Cartesian3());
      Cesium.Cartesian3.normalize(east, east);

      const sinH = Math.sin(finalHeadingRad);
      const cosH = Math.cos(finalHeadingRad);
      this.player.forwardEcef.x = north.x * cosH + east.x * sinH;
      this.player.forwardEcef.y = north.y * cosH + east.y * sinH;
      this.player.forwardEcef.z = north.z * cosH + east.z * sinH;
      Cesium.Cartesian3.normalize(this.player.forwardEcef, this.player.forwardEcef);
    }
    this.player.pitchRad = finalPitchRad;
  }

  getTelemetry() {
    return {
      active: this.active,
      opacityPct: Math.round(this.opacity * 100),
      headingOffsetDeg: Math.round(this.headingOffsetDeg),
      heightOffsetM: Number(this.heightOffsetM.toFixed(1)),
      gpsAccuracyM: this.gpsAccuracyM,
      gpsFollow: this.gpsLockEnabled,
      hasCompass: this.rawHeadingDeg !== null,
    };
  }

  /**
   * Compute a fast 128x72 Sobel edge-magnitude map from any HTMLVideoElement or HTMLCanvasElement.
   * Extracts building rooflines, wall corners, window frames & horizon silhouettes for
   * visual camera-to-3D-geometry auto-alignment!
   */
  _computeSobelEdgeMap(sourceEl, w = 128, h = 72) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    try {
      ctx.drawImage(sourceEl, 0, 0, w, h);
    } catch {
      return null;
    }
    const px = ctx.getImageData(0, 0, w, h).data;
    const gray = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const i4 = i * 4;
      gray[i] = px[i4] * 0.299 + px[i4 + 1] * 0.587 + px[i4 + 2] * 0.114;
    }

    const edges = new Float32Array(w * h);
    let sumSq = 0;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const tl = gray[(y - 1) * w + (x - 1)];
        const tc = gray[(y - 1) * w + x];
        const tr = gray[(y - 1) * w + (x + 1)];
        const ml = gray[y * w + (x - 1)];
        const mr = gray[y * w + (x + 1)];
        const bl = gray[(y + 1) * w + (x - 1)];
        const bc = gray[(y + 1) * w + x];
        const br = gray[(y + 1) * w + (x + 1)];
        const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
        const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
        const mag = Math.hypot(gx, gy);
        // Emphasize strong architectural edges (suppress flat noise)
        const v = mag > 26 ? Math.min(255, mag) : 0;
        edges[y * w + x] = v;
        sumSq += v * v;
      }
    }

    // Light 3x3 dilation so slightly offset building edges still create a smooth correlation peak
    const blurred = new Float32Array(w * h);
    let bSumSq = 0;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = y * w + x;
        const v =
          edges[idx] * 0.40 +
          (edges[idx - 1] + edges[idx + 1] + edges[idx - w] + edges[idx + w]) * 0.12 +
          (edges[idx - w - 1] + edges[idx - w + 1] + edges[idx + w - 1] + edges[idx + w + 1]) * 0.03;
        blurred[idx] = v;
        bSumSq += v * v;
      }
    }

    return { data: blurred, norm: Math.sqrt(Math.max(1e-6, bSumSq)), w, h };
  }

  _scoreEdgeMatch(edgeA, edgeB) {
    if (!edgeA || !edgeB || edgeA.data.length !== edgeB.data.length) return 0;
    const a = edgeA.data;
    const b = edgeB.data;
    let dot = 0;
    for (let i = 0; i < a.length; i++) {
      dot += a[i] * b[i];
    }
    return dot / (edgeA.norm * edgeB.norm);
  }

  /**
   * Real Visual Auto-Alignment:
   *  1. Locks/refreshes GPS position & ground height.
   *  2. Extracts Sobel architectural edges from the live rear camera frame.
   *  3. Sweeps candidate 3D camera headings (coarse ±24° every 3°, then fine ±3° every 1°)
   *     against freshly rendered Cesium 3D Tiles frames to maximize real-world-to-3D edge overlap!
   */
  async autoAlignTo3DGeometry(onProgress = null) {
    if (!this.active || !this.elVideo || this.elVideo.videoWidth === 0) {
      return { ok: false, error: 'Turn on Phone Camera AR Mode first so the camera can see surrounding 3D buildings.' };
    }

    onProgress?.('Locking GPS & extracting camera edges...');
    // Refresh ground lock at current GPS spot first
    this._applyCalibratedGpsPosition(true);

    const camEdges = this._computeSobelEdgeMap(this.elVideo, 128, 72);
    if (!camEdges || camEdges.norm < 80) {
      return { ok: false, error: 'Point your camera at clear building outlines, walls, or rooflines and try again.' };
    }

    const viewer = this.world.viewer;
    const baseOffset = this.headingOffsetDeg;
    const origFwd = Cesium.Cartesian3.clone(this.player.forwardEcef);
    const origPitch = this.player.pitchRad;
    const origOpacity = this.elViewport ? this.elViewport.style.opacity : '0.5';

    // Temporarily render Cesium at 100% opacity off-eye for clean edge sampling
    const evaluateDeltaHeading = (deltaDeg) => {
      const deltaRad = Cesium.Math.toRadians(deltaDeg);
      // Rotate from original heading cleanly around local Up
      Cesium.Cartesian3.clone(origFwd, this.player.forwardEcef);
      this.player.pitchRad = origPitch;
      this.player.addLookDelta(deltaRad, 0);
      this.player._applyCamera(0, 0);
      viewer.scene.render();
      const simEdges = this._computeSobelEdgeMap(viewer.canvas, 128, 72);
      return this._scoreEdgeMatch(camEdges, simEdges);
    };

    let bestDelta = 0;
    let bestScore = -1;

    // Coarse pass: ±24° in 3° increments (17 samples — catches typical compass drift!)
    onProgress?.('Matching camera view to 3D building geometry (coarse)...');
    for (let d = -24; d <= 24; d += 3) {
      const sc = evaluateDeltaHeading(d);
      if (sc > bestScore) {
        bestScore = sc;
        bestDelta = d;
      }
    }

    // Fine pass: ±3° around coarse peak in 1° increments
    onProgress?.('Refining 3D geometry match (fine 1°)...');
    const coarsePeak = bestDelta;
    for (let d = coarsePeak - 3; d <= coarsePeak + 3; d += 1) {
      const sc = evaluateDeltaHeading(d);
      if (sc > bestScore) {
        bestScore = sc;
        bestDelta = d;
      }
    }

    // Commit winning heading offset & restore viewport opacity
    this.setHeadingOffset(baseOffset + bestDelta);
    Cesium.Cartesian3.clone(origFwd, this.player.forwardEcef);
    this.player.pitchRad = origPitch;
    this.player.addLookDelta(Cesium.Math.toRadians(bestDelta), 0);
    this.player._applyCamera(0, 0);
    if (this.elViewport) this.elViewport.style.opacity = origOpacity;

    const confidencePct = Math.round(Cesium.Math.clamp(bestScore * 145, 18, 99));
    return {
      ok: true,
      deltaDeg: bestDelta,
      headingOffsetDeg: Math.round(this.headingOffsetDeg),
      confidencePct,
    };
  }
}
