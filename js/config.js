/**
 * WalkTheWorld — Configuration, Human Biomechanics (180 cm), & World Presets
 */

export const HUMAN = {
  TOTAL_HEIGHT: 1.80,       // 180 cm person (sole to top of head)
  EYE_HEIGHT: 1.68,         // 168 cm realistic eye level for a 180 cm person
  CROUCH_EYE_HEIGHT: 1.05,  // 105 cm crouching eye level
  CROUCH_TOTAL_HEIGHT: 1.18,
  SHOULDER_WIDTH: 0.46,     // 46 cm shoulder width
  STRIDE_LENGTH: 0.78,      // 78 cm natural stride length for 180 cm tall walker
  WALK_SPEED: 10 / 3.6,     // 2.78 m/s (10 km/h) default walking speed
  SPRINT_SPEED: 20 / 3.6,   // 5.56 m/s (20 km/h) run/sprint speed
  CROUCH_SPEED: 0.85,       // 0.85 m/s (~3.1 km/h) crouch walk
  FLY_SPEED: 14.0,          // 14 m/s drone/fly mode
  FLY_SPRINT_SPEED: 38.0,   // 38 m/s fast drone mode
  JUMP_VELOCITY: 4.6,       // ~1.08 m athletic jump apex (clears ledges up to ~1.2 m)
  GRAVITY: 9.81,            // m/s²
  MAX_STEP_UP: 0.60,        // 1/3 of 180 cm player height — walk up <= 60 cm, jump/vault taller
  VAULT_MIN_HEIGHT: 1.12,   // Ledges taller than default jump auto-trigger smooth ledge vault
  VAULT_MAX_HEIGHT: 3.05,   // Max reachable ledge height (~1.7× player height)
  BODY_RADIUS: 0.36,        // Forward wall-bump shoulder clearance (meters at 180 cm)
  HEAD_BOB_AMP_Y: 0.032,    // 3.2 cm vertical stride bob
  HEAD_BOB_AMP_X: 0.012,    // 1.2 cm subtle lateral sway
  THIRD_PERSON_DIST: 3.9,   // Camera distance behind 180 cm human model (full head-to-boots framing)
  THIRD_PERSON_LIFT: 0.12,  // Slight lift above eye height in 3rd-person
};

export const SIZE_LIMITS = {
  MIN_HEIGHT_M: 1.8,        // 180 cm (1×)
  MAX_HEIGHT_M: 1500000,    // 1,500 km (~833,333× planetary giant)
};

export const SIZE_PRESETS = [
  { label: '180 cm', heightM: 1.8, desc: 'Human' },
  { label: '18 m', heightM: 18, desc: 'House' },
  { label: '180 m', heightM: 180, desc: 'Tower' },
  { label: '1.8 km', heightM: 1800, desc: 'City' },
  { label: '18 km', heightM: 18000, desc: 'Region' },
  { label: '180 km', heightM: 180000, desc: 'Continent' },
  { label: '1,500 km', heightM: 1500000, desc: 'Planet' },
];

export function formatLength(meters) {
  if (meters < 10) {
    return `${Math.round(meters * 100)} cm`;
  }
  if (meters < 1000) {
    return `${meters < 100 ? meters.toFixed(1) : Math.round(meters)} m`;
  }
  const km = meters / 1000;
  if (km < 10) return `${km.toFixed(2)} km`;
  if (km < 100) return `${km.toFixed(1)} km`;
  return `${Math.round(km).toLocaleString()} km`;
}

export function formatSpeedKmh(kmh) {
  if (kmh < 100) return `${kmh.toFixed(1)} km/h`;
  if (kmh < 10000) return `${Math.round(kmh).toLocaleString()} km/h`;
  if (kmh < 1_000_000) return `${(kmh / 1000).toFixed(1)}k km/h`;
  return `${(kmh / 1_000_000).toFixed(2)}M km/h`;
}

export const DEFAULT_CESIUM_ION_TOKEN =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJub25jZSI6IkNwUHo4MzdKc1NFdmRnX3MiLCJqdGkiOiJiMzFiZTNiNC0yNmUzLTQwNWItOTc2Ni05NGVmNjY4NjNmMTMiLCJpZCI6NTc0MDU0LCJzdWIiOiJ6ZmxpcCIsImlzcyI6Imh0dHBzOi8vYXBpLmNlc2l1bS5jb20iLCJhdWQiOiJXYWxrVGhlV29ybGQiLCJpYXQiOjE3OTgwNjUzNzZ9.MuCnxINkzjsPyXBKzuqPfMvRVvY4yfCaz_Es6trAdpM';

