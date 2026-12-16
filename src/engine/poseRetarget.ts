import * as THREE from 'three';
import type {
  ActorBoneId,
  ActorPose,
  ActorPoseFrame,
  QuatTuple,
} from '../types/scene';
import { ACTOR_BONE_IDS, NEUTRAL_HIPS_Y, getRestPoseFrame } from './actorRig';
import {
  OneEuroQuatFilter,
  OneEuroScalarFilter,
  OneEuroVec3Filter,
  smoothnessToFilterParams,
} from './oneEuro';

export interface PoseLandmark {
  x: number;
  y: number;
  z: number;
  visibility?: number;
}

// MediaPipe Pose landmark indices
export const MP = {
  NOSE: 0,
  LEFT_EAR: 7,
  RIGHT_EAR: 8,
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13,
  RIGHT_ELBOW: 14,
  LEFT_WRIST: 15,
  RIGHT_WRIST: 16,
  LEFT_PINKY: 17,
  RIGHT_PINKY: 18,
  LEFT_INDEX: 19,
  RIGHT_INDEX: 20,
  LEFT_THUMB: 21,
  RIGHT_THUMB: 22,
  LEFT_HIP: 23,
  RIGHT_HIP: 24,
  LEFT_KNEE: 25,
  RIGHT_KNEE: 26,
  LEFT_ANKLE: 27,
  RIGHT_ANKLE: 28,
} as const;

const M_TO_FT = 3.28084;
const DOWN_AXIS = new THREE.Vector3(0, -1, 0);

/**
 * Converts a MediaPipe 3D world landmark into Three.js actor-local space
 * (actor facing +Z, up +Y, anatomical LEFT +X, determinant = +1).
 */
export function mpWorldToActorVec(lm: PoseLandmark): THREE.Vector3 {
  return new THREE.Vector3(lm.x, -lm.y, -lm.z);
}

/**
 * Checks whether knees and ankles are clearly visible and inside the webcam frame
 * so we know whether to drive full-body legs or fall back to desk (upper-body) mode.
 */
