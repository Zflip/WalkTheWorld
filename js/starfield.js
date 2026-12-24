/**
 * WalkTheWorld — Astronomically Accurate J2000 Real-World Starfield SkyBox
 *
 * Plots all 4,086 real naked-eye Hipparcos stars (mag <= 5.8) from stars-data.js
 * at their EXACT J2000 Right Ascension & Declination, with physically accurate
 * B-V spectral colors, razor-sharp pinpoint optical sizes (no giant blobs!),
 * plus the true J2000 Milky Way galactic plane & dust rift!
 *
 * CesiumJS's SkyBox automatically rotates by czm_temeToPseudoFixed (Earth's real
 * sidereal rotation), so Polaris sits at the exact North Celestial Pole and every
 * real constellation (Orion, Big Dipper, Cassiopeia, Scorpius, Southern Cross,
 * Pleiades, Sirius, etc.) appears in its true real-world spot for your location
 * and live UTC time.
 */

import { REAL_STARS } from './stars-data.js?v=40';

const Cesium = window.Cesium;

// Exact J2000 Galactic Coordinate basis vectors in Equatorial ICRF (+X=RA0, +Y=RA90, +Z=NCP)
// Galactic North Pole: RA = 192.85948°, Dec = +27.12825°
// Galactic Center (Sagittarius): RA = 266.4050°, Dec = -28.9362°
const RAD = Math.PI / 180;
const GNP_RA = 192.85948 * RAD;
const GNP_DEC = 27.12825 * RAD;
const GC_RA = 266.405 * RAD;
const GC_DEC = -28.9362 * RAD;

const GAL_N = [
  Math.cos(GNP_DEC) * Math.cos(GNP_RA),
  Math.cos(GNP_DEC) * Math.sin(GNP_RA),
  Math.sin(GNP_DEC),
];

const GAL_C = [
  Math.cos(GC_DEC) * Math.cos(GC_RA),
  Math.cos(GC_DEC) * Math.sin(GC_RA),
  Math.sin(GC_DEC),
];

// Third orthogonal galactic axis: GAL_Y = GAL_N x GAL_C
const GAL_Y = [
  GAL_N[1] * GAL_C[2] - GAL_N[2] * GAL_C[1],
  GAL_N[2] * GAL_C[0] - GAL_N[0] * GAL_C[2],
  GAL_N[0] * GAL_C[1] - GAL_N[1] * GAL_C[0],
];

/**
 * Convert real astronomical B-V color index (-0.4 to +2.0) into natural RGB star color.
 */
function bvToRgb(bv) {
  const c = Math.max(-0.35, Math.min(1.95, bv));
  let r, g, b;
  if (c < 0.0) {
    // Hot O / B blue-white stars (Rigel, Spica, Bellatrix)
    const t = (c + 0.35) / 0.35;
    r = 165 + t * 75;
    g = 198 + t * 48;
    b = 255;
  } else if (c < 0.4) {
    // A / early-F pure diamond-white stars (Sirius, Vega, Deneb, Altair)
    const t = c / 0.4;
    r = 240 + t * 15;
    g = 246 + t * 6;
    b = 255 - t * 12;
  } else if (c < 0.85) {
    // Late-F / G cream-to-solar-white stars (Procyon, Polaris, Capella)
    const t = (c - 0.4) / 0.45;
    r = 255;
    g = 252 - t * 14;
    b = 243 - t * 38;
  } else if (c < 1.4) {
    // K warm gold-amber stars (Arcturus, Aldebaran, Pollux)
    const t = (c - 0.85) / 0.55;
    r = 255;
    g = 238 - t * 34;
    b = 205 - t * 58;
  } else {
    // M warm orange-red supergiants (Betelgeuse, Antares)
    const t = (c - 1.4) / 0.55;
    r = 255;
    g = 204 - t * 34;
    b = 147 - t * 35;
  }
  return [Math.round(r), Math.round(g), Math.round(b)];
}

/**
 * Project an equatorial ICRF unit vector (x, y, z) onto its exact OpenGL ES 3.0
 * cube-map face and normalized (s, t) in [0, 1] (top-left origin, flipY = false).
 */
function projectToCubeFace(x, y, z) {
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const az = Math.abs(z);

  let face, sc, tc, ma;
  if (ax >= ay && ax >= az) {
    ma = ax;
    if (x > 0) {
      face = 'positiveX';
      sc = -z;
      tc = -y;
    } else {
      face = 'negativeX';
      sc = z;
      tc = -y;
    }
  } else if (ay >= ax && ay >= az) {
    ma = ay;
    if (y > 0) {
      face = 'positiveY';
      sc = x;
      tc = z;
    } else {
      face = 'negativeY';
      sc = x;
      tc = -z;
    }
  } else {
    ma = az;
    if (z > 0) {
      face = 'positiveZ';
      sc = x;
      tc = -y;
    } else {
      face = 'negativeZ';
      sc = -x;
      tc = -y;
    }
  }

  return {
    face,
    s: 0.5 * (sc / ma + 1),
    t: 0.5 * (tc / ma + 1),
  };
}

