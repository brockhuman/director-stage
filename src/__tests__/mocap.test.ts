// @vitest-environment jsdom
import { describe, expect, it, beforeEach } from 'vitest';
import * as THREE from 'three';
import {
  ACTOR_BONE_IDS,
  applyPoseToActorRig,
  buildArticulatedActorGroup,
  getRestPoseFrame,
} from '../engine/actorRig';
import {
  MP,
  PoseFilter,
  detectLowerBodyVisibility,
  extractHeadRotationFromMatrix,
  retargetLandmarksToPoseFrame,
  solveArmLocalQuaternions,
  type PoseLandmark,
} from '../engine/poseRetarget';
import {
  compactPoseFrame,
  evaluateActorPoseAtTime,
  smoothActorMotionClip,
} from '../engine/actorMotion';
import {
  OneEuroQuatFilter,
  OneEuroScalarFilter,
  smoothnessToFilterParams,
  smoothnessToZoneFilterParams,
} from '../engine/oneEuro';
import {
  clearLiveActorPose,
  getSmoothedLiveActorPose,
  setLiveActorPose,
} from '../engine/livePoseRegistry';
import { buildPropGroup } from '../engine/props';
import { createStarterSnapshot, useDirectorStore } from '../state/store';
import type { ActorMotionClip } from '../types/scene';

/**
 * Creates a clean neutral standing 33-landmark MediaPipe World skeleton (meters, +Y down, +X anatomical left, -Z forward).
 */
function makeNeutralLandmarks(lowerBodyVisible = true): {
  world: PoseLandmark[];
  image: PoseLandmark[];
} {
  const world: PoseLandmark[] = Array.from({ length: 33 }, () => ({
    x: 0,
    y: 0,
    z: 0,
    visibility: 0.99,
  }));

  // Head
  world[MP.NOSE] = { x: 0, y: -0.68, z: -0.1, visibility: 0.99 };
  world[MP.LEFT_EAR] = { x: 0.08, y: -0.68, z: 0, visibility: 0.99 };
  world[MP.RIGHT_EAR] = { x: -0.08, y: -0.68, z: 0, visibility: 0.99 };

  // Shoulders & Arms (hanging straight down in +Y)
  world[MP.LEFT_SHOULDER] = { x: 0.2, y: -0.45, z: 0, visibility: 0.99 };
  world[MP.RIGHT_SHOULDER] = { x: -0.2, y: -0.45, z: 0, visibility: 0.99 };
  world[MP.LEFT_ELBOW] = { x: 0.2, y: -0.15, z: 0, visibility: 0.99 };
  world[MP.RIGHT_ELBOW] = { x: -0.2, y: -0.15, z: 0, visibility: 0.99 };
  world[MP.LEFT_WRIST] = { x: 0.2, y: 0.15, z: 0, visibility: 0.99 };
  world[MP.RIGHT_WRIST] = { x: -0.2, y: 0.15, z: 0, visibility: 0.99 };

  // Hips & Legs
  world[MP.LEFT_HIP] = { x: 0.12, y: 0, z: 0, visibility: 0.99 };
  world[MP.RIGHT_HIP] = { x: -0.12, y: 0, z: 0, visibility: 0.99 };

  const legVis = lowerBodyVisible ? 0.95 : 0.1;
  world[MP.LEFT_KNEE] = { x: 0.12, y: 0.42, z: 0, visibility: legVis };
  world[MP.RIGHT_KNEE] = { x: -0.12, y: 0.42, z: 0, visibility: legVis };
  world[MP.LEFT_ANKLE] = { x: 0.12, y: 0.84, z: 0, visibility: legVis };
  world[MP.RIGHT_ANKLE] = { x: -0.12, y: 0.84, z: 0, visibility: legVis };

  const image: PoseLandmark[] = world.map((w, idx) => ({
    x: 0.5 + w.x * 0.4,
    y: lowerBodyVisible || idx < MP.LEFT_KNEE ? 0.5 + w.y * 0.45 : 1.2,
    z: w.z,
    visibility: w.visibility,
  }));

  return { world, image };
}

