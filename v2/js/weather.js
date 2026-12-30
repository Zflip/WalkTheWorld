/**
 * WalkTheWorld V2 — Volumetric Real-Time Weather, Radar Clouds & 3D Rain/Snow Particles
 *
 * Streams live weather from Open-Meteo (cloud cover at low/mid/high layers, rain, snow,
 * wind speed & direction, temperature) and renders:
 *   - Multi-altitude soft-lit 3D cloud decks (overcast blankets sky cleanly so you can rise above them!)
 *   - Adjustable transparency (default 60%, 0-100%) & optional top-layer rain/snow colors (OFF by default)
 *   - Clear visibility bubble around player for smooth ascent through cloud decks
 *   - GPU-instanced 3D rain & snow particles when precipitating at your real location
 */

import * as THREE from 'three';

function createSoftCloudTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 10, 64, 64, 62);
  g.addColorStop(0.0, 'rgba(255,255,255,0.92)');
  g.addColorStop(0.45, 'rgba(248,250,255,0.62)');
  g.addColorStop(0.78, 'rgba(235,242,255,0.18)');
  g.addColorStop(1.0, 'rgba(235,242,255,0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class WeatherSystem {
  constructor(engine, waterSystem = null) {
    this.engine = engine;
    this.water = waterSystem;

    this.transparencyPct = 60; // Default 60% transparent (matches user preference!)
    this.showPrecipColors = false; // Default OFF (white clouds; top layer blue/pink only if toggled ON!)

    this.state = {
      cloudCoverPct: 35,
      lowCloudPct: 25,
      midCloudPct: 20,
      highCloudPct: 15,
      rainMm: 0,
      snowCm: 0,
      tempC: 15,
      windKmh: 14,
      windFromDeg: 240,
      summary: 'Syncing live weather...',
    };

    this._lastFetchLat = 999;
    this._lastFetchLon = 999;
    this._lastFetchMs = 0;

    this.cloudGroup = new THREE.Group();
    this.engine.scene.add(this.cloudGroup);
    this._puffs = [];
    this._buildCloudDeck();
    this._buildPrecipParticles();
  }

  _buildCloudDeck() {
    const tex = createSoftCloudTexture();
    const count = this.engine.isMobile ? 75 : 130;
    let seed = 918273;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let i = 0; i < count; i++) {
      const layer = i < count * 0.45 ? 0 : i < count * 0.80 ? 1 : 2;
      const baseAlt = layer === 0 ? 820 : layer === 1 ? 2100 : 5400;
      const r = Math.sqrt(rand()) * (layer === 0 ? 3200 : layer === 1 ? 5200 : 8500);
      const ang = rand() * Math.PI * 2;
      const mat = new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        opacity: 0.4,
        depthWrite: false,
        color: new THREE.Color(0xffffff),
      });
      const sp = new THREE.Sprite(mat);
      const sz = (layer === 0 ? 680 : layer === 1 ? 1150 : 1850) * (0.7 + rand() * 0.75);
      sp.scale.set(sz * 1.45, sz * 0.62, 1);
      this.cloudGroup.add(sp);
      this._puffs.push({
        sp,
        mat,
        layer,
        ox: Math.cos(ang) * r,
        oz: Math.sin(ang) * r,
        alt: baseAlt + (rand() - 0.5) * 180,
        threshold: rand(),
        driftPhase: rand() * 100,
      });
    }
  }

  _buildPrecipParticles() {
    const count = this.engine.isMobile ? 550 : 1100;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i * 3]     = (Math.random() - 0.5) * 46;
      pos[i * 3 + 1] = Math.random() * 26;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 46;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const pCanvas = document.createElement('canvas');
    pCanvas.width = 32;
    pCanvas.height = 32;
    const pCtx = pCanvas.getContext('2d');
    const pg = pCtx.createRadialGradient(16, 16, 2, 16, 16, 15);
    pg.addColorStop(0.0, 'rgba(255,255,255,0.95)');
    pg.addColorStop(0.55, 'rgba(255,255,255,0.55)');
    pg.addColorStop(1.0, 'rgba(255,255,255,0.0)');
    pCtx.fillStyle = pg;
    pCtx.fillRect(0, 0, 32, 32);
    const precipTex = new THREE.CanvasTexture(pCanvas);

    this.precipMat = new THREE.PointsMaterial({
      color: 0xdbeafe,
      map: precipTex,
      size: 0.12,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      alphaTest: 0.04,
    });
    this.precipPoints = new THREE.Points(geo, this.precipMat);
    this.precipPoints.visible = false;
    this.precipPoints.frustumCulled = false;
    this.engine.scene.add(this.precipPoints);
    this._precipPos = pos;
  }

  setCloudTransparency(pct) {
    this.transparencyPct = Math.max(0, Math.min(100, Math.round(pct)));
  }

  setShowPrecipColors(on) {
    this.showPrecipColors = Boolean(on);
  }

  async maybeFetchForLocation(latDeg, lonDeg, force = false) {
    const now = performance.now();
    const moved = Math.hypot(latDeg - this._lastFetchLat, lonDeg - this._lastFetchLon);
    if (!force && moved < 0.08 && now - this._lastFetchMs < 240000) return;

    this._lastFetchLat = latDeg;
    this._lastFetchLon = lonDeg;
    this._lastFetchMs = now;

    try {
      const url =
        `https://api.open-meteo.com/v1/forecast?latitude=${latDeg.toFixed(4)}&longitude=${lonDeg.toFixed(4)}` +
        `&current=temperature_2m,cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,rain,snowfall,wind_speed_10m,wind_direction_10m`;
      const res = await fetch(url);
      if (!res.ok) return;
      const data = await res.json();
      const c = data?.current;
      if (!c) return;

      this.state.cloudCoverPct = Number(c.cloud_cover) || 0;
      this.state.lowCloudPct = Number(c.cloud_cover_low) || this.state.cloudCoverPct;
      this.state.midCloudPct = Number(c.cloud_cover_mid) || this.state.cloudCoverPct * 0.7;
      this.state.highCloudPct = Number(c.cloud_cover_high) || this.state.cloudCoverPct * 0.5;
      this.state.rainMm = Number(c.rain) || 0;
      this.state.snowCm = Number(c.snowfall) || 0;
      this.state.tempC = Math.round(Number(c.temperature_2m) || 15);
      this.state.windKmh = Number(c.wind_speed_10m) || 12;
      this.state.windFromDeg = Number(c.wind_direction_10m) || 240;

      this.water?.setWind(this.state.windKmh, this.state.windFromDeg);

      const cond =
        this.state.snowCm > 0.05 ? 'Snowing' :
        this.state.rainMm > 0.05 ? 'Raining' :
        this.state.cloudCoverPct >= 85 ? 'Overcast' :
        this.state.cloudCoverPct >= 45 ? 'Partly Cloudy' : 'Clear';
      this.state.summary = `${cond} · ${Math.round(this.state.cloudCoverPct)}% · ${this.state.tempC}°C · ${Math.round(this.state.windKmh)} km/h wind`;
    } catch {}
  }

  getSummary() {
    return this.state.summary;
  }

  update(dt, playerLocalPos, playerScale = 1.0) {
    const safeDt = Math.min(dt, 0.05);
    const opacityMult = Math.max(0, 1 - this.transparencyPct / 100);
    const sunElev = this.engine.getSunElevRad();
    const sunElevDeg = (sunElev * 180) / Math.PI;
    const dayLit = THREE.MathUtils.smoothstep(sunElevDeg, -1.5, 22.0);
    const goldenT = THREE.MathUtils.smoothstep(sunElevDeg, -6.5, 1.0) * (1.0 - THREE.MathUtils.smoothstep(sunElevDeg, 3.0, 18.0));
    const baseBrightness = THREE.MathUtils.lerp(0.11, 0.96, dayLit) + goldenT * 0.14;
    const sunsetR = 1.0 + goldenT * 0.25;
    const sunsetG = 1.0 - goldenT * 0.16;
    const sunsetB = 1.0 - goldenT * 0.36;

    const windToward = ((this.state.windFromDeg + 180) * Math.PI) / 180;
    const driftVx = Math.sin(windToward) * (this.state.windKmh / 3.6) * 0.6;
    const driftVz = -Math.cos(windToward) * (this.state.windKmh / 3.6) * 0.6;

    const isSnow = this.state.snowCm > 0.05 || (this.state.rainMm > 0.05 && this.state.tempC <= 1);
    const isRain = !isSnow && this.state.rainMm > 0.05;
    const clearBubbleR = Math.max(120, playerScale * 24);

    for (let i = 0; i < this._puffs.length; i++) {
      const p = this._puffs[i];
      const cov = (p.layer === 0 ? this.state.lowCloudPct : p.layer === 1 ? this.state.midCloudPct : this.state.highCloudPct) / 100;
      const visible = opacityMult > 0.02 && cov > p.threshold * 0.92 && playerScale < 12000;
      p.sp.visible = visible;
      if (!visible) continue;

      p.ox += driftVx * safeDt;
      p.oz += driftVz * safeDt;
      const maxR = p.layer === 0 ? 3600 : p.layer === 1 ? 5800 : 9000;
      if (p.ox > maxR) p.ox -= maxR * 2;
      if (p.ox < -maxR) p.ox += maxR * 2;
      if (p.oz > maxR) p.oz -= maxR * 2;
      if (p.oz < -maxR) p.oz += maxR * 2;

      const wx = playerLocalPos.x + p.ox;
      const wz = playerLocalPos.z + p.oz;
      const wy = p.alt;
      p.sp.position.set(wx, wy, wz);

      // Clear radius bubble around player/camera so passing through clouds feels smooth & clean!
      const dCam = p.sp.position.distanceTo(this.engine.camera.position);
      const bubbleFade = THREE.MathUtils.smoothstep(dCam, clearBubbleR * 0.45, clearBubbleR * 1.4);

      // Only TOP layer (layer 2) gets optional blue/pink precip tint; under-layers stay natural white!
      if (this.showPrecipColors && p.layer === 2 && isSnow) {
        p.mat.color.setRGB(0.98 * baseBrightness, 0.56 * baseBrightness, 0.82 * baseBrightness);
      } else if (this.showPrecipColors && p.layer === 2 && isRain) {
        p.mat.color.setRGB(0.38 * baseBrightness, 0.68 * baseBrightness, 1.0 * baseBrightness);
      } else {
        p.mat.color.setRGB(
          Math.min(1, baseBrightness * sunsetR),
          Math.min(1, baseBrightness * sunsetG),
          Math.min(1, baseBrightness * sunsetB)
        );
      }
      p.mat.opacity = opacityMult * bubbleFade * (0.36 + cov * 0.34);
    }

    // 3D Rain / Snow Particles around player at street/human scale
    const showPrecip = (isRain || isSnow) && playerScale <= 3.5;
    this.precipPoints.visible = showPrecip;
    if (showPrecip) {
      this.precipMat.color.setHex(isSnow ? 0xffffff : 0xbae6fd);
      this.precipMat.size = isSnow ? 0.16 : 0.09;
      this.precipPoints.position.set(playerLocalPos.x, playerLocalPos.y, playerLocalPos.z);
      const fallSpeed = isSnow ? 1.8 : 13.5;
      const arr = this._precipPos;
      for (let i = 0; i < arr.length; i += 3) {
        arr[i + 1] -= fallSpeed * safeDt;
        if (isSnow) arr[i] += Math.sin(arr[i + 1] * 0.6 + i) * 0.4 * safeDt;
        if (arr[i + 1] < -2) arr[i + 1] = 24;
      }
      this.precipPoints.geometry.attributes.position.needsUpdate = true;
    }
  }
}
