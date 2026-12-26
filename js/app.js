/**
 * WalkTheWorld — Main Application Entry Point
 * Connects WorldManager (Google 3D Maps / Demo Plaza), HumanAvatar (180 cm),
 * PlayerController, InputController (Desktop + Phone), and HUD/Modals.
 */

import {
  DEFAULT_CESIUM_ION_TOKEN,
  DEMO_ORIGIN,
  PRESET_LOCATIONS,
  STORAGE_KEYS,
} from './config.js?v=51';
import { WorldManager } from './world.js?v=51';
import { HumanAvatar } from './avatar.js?v=51';
import { PlayerController } from './player.js?v=51';
import { InputController } from './controls.js?v=51';
import { WeatherManager } from './weather.js?v=51';
import { WaterManager } from './water.js?v=51';
import { MultiplayerManager, PLAYER_COLORS } from './multiplayer.js?v=51';
import { CountryBordersManager } from './borders.js?v=51';
import { VehicleManager } from './vehicles.js?v=51';
import { BoatManager } from './boats.js?v=52';
import { CombatManager } from './combat.js?v=51';
import { PlanetaryOverlaysManager } from './overlays.js?v=51';
import { SoundEngine } from './audio.js?v=51';

const Cesium = window.Cesium;

class WalkTheWorldApp {
  constructor() {
    this.audio = new SoundEngine();
    this.world = new WorldManager('cesiumContainer');
    this.avatar = new HumanAvatar(this.world.viewer);
    this.weather = new WeatherManager(this.world.viewer, this.world);
    this.water = new WaterManager(this.world.viewer, this.world, this.weather);
    this.overlays = new PlanetaryOverlaysManager(this.world.viewer, this.world);
    this.player = new PlayerController(this.world, this.avatar, this.water, this.audio);
    this.borders = new CountryBordersManager(this.world.viewer, this.world);
    this.vehicles = new VehicleManager(this.world.viewer, this.world, {
      onStateChange: (state, car) => this._handleVehicleStateChange(state, car, false),
    });
    this.boats = new BoatManager(this.world.viewer, this.world, this.water, {
      onStateChange: (state, boat) => this._handleVehicleStateChange(state, boat, true),
    });
    this.multiplayer = new MultiplayerManager(this.world.viewer, this.world, {
      onStateChange: () => this._syncMultiplayerUI(),
      onCombatHit: (data) => this.combat?.receiveNetworkHit(data),
    });
    this.combat = new CombatManager(this.player, this.multiplayer, this.world, this.audio, this.overlays, {
      onCombatFeedback: (msg) => this._showCombatFeedback(msg),
      onKnockoutStart: (killer) => this._handleKnockoutStart(killer),
      onRespawnAtWaterfront: (spot) => this._handleRespawnAtWaterfront(spot),
      onWeaponChange: (wep, ammoText) => this._syncWeaponUI(wep, ammoText),
    });
    this._combatFeedbackTimer = null;
    this.activeTab = 'google'; // 'google' | 'ion'
    this.hasStarted = false;
    this.userManuallyTeleported = false;
    this.infoExpanded = false;
    this.currentPlaceName = DEMO_ORIGIN.name;

    this.input = new InputController(this.world.viewer.canvas, {
      onLook: (dYaw, dPitch) => {
        if (this.boats.isPiloting()) {
          this.boats.addLookDelta(dYaw, dPitch);
        } else if (this.vehicles.isDriving()) {
          this.vehicles.addLookDelta(dYaw, dPitch);
        } else {
          this.player.addLookDelta(dYaw, dPitch);
        }
      },
      onInteractVehicle: () => this._handleInteractVehicle(),
      onSelectWeapon: (slotIdx) => this.combat.selectWeapon(slotIdx),
      onToggleView: () => this._handleToggleView(),
      onToggleFly: () => this._handleToggleFly(),
      onSnapGround: () => this._handleSnapGround(),
      onOpenTeleport: () => this.openTeleportModal(),
      onScaleStep: (factor) => {
        this.player.scaleBy(factor);
        this.audio.playScaleShift(factor > 1);
      },
      onResetSize: () => {
        this.player.resetToHumanSize();
        this.audio.playScaleShift(false);
        this.water.maybeUpdateForLocation(
          Cesium.Math.toDegrees(this.player.latRad),
          Cesium.Math.toDegrees(this.player.lonRad),
          this.player.feetHeight,
          true
        );
      },
    });

    this.player.onStatusChange = (text, showDrop) => this._setStatusToast(text, showDrop);

    this._bindUI();
    this._populatePresets();
    this._initMultiplayerUI();
    this._hydrateSavedCredentials();
    this._startLoop();
  }

