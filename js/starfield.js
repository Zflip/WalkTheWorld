/**
 * WalkTheWorld — Astronomically Accurate J2000 Real-World Starfield Dome
 *
 * Renders all 4,086 real naked-eye Hipparcos stars (mag <= 5.8) from stars-data.js
 * at their EXACT J2000 Right Ascension & Declination, plus the true J2000 Milky Way
 * galactic plane & Great Rift, onto a single seamless camera-centered spherical
 * StarDome primitive (ZERO cube faces, ZERO Cesium SkyBox clipping/flickering,
 * 4x-12x less GPU VRAM, and silky-smooth twilight/overcast opacity fades!).
 */

import { REAL_STARS } from './stars-data.js?v=59';

const Cesium = window.Cesium;

// Exact J2000 Galactic Coordinate basis vectors in Equatorial ICRF (+X=RA0, +Y=RA90, +Z=NCP)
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

const GAL_Y = [
  GAL_N[1] * GAL_C[2] - GAL_N[2] * GAL_C[1],
  GAL_N[2] * GAL_C[0] - GAL_N[0] * GAL_C[2],
  GAL_N[0] * GAL_C[1] - GAL_N[1] * GAL_C[0],
];

function bvToRgb(bv) {
  const c = Math.max(-0.35, Math.min(1.95, bv));
  let r, g, b;
  if (c < 0.0) {
    const t = (c + 0.35) / 0.35;
    r = 165 + t * 75; g = 198 + t * 48; b = 255;
  } else if (c < 0.4) {
    const t = c / 0.4;
    r = 240 + t * 15; g = 246 + t * 6; b = 255 - t * 12;
  } else if (c < 0.85) {
    const t = (c - 0.4) / 0.45;
    r = 255; g = 252 - t * 14; b = 243 - t * 38;
  } else if (c < 1.4) {
    const t = (c - 0.85) / 0.55;
    r = 255; g = 238 - t * 34; b = 205 - t * 58;
  } else {
    const t = (c - 1.4) / 0.55;
    r = 255; g = 204 - t * 34; b = 147 - t * 35;
  }
  return [Math.round(r), Math.round(g), Math.round(b)];
}

function drawPinpointStar(ctx, x, y, mag, rgb, scale) {
  const [r, g, b] = rgb;
  if (mag > 4.6) {
    const alpha = Math.max(0.18, Math.min(0.65, (6.0 - mag) / 2.2));
    const sz = Math.max(0.7, 0.85 * scale);
    ctx.fillStyle = `rgba(${r},${g},${b},${alpha.toFixed(2)})`;
    ctx.fillRect(x - sz * 0.5, y - sz * 0.5, sz, sz);
    return;
  }

  const flux = Math.pow(2.512, 1.4 - mag);
  const coreR = Math.max(0.55, Math.min(2.2, (0.62 + Math.log1p(flux) * 0.34) * scale));
  const haloR = coreR * (mag < 1.2 ? 3.2 : 2.2);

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
  ctx.arc(x, y, coreR * 0.65, 0, Math.PI * 2);
  ctx.fill();
}

