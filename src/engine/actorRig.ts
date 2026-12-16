import * as THREE from 'three';
import type {
  ActorBoneId,
  ActorItem,
  ActorPose,
  ActorPoseFrame,
  QuatTuple,
} from '../types/scene';
import { CHARACTER_SWATCHES, createClayMaterial } from './props';

export const ACTOR_BONE_IDS: readonly ActorBoneId[] = [
  'hips',
  'spine',
  'head',
  'leftUpperArm',
  'leftLowerArm',
  'leftHand',
  'rightUpperArm',
  'rightLowerArm',
  'rightHand',
  'leftUpperLeg',
  'leftLowerLeg',
  'rightUpperLeg',
  'rightLowerLeg',
] as const;

export const NEUTRAL_HIPS_Y = 2.75;

export interface ArticulatedActorRig {
  group: THREE.Group;
  hips: THREE.Group;
  spine: THREE.Group;
  head: THREE.Group;
  leftUpperArm: THREE.Group;
  leftLowerArm: THREE.Group;
  leftHand: THREE.Group;
  rightUpperArm: THREE.Group;
  rightLowerArm: THREE.Group;
  rightHand: THREE.Group;
  leftUpperLeg: THREE.Group;
  leftLowerLeg: THREE.Group;
  rightUpperLeg: THREE.Group;
  rightLowerLeg: THREE.Group;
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
    head: [...IDENTITY_QUAT],
    leftUpperArm: [...IDENTITY_QUAT],
    leftLowerArm: [...IDENTITY_QUAT],
    leftHand: [...IDENTITY_QUAT],
    rightUpperArm: [...IDENTITY_QUAT],
    rightLowerArm: [...IDENTITY_QUAT],
    rightHand: [...IDENTITY_QUAT],
    leftUpperLeg: [...IDENTITY_QUAT],
    leftLowerLeg: [...IDENTITY_QUAT],
    rightUpperLeg: [...IDENTITY_QUAT],
    rightLowerLeg: [...IDENTITY_QUAT],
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
        hips: [...IDENTITY_QUAT],
        spine: [...IDENTITY_QUAT],
        head: [...IDENTITY_QUAT],
        leftUpperArm: [...upperArmQ],
        leftLowerArm: [...lowerArmQ],
        leftHand: [...IDENTITY_QUAT],
        rightUpperArm: [...upperArmQ],
        rightLowerArm: [...lowerArmQ],
        rightHand: [...IDENTITY_QUAT],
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
 * Hierarchical, ball-jointed matte-clay figure (~5.7 ft standing / ~4.5 ft sitting)
 * facing +Z with anatomical LEFT along +X and anatomical RIGHT along -X.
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
  const tintedBodyColor = new THREE.Color(0xe5ddd1).lerp(accentColor, 0.22);

  const bodyMat = createClayMaterial(tintedBodyColor.getHex(), 0.88);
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

  const makeJoint = (boneId: ActorBoneId, parent: THREE.Object3D, x: number, y: number, z: number) => {
    const j = new THREE.Group();
    j.name = `${safeName}_Joint_${boneId}`;
    j.position.set(x, y, z);
    parent.add(j);
    return j;
  };

  // Stationary floor mark base disk
  addMesh(group, new THREE.CylinderGeometry(0.68, 0.72, 0.08, 20), darkClayMat, 0, 0.04, 0);

  // Hips / Pelvis
  const hips = makeJoint('hips', group, 0, NEUTRAL_HIPS_Y, 0);
  addMesh(hips, new THREE.CylinderGeometry(0.42, 0.38, 0.44, 16), bodyMat, 0, 0, 0);

  // Spine / Torso
  const spine = makeJoint('spine', hips, 0, 0.25, 0);
  addMesh(spine, new THREE.CylinderGeometry(0.5, 0.38, 1.65, 16), bodyMat, 0, 0.82, 0);
  addMesh(spine, new THREE.CylinderGeometry(0.28, 0.34, 0.16, 16), collarMat, 0, 1.72, 0);

  // Head
  const head = makeJoint('head', spine, 0, 1.84, 0);
  addMesh(head, new THREE.SphereGeometry(0.14, 12, 10), bodyMat, 0, 0.02, 0);
  addMesh(head, new THREE.SphereGeometry(0.42, 18, 14), bodyMat, 0, 0.44, 0);
  addMesh(head, new THREE.ConeGeometry(0.14, 0.34, 8), collarMat, 0, 0.42, 0.46, Math.PI / 2);

  const headAnchor = new THREE.Object3D();
  headAnchor.name = `${safeName}_HeadAnchor`;
  headAnchor.position.set(0, 0.44, 0);
  head.add(headAnchor);

