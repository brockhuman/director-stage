import type { ActorPoseFrame } from '../types/scene';

const livePoses = new Map<string, ActorPoseFrame>();

export function setLiveActorPose(actorId: string, frame: ActorPoseFrame): void {
  livePoses.set(actorId, frame);
}

export function getLiveActorPose(actorId: string): ActorPoseFrame | undefined {
  return livePoses.get(actorId);
}

export function clearLiveActorPose(actorId: string): void {
  livePoses.delete(actorId);
}

export function clearAllLiveActorPoses(): void {
  livePoses.clear();
}
