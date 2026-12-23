/**
 * WalkTheWorld — Main Application Entry Point
 * Connects WorldManager (Google 3D Maps / Demo Plaza), HumanAvatar (180 cm),
 * PlayerController, InputController (Desktop + Phone), and HUD/Modals.
 */

import {
  DEFAULT_CESIUM_ION_TOKEN,
  DEMO_ORIGIN,
  PRESET_LOCATIONS,
  SIZE_LIMITS,
  SIZE_PRESETS,
  STORAGE_KEYS,
  formatLength,
} from './config.js?v=11';
import { WorldManager } from './world.js?v=11';
import { HumanAvatar } from './avatar.js?v=11';
import { PlayerController } from './player.js?v=11';
import { InputController } from './controls.js?v=11';

class WalkTheWorldApp {
  constructor() {
    this.world = new WorldManager('cesiumContainer');
    this.avatar = new HumanAvatar(this.world.viewer);
    this.player = new PlayerController(this.world, this.avatar);
    this.activeTab = 'google'; // 'google' | 'ion'
    this.hasStarted = false;
    this.userManuallyTeleported = false;
    this.currentPlaceName = DEMO_ORIGIN.name;

    this.input = new InputController(this.world.viewer.canvas, {
      onLook: (dYaw, dPitch) => this.player.addLookDelta(dYaw, dPitch),
      onToggleView: () => this._handleToggleView(),
      onToggleFly: () => this._handleToggleFly(),
      onSnapGround: () => this._handleSnapGround(),
      onOpenTeleport: () => this.openTeleportModal(),
      onScaleStep: (factor) => this.player.scaleBy(factor),
      onResetSize: () => this.player.resetToHumanSize(),
    });

    this.player.onStatusChange = (text, showDrop) => this._setStatusToast(text, showDrop);
    this.player.onScaleChange = (heightM, scale) => this._syncSizeUI(heightM, scale);

    this._bindUI();
    this._populatePresets();
    this._populateSizePresets();
    this._hydrateSavedCredentials();
    this._startLoop();
  }