describe('Articulated Clay Rig & Webcam Mocap Retargeting', () => {
  beforeEach(() => {
    useDirectorStore.getState().resetStudio();
  });

  it('builds all 20 uniquely named joints on the faceless wooden artist dummy with zero cartoon face meshes', () => {
    const snap = createStarterSnapshot();
    const actor = snap.actors[0];
    const rig = buildArticulatedActorGroup(actor, 0);

    expect(rig.group.name).toBe('Actor_A');
    expect(rig.group.userData.entityKind).toBe('actor');
    expect(rig.group.userData.entityId).toBe(actor.id);
    expect(ACTOR_BONE_IDS).toHaveLength(20);

    for (const boneId of ACTOR_BONE_IDS) {
      expect(rig.bones[boneId]).toBeDefined();
      expect(rig.bones[boneId].name).toBe(`Actor_A_Joint_${boneId}`);
    }

    // Faceless wooden dummy: no eye, brow, or jaw meshes
    expect(rig.group.getObjectByName('Actor_A_Eye_L')).toBeUndefined();
    expect(rig.group.getObjectByName('Actor_A_Brow_L')).toBeUndefined();
    expect(rig.group.getObjectByName('Actor_A_Jaw')).toBeUndefined();

    // Applying sitting rest pose lowers hips and bends thighs forward
    applyPoseToActorRig(rig, getRestPoseFrame('sitting'));
    expect(rig.hips.position.y).toBeLessThan(2.0);
    expect(Math.abs(rig.leftUpperLeg.quaternion.x)).toBeGreaterThan(0.5);
  });

  it('maps webcam landmarks anatomically 1:1 (right arm -> actor right arm at -X, forward -> +Z)', () => {
    const { world, image } = makeNeutralLandmarks(true);

    // Raise person's anatomical RIGHT arm out to their right (-X in MP world)
    world[MP.RIGHT_ELBOW] = { x: -0.5, y: -0.45, z: 0, visibility: 0.99 };
    world[MP.RIGHT_WRIST] = { x: -0.8, y: -0.45, z: 0, visibility: 0.99 };

    // Reach person's anatomical LEFT arm forward toward webcam (-Z in MP world)
    world[MP.LEFT_ELBOW] = { x: 0.2, y: -0.45, z: -0.3, visibility: 0.99 };
    world[MP.LEFT_WRIST] = { x: 0.2, y: -0.45, z: -0.6, visibility: 0.99 };

    const { frame, fullBodyVisible } = retargetLandmarksToPoseFrame(
      world,
      image,
      'standing',
      1.0,
      0
    );
    expect(fullBodyVisible).toBe(true);

    const snap = createStarterSnapshot();
    const actor = { ...snap.actors[0], position: { x: 0, y: 0, z: 0 }, rotationY: 0 };
    const rig = buildArticulatedActorGroup(actor, 0);
    applyPoseToActorRig(rig, frame);
    rig.group.updateWorldMatrix(true, true);

    const shRPos = new THREE.Vector3();
    const elRPos = new THREE.Vector3();
    rig.rightUpperArm.getWorldPosition(shRPos);
    rig.rightLowerArm.getWorldPosition(elRPos);
    const rightArmDir = elRPos.sub(shRPos).normalize();
    // Actor's anatomical right arm should point along -X
    expect(rightArmDir.x).toBeLessThan(-0.85);

    const shLPos = new THREE.Vector3();
    const elLPos = new THREE.Vector3();
    rig.leftUpperArm.getWorldPosition(shLPos);
    rig.leftLowerArm.getWorldPosition(elLPos);
    const leftArmDir = elLPos.sub(shLPos).normalize();
    // Actor's anatomical left arm should point forward along +Z
    expect(leftArmDir.z).toBeGreaterThan(0.85);
  });

  it('falls back cleanly to static standing/sitting lower body when framed waist-up at a desk', () => {
    const { world, image } = makeNeutralLandmarks(false);
    expect(detectLowerBodyVisibility(image, world)).toBe(false);

    // Raise right arm while seated at desk
    world[MP.RIGHT_ELBOW] = { x: -0.5, y: -0.45, z: 0, visibility: 0.99 };
    world[MP.RIGHT_WRIST] = { x: -0.8, y: -0.45, z: 0, visibility: 0.99 };

    const restSitting = getRestPoseFrame('sitting');
    const { frame } = retargetLandmarksToPoseFrame(world, image, 'sitting', 0.0, 0);

    // Lower body matches sitting rest pose exactly
    expect(frame.hipsYOffset).toBeCloseTo(restSitting.hipsYOffset, 4);
    expect(frame.bones.leftUpperLeg[0]).toBeCloseTo(restSitting.bones.leftUpperLeg[0], 4);
    expect(frame.bones.rightLowerLeg[0]).toBeCloseTo(restSitting.bones.rightLowerLeg[0], 4);

    // Upper body right arm is still actively tracked (differs from sitting rest arm)
    const qRest = new THREE.Quaternion(...restSitting.bones.rightUpperArm);
    const qTracked = new THREE.Quaternion(...frame.bones.rightUpperArm);
    expect(qRest.angleTo(qTracked)).toBeGreaterThan(0.8);
  });

  it('interpolates motion clips smoothly, holds edges, and smooths jitter while preserving endpoints', () => {
    const f0 = getRestPoseFrame('standing', 0);
    const f1 = getRestPoseFrame('standing', 1);
    f1.hipsYOffset = -0.6;
    const f2 = getRestPoseFrame('standing', 2);
    f2.hipsYOffset = 0;

    const clip: ActorMotionClip = {
      fps: 24,
      durationSec: 2,
      trackingMode: 'full',
      frames: [compactPoseFrame(f0), compactPoseFrame(f1), compactPoseFrame(f2)],
    };

    const snap = createStarterSnapshot();
    const actor = { ...snap.actors[0], motionClip: clip };

    // Midpoint interpolation
    const mid = evaluateActorPoseAtTime(actor, 0.5);
    expect(mid.hipsYOffset).toBeCloseTo(-0.3, 2);

    // Edge holding beyond recorded end
    const after = evaluateActorPoseAtTime(actor, 8.0);
    expect(after.hipsYOffset).toBeCloseTo(0, 3);

    // Smoothing preserves endpoints and pulls middle spike toward neighbors
    const smoothed = smoothActorMotionClip(clip, 1);
    expect(smoothed.frames[0].hipsYOffset).toBeCloseTo(f0.hipsYOffset, 3);
    expect(smoothed.frames[2].hipsYOffset).toBeCloseTo(f2.hipsYOffset, 3);
    expect(Math.abs(smoothed.frames[1].hipsYOffset)).toBeLessThan(Math.abs(f1.hipsYOffset));
  });

  it('enforces single-pass auto-stop and camera-write guard during actor recording, with undo and JSON round-trip', () => {
    const store = useDirectorStore.getState();
    const actorId = store.actors[0].id;

    // Configure looping timeline in WRITE mode
    store.setDuration(5);
    store.setGlobalAutoMode('write');
    store.setPlaying(true);
    store.setMocapState({ activeActorId: actorId, phase: 'recording' });

    // Advance past end of 5s timeline
    store.advanceTimeline(6.0);
    const after = useDirectorStore.getState();

    // Must stop cleanly at 5s (not wrap to 1s) and must NOT write camera lanes
    expect(after.timeline.playing).toBe(false);
    expect(after.timeline.currentTime).toBeCloseTo(5, 4);
    expect(after.timeline.lanes['rig.posX'].points).toHaveLength(0);
    expect(after.timeline.lanes['lens.focalLengthMm'].points).toHaveLength(0);

    // Commit clip, verify undo/redo and JSON round-trip
    const clip: ActorMotionClip = {
      fps: 24,
      durationSec: 1,
      trackingMode: 'upper',
      frames: [compactPoseFrame(getRestPoseFrame('standing', 0)), compactPoseFrame(getRestPoseFrame('sitting', 1))],
    };
    after.setActorMotionClip(actorId, clip);
    expect(useDirectorStore.getState().actors[0].motionClip?.frames).toHaveLength(2);

    const exportedJson = useDirectorStore.getState().exportProjectJson();
    useDirectorStore.getState().undo();
    expect(useDirectorStore.getState().actors[0].motionClip ?? null).toBeNull();

    useDirectorStore.getState().redo();
    expect(useDirectorStore.getState().actors[0].motionClip?.frames).toHaveLength(2);

    useDirectorStore.getState().resetStudio();
    expect(useDirectorStore.getState().actors[0].motionClip ?? null).toBeNull();

    const ok = useDirectorStore.getState().importProjectJson(exportedJson);
    expect(ok).toBe(true);
    expect(useDirectorStore.getState().actors[0].motionClip?.frames).toHaveLength(2);
  });

  it('damps micro-jitter via One-Euro filter, attaches paintbrush to animated hand joint, and builds Easel prop', () => {
    const scalar = new OneEuroScalarFilter(smoothnessToFilterParams(0.5));
    scalar.filter(0, 1 / 30);
    // Small 1-frame noise spike should be strongly damped
    const damped = scalar.filter(0.02, 1 / 30);
    expect(Math.abs(damped)).toBeLessThan(0.01);

    const qFilter = new OneEuroQuatFilter(smoothnessToFilterParams(0.5));
    const q0 = new THREE.Quaternion();
    const qStep = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 1.0);
    qFilter.filter(q0, 1 / 30);
    let qCur = q0.clone();
    for (let i = 0; i < 15; i++) {
      qCur = qFilter.filter(qStep, 1 / 30);
    }
    expect(qCur.angleTo(qStep)).toBeLessThan(0.15);

    // Paintbrush attached to rightHand joint
    const snap = createStarterSnapshot();
    const painter = { ...snap.actors[0], handProp: 'paintbrush_right' as const };
    const rig = buildArticulatedActorGroup(painter, 0);
    expect(rig.rightHand.getObjectByName('Actor_A_Paintbrush')).toBeDefined();
    expect(rig.leftHand.getObjectByName('Actor_A_Paintbrush')).toBeUndefined();

    // Easel prop builds cleanly
    const easel = buildPropGroup({
      id: 'prop_easel_1',
      kind: 'easel',
      label: 'Easel & Canvas 1',
      seed: 42,
      position: { x: 0, y: 0, z: 0 },
      rotationY: 0,
      scale: 1,
    });
    expect(easel.name).toBe('Prop_Easel___Canvas_1');
    expect(easel.children.length).toBeGreaterThanOrEqual(5);
  });

  it('captures bilateral shoulder shrugs, 3-point humeral arm roll, and 6-DOF head auto-zero calibration', () => {
    // 1. Bilateral shoulder shrug lifts BOTH clavicles symmetrically when shoulders approach ears
    const { world, image } = makeNeutralLandmarks(false);
    const neutral = retargetLandmarksToPoseFrame(world, image, 'sitting', 0, 0);
    const cal = {
      neutralNeckLenRatio: neutral.diagnostics.neckLenRatio,
      neutralEarForwardRatio: neutral.diagnostics.earForwardRatio,
      neutralShoulderHunchZ: neutral.diagnostics.shoulderHunchZ,
    };

    // Lift BOTH shoulders up toward ears (-Y in MP world)
    world[MP.LEFT_SHOULDER] = { ...world[MP.LEFT_SHOULDER], y: -0.56 };
    world[MP.RIGHT_SHOULDER] = { ...world[MP.RIGHT_SHOULDER], y: -0.56 };
    const shrugged = retargetLandmarksToPoseFrame(world, image, 'sitting', 0, 0.2, null, cal);

    const eClavL = new THREE.Euler().setFromQuaternion(
      new THREE.Quaternion(...shrugged.frame.bones.leftClavicle),
      'YXZ'
    );
    const eClavR = new THREE.Euler().setFromQuaternion(
      new THREE.Quaternion(...shrugged.frame.bones.rightClavicle),
      'YXZ'
    );
    // Left clavicle lifts with +Z, right clavicle lifts with -Z
    expect(eClavL.z).toBeGreaterThan(0.15);
    expect(eClavR.z).toBeLessThan(-0.15);

    // 2. 3-point arm plane solver distinguishes elbow tucked vs flared humeral roll
    const parentQ = new THREE.Quaternion();
    const sh = new THREE.Vector3(0, 1, 0);
    const el = new THREE.Vector3(0, 0, 0);
    const wrFwd = new THREE.Vector3(0, 0, 1);   // forearm straight forward
    const wrSide = new THREE.Vector3(1, 0, 0);  // forearm across body (+X)
    const armFwd = solveArmLocalQuaternions(sh, el, wrFwd, parentQ);
    const armSide = solveArmLocalQuaternions(sh, el, wrSide, parentQ);
    expect(armFwd.qUpperLocal.angleTo(armSide.qUpperLocal)).toBeGreaterThan(1.0);
    // Straight arm produces valid unit quaternion without NaNs
    const armStraight = solveArmLocalQuaternions(sh, el, new THREE.Vector3(0, -1, 0), parentQ);
    expect(armStraight.qUpperLocal.length()).toBeCloseTo(1, 5);

    // 3. 6-DOF FaceLandmarker head matrix + Auto-Zero calibration zeroes tilted laptop-webcam pitch
    const tiltedHead = new THREE.Matrix4().makeRotationX(0.35);
    const headQ = extractHeadRotationFromMatrix(tiltedHead.elements);
    expect(headQ).not.toBeNull();

    const filter = new PoseFilter(0.2);
    const neutralPose = makeNeutralLandmarks(false);
    filter.update(neutralPose.world, neutralPose.image, 'sitting', 0, 1000, headQ);
    filter.captureNeutralCalibration();
    let calibrated = filter.update(neutralPose.world, neutralPose.image, 'sitting', 0.5, 1500, headQ).frame;
    for (let i = 0; i < 20; i++) {
      calibrated = filter.update(
        neutralPose.world,
        neutralPose.image,
        'sitting',
        0.5 + i * 0.03,
        1500 + i * 33,
        headQ
      ).frame;
    }
    const qHead = new THREE.Quaternion(...calibrated.bones.head);
    const qNeck = new THREE.Quaternion(...calibrated.bones.neck);
    const combinedHead = qNeck.multiply(qHead);
    const euler = new THREE.Euler().setFromQuaternion(combinedHead, 'YXZ');
    expect(Math.abs(euler.x)).toBeLessThan(0.08);
  });

  it('applies per-zone One-Euro weights, couples ~10% head turn into chest, and smoothly slerps live 60/120fps poses', () => {
    // 1. Per-zone One-Euro profiles: heavy core, snappy head
    const core = smoothnessToZoneFilterParams(0.5, 'core');
    const limb = smoothnessToZoneFilterParams(0.5, 'limb');
    const head = smoothnessToZoneFilterParams(0.5, 'head');
    expect(core.minCutoff).toBeLessThan(limb.minCutoff);
    expect(limb.minCutoff).toBeLessThan(head.minCutoff);
    expect(head.beta).toBeGreaterThan(core.beta);

    // 2. ~10% head turn couples into upper chest
    const { world, image } = makeNeutralLandmarks(false);
    const turnedHeadQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.7);
    const res = retargetLandmarksToPoseFrame(world, image, 'sitting', 0, 0, turnedHeadQ);
    const chestEuler = new THREE.Euler().setFromQuaternion(
      new THREE.Quaternion(...res.frame.bones.chest),
      'YXZ'
    );
    expect(chestEuler.y).toBeGreaterThan(0.04);
    expect(chestEuler.y).toBeLessThan(0.15);

    // 3. 60/120fps live pose slerp advances smoothly toward 30fps target
    const startPose = getRestPoseFrame('standing', 0);
    const endPose = getRestPoseFrame('sitting', 0.033);
    setLiveActorPose('test_actor_slerp', startPose);
    const first = getSmoothedLiveActorPose('test_actor_slerp', 1 / 60);
    expect(first?.hipsYOffset).toBeCloseTo(0, 4);

    setLiveActorPose('test_actor_slerp', endPose);
    const mid = getSmoothedLiveActorPose('test_actor_slerp', 1 / 60);
    expect(mid!.hipsYOffset).toBeLessThan(-0.2);
    expect(mid!.hipsYOffset).toBeGreaterThan(endPose.hipsYOffset + 0.1);
    clearLiveActorPose('test_actor_slerp');
  });
});