function buildEquirectangularStarCanvas(isMobile) {
  // Single crisp equirectangular cosmos map (2048x1024 desktop = 8 MB vs 96 MB 6-face cube!)
  const w = isMobile ? 1024 : 2048;
  const h = isMobile ? 512 : 1024;
  const scale = w / 2048;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  // 1. Paint smooth J2000 Milky Way galactic band & Great Rift
  const mwW = 256;
  const mwH = 128;
  const mwCanvas = document.createElement('canvas');
  mwCanvas.width = mwW;
  mwCanvas.height = mwH;
  const mwCtx = mwCanvas.getContext('2d');
  const img = mwCtx.createImageData(mwW, mwH);
  const px = img.data;

  const cloudMod = (dx, dy, dz) => {
    const a = Math.sin(dx * 7.3 + dy * 5.1 - dz * 6.2);
    const b = Math.cos(dx * 13.7 - dy * 11.3 + dz * 9.4) * 0.55;
    const c = Math.sin(dx * 23.1 + dy * 19.7 + dz * 17.3) * 0.3;
    return 0.5 + 0.32 * (a + b + c);
  };

  let idx = 0;
  for (let py = 0; py < mwH; py++) {
    // Row 0 = North Celestial Pole (+90° Dec), Row H-1 = South Celestial Pole (-90° Dec)
    const dec = (0.5 - (py + 0.5) / mwH) * Math.PI;
    const cosD = Math.cos(dec);
    const sinD = Math.sin(dec);
    for (let pxX = 0; pxX < mwW; pxX++) {
      // Col 0 = RA -180°, Col W/2 = RA 0°, Col W = RA +180°
      const ra = ((pxX + 0.5) / mwW - 0.5) * Math.PI * 2;
      const dx = cosD * Math.cos(ra);
      const dy = cosD * Math.sin(ra);
      const dz = sinD;

      const sinB = dx * GAL_N[0] + dy * GAL_N[1] + dz * GAL_N[2];
      const absB = Math.abs(sinB);
      const dotC = dx * GAL_C[0] + dy * GAL_C[1] + dz * GAL_C[2];
      const coreBoost = 0.55 + 0.65 * Math.max(0, dotC);

      const band = Math.exp(-Math.pow(absB / 0.19, 2)) * coreBoost;
      const mod = cloudMod(dx, dy, dz);
      const rift = 1.0 - 0.52 * Math.exp(-Math.pow(absB / 0.042, 2)) * Math.max(0, Math.min(1, mod + 0.15));
      const glow = Math.max(0, band * rift * (0.65 + 0.55 * mod));

      const warmCore = Math.max(0, dotC) * 0.35;
      px[idx++] = Math.min(255, Math.round(1 + glow * (26 + warmCore * 18)));
      px[idx++] = Math.min(255, Math.round(3 + glow * (31 + warmCore * 10)));
      px[idx++] = Math.min(255, Math.round(9 + glow * (44 - warmCore * 4)));
      px[idx++] = 255;
    }
  }

  mwCtx.putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(mwCanvas, 0, 0, w, h);

  // 2. Sprinkle subtle faint Milky Way dust stars
  let seed = 20000101;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const faintCount = isMobile ? 2200 : 4800;
  for (let i = 0; i < faintCount; i++) {
    let x, y, z;
    if (rand() < 0.62) {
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
      const u = rand() * 2 - 1;
      const phi = rand() * Math.PI * 2;
      const rHoriz = Math.sqrt(1 - u * u);
      x = rHoriz * Math.cos(phi);
      y = rHoriz * Math.sin(phi);
      z = u;
    }

    const ra = Math.atan2(y, x); // -PI..PI
    const dec = Math.asin(Math.max(-1, Math.min(1, z)));
    const pxX = ((ra / (Math.PI * 2)) + 0.5) * w;
    const pyY = (0.5 - dec / Math.PI) * h;

    const alpha = 0.10 + rand() * 0.22;
    const sz = Math.max(0.7, (0.75 + rand() * 0.35) * scale);
    const tint = rand();
    ctx.fillStyle =
      tint < 0.35
        ? `rgba(210,226,255,${alpha.toFixed(2)})`
        : tint < 0.75
          ? `rgba(245,248,255,${alpha.toFixed(2)})`
          : `rgba(255,236,210,${alpha.toFixed(2)})`;
    ctx.fillRect(pxX - sz * 0.5, pyY - sz * 0.5, sz, sz);
  }

  // 3. Plot ALL 4,086 real Hipparcos stars at exact J2000 (RA, Dec)
  for (let i = 0; i < REAL_STARS.length; i += 4) {
    let raDeg = REAL_STARS[i] * 0.01;
    if (raDeg > 180) raDeg -= 360;
    const decDeg = REAL_STARS[i + 1] * 0.01;
    const mag = REAL_STARS[i + 2] * 0.01;
    const bv = REAL_STARS[i + 3] * 0.01;

    const pxX = ((raDeg / 360) + 0.5) * w;
    const pyY = (0.5 - decDeg / 180) * h;
    drawPinpointStar(ctx, pxX, pyY, mag, bvToRgb(bv), scale);
  }

  return canvas;
}

const STAR_DOME_SHADER = `
czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material material = czm_getDefaultMaterial(materialInput);
  vec3 c = texture(u_starTex, materialInput.st).rgb;
  material.diffuse = vec3(0.0);
  material.specular = 0.0;
  material.emission = c;
  material.alpha = u_alpha;
  return material;
}
`;

/**
 * Seamless, zero-flicker, zero-cube-face spherical J2000 StarDome rendered cleanly inside frustum.far.
 */
