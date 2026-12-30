/**
 * WalkTheWorld V2 — Real 3D Physics Explorer Backpack
 *
 *   - Smooth take-off & open animation in BOTH 3rd-person and 1st-person views, filling the viewport!
 *   - Real 3D rigid-body settling & item-to-item collision physics inside the open backpack cavity
 *   - Contains ONLY the 8 real clickable 3D tools & weapons (zero filler items!):
 *       drone, jetpack, spraycan, door, pistol, smg, rifle, shotgun
 *   - Clicking the 3D Drone plays a full 3D take-out & set-down animation on the ground in front of you!
 *   - Clicking works reliably at ALL scales via exact Three.js raycasting + screen-space projection fallback
 */

import * as THREE from 'three';
import { buildDroneMeshV2 } from './multiplayer.js?v=6';

export const BACKPACK_ITEMS = [
  { id: 'drone',    label: 'FPV Drone',        icon: '🛸', color: '#38bdf8', radius: 0.088, home: [-0.12, 0.06, -0.02] },
  { id: 'jetpack',  label: 'Fly Jetpack',      icon: '🚀', color: '#f59e0b', radius: 0.080, home: [ 0.12, 0.06, -0.02] },
  { id: 'spraycan', label: 'Graffiti Spray',   icon: '🎨', color: '#ec4899', radius: 0.068, home: [-0.13, 0.05,  0.10] },
  { id: 'door',     label: 'House Door Kit',   icon: '🚪', color: '#a16207', radius: 0.075, home: [ 0.13, 0.05,  0.10] },
  { id: 'pistol',   label: 'Pistol',           icon: '🔫', color: '#94a3b8', radius: 0.068, home: [-0.13, 0.05, -0.14] },
  { id: 'smg',      label: 'SMG',              icon: '🔫', color: '#64748b', radius: 0.074, home: [ 0.00, 0.05, -0.14] },
  { id: 'rifle',    label: 'Semi-Auto Rifle',  icon: '🎯', color: '#475569', radius: 0.080, home: [ 0.13, 0.05, -0.14] },
  { id: 'shotgun',  label: 'Pump Shotgun',     icon: '💥', color: '#b45309', radius: 0.080, home: [ 0.00, 0.05,  0.12] },
];

function buildBackpackItemMesh(id) {
  const g = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.35, metalness: 0.72 });
  const dark = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.4, metalness: 0.6 });
  const wood = new THREE.MeshStandardMaterial({ color: '#92400e', roughness: 0.7, metalness: 0.06 });

  if (id === 'drone') {
    const d = buildDroneMeshV2('#38bdf8');
    d.scale.setScalar(0.46);
    g.add(d);
  } else if (id === 'jetpack') {
    const tankMat = new THREE.MeshStandardMaterial({ color: '#f59e0b', roughness: 0.35, metalness: 0.55 });
    for (const sx of [-0.036, 0.036]) {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.14, 12), tankMat);
      tank.position.set(sx, 0, 0);
      g.add(tank);
      const noz = new THREE.Mesh(new THREE.ConeGeometry(0.024, 0.035, 10), dark);
      noz.position.set(sx, -0.085, 0);
      g.add(noz);
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.07, 0.03), metal);
    g.add(bridge);
  } else if (id === 'spraycan') {
    const can = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.13, 14), new THREE.MeshStandardMaterial({ color: '#ec4899', roughness: 0.3, metalness: 0.4 }));
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.03, 0.025, 12), new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.5 }));
    cap.position.y = 0.078;
    const noz = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.016, 8), dark);
    noz.position.y = 0.095;
    g.add(can, cap, noz);
  } else if (id === 'door') {
    const panel = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.15, 0.018), wood);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.165, 0.010), new THREE.MeshStandardMaterial({ color: '#451a03', roughness: 0.8 }));
    frame.position.z = -0.004;
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.011, 8, 8), new THREE.MeshStandardMaterial({ color: '#facc15', roughness: 0.25, metalness: 0.85 }));
    knob.position.set(0.032, 0, 0.015);
    g.add(panel, frame, knob);
  } else if (id === 'pistol') {
    const slide = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.032, 0.13), metal);
    slide.position.set(0, 0.018, 0);
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.072, 0.034), dark);
    grip.position.set(0, -0.028, 0.042);
    grip.rotation.x = 0.22;
    g.add(slide, grip);
  } else if (id === 'smg') {
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.045, 0.16), metal);
    const mag = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.085, 0.024), dark);
    mag.position.set(0, -0.05, -0.015);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.06, 8), dark);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.006, -0.105);
    g.add(body, mag, barrel);
  } else if (id === 'rifle') {
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.038, 0.17), metal);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.008, 0.09, 8), dark);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.006, -0.12);
    const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.065, 8), dark);
    scope.rotation.x = Math.PI / 2;
    scope.position.set(0, 0.032, -0.01);
    g.add(body, barrel, scope);
  } else if (id === 'shotgun') {
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.030, 0.040, 0.15), metal);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.010, 0.11, 8), dark);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.008, -0.11);
    const pump = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.030, 0.065), wood);
    pump.position.set(0, -0.008, -0.085);
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.048, 0.08), wood);
    stock.position.set(0, -0.006, 0.09);
    g.add(body, barrel, pump, stock);
  }
  return g;
}

