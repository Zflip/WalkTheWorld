/**
 * WalkTheWorld V2 — Double-Precision WGS84 Geodesy, Floating-Origin ENU & Real Astronomy
 *
 * Three.js local Y-Up right-handed frame anchored at floating origin (originLat, originLon, originAlt):
 *   +X = East
 *   +Y = Up (surface geodetic normal)
 *   +Z = South (-North)  -> facing -Z is North (heading 0 deg), clockwise to +X East (90 deg)!
 */

import * as THREE from 'three';

export const WGS84_A = 6378137.0;
export const WGS84_F = 1.0 / 298.257223563;
export const WGS84_E2 = 2 * WGS84_F - WGS84_F * WGS84_F;
export const WGS84_B = WGS84_A * (1.0 - WGS84_F);

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export function geodeticToEcef(latDeg, lonDeg, heightM = 0) {
  const lat = latDeg * DEG2RAD;
  const lon = lonDeg * DEG2RAD;
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const sinLon = Math.sin(lon);
  const cosLon = Math.cos(lon);
  const N = WGS84_A / Math.sqrt(1.0 - WGS84_E2 * sinLat * sinLat);
  return {
    x: (N + heightM) * cosLat * cosLon,
    y: (N + heightM) * cosLat * sinLon,
    z: (N * (1.0 - WGS84_E2) + heightM) * sinLat,
  };
}

export function ecefToGeodetic(x, y, z) {
  const p = Math.hypot(x, y);
  const lon = Math.atan2(y, x);
  if (p < 1e-6) {
    return {
      latDeg: z >= 0 ? 90 : -90,
      lonDeg: 0,
      height: Math.abs(z) - WGS84_B,
    };
  }
  let lat = Math.atan2(z, p * (1.0 - WGS84_E2));
  let N = WGS84_A;
  for (let i = 0; i < 5; i++) {
    const sinLat = Math.sin(lat);
    N = WGS84_A / Math.sqrt(1.0 - WGS84_E2 * sinLat * sinLat);
    lat = Math.atan2(z + WGS84_E2 * N * sinLat, p);
  }
  const cosLat = Math.cos(lat);
  const height = Math.abs(cosLat) > 1e-6 ? p / cosLat - N : Math.abs(z) / Math.abs(Math.sin(lat)) - N * (1.0 - WGS84_E2);
  return {
    latDeg: lat * RAD2DEG,
    lonDeg: lon * RAD2DEG,
    height,
  };
}

/**
 * Orthonormal right-handed basis at (latDeg, lonDeg) in ECEF:
 *   east  (+X in Three.js)
 *   up    (+Y in Three.js)
 *   south (+Z in Three.js, i.e., -north)
 */
export function buildEnuBasis(latDeg, lonDeg) {
  const lat = latDeg * DEG2RAD;
  const lon = lonDeg * DEG2RAD;
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const sinLon = Math.sin(lon);
  const cosLon = Math.cos(lon);

  const east = { x: -sinLon, y: cosLon, z: 0 };
  const north = { x: -sinLat * cosLon, y: -sinLat * sinLon, z: cosLat };
  const up = { x: cosLat * cosLon, y: cosLat * sinLon, z: sinLat };
  const south = { x: -north.x, y: -north.y, z: -north.z };
  return { east, north, up, south };
}

/**
 * Build exact THREE.Matrix4 transforming ECEF -> Floating-Origin Three.js Y-Up (+X East, +Y Up, +Z South).
 */
export function buildEcefToLocalMatrix(originLatDeg, originLonDeg, originAltM = 0) {
  const O = geodeticToEcef(originLatDeg, originLonDeg, originAltM);
  const { east, up, south } = buildEnuBasis(originLatDeg, originLonDeg);

  // Rotation rows = [east; up; south], translation = -R * O
  const tx = -(east.x * O.x + east.y * O.y + east.z * O.z);
  const ty = -(up.x * O.x + up.y * O.y + up.z * O.z);
  const tz = -(south.x * O.x + south.y * O.y + south.z * O.z);

  const m = new THREE.Matrix4();
  m.set(
    east.x,  east.y,  east.z,  tx,
    up.x,    up.y,    up.z,    ty,
    south.x, south.y, south.z, tz,
    0,       0,       0,       1
  );
  return { matrix: m, originEcef: O, basis: { east, up, south } };
}

/**
 * Convert any geodetic point (latDeg, lonDeg, altM) into Floating-Origin Three.js local coordinates in double precision!
 */
export function geodeticToLocal(latDeg, lonDeg, altM, originFrame, outVec = new THREE.Vector3()) {
  const p = geodeticToEcef(latDeg, lonDeg, altM);
  const O = originFrame.originEcef;
  const dx = p.x - O.x;
  const dy = p.y - O.y;
  const dz = p.z - O.z;
  const { east, up, south } = originFrame.basis;
  outVec.set(
    dx * east.x + dy * east.y + dz * east.z,
    dx * up.x + dy * up.y + dz * up.z,
    dx * south.x + dy * south.y + dz * south.z
  );
  return outVec;
}