/**
 * Convert a cube-map face + pixel (s, t) in [0, 1] back to an ICRF unit vector
 * (used to paint the true J2000 Milky Way galactic plane seamlessly across all 6 faces).
 */
function cubeFaceToDir(face, s, t) {
  const u = s * 2 - 1;
  const v = t * 2 - 1;
  let x, y, z;
  switch (face) {
    case 'positiveX': x = 1;  y = -v; z = -u; break;
    case 'negativeX': x = -1; y = -v; z = u;  break;
    case 'positiveY': x = u;  y = 1;  z = v;  break;
    case 'negativeY': x = u;  y = -1; z = -v; break;
    case 'positiveZ': x = u;  y = -v; z = 1;  break;
    default:          x = -u; y = -v; z = -1; break;
  }
  const invLen = 1 / Math.hypot(x, y, z);
  return [x * invLen, y * invLen, z * invLen];
}

/**
 * Paint a subtle, photorealistic J2000 Milky Way band & dark galactic dust rift
 * onto a small offscreen canvas, then upscale smoothly onto the 2048/1024 face.
 */
function paintRealMilkyWayFace(ctx, face, faceSize) {
  const mwSize = 128;
  const mwCanvas = document.createElement('canvas');
  mwCanvas.width = mwSize;
  mwCanvas.height = mwSize;
  const mwCtx = mwCanvas.getContext('2d');
  const img = mwCtx.createImageData(mwSize, mwSize);
  const px = img.data;

  // Simple deterministic 3D-direction harmonic fbm for natural galactic cloud structure
  const cloudMod = (dx, dy, dz) => {
    const a = Math.sin(dx * 7.3 + dy * 5.1 - dz * 6.2);
    const b = Math.cos(dx * 13.7 - dy * 11.3 + dz * 9.4) * 0.55;
    const c = Math.sin(dx * 23.1 + dy * 19.7 + dz * 17.3) * 0.3;
    return 0.5 + 0.32 * (a + b + c);
  };

  let idx = 0;
  for (let py = 0; py < mwSize; py++) {
    const t = (py + 0.5) / mwSize;
    for (let pxX = 0; pxX < mwSize; pxX++) {
      const s = (pxX + 0.5) / mwSize;
      const [dx, dy, dz] = cubeFaceToDir(face, s, t);

      // Galactic latitude sin(b) = dot(dir, GAL_N)
      const sinB = dx * GAL_N[0] + dy * GAL_N[1] + dz * GAL_N[2];
      const absB = Math.abs(sinB);

      // Galactic longitude bias toward Galactic Core (Sagittarius)
      const dotC = dx * GAL_C[0] + dy * GAL_C[1] + dz * GAL_C[2];
      const coreBoost = 0.55 + 0.65 * Math.max(0, dotC);

      // Soft Gaussian galactic band (width ~14° around galactic equator)
      const band = Math.exp(-Math.pow(absB / 0.19, 2)) * coreBoost;
      // Subtle dark interstellar dust lane (Great Rift) along galactic equator
      const mod = cloudMod(dx, dy, dz);
      const rift = 1.0 - 0.52 * Math.exp(-Math.pow(absB / 0.042, 2)) * Math.max(0, Math.min(1, mod + 0.15));

      const glow = Math.max(0, band * rift * (0.65 + 0.55 * mod));

      // Deep cosmos base (#01030a) + whisper-subtle realistic Milky Way starlight
      const warmCore = Math.max(0, dotC) * 0.35;
      const r = Math.min(255, Math.round(1 + glow * (26 + warmCore * 18)));
      const g = Math.min(255, Math.round(3 + glow * (31 + warmCore * 10)));
      const b = Math.min(255, Math.round(9 + glow * (44 - warmCore * 4)));

      px[idx++] = r;
      px[idx++] = g;
      px[idx++] = b;
      px[idx++] = 255;
    }
  }

  mwCtx.putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(mwCanvas, 0, 0, faceSize, faceSize);
}

/**
 * Draw one razor-sharp realistic pinpoint star onto a SkyBox cube face.
 */
