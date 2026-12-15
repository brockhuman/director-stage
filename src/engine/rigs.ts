import * as THREE from 'three';
import type { RigState, Vec3 } from '../types/scene';
import { clampCameraToRoom } from './optics';

export interface EvaluatedRig {
  position: THREE.Vector3;
  target: THREE.Vector3;
  quaternion: THREE.Quaternion;
  focusDistToAimFt: number;
}

const UP = new THREE.Vector3(0, 1, 0);

export function buildDollyCurve(
  points: Vec3[],
  closed: boolean
): THREE.CatmullRomCurve3 | null {
  if (points.length < 2) return null;
  const vecs = points.map((p) => new THREE.Vector3(p.x, 0.15, p.z));
  return new THREE.CatmullRomCurve3(vecs, closed, 'centripetal', 0.5);
}

export function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/**
 * Deterministic multi-frequency smooth handheld sway (translation + micro-tilt/roll).
 */
export function evaluateHandheldOffset(
  timeSec: number,
  intensity: number
): { dx: number; dy: number; dz: number; rollDeg: number; tiltOffsetFt: number } {
  const k = Math.max(0, Math.min(1, intensity));
  if (k <= 0) return { dx: 0, dy: 0, dz: 0, rollDeg: 0, tiltOffsetFt: 0 };
  const t = timeSec;
  const dx =
    (Math.sin(t * 1.7 + 0.4) * 0.5 + Math.sin(t * 3.9 + 1.1) * 0.35 + Math.sin(t * 6.3) * 0.15) *
    0.09 *
    k;
  const dy =
    (Math.sin(t * 1.3 + 2.0) * 0.6 + Math.sin(t * 4.4 + 0.3) * 0.25 + Math.cos(t * 7.1) * 0.15) *
    0.08 *
    k;
  const dz = (Math.cos(t * 1.9 + 0.8) * 0.6 + Math.sin(t * 4.1) * 0.4) * 0.06 * k;
  const rollDeg =
    (Math.sin(t * 1.1 + 0.7) * 0.65 + Math.sin(t * 2.9 + 2.3) * 0.35) * 1.4 * k;
  const tiltOffsetFt = (Math.sin(t * 2.1 + 1.5) * 0.6 + Math.cos(t * 5.2) * 0.4) * 0.06 * k;
  return { dx, dy, dz, rollDeg, tiltOffsetFt };
}

/**
 * Evaluates the active cinema camera rig kinematics into a world-space position, look target, and quaternion.
 */
export function evaluateCameraRig(rig: RigState, timeSec: number): EvaluatedRig {
  const target = new THREE.Vector3(rig.aimTarget.x, rig.aimTarget.y, rig.aimTarget.z);
  let rawPos: Vec3 = { ...rig.position };

  if (rig.mode === 'orbit') {
    const azRad = (rig.orbit.azimuthDeg * Math.PI) / 180;
    const elRad = (rig.orbit.elevationDeg * Math.PI) / 180;
    const r = Math.max(1.5, Math.min(20, rig.orbit.radiusFt));
    const horiz = r * Math.cos(elRad);
    rawPos = {
      x: target.x + horiz * Math.sin(azRad),
      y: target.y + r * Math.sin(elRad),
      z: target.z + horiz * Math.cos(azRad),
    };
  } else if (rig.mode === 'dolly') {
    const curve = buildDollyCurve(rig.dolly.points, rig.dolly.closed);
    if (curve) {
      const pt = curve.getPointAt(clamp01(rig.dolly.progress));
      rawPos = {
        x: pt.x,
        y: rig.position.y,
        z: pt.z,
      };
    }
  } else if (rig.mode === 'crane') {
    const swingRad = (rig.crane.swingDeg * Math.PI) / 180;
    const boomRad = (rig.crane.boomDeg * Math.PI) / 180;
    const arm = Math.max(3, Math.min(18, rig.crane.armLengthFt));
    const pivotY = 2.0;
    const reach = arm * Math.cos(boomRad);
    rawPos = {
      x: rig.crane.baseX + reach * Math.sin(swingRad),
      y: pivotY + arm * Math.sin(boomRad),
      z: rig.crane.baseZ + reach * Math.cos(swingRad),
    };
  }

  const clamped = clampCameraToRoom(rawPos);
  const position = new THREE.Vector3(clamped.x, clamped.y, clamped.z);

  let totalRollDeg = rig.rollDeg;
  if (rig.handheld.enabled && rig.handheld.intensity > 0) {
    const hh = evaluateHandheldOffset(timeSec, rig.handheld.intensity);
    position.x += hh.dx;
    position.y = Math.max(0.6, position.y + hh.dy);
    position.z += hh.dz;
    target.y += hh.tiltOffsetFt;
    totalRollDeg += hh.rollDeg;
  }

  // Guard degenerate lookAt when position === target
  if (position.distanceToSquared(target) < 1e-4) {
    target.z -= 1;
  }

  const lookMatrix = new THREE.Matrix4().lookAt(position, target, UP);
  const quaternion = new THREE.Quaternion().setFromRotationMatrix(lookMatrix);

  if (Math.abs(totalRollDeg) > 1e-4) {
    const rollQuat = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 0, -1),
      (totalRollDeg * Math.PI) / 180
    );
    quaternion.multiply(rollQuat);
  }

  return {
    position,
    target,
    quaternion,
    focusDistToAimFt: position.distanceTo(target),
  };
}
