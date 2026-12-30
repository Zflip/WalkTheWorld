/**
 * WalkTheWorld V2 — Main Application Entry Point
 * Three.js WebGL2 + Google Photorealistic 3D Tiles + Rapier3D WASM + OpenFreeMap Vector Engine
 * (Pixel-Exact Water/Forest/Road/Building Detection + Live Real-World POI Quests!)
 */

import { PRESET_LOCATIONS, STORAGE_KEYS } from './config.js';
import { WorldEngine } from './engine.js?v=5';
import { WorldMapDataEngine } from './mapdata.js?v=4';
import { PhysicsEngine } from './physics.js';
import { WaterSystem } from './water.js?v=5';
import { WeatherSystem } from './weather.js?v=5';
import { HumanAvatarV2 } from './avatar.js';
import { PlayerControllerV2 } from './player.js?v=3';
import { InputControllerV2 } from './controls.js';
import { QuestSystem } from './quests.js';
import { SoundEngineV2 } from './audio.js';

class WalkTheWorldV2App {
  constructor() {
    this.viewport = document.getElementById('viewport');
    this.audio = new SoundEngineV2();
    this.physics = new PhysicsEngine();
    this.engine = new WorldEngine(this.viewport);
    this.mapData = new WorldMapDataEngine({
      onMapDataReady: ({ poiCount }) => {
        if (this.elPoiCount) this.elPoiCount.textContent = String(poiCount);
        if (!this.elQuestModal?.classList.contains('hidden')) {
          this._renderQuestPoiList();
        }
      },
    });
    this.water = new WaterSystem(this.engine, this.mapData);
    this.weather = new WeatherSystem(this.engine, this.water);
    this.avatar = new HumanAvatarV2(this.engine.scene);
    this.player = new PlayerControllerV2(this.engine, this.avatar, this.mapData, this.water, this.audio);
    this.quests = new QuestSystem(this.engine, this.mapData, this.audio, {
      onQuestChange: (q) => this._syncQuestHud(q),
      onQuestComplete: (done, sheckles) => {
        if (this.elShecklesVal) this.elShecklesVal.textContent = String(sheckles);
        this._toast(`🎉 Arrived at ${done.icon} ${done.name}! +1 🪙 Sheckle!`, 4200);
      },
      onFeedback: (msg) => this._toast(msg, 3200),
    });

    this.hasStarted = false;
    this.infoExpanded = false;
    this.currentPlaceName = 'My Location';
    this._locationGranted = false;
    this._toastTimer = null;
    this._debugMode = new URLSearchParams(window.location.search).get('debug') === '1';
    this._debugMinY = Infinity;
    this._elDebugHud = null;
    if (this._debugMode) {
      const dbg = document.createElement('div');
      dbg.id = 'v2DebugHud';
      dbg.style.cssText = 'position:fixed;left:10px;bottom:10px;z-index:9999;background:rgba(2,6,23,0.88);color:#38bdf8;font:11px/1.4 monospace;padding:6px 10px;border-radius:8px;border:1px solid rgba(56,189,248,0.4);pointer-events:none;white-space:pre;';
      document.body.appendChild(dbg);
      this._elDebugHud = dbg;
    }

    this.input = new InputControllerV2(this.engine.renderer.domElement, {
      onLook: (dYaw, dPitch) => this.player.addLookDelta(dYaw, dPitch),
      onToggleView: () => this._toggleView(),
      onToggleFly: () => {
        const on = this.player.toggleFlyMode();
        this.audio.playToggle(on);
        this._toast(on ? '🚀 Fly Mode ON — Space up, C down' : '🚶 Walking Mode', 2200);
      },
      onSnapGround: () => {
        const ok = this.player.snapToGround();
        if (!ok) this._toast('Wait a second for 3D tiles below you to load...', 2200);
      },
      onOpenTeleport: () => this.openModal(this.elTeleportModal),
      onOpenQuests: () => this.openQuestsModal(),
      onScaleStep: (factor) => {
        this.player.scaleBy(factor);
        this.audio.playScaleShift(factor > 1);
      },
    });

    this._bindUI();
    this._hydrateSettings();
    this._populatePresets();
    this._startBoot();
    this._startLoop();
  }

