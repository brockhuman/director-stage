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

export interface ActorItem {
  id: string;
  label: string;
  color: string;
  position: Vec3;
  rotationY: number;
  pose: ActorPose;
}

export type PropKind =
  | 'table'
  | 'chair'
  | 'sofa'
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

export interface DirectorSceneSnapshot {
  takeName: string;
  actors: ActorItem[];
  props: PropItem[];
  lights: LightItem[];
  houseLightIntensity: number;
  optics: CameraOpticsState;
  rig: RigState;
  timeline: TimelineState;
}

export interface DirectorProjectFile extends DirectorSceneSnapshot {
  version: 1;
}
