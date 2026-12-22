import * as THREE from 'three';
import type {
  ActorBoneId,
  ActorExpressionState,
  ActorHandProp,
  ActorItem,
  ActorPose,
  ActorPoseFrame,
  QuatTuple,
} from '../types/scene';
import { CHARACTER_SWATCHES, createClayMaterial } from './props';

export const ACTOR_BONE_IDS: readonly ActorBoneId[] = [
  'hips',
  'spine',
  'abdomen',
  'chest',
  'neck',
  'head',
  'leftClavicle',
  'leftUpperArm',
  'leftLowerArm',
  'leftHand',
  'rightClavicle',
  'rightUpperArm',
  'rightLowerArm',
  'rightHand',
  'leftUpperLeg',
  'leftLowerLeg',
  'leftFoot',
  'rightUpperLeg',
  'rightLowerLeg',
  'rightFoot',
] as const;

export const NEUTRAL_HIPS_Y = 2.75;

/** Kept for backwards-compatible deserialization of older saved clips */
export const NEUTRAL_EXPRESSION: ActorExpressionState = {
  blinkL: 0,
  blinkR: 0,
  eyeX: 0,
  eyeY: 0,
  browL: 0,
  browR: 0,
  browFurrow: 0,
  jawOpen: 0,
  mouthSmile: 0,
  mouthPucker: 0,
  gripL: 0.25,
  gripR: 0.25,
};

export interface ArticulatedActorRig {
  group: THREE.Group;
  hips: THREE.Group;
  spine: THREE.Group;
  abdomen: THREE.Group;
  chest: THREE.Group;
  neck: THREE.Group;
  head: THREE.Group;
  leftClavicle: THREE.Group;
  leftUpperArm: THREE.Group;
  leftLowerArm: THREE.Group;
  leftHand: THREE.Group;
  rightClavicle: THREE.Group;
  rightUpperArm: THREE.Group;
  rightLowerArm: THREE.Group;
  rightHand: THREE.Group;
  leftUpperLeg: THREE.Group;
  leftLowerLeg: THREE.Group;
  leftFoot: THREE.Group;
  rightUpperLeg: THREE.Group;
  rightLowerLeg: THREE.Group;
  rightFoot: THREE.Group;
  headAnchor: THREE.Object3D;
  bones: Record<ActorBoneId, THREE.Group>;
}

const IDENTITY_QUAT: QuatTuple = [0, 0, 0, 1];

function quatFromEulerX(rad: number): QuatTuple {
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), rad);
  return [q.x, q.y, q.z, q.w];
}

export function createIdentityBones(): Record<ActorBoneId, QuatTuple> {
  return {
    hips: [...IDENTITY_QUAT],
    spine: [...IDENTITY_QUAT],
    abdomen: [...IDENTITY_QUAT],
    chest: [...IDENTITY_QUAT],
    neck: [...IDENTITY_QUAT],
    head: [...IDENTITY_QUAT],
    leftClavicle: [...IDENTITY_QUAT],
    leftUpperArm: [...IDENTITY_QUAT],
    leftLowerArm: [...IDENTITY_QUAT],
    leftHand: [...IDENTITY_QUAT],
    rightClavicle: [...IDENTITY_QUAT],
    rightUpperArm: [...IDENTITY_QUAT],
    rightLowerArm: [...IDENTITY_QUAT],
    rightHand: [...IDENTITY_QUAT],
    leftUpperLeg: [...IDENTITY_QUAT],
    leftLowerLeg: [...IDENTITY_QUAT],
    leftFoot: [...IDENTITY_QUAT],
    rightUpperLeg: [...IDENTITY_QUAT],
    rightLowerLeg: [...IDENTITY_QUAT],
    rightFoot: [...IDENTITY_QUAT],
  };
}

