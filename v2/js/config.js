/**
 * WalkTheWorld V2 — Configuration, Biomechanics & World Constants
 * Built for the Three.js + 3d-tiles-renderer + Rapier WASM + OpenFreeMap Vector Engine.
 */

export const HUMAN = {
  TOTAL_HEIGHT: 1.80,
  EYE_HEIGHT: 1.66,
  CROUCH_EYE_HEIGHT: 1.04,
  CROUCH_TOTAL_HEIGHT: 1.18,
  STRIDE_LENGTH: 0.78,
  WALK_SPEED: 10 / 3.6,     // 10 km/h
  SPRINT_SPEED: 20 / 3.6,   // 20 km/h
  CROUCH_SPEED: 1.15,       // ~4.1 km/h
  SWIM_SPEED: 2.35,         // ~8.5 km/h
  SWIM_SPRINT_SPEED: 4.1,   // ~14.8 km/h
  FLY_SPEED: 16.0,
  FLY_SPRINT_SPEED: 48.0,
  JUMP_VELOCITY: 4.8,
  GRAVITY: 9.81,
  MAX_STEP_UP: 0.60,        // 1/3 of 180 cm -> walk up <= 60 cm, jump/vault taller
  VAULT_MIN_HEIGHT: 1.12,
  VAULT_MAX_HEIGHT: 3.05,
  BODY_RADIUS: 0.34,
  THIRD_PERSON_DIST: 3.85,
  THIRD_PERSON_LIFT: 0.22,
};

export const SIZE_LIMITS = {
  MIN_HEIGHT_M: 1.8,        // 180 cm (1x)
  MAX_HEIGHT_M: 1500000,    // 1,500 km planetary giant
};

export const DEFAULT_CESIUM_ION_TOKEN =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJub25jZSI6IkNwUHo4MzdKc1NFdmRnX3MiLCJqdGkiOiJiMzFiZTNiNC0yNmUzLTQwNWItOTc2Ni05NGVmNjY4NjNmMTMiLCJpZCI6NTc0MDU0LCJzdWIiOiJ6ZmxpcCIsImlzcyI6Imh0dHBzOi8vYXBpLmNlc2l1bS5jb20iLCJhdWQiOiJXYWxrVGhlV29ybGQiLCJpYXQiOjE3OTgwNjUzNzZ9.MuCnxINkzjsPyXBKzuqPfMvRVvY4yfCaz_Es6trAdpM';

export const GOOGLE_3D_TILES_ASSET_ID = 2275207;

export const PLAYER_COLORS = [
  { name: 'Ocean', hex: '#2563eb' },
  { name: 'Crimson', hex: '#dc2626' },
  { name: 'Emerald', hex: '#059669' },
  { name: 'Amber', hex: '#d97706' },
  { name: 'Violet', hex: '#7c3aed' },
  { name: 'Teal', hex: '#0891b2' },
];

export const STORAGE_KEYS = {
  FOV: 'wtw_v2_fov_deg',
  LOOK_SENSITIVITY: 'wtw_v2_look_sens',
  CLOUD_TRANSPARENCY: 'wtw_v2_cloud_trans_pct',
  CLOUD_PRECIP_COLORS: 'wtw_v2_cloud_precip_colors',
  COUNTRY_BORDERS: 'wtw_v2_country_borders',
  QUALITY: 'wtw_v2_quality',
  AUDIO_MUTED: 'wtw_v2_audio_muted',
  SHECKLES: 'wtw_v2_sheckles',
  QUESTS_DONE: 'wtw_v2_quests_done',
  GAMEPAD_CAL: 'wtw_v2_gamepad_cal',
  HOUSES: 'wtw_v2_houses',
  BED_SPAWN: 'wtw_v2_bed_spawn',
  SHELF_ITEMS: 'wtw_v2_shelf_items',
  GOOGLE_CLIENT_ID: 'walktheworld_google_client_id',
  GOOGLE_USER: 'walktheworld_google_user',
  ACCOUNT_SETTINGS_PREFIX: 'wtw_v2_acct_settings_',
  MP_NAME: 'wtw_mp_name',
  MP_NAME_CUSTOM: 'wtw_mp_name_custom',
  MP_COLOR: 'wtw_mp_color',
};

export const PRESET_LOCATIONS = [
  { name: 'Embarcadero, San Francisco', subtitle: 'Waterfront, cafes & 3D skyline', lat: 37.7955, lon: -122.3937, headingDeg: 225 },
  { name: 'Golden Gate Park, SF', subtitle: 'Forest, lakes & pathways', lat: 37.7694, lon: -122.4862, headingDeg: 90 },
  { name: 'Riga Old Town, Latvia', subtitle: 'Daugava River, parks & cafes', lat: 56.9496, lon: 24.1052, headingDeg: 240 },
  { name: 'Kaprun, Austria', subtitle: 'Alpine river, forest & snow peaks', lat: 47.2725, lon: 12.7592, headingDeg: 180 },
  { name: 'Eiffel Tower, Paris', subtitle: 'Seine River & Champ de Mars', lat: 48.8584, lon: 2.2945, headingDeg: 315 },
  { name: 'Times Square, NYC', subtitle: 'Midtown Manhattan 3D canyons', lat: 40.7580, lon: -73.9855, headingDeg: 25 },
  { name: 'Venice Grand Canal, Italy', subtitle: 'Pixel-exact narrow canals & bridges', lat: 45.4371, lon: 12.3326, headingDeg: 180 },
  { name: 'Shibuya Crossing, Tokyo', subtitle: 'Dense cafes, shops & towers', lat: 35.6595, lon: 139.7004, headingDeg: 40 },
];

export function formatLength(meters) {
  if (!Number.isFinite(meters)) return '0 m';
  if (meters < 10) return `${Math.round(meters * 100)} cm`;
  if (meters < 1000) return `${meters < 100 ? meters.toFixed(1) : Math.round(meters)} m`;
  const km = meters / 1000;
  if (km < 10) return `${km.toFixed(2)} km`;
  if (km < 100) return `${km.toFixed(1)} km`;
  return `${Math.round(km).toLocaleString()} km`;
}

export function formatSpeedKmh(kmh) {
  if (!Number.isFinite(kmh)) return '0.0 km/h';
  if (kmh < 100) return `${kmh.toFixed(1)} km/h`;
  if (kmh < 10000) return `${Math.round(kmh).toLocaleString()} km/h`;
  if (kmh < 1_000_000) return `${(kmh / 1000).toFixed(1)}k km/h`;
  return `${(kmh / 1_000_000).toFixed(2)}M km/h`;
}
