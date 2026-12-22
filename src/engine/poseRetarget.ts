import * as THREE from 'three';
import type {
  ActorBoneId,
  ActorPose,
  ActorPoseFrame,
  QuatTuple,
} from '../types/scene';
import {
  ACTOR_BONE_IDS,
  NEUTRAL_HIPS_Y,
  getRestPoseFrame,
} from './actorRig';
import {
  OneEuroQuatFilter,
  OneEuroScalarFilter,
  OneEuroVec3Filter,
  smoothnessToFilterParams,
  smoothnessToZoneFilterParams,
  type FilterZone,
} from './oneEuro';

export interface PoseLandmark {
  x: number;
  y: number;
  z: number;
  visibility?: number;
}

export interface PostureCalibration {
  headOffsetInv?: THREE.Quaternion;
  torsoPitchOffset?: number;
  neutralNeckLenRatio?: number;
  neutralEarForwardRatio?: number;
  neutralShoulderHunchZ?: number;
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
  LEFT_HEEL: 29,
  RIGHT_HEEL: 30,
  LEFT_FOOT_INDEX: 31,
  RIGHT_FOOT_INDEX: 32,
} as const;

const M_TO_FT = 3.28084;
const DOWN_AXIS = new THREE.Vector3(0, -1, 0);
const FWD_AXIS = new THREE.Vector3(0, 0, 1);

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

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

/**
 * Extracts a clean unit 3D head rotation quaternion from MediaPipe FaceLandmarker's
 * 4x4 column-major facialTransformationMatrix (used silently to drive crisp 6-DOF head/neck
 * orientation on the faceless wooden artist's dummy).
 */
export function extractHeadRotationFromMatrix(
  transformMatrixData?: ArrayLike<number> | null
): THREE.Quaternion | null {
  if (!transformMatrixData || transformMatrixData.length < 16) return null;
  const m = new THREE.Matrix4().fromArray(Array.from(transformMatrixData));
  const rot = new THREE.Matrix4().extractRotation(m);
  return new THREE.Quaternion().setFromRotationMatrix(rot).normalize();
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

  const orthoLeft = new THREE.Vector3().crossVectors(up, forward).normalize();
  const m = new THREE.Matrix4().makeBasis(orthoLeft, up, forward);
  return new THREE.Quaternion().setFromRotationMatrix(m);
}

function limbLocalQuat(
  worldDir: THREE.Vector3,
  parentWorldQuat: THREE.Quaternion,
  restAxis: THREE.Vector3 = DOWN_AXIS
): THREE.Quaternion {
  if (worldDir.lengthSq() < 1e-6) return new THREE.Quaternion();
  const invParent = parentWorldQuat.clone().invert();
  const localDir = worldDir.clone().normalize().applyQuaternion(invParent);
  if (localDir.lengthSq() < 1e-6) return new THREE.Quaternion();
  localDir.normalize();
  return new THREE.Quaternion().setFromUnitVectors(restAxis, localDir);
}

const MANNEQUIN_UPPER_ARM = 0.9;
const MANNEQUIN_LOWER_ARM = 0.86;
const MANNEQUIN_ARM_MAX = MANNEQUIN_UPPER_ARM + MANNEQUIN_LOWER_ARM;

/**
 * Analytical 2-Bone Arm IK (Wrist Target + Elbow Pole Vector):
 * Locks onto the tracked wrist trajectory scaled to the mannequin's fixed arm segment lengths
 * (L1 = 0.90, L2 = 0.86) and uses the tracked elbow strictly as the pole hinge plane,
 * eliminating elbow depth jitter on paintbrush strokes while preserving true humeral axial roll.
 */