  _bindUI() {
    // HUD elements
    this.elTopHud = document.getElementById('topHud');
    this.elTelemetry = document.getElementById('telemetryCard');
    this.elPlaceName = document.getElementById('hudPlaceName');
    this.elModeBadge = document.getElementById('hudModeBadge');
    this.elHeadingDir = document.getElementById('hudHeadingDir');
    this.elHeadingDeg = document.getElementById('hudHeadingDeg');
    this.elPlayerHeight = document.getElementById('hudPlayerHeight');
    this.elEyeHeight = document.getElementById('hudEyeHeight');
    this.elSpeed = document.getElementById('hudSpeed');
    this.elSteps = document.getElementById('hudSteps');
    this.elElevation = document.getElementById('hudElevation');
    this.elViewModeLabel = document.getElementById('viewModeLabel');
    this.elFlyModeLabel = document.getElementById('flyModeLabel');

    // Size control panel elements
    this.btnSizePanel = document.getElementById('btnSizePanel');
    this.elSizeBadge = document.getElementById('hudSizeBadge');
    this.elSizePanel = document.getElementById('sizePanel');
    this.elSizePanelHeight = document.getElementById('sizePanelHeight');
    this.elSizePanelScale = document.getElementById('sizePanelScale');
    this.btnSizeShrink = document.getElementById('btnSizeShrink');
    this.btnSizeGrow = document.getElementById('btnSizeGrow');
    this.btnSizeReset = document.getElementById('btnSizeReset');
    this.rangePlayerSize = document.getElementById('rangePlayerSize');
    this.elSizePresetsRow = document.getElementById('sizePresetsRow');
    this.sizePresetButtons = [];

    // Time of Day, Starfield & Shadows panel elements
    this.btnTimePanel = document.getElementById('btnTimePanel');
    this.elTimeIcon = document.getElementById('hudTimeIcon');
    this.elTimeBadge = document.getElementById('hudTimeBadge');
    this.elTimePanel = document.getElementById('timePanel');
    this.elTimePanelClock = document.getElementById('timePanelClock');
    this.elTimePanelPhase = document.getElementById('timePanelPhase');
    this.btnTimeCycle = document.getElementById('btnTimeCycle');
    this.rangeTimeHud = document.getElementById('rangeTimeHud');
    this.timePresetButtons = Array.from(document.querySelectorAll('.time-preset-btn'));
    this.checkShadows = document.getElementById('checkShadows');
    this.checkAlwaysStars = document.getElementById('checkAlwaysStars');

    this.elStatusToast = document.getElementById('statusToast');
    this.elStatusToastText = document.getElementById('statusToastText');
    this.btnDropNow = document.getElementById('btnDropNow');

    // Top HUD buttons
    this.btnLocation = document.getElementById('btnLocation');
    this.btnViewMode = document.getElementById('btnViewMode');
    this.btnFlyMode = document.getElementById('btnFlyMode');
    this.btnApiSettings = document.getElementById('btnApiSettings');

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
    this.rangeSunTime = document.getElementById('rangeSunTime');
    this.elSunTimeLabel = document.getElementById('sunTimeLabel');
    this.checkHeadBob = document.getElementById('checkHeadBob');
    this.checkForceTouch = document.getElementById('checkForceTouch');

    // Teleport modal
    this.elTeleportModal = document.getElementById('teleportModal');
    this.btnCloseTeleport = document.getElementById('btnCloseTeleport');
    this.searchForm = document.getElementById('searchForm');
    this.inputSearchPlace = document.getElementById('inputSearchPlace');
    this.elSearchFeedback = document.getElementById('searchFeedback');
    this.btnMyLocation = document.getElementById('btnMyLocation');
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
    this.btnTimePanel.addEventListener('click', () => this._toggleTimePanel());
    this.btnSizePanel.addEventListener('click', () => this._toggleSizePanel());
    this.btnViewMode.addEventListener('click', () => this._handleToggleView());
    this.btnFlyMode.addEventListener('click', () => this._handleToggleFly());
    this.btnApiSettings.addEventListener('click', () => this.openSetupModal());
    this.btnDropNow.addEventListener('click', () => this.player.snapToGround());

    // Events: Time of Day, Starfield & Sun Shadows
    this.rangeTimeHud.addEventListener('input', () => {
      this._setSunTime(parseFloat(this.rangeTimeHud.value));
    });
    for (const btn of this.timePresetButtons) {
      btn.addEventListener('click', () => {
        this._setSunTime(parseFloat(btn.dataset.hour));
      });
    }
    this.btnTimeCycle.addEventListener('click', () => {
      this.world.timeFlowPlaying = !this.world.timeFlowPlaying;
      this.btnTimeCycle.classList.toggle('active', this.world.timeFlowPlaying);
      this.btnTimeCycle.textContent = this.world.timeFlowPlaying ? '⏸ Pause' : '▶ Cycle';
    });
    this.checkShadows.addEventListener('change', () => {
      this.world.setShadowsEnabled(this.checkShadows.checked);
    });
    this.checkAlwaysStars.addEventListener('change', () => {
      this.world.setAlwaysShowStars(this.checkAlwaysStars.checked);
    });
    this._syncTimeUI(this.world.sunHour);

    // Events: Player Size Controls
    this.btnSizeShrink.addEventListener('click', () => this.player.scaleBy(0.5));
    this.btnSizeGrow.addEventListener('click', () => this.player.scaleBy(2.0));
    this.btnSizeReset.addEventListener('click', () => this.player.resetToHumanSize());
    this.rangePlayerSize.addEventListener('input', () => {
      const t = parseFloat(this.rangePlayerSize.value) / 1000;
      const heightM = this._sliderToHeight(t);
      this.player.setTargetHeightMeters(heightM, { landIfShrinking: false });
    });
    this.rangePlayerSize.addEventListener('change', () => {
      const t = parseFloat(this.rangePlayerSize.value) / 1000;
      if (t <= 0.01) {
        this.player.resetToHumanSize();
      }
    });

    // Events: Settings
    this.selectSpeedMult.addEventListener('change', () => {
      this.player.speedMultiplier = parseFloat(this.selectSpeedMult.value) || 1.0;
    });
    this.selectQuality.addEventListener('change', () => {
      this.world.setQuality(this.selectQuality.value);
    });
    this.rangeSunTime.addEventListener('input', () => {
      this._setSunTime(parseFloat(this.rangeSunTime.value));
    });
    this.checkHeadBob.addEventListener('change', () => {
      this.player.headBobEnabled = this.checkHeadBob.checked;
    });
    this.checkForceTouch.addEventListener('change', () => {
      this.input.setForceTouch(this.checkForceTouch.checked);
    });

    // Events: Teleport Modal
    this.btnCloseTeleport.addEventListener('click', () => this.closeModals());
    this.searchForm.addEventListener('submit', (e) => {
      e.preventDefault();
      this._handleSearchPlace();
    });
    this.btnMyLocation.addEventListener('click', () => this._handleMyGpsLocation());
    this.btnSnapGroundModal.addEventListener('click', () => {
      this.closeModals();
      this._handleSnapGround();
    });

    // Allow Escape to close modals
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.hasStarted) {
        if (!this.elTeleportModal.classList.contains('hidden') || !this.elSetupModal.classList.contains('hidden')) {
          this.closeModals();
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

  _populateSizePresets() {
    this.elSizePresetsRow.innerHTML = '';
    this.sizePresetButtons = [];
    for (const preset of SIZE_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'size-preset-chip';
      btn.textContent = preset.label;
      btn.title = `${preset.desc} (${preset.label})`;
      btn.dataset.height = String(preset.heightM);
      btn.addEventListener('click', () => {
        const isHumanReset = preset.heightM <= SIZE_LIMITS.MIN_HEIGHT_M * 1.05;
        this.player.setTargetHeightMeters(preset.heightM, { landIfShrinking: isHumanReset });
      });
      this.elSizePresetsRow.appendChild(btn);
      this.sizePresetButtons.push(btn);
    }
    this._syncSizeUI(SIZE_LIMITS.MIN_HEIGHT_M, 1.0);
  }

  _sliderToHeight(t) {
    const minLog = Math.log(SIZE_LIMITS.MIN_HEIGHT_M);
    const maxLog = Math.log(SIZE_LIMITS.MAX_HEIGHT_M);
    return Math.exp(minLog + t * (maxLog - minLog));
  }

  _heightToSlider(heightM) {
    const minLog = Math.log(SIZE_LIMITS.MIN_HEIGHT_M);
    const maxLog = Math.log(SIZE_LIMITS.MAX_HEIGHT_M);
    const clamped = Math.max(SIZE_LIMITS.MIN_HEIGHT_M, Math.min(SIZE_LIMITS.MAX_HEIGHT_M, heightM));
    return Math.round(((Math.log(clamped) - minLog) / (maxLog - minLog)) * 1000);
  }

  _toggleSizePanel() {
    const willOpen = this.elSizePanel.classList.contains('hidden');
    if (willOpen) {
      this.elTimePanel.classList.add('hidden');
      this.btnTimePanel.classList.remove('active');
    }
    this.elSizePanel.classList.toggle('hidden', !willOpen);
    this.btnSizePanel.classList.toggle('active', willOpen);
  }

  _toggleTimePanel() {
    const willOpen = this.elTimePanel.classList.contains('hidden');
    if (willOpen) {
      this.elSizePanel.classList.add('hidden');
      this.btnSizePanel.classList.remove('active');
    }
    this.elTimePanel.classList.toggle('hidden', !willOpen);
    this.btnTimePanel.classList.toggle('active', willOpen);
  }

  _setSunTime(hour) {
    this.world.setSunHour(hour);
    this._syncTimeUI(this.world.sunHour);
  }

  _syncTimeUI(hour) {
    const wrapped = ((hour % 24) + 24) % 24;
    const totalMins = Math.round(wrapped * 60) % (24 * 60);
    const hh = Math.floor(totalMins / 60).toString().padStart(2, '0');
    const mm = (totalMins % 60).toString().padStart(2, '0');
    const timeStr = `${hh}:${mm}`;

    let icon = '☀️';
    let phase = 'Midday Sun';
    let isNight = false;
    if (wrapped < 5.2 || wrapped >= 20.5) {
      icon = '🌌';
      phase = 'Starry Night';
      isNight = true;
    } else if (wrapped < 7.5) {
      icon = '🌅';
      phase = 'Sunrise';
    } else if (wrapped < 15.5) {
      icon = '☀️';
      phase = 'Daytime';
    } else if (wrapped < 18.2) {
      icon = '🌇';
      phase = 'Golden Afternoon';
    } else {
      icon = '🌇';
      phase = 'Sunset & Twilight';
    }

    this.elTimeIcon.textContent = icon;
    this.elTimeBadge.textContent = timeStr;
    this.elTimePanelClock.textContent = timeStr;
    this.elTimePanelPhase.textContent = phase;
    this.elSunTimeLabel.textContent = timeStr;
    this.btnTimePanel.classList.toggle('night', isNight);

    this.rangeTimeHud.value = String(wrapped);
    this.rangeSunTime.value = String(wrapped);
  }

  _syncSizeUI(heightM, scale) {
    const formatted = formatLength(heightM);
    this.elSizeBadge.textContent = formatted;
    this.elSizePanelHeight.textContent = formatted;
    this.btnSizePanel.classList.toggle('giant', scale > 1.2);

    const scaleStr = scale < 10
      ? `${scale.toFixed(1).replace(/\.0$/, '')}×`
      : scale < 1000
        ? `${Math.round(scale)}×`
        : `${Math.round(scale).toLocaleString()}×`;
    this.elSizePanelScale.textContent = `${scaleStr} human scale`;

    this.rangePlayerSize.value = String(this._heightToSlider(heightM));

    // Highlight nearest preset chip
    let bestBtn = null;
    let bestRatio = Infinity;
    for (const btn of this.sizePresetButtons) {
      const ph = parseFloat(btn.dataset.height);
      const ratio = Math.abs(Math.log(heightM / ph));
      if (ratio < bestRatio) {
        bestRatio = ratio;
        bestBtn = btn;
      }
      btn.classList.remove('active');
    }
    if (bestBtn && bestRatio < 0.45) {
      bestBtn.classList.add('active');
    }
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
    this.elTelemetry.classList.remove('hidden');
    this.btnCloseSetup.classList.remove('hidden');
    this.elInAppSettings.classList.remove('hidden');

    this.closeModals();
    this.player.teleport(loc.lat, loc.lon, loc.headingDeg || 0, loc.approxHeight ?? 15);
  }

  openSetupModal() {
    this.elSizePanel.classList.add('hidden');
    this.btnSizePanel.classList.remove('active');
    this.elTimePanel.classList.add('hidden');
    this.btnTimePanel.classList.remove('active');
    this.elTeleportModal.classList.add('hidden');
    this.elSetupModal.classList.remove('hidden');
    this.input.setPaused(true);
  }

  openTeleportModal() {
    if (!this.hasStarted) return;
    this.elSizePanel.classList.add('hidden');
    this.btnSizePanel.classList.remove('active');
    this.elTimePanel.classList.add('hidden');
    this.btnTimePanel.classList.remove('active');
    this.elSetupModal.classList.add('hidden');
    this.elTeleportModal.classList.remove('hidden');
    this.elSearchFeedback.classList.add('hidden');
    this.input.setPaused(true);
  }

  closeModals() {
    this.elSetupModal.classList.add('hidden');
    this.elTeleportModal.classList.add('hidden');
    if (this.hasStarted) {
      this.input.setPaused(false);
    }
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
    this.player.teleport(loc.lat, loc.lon, loc.headingDeg || 0, loc.approxHeight ?? 20);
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

  _handleToggleView() {
    const mode = this.player.toggleViewMode();
    this.elViewModeLabel.textContent = mode === '1p' ? '1P' : '3P';
    this.btnViewMode.classList.toggle('active', mode === '3p');
  }

  _handleToggleFly() {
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

    const frame = (now) => {
      requestAnimationFrame(frame);
      const dt = (now - lastTime) / 1000;
      lastTime = now;

      if (!this.hasStarted) return;

      const inputState = this.input.pollFrameInput();
      this.player.update(dt, inputState);

      // Advance live day-night cycle smoothly when playing
      if (this.world.timeFlowPlaying) {
        this._setSunTime(this.world.sunHour + Math.min(dt, 0.05) * 0.5);
      }

      // Update DOM telemetry at ~12 Hz to keep frame times buttery smooth on mobile
      hudTimer += dt;
      if (hudTimer >= 0.08) {
        hudTimer = 0;
        const t = this.player.getTelemetry();
        this.elHeadingDir.textContent = t.headingDir;
        this.elHeadingDeg.textContent = `${t.headingDeg}°`;
        this.elPlayerHeight.textContent = t.heightText;
        this.elEyeHeight.textContent = t.eyeHeightText;
        this.elSpeed.textContent = t.speedText;
        this.elSteps.textContent = t.steps.toLocaleString();
        this.elElevation.textContent = `${t.elevationM.toLocaleString()} m`;
        this.elSizeBadge.textContent = t.heightText;
      }
    };

    requestAnimationFrame(frame);
  }
}

// Boot once CesiumJS script & DOM are ready
window.addEventListener('DOMContentLoaded', () => {
  window.walkTheWorldApp = new WalkTheWorldApp();
});
