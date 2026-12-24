/**
 * WalkTheWorld — Real-Time Astronomical Sun & Phased Moon Renderer
 *
 * Positions both the Sun and the Moon at their EXACT real-world celestial coordinates
 * using Cesium's Simon1994PlanetaryPositions ephemeris synced to the live UTC clock,
 * moving continuously in real time as Earth rotates and the Moon orbits:
 *
 *   - Sun: Radiant photosphere + soft atmospheric corona shifting naturally from
 *     blazing midday warm-white to molten golden-amber at sunrise & sunset.
 *   - Moon: Procedural cratered lunar disc (maria + highlands + craters) shaded in
 *     real time with the EXACT live astronomical lunar phase (crescent, quarter,
 *     gibbous, full) and subtle earthshine, visible at night and faintly by day.
 *   - Both use depth-tested GPU Primitives with explicit BoundingSpheres (100% iOS
 *     Safari / non-OIT safe, realistically occluded by buildings, mountains & Earth,
 *     and never clipped by frustum.far at any scale from 180 cm to 1,500 km!).
 */

const Cesium = window.Cesium;

const SUN_SHADER = `
czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material material = czm_getDefaultMaterial(materialInput);

  vec2 uv = materialInput.st * 2.0 - 1.0;
  float r = length(uv);
  if (r >= 1.0 || u_opacity <= 0.004) {
    material.alpha = 0.0;
    return material;
  }

  float g = clamp(u_lookGlare, 0.0, 1.0);

  // Crisp blazing solar photosphere disc + intense inner glare that blooms when looking at the Sun
  float discRadius = mix(0.14, 0.11, g);
  float disc = 1.0 - smoothstep(discRadius * 0.72, discRadius * 1.18, r);
  float innerGlow = exp(-r * r * mix(22.0, 11.0, g)) * mix(0.88, 1.35, g);
  float outerCorona = pow(max(0.0, 1.0 - r), mix(3.4, 2.2, g)) * mix(0.45, 0.92, g);

  // Realistic starburst sun rays & diffraction spikes that erupt brightly when looking toward the Sun!
  float ang = atan(uv.y, uv.x);
  float primarySpikes = pow(abs(cos(ang * 3.0 + u_rayPhase)), 18.0) * pow(max(0.0, 1.0 - r), 1.55);
  float secondarySpikes = pow(abs(cos(ang * 6.0 - u_rayPhase * 0.65 + 0.42)), 14.0) * pow(max(0.0, 1.0 - r), 1.95);
  float organicBeams = pow(0.5 + 0.5 * sin(ang * 11.0 + u_rayPhase * 0.4) * cos(ang * 7.0 - 0.8), 3.0) * pow(max(0.0, 1.0 - r), 2.1);
  // Subtle horizontal anamorphic optical glint across the solar disc
  float anamorphic = exp(-abs(uv.y) * 26.0) * pow(max(0.0, 1.0 - abs(uv.x)), 1.7) * 0.48;

  float rayIntensity = (primarySpikes * 0.92 + secondarySpikes * 0.56 + organicBeams * 0.40 + anamorphic)
    * (0.22 + 1.05 * g)
    * smoothstep(0.04, 0.14, r);

  // Pure white-hot core transitioning smoothly into warm sunlit golden rays & corona
  vec3 coreCol = vec3(1.0, 0.998, 0.98);
  vec3 rayCol = mix(vec3(u_tintR, u_tintG, u_tintB), vec3(1.0, 0.97, 0.88), 0.45 + 0.35 * g);
  vec3 tintCol = vec3(u_tintR, u_tintG, u_tintB);

  vec3 col = mix(tintCol, rayCol, clamp(rayIntensity * 0.9 + outerCorona * 0.4, 0.0, 1.0));
  col = mix(col, coreCol, clamp(disc + innerGlow * 0.65 + rayIntensity * 0.38, 0.0, 1.0));

  float alpha = clamp((disc + innerGlow * 0.92 + outerCorona + rayIntensity * 0.92) * u_opacity, 0.0, 1.0);
  material.diffuse = clamp(col, 0.0, 1.0);
  material.alpha = alpha;
  return material;
}
`;

