/**
 * WalkTheWorld — Glowing Worldwide Country Borders (Shining Through Clouds)
 *
 * Lazily fetches Natural Earth 110m country outlines (including coastlines & islands)
 * only when enabled in Settings, and batches all borders into two GPU-accelerated
 * Cesium.Primitive polylines using luminous PolylineGlow:
 *
 *   - Global Orbital Primitive (15.4 km alt): shines crisply right through the 14 km
 *     worldwide planetary cloud sphere at giant scale while remaining occluded behind Earth.
 *   - Surface / Regional Primitive (120 m alt): locked cleanly to Earth's surface below
 *     17.5 km altitude without floating in the sky at street level.
 */

const Cesium = window.Cesium;

const BORDERS_GEOJSON_URL =
  'https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@master/geojson/ne_110m_admin_0_countries.geojson';

export class CountryBordersManager {
  constructor(viewer, world) {
    this.viewer = viewer;
    this.world = world;
    this.isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || window.innerWidth <= 768;

    this.enabled = false;
    this.loading = false;
    this.loaded = false;

    this.localPrimitive = null;
    this.globalPrimitive = null;
  }

  async setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    if (!this.enabled) {
      this._setVisibility(false, false);
      return;
    }

    if (!this.loaded && !this.loading) {
      await this._loadAndBuild();
    }
    this.update();
  }

  _setVisibility(showLocal, showGlobal) {
    if (this.localPrimitive) this.localPrimitive.show = showLocal;
    if (this.globalPrimitive) this.globalPrimitive.show = showGlobal;
  }

  async _loadAndBuild() {
    this.loading = true;
    try {
      const res = await fetch(BORDERS_GEOJSON_URL);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const geojson = await res.json();

      const rings = [];
      const pushRing = (coords) => {
        if (!Array.isArray(coords) || coords.length < 2) return;
        const cleaned = [];
        let prevLon = null;
        let prevLat = null;
        for (let i = 0; i < coords.length; i++) {
          const pt = coords[i];
          if (!Array.isArray(pt) || pt.length < 2) continue;
          const lon = pt[0];
          const lat = pt[1];
          if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
          // Skip near-duplicate points to keep GPU vertex count super lean
          if (
            prevLon !== null &&
            i < coords.length - 1 &&
            Math.abs(lon - prevLon) < 0.06 &&
            Math.abs(lat - prevLat) < 0.06
          ) {
            continue;
          }
          cleaned.push(lon, lat);
          prevLon = lon;
          prevLat = lat;
        }
        if (cleaned.length >= 4) {
          rings.push(cleaned);
        }
      };

      const features = Array.isArray(geojson?.features) ? geojson.features : [];
      for (const feat of features) {
        const geom = feat?.geometry;
        if (!geom) continue;
        if (geom.type === 'Polygon' && Array.isArray(geom.coordinates)) {
          for (const ring of geom.coordinates) pushRing(ring);
        } else if (geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates)) {
          for (const poly of geom.coordinates) {
            if (!Array.isArray(poly)) continue;
            for (const ring of poly) pushRing(ring);
          }
        }
      }

      if (rings.length > 0) {
        // 1. Global Orbital Borders (15,400 m -> shines cleanly right through the 14 km global clouds!)
        this.globalPrimitive = this._buildBatchedBordersPrimitive(
          rings,
          15400,
          this.isMobile ? 2.4 : 3.0,
          '#67e8f9',
          0.95,
          0.32
        );

        // 2. Surface / Regional Borders (120 m -> locked accurately on Earth below 17.5 km)
        this.localPrimitive = this._buildBatchedBordersPrimitive(
          rings,
          120,
          this.isMobile ? 2.2 : 2.8,
          '#67e8f9',
          0.88,
          0.30
        );

        if (this.world && typeof this.world.addExtraHeightExclusions === 'function') {
          this.world.addExtraHeightExclusions([this.localPrimitive, this.globalPrimitive]);
        }
        this.loaded = true;
      }
    } catch (err) {
      console.warn('Country borders load fallback:', err);
    } finally {
      this.loading = false;
    }
  }

  _buildBatchedBordersPrimitive(rings, altM, widthPx, hexColor, alpha, glowPower) {
    const instances = [];
    for (const flatLonLat of rings) {
      const positions = Cesium.Cartesian3.fromDegreesArrayHeights(
        this._withHeight(flatLonLat, altM)
      );
      if (positions.length < 2) continue;

      instances.push(
        new Cesium.GeometryInstance({
          geometry: new Cesium.PolylineGeometry({
            positions,
            width: widthPx,
            arcType: Cesium.ArcType.GEODESIC,
            vertexFormat: Cesium.PolylineMaterialAppearance.VERTEX_FORMAT,
          }),
        })
      );
    }

    const material = Cesium.Material.fromType('PolylineGlow', {
      glowPower,
      taperPower: 1.0,
      color: Cesium.Color.fromCssColorString(hexColor).withAlpha(alpha),
    });

    return this.viewer.scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: instances,
        appearance: new Cesium.PolylineMaterialAppearance({
          material,
          translucent: true,
          renderState: {
            depthTest: { enabled: true },
            depthMask: false,
          },
        }),
        allowPicking: false,
        asynchronous: false,
        releaseGeometryInstances: true,
        show: false,
      })
    );
  }

  _withHeight(flatLonLat, altM) {
    const out = new Array((flatLonLat.length / 2) * 3);
    let o = 0;
    for (let i = 0; i < flatLonLat.length; i += 2) {
      out[o++] = flatLonLat[i];
      out[o++] = flatLonLat[i + 1];
      out[o++] = altM;
    }
    return out;
  }

  update() {
    if (!this.enabled || !this.loaded) {
      this._setVisibility(false, false);
      return;
    }
    const camCarto = this.viewer.camera.positionCartographic;
    const camAltM = camCarto ? camCarto.height : 2.0;
    const useGlobal = camAltM >= 17500;
    this._setVisibility(!useGlobal, useGlobal);
  }
}
