/**
 * WalkTheWorld V2 — Upgraded PBR Articulated 3D Human Character (180 cm)
 *
 *   - Smooth CapsuleGeometry + PBR MeshStandardMaterial with soft shadows
 *   - Exact 2-bone analytical leg IK when crouching (boots stay 100% planted on ground!)
 *   - Realistic Right-Hook single-arm punch animation, forward-crawl swimming & seated vehicle pose
 *   - Full lower body visible when looking down in 1st-person view (head hidden cleanly in 1P!)
 *   - Google Profile Photo Face cleanly applied with ZERO nose/sunglasses poking out
 *   - FPV Pilot Mode: equips FPV goggles + held dual-stick radio controller when flying drone!
 *   - Big-Player Foot Fade: hides boots/lower legs when looming over smaller players
 *   - Held 3D Weapons (Pistol, SMG, Semi-Auto Rifle, Pump Shotgun) & floating multiplayer nametag
 */

import * as THREE from 'three';

function matPbr(hex, roughness = 0.72, metalness = 0.05) {
  return new THREE.MeshStandardMaterial({ color: hex, roughness, metalness });
}

export class HumanAvatarV2 {
  constructor(scene, { jacketColor = '#2563eb', name = '' } = {}) {
    this.scene = scene;
    this.root = new THREE.Group();
    this.pelvis = new THREE.Group();
    this.root.add(this.pelvis);

    const skinMat = matPbr('#e6b89c', 0.62, 0.02);
    const hairMat = matPbr('#2a1d15', 0.85, 0.02);
    this.jacketMat = matPbr(jacketColor, 0.74, 0.05);
    const pantsMat = matPbr('#1e293b', 0.82, 0.03);
    const bootMat = matPbr('#0f172a', 0.55, 0.12);
    const soleMat = matPbr('#e2e8f0', 0.75, 0.02);
    const packMat = matPbr('#1e2d42', 0.72, 0.08);
    const trimMat = matPbr('#38bdf8', 0.35, 0.35);

    const addShadow = (m) => {
      m.castShadow = true;
      m.receiveShadow = true;
      return m;
    };

    // 1. Torso & Shoulders (relative to pelvis at Y = 0.94 m)
    this.torsoGroup = new THREE.Group();
    this.pelvis.add(this.torsoGroup);

    const chest = addShadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.145, 0.28, 6, 12), this.jacketMat));
    chest.scale.set(1.18, 1.0, 0.78);
    chest.position.set(0, 0.27, 0);
    this.torsoGroup.add(chest);

    const belt = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.155, 0.055, 14), bootMat));
    belt.scale.set(1.08, 1.0, 0.78);
    belt.position.set(0, 0.04, 0);
    this.torsoGroup.add(belt);

    // Worn Explorer Backpack on back (+Z = behind character when facing -Z; hidden when taken off!)
    this.backpackGroup = new THREE.Group();
    const pack = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.40, 0.16), packMat));
    pack.position.set(0, 0.28, 0.17);
    this.backpackGroup.add(pack);
    const packStripe = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.028, 0.016), trimMat);
    packStripe.position.set(0, 0.17, 0.254);
    this.backpackGroup.add(packStripe);
    this.torsoGroup.add(this.backpackGroup);

    // 2. Head & Neck (hidden in 1P so looking down shows your whole body with zero head clip!)
    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 0.56, 0);
    this.torsoGroup.add(this.headGroup);

    const neck = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.058, 0.09, 10), skinMat));
    neck.position.set(0, 0.02, 0);
    this.headGroup.add(neck);

    const head = addShadow(new THREE.Mesh(new THREE.SphereGeometry(0.115, 16, 14), skinMat));
    head.scale.set(0.92, 1.08, 0.98);
    head.position.set(0, 0.16, 0);
    this.headGroup.add(head);

    const hair = addShadow(new THREE.Mesh(new THREE.SphereGeometry(0.121, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), hairMat));
    hair.scale.set(0.94, 1.06, 1.0);
    hair.position.set(0, 0.17, 0.012);
    this.headGroup.add(hair);

    // Default sunglasses (automatically hidden when Google profile photo face OR FPV goggles active so NOTHING pokes out!)
    this.shadesMesh = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.042, 0.03), bootMat);
    this.shadesMesh.position.set(0, 0.17, -0.105);
    this.headGroup.add(this.shadesMesh);

    // Google Profile Photo Face Overlay (clean circular medallion flush in front of face — ZERO poking geometry!)
    this.photoFaceMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 1.0 });
    this.photoFaceMesh = new THREE.Mesh(new THREE.CircleGeometry(0.096, 24), this.photoFaceMat);
    this.photoFaceMesh.position.set(0, 0.158, -0.116);
    this.photoFaceMesh.rotation.y = Math.PI; // Faces -Z (forward)!
    this.photoFaceMesh.visible = false;
    this.headGroup.add(this.photoFaceMesh);

    // FPV Pilot Goggles (visible while flying an FPV drone!)
    this.fpvGogglesGroup = new THREE.Group();
    const goggleBody = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.075, 0.085), matPbr('#111827', 0.35, 0.4));
    goggleBody.position.set(0, 0.172, -0.122);
    this.fpvGogglesGroup.add(goggleBody);
    const goggleVisor = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.045, 0.015), new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
    goggleVisor.position.set(0, 0.172, -0.166);
    this.fpvGogglesGroup.add(goggleVisor);
    const goggleStrap = new THREE.Mesh(new THREE.TorusGeometry(0.116, 0.012, 8, 20), matPbr('#0f172a', 0.7, 0.1));
    goggleStrap.rotation.x = Math.PI / 2;
    goggleStrap.position.set(0, 0.172, 0.0);
    this.fpvGogglesGroup.add(goggleStrap);
    const goggleAnt = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.08, 6), matPbr('#ef4444', 0.4, 0.4));
    goggleAnt.position.set(0.082, 0.225, -0.122);
    this.fpvGogglesGroup.add(goggleAnt);
    this.fpvGogglesGroup.visible = false;
    this.headGroup.add(this.fpvGogglesGroup);

    // Held FPV Radio Transmitter Controller (visible in front of chest while flying drone!)
    this.fpvControllerGroup = new THREE.Group();
    this.fpvControllerGroup.position.set(0, 0.20, -0.34);
    const rcBox = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.045, 0.14), matPbr('#1e293b', 0.45, 0.35));
    this.fpvControllerGroup.add(rcBox);
    const rcScreen = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.006, 0.05), new THREE.MeshBasicMaterial({ color: 0x22d3ee }));
    rcScreen.position.set(0, 0.024, 0.02);
    this.fpvControllerGroup.add(rcScreen);
    for (const sx of [-0.072, 0.072]) {
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.036, 6), matPbr('#e2e8f0', 0.3, 0.7));
      stick.position.set(sx, 0.038, -0.01);
      this.fpvControllerGroup.add(stick);
    }
    this.fpvControllerGroup.visible = false;
    this.torsoGroup.add(this.fpvControllerGroup);

    // 3. Articulated Arms (Upper + Forearm + Hand)
    const buildArm = (side) => {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.215, 0.45, 0);
      this.torsoGroup.add(shoulder);

      const upper = addShadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.050, 0.22, 5, 10), this.jacketMat));
      upper.position.set(0, -0.14, 0);
      shoulder.add(upper);

      const elbow = new THREE.Group();
      elbow.position.set(0, -0.28, 0);
      shoulder.add(elbow);

      const fore = addShadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.042, 0.21, 5, 10), this.jacketMat));
      fore.position.set(0, -0.13, 0);
      elbow.add(fore);

      const hand = addShadow(new THREE.Mesh(new THREE.SphereGeometry(0.044, 10, 10), skinMat));
      hand.position.set(0, -0.27, 0);
      elbow.add(hand);

      return { shoulder, elbow, hand };
    };
    this.armL = buildArm(-1);
    this.armR = buildArm(1);

    // Held 3D Weapon Mount on right hand
    this.weaponMount = new THREE.Group();
    this.weaponMount.position.set(0, -0.27, -0.04);
    this.armR.elbow.add(this.weaponMount);
    this._weaponMeshes = this._buildWeaponMeshes();
    this.activeWeaponId = 'fists';

    // 4. Articulated Legs (Hip -> Thigh (0.45m) -> Knee -> Shin (0.43m) -> Boot (0.06m))
    const buildLeg = (side) => {
      const hip = new THREE.Group();
      hip.position.set(side * 0.10, 0, 0);
      this.pelvis.add(hip);

      const thigh = addShadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.066, 0.32, 5, 10), pantsMat));
      thigh.position.set(0, -0.225, 0);
      hip.add(thigh);

      const knee = new THREE.Group();
      knee.position.set(0, -0.45, 0);
      hip.add(knee);

      const shin = addShadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.052, 0.31, 5, 10), pantsMat));
      shin.position.set(0, -0.215, 0);
      knee.add(shin);

      const boot = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.085, 0.23), bootMat));
      boot.position.set(0, -0.43, -0.04);
      knee.add(boot);

      const sole = new THREE.Mesh(new THREE.BoxGeometry(0.104, 0.022, 0.238), soleMat);
      sole.position.set(0, -0.478, -0.04);
      knee.add(sole);

      return { hip, knee, shin, boot, sole };
    };
    this.legL = buildLeg(-1);
    this.legR = buildLeg(1);

    this.pelvis.position.y = 0.94;
    this.scene.add(this.root);

    this.firstPerson = false;
    this.hasPhotoFace = false;
    this.fpvPilotMode = false;
    this._photoUrl = '';
    this.nameTagSprite = null;
    if (name) this.setNameTag(name);
  }

  _buildWeaponMeshes() {
    const gunMetal = matPbr('#1e293b', 0.38, 0.72);
    const darkMetal = matPbr('#0f172a', 0.32, 0.80);
    const woodMat = matPbr('#78350f', 0.72, 0.06);
    const meshes = {};

    // Pistol
    const pistol = new THREE.Group();
    const pSlide = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.052, 0.22), gunMetal);
    pSlide.position.set(0, 0.03, -0.08);
    const pGrip = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.11, 0.055), darkMetal);
    pGrip.position.set(0, -0.04, 0.0);
    pGrip.rotation.x = 0.2;
    pistol.add(pSlide, pGrip);
    pistol.visible = false;
    this.weaponMount.add(pistol);
    meshes.pistol = pistol;

    // SMG
    const smg = new THREE.Group();
    const sBody = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.075, 0.38), gunMetal);
    sBody.position.set(0, 0.03, -0.14);
    const sMag = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.18, 0.042), darkMetal);
    sMag.position.set(0, -0.08, -0.17);
    sMag.rotation.x = -0.14;
    const sBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.14, 8), darkMetal);
    sBarrel.rotation.x = Math.PI / 2;
    sBarrel.position.set(0, 0.035, -0.38);
    smg.add(sBody, sMag, sBarrel);
    smg.visible = false;
    this.weaponMount.add(smg);
    meshes.smg = smg;

    // Semi-Auto Rifle
    const rifle = new THREE.Group();
    const rBody = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.072, 0.56), gunMetal);
    rBody.position.set(0, 0.03, -0.22);
    const rBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.32, 8), darkMetal);
    rBarrel.rotation.x = Math.PI / 2;
    rBarrel.position.set(0, 0.04, -0.62);
    const rStock = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.09, 0.22), darkMetal);
    rStock.position.set(0, 0.01, 0.14);
    const rScope = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.16, 8), darkMetal);
    rScope.rotation.x = Math.PI / 2;
    rScope.position.set(0, 0.09, -0.18);
    rifle.add(rBody, rBarrel, rStock, rScope);
    rifle.visible = false;
    this.weaponMount.add(rifle);
    meshes.rifle = rifle;

    // Pump Shotgun
    const shotgun = new THREE.Group();
    const gBody = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.075, 0.44), gunMetal);
    gBody.position.set(0, 0.03, -0.18);
    const gBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.46, 8), darkMetal);
    gBarrel.rotation.x = Math.PI / 2;
    gBarrel.position.set(0, 0.045, -0.56);
    const gPump = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.055, 0.18), woodMat);
    gPump.position.set(0, 0.015, -0.44);
    const gStock = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.095, 0.24), woodMat);
    gStock.position.set(0, 0.0, 0.12);
    gStock.rotation.x = -0.12;
    shotgun.add(gBody, gBarrel, gPump, gStock);
    shotgun.visible = false;
    this.weaponMount.add(shotgun);
    meshes.shotgun = shotgun;

    return meshes;
  }

  setJacketColor(hex) {
    if (hex) this.jacketMat.color.set(hex);
  }

  setEquippedWeapon(weaponId) {
    this.activeWeaponId = weaponId || 'fists';
    for (const [id, mesh] of Object.entries(this._weaponMeshes)) {
      mesh.visible = id === this.activeWeaponId;
    }
  }

  setBackpackVisible(v) {
    this.backpackGroup.visible = Boolean(v);
  }

  setFpvPilotMode(active) {
    this.fpvPilotMode = Boolean(active);
    this.fpvGogglesGroup.visible = this.fpvPilotMode && !this.firstPerson;
    this.fpvControllerGroup.visible = this.fpvPilotMode;
    this._syncFaceOverlays();
  }

  setFirstPersonMode(is1p) {
    this.firstPerson = Boolean(is1p);
    this.headGroup.visible = !this.firstPerson;
    this.fpvGogglesGroup.visible = this.fpvPilotMode && !this.firstPerson;
  }

  /**
   * Apply a Google Profile Photo cleanly onto the avatar's face (ZERO nose/shades poking through!).
   */
  setProfilePhoto(url) {
    const clean = String(url || '').trim();
    if (clean === this._photoUrl) return;
    this._photoUrl = clean;
    if (!clean) {
      this.hasPhotoFace = false;
      this.photoFaceMesh.visible = false;
      this._syncFaceOverlays();
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = 128;
      c.height = 128;
      const ctx = c.getContext('2d');
      ctx.save();
      ctx.beginPath();
      ctx.arc(64, 64, 62, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(img, 0, 0, 128, 128);
      ctx.restore();
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      this.photoFaceMat.map = tex;
      this.photoFaceMat.needsUpdate = true;
      this.hasPhotoFace = true;
      this._syncFaceOverlays();
    };
    img.onerror = () => {
      this.hasPhotoFace = false;
      this._syncFaceOverlays();
    };
    img.src = clean;
  }

  _syncFaceOverlays() {
    this.photoFaceMesh.visible = this.hasPhotoFace && !this.fpvPilotMode;
    this.shadesMesh.visible = !this.hasPhotoFace && !this.fpvPilotMode;
  }

  /**
   * Hide big players' feet & shins when viewed by a much smaller player so giants never stomp/block them!
   */
  setHideFeetForSmallViewer(hide) {
    const vis = !hide;
    this.legL.boot.visible = vis;
    this.legL.sole.visible = vis;
    this.legL.shin.visible = vis;
    this.legR.boot.visible = vis;
    this.legR.sole.visible = vis;
    this.legR.shin.visible = vis;
  }

  /**
   * Floating multiplayer name tag sprite above avatar's head!
   */
  setNameTag(name, subtitle = '') {
    const text = String(name || '').trim();
    if (!text) {
      if (this.nameTagSprite) this.nameTagSprite.visible = false;
      return;
    }
    const key = `${text}|${subtitle}`;
    if (this._lastTagKey === key) return;
    this._lastTagKey = key;

    const c = document.createElement('canvas');
    c.width = 320;
    c.height = 84;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, 320, 84);
    ctx.fillStyle = 'rgba(10, 16, 30, 0.82)';
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(14, 10, 292, 64, 24);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 24px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text.slice(0, 18), 160, subtitle ? 32 : 42);
    if (subtitle) {
      ctx.fillStyle = '#7dd3fc';
      ctx.font = '600 17px Inter, system-ui, sans-serif';
      ctx.fillText(subtitle.slice(0, 24), 160, 56);
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    if (!this.nameTagSprite) {
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true, depthWrite: false });
      this.nameTagSprite = new THREE.Sprite(mat);
      this.nameTagSprite.position.set(0, 2.25, 0);
      this.nameTagSprite.scale.set(1.65, 0.44, 1);
      this.root.add(this.nameTagSprite);
    } else {
      this.nameTagSprite.material.map?.dispose();
      this.nameTagSprite.material.map = tex;
      this.nameTagSprite.material.needsUpdate = true;
      this.nameTagSprite.visible = true;
    }
  }

  setVisible(v) {
    this.root.visible = Boolean(v);
  }

  /**
   * Update character transform & full procedural animation:
   * walk, run, exact 2-bone crouch IK, swim, right-hook punch, firearm aim/recoil, FPV pilot, seated driving!
   */
  update({
    position,
    headingRad = 0,
    scale = 1.0,
    walkPhase = 0,
    speedRatio = 0,
    crouch = 0,
    swimBlend = 0,
    swimPhase = 0,
    isGrounded = true,
    punchT = 0,
    recoilT = 0,
    seated = false,
  }) {
    this.root.position.copy(position);
    this.root.rotation.set(0, -headingRad, 0);
    this.root.scale.setScalar(scale);

    // Seated driving pose (inside rough cars & Progress-2 boats!)
    if (seated) {
      this.pelvis.position.set(0, 0.56, 0);
      this.pelvis.rotation.set(0, 0, 0);
      this.torsoGroup.rotation.set(0.06, 0, 0);
      this.legL.hip.rotation.set(1.32, 0, 0);
      this.legL.knee.rotation.set(-1.35, 0, 0);
      this.legR.hip.rotation.set(1.32, 0, 0);
      this.legR.knee.rotation.set(-1.35, 0, 0);
      this.armL.shoulder.rotation.set(1.02, 0, 0.18);
      this.armL.elbow.rotation.set(0.35, 0, 0);
      this.armR.shoulder.rotation.set(1.02, 0, -0.18);
      this.armR.elbow.rotation.set(0.35, 0, 0);
      return;
    }

    // 1. Analytical 2-Bone Leg IK for Crouch (keeps boots 100% flush on ground, ZERO ground penetration!)
    const standHipY = 0.94;
    const drop = Math.max(0, Math.min(1, crouch)) * 0.34;
    const curHipY = standHipY - drop;
    const L1 = 0.45, L2 = 0.43, footH = 0.06;
    const targetLeg = Math.max(0.32, Math.min(L1 + L2 - 0.002, curHipY - footH));
    const cosKnee = THREE.MathUtils.clamp((L1 * L1 + L2 * L2 - targetLeg * targetLeg) / (2 * L1 * L2), -1, 1);
    const kneeBend = Math.PI - Math.acos(cosKnee);
    const cosHip = THREE.MathUtils.clamp((L1 * L1 + targetLeg * targetLeg - L2 * L2) / (2 * L1 * targetLeg), -1, 1);
    const hipForward = Math.acos(cosHip);

    const moveAmp = Math.min(1.0, speedRatio);
    const stride = Math.sin(walkPhase) * (0.58 * moveAmp) * (1 - swimBlend);
    const bob = isGrounded ? Math.abs(Math.sin(walkPhase)) * 0.042 * moveAmp * (1 - swimBlend) : 0;

    // Torso twist for Right-Hook Punch!
    const punchSwing = punchT > 0 ? Math.sin(punchT * Math.PI) : 0;
    const punchTwist = punchT > 0 ? (punchT < 0.3 ? -punchT * 1.4 : Math.sin(((punchT - 0.25) / 0.75) * Math.PI) * 0.65) : 0;

    this.pelvis.position.set(0, THREE.MathUtils.lerp(curHipY + bob, 1.02, swimBlend), 0);
    this.pelvis.rotation.set(THREE.MathUtils.lerp(0, -Math.PI * 0.44, swimBlend), 0, 0);
    this.torsoGroup.rotation.set(THREE.MathUtils.lerp(-crouch * 0.24 - moveAmp * 0.07, 0.12, swimBlend), punchTwist, 0);

    // Legs (walk stride + crouch IK + swimming flutter kick)
    const kick = Math.sin(swimPhase * 2.2) * 0.35 * swimBlend;
    this.legL.hip.rotation.set((hipForward + stride) * (1 - swimBlend) + kick, 0, 0);
    this.legL.knee.rotation.set((-kneeBend - Math.max(0, -stride) * 0.55) * (1 - swimBlend) - 0.18 * swimBlend, 0, 0);
    this.legR.hip.rotation.set((hipForward - stride) * (1 - swimBlend) - kick, 0, 0);
    this.legR.knee.rotation.set((-kneeBend - Math.max(0, stride) * 0.55) * (1 - swimBlend) - 0.18 * swimBlend, 0, 0);

    // Arms: FPV Pilot > Swim > Right-Hook Punch > Held Firearm > Natural Walk Counter-Swing
    if (this.fpvPilotMode) {
      this.armL.shoulder.rotation.set(0.68, 0, 0.22);
      this.armL.elbow.rotation.set(0.95, 0, -0.35);
      this.armR.shoulder.rotation.set(0.68, 0, -0.22);
      this.armR.elbow.rotation.set(0.95, 0, 0.35);
    } else if (swimBlend > 0.15) {
      const sL = swimPhase;
      const sR = swimPhase + Math.PI;
      this.armL.shoulder.rotation.set(Math.cos(sL) * 1.45 + 0.9, 0, -0.25 - Math.max(0, Math.sin(sL)) * 0.35);
      this.armL.elbow.rotation.set(0.45 + Math.max(0, -Math.sin(sL)) * 0.6, 0, 0);
      this.armR.shoulder.rotation.set(Math.cos(sR) * 1.45 + 0.9, 0, 0.25 + Math.max(0, Math.sin(sR)) * 0.35);
      this.armR.elbow.rotation.set(0.45 + Math.max(0, -Math.sin(sR)) * 0.6, 0, 0);
    } else if (punchT > 0.001) {
      // Realistic single-arm RIGHT HOOK: left arm guards cheek, right arm chambers wide & whips horizontally across!
      this.armL.shoulder.rotation.set(0.85, 0, 0.28);
      this.armL.elbow.rotation.set(1.25, 0, -0.25);
      const wind = punchT < 0.25 ? (punchT / 0.25) : 1;
      const whip = punchT >= 0.22 ? Math.sin(((punchT - 0.22) / 0.78) * Math.PI) : 0;
      this.armR.shoulder.rotation.set(1.15 * wind, -0.55 * wind + 1.45 * whip, 0.45 * wind - 0.75 * whip);
      this.armR.elbow.rotation.set(1.18 * wind, 0, 0.35 * whip);
    } else if (this.activeWeaponId && this.activeWeaponId !== 'fists') {
      // Aiming firearm cleanly forward (-Z) with recoil kick!
      const kick = Math.sin(recoilT * Math.PI) * 0.26;
      const twoHand = this.activeWeaponId !== 'pistol';
      this.armR.shoulder.rotation.set(1.42 + kick, 0.06, -0.04);
      this.armR.elbow.rotation.set(0.18 + kick * 0.4, 0, 0);
      if (twoHand) {
        this.armL.shoulder.rotation.set(1.22 + kick * 0.7, -0.45, 0.22);
        this.armL.elbow.rotation.set(0.55, 0, 0);
      } else {
        const armSwing = stride * 0.6;
        this.armL.shoulder.rotation.set(-armSwing, 0, -0.08);
        this.armL.elbow.rotation.set(0.16, 0, 0);
      }
    } else {
      const armSwing = stride * 0.82;
      this.armL.shoulder.rotation.set(-armSwing, 0, -0.08);
      this.armL.elbow.rotation.set(0.16 + Math.max(0, armSwing) * 0.45, 0, 0);
      this.armR.shoulder.rotation.set(armSwing, 0, 0.08);
      this.armR.elbow.rotation.set(0.16 + Math.max(0, -armSwing) * 0.45, 0, 0);
    }
  }

  destroy() {
    if (this.nameTagSprite) {
      this.nameTagSprite.material.map?.dispose();
      this.nameTagSprite.material.dispose();
    }
    this.scene.remove(this.root);
  }
}