export class Backpack3DV2 {
  constructor(engine, player, audio = null, callbacks = {}) {
    this.engine = engine;
    this.player = player;
    this.audio = audio;
    this.callbacks = callbacks;

    // States: 'closed' | 'opening' | 'open' | 'closing' | 'deploying_drone'
    this.state = 'closed';
    this.animT = 0;
    this.deployT = 0;
    this.hoveredId = null;
    this.storedOnShelfIds = new Set();

    // Dedicated scene group anchored cleanly in front of camera when opened (zero depth clipping!)
    this.root = new THREE.Group();
    this.root.visible = false;
    this.engine.scene.add(this.root);

    this._buildBagGeometry();
    this._buildItems();

    // Standalone 3D drone mesh used during the smooth ground set-down animation!
    this.deployDroneMesh = buildDroneMeshV2('#38bdf8');
    this.deployDroneMesh.visible = false;
    this.engine.scene.add(this.deployDroneMesh);
    this._deployStartPos = new THREE.Vector3();
    this._deployEndPos = new THREE.Vector3();

    this._raycaster = new THREE.Raycaster();
    this._pointerNdc = new THREE.Vector2();
    this._tmpV = new THREE.Vector3();
    this._tmpForward = new THREE.Vector3();
    this._tmpRight = new THREE.Vector3();
    this._tmpUp = new THREE.Vector3();

    // Hover tooltip DOM pill (tiny floating label only when hovering a 3D item!)
    this.elTooltip = document.getElementById('backpackHoverTip');
    this._bindPointer();
  }

