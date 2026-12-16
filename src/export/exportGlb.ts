import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import type { DirectorSceneSnapshot } from '../types/scene';
import { sampleCameraTimeline } from '../engine/automation';
import {
  ASPECT_RATIOS,
  FT_TO_M,
  SENSOR_GATES,
  focalLengthToVerticalFovDeg,
} from '../engine/optics';
import {
  LIGHT_TEMP_HEX,
  buildLightFixtureGroup,
  buildPropGroup,
  buildRoomGroup,
} from '../engine/props';
import {
  ACTOR_BONE_IDS,
  NEUTRAL_HIPS_Y,
  applyPoseToActorRig,
  buildArticulatedActorGroup,
  type ArticulatedActorRig,
} from '../engine/actorRig';
import { evaluateActorPoseAtTime } from '../engine/actorMotion';
import type { ActorBoneId, ActorItem } from '../types/scene';

export interface ExportSceneBundle {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  clip: THREE.AnimationClip;
  sampleCount: number;
}

/**
 * Constructs an independent, metric-scaled (1 unit = 1 meter) Three.js scene containing:
 * - The full 30x30x14 ft room (9.144m x 9.144m x 4.267m) with separate Floor, 4 Walls, and Ceiling
 * - Every Actor and Procedural Clay Prop as distinct movable named nodes
 * - KeyLight_01 (KHR_lights_punctual)
 * - CinemaCamera at scene root with scale [1,1,1] and metric-scaled 24/30fps AnimationClip
 * - Full optical & DoF sample tracks in userData.directorStage (glTF extras)
 */