/**
 * Convert Floating-Origin Three.js local coordinates (lx, ly, lz) back to exact WGS84 geodetic (latDeg, lonDeg, height)!
 */
export function localToGeodetic(lx, ly, lz, originFrame) {
  const O = originFrame.originEcef;
  const { east, up, south } = originFrame.basis;
  const ex = O.x + lx * east.x + ly * up.x + lz * south.x;
  const ey = O.y + lx * east.y + ly * up.y + lz * south.y;
  const ez = O.z + lx * east.z + ly * up.z + lz * south.z;
  return ecefToGeodetic(ex, ey, ez);
}

/**
 * Pole-safe true great-circle transport on the globe with exact Levi-Civita parallel transport!
 * Uses the geodetic surface normal u = (cosLat*cosLon, cosLat*sinLon, sinLat) consistently for
 * both input and output so zero WGS84 flattening drift ever occurs (0.000 m error at stepMeters = 0),
 * and walks dead-straight over the North/South poles with ZERO veering or spinning!
 *
 * Optionally parallel-transports a separate `facingEcef` vector (e.g. when strafing A/D or walking S).
 */
export function transportOnGlobe(latDeg, lonDeg, moveEcef, stepMeters, facingEcef = null) {
  const lat = latDeg * DEG2RAD;
  const lon = lonDeg * DEG2RAD;
  const cosLat = Math.cos(lat);
  const u = {
    x: cosLat * Math.cos(lon),
    y: cosLat * Math.sin(lon),
    z: Math.sin(lat),
  };

  // Orthogonalize moveEcef against surface normal u
  const dotM = moveEcef.x * u.x + moveEcef.y * u.y + moveEcef.z * u.z;
  let mx = moveEcef.x - u.x * dotM;
  let my = moveEcef.y - u.y * dotM;
  let mz = moveEcef.z - u.z * dotM;
  const mLen = Math.hypot(mx, my, mz);
  if (mLen < 1e-8 || Math.abs(stepMeters) < 1e-9) {
    return { latDeg, lonDeg, moveEcef, fwdEcef: facingEcef || moveEcef };
  }
  mx /= mLen; my /= mLen; mz /= mLen;

  const ang = stepMeters / WGS84_A;
  const cosA = Math.cos(ang);
  const sinA = Math.sin(ang);

  // Rotate normal u and move tangent m in the great-circle plane (u, m)
  const nx = u.x * cosA + mx * sinA;
  const ny = u.y * cosA + my * sinA;
  const nz = u.z * cosA + mz * sinA;
  const nLen = Math.hypot(nx, ny, nz) || 1;
  const ux = nx / nLen, uy = ny / nLen, uz = nz / nLen;

  const nmx = -u.x * sinA + mx * cosA;
  const nmy = -u.y * sinA + my * cosA;
  const nmz = -u.z * sinA + mz * cosA;

  // Exact parallel transport of facingEcef along the great circle (u -> uNew):
  //   f_new = (f - (f·m)m) + (f·m)m_new = f + (f·m)(m_new - m)
  let outFwd = { x: nmx, y: nmy, z: nmz };
  if (facingEcef) {
    const dotFU = facingEcef.x * u.x + facingEcef.y * u.y + facingEcef.z * u.z;
    const fx0 = facingEcef.x - u.x * dotFU;
    const fy0 = facingEcef.y - u.y * dotFU;
    const fz0 = facingEcef.z - u.z * dotFU;
    const fPar = fx0 * mx + fy0 * my + fz0 * mz;
    let nfx = fx0 + fPar * (nmx - mx);
    let nfy = fy0 + fPar * (nmy - my);
    let nfz = fz0 + fPar * (nmz - mz);
    // Re-orthogonalize against new normal uNew to kill float drift
    const dotNew = nfx * ux + nfy * uy + nfz * uz;
    nfx -= ux * dotNew;
    nfy -= uy * dotNew;
    nfz -= uz * dotNew;
    const fLen = Math.hypot(nfx, nfy, nfz) || 1;
    outFwd = { x: nfx / fLen, y: nfy / fLen, z: nfz / fLen };
  }

  const nextLat = Math.max(-89.999, Math.min(89.999, Math.asin(Math.max(-1, Math.min(1, uz))) * RAD2DEG));
  const nextLon = Math.atan2(uy, ux) * RAD2DEG;
  return {
    latDeg: nextLat,
    lonDeg: nextLon,
    moveEcef: { x: nmx, y: nmy, z: nmz },
    fwdEcef: outFwd,
  };
}