  _buildBagGeometry() {
    const bagMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.78, metalness: 0.08 });
    const innerMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.88, metalness: 0.04 });
    const trimMat = new THREE.MeshStandardMaterial({ color: '#38bdf8', roughness: 0.35, metalness: 0.35, emissive: '#0284c7', emissiveIntensity: 0.25 });

    // Open-top rigid explorer pack box: width 0.50m, depth 0.44m, wall height 0.22m
    this.bagBody = new THREE.Group();
    this.root.add(this.bagBody);

    const floor = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.025, 0.44), innerMat);
    floor.position.set(0, -0.015, 0);
    this.bagBody.add(floor);

    const wallBack = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.22, 0.028), bagMat);
    wallBack.position.set(0, 0.10, -0.22);
    const wallFront = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.15, 0.028), bagMat);
    wallFront.position.set(0, 0.065, 0.22);
    const wallL = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.20, 0.44), bagMat);
    wallL.position.set(-0.25, 0.09, 0);
    const wallR = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.20, 0.44), bagMat);
    wallR.position.set(0.25, 0.09, 0);
    const trim = new THREE.Mesh(new THREE.BoxGeometry(0.51, 0.018, 0.45), trimMat);
    trim.position.set(0, 0.01, 0);
    this.bagBody.add(wallBack, wallFront, wallL, wallR, trim);

    // Hinged top lid that flips smoothly open behind the bag!
    this.lidPivot = new THREE.Group();
    this.lidPivot.position.set(0, 0.21, -0.22);
    const lid = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.03, 0.44), bagMat);
    lid.position.set(0, 0.015, 0.22);
    const zipper = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.012, 0.016), trimMat);
    zipper.position.set(0, 0.032, 0.42);
    this.lidPivot.add(lid, zipper);
    this.bagBody.add(this.lidPivot);

    // Soft built-in warm LED light inside the open backpack so items are ALWAYS crystal clear even at midnight!
    this.bagLight = new THREE.PointLight(0xe0f2fe, 1.4, 2.5);
    this.bagLight.position.set(0, 0.42, 0.12);
    this.bagBody.add(this.bagLight);
  }

  _buildItems() {
    this.items = [];
    for (const def of BACKPACK_ITEMS) {
      const mesh = buildBackpackItemMesh(def.id);
      mesh.userData.backpackItemId = def.id;
      mesh.traverse((c) => { c.userData.backpackItemId = def.id; });
      this.bagBody.add(mesh);

      // Subtle glowing selection halo ring under each item
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(def.radius * 0.72, def.radius * 0.94, 24),
        new THREE.MeshBasicMaterial({ color: def.color, transparent: true, opacity: 0.25, side: THREE.DoubleSide })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(def.home[0], 0.004, def.home[2]);
      this.bagBody.add(ring);

      this.items.push({
        def,
        mesh,
        ring,
        pos: new THREE.Vector3(def.home[0], def.home[1] + 0.08, def.home[2]),
        vel: new THREE.Vector3(0, 0, 0),
        rotY: (Math.random() - 0.5) * 0.4,
      });
    }
  }

  setStoredItems(idsSet) {
    this.storedOnShelfIds = new Set(idsSet || []);
    for (const it of this.items) {
      const vis = !this.storedOnShelfIds.has(it.def.id);
      it.mesh.visible = vis;
      it.ring.visible = vis;
    }
  }

  isOpen() {
    return this.state !== 'closed';
  }

  toggle() {
    if (this.state === 'deploying_drone') return;
    if (this.state === 'closed' || this.state === 'closing') {
      this.open();
    } else {
      this.close();
    }
  }

  open() {
    if (this.state === 'deploying_drone') return;
    this.state = 'opening';
    this.animT = 0;
    this.root.visible = true;
    this.player.avatar.setBackpackVisible(false);
    // Drop items slightly from top with playful rigid-body bounce!
    for (const it of this.items) {
      it.pos.set(
        it.def.home[0] + (Math.random() - 0.5) * 0.03,
        0.16 + Math.random() * 0.09,
        it.def.home[2] + (Math.random() - 0.5) * 0.03
      );
      it.vel.set((Math.random() - 0.5) * 0.18, -0.1, (Math.random() - 0.5) * 0.18);
    }
    this.audio?.playToggle(true);
    if (document.pointerLockElement) document.exitPointerLock?.();
    this.callbacks.onStateChange?.(true);
  }

  close() {
    if (this.state === 'closed' || this.state === 'deploying_drone') return;
    this.state = 'closing';
    this.animT = 0;
    this.hoveredId = null;
    this.elTooltip?.classList.add('hidden');
    this.audio?.playToggle(false);
    this.callbacks.onStateChange?.(false);
  }

  _bindPointer() {
    const dom = this.engine.renderer.domElement;
    let downX = 0, downY = 0;

    dom.addEventListener('pointermove', (e) => {
      if (this.state !== 'open') return;
      const hitId = this._pickItemAtClient(e.clientX, e.clientY);
      this.hoveredId = hitId;
      dom.style.cursor = hitId ? 'pointer' : '';
      if (this.elTooltip) {
        if (hitId) {
          const def = BACKPACK_ITEMS.find((b) => b.id === hitId);
          this.elTooltip.textContent = `${def.icon} ${def.label} — Click to use`;
          this.elTooltip.style.left = `${Math.min(window.innerWidth - 220, e.clientX + 14)}px`;
          this.elTooltip.style.top = `${Math.max(54, e.clientY - 36)}px`;
          this.elTooltip.classList.remove('hidden');
        } else {
          this.elTooltip.classList.add('hidden');
        }
      }
    });

    dom.addEventListener('pointerdown', (e) => {
      if (this.state !== 'open') return;
      downX = e.clientX;
      downY = e.clientY;
    });

    dom.addEventListener('pointerup', (e) => {
      if (this.state !== 'open') return;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 18) return;
      const hitId = this._pickItemAtClient(e.clientX, e.clientY);
      if (hitId) {
        e.stopPropagation();
        this._selectItem(hitId);
      }
    });
  }

  _pickItemAtClient(clientX, clientY) {
    const rect = this.engine.renderer.domElement.getBoundingClientRect();
    this._pointerNdc.x = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    this._pointerNdc.y = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;

    // 1. Exact Three.js 3D raycast against every visible item mesh
    this._raycaster.setFromCamera(this._pointerNdc, this.engine.camera);
    const meshes = [];
    for (const it of this.items) {
      if (it.mesh.visible) meshes.push(it.mesh);
    }
    const hits = this._raycaster.intersectObjects(meshes, true);
    if (hits.length > 0) {
      const id = hits[0].object?.userData?.backpackItemId;
      if (id) return id;
    }

    // 2. Generous screen-space projection fallback (guarantees effortless tapping on mobile & all scales!)
    let bestId = null;
    let bestPx = 52;
    for (const it of this.items) {
      if (!it.mesh.visible) continue;
      it.mesh.getWorldPosition(this._tmpV);
      this._tmpV.project(this.engine.camera);
      if (this._tmpV.z > 1) continue;
      const sx = rect.left + (this._tmpV.x * 0.5 + 0.5) * rect.width;
      const sy = rect.top + (-this._tmpV.y * 0.5 + 0.5) * rect.height;
      const d = Math.hypot(clientX - sx, clientY - sy);
      if (d < bestPx) {
        bestPx = d;
        bestId = it.def.id;
      }
    }
    return bestId;
  }

  _selectItem(id) {
    this.elTooltip?.classList.add('hidden');
    this.engine.renderer.domElement.style.cursor = '';

    if (id === 'drone') {
      // Smooth 3D Drone Take-Out & Set-Down Animation!
      const droneItem = this.items.find((i) => i.def.id === 'drone');
      if (droneItem) {
        droneItem.mesh.getWorldPosition(this._deployStartPos);
      } else {
        this._deployStartPos.copy(this.root.position);
      }
      const sinH = Math.sin(this.player.headingRad);
      const cosH = Math.cos(this.player.headingRad);
      const s = this.player.scale;
      this._deployEndPos.set(
        this.player.localPos.x + sinH * 1.45 * s,
        this.player.localPos.y + 0.08 * s,
        this.player.localPos.z - cosH * 1.45 * s
      );
      this.deployDroneMesh.position.copy(this._deployStartPos);
      this.deployDroneMesh.scale.setScalar(Math.max(1, s));
      this.deployDroneMesh.visible = true;
      this.state = 'deploying_drone';
      this.deployT = 0;
      this.audio?.playToggle(true);
      return;
    }

    this.close();
    this.callbacks.onSelectItem?.(id);
  }

  update(dt) {
    if (this.state === 'closed') return;
    const safeDt = Math.min(dt, 0.05);
    const cam = this.engine.camera;
    const s = Math.max(1, this.player.scale);

    // Position the 3D backpack cleanly in front of the camera (works identically in BOTH 3P & 1P and at ALL scales!)
    cam.getWorldDirection(this._tmpForward);
    this._tmpRight.crossVectors(this._tmpForward, cam.up).normalize();
    this._tmpUp.crossVectors(this._tmpRight, this._tmpForward).normalize();

    const bagScale = s * 1.05;
    const openDist = 0.84 * bagScale;
    const startOffset = this.player.viewMode === '1p' ? -0.42 * bagScale : -0.58 * bagScale;

    let openFactor = 1;
    if (this.state === 'opening') {
      this.animT = Math.min(1, this.animT + safeDt / 0.45);
      openFactor = 1 - Math.pow(1 - this.animT, 3);
      if (this.animT >= 1) this.state = 'open';
    } else if (this.state === 'closing') {
      this.animT = Math.min(1, this.animT + safeDt / 0.32);
      openFactor = 1 - this.animT * this.animT;
      if (this.animT >= 1) {
        this.state = 'closed';
        this.root.visible = false;
        this.player.avatar.setBackpackVisible(true);
        return;
      }
    } else if (this.state === 'deploying_drone') {
      this.deployT = Math.min(1, this.deployT + safeDt / 0.95);
      const u = this.deployT;
      const ease = u * u * (3 - 2 * u);
      openFactor = Math.max(0, 1 - u * 1.4);

      // Arc the 3D drone cleanly out of the backpack and gently set it down on the ground in front of you!
      this.deployDroneMesh.position.lerpVectors(this._deployStartPos, this._deployEndPos, ease);
      this.deployDroneMesh.position.y += Math.sin(u * Math.PI) * 0.65 * s;
      this.deployDroneMesh.rotation.set(0, -this.player.headingRad + (1 - ease) * 1.2, 0);
      for (const prop of this.deployDroneMesh.userData.props || []) {
        prop.rotation.z += safeDt * (10 + u * 35);
      }

      if (this.deployT >= 1) {
        this.deployDroneMesh.visible = false;
        this.root.visible = false;
        this.state = 'closed';
        this.player.avatar.setBackpackVisible(true);
        this.callbacks.onStateChange?.(false);
        this.callbacks.onSelectItem?.('drone', this._deployEndPos.clone());
        return;
      }
    }

    // Smooth take-off arc from below-right into full-screen top-down inspection angle!
    const sideOff = (1 - openFactor) * 0.36 * bagScale;
    const vertOff = THREE.MathUtils.lerp(startOffset, -0.05 * bagScale, openFactor);
    const dist = THREE.MathUtils.lerp(openDist * 1.35, openDist, openFactor);

    this.root.position
      .copy(cam.position)
      .addScaledVector(this._tmpForward, dist)
      .addScaledVector(this._tmpRight, sideOff)
      .addScaledVector(this._tmpUp, vertOff);
    this.root.scale.setScalar(bagScale);

    // Orient bag cavity squarely toward the camera with a comfortable 58 deg open viewing tilt!
    this.root.quaternion.copy(cam.quaternion);
    this.bagBody.rotation.set(THREE.MathUtils.lerp(0.1, 1.02, openFactor), 0, 0);
    this.lidPivot.rotation.x = -openFactor * 2.18;

    // 3D Rigid-Body Physics Step inside the open backpack cavity (gravity + floor bounce + walls + item collisions!)
    const g = -3.8;
    const halfX = 0.20, halfZ = 0.17;
    for (let i = 0; i < this.items.length; i++) {
      const a = this.items[i];
      if (!a.mesh.visible) continue;
      if (this.state === 'deploying_drone' && a.def.id === 'drone') {
        a.mesh.visible = false;
        continue;
      }
      a.vel.y += g * safeDt;
      // Gentle homing attraction so items never pile on top of each other permanently
      a.vel.x += (a.def.home[0] - a.pos.x) * 2.4 * safeDt;
      a.vel.z += (a.def.home[2] - a.pos.z) * 2.4 * safeDt;
      a.vel.multiplyScalar(Math.pow(0.18, safeDt));
      a.pos.addScaledVector(a.vel, safeDt);

      // Floor collision
      const minY = a.def.home[1];
      if (a.pos.y < minY) {
        a.pos.y = minY;
        if (a.vel.y < -0.12) a.vel.y = -a.vel.y * 0.28;
        else a.vel.y = 0;
      }
      // Bag wall constraints
      a.pos.x = THREE.MathUtils.clamp(a.pos.x, -halfX, halfX);
      a.pos.z = THREE.MathUtils.clamp(a.pos.z, -halfZ, halfZ);

      // Item-to-item 3D sphere separation
      for (let j = i + 1; j < this.items.length; j++) {
        const b = this.items[j];
        if (!b.mesh.visible) continue;
        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const distXZ = Math.hypot(dx, dz) || 1e-4;
        const minSep = (a.def.radius + b.def.radius) * 0.78;
        if (distXZ < minSep) {
          const push = (minSep - distXZ) * 0.5;
          const nx = dx / distXZ, nz = dz / distXZ;
          a.pos.x -= nx * push; a.pos.z -= nz * push;
          b.pos.x += nx * push; b.pos.z += nz * push;
        }
      }

      const isHover = this.hoveredId === a.def.id;
      const hoverLift = isHover ? 0.032 : 0;
      a.mesh.position.set(a.pos.x, a.pos.y + hoverLift, a.pos.z);
      a.mesh.scale.setScalar(isHover ? 1.16 : 1.0);
      a.rotY += safeDt * (isHover ? 1.6 : 0.15);
      a.mesh.rotation.set(0, a.rotY, 0);
      a.ring.position.set(a.pos.x, 0.005, a.pos.z);
      a.ring.material.opacity = isHover ? 0.85 : 0.24;
    }
  }
}