export class RealStarDome {
  constructor(viewer, isMobile = false) {
    this.viewer = viewer;
    const starCanvas = buildEquirectangularStarCanvas(isMobile);

    // Build unit sphere with exact equirectangular UVs matching (RA -180..+180 -> u 0..1, Dec -90..+90 -> v 0..1)
    const stacks = 24;
    const slices = 48;
    const vertCount = (stacks + 1) * (slices + 1);
    const positions = new Float64Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const sts = new Float32Array(vertCount * 2);
    const indices = new Uint16Array(stacks * slices * 6);

    let pIdx = 0;
    let nIdx = 0;
    let sIdx = 0;
    for (let j = 0; j <= stacks; j++) {
      const v = j / stacks; // 0 = South (-90°), 1 = North (+90°) -> matches WebGL canvas flipY=true!
      const dec = (v - 0.5) * Math.PI;
      const cosD = Math.cos(dec);
      const sinD = Math.sin(dec);
      for (let i = 0; i <= slices; i++) {
        const u = i / slices;
        const ra = (u - 0.5) * Math.PI * 2;
        const x = cosD * Math.cos(ra);
        const y = cosD * Math.sin(ra);
        const z = sinD;
        positions[pIdx++] = x;
        positions[pIdx++] = y;
        positions[pIdx++] = z;
        normals[nIdx++] = -x;
        normals[nIdx++] = -y;
        normals[nIdx++] = -z;
        sts[sIdx++] = u;
        sts[sIdx++] = v;
      }
    }

    // Inward-facing triangle winding so we view the inside of the sphere cleanly with BACK culling!
    let idxPtr = 0;
    const rowLen = slices + 1;
    for (let j = 0; j < stacks; j++) {
      for (let i = 0; i < slices; i++) {
        const a = j * rowLen + i;
        const b = a + 1;
        const c = a + rowLen;
        const d = c + 1;
        indices[idxPtr++] = a;
        indices[idxPtr++] = d;
        indices[idxPtr++] = b;
        indices[idxPtr++] = a;
        indices[idxPtr++] = c;
        indices[idxPtr++] = d;
      }
    }

    const geometry = new Cesium.Geometry({
      attributes: {
        position: new Cesium.GeometryAttribute({
          componentDatatype: Cesium.ComponentDatatype.DOUBLE,
          componentsPerAttribute: 3,
          values: positions,
        }),
        normal: new Cesium.GeometryAttribute({
          componentDatatype: Cesium.ComponentDatatype.FLOAT,
          componentsPerAttribute: 3,
          values: normals,
        }),
        st: new Cesium.GeometryAttribute({
          componentDatatype: Cesium.ComponentDatatype.FLOAT,
          componentsPerAttribute: 2,
          values: sts,
        }),
      },
      indices,
      primitiveType: Cesium.PrimitiveType.TRIANGLES,
      boundingSphere: new Cesium.BoundingSphere(Cesium.Cartesian3.ZERO, 1.0),
    });

    this.material = new Cesium.Material({
      fabric: {
        uniforms: {
          u_starTex: starCanvas,
          u_alpha: 0.0,
        },
        source: STAR_DOME_SHADER,
      },
      translucent: true,
    });

    this.primitive = viewer.scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({ geometry }),
        appearance: new Cesium.MaterialAppearance({
          material: this.material,
          materialSupport: Cesium.MaterialAppearance.MaterialSupport.TEXTURED,
          flat: true,
          faceForward: false,
          closed: false,
          translucent: true,
          renderState: {
            depthTest: { enabled: true },
            depthMask: false,
            cull: { enabled: true, face: Cesium.CullFace.BACK },
          },
        }),
        modelMatrix: Cesium.Matrix4.clone(Cesium.Matrix4.IDENTITY),
        cull: false,
        allowPicking: false,
        asynchronous: false,
        releaseGeometryInstances: true,
        show: false,
      })
    );

    this._icrfScratch = new Cesium.Matrix3();
  }

  getPrimitive() {
    return this.primitive;
  }

  update(alpha) {
    if (!this.primitive || this.primitive.isDestroyed()) return;
    const show = alpha > 0.01;
    this.primitive.show = show;
    if (!show) return;

    this.material.uniforms.u_alpha = alpha;

    const cam = this.viewer.camera;
    const camPos = cam.positionWC;
    const far = cam.frustum?.far || 180000;
    // Place strictly inside frustum.far and behind 3D Tiles, clouds & Sun/Moon (which sit at far*0.56)!
    const radius = Math.max(125000, far * 0.78);

    const now = this.viewer.clock.currentTime || Cesium.JulianDate.now();
    const rot =
      Cesium.Transforms.computeIcrfToFixedMatrix(now, this._icrfScratch) ||
      Cesium.Transforms.computeTemeToPseudoFixedMatrix(now, this._icrfScratch) ||
      Cesium.Matrix3.IDENTITY;

    const m = this.primitive.modelMatrix;
    m[0]  = rot[0] * radius; m[1]  = rot[1] * radius; m[2]  = rot[2] * radius; m[3]  = 0;
    m[4]  = rot[3] * radius; m[5]  = rot[4] * radius; m[6]  = rot[5] * radius; m[7]  = 0;
    m[8]  = rot[6] * radius; m[9]  = rot[7] * radius; m[10] = rot[8] * radius; m[11] = 0;
    m[12] = camPos.x;        m[13] = camPos.y;        m[14] = camPos.z;        m[15] = 1;
  }
}
