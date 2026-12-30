/**
 * WalkTheWorld V2 — Full Ground-Up Next-Gen Application Orchestrator
 *
 * Unifies:
 *   - Three.js WebGL2 + Google Photorealistic 3D Tiles + Rapier3D WASM
 *   - OpenFreeMap Pixel-Exact Water/Forest/Road/Building & Live Real-World POI Quests
 *   - Single Public Multiplayer World + Global Chat (T/Esc) + Proximity Voice + Google Sign-In/Faces
 *   - Real 3D Physics Backpack (8 clickable 3D items + Drone Take-Out/Set-Down animation)
 *   - Drivable Rough Beat-Up Cars (roadside vector spawn) & 100 km/h Progress-2 Boats (shoreline spawn, under-bridge!)
 *   - Full-Acro FPV Drones + Glowing 4-Stage Trails + Remote Drone Visibility
 *   - Human-Scale Physics Combat (Right-Hook Punch, 4 Recoil Weapons, 10s Holster Lock, Proximity HP Bar)
 *   - 10-Min King of the Hill (KOTH) Events + House Interiors (Doors, Exact Rooms, Windows, Beds, 3D Shelves)
 *   - Freehand 3D Graffiti, Pinpoint Night Lights (<70km fade), Country Borders, Gamepad Calibration & AR Mode!
 */

import { PLAYER_COLORS, PRESET_LOCATIONS, STORAGE_KEYS } from './config.js?v=6';
import { WorldEngine } from './engine.js?v=5';
import { WorldMapDataEngine } from './mapdata.js?v=6';
import { PhysicsEngine } from './physics.js';
import { WaterSystem } from './water.js?v=5';
import { WeatherSystem } from './weather.js?v=5';
import { HumanAvatarV2 } from './avatar.js?v=6';
import { PlayerControllerV2 } from './player.js?v=3';
import { InputControllerV2 } from './controls.js?v=6';
import { QuestSystem } from './quests.js';
import { SoundEngineV2 } from './audio.js?v=6';
import { GoogleAuthManagerV2 } from './auth.js?v=6';
import { MultiplayerManagerV2 } from './multiplayer.js?v=6';
import { Backpack3DV2 } from './backpack3d.js?v=6';
import { CarSystemV2 } from './cars.js?v=6';
import { BoatSystemV2 } from './boats.js?v=6';
import { FpvDroneV2 } from './drone.js?v=6';
import { CombatSystemV2 } from './combat.js?v=6';
import { KothSystemV2 } from './koth.js?v=6';
import { HouseInteriorSystemV2 } from './interiors.js?v=6';
import { GraffitiSystemV2 } from './graffiti.js?v=6';
import { WorldEffectsV2 } from './worldfx.js?v=6';
import { GamepadControllerV2 } from './gamepad.js?v=6';
import { ArModeV2 } from './ar.js?v=6';