export function buildExportScene(state: DirectorSceneSnapshot): ExportSceneBundle {
  const scene = new THREE.Scene();
  scene.name = 'DirectorStage_Take';

  const stageGroup = new THREE.Group();
  stageGroup.name = 'Stage_Room_And_Set';
  stageGroup.scale.setScalar(FT_TO_M);

  const room = buildRoomGroup();
  room.floor.visible = true;
  room.walls.north.visible = true;
  room.walls.south.visible = true;
  room.walls.east.visible = true;
  room.walls.west.visible = true;
  room.ceiling.visible = true;
  stageGroup.add(room.group);

  const actorRigs: Array<{ actor: ActorItem; rig: ArticulatedActorRig }> = [];
  state.actors.forEach((actor, idx) => {
    const rig = buildArticulatedActorGroup(actor, idx);
    if (actor.motionClip && actor.motionClip.frames.length > 0) {
      applyPoseToActorRig(rig, evaluateActorPoseAtTime(actor, 0));
    }
    stageGroup.add(rig.group);
    actorRigs.push({ actor, rig });
  });

  state.props.forEach((prop) => {
    stageGroup.add(buildPropGroup(prop));
  });

  // Export physical practical light meshes (floor_lamp, practical_bulb) inside metric Stage_Room_And_Set
  state.lights.forEach((lightItem) => {
    if (lightItem.kind === 'floor_lamp' || lightItem.kind === 'practical_bulb') {
      stageGroup.add(buildLightFixtureGroup(lightItem, true));
    }
  });

  scene.add(stageGroup);

  // Metric Studio & Practical Lights (KHR_lights_punctual)
  state.lights.forEach((lightItem, idx) => {
    const safeName =
      lightItem.label.trim().replace(/[^a-zA-Z0-9_-]+/g, '_') || `Light_${idx + 1}`;
    const colorHex = LIGHT_TEMP_HEX[lightItem.temp];
    const metricIntensity = lightItem.enabled ? lightItem.intensity * 12 : 0;

    const ptLight = new THREE.PointLight(colorHex, metricIntensity, 25);
    ptLight.name = `LightSource_${safeName}`;
    const emitY =
      lightItem.kind === 'floor_lamp'
        ? Math.max(2.6, lightItem.position.y) - 0.15
        : lightItem.position.y;
    ptLight.position.set(
      lightItem.position.x * FT_TO_M,
      emitY * FT_TO_M,
      lightItem.position.z * FT_TO_M
    );
    scene.add(ptLight);
  });

  // Sample camera animation across timeline
  const samples = sampleCameraTimeline(state, state.timeline.fps);
  const first = samples[0];
  const aspect = ASPECT_RATIOS[state.optics.aspectRatio];
  const initialFov = focalLengthToVerticalFovDeg(first.focalLengthMm, state.optics.sensor);

  const camera = new THREE.PerspectiveCamera(initialFov, aspect, 0.05, 60);
  camera.name = 'CinemaCamera';
  camera.position.copy(first.position).multiplyScalar(FT_TO_M);
  camera.quaternion.copy(first.quaternion);
  scene.add(camera);

  const times: number[] = [];
  const positions: number[] = [];
  const quaternions: number[] = [];

  for (const s of samples) {
    times.push(s.t);
    positions.push(s.position.x * FT_TO_M, s.position.y * FT_TO_M, s.position.z * FT_TO_M);
    quaternions.push(s.quaternion.x, s.quaternion.y, s.quaternion.z, s.quaternion.w);
  }

  const posTrack = new THREE.VectorKeyframeTrack('CinemaCamera.position', times, positions);
  const quatTrack = new THREE.QuaternionKeyframeTrack('CinemaCamera.quaternion', times, quaternions);
  const tracks: THREE.KeyframeTrack[] = [posTrack, quatTrack];

  // Bake recorded actor motion clips as hierarchical joint tracks (in stageGroup foot space)
  for (const { actor, rig } of actorRigs) {
    if (!actor.motionClip || actor.motionClip.frames.length === 0) continue;

    const hipsPosValues: number[] = [];
    const boneQuatValues: Record<ActorBoneId, number[]> = {} as Record<ActorBoneId, number[]>;
    for (const boneId of ACTOR_BONE_IDS) {
      boneQuatValues[boneId] = [];
    }

    for (const s of samples) {
      const pose = evaluateActorPoseAtTime(actor, s.t);
      hipsPosValues.push(
        pose.hipsXOffset ?? 0,
        NEUTRAL_HIPS_Y + pose.hipsYOffset,
        pose.hipsZOffset ?? 0
      );
      for (const boneId of ACTOR_BONE_IDS) {
        const q = pose.bones[boneId];
        boneQuatValues[boneId].push(q[0], q[1], q[2], q[3]);
      }
    }

    tracks.push(
      new THREE.VectorKeyframeTrack(`${rig.hips.name}.position`, times, hipsPosValues)
    );
    for (const boneId of ACTOR_BONE_IDS) {
      tracks.push(
        new THREE.QuaternionKeyframeTrack(
          `${rig.bones[boneId].name}.quaternion`,
          times,
          boneQuatValues[boneId]
        )
      );
    }
  }

  const clip = new THREE.AnimationClip(
    'Take_Camera_Move',
    state.timeline.durationSec,
    tracks
  );

  const gate = SENSOR_GATES[state.optics.sensor];
  scene.userData.directorStage = {
    unit: 'meters',
    takeName: state.takeName,
    fps: state.timeline.fps,
    durationSec: state.timeline.durationSec,
    sensor: state.optics.sensor,
    sensorWidthMm: gate.widthMm,
    sensorHeightMm: gate.heightMm,
    aspectRatio: state.optics.aspectRatio,
    aspectNumeric: aspect,
    samples: samples.map((s) => ({
      frame: s.frame,
      t: Number(s.t.toFixed(4)),
      focalLengthMm: Number(s.focalLengthMm.toFixed(2)),
      focusDistanceM: Number((s.focusDistanceFt * FT_TO_M).toFixed(4)),
      tStop: Number(s.tStop.toFixed(2)),
    })),
  };

  return { scene, camera, clip, sampleCount: samples.length };
}

export async function exportTakeToGLB(state: DirectorSceneSnapshot): Promise<ArrayBuffer> {
  const { scene, clip } = buildExportScene(state);
  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(scene, {
    binary: true,
    animations: [clip],
    includeCustomExtensions: true,
  });
  if (result instanceof ArrayBuffer) {
    return result;
  }
  throw new Error('GLTFExporter did not return binary ArrayBuffer');
}

export function safeFileStem(takeName: string): string {
  const cleaned = takeName.trim().replace(/[^a-zA-Z0-9_-]+/g, '_');
  return cleaned.length > 0 ? cleaned : 'DirectorStage_Take';
}

export async function downloadGLB(state: DirectorSceneSnapshot): Promise<string> {
  const stem = safeFileStem(state.takeName);
  const filename = `${stem}.glb`;
  const buffer = await exportTakeToGLB(state);
  const blob = new Blob([buffer], { type: 'model/gltf-binary' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}
