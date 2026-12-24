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
} from './config.js?v=31';
import { WorldManager } from './world.js?v=31';
import { HumanAvatar } from './avatar.js?v=31';
import { PlayerController } from './player.js?v=31';
import { InputController } from './controls.js?v=31';
import { WeatherManager } from './weather.js?v=31';
import { MultiplayerManager, PLAYER_COLORS } from './multiplayer.js?v=31';
import { CountryBordersManager } from './borders.js?v=31';
import { VehicleManager } from './vehicles.js?v=31';

class WalkTheWorldApp {
  constructor() {
    this.world = new WorldManager('cesiumContainer');
    this.avatar = new HumanAvatar(this.world.viewer);
    this.player = new PlayerController(this.world, this.avatar);
    this.weather = new WeatherManager(this.world.viewer, this.world);
    this.borders = new CountryBordersManager(this.world.viewer, this.world);
    this.vehicles = new VehicleManager(this.world.viewer, this.world);
    this.multiplayer = new MultiplayerManager(this.world.viewer, this.world, {
      onStateChange: () => this._syncMultiplayerUI(),
    });
    this.activeTab = 'google'; // 'google' | 'ion'
    this.hasStarted = false;
    this.userManuallyTeleported = false;
    this.infoExpanded = false;
    this.currentPlaceName = DEMO_ORIGIN.name;

    this.input = new InputController(this.world.viewer.canvas, {
      onLook: (dYaw, dPitch) => {
        if (this.vehicles.isDriving()) {
          this.vehicles.addLookDelta(dYaw, dPitch);
        } else {
          this.player.addLookDelta(dYaw, dPitch);
        }
      },
      onInteractVehicle: () => this._handleInteractVehicle(),
      onToggleView: () => this._handleToggleView(),
      onToggleFly: () => this._handleToggleFly(),
      onSnapGround: () => this._handleSnapGround(),
      onOpenTeleport: () => this.openTeleportModal(),
      onScaleStep: (factor) => this.player.scaleBy(factor),
      onResetSize: () => this.player.resetToHumanSize(),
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

    // Vehicle prompt & driving dashboard HUD
    this.btnVehiclePrompt = document.getElementById('vehiclePrompt');
    this.elVehiclePromptText = document.getElementById('vehiclePromptText');
    this.elDriveHud = document.getElementById('driveHud');
    this.elDriveSpeedVal = document.getElementById('driveSpeedVal');
    this.elDriveCarName = document.getElementById('driveCarName');
    this.elDriveDriftBadge = document.getElementById('driveDriftBadge');
    this.elDriveGearBadge = document.getElementById('driveGearBadge');
    this.elDriveRpmFill = document.getElementById('driveRpmFill');
    this.btnDriveCam = document.getElementById('btnDriveCam');
    this.btnDriveExit = document.getElementById('btnDriveExit');

    // Top HUD buttons
    this.btnLocation = document.getElementById('btnLocation');
    this.btnMultiplayer = document.getElementById('btnMultiplayer');
    this.elOnlineCount = document.getElementById('hudOnlineCount');
    this.btnViewMode = document.getElementById('btnViewMode');
    this.btnFlyMode = document.getElementById('btnFlyMode');
    this.btnApiSettings = document.getElementById('btnApiSettings');

    // Multiplayer modal
    this.elMpModal = document.getElementById('multiplayerModal');
    this.btnCloseMp = document.getElementById('btnCloseMp');
    this.elMpStatusBadge = document.getElementById('mpStatusBadge');
    this.inputPlayerName = document.getElementById('inputPlayerName');
    this.elMpSwatches = document.getElementById('mpColorSwatches');
    this.btnJoinPublic = document.getElementById('btnJoinPublic');
    this.btnCreateRoom = document.getElementById('btnCreateRoom');
    this.btnCopyInvite = document.getElementById('btnCopyInvite');
    this.mpRoomForm = document.getElementById('mpRoomForm');
    this.inputRoomCode = document.getElementById('inputRoomCode');
    this.elMpFeedback = document.getElementById('mpFeedback');
    this.elMpRoomTag = document.getElementById('mpRoomTag');
    this.elMpPlayerList = document.getElementById('mpPlayerList');

    // Setup modal
    this.elSetupModal = document.getElementById('setupModal');
    this.btnCloseSetup = document.getElementById('btnCloseSetup');
    this.tabGoogle = document.getElementById('tabGoogle');
    this.tabIon = document.getElementById('tabIon');
    this.panelGoogle = document.getElementById('panelGoogle');
    this.panelIon = document.getElementById('panelIon');
    this.inputGoogleKey = document.getElementById('inputGoogleKey');
    this.inputIonToken = document.getElementById('inputIonToken');
    this.btnToggleGoogleKey = document.getElementById('btnToggleGoogleKey');
    this.btnToggleIonToken = document.getElementById('btnToggleIonToken');
    this.elSetupError = document.getElementById('setupError');
    this.btnLaunchGoogle = document.getElementById('btnLaunchGoogle');
    this.btnLaunchDemo = document.getElementById('btnLaunchDemo');
    this.elInAppSettings = document.getElementById('inAppSettings');

    // Settings controls
    this.selectSpeedMult = document.getElementById('selectSpeedMult');
    this.selectQuality = document.getElementById('selectQuality');
    this.sliderFov = document.getElementById('sliderFov');
    this.elFovValue = document.getElementById('fovValueLabel');
    this.checkCountryBorders = document.getElementById('checkCountryBorders');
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
    this.btnSnapGroundModal = document.getElementById('btnSnapGroundModal');
    this.elPresetGrid = document.getElementById('presetGrid');

    // Events: Setup Modal
    this.tabGoogle.addEventListener('click', () => this._switchTab('google'));
    this.tabIon.addEventListener('click', () => this._switchTab('ion'));

    this.btnToggleGoogleKey.addEventListener('click', () => {
      this.inputGoogleKey.type = this.inputGoogleKey.type === 'password' ? 'text' : 'password';
    });
    this.btnToggleIonToken.addEventListener('click', () => {
      this.inputIonToken.type = this.inputIonToken.type === 'password' ? 'text' : 'password';
    });

    this.btnLaunchGoogle.addEventListener('click', () => this._launchGoogleWorld());
    this.btnLaunchDemo.addEventListener('click', () => this._launchDemoWorld());
    this.btnCloseSetup.addEventListener('click', () => this.closeModals());

    // Events: HUD buttons
    this.btnLocation.addEventListener('click', () => this.openTeleportModal());
    this.btnMultiplayer.addEventListener('click', () => this.openMultiplayerModal());
    this.btnTelemetryToggle.addEventListener('click', () => this._toggleInfoCard());
    this.btnViewMode.addEventListener('click', () => this._handleToggleView());
    this.btnFlyMode.addEventListener('click', () => this._handleToggleFly());
    this.btnApiSettings.addEventListener('click', () => this.openSetupModal());
    this.btnDropNow.addEventListener('click', () => this.player.snapToGround());
    this.btnVehiclePrompt.addEventListener('click', () => this._handleInteractVehicle());
    this.btnDriveCam.addEventListener('click', () => this._handleToggleView());
    this.btnDriveExit.addEventListener('click', () => this._handleInteractVehicle());

    // Events: Multiplayer modal
    this.btnCloseMp.addEventListener('click', () => this.closeModals());
    this.inputPlayerName.addEventListener('change', () => {
      this.multiplayer.setProfile(this.inputPlayerName.value, this.multiplayer.playerColor);
    });
    this.btnJoinPublic.addEventListener('click', () => {
      this.inputRoomCode.value = '';
      this.multiplayer.joinRoom('public');
      this._showMpFeedback('Joined the Global Public World!');
    });
    this.btnCreateRoom.addEventListener('click', () => {
      const code = this.multiplayer.generateFriendRoomCode();
      this.inputRoomCode.value = code.toUpperCase();
      this.multiplayer.joinRoom(code);
      this._copyMpInvite(`Created private room ${code.toUpperCase()} — invite link copied!`);
    });
    this.btnCopyInvite.addEventListener('click', () => {
      this._copyMpInvite('Invite link copied! Share it with friends to play together.');
    });
    this.mpRoomForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const raw = this.inputRoomCode.value.trim();
      if (!raw) return;
      this.multiplayer.joinRoom(raw);
      this._showMpFeedback(`Joined room ${this.multiplayer.roomCode.toUpperCase()}!`);
    });

    // Events: Settings
    this.selectSpeedMult.addEventListener('change', () => {
      this.player.speedMultiplier = parseFloat(this.selectSpeedMult.value) || 1.0;
    });
    this.selectQuality.addEventListener('change', () => {
      this.world.setQuality(this.selectQuality.value);
    });
    this.sliderFov.addEventListener('input', () => {
      const deg = parseInt(this.sliderFov.value, 10) || 68;
      this.elFovValue.textContent = `${deg}°`;
      this.world.setFov(deg);
      try { localStorage.setItem(STORAGE_KEYS.FOV, String(deg)); } catch {}
    });
    this.checkCountryBorders.addEventListener('change', () => {
      const on = this.checkCountryBorders.checked;
      this.borders.setEnabled(on);
      try { localStorage.setItem(STORAGE_KEYS.COUNTRY_BORDERS, on ? '1' : '0'); } catch {}
    });
    this.checkHeadBob.addEventListener('change', () => {
      this.player.headBobEnabled = this.checkHeadBob.checked;
    });
    this.checkForceTouch.addEventListener('change', () => {
      this.input.setForceTouch(this.checkForceTouch.checked);
    });

    // Hydrate saved FOV & Country Borders preferences
    try {
      const savedFov = parseInt(localStorage.getItem(STORAGE_KEYS.FOV), 10);
      const initFov = Number.isFinite(savedFov) ? Math.max(45, Math.min(115, savedFov)) : this.world.getFovDeg();
      this.sliderFov.value = String(initFov);
      this.elFovValue.textContent = `${initFov}°`;
      if (Number.isFinite(savedFov)) this.world.setFov(initFov);

      const savedBorders = localStorage.getItem(STORAGE_KEYS.COUNTRY_BORDERS) === '1';
      this.checkCountryBorders.checked = savedBorders;
      if (savedBorders) this.borders.setEnabled(true);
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
      if (this.vehicles.isDriving()) this._handleInteractVehicle();
      this.player.resetToHumanSize();
      const car = this.vehicles.spawnCarInFrontOfPlayer(this.player);
      if (car) {
        this._setStatusToast(`Spawned ${car.preset.label} ahead — walk up & press E to drive!`, false);
        setTimeout(() => {
          if (!this.player.landingState) this._setStatusToast(null);
        }, 2600);
      }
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

  _switchTab(tab) {
    this.activeTab = tab;
    const isGoogle = tab === 'google';
    this.tabGoogle.classList.toggle('active', isGoogle);
    this.tabGoogle.setAttribute('aria-selected', String(isGoogle));
    this.tabIon.classList.toggle('active', !isGoogle);
    this.tabIon.setAttribute('aria-selected', String(!isGoogle));
    this.panelGoogle.classList.toggle('hidden', !isGoogle);
    this.panelIon.classList.toggle('hidden', isGoogle);
    this.btnLaunchGoogle.textContent = isGoogle
      ? '🌍 Launch Google 3D Maps'
      : '🌍 Launch Google 3D Maps (via Ion)';
    this._showSetupError('');
  }

  _hydrateSavedCredentials() {
    const params = new URLSearchParams(window.location.search);
    const urlKey = params.get('key') || params.get('googleKey');
    const urlIon = params.get('ion') || params.get('ionToken');

    const savedKey = urlKey || localStorage.getItem(STORAGE_KEYS.GOOGLE_API_KEY) || '';
    const savedIon =
      urlIon ||
      localStorage.getItem(STORAGE_KEYS.CESIUM_ION_TOKEN) ||
      DEFAULT_CESIUM_ION_TOKEN ||
      '';

    if (savedKey) this.inputGoogleKey.value = savedKey;
    if (savedIon) this.inputIonToken.value = savedIon;

    // Auto-launch straight into Google 3D Maps without showing the setup page
    if (urlKey) {
      this._switchTab('google');
      this._launchGoogleWorld();
    } else if (savedIon) {
      this._switchTab('ion');
      this._launchGoogleWorld();
    } else if (savedKey) {
      this._switchTab('google');
      this._launchGoogleWorld();
    } else {
      this.elSetupModal.classList.remove('hidden');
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
    this.btnLaunchGoogle.disabled = true;
    const origText = this.btnLaunchGoogle.textContent;
    this.btnLaunchGoogle.textContent = 'Connecting to Google 3D Maps...';
    this._setStatusToast('Allow location to spawn at your spot...', false);

    // Ask for the user's location immediately in parallel with loading Google 3D Tiles
    const locationPromise = this._requestInitialLocation((lateLoc) => {
      if (this.hasStarted && !this.userManuallyTeleported && this.world.mode !== 'demo') {
        this.currentPlaceName = lateLoc.name;
        this.elPlaceName.textContent = lateLoc.name;
        this.player.teleport(lateLoc.lat, lateLoc.lon, 0, lateLoc.approxHeight);
        this.weather.maybeUpdateForLocation(lateLoc.lat, lateLoc.lon, lateLoc.approxHeight, true);
        this.vehicles.maybeSpawnNear(lateLoc.lat, lateLoc.lon, lateLoc.approxHeight, true);
        this._resolvePlaceLabel(lateLoc.lat, lateLoc.lon);
      }
    });

    try {
      if (this.activeTab === 'google') {
        const key = this.inputGoogleKey.value.trim();
        await this.world.loadGoogle3DTiles(key);
        localStorage.setItem(STORAGE_KEYS.GOOGLE_API_KEY, key);
      } else {
        const token = this.inputIonToken.value.trim();
        await this.world.loadGoogleViaCesiumIon(token);
        localStorage.setItem(STORAGE_KEYS.CESIUM_ION_TOKEN, token);
      }

      const userLoc = await locationPromise;
      const startLoc = userLoc || PRESET_LOCATIONS[0]; // Spawn at user's GPS location or fallback to Times Square
      this._enterWorld(startLoc, 'Google 3D Maps');
      if (userLoc) {
        this._resolvePlaceLabel(userLoc.lat, userLoc.lon);
      }
    } catch (err) {
      console.error(err);
      this._setStatusToast(null);
      this.elSetupModal.classList.remove('hidden');
      const rawMsg = err?.message || 'Failed to load Google Photorealistic 3D Tiles.';
      this._showSetupError(
        `${rawMsg} Check your token/key in Settings, or try Demo Plaza below.`
      );
    } finally {
      this.btnLaunchGoogle.disabled = false;
      this.btnLaunchGoogle.textContent = origText;
    }
  }

  async _launchDemoWorld() {
    this._showSetupError('');
    await this.world.loadDemoPlaza();
    this._enterWorld(DEMO_ORIGIN, 'Demo Plaza • Connect Google Key in ⚙️');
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
    if (this.multiplayer.roomCode !== 'public') {
      this.inputRoomCode.value = this.multiplayer.roomCode.toUpperCase();
    }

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
    const isPublic = this.multiplayer.roomCode === 'public';

    this.elOnlineCount.textContent = String(count);
    this.elOnlineCount.classList.toggle('hidden', !isConnected);
    this.btnMultiplayer.classList.toggle('active', count > 1);

    if (this.elMpModal.classList.contains('hidden')) return;

    if (isConnected) {
      this.elMpStatusBadge.textContent = isPublic
        ? `🟢 CONNECTED • ${count} ONLINE`
        : `🟢 ROOM ${this.multiplayer.roomCode.toUpperCase()} • ${count} ONLINE`;
    } else if (this.multiplayer.status === 'connecting') {
      this.elMpStatusBadge.textContent = '🟡 CONNECTING...';
    } else {
      this.elMpStatusBadge.textContent = '🔴 RECONNECTING...';
    }

    this.elMpRoomTag.textContent = isPublic ? 'Public World' : `Room ${this.multiplayer.roomCode.toUpperCase()}`;

    for (const btn of this.elMpSwatches.querySelectorAll('.mp-swatch')) {
      btn.classList.toggle('active', btn.dataset.color === this.multiplayer.playerColor);
    }

    // Build live roster list (You + all remote players sorted by distance)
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
      empty.textContent = isPublic
        ? 'No other explorers online right now—copy an invite link to walk with friends!'
        : 'Waiting for friends to join this room—tap "Copy Invite Link" above!';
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
    if (this.vehicles.isDriving()) {
      this.vehicles.forceExit();
      this.input.setDrivingMode(false);
      this.elDriveHud.classList.add('hidden');
    }
    this.player.teleport(loc.lat, loc.lon, loc.headingDeg || 0, loc.approxHeight ?? 20);
    this.weather.maybeUpdateForLocation(loc.lat, loc.lon, loc.approxHeight ?? 20, true);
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
    if (!this.hasStarted) return;
    const res = this.vehicles.toggleEnterExit(this.player);
    if (!res) return;
    const driving = res.action === 'entered';
    this.input.setDrivingMode(driving);
    this.elDriveHud.classList.toggle('hidden', !driving);
    if (driving) {
      this.btnVehiclePrompt.classList.add('hidden');
      this.elDriveCarName.textContent = res.car.preset.label;
      this.elViewModeLabel.textContent = this.vehicles.cameraMode === 'chase' ? '3P' : '1P';
    } else {
      this.elViewModeLabel.textContent = this.player.viewMode === '1p' ? '1P' : '3P';
    }
  }

  _handleToggleView() {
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
    if (this.vehicles.isDriving()) return;
    const isFly = this.player.toggleFlyMode();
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
      if (!this.vehicles.isDriving()) {
        this.player.update(dt, inputState);
      }
      this.vehicles.update(dt, inputState, this.player);
      this.world.updateCelestial(this.player.scale);
      this.weather.update(
        dt,
        this.world.lastSunElev,
        this.player.scale,
        this.world.sunEnu,
        this.player.feetHeight
      );
      this.borders.update();
      this.multiplayer.update(dt, this.player);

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

        // Update vehicle nearby prompt & live driving dashboard HUD
        const driveTel = this.vehicles.getDriveTelemetry();
        if (driveTel) {
          this.elDriveSpeedVal.textContent = String(driveTel.speedKmh);
          this.elDriveGearBadge.textContent = driveTel.gear;
          this.elDriveRpmFill.style.width = `${Math.round(10 + driveTel.rpmFrac * 90)}%`;
          this.elDriveDriftBadge.classList.toggle('hidden', !driveTel.isDrifting);
        } else if (this.vehicles.nearbyCar) {
          const isTouch = this.input.shouldShowTouchUI();
          this.elVehiclePromptText.textContent = isTouch
            ? `Tap to Drive ${this.vehicles.nearbyCar.preset.label}`
            : `Press E to Drive ${this.vehicles.nearbyCar.preset.label}`;
          this.btnVehiclePrompt.classList.remove('hidden');
        } else {
          this.btnVehiclePrompt.classList.add('hidden');
        }

        // Re-sync real-time radar clouds & roadside cars as player travels across the map
        weatherCheckTimer += 0.08;
        if (weatherCheckTimer >= 3.0) {
          weatherCheckTimer = 0;
          this.weather.maybeUpdateForLocation(t.latDeg, t.lonDeg, Math.max(0, t.elevationM));
          if (this.player.scale <= 3.0) {
            this.vehicles.maybeSpawnNear(t.latDeg, t.lonDeg, Math.max(0, t.elevationM));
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