export function solveArmLocalQuaternions(
  shoulder: THREE.Vector3,
  elbow: THREE.Vector3,
  wrist: THREE.Vector3,
  parentWorldQuat: THREE.Quaternion
): {
  qUpperLocal: THREE.Quaternion;
  qLowerLocal: THREE.Quaternion;
  qLowerWorld: THREE.Quaternion;
} {
  const rawUpperVec = elbow.clone().sub(shoulder);
  const rawLowerVec = wrist.clone().sub(elbow);
  const targetVec = wrist.clone().sub(shoulder);
  const targetDist = targetVec.length();

  if (targetDist < 1e-5 || rawUpperVec.lengthSq() < 1e-6) {
    const swingUpperLocal = limbLocalQuat(rawUpperVec, parentWorldQuat);
    const qUpperWorld = parentWorldQuat.clone().multiply(swingUpperLocal).normalize();
    return {
      qUpperLocal: swingUpperLocal,
      qLowerLocal: new THREE.Quaternion(),
      qLowerWorld: qUpperWorld,
    };
  }

  const uLen = Math.max(0.08, rawUpperVec.length());
  const lLen = Math.max(0.08, rawLowerVec.length());
  const humanMax = uLen + lLen;

  const L1 = MANNEQUIN_UPPER_ARM;
  const L2 = MANNEQUIN_LOWER_ARM;
  const reachFrac = clamp(targetDist / humanMax, 0.12, 0.995);
  const D = clamp(reachFrac * MANNEQUIN_ARM_MAX, Math.abs(L1 - L2) + 0.05, MANNEQUIN_ARM_MAX - 0.005);

  const targetDir = targetVec.clone().divideScalar(targetDist);
  const cosAlpha = clamp((L1 * L1 + D * D - L2 * L2) / (2 * L1 * D), -1, 1);
  const alpha = Math.acos(cosAlpha);

  // Extract elbow pole vector perpendicular to shoulder->wrist target line
  const pole = rawUpperVec.clone().addScaledVector(targetDir, -rawUpperVec.dot(targetDir));
  let poleDir: THREE.Vector3;
  if (pole.lengthSq() > 1e-6) {
    poleDir = pole.normalize();
  } else {
    const fallback = Math.abs(targetDir.z) < 0.9 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, -1, 0);
    poleDir = fallback.addScaledVector(targetDir, -fallback.dot(targetDir)).normalize();
  }

  const solvedUpperDir = targetDir
    .clone()
    .multiplyScalar(Math.cos(alpha))
    .addScaledVector(poleDir, Math.sin(alpha))
    .normalize();
  const solvedElbowRel = solvedUpperDir.clone().multiplyScalar(L1);
  const solvedWristRel = targetDir.clone().multiplyScalar(D);
  const solvedLowerDir = solvedWristRel.clone().sub(solvedElbowRel).normalize();

  const swingUpperLocal = limbLocalQuat(solvedUpperDir, parentWorldQuat);

  // Build twist-consistent orthonormal upper-arm frame from solved anatomical flexion plane
  const bendFwd = solvedLowerDir
    .clone()
    .addScaledVector(solvedUpperDir, -solvedLowerDir.dot(solvedUpperDir));
  const bendMag = bendFwd.length();

  let qUpperLocal = swingUpperLocal;
  if (bendMag > 0.08) {
    const yAxis = solvedUpperDir.clone().negate();
    const zAxis = bendFwd.clone().divideScalar(bendMag);
    const xAxis = new THREE.Vector3().crossVectors(yAxis, zAxis);
    if (xAxis.lengthSq() > 1e-6) {
      xAxis.normalize();
      const rotMat = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
      const planeUpperWorld = new THREE.Quaternion().setFromRotationMatrix(rotMat).normalize();
      const planeUpperLocal = parentWorldQuat.clone().invert().multiply(planeUpperWorld).normalize();
      const blend = smoothstep(0.08, 0.25, bendMag);
      qUpperLocal = swingUpperLocal.clone().slerp(planeUpperLocal, blend).normalize();
    }
  }

  const qUpperWorld = parentWorldQuat.clone().multiply(qUpperLocal).normalize();
  const qLowerLocal = limbLocalQuat(solvedLowerDir, qUpperWorld);
  const qLowerWorld = qUpperWorld.clone().multiply(qLowerLocal).normalize();
  return { qUpperLocal, qLowerLocal, qLowerWorld };
}

function toTuple(q: THREE.Quaternion): QuatTuple {
  return [q.x, q.y, q.z, q.w];
}

