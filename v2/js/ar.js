/**
 * WalkTheWorld V2 — AR Camera Overlay (50% Transparent Aligned 3D World) & Local Photoscan Capture
 *
 *   - Opens rear phone camera behind the WebGL canvas with 50% transparent aligned 3D world
 *   - Syncs heading & pitch to live DeviceOrientationEvent compass/gyroscope
 *   - Scan button captures colored 3D geometry points right onto the world at your real GPS location!
 */

import * as THREE from 'three';

export class ArModeV2 {
  constructor(engine, player, callbacks = {}) {
    this.engine = engine;
    this.player = player;
    this.callbacks = callbacks;

    this.active = false;
    this._stream = null;
    this._orientHandler = null;
    this._scanGroup = new THREE.Group();
    this.engine.scene.add(this._scanGroup);

    this.elVideo = document.getElementById('arVideoBg');
    this.elHud = document.getElementById('arHud');
    document.getElementById('btnExitAr')?.addEventListener('click', () => this.stop());
    document.getElementById('btnArCaptureScan')?.addEventListener('click', () => this.captureScanBurst());
  }

  async toggle() {
    if (this.active) {
      this.stop();
      return false;
    }
    return this.start();
  }

  async start() {
    if (this.active) return true;
    if (!navigator.mediaDevices?.getUserMedia) {
      this.callbacks.onToast?.('📷 Camera access is not available on this device.', 2800);
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      this._stream = stream;
      if (this.elVideo) {
        this.elVideo.srcObject = stream;
        this.elVideo.classList.remove('hidden');
        await this.elVideo.play().catch(() => {});
      }

      // Make 3D WebGL world 50% transparent right over the live real-world camera feed!
      this.engine.renderer.domElement.style.opacity = '0.50';
      this.active = true;
      this.elHud?.classList.remove('hidden');

      // Request iOS compass permission if applicable & align 3D world to real compass!
      if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
        try { await DeviceOrientationEvent.requestPermission(); } catch {}
      }
      this._orientHandler = (ev) => {
        if (!this.active) return;
        const alpha = typeof ev.webkitCompassHeading === 'number'
          ? ev.webkitCompassHeading
          : (typeof ev.alpha === 'number' ? (360 - ev.alpha) % 360 : null);
        const beta = typeof ev.beta === 'number' ? ev.beta : null;
        if (alpha !== null) this.player._setHeadingFromDeg(alpha);
        if (beta !== null) {
          this.player.pitchRad = THREE.MathUtils.clamp(THREE.MathUtils.degToRad(beta - 90), -1.2, 1.2);
        }
      };
      window.addEventListener('deviceorientation', this._orientHandler, true);
      this.callbacks.onToast?.('📷 AR Mode ON — 3D world at 50% transparency aligned with camera!', 3200);
      return true;
    } catch {
      this.callbacks.onToast?.('📷 Camera permission denied or unavailable.', 2800);
      this.stop();
      return false;
    }
  }

  captureScanBurst() {
    if (!this.active || !this.elVideo) return;
    // Sample central grid of camera video colors and project onto real 3D geometry in front of the player!
    const tmpC = document.createElement('canvas');
    tmpC.width = 48;
    tmpC.height = 36;
    const ctx = tmpC.getContext('2d');
    try { ctx.drawImage(this.elVideo, 0, 0, 48, 36); } catch { return; }
    const px = ctx.getImageData(0, 0, 48, 36).data;

    const cam = this.engine.camera;
    const origin = new THREE.Vector3();
    cam.getWorldPosition(origin);
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const pos = [];
    const cols = [];

    for (let gy = 6; gy < 30; gy += 3) {
      for (let gx = 8; gx < 40; gx += 3) {
        ndc.set((gx / 48) * 2 - 1, -(gy / 36) * 2 + 1);
        ray.setFromCamera(ndc, cam);
        const hit = this.engine.pickRay3D(ray.ray.origin, ray.ray.direction, 22);
        const pt = hit ? hit.point : ray.ray.origin.clone().addScaledVector(ray.ray.direction, 3.5);
        pos.push(pt.x, pt.y, pt.z);
        const i = (gy * 48 + gx) * 4;
        cols.push(px[i] / 255, px[i + 1] / 255, px[i + 2] / 255);
      }
    }

    if (pos.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
      const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.14, vertexColors: true }));
      this._scanGroup.add(pts);
      this.callbacks.onToast?.(`📸 Scanned ${pos.length / 3} aligned 3D geometry points into the world!`, 2600);
    }
  }

  stop() {
    this.active = false;
    this.engine.renderer.domElement.style.opacity = '1';
    this.elHud?.classList.add('hidden');
    if (this.elVideo) {
      this.elVideo.classList.add('hidden');
      this.elVideo.srcObject = null;
    }
    if (this._stream) {
      for (const tr of this._stream.getTracks()) tr.stop();
      this._stream = null;
    }
    if (this._orientHandler) {
      window.removeEventListener('deviceorientation', this._orientHandler, true);
      this._orientHandler = null;
    }
  }
}
