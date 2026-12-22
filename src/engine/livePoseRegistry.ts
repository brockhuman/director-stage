import type { ActorPoseFrame } from '../types/scene';
import { interpolatePoseFrames } from './actorMotion';

const targetPoses = new Map<string, ActorPoseFrame>();
const displayPoses = new Map<string, ActorPoseFrame>();

export function setLiveActorPose(actorId: string, frame: ActorPoseFrame): void {
  targetPoses.set(actorId, frame);
}

export function getLiveActorPose(actorId: string): ActorPoseFrame | undefined {
  return targetPoses.get(actorId);
}

/**
 * Decouples 30fps webcam inference from 60/120fps Three.js rendering by smoothly
 * slerp-interpolating the displayed mannequin pose toward the latest webcam target every frame.
 */
export function getSmoothedLiveActorPose(
  actorId: string,
  dtSec: number
): ActorPoseFrame | undefined {
  const target = targetPoses.get(actorId);
  if (!target) return undefined;

  const current = displayPoses.get(actorId);
  if (!current) {
    displayPoses.set(actorId, target);
    return target;
  }

  const safeDt = Math.max(0.001, Math.min(0.1, dtSec));
  const alpha = 1 - Math.exp(-safeDt * 28);
  const blended = interpolatePoseFrames(current, target, alpha, target.t);
  displayPoses.set(actorId, blended);
  return blended;
}

export function clearLiveActorPose(actorId: string): void {
  targetPoses.delete(actorId);
  displayPoses.delete(actorId);
}

export function clearAllLiveActorPoses(): void {
  targetPoses.clear();
  displayPoses.clear();
}