function fromTuple(t: QuatTuple): THREE.Quaternion {
  return new THREE.Quaternion(t[0], t[1], t[2], t[3]).normalize();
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

function scaleQuat(q: THREE.Quaternion, frac: number): THREE.Quaternion {
  return new THREE.Quaternion().slerp(q, clamp(frac, 0, 1)).normalize();
}

function computePoseHandLocalQuat(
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
  return clampEulerYXZ(raw, (65 * Math.PI) / 180, (65 * Math.PI) / 180, (40 * Math.PI) / 180);
}

export interface RetargetDiagnostics {
  rawHeadWorldQuat: THREE.Quaternion | null;
  rawTorsoPitchRad: number;
  neckLenRatio: number;
  earForwardRatio: number;
  shoulderHunchZ: number;
}

/**
 * Retargets 33 MediaPipe Pose world landmarks + optional silent FaceLandmarker 6-DOF head quaternion
 * into a 20-joint Faceless Wooden Artist's Dummy ActorPoseFrame with:
 * - 3-part curved spine (spine + abdomen + chest)
 * - Bilateral & asymmetric shoulder shrugs + slouch/hunch (leftClavicle / rightClavicle)
 * - Biomechanical forward neck crane / chin tuck (neck + head)
 * - 3-point anatomical arm-plane humeral twist solver
 * - Full-body legs/ankles with smooth desk fallback
 */
export function retargetLandmarksToPoseFrame(
  worldLandmarks: PoseLandmark[],
  imageLandmarks: PoseLandmark[] | undefined,
  basePose: ActorPose,
  lowerBodyBlend: number,
  t = 0,
  faceHeadWorldQuat?: THREE.Quaternion | null,
  calibration?: PostureCalibration | null
): {
  frame: ActorPoseFrame;
  fullBodyVisible: boolean;
  diagnostics: RetargetDiagnostics;
} {
  const rest = getRestPoseFrame(basePose, t);
  if (worldLandmarks.length < 29) {
    return {
      frame: rest,
      fullBodyVisible: false,
      diagnostics: {
        rawHeadWorldQuat: null,
        rawTorsoPitchRad: 0,
        neckLenRatio: 0.42,
        earForwardRatio: 0,
        shoulderHunchZ: 0,
      },
    };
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
  const midEar = earL.clone().add(earR).multiplyScalar(0.5);
  const torsoUp = midShoulder.clone().sub(midHip);
  const torsoLen = Math.max(0.25, torsoUp.length());

  // Hips orientation
  const hipLeft = hipL.clone().sub(hipR);
  let qHipsWorld = buildBasisQuat(hipLeft, torsoUp);
  if (lb < 1) {
    const dampedHips = clampEulerYXZ(qHipsWorld, 0.35, 0.12, 0.1);
    qHipsWorld = dampedHips.clone().slerp(qHipsWorld, lb).normalize();
  }

  // 3-part curved spine: lumbar (spine 30%) + waist (abdomen 35%) + ribcage (chest 35%)
  const shoulderLeft = shL.clone().sub(shR);
  const qTorsoWorld = buildBasisQuat(shoulderLeft, torsoUp);
  const rawTorsoEuler = new THREE.Euler().setFromQuaternion(qTorsoWorld, 'YXZ');
  const rawTorsoPitchRad = rawTorsoEuler.x;

  let qTorsoCalibrated = qTorsoWorld.clone();
  if (calibration?.torsoPitchOffset) {
    const pitchCorr = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(1, 0, 0),
      -calibration.torsoPitchOffset * 0.75
    );
    qTorsoCalibrated = pitchCorr.multiply(qTorsoCalibrated).normalize();
  }

  const qTorsoLocal = clampEulerYXZ(
    qHipsWorld.clone().invert().multiply(qTorsoCalibrated),
    0.98,
    0.75,
    0.58
  );
  const qSpineLocal = scaleQuat(qTorsoLocal, 0.3);
  const qAbdomenLocal = scaleQuat(qTorsoLocal, 0.35);
  let qChestLocal = scaleQuat(qTorsoLocal, 0.35);
  const qBaseChestWorld = qHipsWorld
    .clone()
    .multiply(qSpineLocal)
    .multiply(qAbdomenLocal)
    .multiply(qChestLocal)
    .normalize();

  // Resolve precision 6-DOF Head rotation first so ~10% subtly couples into Upper Chest
  let rawHeadWorldQuat: THREE.Quaternion | null = null;
  if (faceHeadWorldQuat) {
    rawHeadWorldQuat = faceHeadWorldQuat.clone().normalize();
  } else {
    const earLeft = earL.clone().sub(earR);
    const headFwdRaw = nose.clone().sub(midEar);
    if (earLeft.lengthSq() > 1e-5 && headFwdRaw.lengthSq() > 1e-5) {
      const headUp = new THREE.Vector3().crossVectors(headFwdRaw, earLeft);
      if (headUp.lengthSq() > 1e-5) {
        rawHeadWorldQuat = buildBasisQuat(earLeft, headUp);
      }
    }
  }

  let headRelToTorso: THREE.Quaternion | null = null;
  if (rawHeadWorldQuat) {
    let calibratedHead = rawHeadWorldQuat.clone();
    if (calibration?.headOffsetInv) {
      calibratedHead = calibration.headOffsetInv.clone().multiply(calibratedHead).normalize();
    }
    headRelToTorso = clampEulerYXZ(
      qBaseChestWorld.clone().invert().multiply(calibratedHead),
      (78 * Math.PI) / 180,
      (48 * Math.PI) / 180,
      (38 * Math.PI) / 180
    );
    // Bleed 10% of head turn/nod into upper chest for organic follow-through
    qChestLocal = qChestLocal.clone().multiply(scaleQuat(headRelToTorso, 0.1)).normalize();
  }

  const qChestWorld = qHipsWorld
    .clone()
    .multiply(qSpineLocal)
    .multiply(qAbdomenLocal)
    .multiply(qChestLocal)
    .normalize();

  // Bilateral + asymmetric shoulder shrug & hunch measurements in chest-local frame
  const invChest = qChestWorld.clone().invert();
  const earRelChest = midEar.clone().sub(midShoulder).applyQuaternion(invChest);
  const neckLenRatio = clamp(earRelChest.y / torsoLen, 0.15, 0.75);
  const earForwardRatio = clamp(earRelChest.z / torsoLen, -0.45, 0.55);

  const shLLocal = shL.clone().sub(midShoulder).applyQuaternion(invChest);
  const shRLocal = shR.clone().sub(midShoulder).applyQuaternion(invChest);
  const shoulderHalfWidth = Math.max(0.08, shL.distanceTo(shR) * 0.5);
  const shoulderHunchZ = clamp(((shLLocal.z + shRLocal.z) * 0.5) / shoulderHalfWidth, -0.4, 0.4);

  // Bilateral shrug: when ears approach shoulders (neckLenRatio drops below neutral), BOTH clavicles lift
  const neutralNeckLen = calibration?.neutralNeckLenRatio ?? 0.42;
  const bilateralShrug = clamp((neutralNeckLen - neckLenRatio) * 2.2, -0.22, 0.36);

  const neutralHunch = calibration?.neutralShoulderHunchZ ?? 0;
  const bilateralHunch = clamp((shoulderHunchZ - neutralHunch) * 0.85, -0.2, 0.25);

  const asymLiftL = clamp((shLLocal.y / shoulderHalfWidth) * 0.9, -0.24, 0.28);
  const asymFwdL = clamp((shLLocal.z / shoulderHalfWidth) * 0.6, -0.22, 0.22);
  const clavLiftL = clamp(bilateralShrug + asymLiftL, -0.26, 0.4);
  const clavFwdL = clamp(bilateralHunch + asymFwdL, -0.25, 0.28);
  const qClavicleL = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(0, -clavFwdL, clavLiftL, 'YXZ')
  );

  const asymLiftR = clamp((shRLocal.y / shoulderHalfWidth) * 0.9, -0.24, 0.28);
  const asymFwdR = clamp((shRLocal.z / shoulderHalfWidth) * 0.6, -0.22, 0.22);
  const clavLiftR = clamp(bilateralShrug + asymLiftR, -0.26, 0.4);
  const clavFwdR = clamp(bilateralHunch + asymFwdR, -0.25, 0.28);
  const qClavicleR = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(0, clavFwdR, -clavLiftR, 'YXZ')
  );

  // Biomechanical Forward Neck Crane + remaining 90% head rotation split (30% neck / 60% head)
  const neutralEarFwd = calibration?.neutralEarForwardRatio ?? 0;
  const cranePitchRad = clamp((earForwardRatio - neutralEarFwd) * 1.15, -0.24, 0.34);
  const qNeckCrane = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(1, 0, 0),
    cranePitchRad
  );
  const qHeadCounterCrane = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(1, 0, 0),
    -cranePitchRad * 0.85
  );

  let qNeckLocal = qNeckCrane.clone();
  let qHeadLocal = qHeadCounterCrane.clone();
  if (headRelToTorso) {
    // 10% already in chest; remaining 90% splits cleanly 30% neck / 60% head
    qNeckLocal = qNeckCrane.clone().multiply(scaleQuat(headRelToTorso, 0.3)).normalize();
    qHeadLocal = qHeadCounterCrane.clone().multiply(scaleQuat(headRelToTorso, 0.6)).normalize();
  }

  // Arms + Wrists via 3-point anatomical arm-plane solver
  const qClavLWorld = qChestWorld.clone().multiply(qClavicleL).normalize();
  const leftArm = solveArmLocalQuaternions(shL, elL, wrL, qClavLWorld);
  const qHandL = computePoseHandLocalQuat(
    worldLandmarks,
    MP.LEFT_WRIST,
    MP.LEFT_PINKY,
    MP.LEFT_INDEX,
    leftArm.qLowerWorld
  );

  const qClavRWorld = qChestWorld.clone().multiply(qClavicleR).normalize();
  const rightArm = solveArmLocalQuaternions(shR, elR, wrR, qClavRWorld);
  const qHandR = computePoseHandLocalQuat(
    worldLandmarks,
    MP.RIGHT_WRIST,
    MP.RIGHT_PINKY,
    MP.RIGHT_INDEX,
    rightArm.qLowerWorld
  );

  // Legs + Ankles (parented to hips, blended with static rest pose via lowerBodyBlend)
  const qUpperLegLTracked = limbLocalQuat(kneeL.clone().sub(hipL), qHipsWorld);
  const qUpperLegLWorld = qHipsWorld.clone().multiply(qUpperLegLTracked);
  const qLowerLegLTracked = limbLocalQuat(ankleL.clone().sub(kneeL), qUpperLegLWorld);
  const qLowerLegLWorld = qUpperLegLWorld.clone().multiply(qLowerLegLTracked);

  const qUpperLegRTracked = limbLocalQuat(kneeR.clone().sub(hipR), qHipsWorld);
  const qUpperLegRWorld = qHipsWorld.clone().multiply(qUpperLegRTracked);
  const qLowerLegRTracked = limbLocalQuat(ankleR.clone().sub(kneeR), qUpperLegRWorld);
  const qLowerLegRWorld = qUpperLegRWorld.clone().multiply(qLowerLegRTracked);

  let qFootLTracked = new THREE.Quaternion();
  let qFootRTracked = new THREE.Quaternion();
  if (worldLandmarks.length >= 33) {
    const heelL = p(MP.LEFT_HEEL);
    const toeL = p(MP.LEFT_FOOT_INDEX);
    const footDirL = toeL.clone().sub(heelL);
    if (footDirL.lengthSq() > 1e-4) {
      qFootLTracked = clampEulerYXZ(
        limbLocalQuat(footDirL, qLowerLegLWorld, FWD_AXIS),
        0.4,
        0.55,
        0.25
      );
    }
    const heelR = p(MP.RIGHT_HEEL);
    const toeR = p(MP.RIGHT_FOOT_INDEX);
    const footDirR = toeR.clone().sub(heelR);
    if (footDirR.lengthSq() > 1e-4) {
      qFootRTracked = clampEulerYXZ(
        limbLocalQuat(footDirR, qLowerLegRWorld, FWD_AXIS),
        0.4,
        0.55,
        0.25
      );
    }
  }

  const qUpperLegL = fromTuple(rest.bones.leftUpperLeg).slerp(qUpperLegLTracked, lb);
  const qLowerLegL = fromTuple(rest.bones.leftLowerLeg).slerp(qLowerLegLTracked, lb);
  const qFootL = fromTuple(rest.bones.leftFoot).slerp(qFootLTracked, lb);
  const qUpperLegR = fromTuple(rest.bones.rightUpperLeg).slerp(qUpperLegRTracked, lb);
  const qLowerLegR = fromTuple(rest.bones.rightLowerLeg).slerp(qLowerLegRTracked, lb);
  const qFootR = fromTuple(rest.bones.rightFoot).slerp(qFootRTracked, lb);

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
    diagnostics: {
      rawHeadWorldQuat,
      rawTorsoPitchRad,
      neckLenRatio,
      earForwardRatio,
      shoulderHunchZ,
    },
    frame: {
      t,
      hipsYOffset,
      hipsXOffset,
      hipsZOffset,
      bones: {
        hips: toTuple(qHipsWorld),
        spine: toTuple(qSpineLocal),
        abdomen: toTuple(qAbdomenLocal),
        chest: toTuple(qChestLocal),
        neck: toTuple(qNeckLocal),
        head: toTuple(qHeadLocal),
        leftClavicle: toTuple(qClavicleL),
        leftUpperArm: toTuple(leftArm.qUpperLocal),
        leftLowerArm: toTuple(leftArm.qLowerLocal),
        leftHand: toTuple(qHandL),
        rightClavicle: toTuple(qClavicleR),
        rightUpperArm: toTuple(rightArm.qUpperLocal),
        rightLowerArm: toTuple(rightArm.qLowerLocal),
        rightHand: toTuple(qHandR),
        leftUpperLeg: toTuple(qUpperLegL),
        leftLowerLeg: toTuple(qLowerLegL),
        leftFoot: toTuple(qFootL),
        rightUpperLeg: toTuple(qUpperLegR),
        rightLowerLeg: toTuple(qLowerLegR),
        rightFoot: toTuple(qFootR),
      },
    },
  };
}