export function detectLowerBodyVisibility(
  imageLandmarks: PoseLandmark[] | undefined,
  worldLandmarks: PoseLandmark[]
): boolean {
  if (worldLandmarks.length < 29) return false;
  const indices = [MP.LEFT_KNEE, MP.RIGHT_KNEE, MP.LEFT_ANKLE, MP.RIGHT_ANKLE];

  for (const idx of indices) {
    const w = worldLandmarks[idx];
    const vis = w?.visibility ?? 1;
    if (!w || vis < 0.52) return false;

    if (imageLandmarks && imageLandmarks[idx]) {
      const im = imageLandmarks[idx];
      const imVis = im.visibility ?? vis;
      if (imVis < 0.52) return false;
      if (im.y < 0.03 || im.y > 0.97 || im.x < 0.02 || im.x > 0.98) {
        return false;
      }
    }
  }
  return true;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function buildBasisQuat(
  leftHint: THREE.Vector3,
  upHint: THREE.Vector3
): THREE.Quaternion {
  const up = upHint.clone();
  if (up.lengthSq() < 1e-6) up.set(0, 1, 0);
  else up.normalize();

  const left = leftHint.clone();
  if (left.lengthSq() < 1e-6) left.set(1, 0, 0);
  else left.normalize();

  // forward = left x up  (verify: (+X) x (+Y) = +Z)
  const forward = new THREE.Vector3().crossVectors(left, up);
  if (forward.lengthSq() < 1e-6) {
    return new THREE.Quaternion();
  }
  forward.normalize();

  // Re-orthogonalize left = up x forward
  const orthoLeft = new THREE.Vector3().crossVectors(up, forward).normalize();

  const m = new THREE.Matrix4().makeBasis(orthoLeft, up, forward);
  return new THREE.Quaternion().setFromRotationMatrix(m);
}

function limbLocalQuat(
  worldDir: THREE.Vector3,
  parentWorldQuat: THREE.Quaternion
): THREE.Quaternion {
  if (worldDir.lengthSq() < 1e-6) return new THREE.Quaternion();
  const invParent = parentWorldQuat.clone().invert();
  const localDir = worldDir.clone().normalize().applyQuaternion(invParent);
  if (localDir.lengthSq() < 1e-6) return new THREE.Quaternion();
  localDir.normalize();
  return new THREE.Quaternion().setFromUnitVectors(DOWN_AXIS, localDir);
}

function toTuple(q: THREE.Quaternion): QuatTuple {
  return [q.x, q.y, q.z, q.w];
}

function fromTuple(t: QuatTuple): THREE.Quaternion {
  return new THREE.Quaternion(t[0], t[1], t[2], t[3]);
}

function clampEulerYXZ(
  q: THREE.Quaternion,
  maxYawRad: number,
  maxPitchRad: number,
  maxRollRad: number
): THREE.Quaternion {
  const e = new THREE.Euler().setFromQuaternion(q, 'YXZ');
  e.y = clamp(e.y, -maxYawRad, maxYawRad);
  e.x = clamp(e.x, -maxPitchRad, maxPitchRad);
  e.z = clamp(e.z, -maxRollRad, maxRollRad);
  return new THREE.Quaternion().setFromEuler(e);
}

function computeHandLocalQuat(
  worldLandmarks: PoseLandmark[],
  wristIdx: number,
  pinkyIdx: number,
  indexIdx: number,
  lowerArmWorldQuat: THREE.Quaternion
): THREE.Quaternion {
  const wrist = worldLandmarks[wristIdx];
  const pinky = worldLandmarks[pinkyIdx];
  const index = worldLandmarks[indexIdx];
  if (!wrist || !pinky || !index) return new THREE.Quaternion();
  const vis = Math.min(pinky.visibility ?? 1, index.visibility ?? 1);
  if (vis < 0.4) return new THREE.Quaternion();

  const wPos = mpWorldToActorVec(wrist);
  const tipMid = mpWorldToActorVec(pinky).add(mpWorldToActorVec(index)).multiplyScalar(0.5);
  const dir = tipMid.sub(wPos);
  if (dir.lengthSq() < 1e-5) return new THREE.Quaternion();

  const raw = limbLocalQuat(dir, lowerArmWorldQuat);
  return clampEulerYXZ(
    raw,
    (65 * Math.PI) / 180,
    (65 * Math.PI) / 180,
    (40 * Math.PI) / 180
  );
}

/**
 * Retargets 33 MediaPipe world landmarks into a local-space ActorPoseFrame
 * (always anatomical 1:1, anchored to the actor's stage mark, with smooth lower-body desk fallback).
 */
export function retargetLandmarksToPoseFrame(
  worldLandmarks: PoseLandmark[],
  imageLandmarks: PoseLandmark[] | undefined,
  basePose: ActorPose,
  lowerBodyBlend: number,
  t = 0
): { frame: ActorPoseFrame; fullBodyVisible: boolean } {
  const rest = getRestPoseFrame(basePose, t);
  if (worldLandmarks.length < 29) {
    return { frame: rest, fullBodyVisible: false };
  }

  const fullBodyVisible = detectLowerBodyVisibility(imageLandmarks, worldLandmarks);
  const lb = clamp(lowerBodyBlend, 0, 1);

  const p = (idx: number) => mpWorldToActorVec(worldLandmarks[idx]);

  const nose = p(MP.NOSE);
  const earL = p(MP.LEFT_EAR);
  const earR = p(MP.RIGHT_EAR);
  const shL = p(MP.LEFT_SHOULDER);
  const shR = p(MP.RIGHT_SHOULDER);
  const elL = p(MP.LEFT_ELBOW);
  const elR = p(MP.RIGHT_ELBOW);
  const wrL = p(MP.LEFT_WRIST);
  const wrR = p(MP.RIGHT_WRIST);
  const hipL = p(MP.LEFT_HIP);
  const hipR = p(MP.RIGHT_HIP);
  const kneeL = p(MP.LEFT_KNEE);
  const kneeR = p(MP.RIGHT_KNEE);
  const ankleL = p(MP.LEFT_ANKLE);
  const ankleR = p(MP.RIGHT_ANKLE);

  const midHip = hipL.clone().add(hipR).multiplyScalar(0.5);
  const midShoulder = shL.clone().add(shR).multiplyScalar(0.5);
  const torsoUp = midShoulder.clone().sub(midHip);

  // Hips orientation
  const hipLeft = hipL.clone().sub(hipR);
  let qHipsWorld = buildBasisQuat(hipLeft, torsoUp);

  // In upper-body / desk mode, keep hips gently grounded so sitting/standing legs stay tidy
  if (lb < 1) {
    const dampedHips = clampEulerYXZ(qHipsWorld, 0.35, 0.14, 0.12);
    qHipsWorld = dampedHips.clone().slerp(qHipsWorld, lb);
  }

  // Spine orientation (shoulder line + torso up)
  const shoulderLeft = shL.clone().sub(shR);
  const qSpineWorld = buildBasisQuat(shoulderLeft, torsoUp);
  const qSpineLocal = qHipsWorld.clone().invert().multiply(qSpineWorld);
  const qSpineClamped = clampEulerYXZ(qSpineLocal, 0.95, 0.7, 0.55);
  const qSpineWorldEffective = qHipsWorld.clone().multiply(qSpineClamped);

  // Head orientation (ears + nose)
  const earLeft = earL.clone().sub(earR);
  const midEar = earL.clone().add(earR).multiplyScalar(0.5);
  const headFwdRaw = nose.clone().sub(midEar);
  let qHeadLocal = new THREE.Quaternion();
  if (earLeft.lengthSq() > 1e-5 && headFwdRaw.lengthSq() > 1e-5) {
    const headUp = new THREE.Vector3().crossVectors(headFwdRaw, earLeft);
    if (headUp.lengthSq() > 1e-5) {
      const qHeadWorld = buildBasisQuat(earLeft, headUp);
      const rawHeadLocal = qSpineWorldEffective.clone().invert().multiply(qHeadWorld);
      qHeadLocal = clampEulerYXZ(
        rawHeadLocal,
        (75 * Math.PI) / 180,
        (45 * Math.PI) / 180,
        (35 * Math.PI) / 180
      );
    }
  }

  // Arms + Hands (parented to spine)
  const qUpperArmL = limbLocalQuat(elL.clone().sub(shL), qSpineWorldEffective);
  const qUpperArmLWorld = qSpineWorldEffective.clone().multiply(qUpperArmL);
  const qLowerArmL = limbLocalQuat(wrL.clone().sub(elL), qUpperArmLWorld);
  const qLowerArmLWorld = qUpperArmLWorld.clone().multiply(qLowerArmL);
  const qHandL = computeHandLocalQuat(
    worldLandmarks,
    MP.LEFT_WRIST,
    MP.LEFT_PINKY,
    MP.LEFT_INDEX,
    qLowerArmLWorld
  );

  const qUpperArmR = limbLocalQuat(elR.clone().sub(shR), qSpineWorldEffective);
  const qUpperArmRWorld = qSpineWorldEffective.clone().multiply(qUpperArmR);
  const qLowerArmR = limbLocalQuat(wrR.clone().sub(elR), qUpperArmRWorld);
  const qLowerArmRWorld = qUpperArmRWorld.clone().multiply(qLowerArmR);
  const qHandR = computeHandLocalQuat(
    worldLandmarks,
    MP.RIGHT_WRIST,
    MP.RIGHT_PINKY,
    MP.RIGHT_INDEX,
    qLowerArmRWorld
  );

  // Legs (parented to hips)
  const qUpperLegLTracked = limbLocalQuat(kneeL.clone().sub(hipL), qHipsWorld);
  const qUpperLegLWorld = qHipsWorld.clone().multiply(qUpperLegLTracked);
  const qLowerLegLTracked = limbLocalQuat(ankleL.clone().sub(kneeL), qUpperLegLWorld);

  const qUpperLegRTracked = limbLocalQuat(kneeR.clone().sub(hipR), qHipsWorld);
  const qUpperLegRWorld = qHipsWorld.clone().multiply(qUpperLegRTracked);
  const qLowerLegRTracked = limbLocalQuat(ankleR.clone().sub(kneeR), qUpperLegRWorld);

  // Blend legs with static rest pose using lowerBodyBlend
  const qUpperLegL = fromTuple(rest.bones.leftUpperLeg).slerp(qUpperLegLTracked, lb);
  const qLowerLegL = fromTuple(rest.bones.leftLowerLeg).slerp(qLowerLegLTracked, lb);
  const qUpperLegR = fromTuple(rest.bones.rightUpperLeg).slerp(qUpperLegRTracked, lb);
  const qLowerLegR = fromTuple(rest.bones.rightLowerLeg).slerp(qLowerLegRTracked, lb);

  // Pelvis height (crouch/stand) & subtle anchored weight shift in full-body mode
  const lowestAnkleY = Math.min(ankleL.y, ankleR.y);
  const hipAboveFloorFt = clamp((midHip.y - lowestAnkleY) * M_TO_FT + 0.14, 1.25, 2.95);
  const trackedHipsYOffset = clamp(hipAboveFloorFt - NEUTRAL_HIPS_Y, -1.5, 0.25);

  const midAnkle = ankleL.clone().add(ankleR).multiplyScalar(0.5);
  const trackedHipsXOffset = clamp((midHip.x - midAnkle.x) * M_TO_FT * 0.6, -0.4, 0.4);
  const trackedHipsZOffset = clamp((midHip.z - midAnkle.z) * M_TO_FT * 0.6, -0.4, 0.4);

  const hipsYOffset = rest.hipsYOffset + (trackedHipsYOffset - rest.hipsYOffset) * lb;
  const hipsXOffset = (rest.hipsXOffset ?? 0) + (trackedHipsXOffset - (rest.hipsXOffset ?? 0)) * lb;
  const hipsZOffset = (rest.hipsZOffset ?? 0) + (trackedHipsZOffset - (rest.hipsZOffset ?? 0)) * lb;

  return {
    fullBodyVisible,
    frame: {
      t,
      hipsYOffset,
      hipsXOffset,
      hipsZOffset,
      bones: {
        hips: toTuple(qHipsWorld),
        spine: toTuple(qSpineClamped),
        head: toTuple(qHeadLocal),
        leftUpperArm: toTuple(qUpperArmL),
        leftLowerArm: toTuple(qLowerArmL),
        leftHand: toTuple(qHandL),
        rightUpperArm: toTuple(qUpperArmR),
        rightLowerArm: toTuple(qLowerArmR),
        rightHand: toTuple(qHandR),
        leftUpperLeg: toTuple(qUpperLegL),
        leftLowerLeg: toTuple(qLowerLegL),
        rightUpperLeg: toTuple(qUpperLegR),
        rightLowerLeg: toTuple(qLowerLegR),
      },
    },
  };
}

/**
 * Precision One-Euro PoseFilter:
 * - Pre-filters 3D world landmarks with per-axis One-Euro (extra Z-depth damping for clean 2-inch canvas strokes)
 * - Smooths each bone quaternion with a velocity-adaptive One-Euro Quaternion Filter
 * - Smoothly blends lower-body visibility hysteresis
 */
export class PoseFilter {
  private lowerBodyBlend = 0;
  private smoothness = 0.45;
  private lastTimestampMs: number | null = null;
  private landmarkFilters: OneEuroVec3Filter[] = [];
  private boneFilters: Record<ActorBoneId, OneEuroQuatFilter>;
  private hipsYFilter: OneEuroScalarFilter;
  private hipsXFilter: OneEuroScalarFilter;
  private hipsZFilter: OneEuroScalarFilter;

  constructor(smoothness = 0.45) {
    this.smoothness = clamp(smoothness, 0, 1);
    const params = smoothnessToFilterParams(this.smoothness);
    this.landmarkFilters = Array.from({ length: 33 }, () => new OneEuroVec3Filter(params, 0.55));
    this.boneFilters = {} as Record<ActorBoneId, OneEuroQuatFilter>;
    for (const id of ACTOR_BONE_IDS) {
      this.boneFilters[id] = new OneEuroQuatFilter(params);
    }
    this.hipsYFilter = new OneEuroScalarFilter(params);
    this.hipsXFilter = new OneEuroScalarFilter(params);
    this.hipsZFilter = new OneEuroScalarFilter(params);
  }

  public setSmoothness(smoothness: number): void {
    this.smoothness = clamp(smoothness, 0, 1);
    const params = smoothnessToFilterParams(this.smoothness);
    for (const f of this.landmarkFilters) f.setParams(params);
    for (const id of ACTOR_BONE_IDS) this.boneFilters[id].setParams(params);
    this.hipsYFilter.setParams(params);
    this.hipsXFilter.setParams(params);
    this.hipsZFilter.setParams(params);
  }

  public reset(): void {
    this.lowerBodyBlend = 0;
    this.lastTimestampMs = null;
    for (const f of this.landmarkFilters) f.reset();
    for (const id of ACTOR_BONE_IDS) this.boneFilters[id].reset();
    this.hipsYFilter.reset();
    this.hipsXFilter.reset();
    this.hipsZFilter.reset();
  }

  public getLowerBodyBlend(): number {
    return this.lowerBodyBlend;
  }

  public update(
    worldLandmarks: PoseLandmark[],
    imageLandmarks: PoseLandmark[] | undefined,
    basePose: ActorPose,
    t: number,
    nowMs = performance.now()
  ): { frame: ActorPoseFrame; trackingMode: 'full' | 'upper' } {
    const dtSec =
      this.lastTimestampMs === null
        ? 1 / 30
        : clamp((nowMs - this.lastTimestampMs) / 1000, 1 / 120, 0.15);
    this.lastTimestampMs = nowMs;

    const visible = detectLowerBodyVisibility(imageLandmarks, worldLandmarks);
    const targetBlend = visible ? 1 : 0;
    this.lowerBodyBlend += (targetBlend - this.lowerBodyBlend) * 0.16;
    if (this.lowerBodyBlend < 0.01) this.lowerBodyBlend = 0;
    if (this.lowerBodyBlend > 0.99) this.lowerBodyBlend = 1;

    // Pre-filter 3D world landmarks with per-axis One-Euro (extra Z damping)
    const filteredWorld: PoseLandmark[] = worldLandmarks.map((lm, idx) => {
      if (idx >= this.landmarkFilters.length) return lm;
      const [fx, fy, fz] = this.landmarkFilters[idx].filter(lm.x, lm.y, lm.z, dtSec);
      return { x: fx, y: fy, z: fz, visibility: lm.visibility };
    });

    const { frame: raw } = retargetLandmarksToPoseFrame(
      filteredWorld,
      imageLandmarks,
      basePose,
      this.lowerBodyBlend,
      t
    );

    const trackingMode: 'full' | 'upper' = this.lowerBodyBlend >= 0.5 ? 'full' : 'upper';

    const filteredBones = {} as Record<ActorBoneId, QuatTuple>;
    const qTemp = new THREE.Quaternion();
    for (const id of ACTOR_BONE_IDS) {
      const rt = raw.bones[id];
      qTemp.set(rt[0], rt[1], rt[2], rt[3]);
      const fq = this.boneFilters[id].filter(qTemp, dtSec);
      filteredBones[id] = [fq.x, fq.y, fq.z, fq.w];
    }

    const out: ActorPoseFrame = {
      t,
      hipsYOffset: this.hipsYFilter.filter(raw.hipsYOffset, dtSec),
      hipsXOffset: this.hipsXFilter.filter(raw.hipsXOffset ?? 0, dtSec),
      hipsZOffset: this.hipsZFilter.filter(raw.hipsZOffset ?? 0, dtSec),
      bones: filteredBones,
    };
    return { frame: out, trackingMode };
  }
}