class WalkTheWorldV2App {
  constructor() {
    this.viewport = document.getElementById('viewport');
    this.audio = new SoundEngineV2();
    this.physics = new PhysicsEngine();
    this.engine = new WorldEngine(this.viewport);
    this.mapData = new WorldMapDataEngine({
      onMapDataReady: ({ poiCount }) => {
        if (this.elPoiCount) this.elPoiCount.textContent = String(poiCount);
        if (!this.elQuestModal?.classList.contains('hidden')) this._renderQuestPoiList();
      },
    });
    this.water = new WaterSystem(this.engine, this.mapData);
    this.weather = new WeatherSystem(this.engine, this.water);
    this.worldFx = new WorldEffectsV2(this.engine);
    this.avatar = new HumanAvatarV2(this.engine.scene);
    this.player = new PlayerControllerV2(this.engine, this.avatar, this.mapData, this.water, this.audio);
    this.gamepad = new GamepadControllerV2();

    this.auth = new GoogleAuthManagerV2({
      onAuthChange: (user) => this._onGoogleAuthChange(user),
    });

    this.mp = new MultiplayerManagerV2(this.engine, {
      onStatusChange: (conn, count) => this._syncMpCount(count),
      onPeersChange: (count) => {
        this._syncMpCount(count);
        if (!this.elMpModal?.classList.contains('hidden')) this._renderPeerList();
      },
      onChatMessage: (msg) => this._renderChatMessage(msg),
      onCombatEvent: (evt) => this.combat.handleRemoteCombatEvent(evt),
      onKothEvent: (evt) => this.koth.handleRemoteEvent(evt),
      onGraffitiStroke: (stroke) => this.graffiti.handleRemoteStroke(stroke),
    });

    this.quests = new QuestSystem(this.engine, this.mapData, this.audio, {
      onQuestChange: (q) => this._syncQuestHud(q),
      onQuestComplete: (done, sheckles) => {
        if (this.elShecklesVal) this.elShecklesVal.textContent = String(sheckles);
        this._toast(`🎉 Arrived at ${done.icon} ${done.name}! +1 🪙 Sheckle!`, 4200);
      },
      onFeedback: (msg) => this._toast(msg, 3200),
    });

    this.cars = new CarSystemV2(this.engine, this.mapData, this.player, this.audio);
    this.boats = new BoatSystemV2(this.engine, this.mapData, this.water, this.player, this.audio);
    this.drone = new FpvDroneV2(this.engine, this.player, this.audio, {
      onStateChange: (flying) => {
        this._toast(flying ? '🛸 Full-Acro FPV Drone launched! W/S Throttle · A/D Yaw · Arrows/Mouse Pitch/Roll · Q/E Tilt' : '🛸 Drone landed', 3600);
      },
    });
    this.interiors = new HouseInteriorSystemV2(this.engine, this.mapData, this.player, this.audio, {
      onToast: (m, d) => this._toast(m, d),
      onShelfChanged: (ids) => this.backpack.setStoredItems(ids),
      onModalToggle: (open) => {
        if (open) this.input.setPaused(true);
        else if (this.hasStarted) this.input.setPaused(false);
      },
    });
    this.graffiti = new GraffitiSystemV2(this.engine, this.mp, this.audio, {
      onStateChange: (on) => {
        if (on) this._toast('🎨 Freehand 3D Graffiti ON — Click canvas to lock mouse, hold Left-Click to spray!', 3000);
      },
    });
    this.combat = new CombatSystemV2(this.engine, this.player, this.mp, this.mapData, this.audio, {
      onToast: (m, d) => this._toast(m, d),
      getBedSpawn: () => this.interiors.getBedSpawn(),
      onRespawnAt: (loc) => {
        this._teleportTo(loc, true);
        if (loc.exactFloor && Number.isFinite(loc.alt)) {
          this.player.localPos.y = loc.alt;
          this.player.hasGroundLock = true;
          this.player.isGrounded = true;
        }
      },
    });
    this.koth = new KothSystemV2(this.engine, this.player, this.mp, this.audio, {
      onWinSheckle: (place) => {
        this.quests.sheckles++;
        try { localStorage.setItem(STORAGE_KEYS.SHECKLES, String(this.quests.sheckles)); } catch {}
        if (this.elShecklesVal) this.elShecklesVal.textContent = String(this.quests.sheckles);
        this._toast(`👑 You won King of the Hill at ${place}! +1 🪙 Sheckle!`, 4800);
      },
    });
    this.ar = new ArModeV2(this.engine, this.player, {
      onToast: (m, d) => this._toast(m, d),
    });
    this.backpack = new Backpack3DV2(this.engine, this.player, this.audio, {
      onStateChange: (open) => {
        this.btnBackpack?.classList.toggle('active', open);
      },
      onSelectItem: (id, deployPos) => this._onBackpackItemSelected(id, deployPos),
    });
    this.backpack.setStoredItems(this.interiors.getStoredItemIds());

    this.hasStarted = false;
    this.infoExpanded = false;
    this.chatOpen = false;
    this.currentPlaceName = 'My Location';
    this._locationGranted = false;
    this._toastTimer = null;
    this._nearbyInteract = null;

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
      onLook: (dYaw, dPitch) => {
        if (!this.backpack.isOpen() && !this.drone.active) {
          this.player.addLookDelta(dYaw, dPitch);
        }
      },
      onToggleView: () => this._toggleView(),
      onSnapGround: () => {
        const ok = this.player.snapToGround();
        if (!ok) this._toast('Wait a second for 3D tiles below you to load...', 2200);
      },
      onOpenTeleport: () => this.openModal(this.elTeleportModal),
      onOpenQuests: () => this.openQuestsModal(),
      onOpenChat: () => this.openChat(),
      onToggleBackpack: () => {
        if (this.drone.active) { this.drone.stop(); return; }
        this.backpack.toggle();
      },
      onInteract: () => this._handleInteract(),
      onReload: () => this.combat.reload(),
      onPrimaryAction: () => this._handlePrimaryPress(),
      onPrimaryDown: () => {
        if (this.graffiti.active) this.graffiti.setSpraying(true);
        else if (this.interiors.buildMode) this.interiors.tryPlaceAtAim();
        else this.combat.tryAttack();
      },
      onPrimaryUp: () => {
        if (this.graffiti.active) this.graffiti.setSpraying(false);
      },
      shouldBlockPointerLock: () => this.backpack.isOpen() || this.chatOpen,
      onScaleStep: (factor) => {
        if (this.cars.isDriving() || this.boats.isBoating() || this.drone.active) return;
        if (this.combat.isSizeChangeLocked()) {
          const sec = this.combat.getSizeLockRemainingSec();
          this._toast(`🔒 Holster weapon & wait ${sec}s before changing size!`, 1800);
          return;
        }
        this.player.scaleBy(factor);
        this.audio.playScaleShift(factor > 1);
      },
    });

    this._bindUI();
    this._hydrateSettings();
    this._applyProfileToAvatar();
    this._populatePresets();
    this._startBoot();
    this._startLoop();
  }

  _onBackpackItemSelected(id, deployPos = null) {
    // Exit conflicting modes cleanly
    if (id !== 'spraycan' && this.graffiti.active) this.graffiti.setActive(false);
    if (id !== 'door' && this.interiors.buildMode) this.interiors.setBuildMode(null);

    if (id === 'drone') {
      if (this.cars.isDriving()) this.cars.exitCar();
      if (this.boats.isBoating()) this.boats.exitBoat();
      this.drone.start(deployPos, this.input.shouldShowTouchUI());
    } else if (id === 'jetpack') {
      const on = this.player.toggleFlyMode();
      this.audio.playToggle(on);
      this._toast(on ? '🚀 Fly Jetpack ON — Space up, C down' : '🚶 Fly Jetpack OFF', 2400);
    } else if (id === 'spraycan') {
      this.graffiti.setActive(!this.graffiti.active);
    } else if (id === 'door') {
      this.interiors.setBuildMode(this.interiors.buildMode ? null : 'door');
    } else if (['pistol', 'smg', 'rifle', 'shotgun'].includes(id)) {
      this.combat.equipWeapon(this.combat.weaponId === id ? 'fists' : id);
    }
  }

  _handlePrimaryPress() {
    if (this.interiors.buildMode) this.interiors.tryPlaceAtAim();
    else this.combat.tryAttack();
  }

  _handleInteract() {
    if (this.drone.active) { this.drone.stop(); return; }
    if (this.cars.isDriving()) {
      this.cars.exitCar();
      this.input.setDrivingUi(false);
      this._toast('🚗 Exited car', 1600);
      return;
    }
    if (this.boats.isBoating()) {
      this.boats.exitBoat();
      this.input.setDrivingUi(false);
      this._toast('🚤 Exited Progress-2 boat', 1600);
      return;
    }
    if (!this._nearbyInteract) return;
    if (this._nearbyInteract.type === 'car') {
      if (this.cars.enterCar(this._nearbyInteract.target)) {
        this.input.setDrivingUi(true);
        this._toast('🚗 Driving beater car — W gas, S brake/rev, A/D steer, E exit', 2800);
      }
    } else if (this._nearbyInteract.type === 'boat') {
      if (this.boats.enterBoat(this._nearbyInteract.target)) {
        this.input.setDrivingUi(true);
        this._toast('🚤 Progress-2 Boat (100 km/h) — W throttle, A/D steer, E exit', 2800);
      }
    } else {
      this.interiors.interact(this._nearbyInteract);
    }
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
    this.elInteractPill = document.getElementById('interactPill');

    this.btnLocation = document.getElementById('btnLocation');
    this.btnBackpack = document.getElementById('btnBackpack');
    this.btnQuests = document.getElementById('btnQuests');
    this.btnMultiplayer = document.getElementById('btnMultiplayer');
    this.elMpCountBadge = document.getElementById('mpCountBadge');
    this.btnVoiceToggle = document.getElementById('btnVoiceToggle');
    this.elVoiceIcon = document.getElementById('voiceIconLabel');
    this.btnArMode = document.getElementById('btnArMode');
    this.btnViewMode = document.getElementById('btnViewMode');
    this.elViewModeLabel = document.getElementById('viewModeLabel');
    this.btnAudioMute = document.getElementById('btnAudioMute');
    this.elAudioMuteLabel = document.getElementById('audioMuteLabel');
    this.btnSettings = document.getElementById('btnSettings');
    this.btnFullscreen = document.getElementById('btnFullscreen');
    this.btnChatOpen = document.getElementById('btnChatOpen');

    // Chat
    this.elChatPanel = document.getElementById('chatPanel');
    this.elChatLog = document.getElementById('chatLog');
    this.elChatForm = document.getElementById('chatForm');
    this.elChatInput = document.getElementById('chatInput');

    // Modals
    this.elQuestModal = document.getElementById('questModal');
    this.btnCloseQuests = document.getElementById('btnCloseQuests');
    this.elQuestPoiList = document.getElementById('questPoiList');
    this.elQuestModalPoiCount = document.getElementById('questModalPoiCount');

    this.elMpModal = document.getElementById('mpModal');
    this.btnCloseMp = document.getElementById('btnCloseMp');
    this.elMpModalOnline = document.getElementById('mpModalOnline');
    this.inputPlayerName = document.getElementById('inputPlayerName');
    this.elMpColorSwatches = document.getElementById('mpColorSwatches');
    this.elMpPeerList = document.getElementById('mpPeerList');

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
    this.checkCountryBorders = document.getElementById('checkCountryBorders');
    this.checkHeadBob = document.getElementById('checkHeadBob');
    this.checkForceTouch = document.getElementById('checkForceTouch');

    // Gamepad calibration controls
    this.elGpStatus = document.getElementById('gpStatusLabel');
    this.elGpDotL = document.getElementById('gpDotL');
    this.elGpDotR = document.getElementById('gpDotR');
    this.sliderGpDz = document.getElementById('sliderGpDeadzone');
    this.elGpDzLabel = document.getElementById('gpDzLabel');
    document.getElementById('btnGpCalCenter')?.addEventListener('click', () => {
      const ok = this.gamepad.calibrateCenter();
      this._toast(ok ? '🎮 Controller neutral center calibrated!' : 'Connect a controller & press any button first!', 2400);
    });
    document.getElementById('btnGpCalReset')?.addEventListener('click', () => {
      this.gamepad.resetCalibration();
      if (this.sliderGpDz) this.sliderGpDz.value = '0.12';
      if (this.elGpDzLabel) this.elGpDzLabel.textContent = '0.12';
      this._toast('🎮 Controller calibration reset', 2000);
    });
    this.sliderGpDz?.addEventListener('input', () => {
      const v = parseFloat(this.sliderGpDz.value) || 0.12;
      if (this.elGpDzLabel) this.elGpDzLabel.textContent = v.toFixed(2);
      this.gamepad.setDeadzone(v);
    });

    this.elTeleportModal = document.getElementById('teleportModal');
    this.btnCloseTeleport = document.getElementById('btnCloseTeleport');
    this.searchForm = document.getElementById('searchForm');
    this.inputSearchPlace = document.getElementById('inputSearchPlace');
    this.elSearchFeedback = document.getElementById('searchFeedback');
    this.btnMyGps = document.getElementById('btnMyGps');
    this.btnSnapGround = document.getElementById('btnSnapGround');
    this.elPresetGrid = document.getElementById('presetGrid');

    // HUD buttons
    this.btnDoxRetry?.addEventListener('click', () => this._requestLocationFromGesture());
    this.btnLocation?.addEventListener('click', () => this.openModal(this.elTeleportModal));
    this.btnBackpack?.addEventListener('click', () => this.backpack.toggle());
    this.btnQuests?.addEventListener('click', () => this.openQuestsModal());
    this.btnMultiplayer?.addEventListener('click', () => this.openMpModal());
    this.btnVoiceToggle?.addEventListener('click', async () => {
      const on = await this.mp.toggleProximityVoice();
      this.btnVoiceToggle.classList.toggle('active', on);
      if (this.elVoiceIcon) this.elVoiceIcon.textContent = on ? '🗣️' : '🎙️';
      this._toast(on ? '🎙️ Proximity Voice ON (140 m radius)' : '🎙️ Proximity Voice OFF', 2200);
    });
    this.btnArMode?.addEventListener('click', async () => {
      const on = await this.ar.toggle();
      this.btnArMode.classList.toggle('active', on);
    });
    this.btnViewMode?.addEventListener('click', () => this._toggleView());
    this.btnSettings?.addEventListener('click', () => this.openModal(this.elSettingsModal));
    this.btnAudioMute?.addEventListener('click', () => {
      const m = this.audio.toggleMute();
      if (this.elAudioMuteLabel) this.elAudioMuteLabel.textContent = m ? '🔇' : '🔊';
      try { localStorage.setItem(STORAGE_KEYS.AUDIO_MUTED, m ? '1' : '0'); } catch {}
      this._saveAccountSettings();
    });
    this.btnInfoToggle?.addEventListener('click', () => {
      this.infoExpanded = !this.infoExpanded;
      this.elTelemetry?.classList.toggle('hidden', !this.infoExpanded);
      this.btnInfoToggle.classList.toggle('active', this.infoExpanded);
      if (this.elInfoChevron) this.elInfoChevron.textContent = this.infoExpanded ? '▴' : '▾';
    });
    this.btnChatOpen?.addEventListener('click', () => this.openChat());
    this.btnFullscreen?.addEventListener('click', async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
      } catch {}
    });
    this.elInteractPill?.addEventListener('click', () => this._handleInteract());
    this.btnCancelQuest?.addEventListener('click', () => this.quests.clearQuest());

    this.btnCloseQuests?.addEventListener('click', () => this.closeModals());
    this.btnCloseMp?.addEventListener('click', () => this.closeModals());
    this.btnCloseSettings?.addEventListener('click', () => this.closeModals());
    this.btnCloseTeleport?.addEventListener('click', () => this.closeModals());

    // Chat submit & Esc close!
    this.elChatForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      const txt = (this.elChatInput?.value || '').trim();
      if (txt) this.mp.sendChat(txt);
      if (this.elChatInput) this.elChatInput.value = '';
      this.closeChat();
    });
    this.elChatInput?.addEventListener('keydown', (e) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.closeChat();
      }
    });

    // Multiplayer profile & Google Auth UI
    this.inputPlayerName?.addEventListener('change', () => {
      const val = (this.inputPlayerName.value || '').trim();
      if (val) this.mp.setProfile({ name: val, isCustom: true });
    });
    if (this.elMpColorSwatches) {
      this.elMpColorSwatches.innerHTML = '';
      for (const c of PLAYER_COLORS) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'color-swatch' + (c.hex === this.mp.playerColor ? ' active' : '');
        b.style.background = c.hex;
        b.title = c.name;
        b.addEventListener('click', () => {
          this.mp.setProfile({ color: c.hex });
          this.avatar.setJacketColor(c.hex);
          for (const el of this.elMpColorSwatches.children) el.classList.remove('active');
          b.classList.add('active');
        });
        this.elMpColorSwatches.appendChild(b);
      }
    }
    document.getElementById('btnSaveGoogleCid')?.addEventListener('click', () => {
      const cid = (document.getElementById('inputGoogleClientId')?.value || '').trim();
      this.auth.setClientId(cid);
      this._renderGoogleAuthUi();
    });
    document.getElementById('btnGoogleSignOut')?.addEventListener('click', () => this.auth.signOut());

    for (const btn of document.querySelectorAll('.quest-quick-btn')) {
      btn.addEventListener('click', () => {
        const cat = btn.dataset.cat || null;
        this.closeModals();
        this.quests.startNearestQuest(this.player.latDeg, this.player.lonDeg, cat);
      });
    }

    // Settings listeners (auto-save to Google account if signed in!)
    this.selectSpeedMult?.addEventListener('change', () => {
      this.player.speedMultiplier = parseFloat(this.selectSpeedMult.value) || 1.0;
      this._saveAccountSettings();
    });
    this.selectQuality?.addEventListener('change', () => {
      this.engine.setQuality(this.selectQuality.value);
      try { localStorage.setItem(STORAGE_KEYS.QUALITY, this.selectQuality.value); } catch {}
      this._saveAccountSettings();
    });
    this.sliderFov?.addEventListener('input', () => {
      const deg = parseInt(this.sliderFov.value, 10) || 90;
      if (this.elFovLabel) this.elFovLabel.textContent = `${deg}°`;
      this.engine.setFov(deg);
      try { localStorage.setItem(STORAGE_KEYS.FOV, String(deg)); } catch {}
      this._saveAccountSettings();
    });
    this.sliderSensitivity?.addEventListener('input', () => {
      const v = Math.max(0.2, Math.min(3.0, parseFloat(this.sliderSensitivity.value) || 1.0));
      if (this.elSensLabel) this.elSensLabel.textContent = `${v.toFixed(1)}×`;
      this.input.setLookSensitivity(v);
      try { localStorage.setItem(STORAGE_KEYS.LOOK_SENSITIVITY, v.toFixed(1)); } catch {}
      this._saveAccountSettings();
    });
    this.sliderCloudTrans?.addEventListener('input', () => {
      const pct = parseInt(this.sliderCloudTrans.value, 10);
      if (this.elCloudTransLabel) this.elCloudTransLabel.textContent = `${pct}%`;
      this.weather.setCloudTransparency(pct);
      try { localStorage.setItem(STORAGE_KEYS.CLOUD_TRANSPARENCY, String(pct)); } catch {}
      this._saveAccountSettings();
    });
    this.checkCloudPrecip?.addEventListener('change', () => {
      this.weather.setShowPrecipColors(this.checkCloudPrecip.checked);
      try { localStorage.setItem(STORAGE_KEYS.CLOUD_PRECIP_COLORS, this.checkCloudPrecip.checked ? '1' : '0'); } catch {}
      this._saveAccountSettings();
    });
    this.checkCountryBorders?.addEventListener('change', () => {
      this.worldFx.setShowCountryBorders(this.checkCountryBorders.checked);
      try { localStorage.setItem(STORAGE_KEYS.COUNTRY_BORDERS, this.checkCountryBorders.checked ? '1' : '0'); } catch {}
      this._saveAccountSettings();
    });
    this.checkHeadBob?.addEventListener('change', () => {
      this.player.headBobEnabled = this.checkHeadBob.checked;
      this._saveAccountSettings();
    });
    this.checkForceTouch?.addEventListener('change', () => {
      this.input.setForceTouch(this.checkForceTouch.checked);
    });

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
        if (this.chatOpen) { this.closeChat(); return; }
        if (this.backpack.isOpen()) { this.backpack.close(); return; }
        if (this.drone.active) { this.drone.stop(); return; }
        this.closeModals();
      }
    }, true);
  }

  _collectSettings() {
    return {
      fov: this.engine.fovDeg,
      sens: this.input.lookSensitivity,
      cloudTrans: this.weather.transparencyPct,
      cloudPrecip: this.weather.showPrecipColors,
      countryBorders: this.worldFx.showBorders,
      quality: this.engine.quality,
      headBob: this.player.headBobEnabled,
      muted: this.audio.muted,
    };
  }

  _saveAccountSettings() {
    if (this.auth.isSignedIn()) {
      this.auth.saveAccountSettings(this._collectSettings());
    }
  }

  _applySettingsObj(s) {
    if (!s) return;
    if (Number.isFinite(s.fov)) {
      this.engine.setFov(s.fov);
      if (this.sliderFov) this.sliderFov.value = String(s.fov);
      if (this.elFovLabel) this.elFovLabel.textContent = `${s.fov}°`;
    }
    if (Number.isFinite(s.sens)) {
      this.input.setLookSensitivity(s.sens);
      if (this.sliderSensitivity) this.sliderSensitivity.value = s.sens.toFixed(1);
      if (this.elSensLabel) this.elSensLabel.textContent = `${s.sens.toFixed(1)}×`;
    }
    if (Number.isFinite(s.cloudTrans)) {
      this.weather.setCloudTransparency(s.cloudTrans);
      if (this.sliderCloudTrans) this.sliderCloudTrans.value = String(s.cloudTrans);
      if (this.elCloudTransLabel) this.elCloudTransLabel.textContent = `${s.cloudTrans}%`;
    }
    if (typeof s.cloudPrecip === 'boolean') {
      this.weather.setShowPrecipColors(s.cloudPrecip);
      if (this.checkCloudPrecip) this.checkCloudPrecip.checked = s.cloudPrecip;
    }
    if (typeof s.countryBorders === 'boolean') {
      this.worldFx.setShowCountryBorders(s.countryBorders);
      if (this.checkCountryBorders) this.checkCountryBorders.checked = s.countryBorders;
    }
    if (s.quality) {
      this.engine.setQuality(s.quality);
      if (this.selectQuality) this.selectQuality.value = s.quality;
    }
    if (typeof s.muted === 'boolean') {
      this.audio.setMuted(s.muted);
      if (this.elAudioMuteLabel) this.elAudioMuteLabel.textContent = s.muted ? '🔇' : '🔊';
    }
  }

  _hydrateSettings() {
    try {
      const acct = this.auth.loadAccountSettings();
      if (acct) {
        this._applySettingsObj(acct);
        return;
      }
      this._applySettingsObj({
        fov: parseInt(localStorage.getItem(STORAGE_KEYS.FOV), 10),
        sens: parseFloat(localStorage.getItem(STORAGE_KEYS.LOOK_SENSITIVITY)),
        cloudTrans: parseInt(localStorage.getItem(STORAGE_KEYS.CLOUD_TRANSPARENCY), 10),
        cloudPrecip: localStorage.getItem(STORAGE_KEYS.CLOUD_PRECIP_COLORS) === '1',
        countryBorders: localStorage.getItem(STORAGE_KEYS.COUNTRY_BORDERS) === '1',
        quality: localStorage.getItem(STORAGE_KEYS.QUALITY) || undefined,
        muted: localStorage.getItem(STORAGE_KEYS.AUDIO_MUTED) === '1',
      });
      if (this.sliderGpDz) this.sliderGpDz.value = String(this.gamepad.cal.deadzone);
      if (this.elGpDzLabel) this.elGpDzLabel.textContent = this.gamepad.cal.deadzone.toFixed(2);
    } catch {}
  }

  _onGoogleAuthChange(user) {
    this._applyProfileToAvatar();
    this._renderGoogleAuthUi();
    if (user) {
      const saved = this.auth.loadAccountSettings();
      if (saved) this._applySettingsObj(saved);
      else this._saveAccountSettings();
      this._toast(`✅ Signed in as ${user.name} — settings synced & face photo applied!`, 3200);
    }
  }

  _applyProfileToAvatar() {
    this.avatar.setJacketColor(this.mp.playerColor);
    const u = this.auth.getUser();
    if (u) {
      if (u.name && !this.mp.isCustomName) this.mp.setProfile({ name: u.name, isCustom: false });
      this.mp.setProfile({ photoUrl: u.picture || '' });
      this.avatar.setProfilePhoto(u.picture || '');
    } else {
      this.mp.setProfile({ photoUrl: '' });
      this.avatar.setProfilePhoto('');
    }
  }

  _renderGoogleAuthUi() {
    const u = this.auth.getUser();
    const outEl = document.getElementById('googleSignedOutArea');
    const inEl = document.getElementById('googleSignedInArea');
    const cidIn = document.getElementById('inputGoogleClientId');
    if (cidIn && this.auth.clientId) cidIn.value = this.auth.clientId;
    if (u) {
      outEl?.classList.add('hidden');
      inEl?.classList.remove('hidden');
      const img = document.getElementById('googleUserImg');
      const nm = document.getElementById('googleUserName');
      if (img) img.src = u.picture || '';
      if (nm) nm.textContent = u.name || u.email || 'Google Explorer';
    } else {
      inEl?.classList.add('hidden');
      outEl?.classList.remove('hidden');
      const slot = document.getElementById('googleSignInBtnSlot');
      if (slot && this.auth.hasClientId()) {
        this.auth.renderSignInButton(slot);
      } else if (slot) {
        slot.innerHTML = '<small style="color:#94a3b8;font-size:11px;">Paste a Google OAuth Web Client ID below to enable 1-click Sign in with Google.</small>';
      }
    }
  }

  _syncMpCount(count) {
    if (this.elMpCountBadge) this.elMpCountBadge.textContent = String(count);
    if (this.elMpModalOnline) this.elMpModalOnline.textContent = String(count);
  }

  openChat() {
    if (!this.hasStarted) return;
    this.chatOpen = true;
    this.elChatPanel?.classList.remove('hidden');
    this.elChatPanel?.classList.add('open');
    this.elChatForm?.classList.remove('hidden');
    this.input.setPaused(true);
    setTimeout(() => this.elChatInput?.focus(), 20);
  }

  closeChat() {
    this.chatOpen = false;
    this.elChatPanel?.classList.remove('open');
    this.elChatForm?.classList.add('hidden');
    this.elChatInput?.blur();
    if (this.hasStarted) this.input.setPaused(false);
  }

  _renderChatMessage(msg) {
    if (!this.elChatLog) return;
    this.elChatPanel?.classList.remove('hidden');
    const div = document.createElement('div');
    div.className = 'chat-line';
    div.innerHTML = `<strong style="color:${this._esc(msg.color || '#38bdf8')}">${this._esc(msg.name)}:</strong><span>${this._esc(msg.text)}</span>`;
    this.elChatLog.appendChild(div);
    while (this.elChatLog.children.length > 40) this.elChatLog.removeChild(this.elChatLog.firstChild);
    this.elChatLog.scrollTop = this.elChatLog.scrollHeight;
  }

  openMpModal() {
    if (!this.hasStarted) return;
    if (this.inputPlayerName) this.inputPlayerName.value = this.mp.playerName;
    this._renderGoogleAuthUi();
    this._renderPeerList();
    this.openModal(this.elMpModal);
  }

  _renderPeerList() {
    if (!this.elMpPeerList) return;
    const peers = this.mp.getPeerList(this.player.latDeg, this.player.lonDeg);
    this.elMpPeerList.innerHTML = '';
    if (peers.length === 0) {
      const d = document.createElement('div');
      d.style.cssText = 'color:#94a3b8;font-size:12.5px;padding:12px;text-align:center;';
      d.textContent = 'You are live in the Public World — invite friends to open WalkTheWorld V2 to see them right here!';
      this.elMpPeerList.appendChild(d);
      return;
    }
    for (const p of peers) {
      const row = document.createElement('div');
      row.className = 'poi-row';
      const dStr = p.distM < 1000 ? `${Math.round(p.distM)} m` : `${(p.distM / 1000).toFixed(1)} km`;
      row.innerHTML = `
        <div class="poi-info">
          <span style="width:12px;height:12px;border-radius:50%;background:${this._esc(p.color)};display:inline-block;"></span>
          <div><strong>${this._esc(p.name)}${p.hasDrone ? ' 🛸' : ''}</strong><small>${dStr} away</small></div>
        </div>
        <button class="poi-go-btn" type="button">Teleport</button>
      `;
      row.querySelector('button').addEventListener('click', () => {
        this._teleportTo({ name: p.name, lat: p.lat, lon: p.lon, headingDeg: 0 });
      });
      this.elMpPeerList.appendChild(row);
    }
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
    if (!msg) { this.elToast.classList.add('hidden'); return; }
    this.elToastText.textContent = msg;
    this.elToast.classList.remove('hidden');
    if (ms > 0) this._toastTimer = setTimeout(() => this.elToast?.classList.add('hidden'), ms);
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
    this.elMpModal?.classList.add('hidden');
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
    this.elMpModal?.classList.add('hidden');
    this.elSettingsModal?.classList.add('hidden');
    this.elTeleportModal?.classList.add('hidden');
    this.interiors?.closeShelfModal();
    if (this.hasStarted && !this.chatOpen) this.input.setPaused(false);
  }

  _renderQuestPoiList() {
    if (!this.elQuestPoiList) return;
    const nearby = this.mapData.getNearbyPOIs(this.player.latDeg, this.player.lonDeg, null, 3500).slice(0, 40);
    if (this.elQuestModalPoiCount) this.elQuestModalPoiCount.textContent = String(nearby.length);
    this.elQuestPoiList.innerHTML = '';
    if (nearby.length === 0) {
      const div = document.createElement('div');
      div.style.cssText = 'color:#94a3b8;font-size:12.5px;padding:12px;text-align:center;';
      div.textContent = 'Streaming real-world POIs from OpenFreeMap...';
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
          <div><strong>${this._esc(p.name)}</strong><small>${this._esc(p.label)} · ${distStr} away</small></div>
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
        this._enterWorld({ name: 'My Location', lat: pos.coords.latitude, lon: pos.coords.longitude, headingDeg: 0 });
        this._reverseGeocode(pos.coords.latitude, pos.coords.longitude);
      },
      (err) => {
        const hint = err?.code === 1 ? 'Allow location in your browser address bar, then tap Share My Location.' : '';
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
        this._enterWorld({ name: 'My Location', lat: pos.coords.latitude, lon: pos.coords.longitude, headingDeg: 0 });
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
    this.elChatPanel?.classList.remove('hidden');
    this.closeModals();
    this._teleportTo(loc, false);
    this._toast('🚀 WalkTheWorld V2 Ready — Press B for 3D Backpack, J for Map Quests, T for Chat!', 3800);
  }

  _teleportTo(loc, playSound = true) {
    this.closeModals();
    if (this.cars.isDriving()) { this.cars.exitCar(); this.input.setDrivingUi(false); }
    if (this.boats.isBoating()) { this.boats.exitBoat(); this.input.setDrivingUi(false); }
    if (this.drone.active) this.drone.stop();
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
      const city = a.city || a.town || a.village || a.suburb || a.neighbourhood;
      const p1 = a.neighbourhood || a.suburb || a.city || a.town || a.village;
      const p2 = a.city && p1 !== a.city ? a.city : a.country;
      const lbl = [p1, p2].filter(Boolean).join(', ');
      if (city) this.mp.setDefaultCityName(city);
      if (lbl && (this.currentPlaceName === 'My Location' || this.currentPlaceName === 'Custom Location')) {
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

  _updateNearbyInteractPrompt() {
    if (!this.elInteractPill) return;
    if (this.drone.active || this.backpack.isOpen()) {
      this.elInteractPill.classList.add('hidden');
      this._nearbyInteract = null;
      return;
    }
    if (this.cars.isDriving()) {
      this._nearbyInteract = { type: 'exit_car' };
      this.elInteractPill.textContent = '🚗 Exit Car (E)';
      this.elInteractPill.classList.remove('hidden');
      return;
    }
    if (this.boats.isBoating()) {
      this._nearbyInteract = { type: 'exit_boat' };
      this.elInteractPill.textContent = '🚤 Exit Progress-2 (E)';
      this.elInteractPill.classList.remove('hidden');
      return;
    }

    const houseIt = this.interiors.findNearbyInteractable();
    if (houseIt) {
      this._nearbyInteract = houseIt;
      this.elInteractPill.textContent = houseIt.label;
      this.elInteractPill.classList.remove('hidden');
      return;
    }
    const car = this.cars.findNearbyCar();
    if (car) {
      this._nearbyInteract = { type: 'car', target: car };
      this.elInteractPill.textContent = '🚗 Enter Beat-Up Car (E)';
      this.elInteractPill.classList.remove('hidden');
      return;
    }
    const boat = this.boats.findNearbyBoat();
    if (boat) {
      this._nearbyInteract = { type: 'boat', target: boat };
      this.elInteractPill.textContent = '🚤 Board Progress-2 Boat (E)';
      this.elInteractPill.classList.remove('hidden');
      return;
    }
    this._nearbyInteract = null;
    this.elInteractPill.classList.add('hidden');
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

      const gp = this.gamepad.poll();
      if (gp.connected) {
        if (gp.interactPressed) this._handleInteract();
        if (gp.firePressed) this._handlePrimaryPress();
        if (!this.drone.active && !this.backpack.isOpen()) {
          if (Math.abs(gp.rightX) > 0.01 || Math.abs(gp.rightY) > 0.01) {
            this.player.addLookDelta(gp.rightX * dt * 2.4 * this.input.lookSensitivity, gp.rightY * dt * 1.9 * this.input.lookSensitivity);
          }
          if (gp.scaleGrow && !this.combat.isSizeChangeLocked()) this.player.scaleBy(1 + dt * 2.2);
          if (gp.scaleShrink && !this.combat.isSizeChangeLocked()) this.player.scaleBy(1 / (1 + dt * 2.2));
        }
      }

      const inputState = this.input.pollFrameInput(gp);
      const mouseDelta = this.input.consumeMouseDelta();
      this.physics.step(dt);

      // Priority control chain: FPV Drone > Beat-Up Car > Progress-2 Boat > Walking/Swimming Player
      let controlledByExternal = false;
      if (this.drone.active) {
        controlledByExternal = this.drone.update(dt, this.input.keys, gp, mouseDelta);
      } else if (this.cars.isDriving()) {
        controlledByExternal = this.cars.update(dt, inputState);
      } else if (this.boats.isBoating()) {
        controlledByExternal = this.boats.update(dt, inputState);
      } else {
        this.cars.update(dt, inputState);
        this.boats.update(dt, inputState);
      }

      if (!controlledByExternal) {
        this.player.update(dt, inputState);
        // Overlay combat punch/recoil onto avatar animation cleanly!
        if (this.combat.punchT > 0 || this.combat.recoilT > 0) {
          this.avatar.update({
            position: this.player.localPos,
            headingRad: this.player.headingRad,
            scale: this.player.scale,
            walkPhase: this.player.walkPhase,
            speedRatio: this.player.currentSpeedMs / Math.max(0.5, 2.78 * this.player.scale),
            crouch: this.player.crouchAmount,
            swimBlend: this.player.swimBlend,
            swimPhase: this.player.swimPhase,
            isGrounded: this.player.isGrounded,
            punchT: this.combat.punchT,
            recoilT: this.combat.recoilT,
          });
        }
      }

      this.engine.update(dt, this.player.latDeg, this.player.lonDeg, this.player.localPos, this.player.scale);
      this.water.update(dt, this.player.localPos, this.player.scale);
      this.weather.update(dt, this.player.localPos, this.player.scale);
      this.worldFx.update(this.player.scale);
      this.quests.update(dt, this.player.latDeg, this.player.lonDeg, this.player.elevationM, this.player.scale);
      this.combat.update(dt, inputState.fireHeld);
      this.koth.update(dt);
      this.interiors.update(dt);
      this.graffiti.update();
      this.backpack.update(dt);

      this.mp.update(dt, {
        latDeg: this.player.latDeg,
        lonDeg: this.player.lonDeg,
        elevationM: this.player.elevationM,
        headingRad: this.player.headingRad,
        scale: this.player.scale,
        speedRatio: Math.min(1, this.player.currentSpeedMs / Math.max(0.5, 2.78 * this.player.scale)),
        crouch: this.player.crouchAmount,
        swimBlend: this.player.swimBlend,
        seated: this.cars.isDriving() || this.boats.isBoating(),
        weapon: this.combat.weaponId,
        justPunched: this.combat.justPunched,
        drone: this.drone.getNetworkState(),
      });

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

        this._updateNearbyInteractPrompt();
        if (this.quests.activeQuest) this._updateQuestSubtext(this.quests.activeQuest);

        // Live Gamepad Calibration visualization in Settings modal!
        if (!this.elSettingsModal?.classList.contains('hidden')) {
          if (this.elGpStatus) {
            this.elGpStatus.textContent = gp.connected ? `Connected: ${this.gamepad.name.slice(0, 22)}` : 'No controller connected';
          }
          if (this.elGpDotL) {
            this.elGpDotL.style.transform = `translate(${(gp.leftX * 20).toFixed(1)}px, ${(-gp.leftY * 20).toFixed(1)}px)`;
          }
          if (this.elGpDotR) {
            this.elGpDotR.style.transform = `translate(${(gp.rightX * 20).toFixed(1)}px, ${(-gp.rightY * 20).toFixed(1)}px)`;
          }
        }

        if (this._elDebugHud) {
          const p = this.player;
          if (p.hasGroundLock && p.localPos.y < this._debugMinY) this._debugMinY = p.localPos.y;
          this._elDebugHud.textContent =
            `lat=${p.latDeg.toFixed(6)} lon=${p.lonDeg.toFixed(6)} hdg=${t.headingDeg} scale=${p.scale.toFixed(2)}\n` +
            `localY=${p.localPos.y.toFixed(1)} minY=${Number.isFinite(this._debugMinY) ? this._debugMinY.toFixed(1) : 'wait'} camY=${this.engine.camera.position.y.toFixed(1)}\n` +
            `cars=${this.cars.cars.length} boats=${this.boats.boats.length} mp=${this.mp.connected ? 'on' : 'wait'} bag=${this.backpack.state} drone=${this.drone.active ? 1 : 0}`;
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