function getBoneFilterZone(id: ActorBoneId): FilterZone {
  if (
    id === 'hips' ||
    id === 'spine' ||
    id === 'abdomen' ||
    id === 'chest' ||
    id === 'leftClavicle' ||
    id === 'rightClavicle'
  ) {
    return 'core';
  }
  if (id === 'neck' || id === 'head') {
    return 'head';
  }
  return 'limb';
}

const CALIBRATION_WINDOW_FRAMES = 20;

/**
 * Precision One-Euro PoseFilter:
 * - Pre-filters 3D world landmarks with per-axis One-Euro (extra Z-depth damping)
 * - Uses per-zone One-Euro profiles (heavy grounded core, snappy head, crisp limbs)
 * - Supports rolling-window averaged 5-baseline Auto-Zero neutral calibration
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
  private calibration: PostureCalibration | null = null;
  private diagHistory: RetargetDiagnostics[] = [];

  constructor(smoothness = 0.45) {
    this.smoothness = clamp(smoothness, 0, 1);
    const baseParams = smoothnessToFilterParams(this.smoothness);
    const coreParams = smoothnessToZoneFilterParams(this.smoothness, 'core');
    this.landmarkFilters = Array.from({ length: 33 }, () => new OneEuroVec3Filter(baseParams, 0.55));
    this.boneFilters = {} as Record<ActorBoneId, OneEuroQuatFilter>;
    for (const id of ACTOR_BONE_IDS) {
      this.boneFilters[id] = new OneEuroQuatFilter(
        smoothnessToZoneFilterParams(this.smoothness, getBoneFilterZone(id))
      );
    }
    this.hipsYFilter = new OneEuroScalarFilter(coreParams);
    this.hipsXFilter = new OneEuroScalarFilter(coreParams);
    this.hipsZFilter = new OneEuroScalarFilter(coreParams);
  }

  public setSmoothness(smoothness: number): void {
    this.smoothness = clamp(smoothness, 0, 1);
    const baseParams = smoothnessToFilterParams(this.smoothness);
    const coreParams = smoothnessToZoneFilterParams(this.smoothness, 'core');
    for (const f of this.landmarkFilters) f.setParams(baseParams);
    for (const id of ACTOR_BONE_IDS) {
      this.boneFilters[id].setParams(
        smoothnessToZoneFilterParams(this.smoothness, getBoneFilterZone(id))
      );
    }
    this.hipsYFilter.setParams(coreParams);
    this.hipsXFilter.setParams(coreParams);
    this.hipsZFilter.setParams(coreParams);
  }

  /**
   * Averages the last ~0.65s of neutral posture diagnostics (avoiding single-frame twitch bias)
   * so laptop-webcam tilt, bilateral shrug baseline, and neck crane are cleanly zeroed.
   */
  public captureNeutralCalibration(): void {
    const hist = this.diagHistory;
    if (hist.length === 0) return;

    let sumPitch = 0;
    let sumNeckLen = 0;
    let sumEarFwd = 0;
    let sumHunch = 0;
    let qx = 0;
    let qy = 0;
    let qz = 0;
    let qw = 0;
    let headRef: THREE.Quaternion | null = null;
    let headCount = 0;

    for (const d of hist) {
      sumPitch += d.rawTorsoPitchRad;
      sumNeckLen += d.neckLenRatio;
      sumEarFwd += d.earForwardRatio;
      sumHunch += d.shoulderHunchZ;
      if (d.rawHeadWorldQuat) {
        const q = d.rawHeadWorldQuat;
        if (!headRef) headRef = q;
        const sign = headRef.dot(q) < 0 ? -1 : 1;
        qx += q.x * sign;
        qy += q.y * sign;
        qz += q.z * sign;
        qw += q.w * sign;
        headCount += 1;
      }
    }

    let headOffsetInv: THREE.Quaternion | undefined;
    if (headCount > 0) {
      const len = Math.hypot(qx, qy, qz, qw) || 1;
      const avgHead = new THREE.Quaternion(qx / len, qy / len, qz / len, qw / len);
      const e = new THREE.Euler().setFromQuaternion(avgHead, 'YXZ');
      const neutralBias = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(
          clamp(e.x, -0.55, 0.55),
          clamp(e.y, -0.35, 0.35),
          clamp(e.z, -0.25, 0.25),
          'YXZ'
        )
      );
      headOffsetInv = neutralBias.invert();
    }

    const n = hist.length;
    this.calibration = {
      headOffsetInv,
      torsoPitchOffset: clamp(sumPitch / n, -0.45, 0.45),
      neutralNeckLenRatio: sumNeckLen / n,
      neutralEarForwardRatio: sumEarFwd / n,
      neutralShoulderHunchZ: sumHunch / n,
    };
  }

  public clearCalibration(): void {
    this.calibration = null;
  }

  public reset(): void {
    this.lowerBodyBlend = 0;
    this.lastTimestampMs = null;
    this.calibration = null;
    this.diagHistory = [];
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
    nowMs = performance.now(),
    faceHeadWorldQuat?: THREE.Quaternion | null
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

    const filteredWorld: PoseLandmark[] = worldLandmarks.map((lm, idx) => {
      if (idx >= this.landmarkFilters.length) return lm;
      const [fx, fy, fz] = this.landmarkFilters[idx].filter(lm.x, lm.y, lm.z, dtSec);
      return { x: fx, y: fy, z: fz, visibility: lm.visibility };
    });

    const { frame: raw, diagnostics } = retargetLandmarksToPoseFrame(
      filteredWorld,
      imageLandmarks,
      basePose,
      this.lowerBodyBlend,
      t,
      faceHeadWorldQuat,
      this.calibration
    );
    this.diagHistory.push(diagnostics);
    if (this.diagHistory.length > CALIBRATION_WINDOW_FRAMES) {
      this.diagHistory.shift();
    }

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
