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
} from './config.js?v=91';
import { WorldManager } from './world.js?v=89';
import { HumanAvatar } from './avatar.js?v=81';
import { PlayerController } from './player.js?v=89';
import { Backpack3DManager } from './backpack3d.js?v=90';
import { InputController } from './controls.js?v=91';
import { GamepadManager } from './gamepad.js?v=74';
import { GoogleAuthManager } from './auth.js?v=76';
import { HouseInteriorManager, STORABLE_ITEMS_META } from './interiors.js?v=89';
import { WeatherManager } from './weather.js?v=69';
import { WaterManager } from './water.js?v=83';
import { MultiplayerManager, PLAYER_COLORS } from './multiplayer.js?v=92';
import { ProximityVoiceManager } from './voice.js?v=69';
import { CountryBordersManager } from './borders.js?v=59';
import { VehicleManager } from './vehicles.js?v=65';
import { BoatManager } from './boats.js?v=59';
import { CombatManager } from './combat.js?v=89';
import { PlanetaryOverlaysManager } from './overlays.js?v=88';
import { SoundEngine } from './audio.js?v=73';
import { ARCameraManager } from './ar-camera.js?v=59';
import { WorldScanManager, SUPABASE_SETUP_SQL } from './scans.js?v=59';
import { GraffitiManager, GRAFFITI_COLORS } from './graffiti.js?v=59';
import { FpvDroneManager } from './drone.js?v=92';
import { KingOfTheHillManager } from './koth.js?v=81';

const Cesium = window.Cesium;