// Optional free-tier Supabase backend for persistent worldwide 3D scans & photoscans
export const DEFAULT_SUPABASE_URL = '';
export const DEFAULT_SUPABASE_ANON_KEY = '';

// Optional Google OAuth 2.0 Web Client ID for 1-click "Sign in with Google"
export const DEFAULT_GOOGLE_CLIENT_ID = '';

export const STORAGE_KEYS = {
  GOOGLE_API_KEY: 'walktheworld_google_api_key',
  CESIUM_ION_TOKEN: 'walktheworld_cesium_ion_token',
  LAST_MODE: 'walktheworld_last_mode',
  LAST_PLACE: 'walktheworld_last_place',
  FOV: 'walktheworld_fov_deg',
  LOOK_SENSITIVITY: 'walktheworld_look_sensitivity',
  COUNTRY_BORDERS: 'walktheworld_country_borders',
  CLOUD_TRANSPARENCY: 'walktheworld_cloud_transparency_pct',
  CLOUD_PRECIP_COLORS: 'walktheworld_cloud_precip_colors',
  GRAY_ZONES: 'walktheworld_gray_zones',
  AUDIO_MUTED: 'walktheworld_audio_muted',
  SUPABASE_URL: 'walktheworld_supabase_url',
  SUPABASE_ANON_KEY: 'walktheworld_supabase_anon_key',
  SHECKLES: 'walktheworld_sheckles',
  GAMEPAD_CAL: 'walktheworld_gamepad_cal',
  GOOGLE_CLIENT_ID: 'walktheworld_google_client_id',
  GOOGLE_USER: 'walktheworld_google_user',
  HOUSES: 'walktheworld_houses',
};

export const DEMO_ORIGIN = {
  name: '180 cm Calibration Plaza',
  subtitle: '1:1 Metric Demo World (No API Key)',
  lat: 56.9496,
  lon: 24.1052,
  headingDeg: 0,
  approxHeight: 0,
};

/**
 * Curated street-level landmarks with great Google Photorealistic 3D Tiles coverage.
 */
export const PRESET_LOCATIONS = [
  {
    name: 'Times Square, NYC',
    subtitle: 'Broadway & 45th St, USA',
    lat: 40.7580,
    lon: -73.9855,
    headingDeg: 18,
    approxHeight: 15,
  },
  {
    name: 'Eiffel Tower Plaza',
    subtitle: 'Champ de Mars, Paris',
    lat: 48.8569,
    lon: 2.2966,
    headingDeg: 315,
    approxHeight: 35,
  },
  {
    name: 'Shibuya Crossing',
    subtitle: 'Tokyo, Japan',
    lat: 35.6595,
    lon: 139.7004,
    headingDeg: 40,
    approxHeight: 20,
  },
  {
    name: 'Colosseum Piazza',
    subtitle: 'Rome, Italy',
    lat: 41.8902,
    lon: 12.4906,
    headingDeg: 90,
    approxHeight: 25,
  },
  {
    name: 'Trafalgar Square',
    subtitle: 'London, UK',
    lat: 51.5080,
    lon: -0.1281,
    headingDeg: 180,
    approxHeight: 15,
  },
  {
    name: 'Riga Dome Square',
    subtitle: 'Old Town, Riga, Latvia',
    lat: 56.9490,
    lon: 24.1046,
    headingDeg: 45,
    approxHeight: 8,
  },
  {
    name: 'Sagrada Família',
    subtitle: 'Barcelona, Spain',
    lat: 41.4029,
    lon: 2.1744,
    headingDeg: 10,
    approxHeight: 35,
  },
  {
    name: 'Sydney Opera Forecourt',
    subtitle: 'Sydney Harbour, Australia',
    lat: -33.8580,
    lon: 151.2148,
    headingDeg: 15,
    approxHeight: 8,
  },
  {
    name: 'Golden Gate Vista',
    subtitle: 'San Francisco, USA',
    lat: 37.8078,
    lon: -122.4750,
    headingDeg: 345,
    approxHeight: 45,
  },
  {
    name: 'Venice Piazza San Marco',
    subtitle: 'Venice, Italy',
    lat: 45.4342,
    lon: 12.3385,
    headingDeg: 85,
    approxHeight: 3,
  },
];