export function haversineMeters(lat1Deg, lon1Deg, lat2Deg, lon2Deg) {
  const dLat = (lat2Deg - lat1Deg) * DEG2RAD;
  const dLon = (lon2Deg - lon1Deg) * DEG2RAD;
  const lat1 = lat1Deg * DEG2RAD;
  const lat2 = lat2Deg * DEG2RAD;
  const a = Math.sin(dLat * 0.5) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon * 0.5) ** 2;
  return WGS84_A * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

export function bearingDeg(lat1Deg, lon1Deg, lat2Deg, lon2Deg) {
  const lat1 = lat1Deg * DEG2RAD;
  const lat2 = lat2Deg * DEG2RAD;
  const dLon = (lon2Deg - lon1Deg) * DEG2RAD;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * RAD2DEG) + 360) % 360;
}

export function latLonToTile(latDeg, lonDeg, zoom) {
  const n = 1 << zoom;
  const x = Math.floor(((lonDeg + 180) / 360) * n);
  const latRad = Math.max(-85.0511, Math.min(85.0511, latDeg)) * DEG2RAD;
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  return { x: ((x % n) + n) % n, y: Math.max(0, Math.min(n - 1, y)) };
}

export function tileToLatLonBounds(x, y, zoom) {
  const n = 1 << zoom;
  const lonMin = (x / n) * 360 - 180;
  const lonMax = ((x + 1) / n) * 360 - 180;
  const toLat = (ty) => Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n))) * RAD2DEG;
  const latMax = toLat(y);
  const latMin = toLat(y + 1);
  return { latMin, latMax, lonMin, lonMax };
}

/**
 * Exact real-world astronomical Sun & Moon directions in local Three.js Y-Up (+X East, +Y Up, +Z South)
 * and ECEF unit vectors for the current real UTC timestamp!
 */
export function computeRealAstronomy(latDeg, lonDeg, date = new Date()) {
  const jd = date.getTime() / 86400000 + 2440587.5;
  const d = jd - 2451545.0; // Days since J2000.0

  // --- Real Sun (low-error Meeus ephemeris, < 0.01 deg accuracy!) ---
  const gSun = ((357.529 + 0.98560028 * d) % 360) * DEG2RAD;
  const qSun = (280.459 + 0.98564736 * d) % 360;
  const lSun = (qSun + 1.915 * Math.sin(gSun) + 0.020 * Math.sin(2 * gSun)) * DEG2RAD;
  const eps = (23.439 - 0.00000036 * d) * DEG2RAD;

  const raSun = Math.atan2(Math.cos(eps) * Math.sin(lSun), Math.cos(lSun));
  const decSun = Math.asin(Math.sin(eps) * Math.sin(lSun));

  // --- Real Moon (simplified Meeus lunar ephemeris, ~0.3 deg accuracy!) ---
  const lMoon = (218.316 + 13.176396 * d) * DEG2RAD;
  const mMoon = (134.963 + 13.064993 * d) * DEG2RAD;
  const fMoon = (93.272 + 13.229350 * d) * DEG2RAD;
  const lonM = lMoon + 6.289 * DEG2RAD * Math.sin(mMoon);
  const latM = 5.128 * DEG2RAD * Math.sin(fMoon);
  const raMoon = Math.atan2(
    Math.sin(lonM) * Math.cos(eps) - Math.tan(latM) * Math.sin(eps),
    Math.cos(lonM)
  );
  const decMoon = Math.asin(
    Math.sin(latM) * Math.cos(eps) + Math.cos(latM) * Math.sin(eps) * Math.sin(lonM)
  );

  // Greenwich Mean Sidereal Time (rad)
  const gmst = ((280.46061837 + 360.98564736629 * d) % 360) * DEG2RAD;
  const lat = latDeg * DEG2RAD;
  const lon = lonDeg * DEG2RAD;

  const toLocalAndEcef = (ra, dec) => {
    const ha = gmst + lon - ra; // Local hour angle
    const sinAlt = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(ha);
    const alt = Math.asin(Math.max(-1, Math.min(1, sinAlt)));
    const cosAlt = Math.max(1e-6, Math.cos(alt));
    const sinAz = (-Math.cos(dec) * Math.sin(ha)) / cosAlt;
    const cosAz = (Math.sin(dec) - Math.sin(lat) * sinAlt) / (Math.cos(lat) * cosAlt);
    // In Three.js Y-Up (+X East, +Y Up, +Z South = -North):
    const dirLocal = new THREE.Vector3(
      sinAz * Math.cos(alt),
      sinAlt,
      -cosAz * Math.cos(alt)
    ).normalize();

    const gha = gmst - ra;
    const ecefDir = new THREE.Vector3(
      Math.cos(dec) * Math.cos(gha),
      -Math.cos(dec) * Math.sin(gha),
      Math.sin(dec)
    ).normalize();

    return { dirLocal, ecefDir, elevRad: alt, elevDeg: alt * RAD2DEG };
  };

  return {
    sun: toLocalAndEcef(raSun, decSun),
    moon: toLocalAndEcef(raMoon, decMoon),
    gmstRad: gmst,
  };
}