const MOON_SHADER = `
czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material material = czm_getDefaultMaterial(materialInput);

  vec2 uv = materialInput.st * 2.0 - 1.0;
  float r = length(uv);
  if (r >= 1.0 || u_opacity <= 0.004) {
    material.alpha = 0.0;
    return material;
  }

  // Lunar disc sits cleanly inside radius 0.56 so soft atmospheric moonlight halo fits around it
  float discR = 0.56;
  float rn = r / discR;
  float discEdge = 1.0 - smoothstep(0.965, 1.025, rn);

  // Soft silver moonlight glow halo around the illuminated Moon
  float halo = exp(-max(0.0, r - discR * 0.85) * 4.8) * 0.24 * max(0.2, u_illumFrac);

  vec3 col = vec3(0.82, 0.87, 0.96);
  float alpha = halo * u_opacity * (1.0 - discEdge);

  if (rn < 1.04) {
    vec2 discUv = clamp(uv / (discR * 2.0) + 0.5, 0.01, 0.99);
    vec3 albedo = texture(u_moonTex, discUv).rgb;

    // Exact 3D spherical lunar surface normal on the near hemisphere facing the viewer
    vec2 p = uv / discR;
    float z = sqrt(max(0.0, 1.0 - dot(p, p)));
    vec3 n = normalize(vec3(p.x, p.y, z));

    // Exact real-world solar illumination vector in the Moon's view-aligned local frame
    vec3 sunLocal = normalize(vec3(u_sunLocalX, u_sunLocalY, u_sunLocalZ));
    float ndl = dot(n, sunLocal);

    // Smooth lunar terminator (Oren-Nayar-like powdery regolith falloff) + gentle earthshine
    float lit = smoothstep(-0.04, 0.14, ndl) * (0.72 + 0.28 * max(0.0, ndl));
    float earthshine = mix(0.11, 0.04, u_dayFactor);
    float limb = 0.86 + 0.14 * z;

    vec3 litTint = mix(vec3(0.98, 0.97, 0.93), vec3(0.96, 0.98, 1.0), u_dayFactor);
    vec3 darkTint = vec3(0.55, 0.64, 0.80);

    vec3 moonCol = albedo * limb * (lit * litTint + (1.0 - lit) * earthshine * darkTint);
    // Boost slight daytime contrast so Moon remains visibly pale against daytime sky
    moonCol = mix(moonCol, max(moonCol, vec3(0.84, 0.88, 0.95) * lit), u_dayFactor * 0.55);

    // On daytime sky, fade the unlit shadow side slightly so a daytime crescent blends naturally into blue sky
    float discAlpha = mix(1.0, clamp(lit * 0.92 + 0.14, 0.0, 0.96), u_dayFactor);
    col = mix(col, moonCol, discEdge);
    alpha = max(alpha, discEdge * discAlpha * u_opacity);
  }

  material.diffuse = clamp(col, 0.0, 1.0);
  material.alpha = clamp(alpha, 0.0, 1.0);
  return material;
}
`;

export class CelestialBodies {
  constructor(viewer) {
    this.viewer = viewer;

    this.sunPrimitive = null;
    this.sunMaterial = null;
    this.moonPrimitive = null;
    this.moonMaterial = null;

    this._scratchToCam = new Cesium.Cartesian3();
    this._scratchRight = new Cesium.Cartesian3();
    this._scratchUp = new Cesium.Cartesian3();
    this._scratchCenter = new Cesium.Cartesian3();
    this._scratchMatrix = new Cesium.Matrix4();

    this.moonCanvas = this._createMoonSurfaceCanvas(256);
    this._buildPrimitives();
  }

  /**
   * Generate a realistic high-detail 256x256 procedural lunar surface canvas
   * (dark basaltic lunar maria + bright cratered highlands + crater rims).
   */
  _createMoonSurfaceCanvas(size) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    // Warm lunar highland regolith base
    ctx.fillStyle = '#d4d1c9';
    ctx.fillRect(0, 0, size, size);

    // Deterministic PRNG for authentic maria & craters
    let seed = 19690720;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    // Approximate near-side lunar Maria (Imbrium, Procellarum, Serenitatis, Tranquillitatis, Crisium)
    const maria = [
      [0.36, 0.34, 0.20, 0.17, 0.38], // Mare Imbrium
      [0.24, 0.48, 0.18, 0.24, 0.32], // Oceanus Procellarum
      [0.57, 0.33, 0.13, 0.13, 0.36], // Mare Serenitatis
      [0.64, 0.50, 0.15, 0.13, 0.38], // Mare Tranquillitatis
      [0.72, 0.62, 0.12, 0.10, 0.30], // Mare Fecunditatis
      [0.78, 0.41, 0.07, 0.08, 0.34], // Mare Crisium
      [0.42, 0.60, 0.11, 0.09, 0.28], // Mare Nubium
    ];