  _bindUI() {
    this.elDoxGate = document.getElementById('doxGateOverlay');
    this.elDoxSub = document.getElementById('doxGateSub');
    this.btnDoxRetry = document.getElementById('btnDoxRetry');

    this.elTopHud = document.getElementById('topHud');
    this.elSubbar = document.getElementById('hudSubbar');
    this.elPlaceName = document.getElementById('hudPlaceName');
    this.elSurfacePill = document.getElementById('hudSurfacePill');
    this.elSurfaceIcon = document.getElementById('hudSurfaceIcon');
    this.elSurfaceLabel = document.getElementById('hudSurfaceLabel');
    this.elHeadingDir = document.getElementById('hudHeadingDir');
    this.elHeadingDeg = document.getElementById('hudHeadingDeg');
    this.elFps = document.getElementById('hudFps');
    this.elShecklesVal = document.getElementById('hudShecklesVal');
    if (this.elShecklesVal) this.elShecklesVal.textContent = String(this.quests.sheckles);

    this.elTelemetry = document.getElementById('telemetryCard');
    this.btnInfoToggle = document.getElementById('btnInfoToggle');
    this.elInfoChevron = document.getElementById('infoChevron');
    this.elPlayerHeight = document.getElementById('hudPlayerHeight');
    this.elSpeed = document.getElementById('hudSpeed');
    this.elSteps = document.getElementById('hudSteps');
    this.elElevation = document.getElementById('hudElevation');
    this.elSurfaceDetail = document.getElementById('hudSurfaceDetail');
    this.elPoiCount = document.getElementById('hudPoiCount');
    this.elPhysicsState = document.getElementById('hudPhysicsState');
    this.elWeather = document.getElementById('hudWeather');

    this.elQuestHud = document.getElementById('questHud');
    this.elQuestHudIcon = document.getElementById('questHudIcon');
    this.elQuestHudTitle = document.getElementById('questHudTitle');
    this.elQuestHudSub = document.getElementById('questHudSub');
    this.btnCancelQuest = document.getElementById('btnCancelQuest');

    this.elToast = document.getElementById('statusToast');
    this.elToastText = document.getElementById('statusToastText');

    this.btnLocation = document.getElementById('btnLocation');
    this.btnQuests = document.getElementById('btnQuests');
    this.btnViewMode = document.getElementById('btnViewMode');
    this.elViewModeLabel = document.getElementById('viewModeLabel');
    this.btnAudioMute = document.getElementById('btnAudioMute');
    this.elAudioMuteLabel = document.getElementById('audioMuteLabel');
    this.btnSettings = document.getElementById('btnSettings');
    this.btnFullscreen = document.getElementById('btnFullscreen');

    // Modals
    this.elQuestModal = document.getElementById('questModal');
    this.btnCloseQuests = document.getElementById('btnCloseQuests');
    this.elQuestPoiList = document.getElementById('questPoiList');
    this.elQuestModalPoiCount = document.getElementById('questModalPoiCount');

    this.elSettingsModal = document.getElementById('settingsModal');
    this.btnCloseSettings = document.getElementById('btnCloseSettings');
    this.selectSpeedMult = document.getElementById('selectSpeedMult');
    this.selectQuality = document.getElementById('selectQuality');
    this.sliderFov = document.getElementById('sliderFov');
    this.elFovLabel = document.getElementById('fovValueLabel');
    this.sliderSensitivity = document.getElementById('sliderSensitivity');
    this.elSensLabel = document.getElementById('sensValueLabel');
    this.sliderCloudTrans = document.getElementById('sliderCloudTrans');
    this.elCloudTransLabel = document.getElementById('cloudTransValueLabel');
    this.checkCloudPrecip = document.getElementById('checkCloudPrecip');
    this.checkHeadBob = document.getElementById('checkHeadBob');
    this.checkForceTouch = document.getElementById('checkForceTouch');

    this.elTeleportModal = document.getElementById('teleportModal');
    this.btnCloseTeleport = document.getElementById('btnCloseTeleport');
    this.searchForm = document.getElementById('searchForm');
    this.inputSearchPlace = document.getElementById('inputSearchPlace');
    this.elSearchFeedback = document.getElementById('searchFeedback');
    this.btnMyGps = document.getElementById('btnMyGps');
    this.btnSnapGround = document.getElementById('btnSnapGround');
    this.elPresetGrid = document.getElementById('presetGrid');

    // Events
    this.btnDoxRetry?.addEventListener('click', () => this._requestLocationFromGesture());
    this.btnLocation?.addEventListener('click', () => this.openModal(this.elTeleportModal));
    this.btnQuests?.addEventListener('click', () => this.openQuestsModal());
    this.btnViewMode?.addEventListener('click', () => this._toggleView());
    this.btnSettings?.addEventListener('click', () => this.openModal(this.elSettingsModal));
    this.btnAudioMute?.addEventListener('click', () => {
      const m = this.audio.toggleMute();
      if (this.elAudioMuteLabel) this.elAudioMuteLabel.textContent = m ? '🔇' : '🔊';
      try { localStorage.setItem(STORAGE_KEYS.AUDIO_MUTED, m ? '1' : '0'); } catch {}
    });
    this.btnInfoToggle?.addEventListener('click', () => {
      this.infoExpanded = !this.infoExpanded;
      this.elTelemetry?.classList.toggle('hidden', !this.infoExpanded);
      this.btnInfoToggle.classList.toggle('active', this.infoExpanded);
      if (this.elInfoChevron) this.elInfoChevron.textContent = this.infoExpanded ? '▴' : '▾';
    });
    this.btnFullscreen?.addEventListener('click', async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
      } catch {}
    });
    this.btnCancelQuest?.addEventListener('click', () => this.quests.clearQuest());

    this.btnCloseQuests?.addEventListener('click', () => this.closeModals());
    this.btnCloseSettings?.addEventListener('click', () => this.closeModals());
    this.btnCloseTeleport?.addEventListener('click', () => this.closeModals());

    for (const btn of document.querySelectorAll('.quest-quick-btn')) {
      btn.addEventListener('click', () => {
        const cat = btn.dataset.cat || null;
        this.closeModals();
        this.quests.startNearestQuest(this.player.latDeg, this.player.lonDeg, cat);
      });
    }

    // Settings listeners
    this.selectSpeedMult?.addEventListener('change', () => {
      this.player.speedMultiplier = parseFloat(this.selectSpeedMult.value) || 1.0;
    });
    this.selectQuality?.addEventListener('change', () => {
      this.engine.setQuality(this.selectQuality.value);
      try { localStorage.setItem(STORAGE_KEYS.QUALITY, this.selectQuality.value); } catch {}
    });
    this.sliderFov?.addEventListener('input', () => {
      const deg = parseInt(this.sliderFov.value, 10) || 90;
      if (this.elFovLabel) this.elFovLabel.textContent = `${deg}°`;
      this.engine.setFov(deg);
      try { localStorage.setItem(STORAGE_KEYS.FOV, String(deg)); } catch {}
    });
    this.sliderSensitivity?.addEventListener('input', () => {
      const v = Math.max(0.2, Math.min(3.0, parseFloat(this.sliderSensitivity.value) || 1.0));
      if (this.elSensLabel) this.elSensLabel.textContent = `${v.toFixed(1)}×`;
      this.input.setLookSensitivity(v);
      try { localStorage.setItem(STORAGE_KEYS.LOOK_SENSITIVITY, v.toFixed(1)); } catch {}
    });
    this.sliderCloudTrans?.addEventListener('input', () => {
      const pct = parseInt(this.sliderCloudTrans.value, 10);
      if (this.elCloudTransLabel) this.elCloudTransLabel.textContent = `${pct}%`;
      this.weather.setCloudTransparency(pct);
      try { localStorage.setItem(STORAGE_KEYS.CLOUD_TRANSPARENCY, String(pct)); } catch {}
    });
    this.checkCloudPrecip?.addEventListener('change', () => {
      this.weather.setShowPrecipColors(this.checkCloudPrecip.checked);
      try { localStorage.setItem(STORAGE_KEYS.CLOUD_PRECIP_COLORS, this.checkCloudPrecip.checked ? '1' : '0'); } catch {}
    });
    this.checkHeadBob?.addEventListener('change', () => {
      this.player.headBobEnabled = this.checkHeadBob.checked;
    });
    this.checkForceTouch?.addEventListener('change', () => {
      this.input.setForceTouch(this.checkForceTouch.checked);
    });

    // Teleport listeners
    this.searchForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      this._searchPlace();
    });
    this.btnMyGps?.addEventListener('click', () => this._teleportToGps());
    this.btnSnapGround?.addEventListener('click', () => {
      this.closeModals();
      this.player.snapToGround();
    });

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.hasStarted) {
        if (
          !this.elQuestModal?.classList.contains('hidden') ||
          !this.elSettingsModal?.classList.contains('hidden') ||
          !this.elTeleportModal?.classList.contains('hidden')
        ) {
          this.closeModals();
        }
      }
    }, true);
  }

  _hydrateSettings() {
    try {
      const fov = parseInt(localStorage.getItem(STORAGE_KEYS.FOV), 10);
      if (Number.isFinite(fov)) {
        this.engine.setFov(fov);
        if (this.sliderFov) this.sliderFov.value = String(fov);
        if (this.elFovLabel) this.elFovLabel.textContent = `${fov}°`;
      }
      const sens = parseFloat(localStorage.getItem(STORAGE_KEYS.LOOK_SENSITIVITY));
      if (Number.isFinite(sens)) {
        this.input.setLookSensitivity(sens);
        if (this.sliderSensitivity) this.sliderSensitivity.value = sens.toFixed(1);
        if (this.elSensLabel) this.elSensLabel.textContent = `${sens.toFixed(1)}×`;
      }
      const ct = parseInt(localStorage.getItem(STORAGE_KEYS.CLOUD_TRANSPARENCY), 10);
      if (Number.isFinite(ct)) {
        this.weather.setCloudTransparency(ct);
        if (this.sliderCloudTrans) this.sliderCloudTrans.value = String(ct);
        if (this.elCloudTransLabel) this.elCloudTransLabel.textContent = `${ct}%`;
      }
      const cp = localStorage.getItem(STORAGE_KEYS.CLOUD_PRECIP_COLORS) === '1';
      this.weather.setShowPrecipColors(cp);
      if (this.checkCloudPrecip) this.checkCloudPrecip.checked = cp;

      const q = localStorage.getItem(STORAGE_KEYS.QUALITY);
      if (q) {
        this.engine.setQuality(q);
        if (this.selectQuality) this.selectQuality.value = q;
      }
      if (localStorage.getItem(STORAGE_KEYS.AUDIO_MUTED) === '1') {
        this.audio.setMuted(true);
        if (this.elAudioMuteLabel) this.elAudioMuteLabel.textContent = '🔇';
      }
    } catch {}
  }

  _populatePresets() {
    if (!this.elPresetGrid) return;
    this.elPresetGrid.innerHTML = '';
    for (const loc of PRESET_LOCATIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'preset-btn';
      btn.innerHTML = `<strong>${loc.name}</strong><small>${loc.subtitle}</small>`;
      btn.addEventListener('click', () => this._teleportTo(loc));
      this.elPresetGrid.appendChild(btn);
    }
  }

  _toast(msg, ms = 2800) {
    if (!this.elToast || !this.elToastText) return;
    clearTimeout(this._toastTimer);
    if (!msg) {
      this.elToast.classList.add('hidden');
      return;
    }
    this.elToastText.textContent = msg;
    this.elToast.classList.remove('hidden');
    if (ms > 0) {
      this._toastTimer = setTimeout(() => this.elToast?.classList.add('hidden'), ms);
    }
  }

  _toggleView() {
    const mode = this.player.toggleViewMode();
    if (this.elViewModeLabel) this.elViewModeLabel.textContent = mode === '1p' ? '1P' : '3P';
    this.btnViewMode?.classList.toggle('active', mode === '3p');
    this.audio.playToggle(mode === '3p');
  }

  openModal(el) {
    if (!this.hasStarted || !el) return;
    this.elQuestModal?.classList.add('hidden');
    this.elSettingsModal?.classList.add('hidden');
    this.elTeleportModal?.classList.add('hidden');
    el.classList.remove('hidden');
    this.input.setPaused(true);
  }

  openQuestsModal() {
    if (!this.hasStarted) return;
    this._renderQuestPoiList();
    this.openModal(this.elQuestModal);
  }

  closeModals() {
    this.elQuestModal?.classList.add('hidden');
    this.elSettingsModal?.classList.add('hidden');
    this.elTeleportModal?.classList.add('hidden');
    if (this.hasStarted) this.input.setPaused(false);
  }

  _renderQuestPoiList() {
    if (!this.elQuestPoiList) return;
    const nearby = this.mapData.getNearbyPOIs(this.player.latDeg, this.player.lonDeg, null, 3500).slice(0, 40);
    if (this.elQuestModalPoiCount) this.elQuestModalPoiCount.textContent = String(nearby.length);
    this.elQuestPoiList.innerHTML = '';

    if (nearby.length === 0) {
      const div = document.createElement('div');
      div.style.cssText = 'color:#94a3b8;font-size:12.5px;padding:12px;text-align:center;';
      div.textContent = 'Streaming real-world POIs from OpenFreeMap... (or teleport to a town/city!)';
      this.elQuestPoiList.appendChild(div);
      return;
    }

    for (const p of nearby) {
      const row = document.createElement('div');
      row.className = 'poi-row';
      const distStr = p.distM < 1000 ? `${Math.round(p.distM)} m` : `${(p.distM / 1000).toFixed(2)} km`;
      row.innerHTML = `
        <div class="poi-info">
          <span style="font-size:18px;">${p.icon}</span>
          <div>
            <strong>${this._esc(p.name)}</strong>
            <small>${this._esc(p.label)} · ${distStr} away</small>
          </div>
        </div>
        <button class="poi-go-btn" type="button">🎯 Set Quest</button>
      `;
      row.querySelector('.poi-go-btn').addEventListener('click', () => {
        this.closeModals();
        this.quests.setQuestTarget(p, this.player.latDeg, this.player.lonDeg);
      });
      this.elQuestPoiList.appendChild(row);
    }
  }

  _syncQuestHud(q) {
    if (!this.elQuestHud) return;
    this.elQuestHud.classList.toggle('hidden', !q);
    if (!q) return;
    if (this.elQuestHudIcon) this.elQuestHudIcon.textContent = q.icon || '🎯';
    if (this.elQuestHudTitle) this.elQuestHudTitle.textContent = q.name;
    this._updateQuestSubtext(q);
  }

  _updateQuestSubtext(q) {
    if (!q || !this.elQuestHudSub) return;
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const dir = dirs[Math.round(((q.bearingDeg || 0) % 360) / 45) % 8];
    const dStr = q.distM < 1000 ? `${Math.round(q.distM)} m` : `${(q.distM / 1000).toFixed(2)} km`;
    this.elQuestHudSub.textContent = `${q.label} · ${dStr} ${dir} · Follow gold beacon`;
  }

  _esc(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  _startBoot() {
    // Allow optional ?lat=&lon= direct test spawn, otherwise instant known-location check + classic red refusal gate!
    const qs = new URLSearchParams(window.location.search);
    const qLat = parseFloat(qs.get('lat'));
    const qLon = parseFloat(qs.get('lon'));
    if (Number.isFinite(qLat) && Number.isFinite(qLon)) {
      this._enterWorld({ name: 'Custom Location', lat: qLat, lon: qLon, headingDeg: 0 });
      this._reverseGeocode(qLat, qLon);
      return;
    }

    if (!navigator.geolocation) {
      this._showDoxGate(true, 'Geolocation is not supported by this browser.');
      return;
    }

    this._toast('📍 Locating your real position...', 0);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        this._locationGranted = true;
        this._showDoxGate(false);
        this._enterWorld({
          name: 'My Location',
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          headingDeg: 0,
        });
        this._reverseGeocode(pos.coords.latitude, pos.coords.longitude);
      },
      (err) => {
        const hint = err?.code === 1
          ? 'Allow location in your browser address bar, then tap Share My Location.'
          : '';
        this._showDoxGate(true, hint);
      },
      { enableHighAccuracy: false, timeout: 7000, maximumAge: 600000 }
    );
  }

  _showDoxGate(show, sub = '') {
    if (!this.elDoxGate) return;
    if (show && (this.hasStarted || this._locationGranted)) {
      this.elDoxGate.classList.add('hidden');
      return;
    }
    this.elDoxGate.classList.toggle('hidden', !show);
    if (show) {
      this._toast(null);
      this.input.setPaused(true);
      if (this.elDoxSub) {
        this.elDoxSub.textContent = sub;
        this.elDoxSub.classList.toggle('hidden', !sub);
      }
      if (this.btnDoxRetry) this.btnDoxRetry.textContent = '📍 Share My Location';
    }
  }

  _requestLocationFromGesture() {
    if (this.hasStarted || !navigator.geolocation) return;
    if (this.btnDoxRetry) this.btnDoxRetry.textContent = '📡 Requesting location...';
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        this._locationGranted = true;
        this._showDoxGate(false);
        this._enterWorld({
          name: 'My Location',
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          headingDeg: 0,
        });
        this._reverseGeocode(pos.coords.latitude, pos.coords.longitude);
      },
      () => this._showDoxGate(true, 'Allow location in your browser address bar, then tap Share My Location.'),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 600000 }
    );
  }

  _enterWorld(loc) {
    this.hasStarted = true;
    this.currentPlaceName = loc.name || 'My Location';
    if (this.elPlaceName) this.elPlaceName.textContent = this.currentPlaceName;
    this.elTopHud?.classList.remove('hidden');
    this.elSubbar?.classList.remove('hidden');
    this.closeModals();
    this._teleportTo(loc, false);
    this._toast('🚀 WalkTheWorld V2 Engine Live — Streaming Google 3D + OpenFreeMap Vector Data!', 3600);
  }

  _teleportTo(loc, playSound = true) {
    this.closeModals();
    this.currentPlaceName = loc.name || 'Explorer Spot';
    if (this.elPlaceName) this.elPlaceName.textContent = this.currentPlaceName;
    this.player.teleport(loc.lat, loc.lon, loc.headingDeg || 0);
    this.weather.maybeFetchForLocation(loc.lat, loc.lon, true);
    if (playSound) this.audio.playTeleport();
  }

  async _reverseGeocode(lat, lon) {
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=json&zoom=14&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`,
        { headers: { Accept: 'application/json' } }
      );
      if (!res.ok) return;
      const d = await res.json();
      const a = d?.address;
      if (!a) return;
      const p1 = a.neighbourhood || a.suburb || a.city || a.town || a.village;
      const p2 = a.city && p1 !== a.city ? a.city : a.country;
      const lbl = [p1, p2].filter(Boolean).join(', ');
      if (lbl && this.currentPlaceName === 'My Location') {
        this.currentPlaceName = lbl;
        if (this.elPlaceName) this.elPlaceName.textContent = lbl;
      }
    } catch {}
  }

  async _searchPlace() {
    const q = (this.inputSearchPlace?.value || '').trim();
    if (!q) return;
    if (this.elSearchFeedback) {
      this.elSearchFeedback.textContent = 'Searching real-world map...';
      this.elSearchFeedback.classList.remove('hidden');
    }
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`,
        { headers: { Accept: 'application/json' } }
      );
      const arr = await res.json();
      if (!Array.isArray(arr) || arr.length === 0) {
        if (this.elSearchFeedback) this.elSearchFeedback.textContent = 'Location not found — try another city or landmark.';
        return;
      }
      const hit = arr[0];
      this.elSearchFeedback?.classList.add('hidden');
      this._teleportTo({
        name: (hit.display_name || q).split(',').slice(0, 2).join(', '),
        lat: parseFloat(hit.lat),
        lon: parseFloat(hit.lon),
        headingDeg: 0,
      });
    } catch {
      if (this.elSearchFeedback) this.elSearchFeedback.textContent = 'Search failed — please try again.';
    }
  }

  _teleportToGps() {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        this._teleportTo({ name: 'My Location', lat: pos.coords.latitude, lon: pos.coords.longitude, headingDeg: 0 });
        this._reverseGeocode(pos.coords.latitude, pos.coords.longitude);
      },
      () => this._toast('Could not read GPS location.', 2400),
      { enableHighAccuracy: true, timeout: 9000 }
    );
  }

  _startLoop() {
    let lastMs = performance.now();
    let fpsFrames = 0;
    let fpsTimer = 0;
    let hudTimer = 0;
    let mapRefreshTimer = 0;

    const tick = (now) => {
      requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - lastMs) / 1000);
      lastMs = now;

      if (!this.hasStarted) {
        this.engine.render();
        return;
      }

      const inputState = this.input.pollFrameInput();
      this.physics.step(dt);
      this.player.update(dt, inputState);
      this.engine.update(dt, this.player.latDeg, this.player.lonDeg, this.player.localPos, this.player.scale);
      this.water.update(dt, this.player.localPos, this.player.scale);
      this.weather.update(dt, this.player.localPos, this.player.scale);
      this.quests.update(dt, this.player.latDeg, this.player.lonDeg, this.player.elevationM, this.player.scale);
      this.engine.render();

      fpsFrames++;
      fpsTimer += dt;
      if (fpsTimer >= 0.45) {
        const fps = Math.round(fpsFrames / fpsTimer);
        if (this.elFps) {
          this.elFps.textContent = `${fps} FPS`;
          this.elFps.classList.toggle('fps-med', fps >= 25 && fps < 48);
          this.elFps.classList.toggle('fps-low', fps < 25);
        }
        fpsFrames = 0;
        fpsTimer = 0;
      }

      hudTimer += dt;
      if (hudTimer >= 0.1) {
        hudTimer = 0;
        const t = this.player.getTelemetry();
        if (this.elHeadingDir) this.elHeadingDir.textContent = t.headingDir;
        if (this.elHeadingDeg) this.elHeadingDeg.textContent = `${t.headingDeg}°`;

        if (this.elSurfacePill) {
          const sf = t.surface;
          if (this.elSurfaceIcon) this.elSurfaceIcon.textContent = sf.icon;
          if (this.elSurfaceLabel) this.elSurfaceLabel.textContent = sf.ready ? sf.label : 'Syncing map...';
          this.elSurfacePill.classList.toggle('is-water', sf.isWater);
          this.elSurfacePill.classList.toggle('is-forest', sf.isForest);
          this.elSurfacePill.classList.toggle('is-road', sf.isRoad);
        }

        if (this.quests.activeQuest) {
          this._updateQuestSubtext(this.quests.activeQuest);
        }

        if (this._elDebugHud) {
          const p = this.player;
          if (p.hasGroundLock && p.localPos.y < this._debugMinY) this._debugMinY = p.localPos.y;
          const sunDeg = (this.engine.getSunElevRad() * 180 / Math.PI).toFixed(1);
          const unlitN = this.engine._unlitTileMaterials?.size || 0;
          const tint = this.engine._unlitTerrainTint;
          this._elDebugHud.textContent =
            `lat=${p.latDeg.toFixed(6)} lon=${p.lonDeg.toFixed(6)} hdg=${t.headingDeg} pitch=${Math.round((p.pitchRad * 180) / Math.PI)}\n` +
            `scale=${p.scale.toFixed(2)} localY=${p.localPos.y.toFixed(1)} minY=${Number.isFinite(this._debugMinY) ? this._debugMinY.toFixed(1) : 'wait'} camY=${this.engine.camera.position.y.toFixed(1)}\n` +
            `lock=${p.hasGroundLock ? 1 : 0} gnd=${p.isGrounded ? 1 : 0} tiles=${this.engine.tilesLoadedCount} sun=${sunDeg}d unlit=${unlitN} tint=${tint.r.toFixed(2)},${tint.g.toFixed(2)},${tint.b.toFixed(2)}`;
        }

        if (this.infoExpanded) {
          if (this.elPlayerHeight) this.elPlayerHeight.textContent = t.heightText;
          if (this.elSpeed) this.elSpeed.textContent = t.speedText;
          if (this.elSteps) this.elSteps.textContent = t.steps.toLocaleString();
          if (this.elElevation) this.elElevation.textContent = `${t.elevationM} m`;
          if (this.elSurfaceDetail) this.elSurfaceDetail.textContent = `${t.surface.icon} ${t.surface.label}`;
          if (this.elPoiCount) this.elPoiCount.textContent = String(this.mapData.pois.length);
          if (this.elPhysicsState) this.elPhysicsState.textContent = this.physics.ready ? 'Rapier3D WASM' : 'Analytical';
          if (this.elWeather) this.elWeather.textContent = this.weather.getSummary();
        }
      }

      mapRefreshTimer += dt;
      if (mapRefreshTimer >= 2.0) {
        mapRefreshTimer = 0;
        this.mapData.updateForLocation(this.player.latDeg, this.player.lonDeg);
        this.weather.maybeFetchForLocation(this.player.latDeg, this.player.lonDeg);
      }
    };

    requestAnimationFrame(tick);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.walkTheWorldV2 = new WalkTheWorldV2App();
});
