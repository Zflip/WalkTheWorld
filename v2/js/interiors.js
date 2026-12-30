/**
 * WalkTheWorld V2 — House Interiors Builder (Doors, Exact Vector Footprint Rooms,
 * Roof-Hugging Ceilings, Working See-Through Windows, Respawn Beds & 3D Storage Shelves!)
 *
 *   - Places a flush openable animated 3D Door right onto any building facade
 *   - Instantly builds an exact-shape floor, safely inset drywall walls (never poking outside!),
 *     and a roof-hugging ceiling probed right beneath the real scanned building roof
 *   - Working See-Through Windows placed on interior walls (real open framed cutouts you can look out of!)
 *   - Placeable Respawn Bed (persisted to localStorage — combat deaths respawn right here!)
 *   - Placeable 3D Wooden Storage Shelf holding real mini 3D models of items stored from your backpack!
 */

import * as THREE from 'three';
import { STORAGE_KEYS } from './config.js?v=6';
import { BACKPACK_ITEMS } from './backpack3d.js?v=6';

export class HouseInteriorSystemV2 {
  constructor(engine, mapData, player, audio = null, callbacks = {}) {
    this.engine = engine;
    this.mapData = mapData;
    this.player = player;
    this.audio = audio;
    this.callbacks = callbacks;

    // Modes: null | 'door' | 'window' | 'bed' | 'shelf'
    this.buildMode = null;
    this.houses = [];
    this.bedSpawn = this._loadBedSpawn();
    this.storedItemIds = this._loadShelfItems();

    this.rootGroup = new THREE.Group();
    this.engine.scene.add(this.rootGroup);

    // Ghost placement preview cursor
    this.previewMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1.0, 2.1, 0.14),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.45, wireframe: false })
    );
    this.previewMesh.visible = false;
    this.engine.scene.add(this.previewMesh);

    this.elBuildHud = document.getElementById('houseBuildHud');
    this.elBuildHint = document.getElementById('houseBuildHint');
    this.elShelfModal = document.getElementById('shelfModal');
    this.elShelfList = document.getElementById('shelfItemList');
    this._bindUi();
  }

  _bindUi() {
    document.getElementById('btnBuildDoor')?.addEventListener('click', () => this.setBuildMode('door'));
    document.getElementById('btnBuildWindow')?.addEventListener('click', () => this.setBuildMode('window'));
    document.getElementById('btnBuildBed')?.addEventListener('click', () => this.setBuildMode('bed'));
    document.getElementById('btnBuildShelf')?.addEventListener('click', () => this.setBuildMode('shelf'));
    document.getElementById('btnExitBuild')?.addEventListener('click', () => this.setBuildMode(null));
    document.getElementById('btnCloseShelf')?.addEventListener('click', () => this.closeShelfModal());
  }

  _loadBedSpawn() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.BED_SPAWN) || 'null'); } catch { return null; }
  }

  _loadShelfItems() {
    try { return new Set(JSON.parse(localStorage.getItem(STORAGE_KEYS.SHELF_ITEMS) || '[]')); } catch { return new Set(); }
  }

  _saveShelfItems() {
    try { localStorage.setItem(STORAGE_KEYS.SHELF_ITEMS, JSON.stringify([...this.storedItemIds])); } catch {}
    this.callbacks.onShelfChanged?.(this.storedItemIds);
    this._refreshAllShelfModels();
  }

  getBedSpawn() {
    return this.bedSpawn;
  }

  getStoredItemIds() {
    return this.storedItemIds;
  }

  setBuildMode(mode) {
    if (mode && this.player.scale > 1.8) {
      this.callbacks.onToast?.('⚠️ House building is available at human scale (180 cm)!', 2400);
      return;
    }
    this.buildMode = mode;
    this.previewMesh.visible = Boolean(mode);
    this.elBuildHud?.classList.toggle('hidden', !mode);
    if (mode && this.elBuildHint) {
      const hints = {
        door: '🚪 Aim at a house wall and Left-Click to place a flush Door + exact interior!',
        window: '🪟 Aim at an interior wall and Left-Click to cut a working see-through Window!',
        bed: '🛏️ Aim at your house floor and Left-Click to place your Respawn Bed!',
        shelf: '🪵 Aim at your house floor and Left-Click to place a 3D Storage Shelf!',
      };
      this.elBuildHint.textContent = hints[mode] || '';
    }
    this._updatePreviewShape();
  }

  _updatePreviewShape() {
    if (!this.buildMode) return;
    if (this.buildMode === 'door') this.previewMesh.scale.set(1.05, 2.15, 0.14);
    else if (this.buildMode === 'window') this.previewMesh.scale.set(1.35, 1.15, 0.18);
    else if (this.buildMode === 'bed') this.previewMesh.scale.set(1.35, 0.55, 2.05);
    else if (this.buildMode === 'shelf') this.previewMesh.scale.set(1.25, 1.75, 0.44);
  }

  /**
   * Place the currently selected architectural element at the player's aim point!
   */
  tryPlaceAtAim() {
    if (!this.buildMode) return false;
    const cam = this.engine.camera;
    const origin = new THREE.Vector3();
    const dir = new THREE.Vector3();
    cam.getWorldPosition(origin);
    cam.getWorldDirection(dir);

    if (this.buildMode === 'door') {
      const hit = this.engine.pickRay3D(origin, dir, 14);
      if (!hit) {
        this.callbacks.onToast?.('Aim closer at a building wall (within 14 m)!', 2200);
        return false;
      }
      const normal = hit.face?.normal
        ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld).setY(0).normalize()
        : dir.clone().setY(0).negate().normalize();
      if (normal.lengthSq() < 0.05) normal.copy(dir).setY(0).negate().normalize();
      this._createHouseWithDoor(hit.point.clone(), normal);
      this.audio?.playToggle(true);
      this.callbacks.onToast?.('🚪 Flush Door & exact-shape house interior built! Press E to open, or add Windows / Bed / Shelf!', 3800);
      return true;
    }

    if (this.buildMode === 'window') {
      const house = this._findNearestHouse(24);
      if (!house) {
        this.callbacks.onToast?.('Place a Door on a house first, then add see-through Windows!', 2600);
        return false;
      }
      const target = origin.clone().addScaledVector(dir, 3.2);
      this._addSeeThroughWindow(house, target, dir);
      this.audio?.playToggle(true);
      this.callbacks.onToast?.('🪟 Working see-through Window installed!', 2400);
      return true;
    }

    if (this.buildMode === 'bed') {
      const pos = this.player.localPos.clone();
      const sinH = Math.sin(this.player.headingRad);
      const cosH = Math.cos(this.player.headingRad);
      pos.x += sinH * 1.8;
      pos.z -= cosH * 1.8;
      this._placeRespawnBed(pos, this.player.headingRad);
      this.audio?.playToggle(true);
      this.callbacks.onToast?.('🛏️ Respawn Bed placed! Combat deaths will now respawn you right here.', 3400);
      return true;
    }

    if (this.buildMode === 'shelf') {
      const pos = this.player.localPos.clone();
      const sinH = Math.sin(this.player.headingRad);
      const cosH = Math.cos(this.player.headingRad);
      pos.x += sinH * 1.8;
      pos.z -= cosH * 1.8;
      this._placeStorageShelf(pos, this.player.headingRad);
      this.audio?.playToggle(true);
      this.callbacks.onToast?.('🪵 3D Storage Shelf placed! Press E near the shelf to store/take backpack items.', 3400);
      return true;
    }
    return false;
  }

  _createHouseWithDoor(doorPt, outwardNormal) {
    const floorY = this.player.localPos.y + 0.04;
    const doorGeo = this.engine.localToGeodetic(doorPt.x, floorY, doorPt.z);

    // 1. Fetch exact real-world vector building footprint polygon from OpenFreeMap!
    const bld = this.mapData.findNearestBuilding(doorGeo.latDeg, doorGeo.lonDeg, 30);
    let polyPts = [];
    if (bld && bld.ring && bld.ring.length >= 3) {
      // Convert exact vector footprint to local X/Z and inset safely 0.55 m inward so walls NEVER poke outside!
      const raw = [];
      let cx = 0, cz = 0;
      for (const ll of bld.ring) {
        const v = this.engine.geodeticToLocal(ll.lat, ll.lon, floorY, new THREE.Vector3());
        raw.push({ x: v.x, z: v.z });
        cx += v.x; cz += v.z;
      }
      cx /= raw.length; cz /= raw.length;
      for (const p of raw) {
        const dx = p.x - cx, dz = p.z - cz;
        const len = Math.hypot(dx, dz) || 1;
        const shrink = Math.max(0.6, (len - 0.55) / len);
        polyPts.push(new THREE.Vector2(cx + dx * shrink, cz + dz * shrink));
      }
    } else {
      // Clean oriented interior behind the placed door if building vector isn't present
      const inward = outwardNormal.clone().negate();
      const right = new THREE.Vector3(-inward.z, 0, inward.x);
      const w = 3.8, d = 6.2;
      const p0 = doorPt.clone().addScaledVector(inward, 0.35).addScaledVector(right, -w);
      const p1 = doorPt.clone().addScaledVector(inward, 0.35).addScaledVector(right,  w);
      const p2 = p1.clone().addScaledVector(inward, d);
      const p3 = p0.clone().addScaledVector(inward, d);
      polyPts = [
        new THREE.Vector2(p0.x, p0.z),
        new THREE.Vector2(p1.x, p1.z),
        new THREE.Vector2(p2.x, p2.z),
        new THREE.Vector2(p3.x, p3.z),
      ];
    }

    // 2. Probe real roof height right above the building center so ceiling sits AS HIGH AS POSSIBLE without bursting through!
    let sumX = 0, sumZ = 0;
    for (const p of polyPts) { sumX += p.x; sumZ += p.y; }
    const midX = sumX / polyPts.length;
    const midZ = sumZ / polyPts.length;
    const roofY = this.engine.pickGroundLocalY(midX, midZ, floorY + 45, 70);
    const ceilingH = Number.isFinite(roofY) && roofY > floorY + 2.6
      ? THREE.MathUtils.clamp((roofY - floorY) - 0.55, 2.55, 9.5)
      : 3.1;

    const houseGroup = new THREE.Group();
    this.rootGroup.add(houseGroup);

    // 3. Exact Polygon Hardwood Floor & Roof-Hugging Drywall Ceiling
    const shape = new THREE.Shape(polyPts);
    const floorGeo = new THREE.ShapeGeometry(shape);
    floorGeo.rotateX(Math.PI / 2); // Shape (x, y) -> Three.js (x, 0, z)
    const floorMat = new THREE.MeshStandardMaterial({ color: '#78350f', roughness: 0.72, metalness: 0.04, side: THREE.DoubleSide });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.position.y = floorY;
    floorMesh.receiveShadow = true;
    houseGroup.add(floorMesh);

    const ceilMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.9, side: THREE.DoubleSide });
    const ceilMesh = new THREE.Mesh(floorGeo, ceilMat);
    ceilMesh.position.y = floorY + ceilingH;
    houseGroup.add(ceilMesh);

    // 4. Perimeter Drywall Walls (leaving an open doorway cutout at the door!)
    const wallMat = new THREE.MeshStandardMaterial({ color: '#f1f5f9', roughness: 0.88, side: THREE.DoubleSide });
    const walls = [];
    for (let i = 0; i < polyPts.length; i++) {
      const a = polyPts[i];
      const b = polyPts[(i + 1) % polyPts.length];
      const segLen = Math.hypot(b.x - a.x, b.y - a.y);
      if (segLen < 0.25) continue;
      const mx = (a.x + b.x) * 0.5;
      const mz = (a.y + b.y) * 0.5;
      const ang = Math.atan2(b.y - a.y, b.x - a.x);

      // Leave clean open doorway gap if this wall segment is right at the door
      const distToDoor = Math.hypot(mx - doorPt.x, mz - doorPt.z);
      if (distToDoor < segLen * 0.55 && segLen > 1.8) {
        const halfGap = 0.62;
        const sideLen = Math.max(0.2, (segLen - halfGap * 2) * 0.5);
        for (const sgn of [-1, 1]) {
          const wMesh = new THREE.Mesh(new THREE.BoxGeometry(sideLen, ceilingH, 0.12), wallMat);
          const off = sgn * (halfGap + sideLen * 0.5);
          wMesh.position.set(mx + Math.cos(ang) * off, floorY + ceilingH * 0.5, mz + Math.sin(ang) * off);
          wMesh.rotation.y = -ang;
          houseGroup.add(wMesh);
          walls.push(wMesh);
        }
        // Transom above doorway
        const transomH = Math.max(0.2, ceilingH - 2.15);
        const transom = new THREE.Mesh(new THREE.BoxGeometry(halfGap * 2, transomH, 0.12), wallMat);
        transom.position.set(mx, floorY + 2.15 + transomH * 0.5, mz);
        transom.rotation.y = -ang;
        houseGroup.add(transom);
      } else {
        const wMesh = new THREE.Mesh(new THREE.BoxGeometry(segLen, ceilingH, 0.12), wallMat);
        wMesh.position.set(mx, floorY + ceilingH * 0.5, mz);
        wMesh.rotation.y = -ang;
        houseGroup.add(wMesh);
        walls.push(wMesh);
      }
    }

    // 5. Warm cozy indoor ceiling light!
    const indoorLight = new THREE.PointLight(0xfff1d6, 2.2, 16);
    indoorLight.position.set(midX, floorY + ceilingH - 0.35, midZ);
    houseGroup.add(indoorLight);

    // 6. Flush Animated Openable Wooden Door + Frame + Brass Handle
    const doorYaw = Math.atan2(outwardNormal.x, outwardNormal.z);
    const doorFrame = new THREE.Group();
    doorFrame.position.set(doorPt.x + outwardNormal.x * 0.05, floorY, doorPt.z + outwardNormal.z * 0.05);
    doorFrame.rotation.y = doorYaw;

    const frameMat = new THREE.MeshStandardMaterial({ color: '#451a03', roughness: 0.78 });
    const jambL = new THREE.Mesh(new THREE.BoxGeometry(0.10, 2.16, 0.18), frameMat);
    jambL.position.set(-0.54, 1.08, 0);
    const jambR = new THREE.Mesh(new THREE.BoxGeometry(0.10, 2.16, 0.18), frameMat);
    jambR.position.set(0.54, 1.08, 0);
    const header = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.12, 0.18), frameMat);
    header.position.set(0, 2.16, 0);
    doorFrame.add(jambL, jambR, header);

    const doorPivot = new THREE.Group();
    doorPivot.position.set(-0.48, 0, 0);
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(0.96, 2.08, 0.06), new THREE.MeshStandardMaterial({ color: '#92400e', roughness: 0.68 }));
    leaf.position.set(0.48, 1.04, 0);
    const handle = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 10), new THREE.MeshStandardMaterial({ color: '#facc15', roughness: 0.25, metalness: 0.85 }));
    handle.position.set(0.84, 1.02, 0.06);
    const handleIn = handle.clone();
    handleIn.position.z = -0.06;
    doorPivot.add(leaf, handle, handleIn);
    doorFrame.add(doorPivot);
    houseGroup.add(doorFrame);

    this.houses.push({
      id: `house_${Date.now()}`,
      group: houseGroup,
      doorPos: doorFrame.position.clone(),
      doorPivot,
      isOpen: false,
      openT: 0,
      floorY,
      ceilingH,
      walls,
      shelves: [],
      lat: doorGeo.latDeg,
      lon: doorGeo.lonDeg,
    });
  }

  _addSeeThroughWindow(house, aimPt, aimDir) {
    // Find nearest interior wall & split it cleanly around a real see-through framed glass opening!
    let bestWall = null;
    let bestDist = 12;
    for (const w of house.walls) {
      const d = w.position.distanceTo(aimPt);
      if (d < bestDist) { bestDist = d; bestWall = w; }
    }
    if (!bestWall) return;

    // Replace solid wall panel with top/bottom/left/right mullions + crystal-clear glass pane!
    const wPos = bestWall.position.clone();
    const wRotY = bestWall.rotation.y;
    const totalW = bestWall.geometry.parameters.width || 3.0;
    const totalH = house.ceilingH;
    const winW = Math.min(1.45, totalW * 0.55);
    const winH = Math.min(1.15, totalH * 0.48);

    house.group.remove(bestWall);
    house.walls = house.walls.filter((x) => x !== bestWall);

    const wallMat = bestWall.material;
    const frameMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.5 });
    const glassMat = new THREE.MeshPhysicalMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.16, roughness: 0.08, transmission: 0.85, depthWrite: false });
    const winGroup = new THREE.Group();
    winGroup.position.set(wPos.x, house.floorY, wPos.z);
    winGroup.rotation.y = wRotY;

    const sideW = Math.max(0.1, (totalW - winW) * 0.5);
    for (const sgn of [-1, 1]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(sideW, totalH, 0.12), wallMat);
      side.position.set(sgn * (winW * 0.5 + sideW * 0.5), totalH * 0.5, 0);
      winGroup.add(side);
    }
    const sillH = 0.92;
    const bot = new THREE.Mesh(new THREE.BoxGeometry(winW, sillH, 0.12), wallMat);
    bot.position.set(0, sillH * 0.5, 0);
    const topH = Math.max(0.15, totalH - (sillH + winH));
    const top = new THREE.Mesh(new THREE.BoxGeometry(winW, topH, 0.12), wallMat);
    top.position.set(0, sillH + winH + topH * 0.5, 0);

    // Crisp see-through window frame + transparent glass!
    const sillBar = new THREE.Mesh(new THREE.BoxGeometry(winW + 0.1, 0.07, 0.18), frameMat);
    sillBar.position.set(0, sillH, 0);
    const topBar = new THREE.Mesh(new THREE.BoxGeometry(winW + 0.1, 0.07, 0.16), frameMat);
    topBar.position.set(0, sillH + winH, 0);
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(winW, winH), glassMat);
    glass.position.set(0, sillH + winH * 0.5, 0);

    winGroup.add(bot, top, sillBar, topBar, glass);
    house.group.add(winGroup);
  }

  _placeRespawnBed(pos, headingRad) {
    const bedGroup = new THREE.Group();
    bedGroup.position.copy(pos);
    bedGroup.rotation.y = -headingRad;
    const wood = new THREE.MeshStandardMaterial({ color: '#78350f', roughness: 0.78 });
    const mattress = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.85 });
    const blanket = new THREE.MeshStandardMaterial({ color: '#2563eb', roughness: 0.88 });

    const frame = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.28, 2.02), wood);
    frame.position.y = 0.22;
    const headB = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.92, 0.10), wood);
    headB.position.set(0, 0.46, -0.98);
    const mat = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.20, 1.92), mattress);
    mat.position.y = 0.44;
    const quilt = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.22, 1.32), blanket);
    quilt.position.set(0, 0.45, 0.28);
    const pillow = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.14, 0.38), mattress);
    pillow.position.set(0, 0.58, -0.68);
    bedGroup.add(frame, headB, mat, quilt, pillow);
    this.rootGroup.add(bedGroup);

    const geo = this.engine.localToGeodetic(pos.x, pos.y, pos.z);
    this.bedSpawn = { lat: geo.latDeg, lon: geo.lonDeg, alt: geo.height };
    try { localStorage.setItem(STORAGE_KEYS.BED_SPAWN, JSON.stringify(this.bedSpawn)); } catch {}
  }

  _placeStorageShelf(pos, headingRad) {
    const shelfGroup = new THREE.Group();
    shelfGroup.position.copy(pos);
    shelfGroup.rotation.y = -headingRad;
    const wood = new THREE.MeshStandardMaterial({ color: '#92400e', roughness: 0.78 });

    for (const sx of [-0.58, 0.58]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.72, 0.40), wood);
      side.position.set(sx, 0.86, 0);
      shelfGroup.add(side);
    }
    const back = new THREE.Mesh(new THREE.BoxGeometry(1.20, 1.72, 0.04), wood);
    back.position.set(0, 0.86, -0.19);
    shelfGroup.add(back);

    for (const sy of [0.16, 0.66, 1.16, 1.68]) {
      const slat = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.05, 0.38), wood);
      slat.position.set(0, sy, 0);
      shelfGroup.add(slat);
    }

    const itemsGroup = new THREE.Group();
    shelfGroup.add(itemsGroup);
    this.rootGroup.add(shelfGroup);

    const rec = { group: shelfGroup, itemsGroup, pos: pos.clone() };
    this._shelves = this._shelves || [];
    this._shelves.push(rec);
    this._refreshAllShelfModels();
  }

  _refreshAllShelfModels() {
    if (!this._shelves) return;
    const ids = [...this.storedItemIds];
    for (const sh of this._shelves) {
      while (sh.itemsGroup.children.length > 0) sh.itemsGroup.remove(sh.itemsGroup.children[0]);
      ids.forEach((id, idx) => {
        const def = BACKPACK_ITEMS.find((b) => b.id === id);
        if (!def) return;
        const row = idx < 4 ? 1.24 : 0.74;
        const col = -0.36 + (idx % 4) * 0.24;
        const cube = new THREE.Mesh(
          new THREE.BoxGeometry(0.14, 0.14, 0.14),
          new THREE.MeshStandardMaterial({ color: def.color, roughness: 0.4, metalness: 0.45 })
        );
        cube.position.set(col, row, 0.02);
        sh.itemsGroup.add(cube);
      });
    }
  }

  _findNearestHouse(maxDist = 18) {
    let best = null, bestD = maxDist;
    for (const h of this.houses) {
      const d = this.player.localPos.distanceTo(h.doorPos);
      if (d < bestD) { bestD = d; best = h; }
    }
    return best;
  }

  findNearbyInteractable() {
    if (this.player.scale > 1.8) return null;
    for (const h of this.houses) {
      if (this.player.localPos.distanceTo(h.doorPos) < 3.6) {
        return { type: 'door', target: h, label: h.isOpen ? '🚪 Close Door (E)' : '🚪 Open Door (E)' };
      }
    }
    for (const sh of this._shelves || []) {
      if (this.player.localPos.distanceTo(sh.pos) < 3.2) {
        return { type: 'shelf', target: sh, label: '🪵 Open Storage Shelf (E)' };
      }
    }
    return null;
  }

  interact(item) {
    if (!item) return false;
    if (item.type === 'door') {
      item.target.isOpen = !item.target.isOpen;
      this.audio?.playToggle(item.target.isOpen);
      return true;
    }
    if (item.type === 'shelf') {
      this.openShelfModal();
      return true;
    }
    return false;
  }

  openShelfModal() {
    if (!this.elShelfModal || !this.elShelfList) return;
    this.elShelfList.innerHTML = '';
    for (const def of BACKPACK_ITEMS) {
      const onShelf = this.storedItemIds.has(def.id);
      const row = document.createElement('div');
      row.className = 'poi-row';
      row.innerHTML = `
        <div class="poi-info">
          <span style="font-size:18px;">${def.icon}</span>
          <div><strong>${def.label}</strong><small>${onShelf ? 'Stored on Shelf' : 'In your Backpack'}</small></div>
        </div>
        <button class="poi-go-btn" type="button">${onShelf ? 'Take to Pack' : 'Store on Shelf'}</button>
      `;
      row.querySelector('button').addEventListener('click', () => {
        if (this.storedItemIds.has(def.id)) this.storedItemIds.delete(def.id);
        else this.storedItemIds.add(def.id);
        this._saveShelfItems();
        this.openShelfModal();
      });
      this.elShelfList.appendChild(row);
    }
    this.elShelfModal.classList.remove('hidden');
    this.callbacks.onModalToggle?.(true);
  }

  closeShelfModal() {
    this.elShelfModal?.classList.add('hidden');
    this.callbacks.onModalToggle?.(false);
  }

  update(dt) {
    const safeDt = Math.min(dt, 0.05);

    // Smoothly swing open/close all house doors
    for (const h of this.houses) {
      h.openT = THREE.MathUtils.lerp(h.openT, h.isOpen ? 1 : 0, Math.min(1, safeDt * 8));
      h.doorPivot.rotation.y = -h.openT * (Math.PI * 0.56);
    }

    // Update ghost placement preview cursor while in build mode
    if (this.buildMode) {
      const cam = this.engine.camera;
      const origin = new THREE.Vector3();
      const dir = new THREE.Vector3();
      cam.getWorldPosition(origin);
      cam.getWorldDirection(dir);
      if (this.buildMode === 'door') {
        const hit = this.engine.pickRay3D(origin, dir, 14);
        if (hit) {
          this.previewMesh.visible = true;
          this.previewMesh.position.set(hit.point.x, this.player.localPos.y + 1.08, hit.point.z);
          const n = hit.face?.normal ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld).setY(0).normalize() : dir.clone().setY(0).negate().normalize();
          this.previewMesh.rotation.set(0, Math.atan2(n.x, n.z), 0);
        } else {
          this.previewMesh.visible = false;
        }
      } else {
        this.previewMesh.visible = true;
        const sinH = Math.sin(this.player.headingRad);
        const cosH = Math.cos(this.player.headingRad);
        this.previewMesh.position.set(
          this.player.localPos.x + sinH * 1.9,
          this.player.localPos.y + (this.buildMode === 'window' ? 1.5 : 0.85),
          this.player.localPos.z - cosH * 1.9
        );
        this.previewMesh.rotation.set(0, -this.player.headingRad, 0);
      }
    }
  }
}