export function getRestPoseFrame(pose: ActorPose, t = 0): ActorPoseFrame {
  if (pose === 'sitting') {
    const thighQ = quatFromEulerX(-Math.PI * 0.48);
    const shinQ = quatFromEulerX(Math.PI * 0.48);
    const upperArmQ = quatFromEulerX(-0.22);
    const lowerArmQ = quatFromEulerX(-0.55);
    return {
      t,
      hipsYOffset: -1.18,
      hipsXOffset: 0,
      hipsZOffset: -0.15,
      bones: {
        ...createIdentityBones(),
        leftUpperArm: [...upperArmQ],
        leftLowerArm: [...lowerArmQ],
        rightUpperArm: [...upperArmQ],
        rightLowerArm: [...lowerArmQ],
        leftUpperLeg: [...thighQ],
        leftLowerLeg: [...shinQ],
        rightUpperLeg: [...thighQ],
        rightLowerLeg: [...shinQ],
      },
    };
  }

  return {
    t,
    hipsYOffset: 0,
    hipsXOffset: 0,
    hipsZOffset: 0,
    bones: createIdentityBones(),
  };
}

export function getActorSafeName(actor: ActorItem, index = 0): string {
  const safeLabel = actor.label.trim().replace(/[^a-zA-Z0-9_-]+/g, '_') || `Actor_${index + 1}`;
  return safeLabel.startsWith('Actor_') ? safeLabel : `Actor_${safeLabel}`;
}

export function applyPoseToActorRig(rig: ArticulatedActorRig, frame: ActorPoseFrame): void {
  rig.hips.position.set(
    frame.hipsXOffset ?? 0,
    NEUTRAL_HIPS_Y + frame.hipsYOffset,
    frame.hipsZOffset ?? 0
  );
  for (const boneId of ACTOR_BONE_IDS) {
    const q = frame.bones[boneId] ?? IDENTITY_QUAT;
    rig.bones[boneId].quaternion.set(q[0], q[1], q[2], q[3]);
  }
}

/**
 * Faceless Minimal Wooden Artist's Dummy rendered in warm matte studio clay
 * (~5.75 ft standing / ~5.33 ft eyeline), facing +Z with anatomical LEFT along +X
 * and anatomical RIGHT along -X, 20 articulated joints (3-part spine, bilateral clavicles,
 * neck crane + head, arms, wrists, legs, ankles), smooth tapered wooden-dummy forms,
 * and visible slightly darker matte-clay ball joints.
 */