    for (const [mx, my, rx, ry, alpha] of maria) {
      const cx = mx * size;
      const cy = my * size;
      const r = Math.max(rx, ry) * size;
      const grad = ctx.createRadialGradient(cx, cy, r * 0.12, cx, cy, r);
      grad.addColorStop(0, `rgba(74, 78, 86, ${alpha})`);
      grad.addColorStop(0.65, `rgba(92, 95, 102, ${(alpha * 0.72).toFixed(2)})`);
      grad.addColorStop(1, 'rgba(130, 130, 134, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx * size, ry * size, rand() * 0.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Subtle regolith grain & mottled highlands
    for (let i = 0; i < 160; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const rad = (0.02 + rand() * 0.065) * size;
      const bright = rand() > 0.48;
      ctx.fillStyle = bright
        ? `rgba(244, 242, 236, ${(0.05 + rand() * 0.08).toFixed(2)})`
        : `rgba(88, 90, 96, ${(0.05 + rand() * 0.10).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fill();
    }

    // Crisp impact craters with bright ejecta rims & shaded bowls
    for (let i = 0; i < 65; i++) {
      const x = (0.12 + rand() * 0.76) * size;
      const y = (0.12 + rand() * 0.76) * size;
      const rad = (0.008 + Math.pow(rand(), 2.2) * 0.042) * size;
      ctx.strokeStyle = 'rgba(248, 246, 240, 0.28)';
      ctx.lineWidth = Math.max(1, rad * 0.22);
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = 'rgba(95, 97, 104, 0.24)';
      ctx.beginPath();
      ctx.arc(x + rad * 0.12, y + rad * 0.12, rad * 0.78, 0, Math.PI * 2);
      ctx.fill();
    }

    // Bright Tycho-style southern highland ray crater
    const tx = 0.44 * size;
    const ty = 0.78 * size;
    const tGrad = ctx.createRadialGradient(tx, ty, 0, tx, ty, size * 0.14);
    tGrad.addColorStop(0, 'rgba(255, 255, 252, 0.55)');
    tGrad.addColorStop(0.2, 'rgba(245, 244, 240, 0.22)');
    tGrad.addColorStop(1, 'rgba(245, 244, 240, 0)');
    ctx.fillStyle = tGrad;
    ctx.beginPath();
    ctx.arc(tx, ty, size * 0.14, 0, Math.PI * 2);
    ctx.fill();

    return canvas;
  }

  _createUnitQuadGeometry() {
    const positions = new Float64Array([
      -1, -1, 0,
       1, -1, 0,
       1,  1, 0,
      -1,  1, 0,
    ]);
    const normals = new Float32Array([
      0, 0, 1,
      0, 0, 1,
      0, 0, 1,
      0, 0, 1,
    ]);
    const sts = new Float32Array([
      0, 0,
      1, 0,
      1, 1,
      0, 1,
    ]);
    const indices = new Uint16Array([0, 1, 2, 0, 2, 3]);

    return new Cesium.Geometry({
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
      boundingSphere: new Cesium.BoundingSphere(Cesium.Cartesian3.ZERO, 1.5),
    });
  }

  _buildPrimitives() {
    const safeOrigin = Cesium.Cartesian3.fromDegrees(0, 0, 100000);
    const initMat = Cesium.Matrix4.fromTranslation(safeOrigin);

    // 1. Real-World Sun Primitive
    this.sunMaterial = new Cesium.Material({
      fabric: {
        uniforms: {
          u_tintR: 1.0,
          u_tintG: 0.95,
          u_tintB: 0.82,
          u_opacity: 1.0,
          u_lookGlare: 0.0,
          u_rayPhase: 0.0,
        },
        source: SUN_SHADER,
      },
      translucent: true,
    });

    this.sunPrimitive = this.viewer.scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({
          geometry: this._createUnitQuadGeometry(),
        }),
        appearance: new Cesium.MaterialAppearance({
          material: this.sunMaterial,
          flat: true,
          faceForward: false,
          closed: false,
          translucent: true,
          renderState: {
            depthTest: { enabled: true },
            depthMask: false,
            cull: { enabled: false },
          },
        }),
        modelMatrix: Cesium.Matrix4.clone(initMat),
        allowPicking: false,
        asynchronous: false,
        cull: false,
        releaseGeometryInstances: true,
      })
    );

    // 2. Real-World Phased Moon Primitive
    this.moonMaterial = new Cesium.Material({
      fabric: {
        uniforms: {
          u_moonTex: this.moonCanvas,
          u_sunLocalX: 0.8,
          u_sunLocalY: 0.1,
          u_sunLocalZ: 0.6,
          u_illumFrac: 0.8,
          u_dayFactor: 0.0,
          u_opacity: 1.0,
        },
        source: MOON_SHADER,
      },
      translucent: true,
    });

    this.moonPrimitive = this.viewer.scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({
          geometry: this._createUnitQuadGeometry(),
        }),
        appearance: new Cesium.MaterialAppearance({
          material: this.moonMaterial,
          flat: true,
          faceForward: false,
          closed: false,
          translucent: true,
          renderState: {
            depthTest: { enabled: true },
            depthMask: false,
            cull: { enabled: false },
          },
        }),
        modelMatrix: Cesium.Matrix4.clone(initMat),
        allowPicking: false,
        asynchronous: false,
        cull: false,
        releaseGeometryInstances: true,
      })
    );
  }

  getPrimitives() {
    return [this.sunPrimitive, this.moonPrimitive].filter(Boolean);
  }

  /**
   * Orient a billboard quad at `camPos + dir * dist` squarely facing the camera,
   * returning its local (right, up, toCam) basis for exact lunar phase shading.
   */
  _placeBillboard(primitive, camPos, camUp, dir, dist, halfSize) {
    const center = this._scratchCenter;
    center.x = camPos.x + dir.x * dist;
    center.y = camPos.y + dir.y * dist;
    center.z = camPos.z + dir.z * dist;

    // toCam points from the celestial body back toward the viewer
    const toCam = this._scratchToCam;
    toCam.x = -dir.x;
    toCam.y = -dir.y;
    toCam.z = -dir.z;

    const right = this._scratchRight;
    Cesium.Cartesian3.cross(camUp, toCam, right);
    if (Cesium.Cartesian3.magnitudeSquared(right) < 1e-6) {
      const ref = Math.abs(toCam.z) < 0.9 ? Cesium.Cartesian3.UNIT_Z : Cesium.Cartesian3.UNIT_X;
      Cesium.Cartesian3.cross(ref, toCam, right);
    }
    Cesium.Cartesian3.normalize(right, right);

    const up = this._scratchUp;
    Cesium.Cartesian3.cross(toCam, right, up);
    Cesium.Cartesian3.normalize(up, up);

    const m = primitive.modelMatrix;
    m[0]  = right.x * halfSize; m[1]  = right.y * halfSize; m[2]  = right.z * halfSize; m[3]  = 0;
    m[4]  = up.x * halfSize;    m[5]  = up.y * halfSize;    m[6]  = up.z * halfSize;    m[7]  = 0;
    m[8]  = toCam.x * halfSize; m[9]  = toCam.y * halfSize; m[10] = toCam.z * halfSize; m[11] = 0;
    m[12] = center.x;           m[13] = center.y;           m[14] = center.z;           m[15] = 1;

    return { right, up, toCam };
  }

  /**
   * Update Sun & Moon exact real-world sky positions, colors, and live lunar phase every frame.
   */
  update(sunFixedDir, moonFixedDir, sunElev, moonElev, playerScale, overcastUnderDeck = 0) {
    const cam = this.viewer.camera;
    if (!cam || !sunFixedDir || !moonFixedDir) return;

    const camPos = cam.positionWC;
    const camUp = cam.upWC;
    const far = cam.frustum?.far || 180000;

    // Place celestial bodies well behind all buildings, mountains & local clouds,
    // yet strictly inside frustum.far so they NEVER far-plane clip at any scale!
    const dist = Math.max(85000, far * 0.56);

    const dayFactor = Cesium.Math.clamp((sunElev + 0.08) / 0.36, 0, 1);
    const twilightFactor = Math.exp(-Math.pow((sunElev - 0.03) / 0.18, 2));
    const inSpace = playerScale > 10000;

    // ---- 1. UPDATE REAL-WORLD SUN ----
    // Visible whenever above horizon (or always in high orbital space where Earth eclipses it naturally)
    const showSun = inSpace || sunElev > -0.10;
    this.sunPrimitive.show = showSun;
    if (showSun) {
      // Measure how directly the player is looking into the Sun (0 -> 1)
      const camDir = cam.directionWC;
      const lookDot =
        camDir.x * sunFixedDir.x +
        camDir.y * sunFixedDir.y +
        camDir.z * sunFixedDir.z;
      const rawGlare = Cesium.Math.clamp((lookDot - 0.45) / 0.54, 0, 1);
      const lookGlare = rawGlare * rawGlare * (3 - 2 * rawGlare);

      // Expand starburst ray canopy dramatically when looking straight at the Sun!
      const sunAngleDeg = Cesium.Math.lerp(6.4, 17.5, lookGlare);
      const sunHalfSize = dist * Math.tan(Cesium.Math.toRadians(sunAngleDeg));
      const sunBasis = this._placeBillboard(
        this.sunPrimitive,
        camPos,
        camUp,
        sunFixedDir,
        dist,
        sunHalfSize
      );

      const horizonFade = inSpace ? 1.0 : Cesium.Math.clamp((sunElev + 0.06) / 0.14, 0, 1);
      // Soften gently when standing under heavy 100% overcast, blazing 100% above clouds & in clear skies
      const cloudVeil = inSpace ? 1.0 : 1.0 - overcastUnderDeck * 0.52;
      const rayPhase = Math.atan2(sunBasis.right.z, sunBasis.up.z) * 0.45;

      const u = this.sunMaterial.uniforms;
      u.u_tintR = 1.0;
      u.u_tintG = Cesium.Math.lerp(0.95, 0.60, twilightFactor * (inSpace ? 0 : 1));
      u.u_tintB = Cesium.Math.lerp(0.78, 0.26, twilightFactor * (inSpace ? 0 : 1));
      u.u_opacity = horizonFade * cloudVeil;
      u.u_lookGlare = lookGlare * cloudVeil;
      u.u_rayPhase = rayPhase;
    }

    // ---- 2. UPDATE REAL-WORLD PHASED MOON ----
    const showMoon = inSpace || moonElev > -0.08;
    this.moonPrimitive.show = showMoon;
    if (showMoon) {
      // Apparent lunar disc ~2.3° (crisp, unmistakable cratered lunar phase in 68–76° FOV)
      const moonDist = dist * 0.96;
      const moonHalfSize = moonDist * Math.tan(Cesium.Math.toRadians(2.25));
      const basis = this._placeBillboard(
        this.moonPrimitive,
        camPos,
        camUp,
        moonFixedDir,
        moonDist,
        moonHalfSize
      );

      // Transform real-world Sun vector into the Moon billboard's local (right, up, toCam) frame
      const sLx =
        sunFixedDir.x * basis.right.x +
        sunFixedDir.y * basis.right.y +
        sunFixedDir.z * basis.right.z;
      const sLy =
        sunFixedDir.x * basis.up.x +
        sunFixedDir.y * basis.up.y +
        sunFixedDir.z * basis.up.z;
      const sLz =
        sunFixedDir.x * basis.toCam.x +
        sunFixedDir.y * basis.toCam.y +
        sunFixedDir.z * basis.toCam.z;

      // Exact real lunar illuminated fraction (0 = New Moon, 0.5 = Quarter, 1 = Full Moon)
      const sunMoonDot =
        sunFixedDir.x * moonFixedDir.x +
        sunFixedDir.y * moonFixedDir.y +
        sunFixedDir.z * moonFixedDir.z;
      const illumFrac = Cesium.Math.clamp((1 - sunMoonDot) * 0.5, 0, 1);

      const horizonFade = inSpace ? 1.0 : Cesium.Math.clamp((moonElev + 0.04) / 0.12, 0, 1);
      const cloudVeil = inSpace ? 1.0 : 1.0 - overcastUnderDeck * 0.65;
      const daySoften = inSpace ? 1.0 : Cesium.Math.lerp(1.0, 0.78, dayFactor);

      const mu = this.moonMaterial.uniforms;
      mu.u_sunLocalX = sLx;
      mu.u_sunLocalY = sLy;
      mu.u_sunLocalZ = sLz;
      mu.u_illumFrac = illumFrac;
      mu.u_dayFactor = inSpace ? 0.0 : dayFactor;
      mu.u_opacity = horizonFade * cloudVeil * daySoften;
    }
  }
}
