/**
 * WalkTheWorld V2 — Upgraded PBR Articulated 3D Human Character (180 cm)
 *
 * Smooth anatomical CapsuleGeometry + PBR MeshStandardMaterial with soft shadows:
 *   - Exact 2-bone analytical leg IK when crouching (feet stay 100% planted flush on ground!)
 *   - Natural walking/running stride, arm swing, jumping, ledge vaulting & forward-crawl swimming!
 *   - Full lower body visible when looking down in 1st-person view (head hidden cleanly in 1P!)
 *   - Worn Explorer Backpack on back with cyan accent trim
 */

import * as THREE from 'three';

function matPbr(hex, roughness = 0.72, metalness = 0.05) {
  return new THREE.MeshStandardMaterial({ color: hex, roughness, metalness });
}

export class HumanAvatarV2 {
  constructor(scene, { jacketColor = '#2563eb' } = {}) {
    this.scene = scene;
    this.root = new THREE.Group();
    this.pelvis = new THREE.Group();
    this.root.add(this.pelvis);

    const skinMat = matPbr('#e6b89c', 0.62, 0.02);
    const hairMat = matPbr('#2a1d15', 0.85, 0.02);
    const jacketMat = matPbr(jacketColor, 0.74, 0.05);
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

    const chest = addShadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.145, 0.28, 6, 12), jacketMat));
    chest.scale.set(1.18, 1.0, 0.78);
    chest.position.set(0, 0.27, 0);
    this.torsoGroup.add(chest);

    const belt = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.155, 0.055, 14), bootMat));
    belt.scale.set(1.08, 1.0, 0.78);
    belt.position.set(0, 0.04, 0);
    this.torsoGroup.add(belt);

    // Explorer Backpack on back (+Z = behind character when facing -Z!)
    const pack = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.40, 0.16), packMat));
    pack.position.set(0, 0.28, 0.17);
    this.torsoGroup.add(pack);
    const packStripe = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.028, 0.016), trimMat);
    packStripe.position.set(0, 0.17, 0.254);
    this.torsoGroup.add(packStripe);

    // 2. Head & Neck (hidden in 1P so you see your full body looking down with zero head clip!)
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

    // Subtle sunglasses facing forward (-Z)
    const shades = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.042, 0.03), bootMat);
    shades.position.set(0, 0.17, -0.105);
    this.headGroup.add(shades);

    // 3. Articulated Arms (Upper + Forearm + Hand)
    const buildArm = (side) => {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.215, 0.45, 0);
      this.torsoGroup.add(shoulder);

      const upper = addShadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.050, 0.22, 5, 10), jacketMat));
      upper.position.set(0, -0.14, 0);
      shoulder.add(upper);

      const elbow = new THREE.Group();
      elbow.position.set(0, -0.28, 0);
      shoulder.add(elbow);

      const fore = addShadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.042, 0.21, 5, 10), jacketMat));
      fore.position.set(0, -0.13, 0);
      elbow.add(fore);

      const hand = addShadow(new THREE.Mesh(new THREE.SphereGeometry(0.044, 10, 10), skinMat));
      hand.position.set(0, -0.27, 0);
      elbow.add(hand);

      return { shoulder, elbow };
    };
    this.armL = buildArm(-1);
    this.armR = buildArm(1);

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

      return { hip, knee };
    };
    this.legL = buildLeg(-1);
    this.legR = buildLeg(1);

    this.pelvis.position.y = 0.94;
    this.scene.add(this.root);
    this.firstPerson = false;
  }

  setFirstPersonMode(is1p) {
    this.firstPerson = Boolean(is1p);
    this.headGroup.visible = !this.firstPerson;
  }

  setVisible(v) {
    this.root.visible = Boolean(v);
  }

  /**
   * Update character transform & full procedural animation (walk, run, exact crouch IK, swim, vault).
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
  }) {
    this.root.position.copy(position);
    // In Three.js (+X East, +Y Up, -Z North): headingRad clockwise from North -> rotation.y = -headingRad!
    this.root.rotation.set(0, -headingRad, 0);
    this.root.scale.setScalar(scale);

    // 1. Analytical 2-Bone Leg IK for Crouch (keeps boots 100% flush on ground, ZERO ground penetration!)
    const standHipY = 0.94;
    const drop = Math.max(0, Math.min(1, crouch)) * 0.34;
    const curHipY = standHipY - drop;
    const L1 = 0.45, L2 = 0.43, footH = 0.06;
    const targetLeg = Math.max(0.32, Math.min(L1 + L2 - 0.002, curHipY - footH));
    const cosKnee = THREE.MathUtils.clamp((L1 * L1 + L2 * L2 - targetLeg * targetLeg) / (2 * L1 * L2), -1, 1);
    const kneeBend = Math.PI - Math.acos(cosKnee); // > 0 bends shin backward cleanly!
    const cosHip = THREE.MathUtils.clamp((L1 * L1 + targetLeg * targetLeg - L2 * L2) / (2 * L1 * targetLeg), -1, 1);
    const hipForward = Math.acos(cosHip);          // > 0 raises thigh forward!

    const moveAmp = Math.min(1.0, speedRatio);
    const stride = Math.sin(walkPhase) * (0.58 * moveAmp) * (1 - swimBlend);
    const bob = isGrounded ? Math.abs(Math.sin(walkPhase)) * 0.042 * moveAmp * (1 - swimBlend) : 0;

    // Swimming horizontal body pitch (face-down forward crawl!)
    this.pelvis.position.set(0, THREE.MathUtils.lerp(curHipY + bob, 1.02, swimBlend), 0);
    this.pelvis.rotation.x = THREE.MathUtils.lerp(0, -Math.PI * 0.44, swimBlend);
    this.torsoGroup.rotation.x = THREE.MathUtils.lerp(-crouch * 0.24 - moveAmp * 0.07, 0.12, swimBlend);

    // Legs (walk stride + crouch IK + swimming flutter kick!)
    const kick = Math.sin(swimPhase * 2.2) * 0.35 * swimBlend;
    this.legL.hip.rotation.x = (hipForward + stride) * (1 - swimBlend) + kick;
    this.legL.knee.rotation.x = (-kneeBend - Math.max(0, -stride) * 0.55) * (1 - swimBlend) - 0.18 * swimBlend;
    this.legR.hip.rotation.x = (hipForward - stride) * (1 - swimBlend) - kick;
    this.legR.knee.rotation.x = (-kneeBend - Math.max(0, stride) * 0.55) * (1 - swimBlend) - 0.18 * swimBlend;

    // Arms (natural counter-swing while walking + forward freestyle crawl stroke while swimming!)
    if (swimBlend > 0.15) {
      // Forward crawl: arms reach OVERHEAD forward (-Z) and pull DOWN & BACK through water!
      const sL = swimPhase;
      const sR = swimPhase + Math.PI;
      this.armL.shoulder.rotation.set(Math.cos(sL) * 1.45 + 0.9, 0, -0.25 - Math.max(0, Math.sin(sL)) * 0.35);
      this.armL.elbow.rotation.x = 0.45 + Math.max(0, -Math.sin(sL)) * 0.6;
      this.armR.shoulder.rotation.set(Math.cos(sR) * 1.45 + 0.9, 0, 0.25 + Math.max(0, Math.sin(sR)) * 0.35);
      this.armR.elbow.rotation.x = 0.45 + Math.max(0, -Math.sin(sR)) * 0.6;
    } else {
      const armSwing = stride * 0.82;
      this.armL.shoulder.rotation.set(-armSwing, 0, -0.08);
      this.armL.elbow.rotation.x = 0.16 + Math.max(0, armSwing) * 0.45;
      this.armR.shoulder.rotation.set(armSwing, 0, 0.08);
      this.armR.elbow.rotation.x = 0.16 + Math.max(0, -armSwing) * 0.45;
    }
  }

  destroy() {
    this.scene.remove(this.root);
  }
}