class WalkTheWorldApp {
  constructor() {
    this.audio = new SoundEngine();
    this.gamepad = new GamepadManager();
    this.world = new WorldManager('cesiumContainer');
    this.avatar = new HumanAvatar(this.world.viewer);
    this.weather = new WeatherManager(this.world.viewer, this.world);
    this.water = new WaterManager(this.world.viewer, this.world, this.weather);
    this.overlays = new PlanetaryOverlaysManager(this.world.viewer, this.world);
    this.player = new PlayerController(this.world, this.avatar, this.water, this.audio);
    this.backpack3d = new Backpack3DManager(this.world.viewer, this.audio, {
      onSelectItem: (itemId) => this._handleBackpackItemSelect(itemId),
      getItemHint: (itemId) => this._getBackpackItemHint(itemId),
      onHintChange: (txt) => {
        if (this.elBackpack3dHintText) this.elBackpack3dHintText.textContent = txt;
      },
    });
    this.arCamera = new ARCameraManager(this.world, this.player, {
      onStateChange: (active) => this._handleArStateChange(active),
      onError: (msg) => {
        this._setStatusToast(msg, false);
        setTimeout(() => { if (!this.player.landingState) this._setStatusToast(null); }, 3500);
      },
    });
    this.scans = new WorldScanManager(this.world.viewer, this.world, this.arCamera, {
      onChange: () => this._syncScanUI(),
      onBroadcastScan: (meta) => this.multiplayer?.broadcastWorldScan(meta),
    });
    this.graffiti = new GraffitiManager(this.world.viewer, this.world, this.audio, {
      onStateChange: (active) => this._handleGraffitiStateChange(active),
      onLook: (dYaw, dPitch) => this.player.addLookDelta(dYaw, dPitch),
      getExcludedObjects: () => this.player.avatar.getExcludedObjects(),
      onStrokeCreated: (stroke) => this.multiplayer?.broadcastGraffitiStroke(stroke),
    });
    this.interiors = new HouseInteriorManager(this.world.viewer, this.world, this.audio, {
      onStateChange: (active) => this._handleHouseBuilderStateChange(active),
      onFeedback: (msg) => {
        this._setStatusToast(msg, false);
        clearTimeout(this._houseToastTimer);
        this._houseToastTimer = setTimeout(() => {
          if (!this.player.landingState) this._setStatusToast(null);
        }, 3200);
      },
      onBroadcastHouse: (payload) => this.multiplayer?.broadcastHouseUpdate(payload),
      onStorageChange: (storedSet) => this._syncBackpackStorage(storedSet),
    });
    this.world.interiors = this.interiors;
    this.backpack3d.setStoredItems(this.interiors.getAllStoredItemIds());
    this.auth = new GoogleAuthManager({
      onAuthChange: (user) => this._syncAuthUI(user),
      onError: (msg) => this._showAuthFeedback(msg),
    });
    this.drone = new FpvDroneManager(this.world.viewer, this.world, this.audio, {
      onStateChange: (active) => this._handleDroneStateChange(active),
    });
    this.borders = new CountryBordersManager(this.world.viewer, this.world);
    this.vehicles = new VehicleManager(this.world.viewer, this.world, this.water, {
      onStateChange: (state, car) => this._handleVehicleStateChange(state, car, false),
    });
    this.boats = new BoatManager(this.world.viewer, this.world, this.water, {
      onStateChange: (state, boat) => this._handleVehicleStateChange(state, boat, true),
    });
    this.multiplayer = new MultiplayerManager(this.world.viewer, this.world, {
      onStateChange: () => this._syncMultiplayerUI(),
      onCombatHit: (data) => this.combat?.receiveNetworkHit(data),
      onPeerScan: (meta) => this.scans?.receivePeerScan(meta),
      onPeerGraffiti: (stroke) => this.graffiti?.mountExternalStroke(stroke),
      onKothUpdate: (data) => this.koth?.receiveNetworkUpdate(data),
      onChatMessage: (msg) => this._appendChatMessage(msg, false),
      onVoiceSignal: (data) => this.voice?.receiveSignal(data),
      onPeerHouse: (data) => this.interiors?.receiveNetworkUpdate(data),
      onGrayZoneChunk: (data) => this.overlays?.receiveSharedGrayChunk(data),
    });
    this.voice = new ProximityVoiceManager(this.world.viewer, this.multiplayer, {
      onStateChange: () => this._syncVoiceUI(),
      onError: (msg) => {
        this._setStatusToast(msg, false);
        setTimeout(() => { if (!this.player.landingState) this._setStatusToast(null); }, 3800);
      },
    });
    this.koth = new KingOfTheHillManager(
      this.world.viewer,
      this.world,
      this.multiplayer,
      this.overlays,
      this.audio,
      {
        onShecklesChange: (count) => {
          if (this.elShecklesVal) this.elShecklesVal.textContent = String(count);
        },
        onEventAnnounce: (msg) => {
          this._setStatusToast(msg, false);
          setTimeout(() => {
            if (!this.player.landingState) this._setStatusToast(null);
          }, 5500);
        },
      }
    );
    this.combat = new CombatManager(this.player, this.multiplayer, this.world, this.audio, this.overlays, {
      onCombatFeedback: (msg) => this._showCombatFeedback(msg),
      onKnockoutStart: (killer) => this._handleKnockoutStart(killer),
      onRespawnAtWaterfront: (spot) => this._handleRespawnAtWaterfront(spot),
      onWeaponChange: (wep, ammoText) => this._syncWeaponUI(wep, ammoText),
      getRespawnBedSpot: () => this.interiors?.getRespawnBedSpot() || null,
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
      onOpenChat: () => this.openChat(),
      onToggleBackpack: () => this._handleToggleBackpack(),
      onToggleHouseBuilder: () => this._handleToggleHouseBuilder(),
      onToggleGraffiti: () => this._handleToggleGraffiti(),
      onToggleFpvDrone: () => this._handleToggleFpvDrone(),
      onToggleDroneMode: () => this._syncDroneModeLabel(this.drone.toggleFlightMode()),
      onResetDrone: () => this.drone.resetAtPilot(this.player),
      onDroneTiltStep: (delta) => this._syncDroneTiltLabel(this.drone.adjustCamTilt(delta)),
      onSelectWeapon: (slotIdx) => this.combat.selectWeapon(slotIdx),
      onCycleWeapon: (delta) => this.combat.selectWeapon((this.combat.weaponIndex + delta + 5) % 5),
      onToggleView: () => this._handleToggleView(),
      onToggleFly: () => this._handleToggleFly(),
      onSnapGround: () => this._handleSnapGround(),
      onOpenTeleport: () => this.openTeleportModal(),
      onScaleStep: (factor) => {
        // Block size changes while holding any gun OR during the 10-second holster cooldown!
        const lock = this.combat.getSizeChangeLockStatus();
        if (lock.locked) {
          const msg =
            lock.reason === 'gun_out'
              ? '🔒 Holster your weapon in your Backpack (I) & wait 10s to change size'
              : `⏳ Size locked for ${lock.remainingSec}s after holstering weapon`;
          this._showCombatFeedback(msg);
          this._setStatusToast(msg, false);
          clearTimeout(this._sizeLockToastTimer);
          this._sizeLockToastTimer = setTimeout(() => {
            if (!this.player.landingState) this._setStatusToast(null);
          }, 1600);
          return;
        }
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
    this._setupVersionChooser();
    this._startLoop();
  }

  _setupVersionChooser() {
    const params = new URLSearchParams(window.location.search);
    const engineParam = (params.get('engine') || '').toLowerCase();
    const elChooser = document.getElementById('versionChooser');
    const btnClassic = document.getElementById('btnLaunchClassic');

    if (engineParam === 'v2') {
      window.location.replace('./v2/' + window.location.search);
      return;
    }

    if (!elChooser || engineParam === 'classic') {
      elChooser?.classList.add('hidden');
      this._hydrateSavedCredentials();
      return;
    }

    let launched = false;
    btnClassic?.addEventListener('click', () => {
      if (launched) return;
      launched = true;
      elChooser.classList.add('hidden');
      this._hydrateSavedCredentials();
    });
  }

  _bindUI() {
    // HUD elements
    this.elTopHud = document.getElementById('topHud');
    this.elHudSubbar = document.getElementById('hudSubbar');
    this.elFps = document.getElementById('hudFps');
    this.elShecklesVal = document.getElementById('hudShecklesVal');
    if (this.elShecklesVal) this.elShecklesVal.textContent = String(this.koth.getSheckles());
    this.elKothHud = document.getElementById('kothHud');
    this.elKothBadge = document.getElementById('kothBadge');
    this.elKothTitle = document.getElementById('kothTitle');
    this.elKothTimer = document.getElementById('kothTimer');
    this.elKothMeta = document.getElementById('kothMeta');
    this.btnTelemetryToggle = document.getElementById('btnTelemetryToggle');
    this.elTelemetry = document.getElementById('telemetryCard');
    this.elPlaceName = document.getElementById('hudPlaceName');
    this.elModeBadge = document.getElementById('hudModeBadge');
    this.elHeadingDir = document.getElementById('hudHeadingDir');
    this.elHeadingDeg = document.getElementById('hudHeadingDeg');
    this.elPlayerHeight = document.getElementById('hudPlayerHeight');
    this.elSpeed = document.getElementById('hudSpeed');
    this.elSteps = document.getElementById('hudSteps');
    this.elElevation = document.getElementById('hudElevation');
    this.elWeather = document.getElementById('hudWeather');
    this.btnVoiceChat = document.getElementById('btnVoiceChat');
    this.elVoiceChatIcon = document.getElementById('voiceChatIcon');
    this.elVoiceStatusChip = document.getElementById('voiceStatusChip');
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
    this.btnBackpack = document.getElementById('btnBackpack');
    this.btnFpvDrone = document.getElementById('btnFpvDrone');

    // Real 3D Open Backpack minimal floating hint bar (NO 2D HTML inventory UI!)
    this.elBackpack3dBar = document.getElementById('backpack3dBar');
    this.elBackpack3dHintText = document.getElementById('backpack3dHintText');
    this.btnBackpackClose = document.getElementById('btnBackpackClose');
    this.backpackOpen = false;
    this.backpackBusy = false;
    this.btnHouseBuilder = document.getElementById('btnHouseBuilder');
    this.btnGraffitiMode = document.getElementById('btnGraffitiMode');
    this.btnGoogleAuth = document.getElementById('btnGoogleAuth');
    this.elGoogleAuthBtnInner = document.getElementById('googleAuthBtnInner');

    // House Door, See-Through Windows, Respawn Bed & Storage Shelf toolbar elements
    this.elHouseBuilderBar = document.getElementById('houseBuilderBar');
    this.btnHouseBuilderDone = document.getElementById('btnHouseBuilderDone');
    this.btnPlaceDoor = document.getElementById('btnPlaceDoor');
    this.btnFitHouseFloor = document.getElementById('btnFitHouseFloor');
    this.btnAddWindow = document.getElementById('btnAddWindow');
    this.btnPlaceBed = document.getElementById('btnPlaceBed');
    this.btnPlaceShelf = document.getElementById('btnPlaceShelf');
    this.btnDoorRotL = document.getElementById('btnDoorRotL');
    this.btnDoorRotR = document.getElementById('btnDoorRotR');
    this.btnDoorDown = document.getElementById('btnDoorDown');
    this.btnDoorUp = document.getElementById('btnDoorUp');
    this.btnDeleteHouse = document.getElementById('btnDeleteHouse');

    // House Wooden Storage Shelf modal
    this.elShelfModal = document.getElementById('shelfModal');
    this.btnCloseShelf = document.getElementById('btnCloseShelf');
    this.elShelfBackpackList = document.getElementById('shelfBackpackList');
    this.elShelfStoredList = document.getElementById('shelfStoredList');
    this.elShelfBpCount = document.getElementById('shelfBpCount');
    this.elShelfStoredCount = document.getElementById('shelfStoredCount');
    this._activeShelfRef = null; // { houseId, shelfId }

    // Google Sign-In modal & Settings quick card
    this.elAuthModal = document.getElementById('authModal');
    this.btnCloseAuth = document.getElementById('btnCloseAuth');
    this.elAuthFeedback = document.getElementById('authFeedback');
    this.elAuthSignedOutBox = document.getElementById('authSignedOutBox');
    this.elAuthSignedInBox = document.getElementById('authSignedInBox');
    this.elGisBtnContainer = document.getElementById('gisBtnContainer');
    this.btnGoogleSignInPrimary = document.getElementById('btnGoogleSignInPrimary');
    this.elAuthClientSetup = document.getElementById('authClientSetup');
    this.elAuthOriginCode = document.getElementById('authOriginCode');
    this.inputGoogleClientId = document.getElementById('inputGoogleClientId');
    this.btnSaveGoogleClientId = document.getElementById('btnSaveGoogleClientId');
    this.elAuthUserAvatar = document.getElementById('authUserAvatar');
    this.elAuthUserName = document.getElementById('authUserName');
    this.elAuthUserEmail = document.getElementById('authUserEmail');
    this.btnGoogleSignOut = document.getElementById('btnGoogleSignOut');
    this.elSettingsGoogleAvatar = document.getElementById('settingsGoogleAvatar');
    this.elSettingsGoogleName = document.getElementById('settingsGoogleName');
    this.elSettingsGoogleSub = document.getElementById('settingsGoogleSub');
    this.btnSettingsGoogleAction = document.getElementById('btnSettingsGoogleAction');
    this.btnArMode = document.getElementById('btnArMode');

    // Mandatory Location Gate Overlay
    this.elDoxGateOverlay = document.getElementById('doxGateOverlay');
    this.elDoxGateHeading = document.getElementById('doxGateHeading');
    this.elDoxGateSub = document.getElementById('doxGateSub');
    this.btnDoxRetry = document.getElementById('btnDoxRetry');
    this._locationPendingResolve = null;
    this._tilesetReadyPromise = null;
    this._lastHydratedAuthId = null;
    this._applyingAccountSettings = false;
    this.btnDoxRetry?.addEventListener('click', () => {
      // IMPORTANT: Call geolocation SYNCHRONOUSLY inside click handler (no await beforehand!)
      // so Safari/iOS/Firefox/Chrome ALWAYS display the native browser location popup!
      this._triggerLocationPromptFromGesture();
    });

    // FPV Drone Betaflight OSD HUD elements
    this.elFpvOsd = document.getElementById('fpvOsd');
    this.elFpvModeTag = document.getElementById('fpvModeTag');
    this.elFpvGamepadTag = document.getElementById('fpvGamepadTag');
    this.elFpvRssiTag = document.getElementById('fpvRssiTag');
    this.elFpvHomeTag = document.getElementById('fpvHomeTag');
    this.elFpvSpeedVal = document.getElementById('fpvSpeedVal');
    this.elFpvAltVal = document.getElementById('fpvAltVal');
    this.elFpvThrVal = document.getElementById('fpvThrVal');
    this.elFpvBatVal = document.getElementById('fpvBatVal');
    this.elFpvTiltVal = document.getElementById('fpvTiltVal');
    this.elFpvStickDotL = document.getElementById('fpvStickDotL');
    this.elFpvStickDotR = document.getElementById('fpvStickDotR');
    this.btnFpvMode = document.getElementById('btnFpvMode');
    this.btnFpvCam = document.getElementById('btnFpvCam');
    this.btnFpvTiltDown = document.getElementById('btnFpvTiltDown');
    this.btnFpvTiltUp = document.getElementById('btnFpvTiltUp');
    this.btnFpvReset = document.getElementById('btnFpvReset');
    this.btnFpvExit = document.getElementById('btnFpvExit');
    this.btnLaunchDroneModal = document.getElementById('btnLaunchDroneModal');

    // Graffiti Spray Palette Bar
    this.elGraffitiBar = document.getElementById('graffitiBar');
    this.elGrafColors = document.getElementById('grafColors');
    this.btnGrafDone = document.getElementById('btnGrafDone');
    this.btnGrafStyle = document.getElementById('btnGrafStyle');
    this.btnGrafToolToggle = document.getElementById('btnGrafToolToggle');
    this.btnGrafUndo = document.getElementById('btnGrafUndo');
    this.btnGrafClear = document.getElementById('btnGrafClear');
    this.elGrafNozzles = this.elGraffitiBar ? Array.from(this.elGraffitiBar.querySelectorAll('.graf-nozzle')) : [];
    this.btnScanModal = document.getElementById('btnScanModal');
    this.btnChat = document.getElementById('btnChat');
    this.elChatUnread = document.getElementById('hudChatUnread');
    this.elChatContainer = document.getElementById('chatContainer');
    this.elChatMessages = document.getElementById('chatMessages');
    this.elChatForm = document.getElementById('chatForm');
    this.elChatInput = document.getElementById('chatInput');
    this.btnChatClose = document.getElementById('btnChatClose');
    this.chatOpen = false;
    this.chatHistory = [];
    this._seenChatIds = new Set();
    this.btnMultiplayer = document.getElementById('btnMultiplayer');
    this.elOnlineCount = document.getElementById('hudOnlineCount');
    this.btnViewMode = document.getElementById('btnViewMode');
    this.btnFlyMode = document.getElementById('btnFlyMode');
    this.btnAudioMute = document.getElementById('btnAudioMute');
    this.elAudioMuteLabel = document.getElementById('audioMuteLabel');
    this.btnFullscreen = document.getElementById('btnFullscreen');
    this.elFullscreenIcon = document.getElementById('fullscreenIcon');
    this.btnApiSettings = document.getElementById('btnApiSettings');
    this._locationGranted = false;

    // AR Camera HUD & World Photoscan Modal elements
    this.elArHud = document.getElementById('arHud');
    this.elArGpsBadge = document.getElementById('arGpsBadge');
    this.btnArGpsLock = document.getElementById('btnArGpsLock');
    this.btnArExit = document.getElementById('btnArExit');
    this.sliderArOpacity = document.getElementById('sliderArOpacity');
    this.elArOpacityLabel = document.getElementById('arOpacityLabel');
    this.btnArHeadLeft = document.getElementById('btnArHeadLeft');
    this.btnArHeadRight = document.getElementById('btnArHeadRight');
    this.elArHeadLabel = document.getElementById('arHeadLabel');
    this.btnArDown = document.getElementById('btnArDown');
    this.btnArUp = document.getElementById('btnArUp');
    this.btnArAutoAlign = document.getElementById('btnArAutoAlign');
    this.btnArStampWall = document.getElementById('btnArStampWall');
    this.btnArOpenScans = document.getElementById('btnArOpenScans');

    this.elScanModal = document.getElementById('scanModal');
    this.btnCloseScan = document.getElementById('btnCloseScan');
    this.elScanCloudBadge = document.getElementById('scanCloudBadge');
    this.elScanFeedback = document.getElementById('scanFeedback');
    this.inputScanTitle = document.getElementById('inputScanTitle');
    this.btnScanStartAr = document.getElementById('btnScanStartAr');
    this.btnScanStampPhoto = document.getElementById('btnScanStampPhoto');
    this.inputScanPhotoFile = document.getElementById('inputScanPhotoFile');
    this.inputScanGlbFile = document.getElementById('inputScanGlbFile');
    this.elScanAdjustBox = document.getElementById('scanAdjustBox');
    this.btnAutoAlignScan = document.getElementById('btnAutoAlignScan');
    this.btnDeleteSelectedScan = document.getElementById('btnDeleteSelectedScan');
    this.elScanCountLabel = document.getElementById('scanCountLabel');
    this.elScanList = document.getElementById('scanList');
    this.inputSupabaseUrl = document.getElementById('inputSupabaseUrl');
    this.inputSupabaseKey = document.getElementById('inputSupabaseKey');
    this.btnSaveSupabase = document.getElementById('btnSaveSupabase');
    this.btnCopySupabaseSql = document.getElementById('btnCopySupabaseSql');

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
    this.sliderSensitivity = document.getElementById('sliderSensitivity');
    this.elSensitivityValue = document.getElementById('sensitivityValueLabel');
    this.sliderCloudTransparency = document.getElementById('sliderCloudTransparency');
    this.elCloudTransparencyValue = document.getElementById('cloudTransparencyValueLabel');
    this.checkCloudPrecipColors = document.getElementById('checkCloudPrecipColors');
    this.checkCountryBorders = document.getElementById('checkCountryBorders');
    this.checkGrayZones = document.getElementById('checkGrayZones');
    this.checkHeadBob = document.getElementById('checkHeadBob');
    this.checkForceTouch = document.getElementById('checkForceTouch');

    // Controller & Stick Calibration Settings UI
    this.elGpStatusBadge = document.getElementById('gpStatusBadge');
    this.elGpDzRingL = document.getElementById('gpDzRingL');
    this.elGpDzRingR = document.getElementById('gpDzRingR');
    this.elGpDotL = document.getElementById('gpDotL');
    this.elGpDotR = document.getElementById('gpDotR');
    this.elGpReadoutL = document.getElementById('gpReadoutL');
    this.elGpReadoutR = document.getElementById('gpReadoutR');
    this.btnGpRecenter = document.getElementById('btnGpRecenter');
    this.btnGpDetectRStick = document.getElementById('btnGpDetectRStick');
    this.btnGpCalRange = document.getElementById('btnGpCalRange');
    this.btnGpReset = document.getElementById('btnGpReset');
    this.elGpAllAxesStrip = document.getElementById('gpAllAxesStrip');
    this.elGpCalHint = document.getElementById('gpCalHint');
    this.selectGpRStickAxes = document.getElementById('selectGpRStickAxes');
    this.sliderGpDeadzone = document.getElementById('sliderGpDeadzone');
    this.elGpDeadzoneVal = document.getElementById('gpDeadzoneVal');
    this.sliderGpSens = document.getElementById('sliderGpSens');
    this.elGpSensVal = document.getElementById('gpSensVal');
    this.checkGpInvertY = document.getElementById('checkGpInvertY');
    this.selectGpThrottleMode = document.getElementById('selectGpThrottleMode');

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
    this.btnBackpack?.addEventListener('click', () => this._handleToggleBackpack());
    this.btnBackpackClose?.addEventListener('click', () => this._closeBackpack());
    this.btnBpItemDrone?.addEventListener('click', () => this._deployDroneFromBackpack());
    this.btnFpvDrone?.addEventListener('click', () => this._handleToggleFpvDrone());
    this.btnHouseBuilder?.addEventListener('click', () => this._handleToggleHouseBuilder());
    this.btnGraffitiMode?.addEventListener('click', () => this._handleToggleGraffiti());
    this.btnGoogleAuth?.addEventListener('click', () => this.openAuthModal());

    // Events: House Door & Full-House Floor Builder toolbar
    this.btnHouseBuilderDone?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.interiors.setBuilderActive(false);
    });
    this.btnPlaceDoor?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.interiors.placeDoorOnHouse(this.player);
    });
    this.btnFitHouseFloor?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.interiors.rebuildNearbyHouseFloor(this.player);
    });
    this.btnAddWindow?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.interiors.placeWindowOnWall(this.player);
    });
    this.btnPlaceBed?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.interiors.placeBedInHouse(this.player);
    });
    this.btnPlaceShelf?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.interiors.placeShelfInHouse(this.player);
    });
    this.btnCloseShelf?.addEventListener('click', () => this.closeModals());
    this.btnDoorRotL?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.interiors.nudgeNearbyDoor(this.player, { dHeadingDeg: -3 });
    });
    this.btnDoorRotR?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.interiors.nudgeNearbyDoor(this.player, { dHeadingDeg: 3 });
    });
    this.btnDoorDown?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.interiors.nudgeNearbyDoor(this.player, { dFloorM: -0.15 });
    });
    this.btnDoorUp?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.interiors.nudgeNearbyDoor(this.player, { dFloorM: 0.15 });
    });
    this.btnDeleteHouse?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.interiors.deleteNearbyHouse(this.player);
    });

    // Events: Google Sign-In Modal & Settings quick button
    this.btnCloseAuth?.addEventListener('click', () => this.closeModals());
    this.btnSettingsGoogleAction?.addEventListener('click', () => {
      if (this.auth.isSignedIn()) {
        this.auth.signOut();
      } else {
        this.openAuthModal();
      }
    });
    this.btnGoogleSignInPrimary?.addEventListener('click', async () => {
      const res = await this.auth.triggerSignIn(this.scans?.supabaseUrl || '');
      if (!res.started) {
        if (this.elAuthClientSetup) this.elAuthClientSetup.open = true;
        this._showAuthFeedback(
          'Paste your free Google OAuth Web Client ID below (takes 30s in Google Cloud Console) or connect Supabase in 📦 Scans to enable 1-click Google Sign-In.'
        );
      }
    });
    this.btnSaveGoogleClientId?.addEventListener('click', async () => {
      const id = (this.inputGoogleClientId?.value || '').trim();
      this.auth.setClientId(id);
      if (this.auth.hasClientId()) {
        this._showAuthFeedback('✅ Google OAuth Client ID saved! Click "Continue with Google" above.');
        await this.auth.renderGoogleButton(this.elGisBtnContainer);
      } else {
        this._showAuthFeedback('Enter a valid Client ID ending in .apps.googleusercontent.com');
      }
    });
    this.btnGoogleSignOut?.addEventListener('click', () => {
      this.auth.signOut();
      this._showAuthFeedback('Signed out of Google account.');
    });
    if (this.elAuthOriginCode) {
      this.elAuthOriginCode.textContent = window.location.origin;
    }
    this._syncAuthUI(this.auth.getUser());
    this.btnArMode?.addEventListener('click', () => this._handleToggleArMode());

    // Events: FPV Drone OSD Buttons
    this.btnFpvMode?.addEventListener('click', (e) => {
      e.stopPropagation();
      this._syncDroneModeLabel(this.drone.toggleFlightMode());
    });
    this.btnFpvCam?.addEventListener('click', (e) => {
      e.stopPropagation();
      const m = this.drone.toggleCameraMode();
      this.btnFpvCam.textContent = m === 'fpv' ? '🎥 FPV' : '🎥 3P';
    });
    this.btnFpvTiltDown?.addEventListener('click', (e) => {
      e.stopPropagation();
      this._syncDroneTiltLabel(this.drone.adjustCamTilt(-5));
    });
    this.btnFpvTiltUp?.addEventListener('click', (e) => {
      e.stopPropagation();
      this._syncDroneTiltLabel(this.drone.adjustCamTilt(5));
    });
    this.btnFpvReset?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.drone.resetAtPilot(this.player);
    });
    this.btnFpvExit?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.drone.landAndExit(this.player);
    });
    this.btnLaunchDroneModal?.addEventListener('click', () => {
      this.closeModals();
      if (!this.drone.isActive()) this._handleToggleFpvDrone();
    });

    // Populate & bind Freehand Spray-Paint Graffiti Palette
    if (this.elGrafColors) {
      this.elGrafColors.innerHTML = '';
      for (const c of GRAFFITI_COLORS) {
        const sw = document.createElement('button');
        sw.type = 'button';
        sw.className = 'graf-swatch' + (c.hex === this.graffiti.colorHex ? ' active' : '');
        sw.style.backgroundColor = c.hex;
        sw.title = c.name;
        sw.dataset.hex = c.hex;
        sw.addEventListener('click', (e) => {
          e.stopPropagation();
          this.graffiti.setColor(c.hex);
          for (const b of this.elGrafColors.querySelectorAll('.graf-swatch')) {
            b.classList.toggle('active', b.dataset.hex === c.hex);
          }
        });
        this.elGrafColors.appendChild(sw);
      }
    }
    for (const btn of this.elGrafNozzles) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = parseInt(btn.dataset.nozzle, 10) || 0;
        this.graffiti.setNozzle(idx);
        for (const b of this.elGrafNozzles) {
          b.classList.toggle('active', parseInt(b.dataset.nozzle, 10) === idx);
        }
      });
    }
    this.btnGrafStyle?.addEventListener('click', (e) => {
      e.stopPropagation();
      const glow = this.graffiti.toggleStyle();
      this.btnGrafStyle.textContent = glow ? '💨 Aerosol' : '🖊️ Marker';
      this.btnGrafStyle.classList.toggle('active', glow);
    });
    this.btnGrafToolToggle?.addEventListener('click', (e) => {
      e.stopPropagation();
      const paint = !this.graffiti.paintToolActive;
      this.graffiti.setPaintToolActive(paint);
      this.input.setGraffitiMode(true, paint);
      this.btnGrafToolToggle.textContent = paint ? '🎨 Paint' : '👀 Look';
      this.btnGrafToolToggle.classList.toggle('active', paint);
    });
    this.btnGrafUndo?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.graffiti.undoLastStroke();
    });
    this.btnGrafClear?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.graffiti.clearMyStrokes();
    });
    this.btnGrafDone?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.graffiti.setActive(false);
    });
    this.btnScanModal?.addEventListener('click', () => this.openScanModal());
    this.btnVoiceChat?.addEventListener('click', async (e) => {
      e.stopPropagation();
      const on = await this.voice.toggle();
      this.audio.playToggle(on);
      this._syncVoiceUI();
    });
    this.btnChat?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.chatOpen) this.closeChat();
      else this.openChat();
    });
    this.btnChatClose?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.closeChat();
    });
    this.elChatForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const text = (this.elChatInput?.value || '').trim();
      if (text) {
        const sent = this.multiplayer.sendChatMessage(text);
        if (sent) this._appendChatMessage(sent, true);
      }
      if (this.elChatInput) this.elChatInput.value = '';
      this.closeChat();
    });
    this.elChatInput?.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        this.closeChat();
      }
    });
    this.btnMultiplayer.addEventListener('click', () => this.openMultiplayerModal());

    // Events: AR Camera Alignment Bar
    this.btnArExit?.addEventListener('click', () => this.arCamera.stop());
    this.btnArGpsLock?.addEventListener('click', () => {
      const live = this.arCamera.toggleGpsFollow();
      this.btnArGpsLock.textContent = live ? '🛰 GPS Live' : '🔒 GPS Locked';
      this.btnArGpsLock.classList.toggle('active', live);
    });
    this.sliderArOpacity?.addEventListener('input', () => {
      const pct = Math.max(5, Math.min(100, parseInt(this.sliderArOpacity.value, 10) || 50));
      this.elArOpacityLabel.textContent = `${pct}%`;
      this.arCamera.setOpacity(pct / 100);
    });
    this.btnArHeadLeft?.addEventListener('click', () => {
      this.arCamera.nudgeHeading(-2);
      if (this.elArHeadLabel) this.elArHeadLabel.textContent = `${Math.round(this.arCamera.headingOffsetDeg)}°`;
    });
    this.btnArHeadRight?.addEventListener('click', () => {
      this.arCamera.nudgeHeading(2);
      if (this.elArHeadLabel) this.elArHeadLabel.textContent = `${Math.round(this.arCamera.headingOffsetDeg)}°`;
    });
    this.btnArDown?.addEventListener('click', () => this.arCamera.nudgeHeight(-0.4));
    this.btnArUp?.addEventListener('click', () => this.arCamera.nudgeHeight(0.4));
    this.btnArAutoAlign?.addEventListener('click', () => this._handleArAutoAlign());
    this.btnArStampWall?.addEventListener('click', () => this._handleStampCameraWall());
    this.btnArOpenScans?.addEventListener('click', () => this.openScanModal());

    // Events: World Photoscan & Free-Tier Supabase Cloud Modal
    this.btnCloseScan?.addEventListener('click', () => this.closeModals());
    this.btnScanStartAr?.addEventListener('click', async () => {
      this.closeModals();
      if (!this.arCamera.isActive()) {
        await this._handleToggleArMode();
      }
    });
    this.btnScanStampPhoto?.addEventListener('click', () => this._handleStampCameraWall());
    this.inputScanPhotoFile?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (file) this._handlePhotoFileUpload(file);
    });
    this.inputScanGlbFile?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (file) this._handleGlbFileUpload(file);
    });
    this.elScanAdjustBox?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-adj]');
      if (!btn) return;
      const act = btn.dataset.adj;
      const map = {
        scaleDown: { dScale: 0.85 },
        scaleUp: { dScale: 1.18 },
        rotL: { dHeadingDeg: -5 },
        rotR: { dHeadingDeg: 5 },
        down: { dHeightM: -0.25 },
        up: { dHeightM: 0.25 },
        north: { dNorthM: 0.5 },
        south: { dNorthM: -0.5 },
        west: { dEastM: -0.5 },
        east: { dEastM: 0.5 },
      };
      if (map[act]) {
        this.scans.adjustSelectedScan(map[act]);
        this.audio.playToggle(true);
      }
    });
    this.btnAutoAlignScan?.addEventListener('click', () => this._handleAutoAlignSelectedScan());
    this.btnDeleteSelectedScan?.addEventListener('click', () => {
      if (this.scans.selectedScanId) {
        this.scans.deleteScan(this.scans.selectedScanId);
        this._showScanFeedback('Scan removed.');
      }
    });
    this.btnSaveSupabase?.addEventListener('click', () => {
      this.scans.setSupabaseConfig(this.inputSupabaseUrl.value, this.inputSupabaseKey.value);
      this._syncScanUI();
      if (this.scans.isCloudConfigured()) {
        this._showScanFeedback('☁️ Cloud backend connected! Fetching nearby world scans...');
        this.scans.maybeFetchCloudScansNear(
          Cesium.Math.toDegrees(this.player.latRad),
          Cesium.Math.toDegrees(this.player.lonRad),
          true
        );
      } else {
        this._showScanFeedback('Cloud keys cleared — running in Local + Live Peer Sync mode.');
      }
    });
    this.btnCopySupabaseSql?.addEventListener('click', () => {
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(SUPABASE_SETUP_SQL).then(
          () => this._showScanFeedback('📋 Free-tier Supabase SQL copied! Paste into your Supabase SQL Editor.'),
          () => this._showScanFeedback('Could not copy SQL automatically.')
        );
      }
    });
    this.btnTelemetryToggle.addEventListener('click', () => this._toggleInfoCard());
    this.btnViewMode.addEventListener('click', () => this._handleToggleView());
    this.btnFlyMode?.addEventListener('click', () => this._handleToggleFly());
    this.btnAudioMute?.addEventListener('click', () => {
      const muted = this.audio.toggleMute();
      if (this.elAudioMuteLabel) this.elAudioMuteLabel.textContent = muted ? '🔇' : '🔊';
      try { localStorage.setItem(STORAGE_KEYS.AUDIO_MUTED, muted ? '1' : '0'); } catch {}
      this._saveAccountSettingsIfSignedIn();
    });
    this._syncFullscreenBtn = () => {
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
      const isFs = Boolean(fsEl);
      this.btnFullscreen?.classList.toggle('active', isFs);
      if (this.elFullscreenIcon) this.elFullscreenIcon.textContent = isFs ? '🗗' : '⛶';
    };
    this.btnFullscreen?.addEventListener('click', async () => {
      try {
        const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
        if (fsEl) {
          if (document.exitFullscreen) await document.exitFullscreen();
          else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
        } else {
          const root = document.documentElement;
          if (root.requestFullscreen) {
            await root.requestFullscreen({ navigationUI: 'hide' }).catch(() => root.requestFullscreen());
          } else if (root.webkitRequestFullscreen) {
            root.webkitRequestFullscreen();
          } else {
            this._setStatusToast('📱 Tip: Tap Share → "Add to Home Screen" for full-screen mode on iOS!', false);
            setTimeout(() => { if (!this.player.landingState) this._setStatusToast(null); }, 4000);
          }
        }
      } catch {
        this._setStatusToast('📱 Tip: Add WalkTheWorld to your Home Screen for fullscreen on mobile!', false);
        setTimeout(() => { if (!this.player.landingState) this._setStatusToast(null); }, 3600);
      }
      this._syncFullscreenBtn();
    });
    document.addEventListener('fullscreenchange', this._syncFullscreenBtn);
    document.addEventListener('webkitfullscreenchange', this._syncFullscreenBtn);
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
      if (!this.multiplayer.hasCustomName) {
        this.multiplayer.setSpawnCityName(this.currentPlaceName);
      }
      this._saveAccountSettingsIfSignedIn();
    });
    this.btnCopyInvite.addEventListener('click', () => {
      this._copyMpInvite('World link copied! Share it with friends to play together.');
    });

    // Events: Settings (automatically persisted to Google Account whenever signed in!)
    this.selectSpeedMult.addEventListener('change', () => {
      this.player.speedMultiplier = parseFloat(this.selectSpeedMult.value) || 1.0;
      this._saveAccountSettingsIfSignedIn();
    });
    this.selectQuality.addEventListener('change', () => {
      this.world.setQuality(this.selectQuality.value);
      this._saveAccountSettingsIfSignedIn();
    });
    this.sliderFov.addEventListener('input', () => {
      const deg = parseInt(this.sliderFov.value, 10) || 90;
      this.elFovValue.textContent = `${deg}°`;
      this.world.setFov(deg);
      try { localStorage.setItem(STORAGE_KEYS.FOV, String(deg)); } catch {}
      this._saveAccountSettingsIfSignedIn();
    });
    this.sliderSensitivity?.addEventListener('input', () => {
      const val = Math.max(0.2, Math.min(3.0, parseFloat(this.sliderSensitivity.value) || 1.0));
      if (this.elSensitivityValue) this.elSensitivityValue.textContent = `${val.toFixed(1)}×`;
      this.input.setLookSensitivity(val);
      try { localStorage.setItem(STORAGE_KEYS.LOOK_SENSITIVITY, val.toFixed(1)); } catch {}
      this._saveAccountSettingsIfSignedIn();
    });
    this.sliderCloudTransparency.addEventListener('input', () => {
      const pct = Math.max(0, Math.min(100, parseInt(this.sliderCloudTransparency.value, 10) || 0));
      this.elCloudTransparencyValue.textContent = `${pct}%`;
      this.weather.setCloudTransparency(pct);
      try { localStorage.setItem(STORAGE_KEYS.CLOUD_TRANSPARENCY, String(pct)); } catch {}
      this._saveAccountSettingsIfSignedIn();
    });
    this.checkCloudPrecipColors.addEventListener('change', () => {
      const on = this.checkCloudPrecipColors.checked;
      this.weather.setShowPrecipColors(on);
      try { localStorage.setItem(STORAGE_KEYS.CLOUD_PRECIP_COLORS, on ? '1' : '0'); } catch {}
      this._saveAccountSettingsIfSignedIn();
    });
    this.checkCountryBorders.addEventListener('change', () => {
      const on = this.checkCountryBorders.checked;
      this.borders.setEnabled(on);
      this.audio.playToggle(on);
      try { localStorage.setItem(STORAGE_KEYS.COUNTRY_BORDERS, on ? '1' : '0'); } catch {}
      this._saveAccountSettingsIfSignedIn();
    });
    this.checkGrayZones?.addEventListener('change', () => {
      const on = this.checkGrayZones.checked;
      this.overlays.setGrayZonesEnabled(on);
      this.audio.playToggle(on);
      try { localStorage.setItem(STORAGE_KEYS.GRAY_ZONES, on ? '1' : '0'); } catch {}
      this._saveAccountSettingsIfSignedIn();
    });
    this.checkHeadBob.addEventListener('change', () => {
      this.player.headBobEnabled = this.checkHeadBob.checked;
      this._saveAccountSettingsIfSignedIn();
    });
    this.checkForceTouch.addEventListener('change', () => {
      this.input.setForceTouch(this.checkForceTouch.checked);
      this._saveAccountSettingsIfSignedIn();
    });

    // Events: Controller & Stick Calibration
    this.btnGpRecenter?.addEventListener('click', () => {
      const ok = this.gamepad.recenterNeutral();
      this._syncGamepadCalUI();
      this.audio.playToggle(ok);
      this._saveAccountSettingsIfSignedIn();
      this._showGpCalHint(
        ok
          ? '🎯 Neutral stick center saved! Drift & offset eliminated.'
          : 'Connect a controller and press any button first, then click Recenter.'
      );
    });
    this.btnGpDetectRStick?.addEventListener('click', () => {
      if (!this.gamepad.detectingRightStick) {
        const ok = this.gamepad.startRightStickDetect();
        if (!ok) {
          this._showGpCalHint('Connect a controller and press any button first, then click Detect Right Stick.');
          return;
        }
        this.btnGpDetectRStick.textContent = '💾 Save R-Stick';
        this.btnGpDetectRStick.classList.add('recording');
        this._showGpCalHint('Move ONLY your RIGHT stick in full circles (Up/Down/Left/Right), then click "Save R-Stick"!');
      } else {
        const res = this.gamepad.finishRightStickDetect();
        this.btnGpDetectRStick.textContent = '🧭 Detect Right Stick';
        this.btnGpDetectRStick.classList.remove('recording');
        this._syncGamepadCalUI();
        if (res) {
          this.audio.playToggle(true);
          this._saveAccountSettingsIfSignedIn();
          this._showGpCalHint(`✅ Right Stick mapped to Axis ${res.rx} (X) & Axis ${res.ry} (Y) and centered!`);
        } else {
          this._showGpCalHint('Move the Right Stick all the way Up/Down & Left/Right before saving, or pick a preset below.');
        }
      }
    });
    this.selectGpRStickAxes?.addEventListener('change', () => {
      this.gamepad.setRightStickPreset(this.selectGpRStickAxes.value);
      this._syncGamepadCalUI();
      this._saveAccountSettingsIfSignedIn();
      this._showGpCalHint('Right Stick axis mapping updated — test on the Right Stick monitor above!');
    });
    this.btnGpCalRange?.addEventListener('click', () => {
      if (!this.gamepad.calibratingRange) {
        if (!this.gamepad.connected) {
          this._showGpCalHint('Connect a controller and press any button first to calibrate stick range.');
          return;
        }
        this.gamepad.startRangeCalibration();
        this.btnGpCalRange.textContent = '💾 Save Range';
        this.btnGpCalRange.classList.add('recording');
        this._showGpCalHint('Rotate BOTH sticks all the way around in full circles, then click "Save Range"!');
      } else {
        this.gamepad.finishRangeCalibration();
        this.btnGpCalRange.textContent = '🔄 Calibrate Range';
        this.btnGpCalRange.classList.remove('recording');
        this.audio.playToggle(true);
        this._saveAccountSettingsIfSignedIn();
        this._showGpCalHint('✅ Stick full-circle range calibration saved!');
      }
    });
    this.btnGpReset?.addEventListener('click', () => {
      this.gamepad.resetCalibration();
      if (this.btnGpCalRange) {
        this.btnGpCalRange.textContent = '🔄 Calibrate Range';
        this.btnGpCalRange.classList.remove('recording');
      }
      if (this.btnGpDetectRStick) {
        this.btnGpDetectRStick.textContent = '🧭 Detect Right Stick';
        this.btnGpDetectRStick.classList.remove('recording');
      }
      this._syncGamepadCalUI();
      this.audio.playToggle(false);
      this._saveAccountSettingsIfSignedIn();
      this._showGpCalHint('↺ Controller calibration reset to factory defaults.');
    });
    this.sliderGpDeadzone?.addEventListener('input', () => {
      const pct = Math.max(0, Math.min(30, parseInt(this.sliderGpDeadzone.value, 10) || 0));
      this.gamepad.setDeadzone(pct / 100);
      this._syncGamepadCalUI();
      this._saveAccountSettingsIfSignedIn();
    });
    this.sliderGpSens?.addEventListener('input', () => {
      const sens = Math.max(0.4, Math.min(2.5, parseFloat(this.sliderGpSens.value) || 1.0));
      this.gamepad.setLookSensitivity(sens);
      this._syncGamepadCalUI();
      this._saveAccountSettingsIfSignedIn();
    });
    this.checkGpInvertY?.addEventListener('change', () => {
      this.gamepad.setInvertY(this.checkGpInvertY.checked);
      this._saveAccountSettingsIfSignedIn();
    });
    this.selectGpThrottleMode?.addEventListener('change', () => {
      this.gamepad.setRadioThrottleMode(this.selectGpThrottleMode.value);
      this._saveAccountSettingsIfSignedIn();
    });
    this._syncGamepadCalUI();

    // Hydrate saved FOV, Cloud Transparency & Country Borders preferences
    try {
      const savedFov = parseInt(localStorage.getItem(STORAGE_KEYS.FOV), 10);
      const initFov = Number.isFinite(savedFov) ? Math.max(45, Math.min(115, savedFov)) : this.world.getFovDeg();
      this.sliderFov.value = String(initFov);
      this.elFovValue.textContent = `${initFov}°`;
      if (Number.isFinite(savedFov)) this.world.setFov(initFov);

      const savedSens = parseFloat(localStorage.getItem(STORAGE_KEYS.LOOK_SENSITIVITY));
      const initSens = Number.isFinite(savedSens) ? Math.max(0.2, Math.min(3.0, savedSens)) : 1.0;
      if (this.sliderSensitivity) this.sliderSensitivity.value = initSens.toFixed(1);
      if (this.elSensitivityValue) this.elSensitivityValue.textContent = `${initSens.toFixed(1)}×`;
      this.input.setLookSensitivity(initSens);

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

      const savedGray =
        localStorage.getItem(STORAGE_KEYS.GRAY_ZONES) === '1' ||
        new URLSearchParams(window.location.search).get('grayTest') === '1';
      if (this.checkGrayZones) this.checkGrayZones.checked = savedGray;
      if (savedGray) this.overlays.setGrayZonesEnabled(true);

      const savedMuted = localStorage.getItem(STORAGE_KEYS.AUDIO_MUTED) === '1';
      if (savedMuted) {
        this.audio.setMuted(true);
        if (this.elAudioMuteLabel) this.elAudioMuteLabel.textContent = '🔇';
      }
    } catch {}

    // Hydrate signed-in Google account UI, 3D avatar face photo & per-account saved settings immediately!
    this._syncAuthUI(this.auth.getUser());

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
      } else {
        this._setStatusToast('Move onto dry land next to a road to spawn a car!', false);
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

    // Allow Escape to ALWAYS close chat, backpack, or modals (capture phase so focused inputs never swallow Escape!)
    window.addEventListener('keydown', (e) => {
      if ((e.code === 'Escape' || e.key === 'Escape') && this.hasStarted) {
        if (this.chatOpen) {
          e.preventDefault();
          e.stopPropagation();
          this.closeChat();
          return;
        }
        if (this.backpackOpen) {
          e.preventDefault();
          this._closeBackpack();
          return;
        }
        if (
          !this.elTeleportModal.classList.contains('hidden') ||
          !this.elSetupModal.classList.contains('hidden') ||
          !this.elMpModal.classList.contains('hidden') ||
          !this.elScanModal?.classList.contains('hidden') ||
          !this.elAuthModal?.classList.contains('hidden') ||
          !this.elShelfModal?.classList.contains('hidden')
        ) {
          this.closeModals();
        }
      } else if ((e.code === 'KeyI' || e.code === 'Tab') && this.hasStarted && this.backpackOpen) {
        e.preventDefault();
        this._closeBackpack();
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
    }, true);
  }

  _syncGamepadCalUI() {
    const cal = this.gamepad?.cal;
    if (!cal) return;
    const dzPct = Math.round(cal.deadzone * 100);
    if (this.sliderGpDeadzone) this.sliderGpDeadzone.value = String(dzPct);
    if (this.elGpDeadzoneVal) this.elGpDeadzoneVal.textContent = `${dzPct}%`;
    if (this.sliderGpSens) this.sliderGpSens.value = cal.lookSensitivity.toFixed(1);
    if (this.elGpSensVal) this.elGpSensVal.textContent = `${cal.lookSensitivity.toFixed(1)}×`;
    if (this.checkGpInvertY) this.checkGpInvertY.checked = Boolean(cal.invertY);
    if (this.selectGpThrottleMode) this.selectGpThrottleMode.value = cal.radioThrottleMode || 'auto';
    if (this.selectGpRStickAxes) this.selectGpRStickAxes.value = cal.rStickPreset || 'auto';

    // Update live inner deadzone circles inside the 92px circular pads
    const ringPx = Math.max(4, Math.round(cal.deadzone * 92));
    if (this.elGpDzRingL) {
      this.elGpDzRingL.style.width = `${ringPx}px`;
      this.elGpDzRingL.style.height = `${ringPx}px`;
    }
    if (this.elGpDzRingR) {
      this.elGpDzRingR.style.width = `${ringPx}px`;
      this.elGpDzRingR.style.height = `${ringPx}px`;
    }
  }

  _showGpCalHint(msg) {
    if (!this.elGpCalHint) return;
    if (!msg) {
      this.elGpCalHint.classList.add('hidden');
      this.elGpCalHint.textContent = '';
      return;
    }
    this.elGpCalHint.textContent = msg;
    this.elGpCalHint.classList.remove('hidden');
  }

  _updateGamepadMonitorUI(gpState) {
    if (this.elGpStatusBadge) {
      if (gpState && gpState.connected) {
        const shortName = (gpState.name || 'Controller').replace(/\s*\(.*?\)\s*/g, ' ').trim().slice(0, 26);
        this.elGpStatusBadge.textContent = `🟢 ${shortName || 'Connected'}${gpState.isRadio ? ' (FPV)' : ''}`;
        this.elGpStatusBadge.classList.add('connected');
      } else {
        this.elGpStatusBadge.textContent = '⚪ Press any controller button...';
        this.elGpStatusBadge.classList.remove('connected');
      }
    }
    const cal = this.gamepad.calAxes;
    const maxPx = 38;
    if (this.elGpDotL) {
      this.elGpDotL.style.transform = `translate3d(${(cal.lx * maxPx).toFixed(1)}px, ${(-cal.ly * maxPx).toFixed(1)}px, 0)`;
    }
    if (this.elGpDotR) {
      this.elGpDotR.style.transform = `translate3d(${(cal.rx * maxPx).toFixed(1)}px, ${(-cal.ry * maxPx).toFixed(1)}px, 0)`;
    }
    if (this.elGpReadoutL) {
      this.elGpReadoutL.textContent = `X ${cal.lx.toFixed(2)} · Y ${cal.ly.toFixed(2)}`;
    }
    if (this.elGpReadoutR) {
      const am = gpState?.axisMap || this.gamepad.getActiveAxisMap();
      this.elGpReadoutR.textContent = `X ${cal.rx.toFixed(2)} · Y ${cal.ry.toFixed(2)} (A${am.rx}/A${am.ry})`;
    }
    if (this.elGpAllAxesStrip) {
      const raw = this.gamepad.allRawAxes || [];
      this.elGpAllAxesStrip.textContent = raw.length > 0
        ? 'Raw Axes: ' + raw.slice(0, 8).map((v, i) => `A${i}:${v >= 0 ? ' ' : ''}${v.toFixed(2)}`).join('  ')
        : 'Raw Axes: press any controller button to inspect';
    }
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
   * Request user's real-world location immediately:
   *  - Uses fast network/cached fix first (`enableHighAccuracy: false, maximumAge: 600000`) so if the
   *    browser ALREADY knows/allows your location, it resolves in ~30 ms and spawns you IMMEDIATELY
   *    with zero gate screen!
   *  - Still triggers the native browser location prompt immediately if not yet allowed.
   *  - Falls back to high-accuracy GPS only on transient non-denied timeouts.
   */
  _requestMandatoryLocation() {
    if (!navigator.geolocation) {
      return Promise.resolve({ refused: true, reason: 'unsupported' });
    }

    return new Promise((resolve) => {
      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        resolve(val);
      };

      const onSuccess = (pos) => {
        this._locationGranted = true;
        done({
          refused: false,
          loc: {
            name: 'My Location',
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
            headingDeg: 0,
            approxHeight: Number.isFinite(pos.coords.altitude) ? pos.coords.altitude : 20,
          },
        });
      };

      const onError = (err) => {
        const code = err?.code || 0;
        if (code === 1) {
          done({ refused: true, reason: 'denied' });
          return;
        }
        // Transient timeout / position unavailable -> retry once with high-accuracy GPS!
        navigator.geolocation.getCurrentPosition(
          onSuccess,
          (err2) => {
            done({
              refused: true,
              reason: err2?.code === 1 ? 'denied' : 'unavailable',
            });
          },
          { enableHighAccuracy: true, timeout: 10000, maximumAge: 600000 }
        );
      };

      navigator.geolocation.getCurrentPosition(onSuccess, onError, {
        enableHighAccuracy: false,
        timeout: 7000,
        maximumAge: 600000,
      });
    });
  }

  /**
   * Show or hide the classic full-screen red "YOU MUST DOX YOURSELF TO PLAY WALK THE WORLD" gate.
   * NEVER shown if the user has already spawned or already shared their location!
   */
  _showDoxGate(show, subText = '') {
    if (!this.elDoxGateOverlay) return;
    if (show && (this.hasStarted || this._locationGranted)) {
      this.elDoxGateOverlay.classList.add('hidden');
      return;
    }
    this.elDoxGateOverlay.classList.remove('mode-prompt');
    this.elDoxGateOverlay.classList.toggle('hidden', !show);
    if (show) {
      this._setStatusToast(null);
      this.input?.setPaused(true);
      if (this.elDoxGateHeading) {
        this.elDoxGateHeading.textContent = 'YOU MUST DOX YOURSELF TO PLAY WALK THE WORLD';
      }
      if (this.elDoxGateSub) {
        this.elDoxGateSub.textContent = subText || '';
        this.elDoxGateSub.classList.toggle('hidden', !subText);
      }
      if (this.btnDoxRetry) {
        this.btnDoxRetry.textContent = '📍 Share My Location';
      }
    }
  }

  /**
   * MUST stay synchronous before calling navigator.geolocation.getCurrentPosition() so
   * Safari, iOS, Firefox & Chrome treat it as a trusted user gesture and pop the native dialog!
   */
  _triggerLocationPromptFromGesture() {
    if (this.hasStarted) return;
    if (!navigator.geolocation) {
      this._showDoxGate(true, 'Geolocation is not supported by this browser.');
      return;
    }

    if (this.btnDoxRetry) this.btnDoxRetry.textContent = '📡 Requesting location...';

    const finishWithLoc = async (loc) => {
      if (this.hasStarted) return;
      this._locationGranted = true;
      this._showDoxGate(false);
      this._setStatusToast('🌍 Spawning at your real location...', false);
      if (this._tilesetReadyPromise) {
        try { await this._tilesetReadyPromise; } catch {}
      }
      if (this.hasStarted) return;
      if (this.world.mode === 'none') {
        await this._launchDemoWorld();
      } else {
        this._enterWorld(loc, '3D World');
        this._resolvePlaceLabel(loc.lat, loc.lon);
      }
    };

    const handleDenied = (reason) => {
      const hint =
        reason === 'denied'
          ? 'Allow location in your browser address bar, then tap Share My Location.'
          : '';
      this._showDoxGate(true, hint);
    };

    const onSuccess = (pos) => {
      finishWithLoc({
        name: 'My Location',
        lat: pos.coords.latitude,
        lon: pos.coords.longitude,
        headingDeg: 0,
        approxHeight: Number.isFinite(pos.coords.altitude) ? pos.coords.altitude : 20,
      });
    };

    // Called SYNCHRONOUSLY inside click handler -> fast cached/network fix first, GPS fallback second!
    navigator.geolocation.getCurrentPosition(
      onSuccess,
      (err) => {
        if (err?.code === 1) {
          handleDenied('denied');
          return;
        }
        navigator.geolocation.getCurrentPosition(
          onSuccess,
          (err2) => handleDenied(err2?.code === 1 ? 'denied' : 'unavailable'),
          { enableHighAccuracy: true, timeout: 12000, maximumAge: 600000 }
        );
      },
      { enableHighAccuracy: false, timeout: 7000, maximumAge: 600000 }
    );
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
      const cityForName =
        addr.city ||
        addr.town ||
        addr.village ||
        addr.municipality ||
        addr.suburb ||
        addr.county ||
        primary;
      if (cityForName) {
        this.multiplayer.setSpawnCityName(cityForName);
      }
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
    this._setStatusToast('📍 Locating your real position...', false);

    // Kick off BOTH 3D tileset loading AND instant geolocation in parallel!
    // If browser already knows/allows your location, geolocation resolves in ~30 ms and spawns you IMMEDIATELY!
    const locationPromise = this._requestMandatoryLocation();

    this._tilesetReadyPromise = (async () => {
      if (this.activeTab === 'google' && this._resolvedGoogleKey) {
        const key = this._resolvedGoogleKey.trim();
        await this.world.loadGoogle3DTiles(key);
        localStorage.setItem(STORAGE_KEYS.GOOGLE_API_KEY, key);
      } else {
        const token = (this._resolvedIonToken || DEFAULT_CESIUM_ION_TOKEN).trim();
        await this.world.loadGoogleViaCesiumIon(token);
        localStorage.setItem(STORAGE_KEYS.CESIUM_ION_TOKEN, token);
      }
    })();

    try {
      await this._tilesetReadyPromise;
      const locRes = await locationPromise;
      if (this.hasStarted) return;

      if (locRes.refused || !locRes.loc) {
        // Location refused or unavailable -> show the classic red "YOU MUST DOX YOURSELF" gate!
        const hint =
          locRes.reason === 'denied'
            ? 'Allow location in your browser address bar, then tap Share My Location.'
            : '';
        this._showDoxGate(true, hint);
        return;
      }

      this._showDoxGate(false);
      this._enterWorld(locRes.loc, '3D World');
      this._resolvePlaceLabel(locRes.loc.lat, locRes.loc.lon);
    } catch (err) {
      console.error(err);
      this._setStatusToast(null);
      if (this.hasStarted) return;
      const locRes = await locationPromise;
      if (locRes.refused || !locRes.loc) {
        this._showDoxGate(true);
        return;
      }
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
    // If player has not entered a custom name, automatically name them after the city they spawned in!
    this.multiplayer.setSpawnCityName(loc.name);

    this.elTopHud.classList.remove('hidden');
    this.elHudSubbar.classList.remove('hidden');
    this.elChatContainer?.classList.remove('hidden');
    this.elTelemetry.classList.toggle('hidden', !this.infoExpanded);
    this.btnCloseSetup.classList.remove('hidden');
    this.elInAppSettings.classList.remove('hidden');

    this.closeModals();
    this.player.teleport(loc.lat, loc.lon, loc.headingDeg || 0, loc.approxHeight ?? 15);
    this.weather.maybeUpdateForLocation(loc.lat, loc.lon, loc.approxHeight ?? 15, true);
    this.water.maybeUpdateForLocation(loc.lat, loc.lon, loc.approxHeight ?? 15, true);
    this.vehicles.maybeSpawnNear(loc.lat, loc.lon, loc.approxHeight ?? 15, true);
  }

  openChat() {
    if (!this.hasStarted || this.chatOpen) return;
    this.elSetupModal.classList.add('hidden');
    this.elTeleportModal.classList.add('hidden');
    this.elMpModal.classList.add('hidden');
    this.elScanModal?.classList.add('hidden');

    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    this.chatOpen = true;
    this.input.setPaused(true);
    this.elChatContainer?.classList.remove('hidden');
    this.elChatContainer?.classList.add('open');
    this.elChatForm?.classList.remove('hidden');
    this.btnChat?.classList.add('active');
    this.elChatUnread?.classList.add('hidden');
    if (this.elChatMessages) {
      this.elChatMessages.scrollTop = this.elChatMessages.scrollHeight;
    }
    setTimeout(() => this.elChatInput?.focus(), 0);
  }

  closeChat() {
    if (!this.chatOpen) return;
    this.chatOpen = false;
    this.elChatInput?.blur();
    this.elChatContainer?.classList.remove('open');
    this.elChatForm?.classList.add('hidden');
    this.btnChat?.classList.remove('active');
    this.input.setPaused(false);
  }

  _appendChatMessage(msg, isLocal = false) {
    if (!msg || !msg.text || !this.elChatMessages) return;
    if (msg.id) {
      if (this._seenChatIds.has(msg.id)) return;
      this._seenChatIds.add(msg.id);
      if (this._seenChatIds.size > 120) {
        const first = this._seenChatIds.values().next().value;
        this._seenChatIds.delete(first);
      }
    }

    const row = document.createElement('div');
    row.className = 'chat-msg';
    const nameEl = document.createElement('span');
    nameEl.className = 'chat-msg-name';
    nameEl.style.color = msg.color || '#60a5fa';
    nameEl.textContent = `${msg.name || 'Explorer'}:`;
    const bodyEl = document.createElement('span');
    bodyEl.textContent = msg.text;
    row.appendChild(nameEl);
    row.appendChild(bodyEl);

    this.elChatMessages.appendChild(row);
    this.chatHistory.push(row);
    while (this.chatHistory.length > 40) {
      const old = this.chatHistory.shift();
      old?.remove();
    }
    this.elChatMessages.scrollTop = this.elChatMessages.scrollHeight;

    if (!isLocal) {
      this.audio?.playToggle(true);
      if (!this.chatOpen) {
        this.elChatUnread?.classList.remove('hidden');
      }
    }

    setTimeout(() => {
      row.classList.add('faded');
    }, 12000);
  }

  openSetupModal() {
    this.closeChat();
    this.elTeleportModal.classList.add('hidden');
    this.elMpModal.classList.add('hidden');
    this.elScanModal?.classList.add('hidden');
    this.elAuthModal?.classList.add('hidden');
    this.elSetupModal.classList.remove('hidden');
    this.input.setPaused(true);
  }

  openTeleportModal() {
    if (!this.hasStarted) return;
    this.closeChat();
    this.elSetupModal.classList.add('hidden');
    this.elMpModal.classList.add('hidden');
    this.elScanModal?.classList.add('hidden');
    this.elAuthModal?.classList.add('hidden');
    this.elTeleportModal.classList.remove('hidden');
    this.elSearchFeedback.classList.add('hidden');
    this.input.setPaused(true);
  }

  openMultiplayerModal() {
    if (!this.hasStarted) return;
    this.closeChat();
    this.elSetupModal.classList.add('hidden');
    this.elTeleportModal.classList.add('hidden');
    this.elScanModal?.classList.add('hidden');
    this.elAuthModal?.classList.add('hidden');
    this.elMpModal.classList.remove('hidden');
    this.elMpFeedback.classList.add('hidden');
    this._syncMultiplayerUI();
    this.input.setPaused(true);
  }

  openScanModal() {
    if (!this.hasStarted || !this.elScanModal) return;
    this.closeChat();
    this.elSetupModal.classList.add('hidden');
    this.elTeleportModal.classList.add('hidden');
    this.elMpModal.classList.add('hidden');
    this.elAuthModal?.classList.add('hidden');
    this.elScanModal.classList.remove('hidden');
    this.elScanFeedback?.classList.add('hidden');
    if (this.inputSupabaseUrl) this.inputSupabaseUrl.value = this.scans.supabaseUrl || '';
    if (this.inputSupabaseKey) this.inputSupabaseKey.value = this.scans.supabaseAnonKey || '';
    this._syncScanUI();
    this.input.setPaused(true);
  }

  openAuthModal() {
    if (!this.hasStarted || !this.elAuthModal) return;
    this.closeChat();
    this.elSetupModal.classList.add('hidden');
    this.elTeleportModal.classList.add('hidden');
    this.elMpModal.classList.add('hidden');
    this.elScanModal?.classList.add('hidden');
    this.elAuthModal.classList.remove('hidden');
    this.elAuthFeedback?.classList.add('hidden');
    if (this.inputGoogleClientId) this.inputGoogleClientId.value = this.auth.clientId || '';
    this._syncAuthUI(this.auth.getUser());
    if (!this.auth.isSignedIn() && this.auth.hasClientId()) {
      this.auth.renderGoogleButton(this.elGisBtnContainer);
    }
    this.input.setPaused(true);
  }

  _showAuthFeedback(msg) {
    if (!this.elAuthFeedback) return;
    if (!msg) {
      this.elAuthFeedback.classList.add('hidden');
      this.elAuthFeedback.textContent = '';
    } else {
      this.elAuthFeedback.textContent = msg;
      this.elAuthFeedback.classList.remove('hidden');
    }
  }

  _collectAllSettings() {
    return {
      speedMultiplier: this.player?.speedMultiplier ?? 1.0,
      quality: this.world?.quality || 'auto',
      fovDeg: this.world?.getFovDeg() ?? 90,
      lookSensitivity: this.input?.lookSensitivity ?? 1.0,
      cloudTransparencyPct: this.weather?.cloudTransparencyPct ?? 60,
      cloudPrecipColors: Boolean(this.weather?.showPrecipColors),
      countryBorders: Boolean(this.borders?.enabled),
      grayZones: Boolean(this.overlays?.grayZonesEnabled),
      headBob: Boolean(this.player?.headBobEnabled),
      forceTouch: Boolean(this.input?.forceTouch),
      audioMuted: Boolean(this.audio?.muted),
      viewMode: this.player?.viewMode === '1p' ? '1p' : '3p',
      playerName: this.multiplayer?.hasCustomName ? this.multiplayer.playerName : '',
      playerColor: this.multiplayer?.playerColor || '',
      gamepadCal: this.gamepad?.cal ? JSON.parse(JSON.stringify(this.gamepad.cal)) : null,
    };
  }

  _saveAccountSettingsIfSignedIn() {
    if (this._applyingAccountSettings || !this.auth?.isSignedIn()) return;
    this.auth.saveAccountSettings(this._collectAllSettings());
  }

  _applySavedSettings(s) {
    if (!s || typeof s !== 'object') return;
    this._applyingAccountSettings = true;
    try {
      if (Number.isFinite(s.speedMultiplier)) {
        this.player.speedMultiplier = s.speedMultiplier;
        if (this.selectSpeedMult) this.selectSpeedMult.value = String(s.speedMultiplier);
      }
      if (typeof s.quality === 'string' && s.quality) {
        this.world.setQuality(s.quality);
        if (this.selectQuality) this.selectQuality.value = s.quality;
      }
      if (Number.isFinite(s.fovDeg)) {
        const deg = Math.max(45, Math.min(115, Math.round(s.fovDeg)));
        this.world.setFov(deg);
        if (this.sliderFov) this.sliderFov.value = String(deg);
        if (this.elFovValue) this.elFovValue.textContent = `${deg}°`;
        try { localStorage.setItem(STORAGE_KEYS.FOV, String(deg)); } catch {}
      }
      if (Number.isFinite(s.lookSensitivity)) {
        const sens = Math.max(0.2, Math.min(3.0, Number(s.lookSensitivity)));
        this.input.setLookSensitivity(sens);
        if (this.sliderSensitivity) this.sliderSensitivity.value = sens.toFixed(1);
        if (this.elSensitivityValue) this.elSensitivityValue.textContent = `${sens.toFixed(1)}×`;
        try { localStorage.setItem(STORAGE_KEYS.LOOK_SENSITIVITY, sens.toFixed(1)); } catch {}
      }
      if (Number.isFinite(s.cloudTransparencyPct)) {
        const pct = Math.max(0, Math.min(100, Math.round(s.cloudTransparencyPct)));
        this.weather.setCloudTransparency(pct);
        if (this.sliderCloudTransparency) this.sliderCloudTransparency.value = String(pct);
        if (this.elCloudTransparencyValue) this.elCloudTransparencyValue.textContent = `${pct}%`;
        try { localStorage.setItem(STORAGE_KEYS.CLOUD_TRANSPARENCY, String(pct)); } catch {}
      }
      if (typeof s.cloudPrecipColors === 'boolean') {
        this.weather.setShowPrecipColors(s.cloudPrecipColors);
        if (this.checkCloudPrecipColors) this.checkCloudPrecipColors.checked = s.cloudPrecipColors;
        try { localStorage.setItem(STORAGE_KEYS.CLOUD_PRECIP_COLORS, s.cloudPrecipColors ? '1' : '0'); } catch {}
      }
      if (typeof s.countryBorders === 'boolean') {
        this.borders.setEnabled(s.countryBorders);
        if (this.checkCountryBorders) this.checkCountryBorders.checked = s.countryBorders;
        try { localStorage.setItem(STORAGE_KEYS.COUNTRY_BORDERS, s.countryBorders ? '1' : '0'); } catch {}
      }
      if (typeof s.grayZones === 'boolean') {
        const forceGrayTest = new URLSearchParams(window.location.search).get('grayTest') === '1';
        const gz = forceGrayTest ? true : s.grayZones;
        this.overlays.setGrayZonesEnabled(gz);
        if (this.checkGrayZones) this.checkGrayZones.checked = gz;
        try { localStorage.setItem(STORAGE_KEYS.GRAY_ZONES, gz ? '1' : '0'); } catch {}
      }
      if (typeof s.headBob === 'boolean') {
        this.player.headBobEnabled = s.headBob;
        if (this.checkHeadBob) this.checkHeadBob.checked = s.headBob;
      }
      if (typeof s.forceTouch === 'boolean') {
        this.input.setForceTouch(s.forceTouch);
        if (this.checkForceTouch) this.checkForceTouch.checked = s.forceTouch;
      }
      if (typeof s.audioMuted === 'boolean') {
        this.audio.setMuted(s.audioMuted);
        if (this.elAudioMuteLabel) this.elAudioMuteLabel.textContent = s.audioMuted ? '🔇' : '🔊';
        try { localStorage.setItem(STORAGE_KEYS.AUDIO_MUTED, s.audioMuted ? '1' : '0'); } catch {}
      }
      if (s.viewMode === '1p' || s.viewMode === '3p') {
        if (this.player.viewMode !== s.viewMode) {
          this.player.toggleViewMode();
        }
        if (this.elViewModeLabel) this.elViewModeLabel.textContent = s.viewMode === '1p' ? '1P' : '3P';
        if (this.btnViewMode) this.btnViewMode.classList.toggle('active', s.viewMode === '3p');
      }
      if (typeof s.playerColor === 'string' && s.playerColor) {
        this.multiplayer.setProfile(s.playerName || '', s.playerColor);
        if (!s.playerName) this.multiplayer.setSpawnCityName(this.currentPlaceName);
      }
      if (s.gamepadCal && typeof s.gamepadCal === 'object' && this.gamepad?.cal) {
        Object.assign(this.gamepad.cal, s.gamepadCal);
        this.gamepad._saveCalibration?.();
        this._syncGamepadCalUI();
      }
    } finally {
      this._applyingAccountSettings = false;
    }
  }

  _syncAuthUI(user) {
    const signedIn = Boolean(user);
    if (this.elAuthSignedOutBox) this.elAuthSignedOutBox.classList.toggle('hidden', signedIn);
    if (this.elAuthSignedInBox) this.elAuthSignedInBox.classList.toggle('hidden', !signedIn);

    if (signedIn) {
      if (this.elAuthUserName) this.elAuthUserName.textContent = user.name || 'Google Explorer';
      if (this.elAuthUserEmail) this.elAuthUserEmail.textContent = user.email || '';
      if (this.elAuthUserAvatar) {
        this.elAuthUserAvatar.src = user.picture || '';
        this.elAuthUserAvatar.classList.toggle('hidden', !user.picture);
      }
      if (this.btnGoogleAuth) {
        this.btnGoogleAuth.title = `Signed in as ${user.name} (Google)`;
        this.btnGoogleAuth.classList.add('active');
        if (user.picture) {
          this.btnGoogleAuth.innerHTML = `<img src="${this._escapeHtml(user.picture)}" alt="Google profile" />`;
        } else {
          this.btnGoogleAuth.innerHTML = `<span class="google-g-badge">${this._escapeHtml((user.name || 'G')[0].toUpperCase())}</span>`;
        }
      }
      if (this.elSettingsGoogleName) this.elSettingsGoogleName.textContent = user.name || 'Google Explorer';
      if (this.elSettingsGoogleSub) this.elSettingsGoogleSub.textContent = `${user.email || 'Signed in with Google'} · Settings auto-saved`;
      if (this.elSettingsGoogleAvatar) {
        this.elSettingsGoogleAvatar.src = user.picture || '';
        this.elSettingsGoogleAvatar.classList.toggle('hidden', !user.picture);
      }
      if (this.btnSettingsGoogleAction) this.btnSettingsGoogleAction.textContent = 'Sign Out';

      // Project the player's Google profile picture right onto their 3D avatar's face (& sync to multiplayer!)
      this.avatar?.setFacePhoto(user.picture || '');
      this.multiplayer?.setAvatarPicture(user.picture || '');

      // Auto-restore ALL saved settings for this Google account on sign-in / reload!
      const acctId = user.sub || user.email || user.name || 'google';
      if (this._lastHydratedAuthId !== acctId) {
        this._lastHydratedAuthId = acctId;
        const saved = this.auth.loadAccountSettings();
        if (saved) {
          this._applySavedSettings(saved);
        } else {
          this._saveAccountSettingsIfSignedIn();
        }
      }

      // Sync Google display name into Multiplayer if user hasn't manually typed a custom name
      if (!this.multiplayer?.hasCustomName && user.givenName) {
        this.multiplayer.playerName = user.givenName.slice(0, 20);
        this.multiplayer._lastSentSig = '';
        this._syncMultiplayerUI();
      }
    } else {
      this._lastHydratedAuthId = null;
      this.avatar?.setFacePhoto('');
      this.multiplayer?.setAvatarPicture('');
      if (this.btnGoogleAuth) {
        this.btnGoogleAuth.title = 'Sign in with Google';
        this.btnGoogleAuth.classList.remove('active');
        this.btnGoogleAuth.innerHTML = '<span id="googleAuthBtnInner" class="google-g-badge">G</span>';
      }
      if (this.elSettingsGoogleName) this.elSettingsGoogleName.textContent = 'Not signed in';
      if (this.elSettingsGoogleSub) this.elSettingsGoogleSub.textContent = 'Sign in with Google to auto-save settings & put your photo on your avatar face';
      if (this.elSettingsGoogleAvatar) this.elSettingsGoogleAvatar.classList.add('hidden');
      if (this.btnSettingsGoogleAction) this.btnSettingsGoogleAction.textContent = 'Sign in with Google';
    }
  }

  _handleToggleHouseBuilder() {
    if (!this.hasStarted) return;
    if (this.vehicles.isControllingPlayer() || this.boats.isControllingPlayer()) return;
    this.interiors.toggleBuilder();
  }

  _handleHouseBuilderStateChange(active) {
    this.btnHouseBuilder?.classList.toggle('active', active);
    this.elHouseBuilderBar?.classList.toggle('hidden', !active);
    this.audio?.playToggle(active);
  }

  closeModals() {
    this.elSetupModal.classList.add('hidden');
    this.elTeleportModal.classList.add('hidden');
    this.elMpModal.classList.add('hidden');
    this.elScanModal?.classList.add('hidden');
    this.elAuthModal?.classList.add('hidden');
    this.elShelfModal?.classList.add('hidden');
    this._activeShelfRef = null;
    if (this.hasStarted) {
      this.input.setPaused(false);
    }
  }

  _syncBackpackStorage(storedSet) {
    this.backpack3d.setStoredItems(storedSet);
    // If the currently equipped gun was stored onto a shelf, automatically holster back to Fists!
    const wep = this.combat?.getActiveWeapon();
    if (wep && wep.id !== 'fists' && storedSet.has(wep.id)) {
      this.combat.selectWeapon(0);
    }
    if (this._activeShelfRef && this.elShelfModal && !this.elShelfModal.classList.contains('hidden')) {
      this._renderShelfModal();
    }
  }

  openShelfModal(house, shelf) {
    if (!this.hasStarted || !this.elShelfModal || !house || !shelf) return;
    this.closeChat();
    this.elSetupModal.classList.add('hidden');
    this.elTeleportModal.classList.add('hidden');
    this.elMpModal.classList.add('hidden');
    this.elScanModal?.classList.add('hidden');
    this.elAuthModal?.classList.add('hidden');
    this._activeShelfRef = { houseId: house.id, shelfId: shelf.id };
    this._renderShelfModal();
    this.elShelfModal.classList.remove('hidden');
    this.input.setPaused(true);
  }

  _renderShelfModal() {
    if (!this._activeShelfRef || !this.elShelfBackpackList || !this.elShelfStoredList) return;
    const found = this.interiors.getShelfByIds(this._activeShelfRef.houseId, this._activeShelfRef.shelfId);
    if (!found) {
      this.closeModals();
      return;
    }
    const { house, shelf } = found;
    const allStored = this.interiors.getAllStoredItemIds();
    const carried = STORABLE_ITEMS_META.filter((m) => !allStored.has(m.id));
    const onShelf = (shelf.items || [])
      .map((id) => STORABLE_ITEMS_META.find((m) => m.id === id))
      .filter(Boolean);

    if (this.elShelfBpCount) this.elShelfBpCount.textContent = String(carried.length);
    if (this.elShelfStoredCount) this.elShelfStoredCount.textContent = String(onShelf.length);

    this.elShelfBackpackList.innerHTML = '';
    if (carried.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'mp-empty-note';
      empty.textContent = 'Backpack is empty — take items back from your shelf!';
      this.elShelfBackpackList.appendChild(empty);
    } else {
      for (const item of carried) {
        const row = document.createElement('div');
        row.className = 'shelf-item-row';
        row.innerHTML = `
          <span class="shelf-item-label"><span>${item.icon}</span><span>${this._escapeHtml(item.name)}</span></span>
          <button class="shelf-action-btn" type="button">→ Store</button>
        `;
        row.querySelector('.shelf-action-btn').addEventListener('click', () => {
          this.interiors.storeItemOnShelf(house.id, shelf.id, item.id);
        });
        this.elShelfBackpackList.appendChild(row);
      }
    }

    this.elShelfStoredList.innerHTML = '';
    if (onShelf.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'mp-empty-note';
      empty.textContent = 'No items on this shelf yet — click Store on any backpack item!';
      this.elShelfStoredList.appendChild(empty);
    } else {
      for (const item of onShelf) {
        const row = document.createElement('div');
        row.className = 'shelf-item-row';
        row.innerHTML = `
          <span class="shelf-item-label"><span>${item.icon}</span><span>${this._escapeHtml(item.name)}</span></span>
          <button class="shelf-action-btn take-btn" type="button">← Take</button>
        `;
        row.querySelector('.shelf-action-btn').addEventListener('click', () => {
          this.interiors.takeItemFromShelf(house.id, shelf.id, item.id);
        });
        this.elShelfStoredList.appendChild(row);
      }
    }
  }

  _handleToggleBackpack() {
    if (!this.hasStarted || this.backpackBusy) return;
    if (this.backpackOpen) {
      this._closeBackpack();
      return;
    }
    if (this.vehicles.isControllingPlayer() || this.boats.isControllingPlayer() || this.drone.isActive()) {
      return;
    }
    if (this.arCamera.isActive()) this.arCamera.stop();
    if (this.graffiti.isActive()) this.graffiti.setActive(false);
    if (this.interiors.isBuilderActive()) this.interiors.setBuilderActive(false);
    this.closeChat();
    this.closeModals();

    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }

    this.backpackBusy = true;
    this.btnBackpack?.classList.add('active');
    this.input.setPaused(true);

    // Play full 3D take-off, swing-to-front & unzip animation, then seamlessly hand off
    // directly to the real 3D hollow backpack with live rigid-body item physics!
    this.player.startBackpackAnimation('open', () => {
      this.backpackBusy = false;
      this.backpackOpen = true;
      this.backpack3d.open(this.player);
      this.elBackpack3dBar?.classList.remove('hidden');
    });
  }

  _closeBackpack(onAfterClose = null) {
    if (!this.backpackOpen || this.backpackBusy) return;
    this.backpackOpen = false;
    this.backpackBusy = true;

    this.backpack3d.close();
    this.elBackpack3dBar?.classList.add('hidden');

    // Play smooth reverse zip-shut & sling-onto-shoulders animation!
    this.player.startBackpackAnimation('close', () => {
      this.backpackBusy = false;
      this.btnBackpack?.classList.remove('active');
      this.input.setPaused(false);
      onAfterClose?.();
    });
  }

  _getBackpackItemHint(itemId) {
    const wepSlotMap = { pistol: 1, smg: 2, rifle: 3, shotgun: 4 };
    const wepNames = {
      pistol: '🔫 9mm Pistol',
      smg: '💨 Full-Auto SMG',
      rifle: '🎯 Semi-Auto Rifle',
      shotgun: '💥 Pump Shotgun',
    };
    if (itemId === 'drone') {
      return '🛸 5" Freestyle FPV Drone — Click to lift out, set on ground & fly!';
    }
    if (itemId === 'jetpack') {
      return this.player.flyMode
        ? '🚀 Fly Jetpack (ON) — Click to turn OFF Fly Mode'
        : '🚀 Fly Jetpack (OFF) — Click to enable Fly Mode';
    }
    if (itemId === 'spraycan') {
      return '🎨 Graffiti Spray Can — Click to open Freehand Graffiti Mode';
    }
    if (itemId === 'door') {
      return '🚪 Wooden House Door — Click to place Doors & House Interiors';
    }
    if (wepSlotMap[itemId]) {
      const slot = wepSlotMap[itemId];
      const equipped = this.combat.weaponIndex === slot;
      return equipped
        ? `${wepNames[itemId]} (Equipped) — Click to holster back to Fists`
        : `${wepNames[itemId]} — Click to equip (R to reload)`;
    }
    return null;
  }

  _handleBackpackItemSelect(itemId) {
    if (!this.backpackOpen || this.backpackBusy) return;
    if (itemId === 'drone') {
      this._deployDroneFromBackpack();
      return;
    }

    const wepSlotMap = { pistol: 1, smg: 2, rifle: 3, shotgun: 4 };
    this._closeBackpack(() => {
      if (itemId === 'jetpack') {
        this._handleToggleFly();
      } else if (itemId === 'spraycan') {
        this._handleToggleGraffiti();
      } else if (itemId === 'door') {
        this._handleToggleHouseBuilder();
      } else if (wepSlotMap[itemId]) {
        const slot = wepSlotMap[itemId];
        if (this.combat.weaponIndex === slot) {
          this.combat.selectWeapon(0); // Holster back to Fists!
          this._setStatusToast('👊 Weapon holstered back into backpack', false);
          clearTimeout(this._bpToastTimer);
          this._bpToastTimer = setTimeout(() => {
            if (!this.player.landingState) this._setStatusToast(null);
          }, 2200);
        } else if (!this.combat.isHumanScale()) {
          this._setStatusToast('📏 Shrink to 180 cm (human scale) to equip weapons', false);
          clearTimeout(this._bpToastTimer);
          this._bpToastTimer = setTimeout(() => {
            if (!this.player.landingState) this._setStatusToast(null);
          }, 2600);
        } else {
          this.combat.selectWeapon(slot);
          const w = this.combat.getActiveWeapon();
          if (w && w.id !== 'fists') {
            this._setStatusToast(`${w.icon} Equipped ${w.name} — LMB/Q to fire, R to reload`, false);
            clearTimeout(this._bpToastTimer);
            this._bpToastTimer = setTimeout(() => {
              if (!this.player.landingState) this._setStatusToast(null);
            }, 2600);
          }
        }
      }
    });
  }

  _deployDroneFromBackpack() {
    if (!this.backpackOpen || this.backpackBusy) return;
    this.backpackOpen = false;
    this.backpackBusy = true;

    // Capture the clicked 3D drone's EXACT live physics position & rotation inside the 3D backpack!
    const startDroneLocal = this.backpack3d.getDroneStartPoseInPlayerSpace(this.player);
    this.backpack3d.close();
    this.elBackpack3dBar?.classList.add('hidden');
    this.btnBackpack?.classList.remove('active');
    this.player.resetToHumanSize();

    // Play full 3D animation: lift the 3D FPV drone straight out of its exact spot in the open backpack ->
    // crouch & set gently on the ground -> put on FPV Goggles & Radio Controller -> dive camera into drone!
    this.player.startBackpackAnimation(
      'drone_deploy',
      () => {
        this.backpackBusy = false;
        this.input.setPaused(false);
        this.drone.launch(this.player, { fromGroundSetDown: true, forwardDistM: 1.35 });
      },
      { startDroneLocal }
    );
  }

  _handleToggleFpvDrone() {
    if (!this.hasStarted) return;
    if (this.drone.isActive()) {
      this.drone.landAndExit(this.player);
      return;
    }
    if (this.vehicles.isControllingPlayer()) this.vehicles.forceExit(this.player);
    if (this.boats.isControllingPlayer()) this.boats.forceExit(this.player);
    if (this.arCamera.isActive()) this.arCamera.stop();
    if (this.graffiti.isActive()) this.graffiti.setActive(false);
    this.player.resetToHumanSize();
    this.drone.launch(this.player);
  }

  _handleDroneStateChange(active) {
    this.btnFpvDrone?.classList.toggle('active', active);
    this.elFpvOsd?.classList.toggle('hidden', !active);
    this.input.setFpvDroneMode(active);
    if (active) {
      this._syncDroneModeLabel(this.drone.flightMode);
      this._syncDroneTiltLabel(this.drone.camTiltDeg);
      if (this.btnFpvCam) this.btnFpvCam.textContent = this.drone.cameraMode === 'fpv' ? '🎥 FPV' : '🎥 3P';
    }
  }

  _syncDroneModeLabel(mode) {
    if (this.elFpvModeTag) {
      this.elFpvModeTag.textContent = mode;
      this.elFpvModeTag.classList.toggle('acro', mode === 'ACRO');
    }
  }

  _syncDroneTiltLabel(deg) {
    if (this.elFpvTiltVal) this.elFpvTiltVal.textContent = `${deg}°`;
  }

  _handleToggleGraffiti() {
    if (!this.hasStarted) return;
    if (this.vehicles.isControllingPlayer() || this.boats.isControllingPlayer()) return;
    this.graffiti.toggle();
  }

  _handleGraffitiStateChange(active) {
    this.btnGraffitiMode?.classList.toggle('active', active);
    this.elGraffitiBar?.classList.toggle('hidden', !active);
    this.input.setGraffitiMode(active, this.graffiti.paintToolActive);
    if (active && this.btnGrafToolToggle) {
      this.btnGrafToolToggle.textContent = '🎨 Paint';
      this.btnGrafToolToggle.classList.add('active');
    }
  }

  async _handleToggleArMode() {
    if (!this.hasStarted) return;
    if (this.vehicles.isControllingPlayer()) this.vehicles.forceExit(this.player);
    if (this.boats.isControllingPlayer()) this.boats.forceExit(this.player);
    await this.arCamera.toggle();
  }

  _handleArStateChange(active) {
    this.btnArMode?.classList.toggle('active', active);
    this.elArHud?.classList.toggle('hidden', !active);
    this.audio.playToggle(active);
    if (active) {
      this.elViewModeLabel.textContent = '1P';
      this.btnViewMode.classList.remove('active');
      if (this.sliderArOpacity) this.sliderArOpacity.value = String(Math.round(this.arCamera.opacity * 100));
      if (this.elArOpacityLabel) this.elArOpacityLabel.textContent = `${Math.round(this.arCamera.opacity * 100)}%`;
      if (this.elArHeadLabel) this.elArHeadLabel.textContent = `${Math.round(this.arCamera.headingOffsetDeg)}°`;
    } else {
      this.elViewModeLabel.textContent = this.player.viewMode === '1p' ? '1P' : '3P';
      this.btnViewMode.classList.toggle('active', this.player.viewMode === '3p');
    }
  }

  _showScanFeedback(msg) {
    if (!this.elScanFeedback) return;
    this.elScanFeedback.textContent = msg;
    this.elScanFeedback.classList.remove('hidden');
  }

  async _handleArAutoAlign() {
    if (!this.arCamera.isActive()) return;
    if (this.btnArAutoAlign) this.btnArAutoAlign.disabled = true;
    this._setStatusToast('🎯 Matching live camera view to 3D building geometry...', false);
    const res = await this.arCamera.autoAlignTo3DGeometry((msg) => this._setStatusToast(msg, false));
    if (this.btnArAutoAlign) this.btnArAutoAlign.disabled = false;

    if (!res.ok) {
      this._setStatusToast(res.error, false);
    } else {
      if (this.elArHeadLabel) this.elArHeadLabel.textContent = `${res.headingOffsetDeg}°`;
      this.audio.playTeleport();
      this._setStatusToast(
        `🎯 Auto-Aligned! Matched 3D geometry (${res.deltaDeg >= 0 ? '+' : ''}${res.deltaDeg}° · ${res.confidencePct}% match)`,
        false
      );
    }
    setTimeout(() => { if (!this.player.landingState) this._setStatusToast(null); }, 3400);
  }

  async _handleAutoAlignSelectedScan() {
    if (!this.scans.selectedScanId) return;
    this._showScanFeedback('🎯 Matching scan 3D geometry against surrounding Google 3D Tiles...');
    const res = await this.scans.autoAlignScanTo3DGeometry(this.scans.selectedScanId, this.player);
    if (!res.ok) {
      this._showScanFeedback(res.error);
      return;
    }
    this.audio.playTeleport();
    this._showScanFeedback(res.summary);
  }

  async _handleStampCameraWall() {
    const title = this.inputScanTitle?.value || '';
    const res = await this.scans.captureCameraPhotoPanel(this.player, this.multiplayer.playerName, null, title);
    if (!res.ok) {
      this._showScanFeedback(res.error);
      this._setStatusToast(res.error, false);
      setTimeout(() => { if (!this.player.landingState) this._setStatusToast(null); }, 2800);
      return;
    }
    this.audio.playToggle(true);
    const detail = res.alignSummary ? ` · ${res.alignSummary}` : '';
    const msg = `📸 Stamped "${res.meta.title}" (${res.cloudStatus})${detail}`;
    this._showScanFeedback(msg);
    this._setStatusToast(msg, false);
    setTimeout(() => { if (!this.player.landingState) this._setStatusToast(null); }, 3200);
  }

  async _handlePhotoFileUpload(file) {
    const reader = new FileReader();
    reader.onload = async () => {
      const img = new Image();
      img.onload = async () => {
        const scale = Math.min(1, 720 / Math.max(1, img.width));
        const c = document.createElement('canvas');
        c.width = Math.max(64, Math.round(img.width * scale));
        c.height = Math.max(64, Math.round(img.height * scale));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        const dataUrl = c.toDataURL('image/jpeg', 0.78);
        const title = this.inputScanTitle?.value || file.name.replace(/\.[^.]+$/, '');
        const res = await this.scans.captureCameraPhotoPanel(this.player, this.multiplayer.playerName, dataUrl, title);
        if (res.ok) {
          this.audio.playToggle(true);
          this._showScanFeedback(`🖼️ Placed "${res.meta.title}" in 3D world (${res.cloudStatus})`);
        }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  async _handleGlbFileUpload(file) {
    this._showScanFeedback(`📦 Loading & auto-aligning "${file.name}" to GPS + 3D geometry...`);
    const title = this.inputScanTitle?.value || '';
    const res = await this.scans.placeGlbScanFile(file, this.player, this.multiplayer.playerName, title);
    if (!res.ok) {
      this._showScanFeedback(res.error);
      return;
    }
    this.audio.playTeleport();
    const extra = res.alignSummary ? ` · ${res.alignSummary}` : '';
    this._showScanFeedback(`📦 Placed "${res.meta.title}" (${res.cloudStatus})${extra}`);
  }

  _syncScanUI() {
    if (!this.elScanList) return;
    if (this.elScanCloudBadge) {
      this.elScanCloudBadge.textContent = this.scans.getCloudStatusText();
    }
    const list = this.scans.getScansList();
    if (this.elScanCountLabel) this.elScanCountLabel.textContent = String(list.length);
    this.elScanAdjustBox?.classList.toggle('hidden', !this.scans.selectedScanId);

    this.elScanList.innerHTML = '';
    if (list.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'mp-empty-note';
      empty.textContent = 'No scans placed yet — turn on AR Camera to stamp a room wall or upload a .GLB 3D scan!';
      this.elScanList.appendChild(empty);
      return;
    }

    for (const m of list) {
      const row = document.createElement('div');
      row.className = 'mp-player-row';
      const isSel = m.id === this.scans.selectedScanId;
      row.innerHTML = `
        <div class="mp-player-info">
          <span>${m.type === 'glb' ? '📦' : '🖼️'}</span>
          <div class="mp-player-meta">
            <strong>${this._escapeHtml(m.title)}${isSel ? ' (Selected)' : ''}</strong>
            <small>${m.lat.toFixed(5)}, ${m.lon.toFixed(5)} · ${m.syncedToCloud ? '☁️ Cloud' : '💾 Local'}</small>
          </div>
        </div>
        <button class="mp-tp-btn" type="button">${isSel ? '📍 Go' : 'Select'}</button>
      `;
      row.querySelector('.mp-tp-btn').addEventListener('click', () => {
        if (isSel) {
          this._teleportToLocation({ name: m.title, lat: m.lat, lon: m.lon, headingDeg: m.headingDeg, approxHeight: m.height });
        } else {
          this.scans.selectedScanId = m.id;
          this._syncScanUI();
        }
      });
      this.elScanList.appendChild(row);
    }
  }

  _initMultiplayerUI() {
    this.inputPlayerName.value = this.multiplayer.hasCustomName ? this.multiplayer.playerName : '';
    this.inputPlayerName.placeholder = `Default: ${this.multiplayer.playerName} (spawn city)`;

    this.elMpSwatches.innerHTML = '';
    for (const c of PLAYER_COLORS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mp-swatch';
      btn.style.backgroundColor = c.hex;
      btn.title = c.name;
      btn.dataset.color = c.hex;
      btn.addEventListener('click', () => {
        const typedName = this.multiplayer.hasCustomName ? this.inputPlayerName.value : '';
        this.multiplayer.setProfile(typedName, c.hex);
        this._saveAccountSettingsIfSignedIn();
      });
      this.elMpSwatches.appendChild(btn);
    }
    this._syncMultiplayerUI();
  }

  _syncVoiceUI() {
    if (!this.voice) return;
    const vs = this.voice.getHudState();
    if (this.btnVoiceChat) {
      this.btnVoiceChat.classList.toggle('voice-live', vs.enabled);
      this.btnVoiceChat.classList.toggle('voice-speaking', vs.localSpeaking);
      this.btnVoiceChat.title = vs.enabled
        ? 'Proximity Voice Chat ON (Click to Mute)'
        : 'Enable Proximity Voice Chat (Mic)';
    }
    if (this.elVoiceChatIcon) {
      this.elVoiceChatIcon.textContent = vs.connecting ? '⏳' : vs.enabled ? '🎙️' : '🎙️';
    }
    if (this.elVoiceStatusChip) {
      const showChip = vs.enabled || vs.speakingPeers.length > 0;
      this.elVoiceStatusChip.classList.toggle('hidden', !showChip);
      if (showChip) {
        const talking = vs.speakingPeers.length > 0;
        this.elVoiceStatusChip.classList.toggle('speaking', talking || vs.localSpeaking);
        if (talking) {
          this.elVoiceStatusChip.textContent = `🔊 ${vs.speakingPeers.slice(0, 2).join(', ')}`;
        } else if (vs.localSpeaking) {
          this.elVoiceStatusChip.textContent = '🎙️ Talking...';
        } else {
          this.elVoiceStatusChip.textContent =
            vs.connectedCount > 0 ? `🎙️ Voice (${vs.connectedCount} near)` : '🎙️ Voice Live';
        }
      }
    }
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

    if (this.inputPlayerName && document.activeElement !== this.inputPlayerName) {
      this.inputPlayerName.value = this.multiplayer.hasCustomName ? this.multiplayer.playerName : '';
      this.inputPlayerName.placeholder = `Default: ${this.multiplayer.playerName} (spawn city)`;
    }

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
              <strong>${p.speaking ? '🔊 ' : p.voiceEnabled ? '🎙️ ' : ''}${this._escapeHtml(p.name)}</strong>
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
    if (this.drone.isActive()) {
      this.drone.landAndExit(this.player);
    }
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
    if (this.drone.isActive()) {
      this.drone.landAndExit(this.player);
    }
    if (this.vehicles.isControllingPlayer()) {
      this.vehicles.toggleEnterExit(this.player);
      return;
    }
    if (this.interiors?.nearbyShelf) {
      this.openShelfModal(this.interiors.nearbyShelf.house, this.interiors.nearbyShelf.shelf);
      return;
    }
    if (this.interiors?.nearbyBed) {
      this.interiors.setActiveRespawnBed(this.interiors.nearbyBed.house.id);
      return;
    }
    if (this.interiors?.nearbyDoor) {
      this.interiors.toggleNearbyDoor();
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
      const hasBed = Boolean(this.interiors?.getRespawnBedSpot());
      this.elKoSubtitle.textContent = hasBed
        ? `Knocked out by ${killerName} — respawning at your bed...`
        : `Knocked out by ${killerName} — respawning on land next to water in a 3D zone...`;
      this.elKoOverlay.classList.remove('hidden');
    }
  }

  _handleRespawnAtWaterfront(spot) {
    this.elKoOverlay?.classList.add('hidden');
    if (spot?.isBed) {
      this.player.teleport(spot.lat, spot.lon, spot.headingDeg || 0, spot.approxHeight ?? 20, { exactFloor: true });
      this.audio.playTeleport();
      this._showCombatFeedback('🛏️ Respawned at your bed!');
      this._setStatusToast('🛏️ Respawned at your bed inside your house!', false);
      setTimeout(() => {
        if (!this.player.landingState) this._setStatusToast(null);
      }, 3500);
      return;
    }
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
    if (this.drone.isActive()) {
      const m = this.drone.toggleCameraMode();
      if (this.btnFpvCam) this.btnFpvCam.textContent = m === 'fpv' ? '🎥 FPV' : '🎥 3P';
      return;
    }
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
    this._saveAccountSettingsIfSignedIn();
  }

  _handleToggleFly() {
    if (this.vehicles.isDriving() || this.boats.isPiloting()) return;
    const isFly = this.player.toggleFlyMode();
    this.audio.playToggle(isFly);
    if (this.elFlyModeLabel) this.elFlyModeLabel.textContent = isFly ? '🛸' : '🚶';
    this.btnFlyMode?.classList.toggle('active', isFly);
    this._setStatusToast(
      isFly ? '🚀 Fly Jetpack ON — Space to rise, C to descend' : '🚶 Fly Jetpack OFF — Walking mode',
      false
    );
    clearTimeout(this._bpToastTimer);
    this._bpToastTimer = setTimeout(() => {
      if (!this.player.landingState) this._setStatusToast(null);
    }, 2400);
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

      const gpState = this.gamepad.poll(dt, this.input.paused);
      if (!this.elSetupModal.classList.contains('hidden')) {
        this._updateGamepadMonitorUI(gpState);
      }

      const inputState = this.input.pollFrameInput(gpState);
      const inVehicleOrBoat = this.vehicles.isControllingPlayer() || this.boats.isControllingPlayer();
      const inDrone = this.drone.isActive();
      const inBackpack3d = this.backpack3d.isActive();
      this.arCamera.update(dt);
      this.combat.update(dt, inputState, inVehicleOrBoat || inDrone || inBackpack3d || this.arCamera.isActive() || this.graffiti.isActive());
      if (inBackpack3d) {
        this.backpack3d.update(dt, this.player);
        this.drone.updateIdleTrail();
      } else if (inDrone) {
        this.drone.setTrailColor(this.multiplayer?.playerColor || '#38bdf8');
        this.drone.update(dt, inputState, this.player);
      } else if (!inVehicleOrBoat) {
        this.player.update(dt, inputState);
        this.drone.updateIdleTrail();
      } else {
        this.drone.updateIdleTrail();
      }
      this.vehicles.update(dt, inputState, this.player);
      this.boats.update(dt, inputState, this.player);
      this.interiors.update(dt, this.player);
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
      this.overlays.update(this.player);
      this.borders.update();
      this.voice.update(dt, this.player);
      this.multiplayer.update(
        dt,
        this.player,
        this.combat.getNetworkState(),
        this.voice.getVoiceNetworkState(),
        this.drone.getNetworkState()
      );
      this.koth.update(dt, this.player, this.combat.isDead, inDrone);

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

      // Live combat hit-flash, ammo/reload pill (when gun is out), proximity-gated mobile combat row & health bar
      const cHud = this.combat.getHudState();
      const hasGunEquipped = this.combat.weaponIndex > 0;
      const combatUiBlocked = inVehicleOrBoat || inDrone || inBackpack3d || this.arCamera.isActive() || this.graffiti.isActive();
      if (this.elCombatHitFlash) {
        this.elCombatHitFlash.style.opacity = cHud.hitFlash > 0.01 ? String(cHud.hitFlash.toFixed(2)) : '0';
      }
      if (this.elWeaponBar) {
        this.elWeaponBar.classList.toggle('hidden', !hasGunEquipped || combatUiBlocked);
        if (hasGunEquipped && this.btnWeaponAmmo && cHud.weapon) {
          this.btnWeaponAmmo.textContent = `${cHud.weapon.icon} ${cHud.weapon.name} · ${cHud.ammoText} (R)`;
        }
      }
      if (this.input?.elMobileCombatRow) {
        this.input.elMobileCombatRow.classList.toggle('hidden', !(hasGunEquipped || cHud.showWeapons) || combatUiBlocked);
      }
      if (this.elCombatHud) {
        this.elCombatHud.classList.toggle('hidden', !cHud.showBar || combatUiBlocked);
        this.elCombatHpVal.textContent = String(cHud.hp);
        this.elCombatHpFill.style.width = `${Math.max(0, Math.min(100, cHud.hp))}%`;
        this.elCombatHpFill.classList.toggle('low', cHud.hp <= 35);
      }

      // Live Betaflight FPV Drone OSD (Aviohorizon removed!)
      if (inDrone) {
        const dtel = this.drone.getTelemetry();
        if (this.elFpvSpeedVal) this.elFpvSpeedVal.textContent = String(dtel.speedKmh);
        if (this.elFpvAltVal) this.elFpvAltVal.textContent = String(dtel.altRelM);
        if (this.elFpvThrVal) this.elFpvThrVal.textContent = `${dtel.throttlePct}%`;
        if (this.elFpvBatVal) this.elFpvBatVal.textContent = `${dtel.batteryV}V`;
        if (this.elFpvRssiTag) this.elFpvRssiTag.textContent = `RSSI ${dtel.rssiDbm} dBm`;
        if (this.elFpvHomeTag) this.elFpvHomeTag.textContent = `HOME ${dtel.homeDistM} m`;
        if (this.elFpvGamepadTag) {
          this.elFpvGamepadTag.textContent = dtel.gamepadConnected
            ? `🎮 ${dtel.gamepadName.slice(0, 18)}`
            : (this.input.shouldShowTouchUI() ? '📱 Dual Stick' : '⌨️ KB / Mouse');
        }
        if (this.elFpvStickDotL) {
          const lx = dtel.sticks.yaw * 16;
          const ly = (1 - dtel.sticks.throttle * 2) * 16;
          this.elFpvStickDotL.style.transform = `translate3d(${lx.toFixed(1)}px, ${ly.toFixed(1)}px, 0)`;
        }
        if (this.elFpvStickDotR) {
          const rx = dtel.sticks.roll * 16;
          const ry = -dtel.sticks.pitch * 16;
          this.elFpvStickDotR.style.transform = `translate3d(${rx.toFixed(1)}px, ${ry.toFixed(1)}px, 0)`;
        }
      }
      if (this.arCamera.isActive() && this.elArGpsBadge) {
        const at = this.arCamera.getTelemetry();
        this.elArGpsBadge.textContent = at.gpsAccuracyM
          ? `GPS ±${at.gpsAccuracyM} m${at.hasCompass ? ' · Compass' : ''}`
          : at.hasCompass ? 'Compass Active' : 'Drag to Align';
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
        this._syncVoiceUI();
        if (this.infoExpanded) {
          if (this.elPlayerHeight) this.elPlayerHeight.textContent = t.heightText;
          this.elSpeed.textContent = t.speedText;
          this.elSteps.textContent = t.steps.toLocaleString();
          this.elElevation.textContent = `${t.elevationM.toLocaleString()} m`;
          this.elWeather.textContent = this.weather.getSummary();
        }

        // Update King of the Hill (KOTH) event banner & Sheckles counter
        // Show KOTH HUD ONLY when 2+ players are online AND within 2 km of the active/ended event!
        if (this.elKothHud) {
          const ks = this.koth.getHudState(this.player);
          if (this.elShecklesVal) this.elShecklesVal.textContent = String(ks.sheckles);

          const hasActiveNearEvent =
            ks.onlineCount >= 2 &&
            ks.distMeters <= 2000 &&
            (ks.status === 'active' || (ks.status === 'ended' && ks.endedAgeSec <= 12));

          const hideKoth =
            inDrone ||
            this.arCamera.isActive() ||
            this.graffiti.isActive() ||
            this.world.mode === 'demo' ||
            !hasActiveNearEvent;

          this.elKothHud.classList.toggle('hidden', hideKoth);
          if (!hideKoth) {
            this.elKothTimer.textContent = ks.timeLeftText;
            this.elKothHud.classList.remove('koth-waiting', 'koth-holding', 'koth-contested', 'koth-enemy', 'koth-ended');

            const fmtSec = (s) => {
              const tot = Math.floor(s || 0);
              return `${Math.floor(tot / 60)}:${String(tot % 60).padStart(2, '0')}`;
            };

            if (ks.status === 'active' && ks.hill) {
              if (ks.isContested) {
                this.elKothHud.classList.add('koth-contested');
                this.elKothBadge.textContent = '⚔️ CONTESTED';
              } else if (ks.localInside) {
                this.elKothHud.classList.add('koth-holding');
                this.elKothBadge.textContent = '👑 HOLDING';
              } else if (ks.holderName) {
                this.elKothHud.classList.add('koth-enemy');
                this.elKothBadge.textContent = '🔥 CAPTURED';
              } else {
                this.elKothBadge.textContent = '👑 KOTH LIVE';
              }
              this.elKothTitle.textContent = `${ks.hill.name} (${ks.distText})`;
              const leaderTxt = ks.leader
                ? `Leader: ${ks.leader.name} (${fmtSec(ks.leader.holdSec)})`
                : 'Unclaimed — stand inside the 10 m zone at 180 cm to capture!';
              this.elKothMeta.textContent = ks.localInZoneTooBig
                ? `Shrink to 180 cm (human scale) to capture! · ${leaderTxt}`
                : ks.isContested
                  ? `Zone contested! · ${leaderTxt}`
                  : ks.holderName
                    ? `Held by ${ks.holderName} · ${leaderTxt}`
                    : leaderTxt;
            } else if (ks.status === 'ended') {
              this.elKothHud.classList.add('koth-ended');
              this.elKothBadge.textContent = ks.winner?.reason === 'CLINCH' ? '🏆 CLINCHED!' : '🏆 KOTH OVER';
              this.elKothTitle.textContent = ks.winner?.id
                ? `Winner: ${ks.winner.name} (+1 🪙)`
                : 'No Winner This Round';
              this.elKothMeta.textContent = ks.winner?.id
                ? `Held ${fmtSec(ks.winner.holdSec)} · Match finished`
                : 'Match finished';
            }
          }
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
        } else if (this.interiors.nearbyShelf) {
          const isTouch = this.input.shouldShowTouchUI();
          const cnt = (this.interiors.nearbyShelf.shelf.items || []).length;
          if (this.elVehiclePromptIcon) this.elVehiclePromptIcon.textContent = '🗄️';
          this.elVehiclePromptText.textContent = isTouch
            ? `Tap to Open Storage Shelf (${cnt})`
            : `Press E to Open Storage Shelf (${cnt})`;
          this.btnVehiclePrompt.classList.remove('hidden');
        } else if (this.interiors.nearbyBed) {
          const isTouch = this.input.shouldShowTouchUI();
          if (this.elVehiclePromptIcon) this.elVehiclePromptIcon.textContent = '🛏️';
          this.elVehiclePromptText.textContent = isTouch
            ? 'Tap to Set Respawn Bed'
            : 'Press E to Set Respawn Bed';
          this.btnVehiclePrompt.classList.remove('hidden');
        } else if (this.interiors.nearbyDoor) {
          const isTouch = this.input.shouldShowTouchUI();
          const verb = this.interiors.nearbyDoor.house.isOpen ? 'Close' : 'Open';
          if (this.elVehiclePromptIcon) this.elVehiclePromptIcon.textContent = '🚪';
          this.elVehiclePromptText.textContent = isTouch
            ? `Tap to ${verb} Door`
            : `Press E to ${verb} Door`;
          this.btnVehiclePrompt.classList.remove('hidden');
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
            this.scans.maybeFetchCloudScansNear(t.latDeg, t.lonDeg);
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
