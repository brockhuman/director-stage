export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface RoomSpec {
  widthFt: number;
  depthFt: number;
  heightFt: number;
}

export const ROOM_SPEC: RoomSpec = {
  widthFt: 30,
  depthFt: 30,
  heightFt: 14,
};

export type ActorPose = 'standing' | 'sitting';

export type ActorBoneId =
  | 'hips'
  | 'spine'
  | 'abdomen'
  | 'chest'
  | 'neck'
  | 'head'
  | 'leftClavicle'
  | 'leftUpperArm'
  | 'leftLowerArm'
  | 'leftHand'
  | 'rightClavicle'
  | 'rightUpperArm'
  | 'rightLowerArm'
  | 'rightHand'
  | 'leftUpperLeg'
  | 'leftLowerLeg'
  | 'leftFoot'
  | 'rightUpperLeg'
  | 'rightLowerLeg'
  | 'rightFoot';

export type ActorHandProp = 'none' | 'paintbrush_right' | 'paintbrush_left';

export type QuatTuple = [number, number, number, number];

export interface ActorExpressionState {
  blinkL: number;
  blinkR: number;
  eyeX: number;
  eyeY: number;
  browL: number;
  browR: number;
  browFurrow: number;
  jawOpen: number;
  mouthSmile: number;
  mouthPucker: number;
  gripL: number;
  gripR: number;
}

export interface ActorPoseFrame {
  t: number;
  hipsYOffset: number;
  hipsXOffset?: number;
  hipsZOffset?: number;
  bones: Record<ActorBoneId, QuatTuple>;
  expression?: ActorExpressionState;
}

export interface ActorMotionClip {
  fps: number;
  durationSec: number;
  trackingMode: 'full' | 'upper';
  frames: ActorPoseFrame[];
}

export type MocapPhase = 'idle' | 'loading' | 'ready' | 'countdown' | 'recording' | 'error';

export interface MocapSessionState {
  activeActorId: string | null;
  phase: MocapPhase;
  countdownRemaining: number;
  trackingMode: 'none' | 'upper' | 'full';
  headPrecisionActive?: boolean;
  recordedFramesCount: number;
  error: string | null;
}

export interface ActorItem {
  id: string;
  label: string;
  color: string;
  position: Vec3;
  rotationY: number;
  pose: ActorPose;
  handProp?: ActorHandProp;
  motionClip?: ActorMotionClip | null;
}

export type PropKind =
  | 'table'
  | 'chair'
  | 'sofa'
  | 'easel'
  | 'potted_plant'
  | 'floor_lamp'
  | 'bookshelf'
  | 'wall_flat'
  | 'doorway_flat'
  | 'crate'
  | 'column';

export interface PropItem {
  id: string;
  kind: PropKind;
  label: string;
  seed: number;
  position: Vec3;
  rotationY: number;
  scale: number;
}

export type LightKind = 'floor_lamp' | 'key_light' | 'practical_bulb';
export type LightTemp = 'warm' | 'neutral' | 'cool';

export interface LightItem {
  id: string;
  kind: LightKind;
  label: string;
  position: Vec3;
  intensity: number;
  temp: LightTemp;
  enabled: boolean;
}

/** Legacy v1 single-key-light shape kept for backwards-compatible JSON migration */
export interface KeyLightState {
  position: Vec3;
  target: Vec3;
  intensity: number;
  enabled: boolean;
  castShadow: boolean;
}

export type SensorFormat = 'full_frame' | 'super35';
export type AspectRatioPreset = '2.39:1' | '1.85:1' | '16:9' | '4:3';

export interface CameraOpticsState {
  sensor: SensorFormat;
  focalLengthMm: number;
  tStop: number;
  focusDistanceFt: number;
  autoFocusAim: boolean;
  dofEnabled: boolean;
  focusPeaking: boolean;
  aspectRatio: AspectRatioPreset;
  showRuleOfThirds: boolean;
  showCrosshair: boolean;
}