export function buildArticulatedActorGroup(
  actor: ActorItem,
  index = 0
): ArticulatedActorRig {
  const safeName = getActorSafeName(actor, index);
  const group = new THREE.Group();
  group.name = safeName;
  group.userData = { entityKind: 'actor', entityId: actor.id };

  const swatchHex = actor.color || CHARACTER_SWATCHES[index % CHARACTER_SWATCHES.length];
  const accentColor = new THREE.Color(swatchHex);
  const tintedBodyColor = new THREE.Color(0xe5ddd1).lerp(accentColor, 0.2);
  const jointColor = tintedBodyColor.clone().lerp(new THREE.Color(0x5a524a), 0.34);

  const bodyMat = createClayMaterial(tintedBodyColor.getHex(), 0.88);
  const jointMat = createClayMaterial(jointColor.getHex(), 0.92);
  const darkClayMat = createClayMaterial(0xcbc2b5, 0.9);
  const collarMat = createClayMaterial(accentColor.getHex(), 0.82);

  const addMesh = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    rx = 0
  ) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.x = rx;
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  const makeJoint = (
    boneId: ActorBoneId,
    parent: THREE.Object3D,
    x: number,
    y: number,
    z: number
  ) => {
    const j = new THREE.Group();
    j.name = `${safeName}_Joint_${boneId}`;
    j.position.set(x, y, z);
    parent.add(j);
    return j;
  };

  // Stationary stage mark base disk
  addMesh(group, new THREE.CylinderGeometry(0.68, 0.72, 0.08, 20), darkClayMat, 0, 0.04, 0);

  // 1. HIPS / PELVIS
  const hips = makeJoint('hips', group, 0, NEUTRAL_HIPS_Y, 0);
  const pelvisMesh = addMesh(
    hips,
    new THREE.CylinderGeometry(0.41, 0.34, 0.42, 16),
    bodyMat,
    0,
    0.01,
    0
  );
  pelvisMesh.scale.set(1.05, 1, 0.78);

  // 2. SPINE (LOWER LUMBAR)
  const spine = makeJoint('spine', hips, 0, 0.22, 0);
  addMesh(spine, new THREE.SphereGeometry(0.24, 14, 12), jointMat, 0, 0.0, 0);
  const lumbarMesh = addMesh(
    spine,
    new THREE.CylinderGeometry(0.32, 0.34, 0.32, 16),
    bodyMat,
    0,
    0.17,
    0
  );
  lumbarMesh.scale.set(1.02, 1, 0.78);

  // 3. ABDOMEN (MID-SPINE / WAIST)
  const abdomen = makeJoint('abdomen', spine, 0, 0.34, 0);
  addMesh(abdomen, new THREE.SphereGeometry(0.25, 14, 12), jointMat, 0, 0.0, 0);
  const abdomenMesh = addMesh(
    abdomen,
    new THREE.CylinderGeometry(0.37, 0.32, 0.32, 16),
    bodyMat,
    0,
    0.17,
    0
  );
  abdomenMesh.scale.set(1.04, 1, 0.78);

  // 4. CHEST (THORAX / RIBCAGE)
  const chest = makeJoint('chest', abdomen, 0, 0.34, 0);
  addMesh(chest, new THREE.SphereGeometry(0.27, 14, 12), jointMat, 0, 0.0, 0);
  const ribcage = addMesh(
    chest,
    new THREE.CylinderGeometry(0.49, 0.38, 0.88, 18),
    bodyMat,
    0,
    0.46,
    0
  );
  ribcage.scale.set(1.08, 1, 0.78);
  // Actor accent collar ring at top of chest
  addMesh(chest, new THREE.CylinderGeometry(0.23, 0.29, 0.12, 16), collarMat, 0, 0.92, 0);

  // 5. NECK
  const neck = makeJoint('neck', chest, 0, 0.96, 0);
  addMesh(neck, new THREE.SphereGeometry(0.14, 12, 10), jointMat, 0, 0.02, 0);
  addMesh(neck, new THREE.CylinderGeometry(0.135, 0.155, 0.28, 12), bodyMat, 0, 0.15, 0);

  // 6. FACELESS WOODEN-DUMMY EGG-HEAD (clean egg cranium + chin taper + crisp nose ridge + ear discs)
  const head = makeJoint('head', neck, 0, 0.28, 0);
  addMesh(head, new THREE.SphereGeometry(0.12, 10, 8), jointMat, 0, 0.02, 0);

  const cranium = addMesh(head, new THREE.SphereGeometry(0.39, 22, 18), bodyMat, 0, 0.44, -0.02);
  cranium.scale.set(0.84, 1.08, 0.94);

  const chinTaper = addMesh(head, new THREE.CylinderGeometry(0.23, 0.14, 0.24, 16), bodyMat, 0, 0.2, 0.04);
  chinTaper.scale.set(0.92, 1, 0.96);

  // Crisp directional nose ridge (+Z)
  const nose = addMesh(
    head,
    new THREE.ConeGeometry(0.1, 0.24, 6),
    collarMat,
    0,
    0.41,
    0.39,
    Math.PI * 0.48
  );
  nose.scale.set(0.75, 1, 0.88);

  // Subtle wooden-dummy side ear discs
  const earGeo = new THREE.CylinderGeometry(0.075, 0.075, 0.045, 10);
  const earL = addMesh(head, earGeo, jointMat, 0.33, 0.42, -0.02);
  earL.rotation.z = Math.PI / 2;
  const earR = addMesh(head, earGeo, jointMat, -0.33, 0.42, -0.02);
  earR.rotation.z = Math.PI / 2;

  const headAnchor = new THREE.Object3D();
  headAnchor.name = `${safeName}_HeadAnchor`;
  headAnchor.position.set(0, 0.44, 0);
  head.add(headAnchor);

  // Optional paintbrush prop
  const buildPaintbrush = (): THREE.Group => {
    const brush = new THREE.Group();
    brush.name = `${safeName}_Paintbrush`;
    const woodMat = createClayMaterial(0xa78362, 0.82);
    const ferruleMat = createClayMaterial(0x7c828d, 0.45);
    const bristleMat = createClayMaterial(0x2d2926, 0.9);

    brush.position.set(0, -0.14, 0.055);
    brush.rotation.x = Math.PI * 0.42;

    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.012, 0.72, 8), woodMat);
    handle.position.set(0, 0.08, 0);
    handle.castShadow = true;
    brush.add(handle);

    const ferrule = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.024, 0.12, 8), ferruleMat);
    ferrule.position.set(0, 0.48, 0);
    ferrule.castShadow = true;
    brush.add(ferrule);

    const bristles = new THREE.Mesh(new THREE.ConeGeometry(0.036, 0.16, 8), bristleMat);
    bristles.position.set(0, 0.62, 0);
    bristles.castShadow = true;
    brush.add(bristles);

    return brush;
  };

  // 7-14. CLAVICLES + ARMS + MINIMAL WOODEN-DUMMY HANDS (LEFT = +X, RIGHT = -X)
  const buildArm = (
    clavicleId: 'leftClavicle' | 'rightClavicle',
    upperId: 'leftUpperArm' | 'rightUpperArm',
    lowerId: 'leftLowerArm' | 'rightLowerArm',
    handId: 'leftHand' | 'rightHand',
    xSign: 1 | -1,
    hasBrush: boolean
  ) => {
    const clavicle = makeJoint(clavicleId, chest, xSign * 0.15, 0.82, 0);
    const clavBar = addMesh(
      clavicle,
      new THREE.CylinderGeometry(0.068, 0.068, 0.42, 8),
      jointMat,
      xSign * 0.21,
      0,
      0
    );
    clavBar.rotation.z = Math.PI / 2;

    const upper = makeJoint(upperId, clavicle, xSign * 0.44, -0.02, 0);
    addMesh(upper, new THREE.SphereGeometry(0.14, 14, 12), jointMat, 0, 0, 0);
    addMesh(upper, new THREE.CylinderGeometry(0.125, 0.095, 0.9, 12), bodyMat, 0, -0.45, 0);

    const lower = makeJoint(lowerId, upper, 0, -0.9, 0);
    addMesh(lower, new THREE.SphereGeometry(0.11, 14, 12), jointMat, 0, 0, 0);
    addMesh(lower, new THREE.CylinderGeometry(0.105, 0.072, 0.86, 12), bodyMat, 0, -0.43, 0);

    const hand = makeJoint(handId, lower, 0, -0.86, 0);
    addMesh(hand, new THREE.SphereGeometry(0.078, 12, 10), jointMat, 0, 0, 0);
    // Clean minimal wooden-dummy hand blade
    addMesh(hand, new THREE.BoxGeometry(0.12, 0.26, 0.06), bodyMat, 0, -0.14, 0);
    const thumbBump = addMesh(
      hand,
      new THREE.CylinderGeometry(0.022, 0.018, 0.11, 8),
      bodyMat,
      -xSign * 0.068,
      -0.11,
      0.025
    );
    thumbBump.rotation.z = -xSign * 0.35;

    if (hasBrush) {
      hand.add(buildPaintbrush());
    }

    return { clavicle, upper, lower, hand };
  };

  const handProp: ActorHandProp = actor.handProp ?? 'none';
  const leftArm = buildArm(
    'leftClavicle',
    'leftUpperArm',
    'leftLowerArm',
    'leftHand',
    1,
    handProp === 'paintbrush_left'
  );
  const rightArm = buildArm(
    'rightClavicle',
    'rightUpperArm',
    'rightLowerArm',
    'rightHand',
    -1,
    handProp === 'paintbrush_right'
  );

  // 15-20. LEGS + ANKLES / WOODEN-DUMMY FEET (LEFT = +X, RIGHT = -X)
  const buildLeg = (
    upperId: 'leftUpperLeg' | 'rightUpperLeg',
    lowerId: 'leftLowerLeg' | 'rightLowerLeg',
    footId: 'leftFoot' | 'rightFoot',
    xSign: 1 | -1
  ) => {
    const upper = makeJoint(upperId, hips, xSign * 0.22, -0.1, 0);
    addMesh(upper, new THREE.SphereGeometry(0.155, 14, 12), jointMat, 0, 0, 0);
    addMesh(upper, new THREE.CylinderGeometry(0.165, 0.125, 1.3, 14), bodyMat, 0, -0.65, 0);

    const lower = makeJoint(lowerId, upper, 0, -1.3, 0);
    addMesh(lower, new THREE.SphereGeometry(0.13, 14, 12), jointMat, 0, 0, 0);
    addMesh(lower, new THREE.CylinderGeometry(0.13, 0.088, 1.24, 14), bodyMat, 0, -0.62, 0);

    const foot = makeJoint(footId, lower, 0, -1.24, 0);
    addMesh(foot, new THREE.SphereGeometry(0.095, 12, 10), jointMat, 0, 0, 0);
    addMesh(foot, new THREE.BoxGeometry(0.21, 0.1, 0.4), bodyMat, 0, -0.05, 0.1);

    return { upper, lower, foot };
  };

  const leftLeg = buildLeg('leftUpperLeg', 'leftLowerLeg', 'leftFoot', 1);
  const rightLeg = buildLeg('rightUpperLeg', 'rightLowerLeg', 'rightFoot', -1);

  group.position.set(actor.position.x, actor.position.y, actor.position.z);
  group.rotation.y = actor.rotationY;

  const rig: ArticulatedActorRig = {
    group,
    hips,
    spine,
    abdomen,
    chest,
    neck,
    head,
    leftClavicle: leftArm.clavicle,
    leftUpperArm: leftArm.upper,
    leftLowerArm: leftArm.lower,
    leftHand: leftArm.hand,
    rightClavicle: rightArm.clavicle,
    rightUpperArm: rightArm.upper,
    rightLowerArm: rightArm.lower,
    rightHand: rightArm.hand,
    leftUpperLeg: leftLeg.upper,
    leftLowerLeg: leftLeg.lower,
    leftFoot: leftLeg.foot,
    rightUpperLeg: rightLeg.upper,
    rightLowerLeg: rightLeg.lower,
    rightFoot: rightLeg.foot,
    headAnchor,
    bones: {
      hips,
      spine,
      abdomen,
      chest,
      neck,
      head,
      leftClavicle: leftArm.clavicle,
      leftUpperArm: leftArm.upper,
      leftLowerArm: leftArm.lower,
      leftHand: leftArm.hand,
      rightClavicle: rightArm.clavicle,
      rightUpperArm: rightArm.upper,
      rightLowerArm: rightArm.lower,
      rightHand: rightArm.hand,
      leftUpperLeg: leftLeg.upper,
      leftLowerLeg: leftLeg.lower,
      leftFoot: leftLeg.foot,
      rightUpperLeg: rightLeg.upper,
      rightLowerLeg: rightLeg.lower,
      rightFoot: rightLeg.foot,
    },
  };

  applyPoseToActorRig(rig, getRestPoseFrame(actor.pose));
  return rig;
}