  _bindUI() {
    // HUD elements
    this.elTopHud = document.getElementById('topHud');
    this.elHudSubbar = document.getElementById('hudSubbar');
    this.elFps = document.getElementById('hudFps');
    this.btnTelemetryToggle = document.getElementById('btnTelemetryToggle');
    this.elTelemetry = document.getElementById('telemetryCard');
    this.elPlaceName = document.getElementById('hudPlaceName');
    this.elModeBadge = document.getElementById('hudModeBadge');
    this.elHeadingDir = document.getElementById('hudHeadingDir');
    this.elHeadingDeg = document.getElementById('hudHeadingDeg');
    this.elSpeed = document.getElementById('hudSpeed');
    this.elSteps = document.getElementById('hudSteps');
    this.elElevation = document.getElementById('hudElevation');
    this.elWeather = document.getElementById('hudWeather');
    this.elViewModeLabel = document.getElementById('viewModeLabel');
    this.elFlyModeLabel = document.getElementById('flyModeLabel');

    this.elStatusToast = document.getElementById('statusToast');
    this.elStatusToastText = document.getElementById('statusToastText');
    this.btnDropNow = document.getElementById('btnDropNow');

    // Vehicle / Boat prompt & driving dashboard HUD
    this.btnVehiclePrompt = document.getElementById('vehiclePrompt');
    this.elVehiclePromptIcon = document.getElementById('vehiclePromptIcon');
    this.elVehiclePromptText = document.getElementById('vehiclePromptText');
    this.elDriveHud = document.getElementById('driveHud');
    this.elDriveSpeedVal = document.getElementById('driveSpeedVal');
    this.elDriveCarName = document.getElementById('driveCarName');
    this.elDriveDriftBadge = document.getElementById('driveDriftBadge');
    this.elDriveGearBadge = document.getElementById('driveGearBadge');
    this.elDriveRpmFill = document.getElementById('driveRpmFill');
    this.btnDriveCam = document.getElementById('btnDriveCam');
    this.btnDriveExit = document.getElementById('btnDriveExit');

    // Combat HUD, Weapon Bar & KO Overlay
    this.elCombatHitFlash = document.getElementById('combatHitFlash');
    this.elCombatHud = document.getElementById('combatHud');
    this.elCombatHpFill = document.getElementById('combatHpFill');
    this.elCombatHpVal = document.getElementById('combatHpVal');
    this.elCombatFeedback = document.getElementById('combatFeedback');
    this.elKoOverlay = document.getElementById('koOverlay');
    this.elKoSubtitle = document.getElementById('koSubtitle');
    this.elWeaponBar = document.getElementById('weaponBar');
    this.btnWeaponAmmo = document.getElementById('btnWeaponAmmo');
    this.elWeaponSlots = this.elWeaponBar ? Array.from(this.elWeaponBar.querySelectorAll('.wep-slot')) : [];

    // Top HUD buttons
    this.btnLocation = document.getElementById('btnLocation');
    this.btnMultiplayer = document.getElementById('btnMultiplayer');
    this.elOnlineCount = document.getElementById('hudOnlineCount');
    this.btnViewMode = document.getElementById('btnViewMode');
    this.btnFlyMode = document.getElementById('btnFlyMode');
    this.btnAudioMute = document.getElementById('btnAudioMute');
    this.elAudioMuteLabel = document.getElementById('audioMuteLabel');
    this.btnApiSettings = document.getElementById('btnApiSettings');

    // Multiplayer modal (Single Public World)
    this.elMpModal = document.getElementById('multiplayerModal');
    this.btnCloseMp = document.getElementById('btnCloseMp');
    this.elMpStatusBadge = document.getElementById('mpStatusBadge');
    this.inputPlayerName = document.getElementById('inputPlayerName');
    this.elMpSwatches = document.getElementById('mpColorSwatches');
    this.btnCopyInvite = document.getElementById('btnCopyInvite');
    this.elMpFeedback = document.getElementById('mpFeedback');
    this.elMpPlayerList = document.getElementById('mpPlayerList');

    // Settings modal
    this.elSetupModal = document.getElementById('setupModal');
    this.btnCloseSetup = document.getElementById('btnCloseSetup');
    this.elSetupError = document.getElementById('setupError');
    this.elInAppSettings = document.getElementById('inAppSettings');

    // Settings controls
    this.selectSpeedMult = document.getElementById('selectSpeedMult');
    this.selectQuality = document.getElementById('selectQuality');
    this.sliderFov = document.getElementById('sliderFov');
    this.elFovValue = document.getElementById('fovValueLabel');
    this.sliderCloudTransparency = document.getElementById('sliderCloudTransparency');
    this.elCloudTransparencyValue = document.getElementById('cloudTransparencyValueLabel');
    this.checkCloudPrecipColors = document.getElementById('checkCloudPrecipColors');
    this.checkCountryBorders = document.getElementById('checkCountryBorders');
    this.checkGrayZones = document.getElementById('checkGrayZones');
    this.checkHeadBob = document.getElementById('checkHeadBob');
    this.checkForceTouch = document.getElementById('checkForceTouch');

    // Teleport modal
    this.elTeleportModal = document.getElementById('teleportModal');
    this.btnCloseTeleport = document.getElementById('btnCloseTeleport');
    this.searchForm = document.getElementById('searchForm');
    this.inputSearchPlace = document.getElementById('inputSearchPlace');
    this.elSearchFeedback = document.getElementById('searchFeedback');
    this.btnMyLocation = document.getElementById('btnMyLocation');
    this.btnSpawnCarModal = document.getElementById('btnSpawnCarModal');
    this.btnSpawnBoatModal = document.getElementById('btnSpawnBoatModal');
    this.btnSnapGroundModal = document.getElementById('btnSnapGroundModal');
    this.elPresetGrid = document.getElementById('presetGrid');

    // Events: Settings Modal
    this.btnCloseSetup.addEventListener('click', () => this.closeModals());

    // Events: HUD buttons
    this.btnLocation.addEventListener('click', () => this.openTeleportModal());
    this.btnMultiplayer.addEventListener('click', () => this.openMultiplayerModal());
    this.btnTelemetryToggle.addEventListener('click', () => this._toggleInfoCard());
    this.btnViewMode.addEventListener('click', () => this._handleToggleView());
    this.btnFlyMode.addEventListener('click', () => this._handleToggleFly());
    this.btnAudioMute?.addEventListener('click', () => {
      const muted = this.audio.toggleMute();
      if (this.elAudioMuteLabel) this.elAudioMuteLabel.textContent = muted ? '🔇' : '🔊';
      try { localStorage.setItem(STORAGE_KEYS.AUDIO_MUTED, muted ? '1' : '0'); } catch {}
    });
    this.btnApiSettings.addEventListener('click', () => this.openSetupModal());

    // Weapon Loadout Bar click handlers (Desktop & Mobile!)
    for (const btn of this.elWeaponSlots) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = parseInt(btn.dataset.slot, 10) || 0;
        this.combat.selectWeapon(idx);
      });
    }
    this.btnWeaponAmmo?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.combat.startReload();
    });
    this.btnDropNow.addEventListener('click', () => this.player.snapToGround());
    this.btnVehiclePrompt.addEventListener('click', () => this._handleInteractVehicle());
    this.btnDriveCam.addEventListener('click', () => this._handleToggleView());
    this.btnDriveExit.addEventListener('click', () => this._handleInteractVehicle());

    // Events: Multiplayer modal (Single Public World)
    this.btnCloseMp.addEventListener('click', () => this.closeModals());
    this.inputPlayerName.addEventListener('change', () => {
      this.multiplayer.setProfile(this.inputPlayerName.value, this.multiplayer.playerColor);
    });
    this.btnCopyInvite.addEventListener('click', () => {
      this._copyMpInvite('World link copied! Share it with friends to play together.');
    });

    // Events: Settings
    this.selectSpeedMult.addEventListener('change', () => {
      this.player.speedMultiplier = parseFloat(this.selectSpeedMult.value) || 1.0;
    });
    this.selectQuality.addEventListener('change', () => {
      this.world.setQuality(this.selectQuality.value);
    });
    this.sliderFov.addEventListener('input', () => {
      const deg = parseInt(this.sliderFov.value, 10) || 90;
      this.elFovValue.textContent = `${deg}°`;
      this.world.setFov(deg);
      try { localStorage.setItem(STORAGE_KEYS.FOV, String(deg)); } catch {}
    });
    this.sliderCloudTransparency.addEventListener('input', () => {
      const pct = Math.max(0, Math.min(100, parseInt(this.sliderCloudTransparency.value, 10) || 0));
      this.elCloudTransparencyValue.textContent = `${pct}%`;
      this.weather.setCloudTransparency(pct);
      try { localStorage.setItem(STORAGE_KEYS.CLOUD_TRANSPARENCY, String(pct)); } catch {}
    });
    this.checkCloudPrecipColors.addEventListener('change', () => {
      const on = this.checkCloudPrecipColors.checked;
      this.weather.setShowPrecipColors(on);
      try { localStorage.setItem(STORAGE_KEYS.CLOUD_PRECIP_COLORS, on ? '1' : '0'); } catch {}
    });
    this.checkCountryBorders.addEventListener('change', () => {
      const on = this.checkCountryBorders.checked;
      this.borders.setEnabled(on);
      this.audio.playToggle(on);
      try { localStorage.setItem(STORAGE_KEYS.COUNTRY_BORDERS, on ? '1' : '0'); } catch {}
    });
    this.checkGrayZones?.addEventListener('change', () => {
      const on = this.checkGrayZones.checked;
      this.overlays.setGrayZonesEnabled(on);
      this.audio.playToggle(on);
      try { localStorage.setItem(STORAGE_KEYS.GRAY_ZONES, on ? '1' : '0'); } catch {}
    });
    this.checkHeadBob.addEventListener('change', () => {
      this.player.headBobEnabled = this.checkHeadBob.checked;
    });
    this.checkForceTouch.addEventListener('change', () => {
      this.input.setForceTouch(this.checkForceTouch.checked);
    });

    // Hydrate saved FOV, Cloud Transparency & Country Borders preferences
    try {
      const savedFov = parseInt(localStorage.getItem(STORAGE_KEYS.FOV), 10);
      const initFov = Number.isFinite(savedFov) ? Math.max(45, Math.min(115, savedFov)) : this.world.getFovDeg();
      this.sliderFov.value = String(initFov);
      this.elFovValue.textContent = `${initFov}°`;
      if (Number.isFinite(savedFov)) this.world.setFov(initFov);

      const savedTransRaw = localStorage.getItem(STORAGE_KEYS.CLOUD_TRANSPARENCY);
      const savedTrans = savedTransRaw !== null ? parseInt(savedTransRaw, 10) : 60;
      const initTrans = Number.isFinite(savedTrans) ? Math.max(0, Math.min(100, savedTrans)) : 60;
      this.sliderCloudTransparency.value = String(initTrans);
      this.elCloudTransparencyValue.textContent = `${initTrans}%`;
      this.weather.setCloudTransparency(initTrans);

      const savedPrecipRaw = localStorage.getItem(STORAGE_KEYS.CLOUD_PRECIP_COLORS);
      const initPrecip = savedPrecipRaw === '1';
      this.checkCloudPrecipColors.checked = initPrecip;
      this.weather.setShowPrecipColors(initPrecip);

      const savedBorders = localStorage.getItem(STORAGE_KEYS.COUNTRY_BORDERS) === '1';
      this.checkCountryBorders.checked = savedBorders;
      if (savedBorders) this.borders.setEnabled(true);

      const savedGray = localStorage.getItem(STORAGE_KEYS.GRAY_ZONES) === '1';
      if (this.checkGrayZones) this.checkGrayZones.checked = savedGray;
      if (savedGray) this.overlays.setGrayZonesEnabled(true);

      const savedMuted = localStorage.getItem(STORAGE_KEYS.AUDIO_MUTED) === '1';
      if (savedMuted) {
        this.audio.setMuted(true);
        if (this.elAudioMuteLabel) this.elAudioMuteLabel.textContent = '🔇';
      }
    } catch {}

    // Events: Teleport Modal
    this.btnCloseTeleport.addEventListener('click', () => this.closeModals());
    this.searchForm.addEventListener('submit', (e) => {
      e.preventDefault();
      this._handleSearchPlace();
    });
    this.btnMyLocation.addEventListener('click', () => this._handleMyGpsLocation());
    this.btnSpawnCarModal.addEventListener('click', () => {
      this.closeModals();
      if (this.vehicles.isDriving() || this.boats.isPiloting()) this._handleInteractVehicle();
      this.player.resetToHumanSize();
      const car = this.vehicles.spawnCarInFrontOfPlayer(this.player);
      if (car) {
        this._setStatusToast(`Spawned ${car.preset.label} ahead — walk up & press E to drive!`, false);
        setTimeout(() => {
          if (!this.player.landingState) this._setStatusToast(null);
        }, 2600);
      }
    });
    this.btnSpawnBoatModal?.addEventListener('click', () => {
      this.closeModals();
      if (this.vehicles.isDriving() || this.boats.isPiloting()) this._handleInteractVehicle();
      this.player.resetToHumanSize();
      const boat = this.boats.spawnBoatAtNearestShore(this.player);
      if (boat) {
        this._setStatusToast(`Spawned ${boat.preset.label} at the nearest shoreline — walk or swim up & press E!`, false);
      } else {
        this._setStatusToast('No shoreline water found nearby — move near a lake, river, or ocean to spawn a boat.', false);
      }
      setTimeout(() => {
        if (!this.player.landingState) this._setStatusToast(null);
      }, 3000);
    });
    this.btnSnapGroundModal.addEventListener('click', () => {
      this.closeModals();
      this._handleSnapGround();
    });

    // Allow Escape to close modals & P to open Multiplayer
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.hasStarted) {
        if (
          !this.elTeleportModal.classList.contains('hidden') ||
          !this.elSetupModal.classList.contains('hidden') ||
          !this.elMpModal.classList.contains('hidden')
        ) {
          this.closeModals();
        }
      } else if (e.code === 'KeyP' && this.hasStarted) {
        const tag = e.target?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
          if (this.elMpModal.classList.contains('hidden')) {
            this.openMultiplayerModal();
          } else {
            this.closeModals();
          }
        }
      }
    });
  }

  _hydrateSavedCredentials() {
    const params = new URLSearchParams(window.location.search);
    const urlKey = params.get('key') || params.get('googleKey');
    const urlIon = params.get('ion') || params.get('ionToken');

    this._resolvedGoogleKey = urlKey || localStorage.getItem(STORAGE_KEYS.GOOGLE_API_KEY) || '';
    this._resolvedIonToken =
      urlIon ||
      localStorage.getItem(STORAGE_KEYS.CESIUM_ION_TOKEN) ||
      DEFAULT_CESIUM_ION_TOKEN ||
      '';

    if (urlKey) {
      this.activeTab = 'google';
      this._launchGoogleWorld();
    } else if (this._resolvedIonToken) {
      this.activeTab = 'ion';
      this._launchGoogleWorld();
    } else if (this._resolvedGoogleKey) {
      this.activeTab = 'google';
      this._launchGoogleWorld();
    } else {
      this._launchDemoWorld();
    }
  }

  _populatePresets() {
    this.elPresetGrid.innerHTML = '';
    for (const loc of PRESET_LOCATIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'preset-btn';
      btn.innerHTML = `<strong>${loc.name}</strong><small>${loc.subtitle}</small>`;
      btn.addEventListener('click', () => this._teleportToLocation(loc));
      this.elPresetGrid.appendChild(btn);
    }
  }

  _toggleInfoCard() {
    this.infoExpanded = !this.infoExpanded;
    this.elTelemetry.classList.toggle('hidden', !this.infoExpanded);
    this.btnTelemetryToggle.classList.toggle('active', this.infoExpanded);
    this.btnTelemetryToggle.setAttribute('aria-expanded', String(this.infoExpanded));
  }

  _showSetupError(msg) {
    if (!msg) {
      this.elSetupError.classList.add('hidden');
      this.elSetupError.textContent = '';
    } else {
      this.elSetupError.textContent = msg;
      this.elSetupError.classList.remove('hidden');
    }
  }

  _setStatusToast(text, showDropBtn = false) {
    if (!text) {
      this.elStatusToast.classList.add('hidden');
      return;
    }
    this.elStatusToastText.textContent = text;
    this.btnDropNow.classList.toggle('hidden', !showDropBtn);
    this.elStatusToast.classList.remove('hidden');
  }

  /**
   * Prompt browser for user's real-world GPS location on page open.
   * Resolves to a location object if allowed quickly, or null on deny/timeout;
   * if the user grants permission slightly after fallback spawn, calls onLateLocation().
   */
  _requestInitialLocation(onLateLocation) {
    if (!navigator.geolocation) {
      return Promise.resolve(null);
    }

    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve(null);
        }
      }, 6500);

      navigator.geolocation.getCurrentPosition(
        (pos) => {
          clearTimeout(timer);
          const loc = {
            name: 'My Location',
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
            headingDeg: 0,
            approxHeight: Number.isFinite(pos.coords.altitude) ? pos.coords.altitude : 20,
          };
          if (!settled) {
            settled = true;
            resolve(loc);
          } else {
            onLateLocation?.(loc);
          }
        },
        () => {
          clearTimeout(timer);
          if (!settled) {
            settled = true;
            resolve(null);
          }
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
      );
    });
  }

  /**
   * Quietly resolve a human-readable city/neighborhood label for GPS coordinates.
   */
  async _resolvePlaceLabel(lat, lon) {
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=json&zoom=14&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`;
      const res = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!res.ok) return;
      const data = await res.json();
      const addr = data?.address;
      if (!addr) return;
      const primary =
        addr.neighbourhood ||
        addr.suburb ||
        addr.city ||
        addr.town ||
        addr.village ||
        addr.county;
      const secondary = addr.city && primary !== addr.city ? addr.city : addr.country;
      const label = [primary, secondary].filter(Boolean).join(', ');
      if (label && this.currentPlaceName === 'My Location') {
        this.currentPlaceName = label;
        this.elPlaceName.textContent = label;
      }
    } catch {
      // Keep "My Location" cleanly if reverse geocoding is unavailable
    }
  }

  async _launchGoogleWorld() {
    this._showSetupError('');
    this._setStatusToast('Allow location to spawn at your spot...', false);

    // Ask for the user's location immediately in parallel with loading 3D world tiles
    const locationPromise = this._requestInitialLocation((lateLoc) => {
      if (this.hasStarted && !this.userManuallyTeleported && this.world.mode !== 'demo') {
        this.currentPlaceName = lateLoc.name;
        this.elPlaceName.textContent = lateLoc.name;
        this.player.teleport(lateLoc.lat, lateLoc.lon, 0, lateLoc.approxHeight);
        this.weather.maybeUpdateForLocation(lateLoc.lat, lateLoc.lon, lateLoc.approxHeight, true);
        this.water.maybeUpdateForLocation(lateLoc.lat, lateLoc.lon, lateLoc.approxHeight, true);
        this.vehicles.maybeSpawnNear(lateLoc.lat, lateLoc.lon, lateLoc.approxHeight, true);
        this._resolvePlaceLabel(lateLoc.lat, lateLoc.lon);
      }
    });

    try {
      if (this.activeTab === 'google' && this._resolvedGoogleKey) {
        const key = this._resolvedGoogleKey.trim();
        await this.world.loadGoogle3DTiles(key);
        localStorage.setItem(STORAGE_KEYS.GOOGLE_API_KEY, key);
      } else {
        const token = (this._resolvedIonToken || DEFAULT_CESIUM_ION_TOKEN).trim();
        await this.world.loadGoogleViaCesiumIon(token);
        localStorage.setItem(STORAGE_KEYS.CESIUM_ION_TOKEN, token);
      }

      const userLoc = await locationPromise;
      const startLoc = userLoc || PRESET_LOCATIONS[0];
      this._enterWorld(startLoc, '3D World');
      if (userLoc) {
        this._resolvePlaceLabel(userLoc.lat, userLoc.lon);
      }
    } catch (err) {
      console.error(err);
      this._setStatusToast(null);
      await this._launchDemoWorld();
    }
  }

  async _launchDemoWorld() {
    this._showSetupError('');
    await this.world.loadDemoPlaza();
    this._enterWorld(DEMO_ORIGIN, 'Demo Plaza');
  }

  _enterWorld(loc, badgeText) {
    this.hasStarted = true;
    this.currentPlaceName = loc.name;
    this.elPlaceName.textContent = loc.name;
    this.elModeBadge.textContent = badgeText;

    this.elTopHud.classList.remove('hidden');
    this.elHudSubbar.classList.remove('hidden');
    this.elTelemetry.classList.toggle('hidden', !this.infoExpanded);
    this.btnCloseSetup.classList.remove('hidden');
    this.elInAppSettings.classList.remove('hidden');

    this.closeModals();
    this.player.teleport(loc.lat, loc.lon, loc.headingDeg || 0, loc.approxHeight ?? 15);
    this.weather.maybeUpdateForLocation(loc.lat, loc.lon, loc.approxHeight ?? 15, true);
    this.water.maybeUpdateForLocation(loc.lat, loc.lon, loc.approxHeight ?? 15, true);
    this.vehicles.maybeSpawnNear(loc.lat, loc.lon, loc.approxHeight ?? 15, true);
  }

  openSetupModal() {
    this.elTeleportModal.classList.add('hidden');
    this.elMpModal.classList.add('hidden');
    this.elSetupModal.classList.remove('hidden');
    this.input.setPaused(true);
  }

  openTeleportModal() {
    if (!this.hasStarted) return;
    this.elSetupModal.classList.add('hidden');
    this.elMpModal.classList.add('hidden');
    this.elTeleportModal.classList.remove('hidden');
    this.elSearchFeedback.classList.add('hidden');
    this.input.setPaused(true);
  }

  openMultiplayerModal() {
    if (!this.hasStarted) return;
    this.elSetupModal.classList.add('hidden');
    this.elTeleportModal.classList.add('hidden');
    this.elMpModal.classList.remove('hidden');
    this.elMpFeedback.classList.add('hidden');
    this._syncMultiplayerUI();
    this.input.setPaused(true);
  }

  closeModals() {
    this.elSetupModal.classList.add('hidden');
    this.elTeleportModal.classList.add('hidden');
    this.elMpModal.classList.add('hidden');
    if (this.hasStarted) {
      this.input.setPaused(false);
    }
  }

  _initMultiplayerUI() {
    this.inputPlayerName.value = this.multiplayer.playerName;

    this.elMpSwatches.innerHTML = '';
    for (const c of PLAYER_COLORS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mp-swatch';
      btn.style.backgroundColor = c.hex;
      btn.title = c.name;
      btn.dataset.color = c.hex;
      btn.addEventListener('click', () => {
        this.multiplayer.setProfile(this.inputPlayerName.value, c.hex);
      });
      this.elMpSwatches.appendChild(btn);
    }
    this._syncMultiplayerUI();
  }

  _showMpFeedback(msg) {
    this.elMpFeedback.textContent = msg;
    this.elMpFeedback.classList.remove('hidden');
  }

  _copyMpInvite(successMsg) {
    const shareUrl = this.multiplayer.getShareUrl();
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(shareUrl).then(
        () => this._showMpFeedback(successMsg),
        () => this._showMpFeedback(`Share this link: ${shareUrl}`)
      );
    } else {
      this._showMpFeedback(`Share this link: ${shareUrl}`);
    }
  }

  _syncMultiplayerUI() {
    if (!this.multiplayer || !this.elOnlineCount) return;

    const count = this.multiplayer.getOnlineCount();
    const isConnected = this.multiplayer.status === 'connected';

    this.elOnlineCount.textContent = String(count);
    this.elOnlineCount.classList.toggle('hidden', !isConnected);
    this.btnMultiplayer.classList.toggle('active', count > 1);

    if (this.elMpModal.classList.contains('hidden')) return;

    if (isConnected) {
      this.elMpStatusBadge.textContent = `🟢 PUBLIC WORLD • ${count} ONLINE`;
    } else if (this.multiplayer.status === 'connecting') {
      this.elMpStatusBadge.textContent = '🟡 CONNECTING...';
    } else {
      this.elMpStatusBadge.textContent = '🔴 RECONNECTING...';
    }

    for (const btn of this.elMpSwatches.querySelectorAll('.mp-swatch')) {
      btn.classList.toggle('active', btn.dataset.color === this.multiplayer.playerColor);
    }

    // Build live roster list (You + all online players sorted by distance)
    this.elMpPlayerList.innerHTML = '';

    const selfRow = document.createElement('div');
    selfRow.className = 'mp-player-row';
    selfRow.innerHTML = `
      <div class="mp-player-info">
        <span class="mp-dot" style="background:${this.multiplayer.playerColor};color:${this.multiplayer.playerColor}"></span>
        <div class="mp-player-meta">
          <strong>${this._escapeHtml(this.multiplayer.playerName)} (You)</strong>
          <small>${this._escapeHtml(this.currentPlaceName)} · ${this.player.getTelemetry().heightText}</small>
        </div>
      </div>
    `;
    this.elMpPlayerList.appendChild(selfRow);

    const remotes = this.multiplayer.getRemotePlayersList(this.player);
    if (remotes.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'mp-empty-note';
      empty.textContent = 'No other explorers online right now—share the link above to explore Earth with friends!';
      this.elMpPlayerList.appendChild(empty);
    } else {
      for (const p of remotes) {
        const row = document.createElement('div');
        row.className = 'mp-player-row';
        row.innerHTML = `
          <div class="mp-player-info">
            <span class="mp-dot" style="background:${p.color};color:${p.color}"></span>
            <div class="mp-player-meta">
              <strong>${this._escapeHtml(p.name)}</strong>
              <small>${p.distText} away · ${p.sizeText}</small>
            </div>
          </div>
          <button class="mp-tp-btn" type="button">📍 Teleport</button>
        `;
        row.querySelector('.mp-tp-btn').addEventListener('click', () => {
          // Spawn ~3 m beside your friend so you appear right next to them!
          const offsetDeg = 3.2 / 111320;
          this._teleportToLocation({
            name: `Near ${p.name}`,
            lat: p.latDeg + offsetDeg,
            lon: p.lonDeg,
            headingDeg: 180,
            approxHeight: p.feetHeight,
          });
        });
        this.elMpPlayerList.appendChild(row);
      }
    }
  }

  _escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  _teleportToLocation(loc) {
    if (this.world.mode === 'demo') {
      // Remind user demo plaza only covers DEMO_ORIGIN, open setup to connect Google 3D Maps
      this.elSearchFeedback.textContent =
        'Connect your Google Maps API Key (⚙️) to teleport to real-world locations in 3D!';
      this.elSearchFeedback.classList.remove('hidden');
      return;
    }

    this.userManuallyTeleported = true;
    this.currentPlaceName = loc.name;
    this.elPlaceName.textContent = loc.name;
    this.closeModals();
    if (this.vehicles.isControllingPlayer()) {
      this.vehicles.forceExit(this.player);
      this.input.setDrivingMode(false, false);
      this.elDriveHud.classList.add('hidden');
      this.elViewModeLabel.textContent = this.player.viewMode === '1p' ? '1P' : '3P';
      this.btnViewMode.classList.toggle('active', this.player.viewMode === '3p');
    }
    if (this.boats.isControllingPlayer()) {
      this.boats.forceExit(this.player);
      this.input.setDrivingMode(false, false);
      this.elDriveHud.classList.add('hidden');
      this.elViewModeLabel.textContent = this.player.viewMode === '1p' ? '1P' : '3P';
      this.btnViewMode.classList.toggle('active', this.player.viewMode === '3p');
    }
    this.player.teleport(loc.lat, loc.lon, loc.headingDeg || 0, loc.approxHeight ?? 20);
    this.audio.playTeleport();
    this.weather.maybeUpdateForLocation(loc.lat, loc.lon, loc.approxHeight ?? 20, true);
    this.water.maybeUpdateForLocation(loc.lat, loc.lon, loc.approxHeight ?? 20, true);
    this.vehicles.maybeSpawnNear(loc.lat, loc.lon, loc.approxHeight ?? 20, true);
  }

  async _handleSearchPlace() {
    const query = this.inputSearchPlace.value.trim();
    if (!query) return;

    if (this.world.mode === 'demo') {
      this.elSearchFeedback.textContent =
        'Demo Mode is limited to the Calibration Plaza. Add your Google Maps API Key in ⚙️ to explore anywhere on Earth!';
      this.elSearchFeedback.classList.remove('hidden');
      return;
    }

    this.elSearchFeedback.textContent = 'Searching location...';
    this.elSearchFeedback.classList.remove('hidden');

    try {
      const result = await this.world.geocodeQuery(query);
      this.elSearchFeedback.classList.add('hidden');
      this._teleportToLocation({ ...result, approxHeight: 20 });
    } catch (err) {
      this.elSearchFeedback.textContent = err?.message || 'Location not found.';
    }
  }

  _handleMyGpsLocation() {
    if (this.world.mode === 'demo') {
      this.elSearchFeedback.textContent =
        'Add your Google Maps API Key in ⚙️ to walk around your real GPS location!';
      this.elSearchFeedback.classList.remove('hidden');
      return;
    }

    if (!navigator.geolocation) {
      this.elSearchFeedback.textContent = 'Geolocation is not supported by this browser.';
      this.elSearchFeedback.classList.remove('hidden');
      return;
    }

    this.elSearchFeedback.textContent = 'Getting your GPS coordinates...';
    this.elSearchFeedback.classList.remove('hidden');

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        this._teleportToLocation({
          name: 'My Location',
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          headingDeg: 0,
          approxHeight: pos.coords.altitude || 20,
        });
      },
      () => {
        this.elSearchFeedback.textContent = 'Could not access GPS location (permission denied or requires HTTPS).';
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  _handleInteractVehicle() {
    if (!this.hasStarted || this.combat?.isDead) return;
    if (this.boats.isControllingPlayer()) {
      this.boats.toggleBoardExit(this.player);
      return;
    }
    if (this.vehicles.isControllingPlayer()) {
      this.vehicles.toggleEnterExit(this.player);
      return;
    }
    if (this.boats.nearbyBoat) {
      this.boats.toggleBoardExit(this.player);
      return;
    }
    this.vehicles.toggleEnterExit(this.player);
  }

  _handleVehicleStateChange(state, vehicle, isBoat = false) {
    if (state === 'entering') {
      this.btnVehiclePrompt.classList.add('hidden');
      this.elDriveCarName.textContent = vehicle.preset.label;
      if (!isBoat) this.audio.playDoorSlam();
    } else if (state === 'entered') {
      this.audio.playEngineStart(isBoat);
      this.input.setDrivingMode(true, isBoat);
      this.elDriveHud.classList.remove('hidden');
      this.elDriveCarName.textContent = vehicle.preset.label;
      const isChase = isBoat ? this.boats.cameraMode === 'chase' : this.vehicles.cameraMode === 'chase';
      this.elViewModeLabel.textContent = isChase ? '3P' : '1P';
      this.btnViewMode.classList.toggle('active', isChase);
    } else if (state === 'exiting') {
      this.audio.updateContinuousVehicleAudio('none');
      if (!isBoat) this.audio.playDoorSlam();
      this.input.setDrivingMode(false, false);
      this.elDriveHud.classList.add('hidden');
    } else if (state === 'exited') {
      this.audio.updateContinuousVehicleAudio('none');
      this.input.setDrivingMode(false, false);
      this.elDriveHud.classList.add('hidden');
      this.elViewModeLabel.textContent = this.player.viewMode === '1p' ? '1P' : '3P';
      this.btnViewMode.classList.toggle('active', this.player.viewMode === '3p');
    }
  }

  _syncWeaponUI(wep, ammoText) {
    if (!wep) return;
    for (const btn of this.elWeaponSlots) {
      btn.classList.toggle('active', parseInt(btn.dataset.slot, 10) === this.combat.weaponIndex);
    }
    if (this.btnWeaponAmmo) {
      this.btnWeaponAmmo.textContent = wep.id === 'fists' ? 'Fists' : `${wep.name} · ${ammoText}`;
    }
    // Adapt mobile punch button cleanly to Fire button when a gun is equipped!
    if (this.input?.btnMobPunch) {
      this.input.btnMobPunch.innerHTML =
        wep.id === 'fists'
          ? '<span>👊</span><small>Hit</small>'
          : '<span>🔫</span><small>Fire</small>';
    }
  }

  _showCombatFeedback(msg) {
    if (!this.elCombatFeedback) return;
    this.elCombatFeedback.textContent = msg;
    this.elCombatFeedback.classList.remove('hidden');
    if (this._combatFeedbackTimer) clearTimeout(this._combatFeedbackTimer);
    this._combatFeedbackTimer = setTimeout(() => {
      this.elCombatFeedback?.classList.add('hidden');
    }, 2200);
  }

  _handleKnockoutStart(killerName) {
    if (this.elKoOverlay && this.elKoSubtitle) {
      this.elKoSubtitle.textContent = `Knocked out by ${killerName} — respawning on land next to water in a 3D zone...`;
      this.elKoOverlay.classList.remove('hidden');
    }
  }

  _handleRespawnAtWaterfront(spot) {
    this.elKoOverlay?.classList.add('hidden');
    if (this.world.mode === 'demo') {
      this.player.teleport(DEMO_ORIGIN.lat, DEMO_ORIGIN.lon, 0, 2);
      this._showCombatFeedback('🌊 Respawned with 100 HP');
      return;
    }
    this._teleportToLocation(spot);
    this._setStatusToast(`🌊 Respawned by the water at ${spot.name}!`, false);
    setTimeout(() => {
      if (!this.player.landingState) this._setStatusToast(null);
    }, 3500);
  }

  _handleToggleView() {
    if (this.boats.isPiloting()) {
      const cam = this.boats.toggleCameraMode();
      this.elViewModeLabel.textContent = cam === 'chase' ? '3P' : '1P';
      this.btnViewMode.classList.toggle('active', cam === 'chase');
      return;
    }
    if (this.vehicles.isDriving()) {
      const cam = this.vehicles.toggleCameraMode();
      this.elViewModeLabel.textContent = cam === 'chase' ? '3P' : '1P';
      this.btnViewMode.classList.toggle('active', cam === 'chase');
      return;
    }
    const mode = this.player.toggleViewMode();
    this.elViewModeLabel.textContent = mode === '1p' ? '1P' : '3P';
    this.btnViewMode.classList.toggle('active', mode === '3p');
  }

  _handleToggleFly() {
    if (this.vehicles.isDriving() || this.boats.isPiloting()) return;
    const isFly = this.player.toggleFlyMode();
    this.audio.playToggle(isFly);
    this.elFlyModeLabel.textContent = isFly ? '🛸' : '🚶';
    this.btnFlyMode.classList.toggle('active', isFly);
  }

  _handleSnapGround() {
    const ok = this.player.snapToGround();
    if (!ok) {
      this._setStatusToast('Wait a moment for 3D street tiles below you to finish loading...', false);
      setTimeout(() => {
        if (!this.player.landingState) this._setStatusToast(null);
      }, 2200);
    }
  }

  _startLoop() {
    let lastTime = performance.now();
    let hudTimer = 0;
    let fpsFrames = 0;
    let fpsTimer = 0;
    let weatherCheckTimer = 0;
    let mpUiTimer = 0;

    const frame = (now) => {
      requestAnimationFrame(frame);
      const dt = (now - lastTime) / 1000;
      lastTime = now;

      if (!this.hasStarted) return;

      const inputState = this.input.pollFrameInput();
      const inVehicleOrBoat = this.vehicles.isControllingPlayer() || this.boats.isControllingPlayer();
      this.combat.update(dt, inputState, inVehicleOrBoat);
      if (!inVehicleOrBoat) {
        this.player.update(dt, inputState);
      }
      this.vehicles.update(dt, inputState, this.player);
      this.boats.update(dt, inputState, this.player);
      this.world.updateCelestial(this.player.scale);
      this.weather.update(
        dt,
        this.world.lastSunElev,
        this.player.scale,
        this.world.sunEnu,
        this.player.feetHeight
      );
      this.water.update(
        dt,
        this.world.lastSunElev,
        this.player.scale,
        this.world.sunEnu,
        this.world.moonEnu,
        this.player.getWaterInteractionState()
      );
      this.overlays.update();
      this.borders.update();
      this.multiplayer.update(dt, this.player, this.combat.getNetworkState());

      // Continuous realistic engine / outboard / drift / water-wake audio synthesis
      const boatTelNow = this.boats.getDriveTelemetry();
      const carTelNow = this.vehicles.getDriveTelemetry();
      if (boatTelNow) {
        this.audio.updateContinuousVehicleAudio('boat', boatTelNow.rpmFrac, boatTelNow.speedKmh, false);
      } else if (carTelNow) {
        this.audio.updateContinuousVehicleAudio('car', carTelNow.rpmFrac, carTelNow.speedKmh, carTelNow.isDrifting);
      } else {
        this.audio.updateContinuousVehicleAudio('none');
      }

      // Live combat hit-flash, weapon loadout bar & health bar update
      const cHud = this.combat.getHudState();
      if (this.elCombatHitFlash) {
        this.elCombatHitFlash.style.opacity = cHud.hitFlash > 0.01 ? String(cHud.hitFlash.toFixed(2)) : '0';
      }
      if (this.elWeaponBar) {
        this.elWeaponBar.classList.toggle('hidden', inVehicleOrBoat || this.player.scale > 4.0);
      }
      if (this.elCombatHud) {
        this.elCombatHud.classList.toggle('hidden', !cHud.showBar || inVehicleOrBoat);
        this.elCombatHpVal.textContent = String(cHud.hp);
        this.elCombatHpFill.style.width = `${Math.max(0, Math.min(100, cHud.hp))}%`;
        this.elCombatHpFill.classList.toggle('low', cHud.hp <= 35);
      }

      // Rolling FPS indicator updated ~2.5x per second
      fpsFrames++;
      fpsTimer += dt;
      if (fpsTimer >= 0.4) {
        const fps = Math.round(fpsFrames / fpsTimer);
        this.elFps.textContent = `${fps} FPS`;
        this.elFps.classList.toggle('fps-med', fps >= 25 && fps < 45);
        this.elFps.classList.toggle('fps-low', fps < 25);
        fpsFrames = 0;
        fpsTimer = 0;
      }

      // Update DOM telemetry at ~12 Hz to keep frame times buttery smooth on mobile
      hudTimer += dt;
      if (hudTimer >= 0.08) {
        hudTimer = 0;
        const t = this.player.getTelemetry();
        this.elHeadingDir.textContent = t.headingDir;
        this.elHeadingDeg.textContent = `${t.headingDeg}°`;
        if (this.infoExpanded) {
          this.elSpeed.textContent = t.speedText;
          this.elSteps.textContent = t.steps.toLocaleString();
          this.elElevation.textContent = `${t.elevationM.toLocaleString()} m`;
          this.elWeather.textContent = this.weather.getSummary();
        }

        // Refresh multiplayer roster distances once per second while modal is open
        if (!this.elMpModal.classList.contains('hidden')) {
          mpUiTimer += 0.08;
          if (mpUiTimer >= 1.2) {
            mpUiTimer = 0;
            this._syncMultiplayerUI();
          }
        } else {
          mpUiTimer = 0;
        }

        // Update vehicle / boat nearby prompt & live dashboard HUD
        const boatTel = this.boats.getDriveTelemetry();
        const driveTel = boatTel || this.vehicles.getDriveTelemetry();
        if (driveTel) {
          this.btnVehiclePrompt.classList.add('hidden');
          this.elDriveSpeedVal.textContent = String(driveTel.speedKmh);
          this.elDriveGearBadge.textContent = driveTel.gear;
          this.elDriveRpmFill.style.width = `${Math.round(10 + driveTel.rpmFrac * 90)}%`;
          this.elDriveDriftBadge.classList.toggle('hidden', !driveTel.isDrifting);
        } else if (this.boats.nearbyBoat) {
          const isTouch = this.input.shouldShowTouchUI();
          if (this.elVehiclePromptIcon) this.elVehiclePromptIcon.textContent = '🚤';
          this.elVehiclePromptText.textContent = isTouch
            ? `Tap to Board ${this.boats.nearbyBoat.preset.label}`
            : `Press E to Board ${this.boats.nearbyBoat.preset.label}`;
          this.btnVehiclePrompt.classList.remove('hidden');
        } else if (this.vehicles.nearbyCar) {
          const isTouch = this.input.shouldShowTouchUI();
          if (this.elVehiclePromptIcon) this.elVehiclePromptIcon.textContent = '🚗';
          this.elVehiclePromptText.textContent = isTouch
            ? `Tap to Drive ${this.vehicles.nearbyCar.preset.label}`
            : `Press E to Drive ${this.vehicles.nearbyCar.preset.label}`;
          this.btnVehiclePrompt.classList.remove('hidden');
        } else {
          this.btnVehiclePrompt.classList.add('hidden');
        }

        // Re-sync real-time radar clouds, wind-driven water, shoreline boats & roadside cars as player travels
        weatherCheckTimer += 0.08;
        if (weatherCheckTimer >= 3.0) {
          weatherCheckTimer = 0;
          this.weather.maybeUpdateForLocation(t.latDeg, t.lonDeg, Math.max(0, t.elevationM));
          // Fetch local human-scale water whenever at human/neighborhood scale (including right after shrinking!)
          if (this.player.scale <= 15.0) {
            this.water.maybeUpdateForLocation(t.latDeg, t.lonDeg, this.player.feetHeight);
          }
          if (this.player.scale <= 3.0) {
            this.vehicles.maybeSpawnNear(t.latDeg, t.lonDeg, Math.max(0, t.elevationM));
            this.boats.maybeSpawnNearShore(t.latDeg, t.lonDeg);
          }
        }
      }
    };

    requestAnimationFrame(frame);
  }
}

// Boot once CesiumJS script & DOM are ready
window.addEventListener('DOMContentLoaded', () => {
  window.walkTheWorldApp = new WalkTheWorldApp();
});