  const buildPaintbrush = (): THREE.Group => {
    const brush = new THREE.Group();
    brush.name = `${safeName}_Paintbrush`;
    const woodMat = createClayMaterial(0xa78362, 0.82);
    const ferruleMat = createClayMaterial(0x7c828d, 0.45);
    const bristleMat = createClayMaterial(0x2d2926, 0.9);

    // Oriented forward (+Z) and slightly down (-Y) from the gripped palm so arm/wrist sweeps across an easel
    brush.position.set(0, -0.14, 0.04);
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

  // Helper for symmetric arms + animated wrist/hand joint (LEFT = +X, RIGHT = -X)
  const buildArm = (
    upperId: 'leftUpperArm' | 'rightUpperArm',
    lowerId: 'leftLowerArm' | 'rightLowerArm',
    handId: 'leftHand' | 'rightHand',
    xSign: 1 | -1,
    hasBrush: boolean
  ) => {
    const upper = makeJoint(upperId, spine, xSign * 0.58, 1.56, 0);
    addMesh(upper, new THREE.SphereGeometry(0.13, 12, 10), bodyMat, 0, 0, 0);
    addMesh(upper, new THREE.CylinderGeometry(0.115, 0.1, 0.92, 10), bodyMat, 0, -0.46, 0);

    const lower = makeJoint(lowerId, upper, 0, -0.92, 0);
    addMesh(lower, new THREE.SphereGeometry(0.105, 12, 10), bodyMat, 0, 0, 0);
    addMesh(lower, new THREE.CylinderGeometry(0.1, 0.085, 0.88, 10), bodyMat, 0, -0.44, 0);

    const hand = makeJoint(handId, lower, 0, -0.88, 0);
    addMesh(hand, new THREE.SphereGeometry(0.085, 10, 8), bodyMat, 0, 0, 0);
    addMesh(hand, new THREE.BoxGeometry(0.12, 0.22, 0.075), bodyMat, 0, -0.11, 0);

    if (hasBrush) {
      hand.add(buildPaintbrush());
    }

    return { upper, lower, hand };
  };

  const leftArm = buildArm(
    'leftUpperArm',
    'leftLowerArm',
    'leftHand',
    1,
    actor.handProp === 'paintbrush_left'
  );
  const rightArm = buildArm(
    'rightUpperArm',
    'rightLowerArm',
    'rightHand',
    -1,
    actor.handProp === 'paintbrush_right'
  );

  // Helper for symmetric legs (LEFT = +X, RIGHT = -X)
  const buildLeg = (
    upperId: 'leftUpperLeg' | 'rightUpperLeg',
    lowerId: 'leftLowerLeg' | 'rightLowerLeg',
    xSign: 1 | -1
  ) => {
    const upper = makeJoint(upperId, hips, xSign * 0.22, -0.1, 0);
    addMesh(upper, new THREE.SphereGeometry(0.15, 12, 10), bodyMat, 0, 0, 0);
    addMesh(upper, new THREE.CylinderGeometry(0.15, 0.13, 1.32, 12), bodyMat, 0, -0.66, 0);

    const lower = makeJoint(lowerId, upper, 0, -1.32, 0);
    addMesh(lower, new THREE.SphereGeometry(0.13, 12, 10), bodyMat, 0, 0, 0);
    addMesh(lower, new THREE.CylinderGeometry(0.13, 0.11, 1.3, 12), bodyMat, 0, -0.65, 0);
    addMesh(lower, new THREE.BoxGeometry(0.22, 0.1, 0.36), darkClayMat, 0, -1.28, 0.08);

    return { upper, lower };
  };

  const leftLeg = buildLeg('leftUpperLeg', 'leftLowerLeg', 1);
  const rightLeg = buildLeg('rightUpperLeg', 'rightLowerLeg', -1);

  group.position.set(actor.position.x, actor.position.y, actor.position.z);
  group.rotation.y = actor.rotationY;

  const rig: ArticulatedActorRig = {
    group,
    hips,
    spine,
    head,
    leftUpperArm: leftArm.upper,
    leftLowerArm: leftArm.lower,
    leftHand: leftArm.hand,
    rightUpperArm: rightArm.upper,
    rightLowerArm: rightArm.lower,
    rightHand: rightArm.hand,
    leftUpperLeg: leftLeg.upper,
    leftLowerLeg: leftLeg.lower,
    rightUpperLeg: rightLeg.upper,
    rightLowerLeg: rightLeg.lower,
    headAnchor,
    bones: {
      hips,
      spine,
      head,
      leftUpperArm: leftArm.upper,
      leftLowerArm: leftArm.lower,
      leftHand: leftArm.hand,
      rightUpperArm: rightArm.upper,
      rightLowerArm: rightArm.lower,
      rightHand: rightArm.hand,
      leftUpperLeg: leftLeg.upper,
      leftLowerLeg: leftLeg.lower,
      rightUpperLeg: rightLeg.upper,
      rightLowerLeg: rightLeg.lower,
    },
  };

  applyPoseToActorRig(rig, getRestPoseFrame(actor.pose));
  return rig;
}