function drawPinpointStar(ctx, x, y, mag, rgb, scale) {
  // Real astronomical flux scaling: brighter mag = exponentially more luminous,
  // while keeping physical radii razor-sharp and tiny (no giant cartoon blobs!)
  const [r, g, b] = rgb;

  if (mag > 4.6) {
    // Faint naked-eye stars (mag 4.6..5.8): crisp sub-pixel/1px pinpoints
    const t = Math.max(0, Math.min(1, (5.9 - mag) / 1.3));
    const alpha = 0.24 + t * 0.44;
    const rad = (0.50 + t * 0.22) * scale;
    ctx.fillStyle = `rgba(${r},${g},${b},${alpha.toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  if (mag > 2.2) {
    // Clear constellation stars (mag 2.2..4.6): crisp pinpoint cores
    const t = (4.6 - mag) / 2.4;
    const alpha = 0.68 + t * 0.30;
    const rad = (0.72 + t * 0.48) * scale;
    ctx.fillStyle = `rgba(${r},${g},${b},${alpha.toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  // Brightest 1st & 2nd magnitude stars (Polaris, Betelgeuse, Rigel, Vega, Arcturus, Sirius):
  // Tight bright core + subtle small natural optical halo (NO huge polka-dot circles!)
  const t = Math.max(0, Math.min(1, (2.2 - mag) / 3.65));
  const coreR = (1.15 + t * 1.15) * scale;
  const haloR = (2.6 + t * 3.2) * scale;

  const grad = ctx.createRadialGradient(x, y, 0, x, y, haloR);
  grad.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  grad.addColorStop(0.32, `rgba(${r},${g},${b},0.88)`);
  grad.addColorStop(0.65, `rgba(${r},${g},${b},0.20)`);
  grad.addColorStop(1.0, `rgba(${r},${g},${b},0.0)`);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y, haloR, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(x, y, coreR * 0.68, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Create a high-resolution, astronomically accurate J2000 Starfield SkyBox.
 */
export function createRealStarfieldSkyBox(isMobile = false) {
  // 2048x2048 per face on desktop for razor-sharp pinpoint stars; 1024x1024 on mobile
  const faceSize = isMobile ? 1024 : 2048;
  const scale = faceSize / 2048;
  const faceKeys = ['positiveX', 'negativeX', 'positiveY', 'negativeY', 'positiveZ', 'negativeZ'];

  const canvases = {};
  const ctxs = {};

  for (const key of faceKeys) {
    const canvas = document.createElement('canvas');
    canvas.width = faceSize;
    canvas.height = faceSize;
    const ctx = canvas.getContext('2d');
    paintRealMilkyWayFace(ctx, key, faceSize);
    canvases[key] = canvas;
    ctxs[key] = ctx;
  }

  // 1. Sprinkle subtle ultra-faint background starlight (mag 6.1..7.2) concentrated along real Milky Way
  let seed = 20000101;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const faintCount = isMobile ? 2800 : 6500;
  for (let i = 0; i < faintCount; i++) {
    let x, y, z;
    if (rand() < 0.62) {
      // Milky Way galactic plane concentration (Gaussian galactic latitude)
      const galLon = rand() * Math.PI * 2;
      const u1 = Math.max(1e-5, rand());
      const u2 = rand();
      const gauss = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      const galLat = Math.max(-1.4, Math.min(1.4, gauss * 0.16));
      const cLat = Math.cos(galLat);
      const sLat = Math.sin(galLat);
      const cLon = Math.cos(galLon);
      const sLon = Math.sin(galLon);

      x = cLat * (cLon * GAL_C[0] + sLon * GAL_Y[0]) + sLat * GAL_N[0];
      y = cLat * (cLon * GAL_C[1] + sLon * GAL_Y[1]) + sLat * GAL_N[1];
      z = cLat * (cLon * GAL_C[2] + sLon * GAL_Y[2]) + sLat * GAL_N[2];
    } else {
      // Uniform isotropic deep-sky background dust stars
      const u = rand() * 2 - 1;
      const phi = rand() * Math.PI * 2;
      const rHoriz = Math.sqrt(1 - u * u);
      x = rHoriz * Math.cos(phi);
      y = rHoriz * Math.sin(phi);
      z = u;
    }

    const proj = projectToCubeFace(x, y, z);
    const ctx = ctxs[proj.face];
    const px = proj.s * faceSize;
    const py = proj.t * faceSize;
    const alpha = 0.10 + rand() * 0.22;
    const rad = (0.42 + rand() * 0.20) * scale;
    const tint = rand();
    ctx.fillStyle =
      tint < 0.35
        ? `rgba(210,226,255,${alpha.toFixed(2)})`
        : tint < 0.75
          ? `rgba(245,248,255,${alpha.toFixed(2)})`
          : `rgba(255,236,210,${alpha.toFixed(2)})`;
    ctx.fillRect(px - rad, py - rad, rad * 2, rad * 2);
  }

  // 2. Plot ALL 4,086 real Hipparcos / Yale Bright Star Catalog stars at exact J2000 (RA, Dec)
  for (let i = 0; i < REAL_STARS.length; i += 4) {
    const raDeg = REAL_STARS[i] * 0.01;
    const decDeg = REAL_STARS[i + 1] * 0.01;
    const mag = REAL_STARS[i + 2] * 0.01;
    const bv = REAL_STARS[i + 3] * 0.01;

    const raRad = raDeg * RAD;
    const decRad = decDeg * RAD;
    const cosD = Math.cos(decRad);

    const x = cosD * Math.cos(raRad);
    const y = cosD * Math.sin(raRad);
    const z = Math.sin(decRad);

    const proj = projectToCubeFace(x, y, z);
    const ctx = ctxs[proj.face];
    const px = proj.s * faceSize;
    const py = proj.t * faceSize;
    const rgb = bvToRgb(bv);

    drawPinpointStar(ctx, px, py, mag, rgb, scale);
  }

  // Pass HTMLCanvasElements directly (fast, zero PNG base64 encode/decode overhead!)
  return new Cesium.SkyBox({ sources: canvases });
}