export type RigMode = 'tripod' | 'orbit' | 'dolly' | 'crane';
export type FramingPreset = 'CU' | 'MS' | 'WS' | 'OTS' | 'LOW_ANGLE' | 'BIRD_EYE';

export interface DollyTrackState {
  points: Vec3[];
  closed: boolean;
  progress: number;
}

export interface OrbitRigParams {
  radiusFt: number;
  azimuthDeg: number;
  elevationDeg: number;
}

export interface CraneRigParams {
  baseX: number;
  baseZ: number;
  armLengthFt: number;
  swingDeg: number;
  boomDeg: number;
}

export interface HandheldParams {
  enabled: boolean;
  intensity: number;
}

export interface RigState {
  mode: RigMode;
  position: Vec3;
  aimTarget: Vec3;
  rollDeg: number;
  lockedActorId: string | null;
  lockKeepOffset: boolean;
  lockOffset: Vec3;
  orbit: OrbitRigParams;
  dolly: DollyTrackState;
  crane: CraneRigParams;
  handheld: HandheldParams;
}

export type AutomationMode = 'off' | 'read' | 'touch' | 'write';
export type AutomationGroup = 'rig' | 'aim' | 'lens';

export type AutomationLaneId =
  | 'rig.posX'
  | 'rig.posZ'
  | 'rig.height'
  | 'rig.dollyU'
  | 'rig.orbitAzimuth'
  | 'rig.craneSwing'
  | 'rig.craneBoom'
  | 'rig.roll'
  | 'aim.x'
  | 'aim.y'
  | 'aim.z'
  | 'lens.focalLengthMm'
  | 'lens.focusDistanceFt'
  | 'lens.tStop';

export interface AutomationPoint {
  t: number;
  v: number;
}

export interface AutomationLane {
  id: AutomationLaneId;
  group: AutomationGroup;
  points: AutomationPoint[];
}

export interface TimelineState {
  playing: boolean;
  loop: boolean;
  currentTime: number;
  durationSec: number;
  fps: 24 | 30;
  globalMode: AutomationMode;
  groupModes: Record<AutomationGroup, AutomationMode>;
  lanes: Record<AutomationLaneId, AutomationLane>;
}

export type SelectedEntity =
  | { kind: 'camera' }
  | { kind: 'aim' }
  | { kind: 'light'; id: string }
  | { kind: 'actor'; id: string }
  | { kind: 'prop'; id: string }
  | { kind: 'dollyPin'; index: number }
  | null;

export interface CameraTakeSample {
  t: number;
  pos: [number, number, number];
  quat: [number, number, number, number];
  aim: [number, number, number];
  focalLengthMm: number;
  focusDistanceFt: number;
  tStop: number;
  sensor: SensorFormat;
  aspectRatio: AspectRatioPreset;
}

export interface CameraTrack {
  id: string;
  name: string;
  muted: boolean;
}

export interface CameraClip {
  id: string;
  trackId: string;
  label: string;
  color: string;
  startSec: number;
  endSec: number;
  sourceOffsetSec: number;
  sourceDurationSec: number;
  fps: number;
  samples: CameraTakeSample[];
}

export type MonitorMode = 'live' | 'edit';

export interface CameraRecordState {
  phase: 'idle' | 'countdown' | 'recording';
  countdownRemaining: number;
  targetTrackId: string | null;
  recordedFramesCount: number;
}

export interface AudioTrackMeta {
  name: string;
  durationSec: number;
}

export interface AudioSessionState {
  name: string | null;
  durationSec: number;
  peaks: number[];
  volume: number;
  muted: boolean;
  missingRelinkName: string | null;
}

export interface DirectorSceneSnapshot {
  takeName: string;
  actors: ActorItem[];
  props: PropItem[];
  lights: LightItem[];
  houseLightIntensity: number;
  optics: CameraOpticsState;
  rig: RigState;
  timeline: TimelineState;
  cameraTracks?: CameraTrack[];
  cameraClips?: CameraClip[];
  monitorMode?: MonitorMode;
  audioMeta?: AudioTrackMeta | null;
}

export interface DirectorProjectFile extends DirectorSceneSnapshot {
  version: 1;
}
